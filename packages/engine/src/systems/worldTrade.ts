import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";
import {
  MAX_TRADE_FRICTION,
  type BilateralTradeMatrix,
  type CountryId,
  type WorldState,
} from "../schema/worldState";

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

/** Base del índice cambiario y de precios: 100 = enero de 2022. */
const INDEX_BASE = 100;

/** Cotas de seguridad para la variación mensual del índice cambiario. */
const MAX_MONTHLY_DEPRECIATION = 0.5;
const MAX_MONTHLY_APPRECIATION = 0.5;

/**
 * Desviación relativa saturada en `(-1, 1)`: 0 en el ancla, positiva cuando el
 * valor la supera y acotada para que un shock extremo no dispare el flujo.
 */
function saturatedDeviation(
  value: number,
  label: string,
  anchor: number = INDEX_BASE,
): number {
  assertFinite(value, label);
  assertFinite(anchor, `${label}.anchor`);
  const safeValue = Math.max(0, value);
  const safeAnchor = Math.max(0, anchor);
  if (safeValue + safeAnchor === 0) {
    return 0;
  }
  return (safeValue - safeAnchor) / (safeValue + safeAnchor);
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
  demand: number;
  oil: number;
  exchange: number;
  tariffs: number;
  floor: number;
}

function zeroComponents(): FlowComponents {
  return { demand: 0, oil: 0, exchange: 0, tariffs: 0, floor: 0 };
}

function addComponents(target: FlowComponents, source: FlowComponents, sign = 1): void {
  target.demand += sign * source.demand;
  target.oil += sign * source.oil;
  target.exchange += sign * source.exchange;
  target.tariffs += sign * source.tariffs;
  target.floor += sign * source.floor;
}

/**
 * Actualiza el comercio bilateral entre todos los países del mundo.
 *
 * Cada flujo `F(i -> j)` se mueve hacia un objetivo de gravedad estructural
 * (`X_i * M_j / T`, la cuota que le correspondería con los márgenes previos)
 * ajustado por un factor de nivel: competitividad cambiaria relativa,
 * precio del petróleo ponderado por la cuota extractiva del exportador,
 * aranceles del importador y fricción bilateral (sanciones). La demanda del
 * importador incide directamente sobre el flujo previo. La convergencia es
 * mensual y acotada, de modo que los efectos de nivel no derivan de forma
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
  const { trade, time, worldTrade } = config;
  const { monthsPerYear } = time;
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
      rowTotal += assertFinite(
        world.bilateralTrade[exporter]?.[importer] ?? 0,
        `stepWorldTrade.previous(${exporter} -> ${importer})`,
      );
    }
    previousExports[exporter] = rowTotal;
    previousTotal += rowTotal;
  }
  for (const importer of order) {
    let columnTotal = 0;
    for (const exporter of order) {
      columnTotal += assertFinite(
        world.bilateralTrade[exporter]?.[importer] ?? 0,
        `stepWorldTrade.previous(${exporter} -> ${importer})`,
      );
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

      const previousFlow = assertFinite(
        world.bilateralTrade[exporter]?.[importer] ?? 0,
        `stepWorldTrade.previous(${exporter} -> ${importer})`,
      );
      const friction = clamp(
        assertFinite(
          world.tradeFrictions[exporter]?.[importer] ?? 0,
          `stepWorldTrade.friction(${exporter} -> ${importer})`,
        ),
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
      const rawTariffTerm =
        -worldTrade.tariffBarrierElasticity *
          (importerCountry.trade.avgTariffRate - trade.tariffNeutralRate) -
        worldTrade.frictionBarrierElasticity * friction;
      // El factor de nivel no puede ser negativo: si las barreras lo llevarían
      // por debajo de 0, se recorta y el recorte se atribuye a las barreras.
      const rawFactor = 1 + exchangeTerm + oilTerm + rawTariffTerm;
      const tariffTerm = rawTariffTerm + (rawFactor < 0 ? -rawFactor : 0);

      // Gravedad estructural: con los márgenes previos, la cuota bilateral
      // esperada es `X_i * M_j / T`. Es el ancla suave que evita la deriva.
      const gravityTarget =
        previousTotal > 0
          ? ((previousExports[exporter] ?? 0) * (previousImports[importer] ?? 0)) /
            previousTotal
          : previousFlow;
      const convergence = worldTrade.structuralAnchorRate / monthsPerYear;
      const anchorChange = (gravityTarget - previousFlow) * convergence;
      const exchangeChange = gravityTarget * exchangeTerm * convergence;
      const oilChange = gravityTarget * oilTerm * convergence;
      const tariffChange = gravityTarget * tariffTerm * convergence;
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
      (exportsBillionsUsd - importsBillionsUsd) / monthsPerYear,
      `stepWorldTrade(${id}).tradeBalanceMonthly`,
    );
    const tariffRevenueMonthly = assertFinite(
      (importsBillionsUsd / monthsPerYear) * country.trade.avgTariffRate,
      `stepWorldTrade(${id}).tariffRevenueMonthly`,
    );

    // Misma economía cambiaria y de reservas que `stepTrade`, aplicada a los
    // totales bilaterales del país.
    const balancePctGdp =
      country.economy.gdpBillionsUsd > 0
        ? (exportsBillionsUsd - importsBillionsUsd) / country.economy.gdpBillionsUsd
        : 0;
    const realRate = country.economy.centralBankRate - country.economy.inflationRate;
    const rateDifferential = realRate - world.global.globalRiskFreeRate;
    const monthlyAdjustment = trade.exchangeRateAdjustment / monthsPerYear;

    const balanceDepreciation = monthlyAdjustment * -balancePctGdp;
    const rateContribution = monthlyAdjustment * -rateDifferential;

    const investmentClimateSignal = clamp(
      assertFinite(country.investmentClimate, `stepWorldTrade(${id}).investmentClimate`) /
        INDEX_BASE,
      0,
      1,
    );
    const capitalAccountMonthly = assertFinite(
      (country.economy.gdpBillionsUsd *
        trade.capitalAccountSensitivity *
        rateDifferential *
        investmentClimateSignal) /
        monthsPerYear,
      `stepWorldTrade(${id}).capitalAccount`,
    );

    const reservesBillionsUsd = assertFinite(
      Math.max(
        0,
        country.fiscal.reservesBillionsUsd +
          tradeBalanceMonthly +
          capitalAccountMonthly,
      ),
      `stepWorldTrade(${id}).reserves`,
    );
    const warningLevel =
      importsBillionsUsd > 0
        ? importsBillionsUsd * trade.reservesWarningThreshold
        : trade.reservesWarningThreshold;
    const reservesScarce = reservesBillionsUsd < warningLevel;

    const reserveBuffer = country.fiscal.isReserveCurrency
      ? trade.reserveCurrencyAdjustmentBuffer
      : 1;
    const unbufferedBase = balanceDepreciation + rateContribution;
    const reserveBufferContribution = unbufferedBase * (reserveBuffer - 1);
    const baseDepreciation = unbufferedBase + reserveBufferContribution;
    const accelerationContribution =
      reservesScarce && baseDepreciation > 0
        ? baseDepreciation * (trade.depreciationAcceleration - 1)
        : 0;

    const previousExchangeRate = country.economy.exchangeRateIndex;
    const pppContribution =
      (-trade.pppReversionRate *
        saturatedDeviation(previousExchangeRate, `stepWorldTrade(${id}).ppp`)) /
      monthsPerYear;
    const inflationDrift =
      (trade.inflationDriftSensitivity *
        (country.economy.inflationRate - trade.globalInflationAnchor)) /
      monthsPerYear;

    const rawDelta =
      baseDepreciation + accelerationContribution + pppContribution + inflationDrift;
    const exchangeRateDelta = clamp(
      rawDelta,
      -MAX_MONTHLY_APPRECIATION,
      MAX_MONTHLY_DEPRECIATION,
    );
    const driverScale = rawDelta === 0 ? 0 : exchangeRateDelta / rawDelta;

    const exchangeRateIndex = assertFinite(
      previousExchangeRate * (1 + exchangeRateDelta),
      `stepWorldTrade(${id}).exchangeRateIndex`,
    );

    const exchangeRateDrivers: Driver[] = [
      {
        id: "trade_balance",
        label: "Balanza comercial",
        delta: balanceDepreciation * driverScale * previousExchangeRate,
      },
      {
        id: "real_rate_differential",
        label: "Diferencial de tasa real",
        delta: rateContribution * driverScale * previousExchangeRate,
      },
      {
        id: "reserve_currency_buffer",
        label: "Amortiguador de divisa de reserva",
        delta: reserveBufferContribution * driverScale * previousExchangeRate,
      },
      {
        id: "reserves_warning",
        label: "Reservas casi agotadas",
        delta: accelerationContribution * driverScale * previousExchangeRate,
      },
      {
        id: "ppp_reversion",
        label: "Reversión hacia paridad de poder adquisitivo",
        delta: pppContribution * driverScale * previousExchangeRate,
      },
      {
        id: "inflation_drift",
        label: "Diferencial de inflación frente al ancla global",
        delta: inflationDrift * driverScale * previousExchangeRate,
      },
    ];

    const exportComponents = exportDeltas[id];
    const importComponents = importDeltas[id];
    if (!exportComponents || !importComponents) {
      throw new RangeError(`stepWorldTrade: acumuladores ausentes para "${id}"`);
    }
    // El ancla de gravedad conserva los márgenes por construcción, así que su
    // efecto neto sobre el saldo es cero y no se traza como driver.
    const balanceComponents: FlowComponents = {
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
        delta: balanceComponents.demand / monthsPerYear,
      },
      {
        id: "oil_price",
        label: "Precio del petróleo",
        delta: balanceComponents.oil / monthsPerYear,
      },
      {
        id: "exchange_competitiveness",
        label: "Competitividad cambiaria",
        delta: balanceComponents.exchange / monthsPerYear,
      },
      {
        id: "tariffs_and_sanctions",
        label: "Aranceles y sanciones",
        delta: balanceComponents.tariffs / monthsPerYear,
      },
    ];
    if (balanceComponents.floor !== 0) {
      tradeBalanceDrivers.push({
        id: "floor_cap",
        label: "Piso en cero de los flujos",
        delta: balanceComponents.floor / monthsPerYear,
      });
    }

    const tradeBalanceMetric = createTrackedMetric(
      (previousExported - previousImported) / monthsPerYear,
      tradeBalanceDrivers,
    );
    const tariffRevenueMetric = createTrackedMetric(
      (previousImported / monthsPerYear) * country.trade.avgTariffRate,
      [
        {
          id: "import_volume",
          label: "Volumen importado",
          delta:
            ((importsBillionsUsd - previousImported) / monthsPerYear) *
            country.trade.avgTariffRate,
        },
      ],
    );
    const exchangeRateMetric = createTrackedMetric(
      previousExchangeRate,
      exchangeRateDrivers,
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
