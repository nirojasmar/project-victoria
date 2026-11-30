import type { EngineConfig } from "../config/constants";
import { annualToMonthlyRate, assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState, GlobalEnvironmentState } from "../schema/simulationState";

/**
 * Resultado del paso mensual de comercio exterior y tipo de cambio.
 * Los flujos comerciales son anualizados; el saldo y la recaudación son
 * flujos del mes en miles de millones USD.
 */
export interface TradeStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  /** Saldo comercial del mes, en miles de millones USD. */
  tradeBalanceMonthly: number;
  /** Recaudación arancelaria del mes, en miles de millones USD. */
  tariffRevenueMonthly: number;
  /**
   * Depreciación relativa del índice cambiario este mes, en decimal
   * (`0.01` = 1% de depreciación). Es la entrada que consume la inflación.
   */
  exchangeRateDelta: number;
  /** Saldo comercial mensual con la contribución de cada flujo. */
  tradeBalanceMetric: TrackedMetric;
  /** Recaudación arancelaria mensual con trazas. */
  tariffRevenueMetric: TrackedMetric;
  /** Índice cambiario con los drivers de su ajuste. */
  exchangeRateMetric: TrackedMetric;
}

/** Base del índice cambiario y de precios: 100 = enero de 2022. */
const INDEX_BASE = 100;

/** Cotas de seguridad para la variación mensual del índice cambiario. */
const MAX_MONTHLY_DEPRECIATION = 0.5;
const MAX_MONTHLY_APPRECIATION = 0.5;

/**
 * Desviación relativa saturada en `(-1, 1)`: 0 en la base, positiva cuando el
 * valor la supera y acotada para que un shock extremo no dispare el flujo.
 */
function saturatedDeviation(value: number, label: string): number {
  assertFinite(value, label);
  const safeValue = Math.max(0, value);
  return (safeValue - INDEX_BASE) / (safeValue + INDEX_BASE);
}

/** Variación que aporta un componente de crecimiento al saldo mensual. */
function balanceContribution(flowBillions: number, growthComponent: number, monthsPerYear: number): number {
  return (flowBillions * growthComponent) / monthsPerYear;
}

/**
 * Recalcula exportaciones, importaciones, reservas y tipo de cambio del mes.
 *
 * - Exportaciones: demanda global, competitividad cambiaria y precio del
 *   petróleo ponderado por la participación exportadora extractiva.
 * - Importaciones: crecimiento del PIB interno, aranceles y tipo de cambio.
 * - Tipo de cambio: saldo comercial (% del PIB) y diferencial de tasa real
 *   frente a la tasa libre de riesgo global; con reservas casi agotadas la
 *   depreciación se acelera.
 *
 * Los efectos de nivel (tipo de cambio y petróleo) se aplican en doceavos para
 * que el flujo converja gradualmente al nivel implícito por la elasticidad.
 * Función pura: no muta `country` ni `global`. Ver plan Fase 1, Tarea 3.1.
 */
export function stepTrade(
  country: CountryRuntimeState,
  global: GlobalEnvironmentState,
  config: EngineConfig,
): TradeStepResult {
  const { trade, time } = config;
  const { monthsPerYear } = time;

  assertFinite(country.trade.exportsBillionsUsd, `stepTrade(${country.id}).exports`);
  assertFinite(country.trade.importsBillionsUsd, `stepTrade(${country.id}).imports`);
  assertFinite(country.trade.avgTariffRate, `stepTrade(${country.id}).avgTariffRate`);
  assertFinite(country.economy.exchangeRateIndex, `stepTrade(${country.id}).exchangeRateIndex`);
  assertFinite(country.economy.centralBankRate, `stepTrade(${country.id}).centralBankRate`);
  assertFinite(country.economy.inflationRate, `stepTrade(${country.id}).inflationRate`);
  assertFinite(country.economy.gdpBillionsUsd, `stepTrade(${country.id}).gdp`);
  assertFinite(country.fiscal.reservesBillionsUsd, `stepTrade(${country.id}).reserves`);
  assertFinite(country.lastMonthlyGdpGrowth, `stepTrade(${country.id}).lastMonthlyGdpGrowth`);
  assertFinite(global.globalDemandGrowthAnnual, "stepTrade.globalDemandGrowthAnnual");
  assertFinite(global.globalRiskFreeRate, "stepTrade.globalRiskFreeRate");

  const previousExports = country.trade.exportsBillionsUsd;
  const previousImports = country.trade.importsBillionsUsd;
  const previousExchangeRate = country.economy.exchangeRateIndex;
  const previousReserves = country.fiscal.reservesBillionsUsd;

  const globalDemandMonthly = annualToMonthlyRate(global.globalDemandGrowthAnnual);
  const exchangeCompetitiveness = saturatedDeviation(
    previousExchangeRate,
    `stepTrade(${country.id}).exchangeCompetitiveness`,
  );
  const oilPriceSignal = saturatedDeviation(
    global.globalOilPriceIndex,
    "stepTrade.globalOilPriceIndex",
  );

  // Componentes del crecimiento de los flujos (decimales mensuales).
  const exportGrowthComponents = {
    global_demand: trade.exportDemandElasticity * globalDemandMonthly,
    exchange_competitiveness:
      (trade.exportExchangeRateElasticity * exchangeCompetitiveness) / monthsPerYear,
    oil_price:
      (trade.exportOilPriceElasticity * oilPriceSignal * country.trade.oilMiningExportShare) /
      monthsPerYear,
  };
  const importGrowthComponents = {
    // Fase 1 expone una sola elasticidad cambiaria; se reutiliza con signo
    // negativo porque la depreciación encarece las importaciones.
    exchange_competitiveness:
      (-trade.exportExchangeRateElasticity * exchangeCompetitiveness) / monthsPerYear,
    domestic_gdp: trade.importGdpElasticity * country.lastMonthlyGdpGrowth,
    tariffs:
      (-trade.importTariffElasticity *
        (country.trade.avgTariffRate - trade.tariffNeutralRate)) /
      monthsPerYear,
  };

  const exportGrowth =
    exportGrowthComponents.global_demand +
    exportGrowthComponents.exchange_competitiveness +
    exportGrowthComponents.oil_price;
  const importGrowth =
    importGrowthComponents.domestic_gdp +
    importGrowthComponents.tariffs +
    importGrowthComponents.exchange_competitiveness;

  const unclampedExports = previousExports * (1 + exportGrowth);
  const unclampedImports = previousImports * (1 + importGrowth);
  const exportsBillionsUsd = assertFinite(
    Math.max(0, unclampedExports),
    `stepTrade(${country.id}).newExports`,
  );
  const importsBillionsUsd = assertFinite(
    Math.max(0, unclampedImports),
    `stepTrade(${country.id}).newImports`,
  );

  const tradeBalanceMonthly = assertFinite(
    (exportsBillionsUsd - importsBillionsUsd) / monthsPerYear,
    `stepTrade(${country.id}).tradeBalanceMonthly`,
  );
  const tariffRevenueMonthly = assertFinite(
    (importsBillionsUsd / monthsPerYear) * country.trade.avgTariffRate,
    `stepTrade(${country.id}).tariffRevenueMonthly`,
  );

  // Saldo anualizado sobre PIB anual: la balanza mensual ya está dividida entre 12.
  const balancePctGdp =
    country.economy.gdpBillionsUsd > 0
      ? (exportsBillionsUsd - importsBillionsUsd) / country.economy.gdpBillionsUsd
      : 0;
  const realRate = country.economy.centralBankRate - country.economy.inflationRate;
  const rateDifferential = realRate - global.globalRiskFreeRate;
  const monthlyAdjustment = trade.exchangeRateAdjustment / monthsPerYear;

  // Un déficit (balance negativo) deprecia; una tasa real alta atrae capital.
  const balanceDepreciation = monthlyAdjustment * -balancePctGdp;
  const rateContribution = monthlyAdjustment * -rateDifferential;

  const reservesBillionsUsd = assertFinite(
    Math.max(0, previousReserves + tradeBalanceMonthly),
    `stepTrade(${country.id}).reserves`,
  );
  // Umbral relativo al tamaño comercial: reservas bajas respecto de un mes de
  // importaciones, no un monto absoluto igual para todas las economías.
  const warningLevel =
    importsBillionsUsd > 0
      ? importsBillionsUsd * trade.reservesWarningThreshold
      : trade.reservesWarningThreshold;
  const reservesScarce = reservesBillionsUsd < warningLevel;
  const baseDepreciation = balanceDepreciation + rateContribution;
  const accelerationContribution =
    reservesScarce && baseDepreciation > 0
      ? baseDepreciation * (trade.depreciationAcceleration - 1)
      : 0;

  const rawDelta = baseDepreciation + accelerationContribution;
  const exchangeRateDelta = clamp(
    rawDelta,
    -MAX_MONTHLY_APPRECIATION,
    MAX_MONTHLY_DEPRECIATION,
  );
  // Si las cotas recortan el ajuste, se escala cada driver en la misma
  // proporción para que su suma siga explicando el cambio exacto del índice.
  const driverScale = rawDelta === 0 ? 0 : exchangeRateDelta / rawDelta;

  const exchangeRateIndex = assertFinite(
    previousExchangeRate * (1 + exchangeRateDelta),
    `stepTrade(${country.id}).newExchangeRateIndex`,
  );

  const exchangeDrivers: Driver[] = [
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
      id: "reserves_warning",
      label: "Reservas casi agotadas",
      delta: accelerationContribution * driverScale * previousExchangeRate,
    },
  ];

  const exchangeRateMetric = createTrackedMetric(previousExchangeRate, exchangeDrivers);

  // El piso en 0 recorta los flujos cuando el shock los haría negativos; la
  // diferencia se traza como driver propio para que la suma siga explicando el
  // saldo exacto.
  const floorCapDelta =
    (exportsBillionsUsd - unclampedExports) / monthsPerYear -
    (importsBillionsUsd - unclampedImports) / monthsPerYear;

  const tradeBalanceDrivers: Driver[] = [
    {
      id: "global_demand",
      label: "Demanda global",
      delta: balanceContribution(previousExports, exportGrowthComponents.global_demand, monthsPerYear),
    },
    {
      id: "oil_price",
      label: "Precio del petróleo",
      delta: balanceContribution(previousExports, exportGrowthComponents.oil_price, monthsPerYear),
    },
    {
      id: "exchange_competitiveness",
      label: "Competitividad cambiaria",
      delta:
        balanceContribution(
          previousExports,
          exportGrowthComponents.exchange_competitiveness,
          monthsPerYear,
        ) -
        balanceContribution(
          previousImports,
          importGrowthComponents.exchange_competitiveness,
          monthsPerYear,
        ),
    },
    {
      id: "domestic_gdp",
      label: "Crecimiento del PIB interno",
      delta: -balanceContribution(
        previousImports,
        importGrowthComponents.domestic_gdp,
        monthsPerYear,
      ),
    },
    {
      id: "tariffs",
      label: "Aranceles",
      delta: -balanceContribution(previousImports, importGrowthComponents.tariffs, monthsPerYear),
    },
  ];
  if (floorCapDelta !== 0) {
    tradeBalanceDrivers.push({
      id: "floor_cap",
      label: "Piso en cero de los flujos",
      delta: floorCapDelta,
    });
  }

  const tradeBalanceMetric = createTrackedMetric(
    (previousExports - previousImports) / monthsPerYear,
    tradeBalanceDrivers,
  );

  const tariffRevenueMetric = createTrackedMetric(
    (previousImports / monthsPerYear) * country.trade.avgTariffRate,
    [
      {
        id: "import_volume",
        label: "Volumen importado",
        delta:
          ((importsBillionsUsd - previousImports) / monthsPerYear) * country.trade.avgTariffRate,
      },
    ],
  );

  return {
    country: {
      ...country,
      economy: { ...country.economy, exchangeRateIndex },
      trade: { ...country.trade, exportsBillionsUsd, importsBillionsUsd },
      fiscal: { ...country.fiscal, reservesBillionsUsd },
      lastTradeBalanceBillions: tradeBalanceMonthly,
    },
    tradeBalanceMonthly,
    tariffRevenueMonthly,
    exchangeRateDelta,
    tradeBalanceMetric,
    tariffRevenueMetric,
    exchangeRateMetric,
  };
}
