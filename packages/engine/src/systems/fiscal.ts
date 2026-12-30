import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, monthlySmoothingToWeekly, roundTo } from "../core/math";
import { createTrackedMetric, type TrackedMetric } from "../core/tracked";
import { DEFAULT_ENACTED_LAWS } from "../schema/reforms";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
} from "../schema/simulationState";
import type { WorldState } from "../schema/worldState";
import {
  computeMegaprojectCapacity,
  computeMegaprojectWeeklyCosts,
  createDefaultMegaprojectCatalog,
  createDefaultUniqueMegaprojectCatalog,
} from "./megaprojects";

/** Entrada mínima del sistema comercial que consume finanzas públicas. */
export interface FiscalTradeInput {
  /** Aranceles recaudados en el mes, en miles de millones USD. */
  tariffRevenueMonthly: number;
  /** Subsidios productivos totales a recursos como fracción anual del PIB. */
  resourceSubsidiesPctGdp?: number;
  /** Gasto directo del mes por sobornos legislativos, en miles de millones USD. */
  legislativeBribeCostBillionsUsd?: number;
  /** Gasto semanal de obras de megaproyectos, en miles de millones USD. */
  megaprojectConstructionCostBillionsUsd?: number;
  /** Mantenimiento semanal de megaproyectos completados, en miles de millones USD. */
  megaprojectMaintenanceCostBillionsUsd?: number;
  /** Gasto directo del mes por sobornos de reformas macro, en miles de millones USD. */
  reformBribeCostBillionsUsd?: number;
  /** Eficiencia relativa de recaudación aportada por el ministro de Hacienda (decimal). */
  taxEfficiencyDelta?: number;
  /** Tributo neto de vasallaje del mes (tributo recibido - pagado), en miles de millones USD. */
  vassalTributeNetBillionsUsd?: number;
}

/** Resultado del paso mensual de finanzas públicas y deuda soberana. */
export interface FiscalStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  fiscalBalanceMetric: TrackedMetric;
  debtToGdpRatioMetric: TrackedMetric;
  bondYield10yMetric: TrackedMetric;
  /** Interés mensual efectivamente cargado sobre la deuda previa, en miles de millones USD. */
  interestServiceBillions: number;
  /** Ingresos mensuales sin filtrar (incluye componentes por debajo del umbral de drivers). */
  revenueMonthly: number;
  /** Gastos mensuales sin filtrar (incluye componentes por debajo del umbral de drivers). */
  expensesMonthly: number;
}

/**
 * Escala de calificación soberana del motor: índice 0 = AAA (mejor) y
 * 17 = CCC (peor), monótona de mejor a peor. Coincide con
 * `creditRatingScore` de los perfiles (1-18).
 */
const CREDIT_RATING_LABELS = [
  "AAA",
  "AA+",
  "AA",
  "AA-",
  "A+",
  "A",
  "A-",
  "BBB+",
  "BBB",
  "BBB-",
  "BB+",
  "BB",
  "BB-",
  "B+",
  "B",
  "B-",
  "CCC+",
  "CCC",
] as const;

/**
 * Prima de riesgo (rendimiento menos tasa libre de riesgo global) que separa
 * cada nota de la anterior. La última nota (CCC) absorbe el resto.
 */
const CREDIT_RATING_SPREAD_BOUNDS = [
  0.005, 0.01, 0.015, 0.02, 0.03, 0.04, 0.05, 0.065, 0.08, 0.1, 0.125, 0.15, 0.18, 0.22, 0.27,
  0.33, 0.4,
] as const;

/**
 * Cota de seguridad del rendimiento anual: por encima del 100% el interés
 * compondría la deuda más rápido de lo que el modelo puede representar.
 */
const MAX_ANNUAL_BOND_YIELD = 1;

/** Traduce una prima de riesgo a la escala 1-18 de `creditRatingScore`. */
function creditRatingFromSpread(spread: number): { score: number; label: string } {
  const safeSpread = Math.max(0, spread);
  const boundIndex = CREDIT_RATING_SPREAD_BOUNDS.findIndex((bound) => safeSpread <= bound);
  const score =
    boundIndex === -1 ? CREDIT_RATING_LABELS.length : boundIndex + 1;
  const label =
    CREDIT_RATING_LABELS[score - 1] ?? "CCC";
  return { score, label };
}

/**
 * Recalcula ingresos, gastos, deuda, rendimiento y calificación soberana del
 * mes. Función pura: no muta `country` ni `global`. Ver plan Fase 1, Tarea 3.3
 * y `docs/outline_tecnico_y_esquema_de_datos.md` §7.5.
 *
 * Unidades: PIB, deuda y flujos en miles de millones USD; tasas en decimales
 * anuales. Los flujos fiscales son mensuales y el rendimiento es anual.
 */
export interface FiscalDifficultyOptions {
  fiscalToleranceBonus?: number;
}

export function stepFiscal(
  country: CountryRuntimeState,
  global: GlobalEnvironmentState,
  tradeResult: FiscalTradeInput,
  config: EngineConfig,
  difficultyOptions: FiscalDifficultyOptions = {},
): FiscalStepResult {
  const { fiscal, time } = config;
  const ticksPerYear = time.ticksPerYear;

  const gdp = assertFinite(
    country.economy.gdpBillionsUsd,
    `stepFiscal(${country.id}).gdp`,
  );
  // Un PIB no positivo no permite ratios: se usa un denominador mínimo.
  const safeGdp = gdp > 0 ? gdp : 1e-9;
  const previousDebt = Math.max(
    fiscal.minDebtBillions,
    assertFinite(country.fiscal.debtBillionsUsd, `stepFiscal(${country.id}).debt`),
  );
  const previousRatio = assertFinite(
    country.fiscal.debtToGdpRatio,
    `stepFiscal(${country.id}).debtToGdpRatio`,
  );
  const previousYield = assertFinite(
    country.fiscal.bondYield10y,
    `stepFiscal(${country.id}).bondYield10y`,
  );
  const inflationRate = assertFinite(
    country.economy.inflationRate,
    `stepFiscal(${country.id}).inflationRate`,
  );
  const informalityRate = clamp(
    assertFinite(
      country.economy.informalityRate,
      `stepFiscal(${country.id}).informalityRate`,
    ),
    0,
    1,
  );
  const riskFreeRate = assertFinite(
    global.globalRiskFreeRate,
    `stepFiscal(${country.id}).globalRiskFreeRate`,
  );
  // El emisor de la divisa de reserva no puede usar su propia tasa global como
  // base: la tasa global persigue su bono y el lazo realimentaría sin punto fijo.
  const baseRate = country.fiscal.isReserveCurrency
    ? assertFinite(config.global.defaultRiskFreeRate, "stepFiscal.defaultRiskFreeRate")
    : riskFreeRate;
  // Un arancel negativo sería una subvención: la recaudación nunca resta.
  const tariffRevenue = Math.max(
    0,
    assertFinite(
      tradeResult.tariffRevenueMonthly,
      `stepFiscal(${country.id}).tariffRevenueMonthly`,
    ),
  );

  const resourceSubsidiesShare = Math.max(
    0,
    assertFinite(
      tradeResult.resourceSubsidiesPctGdp ?? 0,
      `stepFiscal(${country.id}).resourceSubsidiesPctGdp`,
    ),
  );
  const resourceSubsidiesMonthly = (safeGdp * resourceSubsidiesShare) / ticksPerYear;
  const legislativeBribeCostMonthly = Math.max(
    0,
    assertFinite(
      tradeResult.legislativeBribeCostBillionsUsd ?? 0,
      `stepFiscal(${country.id}).legislativeBribeCostBillionsUsd`,
    ),
  );
  const megaprojectConstructionCostMonthly = Math.max(
    0,
    assertFinite(
      tradeResult.megaprojectConstructionCostBillionsUsd ?? 0,
      `stepFiscal(${country.id}).megaprojectConstructionCostBillionsUsd`,
    ),
  );
  const megaprojectMaintenanceCostMonthly = Math.max(
    0,
    assertFinite(
      tradeResult.megaprojectMaintenanceCostBillionsUsd ?? 0,
      `stepFiscal(${country.id}).megaprojectMaintenanceCostBillionsUsd`,
    ),
  );
  const reformBribeCostMonthly = Math.max(
    0,
    assertFinite(
      tradeResult.reformBribeCostBillionsUsd ?? 0,
      `stepFiscal(${country.id}).reformBribeCostBillionsUsd`,
    ),
  );
  const taxEfficiencyDelta = clamp(
    assertFinite(
      tradeResult.taxEfficiencyDelta ?? 0,
      `stepFiscal(${country.id}).taxEfficiencyDelta`,
    ),
    -0.5,
    0.5,
  );
  const vassalTributeNetMonthly = assertFinite(
    tradeResult.vassalTributeNetBillionsUsd ?? 0,
    `stepFiscal(${country.id}).vassalTributeNetBillionsUsd`,
  );
  const vassalTributeRevenueMonthly = Math.max(0, vassalTributeNetMonthly);
  const vassalTributeExpenseMonthly = Math.max(0, -vassalTributeNetMonthly);

  // Base imponible formal: la informalidad reduce la base, no las tasas.
  const formalBase =
    safeGdp * clamp(1 - fiscal.formalBaseInformalityDiscount * informalityRate, 0, 1);

  const { income, corporate, consumption } = country.fiscal.taxRates;
  assertFinite(income, `stepFiscal(${country.id}).taxRates.income`);
  assertFinite(corporate, `stepFiscal(${country.id}).taxRates.corporate`);
  assertFinite(consumption, `stepFiscal(${country.id}).taxRates.consumption`);
  const extractiveGdp = assertFinite(
    country.sectorGdpBillions.oilAndMining,
    `stepFiscal(${country.id}).extractiveGdp`,
  );
  const otherRevenuePctGdp = assertFinite(
    country.fiscal.otherRevenuePctGdp,
    `stepFiscal(${country.id}).otherRevenuePctGdp`,
  );

  const incomeTaxMonthly =
    (formalBase * income * fiscal.revenueWeights.income) / ticksPerYear;
  const corporateTaxMonthly =
    (formalBase * corporate * fiscal.revenueWeights.corporate) / ticksPerYear;
  const consumptionTaxMonthly =
    (safeGdp * consumption * fiscal.revenueWeights.consumption) / ticksPerYear;
  const extractiveRevenueMonthly =
    (extractiveGdp * fiscal.extractiveRevenueRate) / ticksPerYear;
  const otherRevenueMonthly = (safeGdp * otherRevenuePctGdp) / ticksPerYear;

  // `taxCollection` es una fracción anual del PIB ya calibrada (positiva o
  // negativa); se cobra en cuarentaiochoavos como el resto de flujos.
  const structuralRevenue = country.structuralModifiers.flatMap((modifier) => {
    const effect = modifier.effects.taxCollection;
    if (effect === undefined) {
      return [];
    }
    return [
      {
        id: `structural_modifier:${modifier.id}`,
        label: modifier.name,
        delta:
          (safeGdp * assertFinite(effect, `stepFiscal(${country.id}).${modifier.id}`)) /
          ticksPerYear,
      },
    ];
  });
  const structuralRevenueMonthly = structuralRevenue.reduce(
    (sum, driver) => sum + driver.delta,
    0,
  );

  const taxEfficiencyRevenueMonthly =
    (incomeTaxMonthly + corporateTaxMonthly + consumptionTaxMonthly) * taxEfficiencyDelta;
  const revenueMonthly =
    incomeTaxMonthly +
    corporateTaxMonthly +
    consumptionTaxMonthly +
    taxEfficiencyRevenueMonthly +
    extractiveRevenueMonthly +
    otherRevenueMonthly +
    tariffRevenue +
    structuralRevenueMonthly +
    vassalTributeRevenueMonthly;

  let budgetShare = 0;
  for (const share of Object.values(country.fiscal.budgetPctGdp)) {
    budgetShare += assertFinite(share, `stepFiscal(${country.id}).budgetPctGdp`);
  }
  const spendingMonthly = (safeGdp * budgetShare) / ticksPerYear;
  const interestMonthly = (previousDebt * previousYield) / ticksPerYear;
  const expensesMonthly =
    spendingMonthly +
    interestMonthly +
    resourceSubsidiesMonthly +
    legislativeBribeCostMonthly +
    megaprojectConstructionCostMonthly +
    megaprojectMaintenanceCostMonthly +
    reformBribeCostMonthly +
    vassalTributeExpenseMonthly;

  // El saldo es un flujo mensual: se traza contra una base neutral de 0.
  const fiscalBalanceMetric = createTrackedMetric(0, [
    { id: "income_tax", label: "Impuesto a la renta", delta: incomeTaxMonthly },
    {
      id: "corporate_tax",
      label: "Impuesto a las sociedades",
      delta: corporateTaxMonthly,
    },
    {
      id: "consumption_tax",
      label: "IVA y consumo",
      delta: consumptionTaxMonthly,
    },
    {
      id: "extractive_revenue",
      label: "Rentas extractivas",
      delta: extractiveRevenueMonthly,
    },
    {
      id: "other_revenue",
      label: "Contribuciones sociales y otros ingresos",
      delta: otherRevenueMonthly,
    },
    { id: "tariff_revenue", label: "Aranceles", delta: tariffRevenue },
    ...(vassalTributeRevenueMonthly !== 0
      ? [{ id: "vassal_tribute_revenue", label: "Tributo de vasallos", delta: vassalTributeRevenueMonthly }]
      : []),
    ...(vassalTributeExpenseMonthly !== 0
      ? [{ id: "vassal_tribute_expense", label: "Tributo pagado a soberano", delta: -vassalTributeExpenseMonthly }]
      : []),
    ...structuralRevenue,
    ...(taxEfficiencyRevenueMonthly !== 0
      ? [
          {
            id: "cabinet_tax_efficiency",
            label: "Eficiencia de recaudación del gabinete",
            delta: taxEfficiencyRevenueMonthly,
          },
        ]
      : []),
    {
      id: "resource_subsidies",
      label: "Subsidios a recursos",
      delta: -resourceSubsidiesMonthly,
    },
    ...(legislativeBribeCostMonthly > 0
      ? [
          {
            id: "legislative_bribe_cost",
            label: "Sobornos legislativos",
            delta: -legislativeBribeCostMonthly,
          },
        ]
      : []),
    ...(megaprojectConstructionCostMonthly > 0
      ? [
          {
            id: "megaproject_construction_cost",
            label: "Obras de megaproyectos",
            delta: -megaprojectConstructionCostMonthly,
          },
        ]
      : []),
    ...(megaprojectMaintenanceCostMonthly > 0
      ? [
          {
            id: "megaproject_maintenance_cost",
            label: "Mantenimiento de megaproyectos",
            delta: -megaprojectMaintenanceCostMonthly,
          },
        ]
      : []),
    ...(reformBribeCostMonthly > 0
      ? [
          {
            id: "reform_bribe_cost",
            label: "Sobornos de reformas",
            delta: -reformBribeCostMonthly,
          },
        ]
      : []),
    { id: "public_spending", label: "Gasto público", delta: -spendingMonthly },
    { id: "interest_service", label: "Servicio de la deuda", delta: -interestMonthly },
  ]);

  // Un superávit amortiza deuda; el piso impide valores negativos.
  const deficit = expensesMonthly - revenueMonthly;
  const rawDebt = previousDebt + deficit;
  const maxDebtBillions = safeGdp * fiscal.maxDebtToGdpRatio;
  const flooredDebt = Math.max(fiscal.minDebtBillions, rawDebt);
  const debtBillionsUsd = Math.min(maxDebtBillions, flooredDebt);
  const rawRatio = rawDebt / safeGdp;
  const debtRatio = Math.min(fiscal.maxDebtToGdpRatio, debtBillionsUsd / safeGdp);

  const debtRatioDrivers = [
    {
      id: "gdp_denominator",
      label: "Efecto del PIB",
      delta: previousDebt / safeGdp - previousRatio,
    },
    { id: "fiscal_deficit", label: "Déficit del mes", delta: deficit / safeGdp },
    { id: "debt_floor", label: "Piso de deuda", delta: flooredDebt / safeGdp - rawRatio },
  ];
  if (debtBillionsUsd < flooredDebt) {
    // El ajuste absorbe además el redondeo acumulado para que el ratio quede en el techo exacto.
    let preCap = previousRatio;
    for (const driver of debtRatioDrivers) preCap += driver.delta;
    debtRatioDrivers.push({
      id: "debt_restructuring_cap",
      label: "Reestructuración soberana de deuda",
      delta: debtRatio - preCap,
    });
  }
  const debtToGdpRatioMetric = createTrackedMetric(
    previousRatio,
    debtRatioDrivers,
    [-Number.MAX_VALUE, fiscal.maxDebtToGdpRatio],
  );

  // Prima no lineal por deuda, más inflación y déficit anualizados.
  const debtExcess = Math.max(0, debtRatio - fiscal.debtPremiumThreshold);
  const debtPremium = Math.min(
    MAX_ANNUAL_BOND_YIELD,
    fiscal.debtPremiumCoefficient * debtExcess * debtExcess,
  );
  const inflationPremium = fiscal.inflationPassThrough * inflationRate;
  const annualDeficitShare = (deficit * ticksPerYear) / safeGdp;
  const deficitPremium = Math.min(
    MAX_ANNUAL_BOND_YIELD,
    fiscal.deficitPremiumCoefficient *
      Math.max(0, annualDeficitShare - fiscal.deficitPremiumThreshold),
  );
  const fiscalToleranceBonus = assertFinite(
    difficultyOptions.fiscalToleranceBonus ?? 0,
    `stepFiscal(${country.id}).fiscalToleranceBonus`,
  );
  const baseRiskPremium = debtPremium + inflationPremium + deficitPremium;
  const adjustedRiskPremium = Math.max(0, baseRiskPremium - fiscalToleranceBonus);
  const difficultyFiscalDelta = adjustedRiskPremium - baseRiskPremium;
  const rawTarget = baseRate + adjustedRiskPremium;
  const targetYield = Math.min(rawTarget, MAX_ANNUAL_BOND_YIELD);
  const targetAdjustment = targetYield - rawTarget;
  const smoothing = monthlySmoothingToWeekly(fiscal.yieldSmoothing);
  const rawNextYield = previousYield + smoothing * (targetYield - previousYield);
  const nextYield = Math.min(rawNextYield, MAX_ANNUAL_BOND_YIELD);
  const boundAdjustment = nextYield - rawNextYield;

  const bondYieldDrivers = [
    {
      id: "global_risk_free",
      label: "Tasa libre de riesgo global",
      delta: smoothing * (baseRate - previousYield),
    },
    { id: "debt_premium", label: "Prima por deuda/PIB", delta: smoothing * debtPremium },
    {
      id: "inflation_premium",
      label: "Prima de inflación",
      delta: smoothing * inflationPremium,
    },
    {
      id: "deficit_premium",
      label: "Prima por déficit",
      delta: smoothing * deficitPremium,
    },
    ...(difficultyFiscalDelta !== 0
      ? [
          {
            id: "difficulty_fiscal_margin",
            label: "Margen fiscal por dificultad",
            delta: smoothing * difficultyFiscalDelta,
          },
        ]
      : []),
    {
      id: "yield_bound",
      label: "Cota de rendimiento",
      delta: smoothing * targetAdjustment + boundAdjustment,
    },
  ];
  const bondYield10yMetric = createTrackedMetric(previousYield, bondYieldDrivers);

  const spread = Math.max(0, bondYield10yMetric.value - baseRate);
  const { score, label } = creditRatingFromSpread(spread);

  return {
    country: {
      ...country,
      fiscal: {
        ...country.fiscal,
        debtBillionsUsd,
        debtToGdpRatio: debtToGdpRatioMetric.value,
        bondYield10y: bondYield10yMetric.value,
        creditRating: label,
        creditRatingScore: score,
      },
      lastFiscalBalanceBillions: fiscalBalanceMetric.value,
    },
    fiscalBalanceMetric,
    debtToGdpRatioMetric,
    bondYield10yMetric,
    interestServiceBillions: interestMonthly,
    revenueMonthly,
    expensesMonthly,
  };
}

/** Desglose fiscal anualizado de las obras de un país, para el HUD. */
export interface ProjectBudgetSummary {
  baseAnnualFiscalBalanceBillions: number;
  activeConstructionAnnualCostBillions: number;
  completedMaintenanceAnnualCostBillions: number;
  netAnnualFiscalBalanceBillions: number;
  freeFiscalHeadroomBillions: number;
  activeSlotsUsed: number;
  maxConcurrentSlots: number;
}

/**
 * Resumen anualizado de obras (regionales y únicas) usando la misma función
 * semanal que `stepMegaprojects`/`stepFiscal`, con 48 ticks por año.
 */
export function computeProjectBudgetSummary(
  country: CountryRuntimeState,
  world: WorldState,
  config: EngineConfig = ENGINE_CONFIG,
): ProjectBudgetSummary {
  const ticksPerYear = config.time.ticksPerYear;
  const worldCountry = world.countries[country.id];
  const regions = country.regions ?? worldCountry?.regions ?? [];
  const laws = country.politicsV2?.enactedLaws ?? worldCountry?.politicsV2?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const policies = country.discretePolicies ?? world.discretePolicies?.[country.id];
  const countryForCapacity: CountryRuntimeState = policies === undefined ? country : { ...country, discretePolicies: policies };
  const weekly = computeMegaprojectWeeklyCosts(country, regions, {
    enactedLaws: laws,
    catalog: createDefaultMegaprojectCatalog(),
    uniqueCatalog: createDefaultUniqueMegaprojectCatalog(),
    config,
  });
  const active = roundTo(
    assertFinite(
      weekly.weeklyConstructionCostBillions * ticksPerYear,
      `projectBudgetSummary(${country.id}).activeConstruction`,
    ),
    6,
  );
  const maintenance = roundTo(
    assertFinite(
      weekly.weeklyMaintenanceCostBillions * ticksPerYear,
      `projectBudgetSummary(${country.id}).maintenance`,
    ),
    6,
  );
  const tariffRevenueMonthly = assertFinite(
    (country.trade.importsBillionsUsd / ticksPerYear) * country.trade.avgTariffRate,
    `projectBudgetSummary(${country.id}).tariffRevenue`,
  );
  const baseFiscal = stepFiscal(
    country,
    world.global,
    { tariffRevenueMonthly },
    config,
  );
  const base = roundTo(
    assertFinite(
      baseFiscal.fiscalBalanceMetric.value * ticksPerYear,
      `projectBudgetSummary(${country.id}).base`,
    ),
    6,
  );
  const net = roundTo(
    assertFinite(base - active - maintenance, `projectBudgetSummary(${country.id}).net`),
    6,
  );
  let activeSlotsUsed = 0;
  for (const region of regions) {
    for (const project of region.megaprojects) {
      if (project.phase !== "completed") activeSlotsUsed += 1;
    }
  }
  return {
    baseAnnualFiscalBalanceBillions: base,
    activeConstructionAnnualCostBillions: active,
    completedMaintenanceAnnualCostBillions: maintenance,
    netAnnualFiscalBalanceBillions: net,
    freeFiscalHeadroomBillions: Math.max(0, net),
    activeSlotsUsed,
    maxConcurrentSlots: computeMegaprojectCapacity(countryForCapacity, policies, config),
  };
}

/**
 * Escala la métrica semanal de saldo fiscal a su equivalente anualizado
 * (`× ticksPerYear`) preservando `value - previous === Σ drivers`.
 */
export function annualizeFiscalBalanceMetric(
  metric: TrackedMetric,
  config: EngineConfig = ENGINE_CONFIG,
): TrackedMetric {
  const factor = config.time.ticksPerYear;
  const previous = assertFinite(metric.previous * factor, "fiscal.annualize.previous");
  const drivers = metric.drivers.map((driver) => ({
    ...driver,
    delta: assertFinite(driver.delta * factor, `fiscal.annualize.${driver.id}`),
  }));
  return createTrackedMetric(previous, drivers);
}
