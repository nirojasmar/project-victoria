import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryProfile } from "../schema/countryProfile";
import {
  BUDGET_LEVELS,
  type BudgetBlockId,
  type BudgetLevel,
  type DiscretePoliciesState,
} from "../schema/discretePolicies";
import type { InboxMessage } from "../schema/inbox";
import {
  DEFAULT_ENACTED_LAWS,
  PoliticsV2StateSchema,
  type EnactedLaws,
  type IdeologyVector,
  type MandatePromise,
  type Party,
  type PoliticsV2State,
} from "../schema/reforms";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Orden de esfuerzo de los bloques presupuestarios para comparar niveles. */
const BUDGET_LEVEL_ORDER: readonly BudgetLevel[] = BUDGET_LEVELS;

export interface PoliticsV2PartyAffinityDelta {
  partyId: string;
  delta: number;
}

export interface MandatePromiseEvaluation {
  promises: MandatePromise[];
  newlyFulfilledIds: string[];
  newlyBrokenIds: string[];
  approvalDelta: number;
  stabilityDelta: number;
  affinityDelta: number;
  drivers: Driver[];
  stabilityDrivers: Driver[];
}

export interface GovernmentIdeologyViolation {
  id: string;
  label: string;
  kind: "budget_austerity" | "tax_level" | "ideology";
  partyIds: string[];
  approvalDelta: number;
  stabilityDelta: number;
  affinityDelta: number;
}

export interface GovernmentIdeologyAlignment {
  active: boolean;
  label?: string;
  approvalDelta: number;
  stabilityDelta: number;
  affinityDelta: number;
}

export interface GovernmentIdeologyEvaluation {
  governingPartyIds: string[];
  weightedIdeology: IdeologyVector;
  violations: GovernmentIdeologyViolation[];
  alignment: GovernmentIdeologyAlignment;
  approvalDelta: number;
  stabilityDelta: number;
  affinityDeltas: PoliticsV2PartyAffinityDelta[];
  approvalDrivers: Driver[];
  stabilityDrivers: Driver[];
}

export interface ElectionPartyResult {
  partyId: string;
  name: string;
  previousSeatShare: number;
  newSeatShare: number;
  seatDelta: number;
  inGovernment: boolean;
}

/** Resumen estructurado de la jornada electoral, listo para el Buzón. */
export interface ElectionSummary {
  tick: number;
  winnerPartyId: string;
  winnerPartyName: string;
  coalitionPartyIds: string[];
  previousCoalitionPartyIds: string[];
  governmentChanged: boolean;
  partyResults: ElectionPartyResult[];
  mandatePromises: MandatePromise[];
  performance: number;
  drivers: string[];
  postElectionTransition: true;
  inboxMessage: InboxMessage;
}

export interface DemocraticElectionResult {
  politicsV2: PoliticsV2State;
  electionSummary?: ElectionSummary;
}

export interface PoliticsV2StepResult {
  country: CountryRuntimeState;
  politicsV2: PoliticsV2State;
  approval: TrackedMetric;
  stability: TrackedMetric;
  partyAffinityDeltas: PoliticsV2PartyAffinityDelta[];
  electionOccurred: boolean;
  electionSummary?: ElectionSummary;
  mandateEvaluation: MandatePromiseEvaluation;
  ideologyEvaluation: GovernmentIdeologyEvaluation;
}

interface PromiseMetricSource {
  economy: {
    inflationRate: number;
    unemploymentRate: number;
    gdpPerCapitaPppUsd: number;
  };
  fiscal: {
    debtToGdpRatio: number;
  };
  politics: {
    socialStability: number;
  };
  security: {
    securityIndex: number;
  };
}

interface PromiseTemplate {
  templateId: string;
  title: string;
  description: string;
  requiredLawId?: string;
  requiredBudgetBlock?: BudgetBlockId;
  requiredBudgetMinLevel?: BudgetLevel;
  metric?: string;
  operator?: MandatePromise["operator"];
  threshold?: number;
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function cloneParty(party: Party): Party {
  return {
    ...party,
    ideology: { ...party.ideology },
    ...(party.disallowedBudgetAusterity !== undefined
      ? { disallowedBudgetAusterity: [...party.disallowedBudgetAusterity] }
      : {}),
    ...(party.disallowedTaxLevels !== undefined
      ? { disallowedTaxLevels: [...party.disallowedTaxLevels] }
      : {}),
  };
}

function clonePromise(promise: MandatePromise): MandatePromise {
  return { ...promise };
}

function cloneLaws(laws: EnactedLaws): EnactedLaws {
  return {
    tax_structure: laws.tax_structure,
    labor_regime: laws.labor_regime,
    monetary_institution: laws.monetary_institution,
    energy_doctrine: laws.energy_doctrine,
    security_rule_of_law: laws.security_rule_of_law,
    market_framework: laws.market_framework,
  };
}

function budgetLevelRank(level: BudgetLevel): number {
  return BUDGET_LEVEL_ORDER.indexOf(level);
}

function enactedLawIds(laws: EnactedLaws): readonly string[] {
  return [
    laws.tax_structure,
    laws.labor_regime,
    laws.monetary_institution,
    laws.energy_doctrine,
    laws.security_rule_of_law,
    laws.market_framework,
  ];
}

function finiteOrUndefined(value: number): number | undefined {
  return Number.isFinite(value) ? value : undefined;
}

function weightedRegionMetric(
  country: CountryRuntimeState,
  read: (region: NonNullable<CountryRuntimeState["regions"]>[number]) => number,
): number | undefined {
  const regions = country.regions;
  if (regions === undefined || regions.length === 0) return undefined;
  let weightSum = 0;
  let total = 0;
  for (const region of regions) {
    const weight = finiteOrUndefined(region.populationWeight);
    const value = finiteOrUndefined(read(region));
    if (weight === undefined || value === undefined || weight <= 0) continue;
    weightSum += weight;
    total += value * weight;
  }
  if (weightSum <= 0) return undefined;
  return total / weightSum;
}

/** Lee de forma segura una métrica financiera, política o regional del país. */
export function readPromiseMetric(
  country: CountryRuntimeState,
  metric: string,
): number | undefined {
  switch (metric) {
    case "economy.inflationRate":
      return finiteOrUndefined(country.economy.inflationRate);
    case "economy.unemploymentRate":
      return finiteOrUndefined(country.economy.unemploymentRate);
    case "economy.gdpPerCapitaPppUsd":
      return finiteOrUndefined(country.economy.gdpPerCapitaPppUsd);
    case "economy.gdpBillionsUsd":
      return finiteOrUndefined(country.economy.gdpBillionsUsd);
    case "economy.informalityRate":
      return finiteOrUndefined(country.economy.informalityRate);
    case "politics.socialStability":
      return finiteOrUndefined(country.politics.socialStability);
    case "politics.governmentApproval":
      return finiteOrUndefined(country.politics.governmentApproval);
    case "security.securityIndex":
      return finiteOrUndefined(country.security.securityIndex);
    case "security.internalConflictSeverity":
      return finiteOrUndefined(country.security.internalConflictSeverity);
    case "fiscal.debtToGdpRatio":
      return finiteOrUndefined(country.fiscal.debtToGdpRatio);
    case "investmentClimate":
      return finiteOrUndefined(country.investmentClimate);
    case "regions.averageRegionalOrder":
      return weightedRegionMetric(country, (region) => region.regionalOrder);
    case "regions.averagePrivateDevelopment":
      return weightedRegionMetric(country, (region) => region.privateDevelopment);
    default:
      return undefined;
  }
}

function compareMetric(value: number, operator: MandatePromise["operator"], threshold: number): boolean {
  switch (operator) {
    case ">=":
      return value >= threshold;
    case "<=":
      return value <= threshold;
    case ">":
      return value > threshold;
    case "<":
      return value < threshold;
    default:
      return false;
  }
}

/** Evalúa si la condición declarativa de una promesa se cumple hoy. */
export function isMandatePromiseConditionMet(
  promise: MandatePromise,
  country: CountryRuntimeState,
  enactedLaws: EnactedLaws,
  discretePolicies: DiscretePoliciesState,
): boolean {
  let hasRequirement = false;

  if (promise.requiredLawId !== undefined) {
    hasRequirement = true;
    if (!enactedLawIds(enactedLaws).includes(promise.requiredLawId)) return false;
  }

  if (promise.requiredBudgetBlock !== undefined) {
    hasRequirement = true;
    if (promise.requiredBudgetMinLevel !== undefined) {
      const currentRank = budgetLevelRank(discretePolicies.budgetLevels[promise.requiredBudgetBlock]);
      const requiredRank = budgetLevelRank(promise.requiredBudgetMinLevel);
      if (currentRank < requiredRank) return false;
    }
  }

  if (promise.metric !== undefined) {
    hasRequirement = true;
    if (promise.operator === undefined || promise.threshold === undefined) return false;
    const value = readPromiseMetric(country, promise.metric);
    if (value === undefined) return false;
    if (!compareMetric(value, promise.operator, promise.threshold)) return false;
  }

  return hasRequirement;
}

/**
 * Evalúa las promesas de mandato contra el estado del país. Las cumplidas
 * antes o en su plazo pasan a `fulfilled` (bono único); las que siguen
 * incumplidas a mitad de mandato reciben una penalización leve y las que
 * llegan a `deadlineTick` sin cumplirse pasan a `broken`.
 */
export function evaluateMandatePromises(
  country: CountryRuntimeState,
  promises: readonly MandatePromise[],
  enactedLaws: EnactedLaws,
  discretePolicies: DiscretePoliciesState,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
  electionIntervalWeeks: number = config.politicsV2.defaultElectionIntervalWeeks,
): MandatePromiseEvaluation {
  const safeTick = assertFinite(tick, "politicsV2.tick");
  const rules = config.politicsV2.promises;
  const nextPromises: MandatePromise[] = [];
  const newlyFulfilledIds: string[] = [];
  const newlyBrokenIds: string[] = [];
  const drivers: Driver[] = [];
  const stabilityDrivers: Driver[] = [];
  let approvalDelta = 0;
  let stabilityDelta = 0;
  let affinityDelta = 0;

  for (const promise of promises) {
    const copy = clonePromise(promise);
    if (copy.status !== "active") {
      nextPromises.push(copy);
      continue;
    }

    const met = isMandatePromiseConditionMet(copy, country, enactedLaws, discretePolicies);
    if (met) {
      copy.status = "fulfilled";
      newlyFulfilledIds.push(copy.id);
      approvalDelta += rules.fulfilledApprovalBonus;
      stabilityDelta += rules.fulfilledStabilityBonus;
      affinityDelta += rules.fulfilledAffinityBonus;
      drivers.push({
        id: `promise_fulfilled:${copy.id}`,
        label: `Promesa cumplida: ${copy.title}`,
        delta: rules.fulfilledApprovalBonus,
      });
      stabilityDrivers.push({
        id: `promise_fulfilled:${copy.id}`,
        label: `Promesa cumplida: ${copy.title}`,
        delta: rules.fulfilledStabilityBonus,
      });
      nextPromises.push(copy);
      continue;
    }

    if (safeTick >= copy.deadlineTick) {
      copy.status = "broken";
      newlyBrokenIds.push(copy.id);
      approvalDelta -= rules.brokenApprovalPenalty;
      stabilityDelta -= rules.brokenStabilityPenalty;
      affinityDelta -= rules.brokenAffinityPenalty;
      drivers.push({
        id: `promise_broken:${copy.id}`,
        label: `Promesa incumplida al fin del mandato: ${copy.title}`,
        delta: -rules.brokenApprovalPenalty,
      });
      stabilityDrivers.push({
        id: `promise_broken:${copy.id}`,
        label: `Promesa incumplida al fin del mandato: ${copy.title}`,
        delta: -rules.brokenStabilityPenalty,
      });
      nextPromises.push(copy);
      continue;
    }

    const midtermTick = copy.deadlineTick - Math.floor(electionIntervalWeeks / 2);
    if (safeTick === midtermTick) {
      approvalDelta -= rules.midtermApprovalPenalty;
      stabilityDelta -= rules.midtermStabilityPenalty;
      affinityDelta -= rules.midtermAffinityPenalty;
      drivers.push({
        id: `promise_midterm:${copy.id}`,
        label: `Promesa aún incumplida a mitad de mandato: ${copy.title}`,
        delta: -rules.midtermApprovalPenalty,
      });
      stabilityDrivers.push({
        id: `promise_midterm:${copy.id}`,
        label: `Promesa aún incumplida a mitad de mandato: ${copy.title}`,
        delta: -rules.midtermStabilityPenalty,
      });
    }
    nextPromises.push(copy);
  }

  return {
    promises: nextPromises,
    newlyFulfilledIds,
    newlyBrokenIds,
    approvalDelta: assertFinite(approvalDelta, "politicsV2.mandate.approvalDelta"),
    stabilityDelta: assertFinite(stabilityDelta, "politicsV2.mandate.stabilityDelta"),
    affinityDelta: assertFinite(affinityDelta, "politicsV2.mandate.affinityDelta"),
    drivers,
    stabilityDrivers,
  };
}

function weightedGoverningIdeology(
  governingParties: readonly Party[],
): IdeologyVector {
  if (governingParties.length === 0) return { economic: 0, institutional: 0 };
  let weightSum = 0;
  let economic = 0;
  let institutional = 0;
  for (const party of governingParties) {
    const weight = clamp(assertFinite(party.seatShare, `politicsV2.party(${party.id}).seatShare`), 0, 1);
    if (weight <= 0) continue;
    weightSum += weight;
    economic += clamp(party.ideology.economic, -1, 1) * weight;
    institutional += clamp(party.ideology.institutional, -1, 1) * weight;
  }
  if (weightSum <= 0) {
    const equal = 1 / governingParties.length;
    for (const party of governingParties) {
      economic += clamp(party.ideology.economic, -1, 1) * equal;
      institutional += clamp(party.ideology.institutional, -1, 1) * equal;
    }
    return { economic: clamp(economic, -1, 1), institutional: clamp(institutional, -1, 1) };
  }
  return {
    economic: clamp(economic / weightSum, -1, 1),
    institutional: clamp(institutional / weightSum, -1, 1),
  };
}

/**
 * Deriva las restricciones ideológicas activas del gobierno (listas de los
 * partidos en gobierno + perfil ponderado por `seatShare`) y calcula su
 * impacto semanal en aprobación, estabilidad y afinidad partidaria.
 */
export function evaluateGovernmentIdeologyModifiers(
  politicsV2: PoliticsV2State,
  discretePolicies: DiscretePoliciesState,
  config: EngineConfig = ENGINE_CONFIG,
): GovernmentIdeologyEvaluation {
  const rules = config.politicsV2.ideology;
  const ticksPerYear = config.time.ticksPerYear;
  const penaltyApprovalWeekly = assertFinite(
    rules.violationApprovalPenaltyAnnual / ticksPerYear,
    "politicsV2.ideology.violationApprovalPenaltyWeekly",
  );
  const penaltyStabilityWeekly = assertFinite(
    rules.violationStabilityPenaltyAnnual / ticksPerYear,
    "politicsV2.ideology.violationStabilityPenaltyWeekly",
  );
  const penaltyAffinityWeekly = assertFinite(
    rules.violationAffinityPenaltyAnnual / ticksPerYear,
    "politicsV2.ideology.violationAffinityPenaltyWeekly",
  );
  const alignmentApprovalWeekly = assertFinite(
    rules.alignmentApprovalBonusAnnual / ticksPerYear,
    "politicsV2.ideology.alignmentApprovalBonusWeekly",
  );
  const alignmentStabilityWeekly = assertFinite(
    rules.alignmentStabilityBonusAnnual / ticksPerYear,
    "politicsV2.ideology.alignmentStabilityBonusWeekly",
  );
  const alignmentAffinityWeekly = assertFinite(
    rules.alignmentAffinityBonusAnnual / ticksPerYear,
    "politicsV2.ideology.alignmentAffinityBonusWeekly",
  );

  const governingParties = politicsV2.parties.filter((party) => party.inGovernment);
  const governingPartyIds = governingParties.map((party) => party.id);
  const weightedIdeology = weightedGoverningIdeology(governingParties);
  const violations: GovernmentIdeologyViolation[] = [];

  for (const party of governingParties) {
    for (const block of party.disallowedBudgetAusterity ?? []) {
      if (discretePolicies.budgetLevels[block] !== "austerity") continue;
      violations.push({
        id: `budget_austerity:${party.id}:${block}`,
        label: `Austeridad en ${block} rechazada por ${party.name}`,
        kind: "budget_austerity",
        partyIds: [party.id],
        approvalDelta: -penaltyApprovalWeekly,
        stabilityDelta: -penaltyStabilityWeekly,
        affinityDelta: -penaltyAffinityWeekly,
      });
    }
    if (party.disallowedTaxLevels?.includes(discretePolicies.taxLevel)) {
      violations.push({
        id: `tax_level:${party.id}:${discretePolicies.taxLevel}`,
        label: `Nivel tributario ${discretePolicies.taxLevel} rechazado por ${party.name}`,
        kind: "tax_level",
        partyIds: [party.id],
        approvalDelta: -penaltyApprovalWeekly,
        stabilityDelta: -penaltyStabilityWeekly,
        affinityDelta: -penaltyAffinityWeekly,
      });
    }
  }

  const hasBudgetAusterityViolation = violations.some((v) => v.kind === "budget_austerity");
  const hasTaxViolation = violations.some((v) => v.kind === "tax_level");

  if (
    !hasBudgetAusterityViolation &&
    weightedIdeology.economic <= -rules.economicExtremeThreshold &&
    discretePolicies.budgetLevels.welfare === "austerity"
  ) {
    violations.push({
      id: "ideology:social_democratic_welfare_austerity",
      label: "Gobierno socialdemócrata con Bienestar en austeridad",
      kind: "ideology",
      partyIds: [...governingPartyIds],
      approvalDelta: -penaltyApprovalWeekly,
      stabilityDelta: -penaltyStabilityWeekly,
      affinityDelta: -penaltyAffinityWeekly,
    });
  }

  if (
    !hasTaxViolation &&
    weightedIdeology.economic >= rules.economicExtremeThreshold &&
    discretePolicies.taxLevel === "extreme"
  ) {
    violations.push({
      id: "ideology:liberal_extreme_tax",
      label: "Gobierno liberal con carga tributaria extrema",
      kind: "ideology",
      partyIds: [...governingPartyIds],
      approvalDelta: -penaltyApprovalWeekly,
      stabilityDelta: -penaltyStabilityWeekly,
      affinityDelta: -penaltyAffinityWeekly,
    });
  }

  let alignmentLabel: string | undefined;
  if (
    weightedIdeology.economic <= -rules.economicExtremeThreshold &&
    (discretePolicies.budgetLevels.welfare === "expansion" ||
      discretePolicies.budgetLevels.welfare === "national_priority")
  ) {
    alignmentLabel = "Alineación socialdemócrata: expansión de Bienestar";
  } else if (
    weightedIdeology.economic >= rules.economicExtremeThreshold &&
    discretePolicies.taxLevel !== "high" &&
    discretePolicies.taxLevel !== "extreme"
  ) {
    alignmentLabel = "Alineación liberal: disciplina tributaria";
  } else if (
    weightedIdeology.institutional <= -rules.institutionalThreshold &&
    discretePolicies.budgetLevels.securityJustice === "austerity"
  ) {
    alignmentLabel = "Alineación garantista: contención del gasto de seguridad";
  }

  const alignment: GovernmentIdeologyAlignment =
    alignmentLabel === undefined
      ? { active: false, approvalDelta: 0, stabilityDelta: 0, affinityDelta: 0 }
      : {
          active: true,
          label: alignmentLabel,
          approvalDelta: alignmentApprovalWeekly,
          stabilityDelta: alignmentStabilityWeekly,
          affinityDelta: alignmentAffinityWeekly,
        };

  const approvalDrivers: Driver[] = [];
  const stabilityDrivers: Driver[] = [];
  const affinityByParty = new Map<string, number>();
  for (const party of politicsV2.parties) affinityByParty.set(party.id, 0);

  let approvalDelta = 0;
  let stabilityDelta = 0;

  for (const violation of violations) {
    approvalDelta += violation.approvalDelta;
    stabilityDelta += violation.stabilityDelta;
    approvalDrivers.push({
      id: `ideology_violation:${violation.id}`,
      label: violation.label,
      delta: violation.approvalDelta,
    });
    stabilityDrivers.push({
      id: `ideology_violation:${violation.id}`,
      label: violation.label,
      delta: violation.stabilityDelta,
    });
    for (const partyId of violation.partyIds) {
      affinityByParty.set(partyId, (affinityByParty.get(partyId) ?? 0) + violation.affinityDelta);
    }
  }

  if (alignment.active && alignment.label !== undefined) {
    approvalDelta += alignment.approvalDelta;
    stabilityDelta += alignment.stabilityDelta;
    approvalDrivers.push({
      id: "ideology_alignment",
      label: alignment.label,
      delta: alignment.approvalDelta,
    });
    stabilityDrivers.push({
      id: "ideology_alignment",
      label: alignment.label,
      delta: alignment.stabilityDelta,
    });
    for (const partyId of governingPartyIds) {
      affinityByParty.set(partyId, (affinityByParty.get(partyId) ?? 0) + alignment.affinityDelta);
    }
  }

  const affinityDeltas: PoliticsV2PartyAffinityDelta[] = politicsV2.parties.map((party) => ({
    partyId: party.id,
    delta: assertFinite(affinityByParty.get(party.id) ?? 0, `politicsV2.ideology.affinity(${party.id})`),
  }));

  return {
    governingPartyIds,
    weightedIdeology,
    violations,
    alignment,
    approvalDelta: assertFinite(approvalDelta, "politicsV2.ideology.approvalDelta"),
    stabilityDelta: assertFinite(stabilityDelta, "politicsV2.ideology.stabilityDelta"),
    affinityDeltas,
    approvalDrivers,
    stabilityDrivers,
  };
}

function promiseMetricSource(
  country?: CountryRuntimeState,
  profile?: CountryProfile,
): PromiseMetricSource {
  if (country !== undefined) {
    return {
      economy: {
        inflationRate: country.economy.inflationRate,
        unemploymentRate: country.economy.unemploymentRate,
        gdpPerCapitaPppUsd: country.economy.gdpPerCapitaPppUsd,
      },
      fiscal: { debtToGdpRatio: country.fiscal.debtToGdpRatio },
      politics: { socialStability: country.politics.socialStability },
      security: { securityIndex: country.security.securityIndex },
    };
  }
  if (profile !== undefined) {
    return {
      economy: {
        inflationRate: profile.economy.inflationRate,
        unemploymentRate: profile.economy.unemploymentRate,
        gdpPerCapitaPppUsd: profile.economy.gdpPerCapitaPppUsd,
      },
      fiscal: { debtToGdpRatio: profile.fiscal.debtToGdpRatio },
      politics: { socialStability: profile.politics.socialStability },
      security: { securityIndex: profile.security?.securityIndex ?? 65 },
    };
  }
  return {
    economy: { inflationRate: 0.03, unemploymentRate: 0.08, gdpPerCapitaPppUsd: 5000 },
    fiscal: { debtToGdpRatio: 0.5 },
    politics: { socialStability: 50 },
    security: { securityIndex: 65 },
  };
}

function promiseTemplates(
  party: Party,
  source: PromiseMetricSource,
  config: EngineConfig,
): PromiseTemplate[] {
  const targets = config.politicsV2.promises.targets;
  const economic = party.ideology.economic;
  const institutional = party.ideology.institutional;

  const templates: PromiseTemplate[] = [];

  if (economic <= -0.2) {
    templates.push(
      {
        templateId: "welfare_expansion",
        title: "Ampliar la protección social",
        description:
          "Elevar el bloque presupuestario de Bienestar a Expansión o superior antes de terminar el mandato.",
        requiredBudgetBlock: "welfare",
        requiredBudgetMinLevel: "expansion",
      },
      {
        templateId: "unemployment_reduction",
        title: "Reducir el desempleo",
        description: "Bajar la tasa de desempleo respecto al nivel de inicio del mandato.",
        metric: "economy.unemploymentRate",
        operator: "<=",
        threshold: clamp(
          source.economy.unemploymentRate - targets.unemploymentReduction,
          0.02,
          0.5,
        ),
      },
      {
        templateId: "social_stability",
        title: "Fortalecer la estabilidad social",
        description: "Elevar el índice de estabilidad social durante el cuatrienio.",
        metric: "politics.socialStability",
        operator: ">=",
        threshold: clamp(source.politics.socialStability + targets.stabilityIncrease, 0, 100),
      },
    );
  } else if (economic >= 0.2) {
    templates.push(
      {
        templateId: "market_tax_reform",
        title: "Reforma tributaria proinversión",
        description:
          "Promulgar la ley tributaria pro-corporativa e inversionista para atraer capital privado.",
        requiredLawId: "tax_pro_corporate_investment",
      },
      {
        templateId: "infrastructure_expansion",
        title: "Impulsar la infraestructura",
        description:
          "Elevar el bloque presupuestario de Infraestructura a Expansión o superior.",
        requiredBudgetBlock: "infrastructure",
        requiredBudgetMinLevel: "expansion",
      },
      {
        templateId: "gdp_per_capita_growth",
        title: "Crecimiento del PIB per cápita",
        description: "Aumentar el PIB per cápita al menos un 5 % respecto al inicio del mandato.",
        metric: "economy.gdpPerCapitaPppUsd",
        operator: ">=",
        threshold: source.economy.gdpPerCapitaPppUsd * targets.gdpPerCapitaGrowthFactor,
      },
    );
  } else {
    templates.push(
      {
        templateId: "education_expansion",
        title: "Priorizar educación y ciencia",
        description:
          "Elevar el bloque presupuestario de Educación y Ciencia a Expansión o superior.",
        requiredBudgetBlock: "educationScience",
        requiredBudgetMinLevel: "expansion",
      },
      {
        templateId: "inflation_control",
        title: "Controlar la inflación",
        description: "Reducir la tasa de inflación respecto al nivel de inicio del mandato.",
        metric: "economy.inflationRate",
        operator: "<=",
        threshold: clamp(source.economy.inflationRate - targets.inflationReduction, -0.05, 3),
      },
      {
        templateId: "debt_reduction",
        title: "Reducir la deuda pública",
        description: "Bajar la relación deuda/PIB respecto al nivel de inicio del mandato.",
        metric: "fiscal.debtToGdpRatio",
        operator: "<=",
        threshold: clamp(source.fiscal.debtToGdpRatio - targets.debtReduction, 0, 10),
      },
    );
  }

  if (institutional >= 0.35) {
    templates[2] = {
      templateId: "security_expansion",
      title: "Reforzar seguridad y justicia",
      description:
        "Elevar el bloque presupuestario de Seguridad y Justicia a Expansión o superior.",
      requiredBudgetBlock: "securityJustice",
      requiredBudgetMinLevel: "expansion",
    };
  } else if (institutional <= -0.35) {
    templates[2] = {
      templateId: "civil_stability",
      title: "Preservar la estabilidad civil",
      description:
        "Elevar el índice de estabilidad social durante el cuatrienio sin recurrir a medidas de excepción.",
      metric: "politics.socialStability",
      operator: ">=",
      threshold: clamp(source.politics.socialStability + targets.stabilityIncrease, 0, 100),
    };
  }

  return templates.slice(0, config.politicsV2.promises.count);
}

function generateMandatePromises(
  party: Party | undefined,
  source: PromiseMetricSource,
  tick: number,
  intervalWeeks: number,
  config: EngineConfig,
): MandatePromise[] {
  if (party === undefined) return [];
  const deadlineTick = tick + intervalWeeks;
  return promiseTemplates(party, source, config).map((template) => {
    const promise: MandatePromise = {
      id: `mandate:${party.id}:${tick}:${template.templateId}`,
      title: template.title,
      description: template.description,
      deadlineTick,
      status: "active",
      ...(template.requiredLawId !== undefined ? { requiredLawId: template.requiredLawId } : {}),
      ...(template.requiredBudgetBlock !== undefined
        ? { requiredBudgetBlock: template.requiredBudgetBlock }
        : {}),
      ...(template.requiredBudgetMinLevel !== undefined
        ? { requiredBudgetMinLevel: template.requiredBudgetMinLevel }
        : {}),
      ...(template.metric !== undefined ? { metric: template.metric } : {}),
      ...(template.operator !== undefined ? { operator: template.operator } : {}),
      ...(template.threshold !== undefined ? { threshold: template.threshold } : {}),
    };
    return promise;
  });
}

function governingLeader(parties: readonly Party[]): Party | undefined {
  const governing = parties.filter((party) => party.inGovernment);
  const pool = governing.length > 0 ? governing : parties;
  if (pool.length === 0) return undefined;
  return [...pool].sort(
    (a, b) => b.seatShare - a.seatShare || compareIds(a.id, b.id),
  )[0];
}

/**
 * Construye el estado político v2 inicial de un país desde su perfil. No muta
 * `profile` ni `country`. Si el perfil no declara partidos (p. ej. RDM) deja
 * la lista vacía sin lanzar error.
 */
export function createInitialPoliticsV2(
  profile: CountryProfile,
  country?: CountryRuntimeState,
  config: EngineConfig = ENGINE_CONFIG,
): PoliticsV2State {
  const parties = (profile.parties ?? []).map(cloneParty);
  if (parties.length > 0 && !parties.some((party) => party.inGovernment)) {
    const leader = governingLeader(parties);
    if (leader !== undefined) leader.inGovernment = true;
  }
  const intervalWeeks =
    profile.electionIntervalWeeks > 0
      ? profile.electionIntervalWeeks
      : config.politicsV2.defaultElectionIntervalWeeks;
  const source = promiseMetricSource(country, profile);
  const leader = governingLeader(parties);
  const mandatePromises =
    parties.length > 0 ? generateMandatePromises(leader, source, 0, intervalWeeks, config) : [];

  const state: PoliticsV2State = {
    regimeType: profile.regimeType,
    parties,
    mandatePromises,
    enactedLaws: cloneLaws(profile.initialEnactedLaws ?? DEFAULT_ENACTED_LAWS),
    electionIntervalWeeks: intervalWeeks,
    weeksUntilElection: intervalWeeks,
    autocraticDrift: 0,
    civilWarActive: false,
    recentScandals: 0,
    gdpPerCapitaAtTermStart: assertFinite(
      source.economy.gdpPerCapitaPppUsd,
      `politicsV2(${profile.id}).gdpPerCapitaAtTermStart`,
    ),
  };
  return PoliticsV2StateSchema.parse(state);
}

/**
 * Reparte `seatShare` normalizados con suma exacta 1.0 y todos dentro de
 * `[minShare, maxShare]`. Reparto determinista por relleno proporcional.
 */
function normalizeSeatShares(
  raw: readonly number[],
  minShare: number,
  maxShare: number,
): number[] {
  const n = raw.length;
  if (n === 0) return [];
  const min = clamp(minShare, 0, 1);
  const max = clamp(maxShare, min, 1);
  if (min * n > 1 + 1e-12 || max * n < 1 - 1e-12) {
    const equal = 1 / n;
    return raw.map((_, index) => (index === n - 1 ? 1 - equal * (n - 1) : equal));
  }
  const positive = raw.map((value) => (Number.isFinite(value) && value > 0 ? value : 1));
  const total = positive.reduce((sum, value) => sum + value, 0);
  const shares = positive.map((value) => clamp(value / total, min, max));

  for (let iteration = 0; iteration < 64; iteration += 1) {
    const sum = shares.reduce((acc, value) => acc + value, 0);
    const residual = 1 - sum;
    if (Math.abs(residual) < 1e-12) break;
    const direction = residual > 0 ? 1 : -1;
    const capacities = shares.map((value, index) => ({
      index,
      room: direction > 0 ? max - value : value - min,
    }));
    const open = capacities.filter((entry) => entry.room > 1e-15);
    if (open.length === 0) break;
    const totalRoom = open.reduce((acc, entry) => acc + entry.room, 0);
    const amount = Math.min(Math.abs(residual), totalRoom);
    for (const entry of open) {
      const current = shares[entry.index] ?? min;
      const next = current + direction * amount * (entry.room / totalRoom);
      shares[entry.index] = clamp(next, min, max);
    }
  }

  let sum = shares.reduce((acc, value) => acc + value, 0);
  let residual = 1 - sum;
  for (let index = 0; index < n && Math.abs(residual) > 0; index += 1) {
    const current = shares[index] ?? min;
    const target = clamp(current + residual, min, max);
    shares[index] = target;
    residual -= target - current;
    sum = shares.reduce((acc, value) => acc + value, 0);
    residual = 1 - sum;
  }
  return shares;
}

function ideologyDistance(a: IdeologyVector, b: IdeologyVector): number {
  return Math.abs(a.economic - b.economic) + Math.abs(a.institutional - b.institutional);
}

function electionPerformance(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  tick: number,
  config: EngineConfig,
): { performance: number; drivers: string[] } {
  const rules = config.politicsV2.election;
  const ticksPerYear = config.time.ticksPerYear;
  const interval = politicsV2.electionIntervalWeeks;
  const termYears = Math.max(interval / ticksPerYear, 1 / ticksPerYear);

  const approval = clamp(assertFinite(country.politics.governmentApproval, "politicsV2.election.approval"), 0, 100);
  const inflation = assertFinite(country.economy.inflationRate, "politicsV2.election.inflation");
  const unemployment = assertFinite(country.economy.unemploymentRate, "politicsV2.election.unemployment");
  const security = assertFinite(country.security.securityIndex, "politicsV2.election.securityIndex");
  const currentGdpPerCapita = assertFinite(
    country.economy.gdpPerCapitaPppUsd,
    "politicsV2.election.gdpPerCapita",
  );
  const startGdpPerCapita =
    politicsV2.gdpPerCapitaAtTermStart !== undefined && politicsV2.gdpPerCapitaAtTermStart > 0
      ? politicsV2.gdpPerCapitaAtTermStart
      : currentGdpPerCapita;
  const growthRatio = clamp(currentGdpPerCapita / Math.max(startGdpPerCapita, 1e-9), 0.01, 100);
  const annualizedGrowth = Math.pow(growthRatio, 1 / termYears) - 1;

  const approvalPerformance = ((approval - 50) / 50) * rules.approvalWeight;
  const growthPerformance =
    clamp(annualizedGrowth / rules.growthSpan, -2, 2) * rules.growthWeight;
  const inflationPenalty =
    clamp((inflation - rules.inflationNeutral) / rules.inflationSpan, -2, 2) *
    rules.inflationWeight;
  const unemploymentPenalty =
    clamp((unemployment - rules.unemploymentNeutral) / rules.unemploymentSpan, -2, 2) *
    rules.unemploymentWeight;
  const securityPerformance =
    clamp((security - rules.securityNeutral) / rules.securitySpan, -2, 2) * rules.securityWeight;

  const fulfilled = politicsV2.mandatePromises.filter((promise) => promise.status === "fulfilled").length;
  const broken = politicsV2.mandatePromises.filter((promise) => promise.status === "broken").length;
  const unfulfilled = politicsV2.mandatePromises.filter((promise) => promise.status === "active").length;
  const promisePerformance =
    fulfilled * rules.promiseFulfilledBonus -
    broken * rules.promiseBrokenPenalty -
    unfulfilled * rules.promiseUnfulfilledPenalty;
  const scandalPenalty =
    Math.max(0, politicsV2.recentScandals) * rules.scandalPenaltyPerScandal;

  const rawPerformance =
    approvalPerformance +
    growthPerformance -
    inflationPenalty -
    unemploymentPenalty +
    securityPerformance +
    promisePerformance -
    scandalPenalty;
  const performance = clamp(rawPerformance, rules.performanceMin, rules.performanceMax);

  const drivers = [
    `Aprobación gubernamental: ${approval.toFixed(1)}`,
    `Crecimiento anualizado del PIB per cápita: ${(annualizedGrowth * 100).toFixed(2)}%`,
    `Inflación: ${(inflation * 100).toFixed(2)}%`,
    `Desempleo: ${(unemployment * 100).toFixed(2)}%`,
    `Índice de seguridad: ${security.toFixed(1)}`,
    `Promesas cumplidas: ${fulfilled}, incumplidas: ${broken}, activas: ${unfulfilled}`,
    `Escándalos recientes: ${politicsV2.recentScandals}`,
  ];

  return { performance: assertFinite(performance, "politicsV2.election.performance"), drivers };
}

/**
 * Celebra elecciones democráticas deterministas: recalcula `seatShare` según el
 * desempeño del cuatrienio, forma el nuevo gobierno/coalición y genera 2–3
 * promesas nuevas. El jugador conserva el control del país (solo cambia el
 * partido/coalición gobernante).
 */
export function runDemocraticElection(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  discretePolicies: DiscretePoliciesState,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
): DemocraticElectionResult {
  const safeTick = assertFinite(tick, "politicsV2.election.tick");
  const interval =
    politicsV2.electionIntervalWeeks > 0
      ? politicsV2.electionIntervalWeeks
      : config.politicsV2.defaultElectionIntervalWeeks;

  if (politicsV2.parties.length === 0) {
    return {
      politicsV2: PoliticsV2StateSchema.parse({
        ...politicsV2,
        weeksUntilElection: interval,
      }),
    };
  }

  const previousParties = politicsV2.parties.map(cloneParty);
  const previousCoalitionPartyIds = previousParties
    .filter((party) => party.inGovernment)
    .map((party) => party.id);
  const { performance, drivers } = electionPerformance(country, politicsV2, safeTick, config);
  const rules = config.politicsV2.election;

  const governmentMultiplier = clamp(
    1 + performance * rules.governmentSensitivity,
    rules.minMultiplier,
    rules.maxMultiplier,
  );
  const oppositionMultiplier = clamp(
    1 - performance * rules.oppositionSensitivity,
    rules.minMultiplier,
    rules.maxMultiplier,
  );

  const rawWeights = previousParties.map((party) => {
    const multiplier = party.inGovernment ? governmentMultiplier : oppositionMultiplier;
    const affinityFactor = Math.max(
      1 + ((party.affinity - 50) / 50) * rules.affinityWeight,
      0.05,
    );
    return Math.max(party.seatShare * multiplier * affinityFactor, 1e-6);
  });
  const newShares = normalizeSeatShares(
    rawWeights,
    config.politicsV2.minSeatShare,
    config.politicsV2.maxSeatShare,
  );

  const updatedParties = previousParties.map((party, index) => ({
    ...party,
    seatShare: newShares[index] ?? party.seatShare,
    inGovernment: false,
  }));

  const sorted = [...updatedParties].sort(
    (a, b) => b.seatShare - a.seatShare || compareIds(a.id, b.id),
  );
  const leader = sorted[0];
  if (leader === undefined) {
    throw new Error("politicsV2.election sin partidos tras normalizar");
  }
  const coalition: Party[] = [leader];
  let coalitionShare = leader.seatShare;
  if (coalitionShare <= config.politicsV2.majorityThreshold) {
    const candidates = sorted
      .slice(1)
      .sort(
        (a, b) =>
          ideologyDistance(leader.ideology, a.ideology) -
            ideologyDistance(leader.ideology, b.ideology) ||
          b.affinity - a.affinity ||
          compareIds(a.id, b.id),
      );
    for (const candidate of candidates) {
      coalition.push(candidate);
      coalitionShare += candidate.seatShare;
      if (coalitionShare > config.politicsV2.majorityThreshold) break;
    }
  }
  const coalitionIds = new Set(coalition.map((party) => party.id));
  const nextParties = updatedParties.map((party) => ({
    ...party,
    inGovernment: coalitionIds.has(party.id),
  }));

  const source = promiseMetricSource(country);
  const mandatePromises = generateMandatePromises(
    coalition[0],
    source,
    safeTick,
    interval,
    config,
  );
  const coalitionPartyIds = nextParties
    .filter((party) => party.inGovernment)
    .map((party) => party.id);
  const partyResults: ElectionPartyResult[] = nextParties.map((party, index) => {
    const previous = previousParties[index] ?? party;
    return {
      partyId: party.id,
      name: party.name,
      previousSeatShare: previous.seatShare,
      newSeatShare: party.seatShare,
      seatDelta: assertFinite(
        party.seatShare - previous.seatShare,
        `politicsV2.election.seatDelta(${party.id})`,
      ),
      inGovernment: party.inGovernment,
    };
  });

  const nextPolitics: PoliticsV2State = PoliticsV2StateSchema.parse({
    ...politicsV2,
    parties: nextParties,
    mandatePromises,
    electionIntervalWeeks: interval,
    weeksUntilElection: interval,
    recentScandals: 0,
    gdpPerCapitaAtTermStart: assertFinite(
      country.economy.gdpPerCapitaPppUsd,
      "politicsV2.election.gdpPerCapitaAtTermStart",
    ),
  });

  const previousCoalitionSet = new Set(previousCoalitionPartyIds);
  const governmentChanged =
    coalitionPartyIds.length !== previousCoalitionPartyIds.length ||
    coalitionPartyIds.some((id) => !previousCoalitionSet.has(id));
  const countryName = country.name ?? country.id;
  const coalitionNames = nextParties
    .filter((party) => coalitionIds.has(party.id))
    .map((party) => party.name)
    .join(", ");
  const inboxMessage: InboxMessage = {
    id: `election:${country.id}:${safeTick}`,
    tick: safeTick,
    date: "Jornada electoral",
    category: "news",
    sender: "interior_seguridad",
    title: `Resultados electorales en ${countryName}`,
    body:
      `${leader.name} gana las elecciones con el ${(leader.seatShare * 100).toFixed(1)}% de los escaños. ` +
      `Nueva coalición de gobierno: ${coalitionNames}. ` +
      `Promesas de mandato: ${mandatePromises.map((promise) => promise.title).join("; ")}.`,
    severity: "info",
    read: false,
  };

  const electionSummary: ElectionSummary = {
    tick: safeTick,
    winnerPartyId: leader.id,
    winnerPartyName: leader.name,
    coalitionPartyIds,
    previousCoalitionPartyIds,
    governmentChanged,
    partyResults,
    mandatePromises,
    performance,
    drivers,
    postElectionTransition: true,
    inboxMessage,
  };

  return { politicsV2: nextPolitics, electionSummary };
}

/**
 * Avanza una semana la política v2 de un país: modificadores ideológicos,
 * promesas de mandato, actualización de afinidades y calendario electoral en
 * democracias. Función pura: no muta `country`, `politicsV2` ni
 * `discretePolicies`.
 */
export function stepPoliticsV2(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  discretePolicies: DiscretePoliciesState,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
): PoliticsV2StepResult {
  const safeTick = assertFinite(tick, "politicsV2.tick");
  if (!Number.isInteger(safeTick) || safeTick < 0) {
    throw new RangeError("politicsV2.tick debe ser un entero no negativo");
  }
  const minIndex = config.politics.minIndex;
  const maxIndex = config.politics.maxIndex;

  const evaluatedPolitics: PoliticsV2State = {
    ...politicsV2,
    parties: politicsV2.parties.map(cloneParty),
    mandatePromises: politicsV2.mandatePromises.map(clonePromise),
    enactedLaws: cloneLaws(politicsV2.enactedLaws),
  };

  const ideologyEvaluation = evaluateGovernmentIdeologyModifiers(
    evaluatedPolitics,
    discretePolicies,
    config,
  );
  const mandateEvaluation = evaluateMandatePromises(
    country,
    evaluatedPolitics.mandatePromises,
    evaluatedPolitics.enactedLaws,
    discretePolicies,
    safeTick,
    config,
    evaluatedPolitics.electionIntervalWeeks > 0
      ? evaluatedPolitics.electionIntervalWeeks
      : config.politicsV2.defaultElectionIntervalWeeks,
  );

  const approval = createTrackedMetric(
    country.politics.governmentApproval,
    [
      ...ideologyEvaluation.approvalDrivers,
      ...mandateEvaluation.drivers,
    ],
    [minIndex, maxIndex],
  );
  const stability = createTrackedMetric(
    country.politics.socialStability,
    [
      ...ideologyEvaluation.stabilityDrivers,
      ...mandateEvaluation.stabilityDrivers,
    ],
    [minIndex, maxIndex],
  );

  const affinityDeltaByParty = new Map<string, number>();
  for (const party of evaluatedPolitics.parties) affinityDeltaByParty.set(party.id, 0);
  for (const entry of ideologyEvaluation.affinityDeltas) {
    affinityDeltaByParty.set(entry.partyId, (affinityDeltaByParty.get(entry.partyId) ?? 0) + entry.delta);
  }
  for (const party of evaluatedPolitics.parties) {
    if (!party.inGovernment) continue;
    affinityDeltaByParty.set(
      party.id,
      (affinityDeltaByParty.get(party.id) ?? 0) + mandateEvaluation.affinityDelta,
    );
  }

  const partyAffinityDeltas: PoliticsV2PartyAffinityDelta[] = [];
  const partiesWithAffinity = evaluatedPolitics.parties.map((party) => {
    const previous = party.affinity;
    const requested = affinityDeltaByParty.get(party.id) ?? 0;
    const nextAffinity = clamp(previous + requested, 0, 100);
    partyAffinityDeltas.push({
      partyId: party.id,
      delta: assertFinite(nextAffinity - previous, `politicsV2.affinity(${party.id})`),
    });
    return { ...party, affinity: nextAffinity };
  });

  const countryAfterEffects: CountryRuntimeState = {
    ...country,
    economy: { ...country.economy },
    fiscal: { ...country.fiscal },
    politics: {
      ...country.politics,
      governmentApproval: approval.value,
      socialStability: stability.value,
    },
    security: { ...country.security },
  };

  const basePolitics: PoliticsV2State = {
    ...evaluatedPolitics,
    parties: partiesWithAffinity,
    mandatePromises: mandateEvaluation.promises,
  };

  let finalPolitics: PoliticsV2State;
  let electionOccurred = false;
  let electionSummary: ElectionSummary | undefined;

  if (basePolitics.regimeType === "democracy") {
    const weeksRemaining = Math.max(0, basePolitics.weeksUntilElection - 1);
    if (weeksRemaining === 0) {
      const election = runDemocraticElection(
        countryAfterEffects,
        basePolitics,
        discretePolicies,
        safeTick,
        config,
      );
      finalPolitics = election.politicsV2;
      electionSummary = election.electionSummary;
      electionOccurred = electionSummary !== undefined;
    } else {
      finalPolitics = { ...basePolitics, weeksUntilElection: weeksRemaining };
    }
  } else {
    finalPolitics = basePolitics;
  }

  if (finalPolitics.parties.length > 0 && finalPolitics.parties.length < 3) {
    finalPolitics = PoliticsV2StateSchema.parse(finalPolitics);
  }
  const nextCountry: CountryRuntimeState = {
    ...countryAfterEffects,
    politicsV2: finalPolitics,
  };

  return {
    country: nextCountry,
    politicsV2: finalPolitics,
    approval,
    stability,
    partyAffinityDeltas,
    electionOccurred,
    ...(electionSummary !== undefined ? { electionSummary } : {}),
    mandateEvaluation,
    ideologyEvaluation,
  };
}
