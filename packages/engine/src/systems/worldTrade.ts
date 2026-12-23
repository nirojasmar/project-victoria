import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";
import {
  MAX_TRADE_FRICTION,
  getBilateralValue,
  type BilateralTradeMatrix,
  type CountryId,
  type WorldState,
} from "../schema/worldState";
import { saturatedDeviation, stepReservesAndExchangeRate } from "./trade";

/**
 * Resultado del comercio bilateral de un país en un tick.
 * Los flujos son anualizados; el saldo y la recaudación son flujos del mes en
 * miles de millones USD.
 */
export interface WorldTradeCountryResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  tradeBalanceMonthly: number;
  tariffRevenueMonthly: number;
  exchangeRateDelta: number;
  tradeBalanceMetric: TrackedMetric;
  tariffRevenueMetric: TrackedMetric;
  exchangeRateMetric: TrackedMetric;
}

/** Resultado completo del paso mensual de comercio bilateral. */
export interface WorldTradeStepResult {
  /** Países actualizados, indexados por ID. */
  countries: Record<CountryId, CountryRuntimeState>;
  /** Matriz bilateral nueva (anualizada, diagonal 0, flujos no negativos). */
  bilateralTrade: BilateralTradeMatrix;
  /** Volumen comercial mundial anualizado, en miles de millones USD. */
  worldTradeBillionsUsd: number;
  /** Trazabilidad del volumen comercial mundial. */
  worldTradeVolumeMetric: TrackedMetric;
  /** Detalle por país del saldo, aranceles y tipo de cambio. */
  details: Record<CountryId, WorldTradeCountryResult>;
}

/**
 * Término mensual de arancel y fricción que enfrenta un exportador al vender
 * al importador. Negativo cuando el arancel supera el neutro o hay fricción.
 */
export function bilateralTariffBarrierTerm(
  importerAvgTariffRate: number,
  friction: number,
  config: EngineConfig,
): number {
  return (
    -config.worldTrade.tariffBarrierElasticity *
      (importerAvgTariffRate - config.trade.tariffNeutralRate) -
    config.worldTrade.frictionBarrierElasticity * friction
  );
}

/**
 * Barrera efectiva (exceso de arancel promedio + arancel específico del recurso
 * sobre el neutro, más fricción) que soportan las exportaciones de un recurso.
 */
export function resourceExportBarrierRate(
  importerAvgTariffRate: number,
  resourceTariffRate: number,
  friction: number,
  config: EngineConfig,
): number {
  const tariffGap = Math.max(
    0,
    importerAvgTariffRate + resourceTariffRate - config.trade.tariffNeutralRate,
  );
  return assertFinite(
    Math.max(0, tariffGap) + clamp(friction, 0, MAX_TRADE_FRICTION),
    "resourceExportBarrierRate",
  );
}

/**
 * Competitividad cambiaria relativa entre exportador e importador, en `(-1, 1)`.
 * Positiva cuando el exportador está más depreciado que el importador (sus
 * bienes son más baratos), negativa en el caso contrario.
 */
function relativeExchangeCompetitiveness(
  exporterIndex: number,
  importerIndex: number,
  label: string,
): number {
  assertFinite(exporterIndex, `${label}.exporter`);
  assertFinite(importerIndex, `${label}.importer`);
  const safeExporter = Math.max(0, exporterIndex);
  const safeImporter = Math.max(0, importerIndex);
  if (safeExporter + safeImporter === 0) {
    return 0;
  }
  return (safeExporter - safeImporter) / (safeExporter + safeImporter);
}

/** Componentes aditivos del cambio de un flujo bilateral, anualizados. */
interface FlowComponents {
  anchor: number;
  demand: number;
  oil: number;
  exchange: number;
  tariffs: number;
  floor: number;
}

function zeroComponents(): FlowComponents {
  return { anchor: 0, demand: 0, oil: 0, exchange: 0, tariffs: 0, floor: 0 };
}

function addComponents(target: FlowComponents, source: FlowComponents, sign = 1): void {
  target.anchor += sign * source.anchor;
  target.demand += sign * source.demand;
  target.oil += sign * source.oil;
  target.exchange += sign * source.exchange;
  target.tariffs += sign * source.tariffs;
  target.floor += sign * source.floor;
}

/**
 * Actualiza el comercio bilateral entre todos los países del mundo.
 *
 * Cada flujo `F(i -> j)` se mueve hacia un objetivo estructural que preserva
 * la cuota bilateral previa dentro de la importación del país `j`:
 * `M_j^ancla * (F_ij / M_j)`, con
 * `M_j^ancla = PIB_j * baselineImportGdpShare`. Así
 * `Σ_{i≠j} objetivo_ij = M_j^ancla` exactamente, sin fuga en la diagonal, y el
 * comercio escala con el PIB del importador en vez de colapsar.
 *
 * Sobre ese objetivo se aplican efectos de nivel: competitividad cambiaria
 * relativa, precio del petróleo ponderado por la cuota extractiva del
 * exportador, aranceles del importador y fricción bilateral (sanciones). La
 * demanda del importador incide sobre el flujo previo. Ambos ajustes convergen
 * mensualmente con velocidades acotadas, de modo que no derivan de forma
 * exponencial a 240 meses. El piso en 0 y la diagonal 0 se garantizan al
 * construir la matriz.
 *
 * Los totales por país y el volumen mundial se calculan directamente de la
 * matriz resultante: `X_i = Σ_j F(i -> j)` y `M_j = Σ_i F(i -> j)`, por lo que
 * `Σ X_i === Σ M_j` en cada tick. Función pura: no muta `world`.
 */
export function stepWorldTrade(
  world: WorldState,
  config: EngineConfig = ENGINE_CONFIG,
): WorldTradeStepResult {
  const { time, worldTrade } = config;
  const { ticksPerYear } = time;
  const order = world.countryOrder;

  assertFinite(world.global.globalOilPriceIndex, "stepWorldTrade.globalOilPriceIndex");
  assertFinite(world.global.globalRiskFreeRate, "stepWorldTrade.globalRiskFreeRate");

  const oilPriceSignal = saturatedDeviation(
    world.global.globalOilPriceIndex,
    "stepWorldTrade.globalOilPriceIndex",
  );
  const previousExports: Record<CountryId, number> = {};
  const previousImports: Record<CountryId, number> = {};
  let previousTotal = 0;

  for (const exporter of order) {
    let rowTotal = 0;
    for (const importer of order) {
      if (importer === exporter) {
        continue;
      }
      rowTotal += getBilateralValue(world.bilateralTrade, exporter, importer);
    }
    previousExports[exporter] = rowTotal;
    previousTotal += rowTotal;
  }
  for (const importer of order) {
    let columnTotal = 0;
    for (const exporter of order) {
      if (exporter === importer) {
        continue;
      }
      columnTotal += getBilateralValue(world.bilateralTrade, exporter, importer);
    }
    previousImports[importer] = columnTotal;
  }

  const exportDeltas: Record<CountryId, FlowComponents> = {};
  const importDeltas: Record<CountryId, FlowComponents> = {};
  for (const id of order) {
    exportDeltas[id] = zeroComponents();
    importDeltas[id] = zeroComponents();
  }

  const bilateralTrade: BilateralTradeMatrix = {};

  for (const exporter of order) {
    const exporterCountry = world.countries[exporter];
    if (!exporterCountry) {
      throw new RangeError(`stepWorldTrade: falta el país exportador "${exporter}"`);
    }
    assertFinite(
      exporterCountry.economy.exchangeRateIndex,
      `stepWorldTrade(${exporter}).exchangeRateIndex`,
    );
    assertFinite(
      exporterCountry.trade.oilMiningExportShare,
      `stepWorldTrade(${exporter}).oilMiningExportShare`,
    );
    const exporterIndex = exporterCountry.economy.exchangeRateIndex;
    const exporterOilShare = Math.max(0, exporterCountry.trade.oilMiningExportShare);

    const row: Record<CountryId, number> = {};

    for (const importer of order) {
      if (importer === exporter) {
        row[importer] = 0;
        continue;
      }

      const importerCountry = world.countries[importer];
      if (!importerCountry) {
        throw new RangeError(`stepWorldTrade: falta el país importador "${importer}"`);
      }
      assertFinite(
        importerCountry.lastMonthlyGdpGrowth,
        `stepWorldTrade(${importer}).lastMonthlyGdpGrowth`,
      );
      assertFinite(
        importerCountry.trade.avgTariffRate,
        `stepWorldTrade(${importer}).avgTariffRate`,
      );

      const previousFlow = getBilateralValue(
        world.bilateralTrade,
        exporter,
        importer,
      );
      const friction = clamp(
        getBilateralValue(world.tradeFrictions, exporter, importer),
        0,
        MAX_TRADE_FRICTION,
      );

      const relativeExchange = relativeExchangeCompetitiveness(
        exporterIndex,
        importerCountry.economy.exchangeRateIndex,
        `stepWorldTrade.exchange(${exporter} -> ${importer})`,
      );
      const exchangeTerm =
        worldTrade.exchangeCompetitivenessElasticity * relativeExchange;
      const oilTerm =
        worldTrade.oilPriceElasticity * oilPriceSignal * exporterOilShare;
      const tariffTerm = bilateralTariffBarrierTerm(
        importerCountry.trade.avgTariffRate,
        friction,
        config,
      );

      // Ancla estructural: el importador conserva su cuota bilateral previa
      // dentro de la importación que le asigna su PIB. Al sumar solo i ≠ j, el
      // objetivo total del país `j` es exactamente su ancla, sin fuga diagonal.
      const importerPreviousImports = previousImports[importer] ?? 0;
      const importerAnchor =
        importerCountry.economy.gdpBillionsUsd > 0
          ? importerCountry.economy.gdpBillionsUsd *
            importerCountry.baselineImportGdpShare
          : importerPreviousImports;
      let structuralTarget: number;
      if (importerPreviousImports > 0) {
        structuralTarget =
          importerAnchor * (previousFlow / importerPreviousImports);
      } else if (importerAnchor > 0 && order.length > 1) {
        // Sin histórico bilateral, reparte el ancla entre todos los socios
        // elegibles (i ≠ j) para que la columna no quede atrapada en 0.
        structuralTarget = importerAnchor / (order.length - 1);
      } else {
        structuralTarget = 0;
      }
      const levelTarget = structuralTarget > 0 ? structuralTarget : previousFlow;

      const convergence = worldTrade.structuralAnchorRate / ticksPerYear;
      const levelRate = worldTrade.levelEffectsRate / ticksPerYear;
      const anchorChange = (structuralTarget - previousFlow) * convergence;
      const exchangeChange = levelTarget * exchangeTerm * levelRate;
      const oilChange = levelTarget * oilTerm * levelRate;
      const tariffChange = levelTarget * tariffTerm * levelRate;
      const demandChange =
        previousFlow *
        worldTrade.partnerDemandElasticity *
        importerCountry.lastMonthlyGdpGrowth;

      const unclampedFlow =
        previousFlow +
        demandChange +
        exchangeChange +
        oilChange +
        tariffChange +
        anchorChange;
      const flow = assertFinite(
        Math.max(0, unclampedFlow),
        `stepWorldTrade.flow(${exporter} -> ${importer})`,
      );
      row[importer] = flow;

      const components: FlowComponents = {
        anchor: anchorChange,
        demand: demandChange,
        oil: oilChange,
        exchange: exchangeChange,
        tariffs: tariffChange,
        floor: flow - unclampedFlow,
      };
      const exportDelta = exportDeltas[exporter];
      const importDelta = importDeltas[importer];
      if (!exportDelta || !importDelta) {
        throw new RangeError(
          `stepWorldTrade: acumuladores ausentes para "${exporter}" -> "${importer}"`,
        );
      }
      addComponents(exportDelta, components);
      addComponents(importDelta, components, -1);
    }

    bilateralTrade[exporter] = row;
  }

  const newExports: Record<CountryId, number> = {};
  const newImports: Record<CountryId, number> = {};
  let worldTradeBillionsUsd = 0;

  for (const exporter of order) {
    const row = bilateralTrade[exporter] ?? {};
    let rowTotal = 0;
    for (const importer of order) {
      rowTotal += row[importer] ?? 0;
    }
    newExports[exporter] = assertFinite(
      rowTotal,
      `stepWorldTrade.exports(${exporter})`,
    );
    worldTradeBillionsUsd += rowTotal;
  }
  for (const importer of order) {
    let columnTotal = 0;
    for (const exporter of order) {
      columnTotal += bilateralTrade[exporter]?.[importer] ?? 0;
    }
    newImports[importer] = assertFinite(
      columnTotal,
      `stepWorldTrade.imports(${importer})`,
    );
  }

  const countries: Record<CountryId, CountryRuntimeState> = {};
  const details: Record<CountryId, WorldTradeCountryResult> = {};

  for (const id of order) {
    const country = world.countries[id];
    if (!country) {
      throw new RangeError(`stepWorldTrade: falta el país "${id}"`);
    }
    assertFinite(country.economy.centralBankRate, `stepWorldTrade(${id}).centralBankRate`);
    assertFinite(country.economy.inflationRate, `stepWorldTrade(${id}).inflationRate`);
    assertFinite(country.economy.gdpBillionsUsd, `stepWorldTrade(${id}).gdp`);
    assertFinite(country.fiscal.reservesBillionsUsd, `stepWorldTrade(${id}).reserves`);
    assertFinite(country.trade.avgTariffRate, `stepWorldTrade(${id}).avgTariffRate`);

    const exportsBillionsUsd = newExports[id] ?? 0;
    const importsBillionsUsd = newImports[id] ?? 0;
    const previousExported = previousExports[id] ?? 0;
    const previousImported = previousImports[id] ?? 0;

    const tradeBalanceMonthly = assertFinite(
      (exportsBillionsUsd - importsBillionsUsd) / ticksPerYear,
      `stepWorldTrade(${id}).tradeBalanceMonthly`,
    );
    const tariffRevenueMonthly = assertFinite(
      (importsBillionsUsd / ticksPerYear) * country.trade.avgTariffRate,
      `stepWorldTrade(${id}).tariffRevenueMonthly`,
    );

    // Misma economía cambiaria y de reservas que `stepTrade`, reutilizada.
    const {
      reservesBillionsUsd,
      exchangeRateDelta,
      exchangeRateIndex,
      exchangeRateMetric,
    } = stepReservesAndExchangeRate({
      country,
      exportsBillionsUsd,
      importsBillionsUsd,
      globalRiskFreeRate: world.global.globalRiskFreeRate,
      config,
      context: `stepWorldTrade(${id})`,
    });

    const exportComponents = exportDeltas[id];
    const importComponents = importDeltas[id];
    if (!exportComponents || !importComponents) {
      throw new RangeError(`stepWorldTrade: acumuladores ausentes para "${id}"`);
    }
    // El ancla estructural ya no conserva los márgenes (ancla cada flujo al PIB
    // del importador), así que su efecto neto sobre el saldo se traza aparte.
    const balanceComponents: FlowComponents = {
      anchor: exportComponents.anchor + importComponents.anchor,
      demand: exportComponents.demand + importComponents.demand,
      oil: exportComponents.oil + importComponents.oil,
      exchange: exportComponents.exchange + importComponents.exchange,
      tariffs: exportComponents.tariffs + importComponents.tariffs,
      floor: exportComponents.floor + importComponents.floor,
    };

    const tradeBalanceDrivers: Driver[] = [
      {
        id: "partner_demand",
        label: "Demanda de los socios comerciales",
        delta: balanceComponents.demand / ticksPerYear,
      },
      {
        id: "oil_price",
        label: "Precio del petróleo",
        delta: balanceComponents.oil / ticksPerYear,
      },
      {
        id: "exchange_competitiveness",
        label: "Competitividad cambiaria",
        delta: balanceComponents.exchange / ticksPerYear,
      },
      {
        id: "tariffs_and_sanctions",
        label: "Aranceles y sanciones",
        delta: balanceComponents.tariffs / ticksPerYear,
      },
      {
        id: "structural_anchor",
        label: "Ancla estructural por PIB",
        delta: balanceComponents.anchor / ticksPerYear,
      },
    ];
    if (balanceComponents.floor !== 0) {
      tradeBalanceDrivers.push({
        id: "floor_cap",
        label: "Piso en cero de los flujos",
        delta: balanceComponents.floor / ticksPerYear,
      });
    }

    const tradeBalanceMetric = createTrackedMetric(
      (previousExported - previousImported) / ticksPerYear,
      tradeBalanceDrivers,
    );
    const tariffRevenueMetric = createTrackedMetric(
      (previousImported / ticksPerYear) * country.trade.avgTariffRate,
      [
        {
          id: "import_volume",
          label: "Volumen importado",
          delta:
            ((importsBillionsUsd - previousImported) / ticksPerYear) *
            country.trade.avgTariffRate,
        },
      ],
    );

    const updatedCountry: CountryRuntimeState = {
      ...country,
      economy: { ...country.economy, exchangeRateIndex },
      trade: { ...country.trade, exportsBillionsUsd, importsBillionsUsd },
      fiscal: { ...country.fiscal, reservesBillionsUsd },
      lastTradeBalanceBillions: tradeBalanceMonthly,
    };

    countries[id] = updatedCountry;
    details[id] = {
      country: updatedCountry,
      tradeBalanceMonthly,
      tariffRevenueMonthly,
      exchangeRateDelta,
      tradeBalanceMetric,
      tariffRevenueMetric,
      exchangeRateMetric,
    };
  }

  const worldTradeVolumeMetric = createTrackedMetric(
    previousTotal,
    order.map((id) => ({
      id: `exports_${id}`,
      label: `Exportaciones de ${id}`,
      delta: (newExports[id] ?? 0) - (previousExports[id] ?? 0),
    })),
  );

  return {
    countries,
    bilateralTrade,
    worldTradeBillionsUsd: assertFinite(
      worldTradeBillionsUsd,
      "stepWorldTrade.worldTradeBillionsUsd",
    ),
    worldTradeVolumeMetric,
    details,
  };
}
