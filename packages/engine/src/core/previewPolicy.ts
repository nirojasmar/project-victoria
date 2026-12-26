import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { getDifficultyPreset } from "../config/difficulty";
import { assertFinite, clamp } from "../core/math";
import type { CountryRuntimeState, PolicyDecisions } from "../schema/simulationState";
import type { CountryId, WorldState } from "../schema/worldState";
import {
  RESOURCE_IDS,
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createDefaultResourceStateMap,
  type CountryResourcesState,
  type ResourceId,
} from "../schema/resources";
import { stepDemographics } from "../systems/demographics";
import { stepEconomy } from "../systems/economy";
import { type FiscalDifficultyOptions, stepFiscal } from "../systems/fiscal";
import { stepInflation } from "../systems/inflation";
import { type InfrastructureId, stepInfrastructure } from "../systems/infrastructure";
import { computeInvestmentClimateTarget, stepInvestmentClimate } from "../systems/investment";
import { stepLabor } from "../systems/labor";
import { POLICY_LIMITS, applyPolicies } from "../systems/policies";
import { stepPolitics } from "../systems/politics";
import {
  createDefaultResourceCatalogMap,
  mergeResourcePolicyPatch,
  stepResources,
} from "../systems/resources";
import { computeSecurityEquilibrium } from "../systems/security";
import { stepTrade } from "../systems/trade";
import { aggregateRegionsToCountry } from "../systems/regions";

/** Dirección estimada de una variable tras aplicar las políticas preparadas. */
export type PreviewDirection = "up" | "down" | "neutral";

/** Magnitud cualitativa del efecto estimado. */
export type PreviewMagnitude = "none" | "low" | "medium" | "high";

/** Variables con efecto direccional en la previsión. */
export type PreviewMetric =
  | "investmentClimate"
  | "informalityRate"
  | "inflationRate"
  | "infrastructure"
  | "securityIndex"
  | "tradeBalance"
  | "resourceProduction"
  | "resourceTrade";

/** Efecto estimado sobre una variable, con lectura legible para la interfaz. */
export interface DirectionalEffect {
  metric: PreviewMetric;
  direction: PreviewDirection;
  magnitude: PreviewMagnitude;
  /** Resumen en español del sentido y la causa del efecto. */
  summary: string;
}

/** Cambio anualizado estimado de las finanzas públicas, en miles de millones USD. */
export interface FiscalDeltaAnnualBillions {
  revenue: number;
  spending: number;
  balance: number;
}

/** Postura monetaria resultante de la tasa real proyectada. */
export type MonetaryPosture = "restrictive" | "neutral" | "accommodative";

/** Tasa real proyectada (`r_BC - π`) y su postura tipada. */
export interface RealInterestRatePreview {
  value: number;
  posture: MonetaryPosture;
  label: string;
}

/** Nivel actual y proyectado de un equilibrio. */
export interface EquilibriumPreview {
  current: number;
  projected: number;
}

/** Equilibrio de infraestructura global y por índice físico. */
export interface InfrastructureEquilibriumPreview extends EquilibriumPreview {
  breakdown: Record<InfrastructureId, EquilibriumPreview>;
}

/** Previsión completa del impacto de un paquete de políticas. */
export interface PolicyImpactPreview {
  fiscalDeltaAnnualBillions: FiscalDeltaAnnualBillions;
  realInterestRate: RealInterestRatePreview;
  immediateApprovalDelta: number;
  directionalEffects: DirectionalEffect[];
  warnings: string[];
  securityEquilibrium: EquilibriumPreview;
  infrastructureEquilibrium: InfrastructureEquilibriumPreview;
}

const INFRASTRUCTURE_IDS: readonly InfrastructureId[] = ["energy", "transport", "telecom"];

const TAX_KEYS = ["income", "corporate", "consumption"] as const;
const BUDGET_KEYS = [
  "infrastructure",
  "education",
  "healthAndSocial",
  "researchAndDev",
  "defense",
  "adminAndJustice",
] as const;

const TAX_LABELS: Record<(typeof TAX_KEYS)[number], string> = {
  income: "impuesto a la renta",
  corporate: "impuesto corporativo",
  consumption: "IVA",
};

const METRIC_LABELS: Record<PreviewMetric, string> = {
  investmentClimate: "Clima de inversión",
  informalityRate: "Informalidad",
  inflationRate: "Inflación",
  infrastructure: "Infraestructura",
  securityIndex: "Seguridad interior",
  tradeBalance: "Balanza comercial",
  resourceProduction: "Producción de recursos",
  resourceTrade: "Comercio de recursos",
};

const METRIC_CAUSES: Record<PreviewMetric, string> = {
  investmentClimate: "por impuestos y gasto público",
  informalityRate: "por la carga de impuestos directos y el gasto institucional",
  inflationRate: "por la tasa de interés y el tipo de cambio",
  infrastructure: "por el gasto público en infraestructura",
  securityIndex: "por el gasto en defensa, justicia y educación",
  tradeBalance: "por aranceles y tipo de cambio",
  resourceProduction: "por subsidios y postura regulatoria de recursos",
  resourceTrade: "por aranceles específicos de recursos",
};

/** Umbrales de magnitud: por debajo del primero es `low`, luego `medium`, luego `high`. */
const MAGNITUDE_THRESHOLDS: Record<PreviewMetric, readonly [number, number]> = {
  investmentClimate: [1, 3],
  informalityRate: [0.0002, 0.0006],
  inflationRate: [0.0001, 0.0005],
  infrastructure: [2, 6],
  securityIndex: [2, 6],
  tradeBalance: [0.002, 0.01],
  resourceProduction: [0.05, 0.2],
  resourceTrade: [0.005, 0.02],
};

const DEFAULT_RESOURCE_CATALOG = createDefaultResourceCatalogMap();

function fallbackResources(): CountryResourcesState {
  return {
    policies: createDefaultResourcePolicyMap(),
    endowments: {
      food: 0,
      energy: 0,
      minerals: 0,
      materials: 0,
      machinery: 0,
      pharma: 0,
      electronics: 0,
      armaments: 0,
    },
    states: createDefaultResourceStateMap(),
  };
}

function totalResourceProduction(resources: CountryResourcesState): number {
  let total = 0;
  for (const id of RESOURCE_IDS) total += resources.states[id].production;
  return total;
}

function averageResourceTariff(
  resources: CountryResourcesState,
  patch?: Partial<Record<ResourceId, Partial<{ tariffRate: number }>>>,
): number {
  // Ponderado por demanda real: un recurso sin demanda no experimenta comercio
  // y su arancel no debe inclinar el pronóstico (los destinos con demanda 0 se saltan).
  let weighted = 0;
  let totalDemand = 0;
  for (const id of RESOURCE_IDS) {
    const demand = resources.states[id].demand;
    if (!(demand > 0)) continue;
    const rate = patch?.[id]?.tariffRate ?? resources.policies[id].tariffRate;
    weighted += assertFinite(rate, `previewPolicyImpact.resourceTariff.${id}`) * demand;
    totalDemand += demand;
  }
  return totalDemand > 0 ? weighted / totalDemand : 0;
}

/** Por debajo de este delta el efecto se considera nulo (ruido numérico). */
const DIRECTION_EPSILON = 1e-12;

const MAGNITUDE_LABELS: Record<PreviewMagnitude, string> = {
  none: "",
  low: "bajo",
  medium: "medio",
  high: "alto",
};

const NEUTRAL_REAL_RATE_BAND = 0.01;

const POSTURE_LABELS: Record<MonetaryPosture, string> = {
  restrictive: "Restrictiva: la tasa real supera el rango neutral.",
  neutral: "Neutral: la tasa real se mantiene cerca del nivel neutral.",
  accommodative: "Expansiva: la tasa real está por debajo del rango neutral.",
};

/**
 * Estado estacionario de cada índice de infraestructura con el gasto actual:
 * el nivel en el que la inversión pública compensa el desgaste y los lastres
 * estructurales. Reutiliza las mismas constantes y fórmula que
 * `stepInfrastructure`, sin avanzar el estado.
 */
export function computeInfrastructureEquilibrium(
  country: CountryRuntimeState,
  config: EngineConfig = ENGINE_CONFIG,
): Record<InfrastructureId, number> {
  const { infrastructure, time } = config;
  const corruptionEfficiency = clamp(
    1 -
      (country.economy.informalityRate * infrastructure.maxIndex) /
        infrastructure.corruptionPenaltyDivisor,
    0,
    1,
  );
  const structuralWeekly = country.structuralModifiers.reduce(
    (total, modifier) => total + (modifier.effects.transport ?? 0) / time.ticksPerYear,
    0,
  );
  const regions = country.regions;
  const regionalAggregates =
    regions !== undefined && regions.length > 0
      ? aggregateRegionsToCountry(regions, config)
      : undefined;
  const regionalWeekly = (id: InfrastructureId, baseStructural: number): number => {
    if (regionalAggregates === undefined) return baseStructural;
    const { aggregation } = config.regions;
    const megaprojectDelta = regionalAggregates[id] / time.ticksPerYear;
    const developmentScore =
      regionalAggregates.weightedPrivateDevelopment +
      (regionalAggregates.averageTier - 1) * aggregation.tierInfrastructureBonusPerTier;
    const developmentSignal = clamp(
      (developmentScore - aggregation.infrastructureDevelopmentNeutral) /
        aggregation.infrastructureDevelopmentSpan,
      -aggregation.infrastructureDevelopmentSignalBound,
      aggregation.infrastructureDevelopmentSignalBound,
    );
    const developmentDelta =
      aggregation.infrastructureDevelopmentWeeklySensitivity[id] * developmentSignal;
    return baseStructural + megaprojectDelta + developmentDelta;
  };

  const result: Record<InfrastructureId, number> = {
    energy: infrastructure.minIndex,
    transport: infrastructure.minIndex,
    telecom: infrastructure.minIndex,
  };

  for (const id of INFRASTRUCTURE_IDS) {
    const investmentCoefficient =
      (infrastructure.spendingEfficiency[id] / time.weeksPerMonth) *
      country.fiscal.budgetPctGdp.infrastructure *
      corruptionEfficiency;
    const structural = regionalWeekly(id, id === "transport" ? structuralWeekly : 0);
    let equilibrium: number;
    if (investmentCoefficient <= 0) {
      const netStructuralWeekly =
        structural - infrastructure.monthlyDepreciation[id] / time.weeksPerMonth;
      equilibrium =
        netStructuralWeekly > 0
          ? infrastructure.maxIndex
          : netStructuralWeekly < 0
            ? infrastructure.minIndex
            : clamp(
                country.infrastructure[id],
                infrastructure.minIndex,
                infrastructure.maxIndex,
              );
    } else {
      equilibrium =
        infrastructure.diminishingReturnsScale *
        (1 -
          (infrastructure.monthlyDepreciation[id] / time.weeksPerMonth - structural) /
            investmentCoefficient);
    }
    result[id] = assertFinite(
      clamp(equilibrium, infrastructure.minIndex, infrastructure.maxIndex),
      `computeInfrastructureEquilibrium(${country.id}).${id}`,
    );
  }

  return result;
}

function averageInfrastructure(indexes: Record<InfrastructureId, number>): number {
  return (
    INFRASTRUCTURE_IDS.reduce((total, id) => total + indexes[id], 0) /
    INFRASTRUCTURE_IDS.length
  );
}

interface FiscalSnapshot {
  revenue: number;
  spending: number;
  balance: number;
}

function fiscalSnapshot(
  country: CountryRuntimeState,
  world: WorldState,
  tariffRevenueMonthly: number,
  config: EngineConfig,
  difficultyOptions: FiscalDifficultyOptions,
  resourceSubsidiesPctGdp = 0,
): FiscalSnapshot {
  const result = stepFiscal(
    country,
    world.global,
    { tariffRevenueMonthly, resourceSubsidiesPctGdp },
    config,
    difficultyOptions,
  );
  return {
    revenue: result.revenueMonthly,
    spending: result.expensesMonthly,
    balance: result.fiscalBalanceMetric.value,
  };
}

function tariffRevenue(country: CountryRuntimeState, rate: number, config: EngineConfig): number {
  return (country.trade.importsBillionsUsd / config.time.ticksPerYear) * rate;
}

function magnitudeOf(
  absoluteDelta: number,
  thresholds: readonly [number, number],
): PreviewMagnitude {
  if (absoluteDelta < thresholds[0]) return "low";
  if (absoluteDelta < thresholds[1]) return "medium";
  return "high";
}

function effectOf(metric: PreviewMetric, delta: number): DirectionalEffect {
  assertFinite(delta, `previewPolicyImpact.${metric}`);
  const direction: PreviewDirection =
    Math.abs(delta) <= DIRECTION_EPSILON ? "neutral" : delta > 0 ? "up" : "down";
  const magnitude: PreviewMagnitude =
    direction === "neutral" ? "none" : magnitudeOf(Math.abs(delta), MAGNITUDE_THRESHOLDS[metric]);
  const verb =
    direction === "up" ? "sube" : direction === "down" ? "baja" : "se mantiene estable";
  const impact = direction === "neutral" ? "" : ` (impacto ${MAGNITUDE_LABELS[magnitude]})`;

  return {
    metric,
    direction,
    magnitude,
    summary: `${METRIC_LABELS[metric]}: ${verb}${impact} ${METRIC_CAUSES[metric]}.`,
  };
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)} %`;
}

function collectWarnings(
  current: CountryRuntimeState,
  staged: PolicyDecisions,
): string[] {
  const warnings: string[] = [];
  const requestedBudget = { ...current.fiscal.budgetPctGdp, ...staged.budgetPctGdp };
  const requestedTotal = BUDGET_KEYS.reduce((total, key) => total + requestedBudget[key], 0);

  if (requestedTotal > POLICY_LIMITS.budgetTotalMax) {
    warnings.push(
      `Gasto presupuestario total ${formatPercent(requestedTotal)} del PIB supera el tope de ${formatPercent(
        POLICY_LIMITS.budgetTotalMax,
      )} y será reescalado.`,
    );
  } else if (requestedTotal < POLICY_LIMITS.budgetTotalMin) {
    warnings.push(
      `Gasto presupuestario total ${formatPercent(requestedTotal)} del PIB está por debajo del mínimo de ${formatPercent(
        POLICY_LIMITS.budgetTotalMin,
      )} y será reescalado.`,
    );
  }

  const clampWarning = (label: string, value: number | undefined, min: number, max: number) => {
    if (value === undefined || (value >= min && value <= max)) return;
    warnings.push(
      `${label} ${formatPercent(value)} está fuera del rango permitido y se ajustará a ${formatPercent(
        clamp(value, min, max),
      )}.`,
    );
  };

  const taxRates = staged.taxRates;
  if (taxRates) {
    for (const key of TAX_KEYS) {
      clampWarning(
        TAX_LABELS[key],
        taxRates[key],
        POLICY_LIMITS.taxRateMin,
        POLICY_LIMITS.taxRateMax,
      );
    }
  }
  clampWarning(
    "Tasa del Banco Central",
    staged.centralBankRate,
    POLICY_LIMITS.centralBankRateMin,
    POLICY_LIMITS.centralBankRateMax,
  );
  clampWarning(
    "Arancel medio",
    staged.avgTariffRate,
    POLICY_LIMITS.tariffRateMin,
    POLICY_LIMITS.tariffRateMax,
  );

  return warnings;
}

function postureOf(
  realRate: number,
  neutralRealRate: number,
): { posture: MonetaryPosture; label: string } {
  const posture: MonetaryPosture =
    realRate > neutralRealRate + NEUTRAL_REAL_RATE_BAND
      ? "restrictive"
      : realRate < neutralRealRate - NEUTRAL_REAL_RATE_BAND
        ? "accommodative"
        : "neutral";
  return { posture, label: POSTURE_LABELS[posture] };
}

/**
 * Previsión pura del impacto de un paquete de políticas sobre un país, sin
 * avanzar ticks ni mutar `world`. Usa los mismos sistemas y constantes que la
 * simulación real para que los signos coincidan con el resultado de `stepWorld`.
 */
export function previewPolicyImpact(
  world: WorldState,
  countryId: CountryId,
  staged: PolicyDecisions,
  config: EngineConfig = ENGINE_CONFIG,
): PolicyImpactPreview {
  const current = world.countries[countryId];
  if (!current) {
    throw new RangeError(`previewPolicyImpact: país inexistente "${countryId}"`);
  }

  const applied = applyPolicies(current, staged);
  const projected = applied.country;

  const currentTrade = stepTrade(current, world.global, config);
  const projectedTrade = stepTrade(projected, world.global, config);

  const difficulty =
    countryId === world.playerCountryId
      ? getDifficultyPreset(world.difficulty)
      : getDifficultyPreset("standard");
  const fiscalDifficultyOptions = { fiscalToleranceBonus: -difficulty.riskPremiumDelta };

  const resourcePrices = world.global.resourcePrices ?? createDefaultResourcePriceMap();
  const currentResources = world.resources?.[countryId] ?? fallbackResources();
  const projectedResources: CountryResourcesState = {
    ...currentResources,
    policies: mergeResourcePolicyPatch(
      currentResources.policies,
      staged.resourcePolicies,
    ),
  };
  const currentResourceStep = stepResources(
    current,
    currentResources,
    resourcePrices,
    DEFAULT_RESOURCE_CATALOG,
    config,
  );
  const projectedResourceStep = stepResources(
    projected,
    projectedResources,
    resourcePrices,
    DEFAULT_RESOURCE_CATALOG,
    config,
  );

  const currentFiscal = fiscalSnapshot(
    current,
    world,
    tariffRevenue(current, current.trade.avgTariffRate, config),
    config,
    fiscalDifficultyOptions,
    currentResourceStep.totalSubsidyPctGdp,
  );
  const projectedFiscal = fiscalSnapshot(
    projected,
    world,
    tariffRevenue(projected, projected.trade.avgTariffRate, config),
    config,
    fiscalDifficultyOptions,
    projectedResourceStep.totalSubsidyPctGdp,
  );
  const annualize = (monthlyDelta: number) =>
    assertFinite(
      monthlyDelta * config.time.ticksPerYear,
      "previewPolicyImpact.fiscalDeltaAnnualBillions",
    );

  const currentInfrastructure = computeInfrastructureEquilibrium(current, config);
  const projectedInfrastructure = computeInfrastructureEquilibrium(projected, config);

  const politics = stepPolitics(
    current,
    { taxChangeDelta: applied.taxChangeDelta, monthlyGdpPerCapitaGrowth: 0 },
    config,
    {
      approvalDecayMultiplier: difficulty.approvalDecayMultiplier,
      approvalRecoveryMultiplier: difficulty.approvalRecoveryMultiplier,
    },
  );
  const immediateApprovalDelta = assertFinite(
    politics.governmentApproval.drivers.find((driver) => driver.id === "tax_change")?.delta ?? 0,
    "previewPolicyImpact.immediateApprovalDelta",
  );

  const currentDemographics = stepDemographics(current);
  const currentInfrastructureStep = stepInfrastructure(currentDemographics, config);
  const currentInvestment = stepInvestmentClimate(
    currentInfrastructureStep.country,
    currentInfrastructureStep,
    config,
  );
  const currentEconomy = stepEconomy(
    currentInvestment.country,
    world.global,
    currentInfrastructureStep,
    currentInvestment.metric,
    config,
    {},
    { sectorProductivityMultipliers: currentResourceStep.sectorProductivityMultipliers },
  );
  const currentLabor = stepLabor(
    currentEconomy.country,
    currentEconomy.monthlyGdpGrowth,
    config,
  );

  const projectedDemographics = stepDemographics(projected);
  const projectedInfrastructureStep = stepInfrastructure(projectedDemographics, config);
  const projectedInvestment = stepInvestmentClimate(
    projectedInfrastructureStep.country,
    projectedInfrastructureStep,
    config,
  );
  const projectedEconomy = stepEconomy(
    projectedInvestment.country,
    world.global,
    projectedInfrastructureStep,
    projectedInvestment.metric,
    config,
    {},
    { sectorProductivityMultipliers: projectedResourceStep.sectorProductivityMultipliers },
  );
  const projectedLabor = stepLabor(
    projectedEconomy.country,
    projectedEconomy.monthlyGdpGrowth,
    config,
  );

  const currentInflation = stepInflation(
    current,
    {
      monthlyGdpGrowth: currentEconomy.monthlyGdpGrowth,
      energyBottleneck: currentInfrastructureStep.bottlenecks.energy,
      globalOilPriceIndex: world.global.globalOilPriceIndex,
      exchangeRateDelta: currentTrade.exchangeRateDelta,
    },
    config,
  );
  const projectedInflation = stepInflation(
    projected,
    {
      monthlyGdpGrowth: projectedEconomy.monthlyGdpGrowth,
      energyBottleneck: projectedInfrastructureStep.bottlenecks.energy,
      globalOilPriceIndex: world.global.globalOilPriceIndex,
      exchangeRateDelta: projectedTrade.exchangeRateDelta,
    },
    config,
  );

  const currentSecurity = computeSecurityEquilibrium(current, config);
  const projectedSecurity = computeSecurityEquilibrium(projected, config);

  const realRate = projected.economy.centralBankRate - projected.economy.inflationRate;
  const posture = postureOf(realRate, config.ai.neutralRealRate);

  return {
    fiscalDeltaAnnualBillions: {
      revenue: annualize(projectedFiscal.revenue - currentFiscal.revenue),
      spending: annualize(projectedFiscal.spending - currentFiscal.spending),
      balance: annualize(projectedFiscal.balance - currentFiscal.balance),
    },
    realInterestRate: {
      value: assertFinite(realRate, "previewPolicyImpact.realInterestRate"),
      posture: posture.posture,
      label: posture.label,
    },
    immediateApprovalDelta,
    directionalEffects: [
      effectOf(
        "investmentClimate",
        computeInvestmentClimateTarget(
          projected,
          averageInfrastructure(projectedInfrastructureStep.country.infrastructure),
          config,
        ) -
          computeInvestmentClimateTarget(
            current,
            averageInfrastructure(currentInfrastructureStep.country.infrastructure),
            config,
          ),
      ),
      effectOf(
        "informalityRate",
        projectedLabor.informalityMetric.value - currentLabor.informalityMetric.value,
      ),
      effectOf(
        "inflationRate",
        projectedInflation.inflationMetric.value - currentInflation.inflationMetric.value,
      ),
      effectOf(
        "infrastructure",
        averageInfrastructure(projectedInfrastructure) -
          averageInfrastructure(currentInfrastructure),
      ),
      effectOf("securityIndex", projectedSecurity - currentSecurity),
      effectOf(
        "tradeBalance",
        projectedTrade.tradeBalanceMetric.value - currentTrade.tradeBalanceMetric.value,
      ),
      ...(staged.resourcePolicies !== undefined
        ? [
            effectOf(
              "resourceProduction",
              totalResourceProduction(projectedResourceStep.resources) -
                totalResourceProduction(currentResourceStep.resources),
            ),
            effectOf(
              "resourceTrade",
              averageResourceTariff(currentResources) -
                averageResourceTariff(currentResources, staged.resourcePolicies),
            ),
          ]
        : []),
    ],
    warnings: collectWarnings(current, staged),
    securityEquilibrium: { current: currentSecurity, projected: projectedSecurity },
    infrastructureEquilibrium: {
      current: averageInfrastructure(currentInfrastructure),
      projected: averageInfrastructure(projectedInfrastructure),
      breakdown: {
        energy: {
          current: currentInfrastructure.energy,
          projected: projectedInfrastructure.energy,
        },
        transport: {
          current: currentInfrastructure.transport,
          projected: projectedInfrastructure.transport,
        },
        telecom: {
          current: currentInfrastructure.telecom,
          projected: projectedInfrastructure.telecom,
        },
      },
    },
  };
}
