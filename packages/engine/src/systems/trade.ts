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
  return (safeValue - safeAnchor) / (safeValue + safeAnchor);
}

/**
 * Nivel de PPP implícito en el perfil: relación entre el PIB per cápita en
 * dólares PPP y el PIB per cápita nominal. Un valor >100 indica que el tipo de
 * cambio de mercado está más depreciado que su paridad de poder adquisitivo.
 */
function pppTargetIndex(country: CountryRuntimeState): number {
  const nominalPerCapita =
    country.demographics.populationMillions > 0
      ? (country.economy.gdpBillionsUsd / country.demographics.populationMillions) * 1000
      : 0;
  if (nominalPerCapita <= 0 || country.economy.gdpPerCapitaPppUsd <= 0) {
    return INDEX_BASE;
  }
  return (INDEX_BASE * country.economy.gdpPerCapitaPppUsd) / nominalPerCapita;
}

/**
 * Recalcula exportaciones, importaciones, reservas y tipo de cambio del mes.
 *
 * - Exportaciones: demanda global, competitividad cambiaria y precio del
 *   petróleo ponderado por la participación exportadora extractiva.
 * - Importaciones: crecimiento del PIB interno, aranceles y tipo de cambio.
 * - Tipo de cambio: saldo comercial (% del PIB) y diferencial de tasa real
 *   frente a la tasa libre de riesgo global; con reservas casi agotadas la
 *   depreciación se acelera. Las divisas de reserva amortiguan la deriva de
 *   mercado y todos los índices revierten suavemente hacia su nivel PPP.
 * - Reservas: saldo comercial más la cuenta financiera, que responde al
 *   diferencial de tasa real y al clima de inversión.
 *
 * Los efectos de nivel (tipo de cambio y petróleo) se aplican en doceavos hacia
 * un objetivo anclado a la participación inicial en el PIB, de modo que el flujo
 * converja a un nivel finito en vez de crecer cada mes con la señal de nivel.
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
  assertFinite(
    country.demographics.populationMillions,
    `stepTrade(${country.id}).population`,
  );
  assertFinite(
    country.economy.gdpPerCapitaPppUsd,
    `stepTrade(${country.id}).gdpPerCapitaPppUsd`,
  );
  assertFinite(
    country.baselineExportGdpShare,
    `stepTrade(${country.id}).baselineExportGdpShare`,
  );
  assertFinite(
    country.baselineImportGdpShare,
    `stepTrade(${country.id}).baselineImportGdpShare`,
  );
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

  // Anclas de nivel: objetivo proporcional al PIB con la participación inicial.
  // Si el PIB desaparece, se conserva el flujo previo para no colapsarlo.
  const gdp = country.economy.gdpBillionsUsd;
  const exportAnchor = gdp > 0 ? gdp * country.baselineExportGdpShare : previousExports;
  const importAnchor = gdp > 0 ? gdp * country.baselineImportGdpShare : previousImports;

  // Cambios mensuales de cada flujo, en miles de millones USD anualizados.
  // Demanda y PIB crecen sobre el flujo previo; los efectos de nivel convergen
  // al objetivo anclado. En el primer tick ancla y flujo previo coinciden, así
  // que el comportamiento de partida no cambia.
  const exportDemandChange =
    previousExports * trade.exportDemandElasticity * globalDemandMonthly;
  const exportExchangeChange =
    (exportAnchor * trade.exportExchangeRateElasticity * exchangeCompetitiveness) /
    monthsPerYear;
  const exportOilChange =
    (exportAnchor *
      trade.exportOilPriceElasticity *
      oilPriceSignal *
      country.trade.oilMiningExportShare) /
    monthsPerYear;
  const exportAnchorChange = (exportAnchor - previousExports) / monthsPerYear;

  const importDemandChange =
    previousImports * trade.importGdpElasticity * country.lastMonthlyGdpGrowth;
  // Fase 1 expone una sola elasticidad cambiaria; se reutiliza con signo
  // negativo porque la depreciación encarece las importaciones.
  const importExchangeChange =
    (-importAnchor * trade.exportExchangeRateElasticity * exchangeCompetitiveness) /
    monthsPerYear;
  const importTariffChange =
    (-importAnchor *
      trade.importTariffElasticity *
      (country.trade.avgTariffRate - trade.tariffNeutralRate)) /
    monthsPerYear;
  const importAnchorChange = (importAnchor - previousImports) / monthsPerYear;

  const unclampedExports =
    previousExports +
    exportDemandChange +
    exportExchangeChange +
    exportOilChange +
    exportAnchorChange;
  const unclampedImports =
    previousImports +
    importDemandChange +
    importExchangeChange +
    importTariffChange +
    importAnchorChange;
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

  // Cuenta financiera: el diferencial de tasa real atrae (o expulsa) capital en
  // proporción al tamaño de la economía y al clima de inversión.
  const investmentClimateSignal = clamp(
    assertFinite(country.investmentClimate, `stepTrade(${country.id}).investmentClimate`) /
      INDEX_BASE,
    0,
    1,
  );
  const capitalAccountMonthly = assertFinite(
    (gdp *
      trade.capitalAccountSensitivity *
      rateDifferential *
      investmentClimateSignal) /
      monthsPerYear,
    `stepTrade(${country.id}).capitalAccount`,
  );

  const reservesBillionsUsd = assertFinite(
    Math.max(0, previousReserves + tradeBalanceMonthly + capitalAccountMonthly),
    `stepTrade(${country.id}).reserves`,
  );
  // Umbral relativo al tamaño comercial: reservas bajas respecto de un mes de
  // importaciones, no un monto absoluto igual para todas las economías.
  const warningLevel =
    importsBillionsUsd > 0
      ? importsBillionsUsd * trade.reservesWarningThreshold
      : trade.reservesWarningThreshold;
  const reservesScarce = reservesBillionsUsd < warningLevel;

  // Amortiguador de divisa de reserva: suaviza la deriva de mercado para que un
  // déficit estructural no deprecie el índice sin límite. Se traza aparte.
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

  // Reversión suave hacia paridad de poder adquisitivo: un índice por encima
  // de su nivel PPP está depreciado en términos reales y tiende a apreciarse, y
  // viceversa. Evita que un país estabilizado colapse a un índice irreal.
  const pppAnchor = pppTargetIndex(country);
  const pppContribution =
    (-trade.pppReversionRate *
      saturatedDeviation(
        previousExchangeRate,
        `stepTrade(${country.id}).ppp`,
        pppAnchor,
      )) /
    monthsPerYear;

  const rawDelta = baseDepreciation + accelerationContribution + pppContribution;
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
      delta: exportDemandChange / monthsPerYear,
    },
    {
      id: "oil_price",
      label: "Precio del petróleo",
      delta: exportOilChange / monthsPerYear,
    },
    {
      id: "exchange_competitiveness",
      label: "Competitividad cambiaria",
      delta: (exportExchangeChange - importExchangeChange) / monthsPerYear,
    },
    {
      id: "domestic_gdp",
      label: "Crecimiento del PIB interno",
      delta: -importDemandChange / monthsPerYear,
    },
    {
      id: "tariffs",
      label: "Aranceles",
      delta: -importTariffChange / monthsPerYear,
    },
    {
      id: "level_anchor",
      label: "Convergencia al nivel de referencia",
      delta: (exportAnchorChange - importAnchorChange) / monthsPerYear,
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
