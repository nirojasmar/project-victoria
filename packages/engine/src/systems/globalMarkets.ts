/**
 * Mercados globales endógenos: tasa libre de riesgo, demanda mundial y precio
 * del petróleo/energía a partir del estado real de los 13 países.
 *
 * Función pura: no muta `world` ni sus subobjetos. Todos los coeficientes viven
 * en `config.globalMarkets`; ninguna regla depende del ID de un país.
 */

import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, monthlySmoothingToWeekly } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";
import type { GlobalMarketState, WorldState } from "../schema/worldState";

/** Entradas opcionales del paso global (shocks de eventos y estocasticidad). */
export interface GlobalMarketsStepInputs {
  /** Multiplicador del precio del petróleo por un evento (1 = sin shock). */
  oilPriceShockMultiplier?: number;
  /** Perturbación mensual del precio del petróleo (decimal, 0.02 = +2%). */
  stochasticOilDelta?: number;
  /** Perturbación del crecimiento anual de la demanda global (decimal). */
  stochasticDemandDelta?: number;
}

/** Resultado del paso global con la trazabilidad de los tres agregados. */
export interface GlobalMarketsStepResult {
  global: GlobalMarketState;
  worldGdp: TrackedMetric;
  globalOilPriceIndex: TrackedMetric;
  globalRiskFreeRate: TrackedMetric;
}

/**
 * Límite de seguridad para anualizar el crecimiento mensual antes de acotarlo:
 * evita `(1 + r)^12` desbordando con entradas absurdas. El resultado siempre se
 * acota después a `demandGrowthMinAnnual`/`demandGrowthMaxAnnual`.
 */
const MAX_SAFE_MONTHLY_GROWTH = 0.9;

/** Señal relativa saturada en `[-1, 1]`: 0 en el ancla. */
function relativeSignal(value: number, anchor: number): number {
  if (anchor <= 0) return 0;
  return clamp((value - anchor) / anchor, -1, 1);
}

/**
 * Construye la métrica de la tasa libre de riesgo global.
 *
 * - Con emisores de divisa de reserva: media ponderada por PIB de su bono a
 *   10 años, suavizada con `riskFreeRateSmoothingMonthly` y acotada a
 *   `[riskFreeRateMin, riskFreeRateMax]`. Los drivers son trazables por país.
 * - Sin emisores de reserva: la tasa converge hacia el ancla neutral
 *   `config.global.defaultRiskFreeRate` en lugar de retroalimentar los bonos de
 *   países no reserva (que se calculan a partir de esta misma tasa y la harían
 *   escalar sin límite).
 *
 * Función pura reutilizada por `stepGlobalMarkets` y por el cierre de tick de
 * `stepWorld`.
 */
export function computeGlobalRiskFreeRateMetric(
  countries: readonly CountryRuntimeState[],
  previousRiskFreeRate: number,
  config: EngineConfig,
): TrackedMetric {
  const { globalMarkets, global } = config;
  const riskFreeSmoothing = monthlySmoothingToWeekly(
    globalMarkets.riskFreeRateSmoothingMonthly,
  );
  const reserveCountries = countries.filter(
    (country) => country.fiscal.isReserveCurrency,
  );

  if (reserveCountries.length === 0) {
    return createTrackedMetric(
      previousRiskFreeRate,
      [
        {
          id: "default_risk_free_anchor",
          label: "Convergencia hacia la tasa libre de riesgo neutral",
          delta: riskFreeSmoothing * (global.defaultRiskFreeRate - previousRiskFreeRate),
        },
      ],
      [globalMarkets.riskFreeRateMin, globalMarkets.riskFreeRateMax],
    );
  }

  const rateCountries = reserveCountries;

  let yieldWeight = 0;
  const yieldByCountry = new Map<string, number>();
  for (const country of rateCountries) {
    const gdp = assertFinite(
      country.economy.gdpBillionsUsd,
      `computeGlobalRiskFreeRateMetric(${country.id}).gdp`,
    );
    const bondYield = assertFinite(
      country.fiscal.bondYield10y,
      `computeGlobalRiskFreeRateMetric(${country.id}).bondYield10y`,
    );
    yieldByCountry.set(country.id, bondYield);
    yieldWeight += Math.max(0, gdp);
  }

  const riskFreeDrivers: Driver[] = [];
  if (yieldWeight > 0) {
    for (const country of rateCountries) {
      const weight = Math.max(0, country.economy.gdpBillionsUsd) / yieldWeight;
      riskFreeDrivers.push({
        id: country.id,
        label: `Bono 10a de ${country.id} ponderado por PIB`,
        delta:
          riskFreeSmoothing *
          weight *
          ((yieldByCountry.get(country.id) ?? 0) - previousRiskFreeRate),
      });
    }
  }

  return createTrackedMetric(previousRiskFreeRate, riskFreeDrivers, [
    globalMarkets.riskFreeRateMin,
    globalMarkets.riskFreeRateMax,
  ]);
}

/**
 * Avanza un mes los mercados globales.
 *
 * - Tasa libre de riesgo: media ponderada por PIB del bono a 10 años de los
 *   emisores de divisa de reserva, suavizada con
 *   `riskFreeRateSmoothingMonthly`; sin emisores, converge hacia
 *   `config.global.defaultRiskFreeRate`.
 * - Demanda global: crecimiento mensual ponderado por PIB, anualizado y
 *   suavizado dentro de `[demandGrowthMinAnnual, demandGrowthMaxAnnual]`.
 * - Petróleo: demanda relativa (crecimiento mundial + peso de la industria)
 *   frente a oferta relativa (peso del sector `oilAndMining`), convergencia
 *   mensual hacia el precio fundamental, reversión suave hacia
 *   `oilPriceBase`, multiplicador de evento y shock estocástico opcional. El
 *   resultado se acota a `[oilPriceMin, oilPriceMax]`.
 */
export function stepGlobalMarkets(
  world: WorldState,
  inputs: GlobalMarketsStepInputs = {},
  config: EngineConfig = ENGINE_CONFIG,
): GlobalMarketsStepResult {
  const { globalMarkets, time } = config;
  const { ticksPerYear } = time;
  const oilIndexBase = assertFinite(
    globalMarkets.oilPriceBase,
    "stepGlobalMarkets.oilPriceBase",
  );
  if (oilIndexBase <= 0) {
    throw new RangeError(
      `stepGlobalMarkets.oilPriceBase debe ser mayor que 0, recibido ${oilIndexBase}.`,
    );
  }

  assertFinite(world.global.worldGdpBillionsUsd, "stepGlobalMarkets.worldGdp.previous");
  assertFinite(world.global.globalOilPriceIndex, "stepGlobalMarkets.oilPrice.previous");
  assertFinite(world.global.globalRiskFreeRate, "stepGlobalMarkets.riskFreeRate.previous");
  assertFinite(world.global.oilDemandIndex, "stepGlobalMarkets.oilDemand.previous");
  assertFinite(world.global.oilSupplyIndex, "stepGlobalMarkets.oilSupply.previous");
  assertFinite(
    world.global.globalDemandGrowthAnnual,
    "stepGlobalMarkets.demandGrowth.previous",
  );

  const countries: CountryRuntimeState[] = [];
  let worldGdp = 0;
  let weightedInflation = 0;
  let weightedMonthlyGrowth = 0;
  let worldTrade = 0;
  let totalSectorGdp = 0;
  let industryGdp = 0;
  let oilMiningGdp = 0;

  for (const id of world.countryOrder) {
    const country = world.countries[id];
    if (country === undefined) {
      throw new RangeError(`stepGlobalMarkets: falta el país "${id}" en world.countries.`);
    }
    const gdp = assertFinite(
      country.economy.gdpBillionsUsd,
      `stepGlobalMarkets(${id}).gdp`,
    );
    const growth = assertFinite(
      country.lastMonthlyGdpGrowth,
      `stepGlobalMarkets(${id}).lastMonthlyGdpGrowth`,
    );
    const inflation = assertFinite(
      country.economy.inflationRate,
      `stepGlobalMarkets(${id}).inflationRate`,
    );
    const industry = assertFinite(
      country.sectorGdpBillions.industry,
      `stepGlobalMarkets(${id}).industryGdp`,
    );
    const oilMining = assertFinite(
      country.sectorGdpBillions.oilAndMining,
      `stepGlobalMarkets(${id}).oilAndMiningGdp`,
    );
    const exports = assertFinite(
      country.trade.exportsBillionsUsd,
      `stepGlobalMarkets(${id}).exports`,
    );
    const otherSectors = assertFinite(
      country.sectorGdpBillions.agriculture +
        country.sectorGdpBillions.services +
        country.sectorGdpBillions.technology,
      `stepGlobalMarkets(${id}).otherSectorsGdp`,
    );

    countries.push(country);
    worldGdp += gdp;
    weightedInflation += inflation * gdp;
    weightedMonthlyGrowth += growth * gdp;
    worldTrade += exports;
    industryGdp += Math.max(0, industry);
    oilMiningGdp += Math.max(0, oilMining);
    totalSectorGdp +=
      Math.max(0, otherSectors) + Math.max(0, industry) + Math.max(0, oilMining);
  }

  const worldGdpMetric = createTrackedMetric(world.global.worldGdpBillionsUsd, [
    {
      id: "country_gdp_aggregate",
      label: "Suma del PIB de los países",
      delta: worldGdp - world.global.worldGdpBillionsUsd,
    },
  ]);

  // --- Tasa libre de riesgo -------------------------------------------------
  const previousRiskFreeRate = world.global.globalRiskFreeRate;
  const globalRiskFreeRateMetric = computeGlobalRiskFreeRateMetric(
    countries,
    previousRiskFreeRate,
    config,
  );

  // --- Demanda global -------------------------------------------------------
  const weightedMonthlyGrowthRate =
    worldGdp > 0 ? weightedMonthlyGrowth / worldGdp : 0;
  const safeMonthlyGrowth = clamp(
    weightedMonthlyGrowthRate,
    -MAX_SAFE_MONTHLY_GROWTH,
    MAX_SAFE_MONTHLY_GROWTH,
  );
  const annualizedGrowth =
    Math.pow(1 + safeMonthlyGrowth, ticksPerYear) - 1;
  const annualGrowthTarget = clamp(
    annualizedGrowth,
    globalMarkets.demandGrowthMinAnnual,
    globalMarkets.demandGrowthMaxAnnual,
  );
  const demandSmoothing = monthlySmoothingToWeekly(
    globalMarkets.demandGrowthSmoothingMonthly,
  );
  const globalDemandGrowthAnnual = clamp(
    world.global.globalDemandGrowthAnnual +
      demandSmoothing *
        (annualGrowthTarget - world.global.globalDemandGrowthAnnual) +
      assertFinite(
        inputs.stochasticDemandDelta ?? 0,
        "stepGlobalMarkets.stochasticDemandDelta",
      ),
    globalMarkets.demandGrowthMinAnnual,
    globalMarkets.demandGrowthMaxAnnual,
  );

  // --- Demanda y oferta relativas de petróleo -------------------------------
  const industryShare = totalSectorGdp > 0 ? industryGdp / totalSectorGdp : 0;
  const oilMiningShare = totalSectorGdp > 0 ? oilMiningGdp / totalSectorGdp : 0;

  const oilDemandTarget = clamp(
    oilIndexBase *
      (1 +
        globalMarkets.oilDemandGdpSensitivity * globalDemandGrowthAnnual +
        globalMarkets.oilDemandIndustrySensitivity *
          relativeSignal(industryShare, globalMarkets.oilIndustryShareAnchor)),
    globalMarkets.oilDemandMin,
    globalMarkets.oilDemandMax,
  );
  const oilDemandSmoothing = monthlySmoothingToWeekly(
    globalMarkets.oilDemandSmoothingMonthly,
  );
  const oilDemandIndex = clamp(
    world.global.oilDemandIndex +
      oilDemandSmoothing *
        (oilDemandTarget - world.global.oilDemandIndex),
    globalMarkets.oilDemandMin,
    globalMarkets.oilDemandMax,
  );

  const oilSupplyTarget = clamp(
    oilIndexBase *
      (1 +
        globalMarkets.oilSupplyShareSensitivity *
          relativeSignal(oilMiningShare, globalMarkets.oilMiningShareAnchor)),
    globalMarkets.oilSupplyMin,
    globalMarkets.oilSupplyMax,
  );
  const oilSupplySmoothing = monthlySmoothingToWeekly(
    globalMarkets.oilSupplySmoothingMonthly,
  );
  const oilSupplyIndex = clamp(
    world.global.oilSupplyIndex +
      oilSupplySmoothing *
        (oilSupplyTarget - world.global.oilSupplyIndex),
    globalMarkets.oilSupplyMin,
    globalMarkets.oilSupplyMax,
  );

  // --- Precio del petróleo --------------------------------------------------
  const safeSupply = Math.max(oilSupplyIndex, 1e-9);
  const fundamentalPrice =
    oilIndexBase * (oilDemandIndex / safeSupply);
  const shockMultiplier = clamp(
    assertFinite(
      inputs.oilPriceShockMultiplier ?? 1,
      "stepGlobalMarkets.oilPriceShockMultiplier",
    ),
    globalMarkets.oilShockMultiplierMin,
    globalMarkets.oilShockMultiplierMax,
  );
  const stochasticDelta = clamp(
    assertFinite(
      inputs.stochasticOilDelta ?? 0,
      "stepGlobalMarkets.stochasticOilDelta",
    ),
    -globalMarkets.oilStochasticDeltaMax,
    globalMarkets.oilStochasticDeltaMax,
  );

  const previousOilPrice = world.global.globalOilPriceIndex;
  // Convergencia semanal hacia el fundamental (no hacia la base fija).
  const oilPriceAdjustment = monthlySmoothingToWeekly(
    globalMarkets.oilPriceAdjustmentMonthly,
  );
  const oilPriceReversion = monthlySmoothingToWeekly(
    globalMarkets.oilPriceReversionMonthly,
  );
  const balanceAdjustment =
    oilPriceAdjustment *
    (fundamentalPrice - previousOilPrice);
  // El shock histórico se aplica una vez sobre el nivel previo, sin amortiguar.
  const eventAdjustment = previousOilPrice * (shockMultiplier - 1);
  const reversionAdjustment =
    oilPriceReversion *
    (oilIndexBase - previousOilPrice);
  const stochasticAdjustment = previousOilPrice * stochasticDelta;

  const globalOilPriceIndexMetric = createTrackedMetric(
    previousOilPrice,
    [
      {
        id: "oil_demand_supply_balance",
        label: "Balance entre demanda y oferta energética",
        delta: balanceAdjustment,
      },
      {
        id: "oil_event_shock",
        label: "Shock de precio por evento",
        delta: eventAdjustment,
      },
      {
        id: "oil_price_reversion",
        label: "Reversión hacia la base de capacidad",
        delta: reversionAdjustment,
      },
      {
        id: "oil_stochastic",
        label: "Perturbación estocástica",
        delta: stochasticAdjustment,
      },
    ],
    [globalMarkets.oilPriceMin, globalMarkets.oilPriceMax],
  );

  const global: GlobalMarketState = {
    ...world.global,
    worldGdpBillionsUsd: worldGdpMetric.value,
    worldInflationWeighted: assertFinite(
      worldGdp > 0 ? weightedInflation / worldGdp : 0,
      "stepGlobalMarkets.worldInflationWeighted",
    ),
    worldTradeBillionsUsd: assertFinite(
      worldTrade,
      "stepGlobalMarkets.worldTradeBillionsUsd",
    ),
    globalOilPriceIndex: globalOilPriceIndexMetric.value,
    globalRiskFreeRate: globalRiskFreeRateMetric.value,
    globalDemandGrowthAnnual,
    oilSupplyIndex,
    oilDemandIndex,
    globalOilPriceMetric: globalOilPriceIndexMetric,
  };

  return {
    global,
    worldGdp: worldGdpMetric,
    globalOilPriceIndex: globalOilPriceIndexMetric,
    globalRiskFreeRate: globalRiskFreeRateMetric,
  };
}
