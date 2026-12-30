import { RAW_MACRO_REFORMS, RAW_MEGAPROJECTS, RAW_UNIQUE_MEGAPROJECTS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, monthlyInertiaToWeekly } from "../core/math";
import { createTrackedMetric, type TrackedMetric } from "../core/tracked";
import type { CountryProfile } from "../schema/countryProfile";
import type { DiscretePoliciesState } from "../schema/discretePolicies";
import {
  MegaprojectDefinitionSchema,
  REGION_TIER_SLOTS,
  type MegaprojectDefinition,
  type MegaprojectId,
  type MegaprojectInstance,
  type RegionCoordinates,
  type RegionRuntimeState,
  type RegionTier,
  type RegionTrait,
} from "../schema/regions";
import { DEFAULT_ENACTED_LAWS, type EnactedLaws } from "../schema/reforms";
import {
  UniqueMegaprojectDefinitionSchema,
  type UniqueMegaprojectDefinition,
} from "../schema/uniqueMegaprojects";
import type { CountryRuntimeState } from "../schema/simulationState";
import { createInitialDiscretePolicies } from "./discretePolicies";

/** Bonos agregados de megaproyectos completados en las regiones de un país. */
export interface RegionalMegaprojectAggregates {
  transport: number;
  energy: number;
  telecom: number;
  securityIndex: number;
  gdpGrowthAnnual: number;
  taxCollection: number;
  exportCapacity: number;
  investmentClimate: number;
  inflationAnnual: number;
}

/** Agregación Ciudad → País ponderada por `populationWeight`. */
export interface RegionCountryAggregates extends RegionalMegaprojectAggregates {
  weightedRegionalOrder: number;
  weightedPrivateDevelopment: number;
  averageTier: number;
  conflictZoneWeight: number;
  megaprojectBonuses: RegionalMegaprojectAggregates;
}

/** Aviso determinista de ascenso de Tier listo para el Buzón. */
export interface RegionTierUpEvent {
  regionId: string;
  regionName: string;
  previousTier: RegionTier;
  nextTier: RegionTier;
  unlockedSlots: number;
}

/** Contexto de políticas, leyes y era para el paso semanal regional. */
export interface RegionsStepContext {
  year: number;
  tick: number;
  discretePolicies?: DiscretePoliciesState;
  enactedLaws?: EnactedLaws;
  megaprojectCatalog?: Readonly<Record<string, MegaprojectDefinition>>;
  /** Obras Únicas (Capa 2); si falta se usa el catálogo por defecto. */
  uniqueMegaprojectCatalog?: Readonly<Record<string, UniqueMegaprojectDefinition>>;
  /** Multiplicador de velocidad de desarrollo privado por régimen (1 = neutral). */
  privateDevSpeedMultiplier?: number;
  /** Delta de equilibrio de orden regional aportado por el gabinete v2. */
  regionalOrderEquilibriumDelta?: number;
}

export interface RegionsStepResult {
  regions: RegionRuntimeState[];
  aggregates: RegionCountryAggregates;
  tierUpEvents: RegionTierUpEvent[];
  regionalOrderMetric: TrackedMetric;
  privateDevelopmentMetric: TrackedMetric;
}

const INFRASTRUCTURE_KEYS = ["energy", "transport", "telecom"] as const;

const DEFAULT_REGION_DISCRETE_POLICIES = createInitialDiscretePolicies();

const DEFAULT_MEGAPROJECT_DEFINITIONS: readonly MegaprojectDefinition[] =
  RAW_MEGAPROJECTS.map((raw) => MegaprojectDefinitionSchema.parse(raw));

const DEFAULT_MEGAPROJECT_BY_ID: Readonly<Record<string, MegaprojectDefinition>> =
  Object.fromEntries(DEFAULT_MEGAPROJECT_DEFINITIONS.map((definition) => [definition.id, definition]));

const DEFAULT_UNIQUE_MEGAPROJECT_BY_ID: Readonly<Record<string, UniqueMegaprojectDefinition>> =
  Object.fromEntries(
    RAW_UNIQUE_MEGAPROJECTS.map((raw) => {
      const definition = UniqueMegaprojectDefinitionSchema.parse(raw);
      return [definition.id, definition] as const;
    }),
  );

type RegionMegaprojectDefinition = MegaprojectDefinition | UniqueMegaprojectDefinition;

interface CompletedMegaprojectTotals {
  privateDevelopment: number;
  regionalOrder: number;
  tierProgress: number;
}

function resolveMegaprojectDefinition(
  id: string,
  catalog?: Readonly<Record<string, MegaprojectDefinition>>,
  uniqueCatalog?: Readonly<Record<string, UniqueMegaprojectDefinition>>,
): RegionMegaprojectDefinition | undefined {
  const unique = (uniqueCatalog ?? DEFAULT_UNIQUE_MEGAPROJECT_BY_ID)[id];
  if (unique !== undefined) {
    return unique;
  }
  return (catalog ?? DEFAULT_MEGAPROJECT_BY_ID)[id];
}

function resolveMarketFrameworkMultiplier(lawId: string, config: EngineConfig): number {
  const law = RAW_MACRO_REFORMS.find(
    (candidate) => candidate.id === lawId && candidate.category === "market_framework",
  );
  return (
    law?.privateDevSpeedMultiplier ??
    config.regions.development.defaultMarketFrameworkSpeedMultiplier
  );
}

function securityRuleOfLawDelta(lawId: string, config: EngineConfig): number {
  const deltas = config.regions.order.securityRuleOfLawDelta;
  switch (lawId) {
    case "security_rights_based":
      return deltas.security_rights_based;
    case "security_integral":
      return deltas.security_integral;
    case "security_state_of_exception":
      return deltas.security_state_of_exception;
    default:
      return config.regions.order.defaultSecurityRuleOfLawDelta;
  }
}

function regionTierSlots(tier: number): number {
  switch (tier) {
    case 1:
      return REGION_TIER_SLOTS[1];
    case 2:
      return REGION_TIER_SLOTS[2];
    case 3:
      return REGION_TIER_SLOTS[3];
    case 4:
      return REGION_TIER_SLOTS[4];
    case 5:
      return REGION_TIER_SLOTS[5];
    default:
      return REGION_TIER_SLOTS[1];
  }
}

function tierThreshold(nextTier: number, config: EngineConfig) {
  const thresholds = config.regions.tierThresholds;
  if (nextTier === 2) return thresholds[2];
  if (nextTier === 3) return thresholds[3];
  if (nextTier === 4) return thresholds[4];
  if (nextTier === 5) return thresholds[5];
  return undefined;
}

function emptyMegaprojectAggregates(): RegionalMegaprojectAggregates {
  return {
    transport: 0,
    energy: 0,
    telecom: 0,
    securityIndex: 0,
    gdpGrowthAnnual: 0,
    taxCollection: 0,
    exportCapacity: 0,
    investmentClimate: 0,
    inflationAnnual: 0,
  };
}

function neutralAggregates(): RegionCountryAggregates {
  const bonuses = emptyMegaprojectAggregates();
  return {
    weightedRegionalOrder: 0,
    weightedPrivateDevelopment: 0,
    averageTier: 0,
    conflictZoneWeight: 0,
    ...bonuses,
    megaprojectBonuses: emptyMegaprojectAggregates(),
  };
}

function cloneRegion(region: RegionRuntimeState): RegionRuntimeState {
  const coordinates: RegionCoordinates = [region.coordinates[0], region.coordinates[1]];
  return {
    ...region,
    coordinates,
    traits: [...region.traits],
    megaprojects: region.megaprojects.map(
      (project): MegaprojectInstance => ({ ...project }),
    ),
  };
}

function sumTraitBonuses(
  traits: readonly RegionTrait[],
  bonuses: Readonly<Record<RegionTrait, number>>,
): number {
  let total = 0;
  for (const trait of traits) {
    total += assertFinite(bonuses[trait], `regions.traitBonus.${trait}`);
  }
  return total;
}

function completedMegaprojectTotals(
  region: RegionRuntimeState,
  config: EngineConfig,
  catalog?: Readonly<Record<string, MegaprojectDefinition>>,
  uniqueCatalog?: Readonly<Record<string, UniqueMegaprojectDefinition>>,
): CompletedMegaprojectTotals {
  let privateDevelopment = 0;
  let regionalOrder = 0;
  let tierProgress = 0;
  for (const project of region.megaprojects) {
    if (project.phase !== "completed") {
      continue;
    }
    const definition = resolveMegaprojectDefinition(project.definitionId, catalog, uniqueCatalog);
    if (definition === undefined) {
      continue;
    }
    const effectMultiplier = project.hasIdealTraitBonus
      ? 1 + config.megaprojects.idealTraitEffectBonus
      : 1;
    privateDevelopment += (definition.effects.privateDevelopment ?? 0) * effectMultiplier;
    regionalOrder += (definition.effects.regionalOrder ?? 0) * effectMultiplier;
    tierProgress += (definition.effects.tierProgress ?? 0) * effectMultiplier;
  }
  return {
    privateDevelopment: assertFinite(
      privateDevelopment,
      `regions(${region.id}).megaprojectPrivateDevelopment`,
    ),
    regionalOrder: assertFinite(
      regionalOrder,
      `regions(${region.id}).megaprojectRegionalOrder`,
    ),
    tierProgress: assertFinite(
      tierProgress,
      `regions(${region.id}).megaprojectTierProgress`,
    ),
  };
}

/**
 * Clona en profundidad las regiones del perfil y las convierte en estado
 * runtime (con `countryId`, `tierProgressWeeks` y megaproyectos propios).
 */
export function createInitialRegions(profile: CountryProfile): RegionRuntimeState[] {
  return (profile.regions ?? []).map((region): RegionRuntimeState => {
    const coordinates: RegionCoordinates = [region.coordinates[0], region.coordinates[1]];
    return {
      id: region.id,
      name: region.name,
      countryId: profile.id,
      isCapital: region.isCapital,
      coordinates,
      populationWeight: region.populationWeight,
      traits: [...region.traits],
      tier: region.tier,
      privateDevelopment: region.privateDevelopment,
      regionalOrder: region.regionalOrder,
      megaprojects: region.megaprojects.map(
        (project): MegaprojectInstance => ({ ...project }),
      ),
      tierProgressWeeks: 0,
    };
  });
}

/**
 * Agrega las regiones de un país ponderando por `populationWeight` y suma los
 * efectos permanentes de los megaproyectos completados. Lista vacía → ceros.
 */
export function aggregateRegionsToCountry(
  regions: readonly RegionRuntimeState[],
  config: EngineConfig = ENGINE_CONFIG,
  catalog?: Readonly<Record<string, MegaprojectDefinition>>,
  uniqueCatalog?: Readonly<Record<string, UniqueMegaprojectDefinition>>,
): RegionCountryAggregates {
  if (regions.length === 0) {
    return neutralAggregates();
  }

  let totalWeight = 0;
  for (const region of regions) {
    totalWeight += assertFinite(
      region.populationWeight,
      `regions(${region.id}).populationWeight`,
    );
  }
  if (!(totalWeight > 0)) {
    throw new RangeError(
      `aggregateRegionsToCountry requiere populationWeight positivo, recibido ${totalWeight}`,
    );
  }

  let weightedOrder = 0;
  let weightedDevelopment = 0;
  let averageTier = 0;
  let conflictZoneWeight = 0;
  const bonuses = emptyMegaprojectAggregates();

  for (const region of regions) {
    const weight = region.populationWeight / totalWeight;
    const order = clamp(
      assertFinite(region.regionalOrder, `regions(${region.id}).regionalOrder`),
      config.regions.minIndex,
      config.regions.maxIndex,
    );
    const development = clamp(
      assertFinite(region.privateDevelopment, `regions(${region.id}).privateDevelopment`),
      config.regions.minIndex,
      config.regions.maxIndex,
    );
    const tier = clamp(
      assertFinite(region.tier, `regions(${region.id}).tier`),
      1,
      config.regions.maxTier,
    );
    weightedOrder += order * weight;
    weightedDevelopment += development * weight;
    averageTier += tier * weight;
    if (region.traits.includes("conflict_zone")) {
      conflictZoneWeight += weight;
    }

    for (const project of region.megaprojects) {
      if (project.phase !== "completed") {
        continue;
      }
      const definition = resolveMegaprojectDefinition(
        project.definitionId,
        catalog,
        uniqueCatalog,
      );
      if (definition === undefined) {
        continue;
      }
      const effects = definition.effects;
      const effectMultiplier = project.hasIdealTraitBonus
        ? 1 + config.megaprojects.idealTraitEffectBonus
        : 1;
      bonuses.transport += (effects.transport ?? 0) * effectMultiplier;
      bonuses.energy += (effects.energy ?? 0) * effectMultiplier;
      bonuses.telecom += (effects.telecom ?? 0) * effectMultiplier;
      bonuses.securityIndex += (effects.securityIndex ?? 0) * effectMultiplier;
      bonuses.gdpGrowthAnnual += (effects.gdpGrowthAnnual ?? 0) * effectMultiplier;
      bonuses.taxCollection += (effects.taxCollection ?? 0) * effectMultiplier;
      bonuses.exportCapacity += (effects.exportCapacity ?? 0) * effectMultiplier;
      bonuses.investmentClimate += (effects.investmentClimate ?? 0) * effectMultiplier;
      bonuses.inflationAnnual += (effects.inflationAnnual ?? 0) * effectMultiplier;
    }
  }

  const finiteBonuses: RegionalMegaprojectAggregates = {
    transport: assertFinite(bonuses.transport, "regions.aggregate.transport"),
    energy: assertFinite(bonuses.energy, "regions.aggregate.energy"),
    telecom: assertFinite(bonuses.telecom, "regions.aggregate.telecom"),
    securityIndex: assertFinite(bonuses.securityIndex, "regions.aggregate.securityIndex"),
    gdpGrowthAnnual: assertFinite(bonuses.gdpGrowthAnnual, "regions.aggregate.gdpGrowthAnnual"),
    taxCollection: assertFinite(bonuses.taxCollection, "regions.aggregate.taxCollection"),
    exportCapacity: assertFinite(bonuses.exportCapacity, "regions.aggregate.exportCapacity"),
    investmentClimate: assertFinite(
      bonuses.investmentClimate,
      "regions.aggregate.investmentClimate",
    ),
    inflationAnnual: assertFinite(bonuses.inflationAnnual, "regions.aggregate.inflationAnnual"),
  };

  return {
    weightedRegionalOrder: clamp(
      assertFinite(weightedOrder, "regions.aggregate.weightedRegionalOrder"),
      config.regions.minIndex,
      config.regions.maxIndex,
    ),
    weightedPrivateDevelopment: clamp(
      assertFinite(weightedDevelopment, "regions.aggregate.weightedPrivateDevelopment"),
      config.regions.minIndex,
      config.regions.maxIndex,
    ),
    averageTier: assertFinite(averageTier, "regions.aggregate.averageTier"),
    conflictZoneWeight: clamp(
      assertFinite(conflictZoneWeight, "regions.aggregate.conflictZoneWeight"),
      0,
      1,
    ),
    ...finiteBonuses,
    megaprojectBonuses: finiteBonuses,
  };
}

function privateDevelopmentEquilibrium(
  region: RegionRuntimeState,
  country: CountryRuntimeState,
  policies: DiscretePoliciesState,
  enactedLaws: EnactedLaws,
  megaprojectTotals: CompletedMegaprojectTotals,
  config: EngineConfig,
): number {
  const { development } = config.regions;
  const climate = assertFinite(
    country.investmentClimate,
    `regions(${region.id}).investmentClimate`,
  );
  const taxDelta = development.taxLevelEquilibriumDelta[policies.taxLevel];
  const marketMultiplier = resolveMarketFrameworkMultiplier(
    enactedLaws.market_framework,
    config,
  );
  const marketDelta =
    (marketMultiplier - 1) * development.marketFrameworkEquilibriumScale;
  const traitDelta = sumTraitBonuses(region.traits, development.traitBonuses);
  const orderDeficit = Math.max(
    0,
    development.orderLowThreshold -
      assertFinite(region.regionalOrder, `regions(${region.id}).regionalOrder`),
  );
  const orderPenalty = -orderDeficit * development.orderLowPenaltyPerPoint;

  const rawTarget =
    development.neutralTarget +
    (climate - development.neutralInvestmentClimate) *
      development.investmentClimateWeight +
    taxDelta +
    marketDelta +
    traitDelta +
    megaprojectTotals.privateDevelopment +
    orderPenalty;

  return clamp(
    assertFinite(rawTarget, `regions(${region.id}).developmentTarget`),
    config.regions.minIndex,
    config.regions.maxIndex,
  );
}

function regionalOrderEquilibrium(
  region: RegionRuntimeState,
  country: CountryRuntimeState,
  policies: DiscretePoliciesState,
  enactedLaws: EnactedLaws,
  megaprojectTotals: CompletedMegaprojectTotals,
  config: EngineConfig,
  equilibriumDelta = 0,
): number {
  const { order } = config.regions;
  const stability = assertFinite(
    country.politics.socialStability,
    `regions(${region.id}).socialStability`,
  );
  const stabilitySignal = clamp(
    (stability - order.stabilityNeutral) / order.stabilitySpan,
    -order.signalBound,
    order.signalBound,
  );
  const unemployment = assertFinite(
    country.economy.unemploymentRate,
    `regions(${region.id}).unemploymentRate`,
  );
  const unemploymentSignal = clamp(
    (unemployment - order.unemploymentNeutral) / order.unemploymentSpan,
    -order.signalBound,
    order.signalBound,
  );
  const budgetDelta = order.budgetLevelDelta[policies.budgetLevels.securityJustice];
  const lawDelta = securityRuleOfLawDelta(enactedLaws.security_rule_of_law, config);
  const traitDelta = sumTraitBonuses(region.traits, order.traitBonuses);

  const rawTarget =
    order.neutralTarget +
    budgetDelta +
    lawDelta +
    stabilitySignal * order.stabilitySensitivity -
    unemploymentSignal * order.unemploymentSensitivity +
    traitDelta +
    megaprojectTotals.regionalOrder +
    assertFinite(equilibriumDelta, `regions(${region.id}).regionalOrderEquilibriumDelta`);

  return clamp(
    assertFinite(rawTarget, `regions(${region.id}).orderTarget`),
    config.regions.minIndex,
    config.regions.maxIndex,
  );
}

function effectiveRequiredWeeks(
  requiredWeeks: number,
  tierProgress: number,
  config: EngineConfig,
): number {
  const speed =
    1 +
    Math.max(0, assertFinite(tierProgress, "stepRegions.tierProgress")) /
      config.regions.tierProgressScale;
  return Math.max(1, Math.ceil(requiredWeeks / speed));
}

function nextTierState(
  region: RegionRuntimeState,
  nextDevelopment: number,
  infrastructureAverage: number,
  year: number,
  tierProgress: number,
  config: EngineConfig,
  tierUpEvents: RegionTierUpEvent[],
): { tier: RegionTier; tierProgressWeeks: number } {
  if (region.tier >= config.regions.maxTier) {
    return { tier: region.tier, tierProgressWeeks: 0 };
  }
  const candidateTier = region.tier + 1;
  const threshold = tierThreshold(candidateTier, config);
  if (threshold === undefined) {
    return { tier: region.tier, tierProgressWeeks: 0 };
  }

  const meetsThresholds =
    nextDevelopment >= threshold.minPrivateDevelopment &&
    infrastructureAverage >= threshold.minInfrastructure &&
    year >= threshold.minYear;
  if (!meetsThresholds) {
    return { tier: region.tier, tierProgressWeeks: 0 };
  }

  const progress = region.tierProgressWeeks + 1;
  const required = effectiveRequiredWeeks(threshold.requiredWeeks, tierProgress, config);
  if (progress < required) {
    return { tier: region.tier, tierProgressWeeks: progress };
  }

  tierUpEvents.push({
    regionId: region.id,
    regionName: region.name,
    previousTier: region.tier,
    nextTier: candidateTier,
    unlockedSlots: regionTierSlots(candidateTier),
  });
  return { tier: candidateTier, tierProgressWeeks: 0 };
}

/**
 * Avanza una semana la evolución de todas las regiones de un país:
 * `privateDevelopment` y `regionalOrder` convergen a sus equilibrios
 * deterministas y puede dispararse un ascenso automático de Tier.
 * País sin regiones devuelve estado intacto y agregados neutros.
 */
export function stepRegions(
  country: CountryRuntimeState,
  context: RegionsStepContext,
  config: EngineConfig = ENGINE_CONFIG,
): RegionsStepResult {
  const inputRegions = country.regions;
  const range = [config.regions.minIndex, config.regions.maxIndex] as const;

  if (inputRegions === undefined || inputRegions.length === 0) {
    return {
      regions: inputRegions ?? [],
      aggregates: neutralAggregates(),
      tierUpEvents: [],
      regionalOrderMetric: createTrackedMetric(0, [], range),
      privateDevelopmentMetric: createTrackedMetric(0, [], range),
    };
  }

  const year = assertFinite(context.year, `stepRegions(${country.id}).year`);
  assertFinite(context.tick, `stepRegions(${country.id}).tick`);
  const policies =
    context.discretePolicies ??
    country.discretePolicies ??
    DEFAULT_REGION_DISCRETE_POLICIES;
  const enactedLaws =
    context.enactedLaws ?? country.politicsV2?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const catalog = context.megaprojectCatalog;
  const uniqueCatalog = context.uniqueMegaprojectCatalog;

  const previousAggregates = aggregateRegionsToCountry(
    inputRegions,
    config,
    catalog,
    uniqueCatalog,
  );

  let infrastructureTotal = 0;
  for (const key of INFRASTRUCTURE_KEYS) {
    infrastructureTotal += assertFinite(
      country.infrastructure[key],
      `stepRegions(${country.id}).infrastructure.${key}`,
    );
  }
  const infrastructureAverage = infrastructureTotal / INFRASTRUCTURE_KEYS.length;

  const nextRegions: RegionRuntimeState[] = [];
  const tierUpEvents: RegionTierUpEvent[] = [];

  for (const region of inputRegions) {
    const cloned = cloneRegion(region);
    const currentDevelopment = assertFinite(
      cloned.privateDevelopment,
      `stepRegions(${country.id}, ${cloned.id}).privateDevelopment`,
    );
    const currentOrder = assertFinite(
      cloned.regionalOrder,
      `stepRegions(${country.id}, ${cloned.id}).regionalOrder`,
    );
    const megaprojectTotals = completedMegaprojectTotals(
      cloned,
      config,
      catalog,
      uniqueCatalog,
    );

    const developmentTarget = privateDevelopmentEquilibrium(
      cloned,
      country,
      policies,
      enactedLaws,
      megaprojectTotals,
      config,
    );
    const marketMultiplier = resolveMarketFrameworkMultiplier(
      enactedLaws.market_framework,
      config,
    );
    const developmentSpeed = clamp(
      config.regions.development.taxLevelSpeedMultiplier[policies.taxLevel] *
        marketMultiplier *
        assertFinite(
          context.privateDevSpeedMultiplier ?? 1,
          `stepRegions(${country.id}).privateDevSpeedMultiplier`,
        ),
      0,
      config.regions.development.maxSpeedMultiplier,
    );
    const developmentRate = clamp(
      assertFinite(
        (1 - monthlyInertiaToWeekly(config.regions.development.monthlyInertia)) *
          developmentSpeed,
        `stepRegions(${country.id}, ${cloned.id}).developmentRate`,
      ),
      0,
      1,
    );
    const nextDevelopment = clamp(
      assertFinite(
        currentDevelopment +
          (developmentTarget - currentDevelopment) * developmentRate,
        `stepRegions(${country.id}, ${cloned.id}).nextDevelopment`,
      ),
      config.regions.minIndex,
      config.regions.maxIndex,
    );

    const orderTarget = regionalOrderEquilibrium(
      cloned,
      country,
      policies,
      enactedLaws,
      megaprojectTotals,
      config,
      context.regionalOrderEquilibriumDelta ?? 0,
    );
    const orderRate = clamp(
      assertFinite(
        1 - monthlyInertiaToWeekly(config.regions.order.monthlyInertia),
        `stepRegions(${country.id}, ${cloned.id}).orderRate`,
      ),
      0,
      1,
    );
    const nextOrder = clamp(
      assertFinite(
        currentOrder + (orderTarget - currentOrder) * orderRate,
        `stepRegions(${country.id}, ${cloned.id}).nextOrder`,
      ),
      config.regions.minIndex,
      config.regions.maxIndex,
    );

    const evolved: RegionRuntimeState = {
      ...cloned,
      privateDevelopment: nextDevelopment,
      regionalOrder: nextOrder,
    };
    const tierState = nextTierState(
      evolved,
      nextDevelopment,
      infrastructureAverage,
      year,
      megaprojectTotals.tierProgress,
      config,
      tierUpEvents,
    );
    nextRegions.push({
      ...evolved,
      tier: tierState.tier,
      tierProgressWeeks: tierState.tierProgressWeeks,
    });
  }

  const nextAggregates = aggregateRegionsToCountry(
    nextRegions,
    config,
    catalog,
    uniqueCatalog,
  );
  const regionalOrderDelta = assertFinite(
    nextAggregates.weightedRegionalOrder - previousAggregates.weightedRegionalOrder,
    `stepRegions(${country.id}).regionalOrderDelta`,
  );
  const privateDevelopmentDelta = assertFinite(
    nextAggregates.weightedPrivateDevelopment -
      previousAggregates.weightedPrivateDevelopment,
    `stepRegions(${country.id}).privateDevelopmentDelta`,
  );

  return {
    regions: nextRegions,
    aggregates: nextAggregates,
    tierUpEvents,
    regionalOrderMetric: createTrackedMetric(
      previousAggregates.weightedRegionalOrder,
      [
        {
          id: "regions_regional_order",
          label: "Evolución del orden regional ponderado",
          delta: regionalOrderDelta,
        },
      ],
      range,
    ),
    privateDevelopmentMetric: createTrackedMetric(
      previousAggregates.weightedPrivateDevelopment,
      [
        {
          id: "regions_private_development",
          label: "Evolución del desarrollo privado ponderado",
          delta: privateDevelopmentDelta,
        },
      ],
      range,
    ),
  };
}
