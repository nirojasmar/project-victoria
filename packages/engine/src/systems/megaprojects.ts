import { RAW_MACRO_REFORMS, RAW_MEGAPROJECTS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, roundTo } from "../core/math";
import type { Rng } from "../core/rng";
import type { MinisterV2 } from "../schema/cabinet";
import {
  BUDGET_LEVELS,
  type BudgetLevel,
  type DiscretePoliciesState,
} from "../schema/discretePolicies";
import {
  DEFAULT_ENACTED_LAWS,
  MacroReformLawSchema,
  type EnactedLaws,
  type MacroReformLaw,
} from "../schema/reforms";
import {
  MegaprojectDefinitionSchema,
  MegaprojectInstanceSchema,
  REGION_TIER_SLOTS,
  type MegaprojectDefinition,
  type MegaprojectEffects,
  type MegaprojectId,
  type MegaprojectInstance,
  type MegaprojectPhase,
  type MegaprojectVariant,
  type RegionRuntimeState,
} from "../schema/regions";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Catálogo completo de definiciones de megaproyecto indexado por ID. */
export type MegaprojectCatalog = Record<MegaprojectId, MegaprojectDefinition>;

const DEFAULT_CATALOG: MegaprojectCatalog = (() => {
  const catalog = {} as MegaprojectCatalog;
  for (const raw of RAW_MEGAPROJECTS) {
    const definition = MegaprojectDefinitionSchema.parse(raw);
    catalog[definition.id] = definition;
  }
  return catalog;
})();

const MACRO_LAWS_BY_ID: ReadonlyMap<string, MacroReformLaw> = new Map(
  RAW_MACRO_REFORMS.map((raw) => {
    const law = MacroReformLawSchema.parse(raw);
    return [law.id, law] as const;
  }),
);

const LOCAL_EFFECT_KEYS: ReadonlySet<keyof MegaprojectEffects> = new Set([
  "regionalOrder",
  "privateDevelopment",
  "tierProgress",
]);

const EPS = 1e-6;

/** Carga y valida el catálogo por defecto (`megaprojects.json`). */
export function createDefaultMegaprojectCatalog(): MegaprojectCatalog {
  return { ...DEFAULT_CATALOG };
}

function findLaw(lawId: string | undefined): MacroReformLaw | undefined {
  return lawId === undefined ? undefined : MACRO_LAWS_BY_ID.get(lawId);
}

function regionSlotCapacity(region: RegionRuntimeState): number {
  switch (region.tier) {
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

function budgetLevelIndex(level: BudgetLevel): number {
  return BUDGET_LEVELS.indexOf(level);
}

function hasIdealTrait(definition: MegaprojectDefinition, region: RegionRuntimeState): boolean {
  return definition.idealTraits.some((trait) => region.traits.includes(trait));
}

function scaleEffects(effects: MegaprojectEffects, factor: number): MegaprojectEffects {
  const scaled: Partial<Record<keyof MegaprojectEffects, number>> = {};
  for (const key of Object.keys(effects) as (keyof MegaprojectEffects)[]) {
    const value = effects[key];
    if (value !== undefined) {
      scaled[key] = roundTo(assertFinite(value * factor, `megaprojects.effect.${key}`), 6);
    }
  }
  return scaled as MegaprojectEffects;
}

function applyLocalEffects(
  region: RegionRuntimeState,
  effects: MegaprojectEffects,
): RegionRuntimeState {
  const { regionalOrder, privateDevelopment, tierProgress } = effects;
  if (regionalOrder === undefined && privateDevelopment === undefined && tierProgress === undefined) {
    return region;
  }
  return {
    ...region,
    regionalOrder:
      regionalOrder === undefined ? region.regionalOrder : clamp(region.regionalOrder + regionalOrder, 0, 100),
    privateDevelopment:
      privateDevelopment === undefined
        ? region.privateDevelopment
        : clamp(region.privateDevelopment + privateDevelopment, 0, 100),
    tierProgressWeeks:
      tierProgress === undefined
        ? region.tierProgressWeeks
        : region.tierProgressWeeks + Math.max(0, Math.round(tierProgress)),
  };
}

/** Capacidad de proyectos activos simultáneos: entero en [minCapacity, maxCapacity]. */
export function computeMegaprojectCapacity(
  country: CountryRuntimeState,
  discretePolicies?: DiscretePoliciesState,
  config: EngineConfig = ENGINE_CONFIG,
): number {
  const policies = discretePolicies ?? country.discretePolicies;
  const infraLevel: BudgetLevel = policies?.budgetLevels.infrastructure ?? "austerity";
  const gdp = country.economy.gdpBillionsUsd;
  const gdpBonus =
    gdp >= config.megaprojects.gdpTier3Billions
      ? 2
      : gdp >= config.megaprojects.gdpTier2Billions
        ? 1
        : 0;
  const infraBonus = config.megaprojects.infrastructureContribution[infraLevel];
  const raw = assertFinite(
    config.megaprojects.minCapacity + gdpBonus + infraBonus,
    "megaprojects.capacity",
  );
  return Math.trunc(clamp(raw, config.megaprojects.minCapacity, config.megaprojects.maxCapacity));
}

export interface MegaprojectCostBillions {
  totalCostBillions: number;
  upfrontCostBillions: number;
  weeklyCostBillions: number;
}

/**
 * Desglose de costo: total (base + %PIB, escalado por la ley de mercado vigente),
 * pago inicial de arranque y costo semanal base durante la duración base.
 */
export function computeMegaprojectCostBillions(
  definition: MegaprojectDefinition,
  country: CountryRuntimeState,
  enactedLaws?: EnactedLaws,
  config: EngineConfig = ENGINE_CONFIG,
): MegaprojectCostBillions {
  const laws = enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const marketLaw = findLaw(laws.market_framework);
  const costMultiplier = marketLaw?.megaprojectCostMultiplier ?? 1;
  const total = assertFinite(
    (definition.baseCostBillionsUsd + country.economy.gdpBillionsUsd * definition.costPctGdpMultiplier) *
      costMultiplier,
    "megaprojects.totalCostBillions",
  );
  const upfront = assertFinite(total * config.megaprojects.upfrontPct, "megaprojects.upfrontCostBillions");
  const weekly = assertFinite(
    (total * (1 - config.megaprojects.upfrontPct)) / definition.baseDurationWeeks,
    "megaprojects.weeklyCostBillions",
  );
  return {
    totalCostBillions: roundTo(total, 6),
    upfrontCostBillions: roundTo(upfront, 6),
    weeklyCostBillions: roundTo(weekly, 6),
  };
}

export interface MegaprojectStartRequest {
  definitionId: MegaprojectId;
  regionId: string;
  variant?: MegaprojectVariant;
}

export interface MegaprojectStartContext {
  tick: number;
  discretePolicies?: DiscretePoliciesState;
  enactedLaws?: EnactedLaws;
  catalog?: MegaprojectCatalog;
}

export type MegaprojectStartRejectionReason =
  | "unknown_definition"
  | "unknown_region"
  | "capacity_full"
  | "no_free_slot"
  | "requires_capital"
  | "duplicate_project"
  | "country_limit_reached"
  | "law_required"
  | "nuclear_law_required"
  | "budget_level_too_low";

export type CanStartMegaprojectResult =
  | {
      ok: true;
      hasIdealTraitBonus: boolean;
      variant: MegaprojectVariant;
      totalWeeks: number;
      totalCostBillions: number;
      upfrontCostBillions: number;
      weeklyCostBillions: number;
    }
  | { ok: false; reason: MegaprojectStartRejectionReason; message: string };

/** Valida si un país/región puede iniciar un megaproyecto y calcula su costo y duración. */
export function canStartMegaproject(
  country: CountryRuntimeState,
  regions: readonly RegionRuntimeState[],
  request: MegaprojectStartRequest,
  context: MegaprojectStartContext,
  config: EngineConfig = ENGINE_CONFIG,
): CanStartMegaprojectResult {
  const catalog = context.catalog ?? createDefaultMegaprojectCatalog();
  const definition = catalog[request.definitionId];
  if (definition === undefined) {
    return {
      ok: false,
      reason: "unknown_definition",
      message: `Megaproyecto desconocido: "${request.definitionId}"`,
    };
  }
  const region = regions.find((candidate) => candidate.id === request.regionId);
  if (region === undefined) {
    return {
      ok: false,
      reason: "unknown_region",
      message: `Región desconocida: "${request.regionId}"`,
    };
  }
  const laws = context.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const policies = context.discretePolicies ?? country.discretePolicies;
  const variant: MegaprojectVariant = request.variant ?? definition.variant ?? "standard";

  const capacity = computeMegaprojectCapacity(country, policies, config);
  const activeCount = regions.reduce(
    (count, candidate) =>
      count + candidate.megaprojects.filter((project) => project.phase !== "completed").length,
    0,
  );
  if (activeCount >= capacity) {
    return {
      ok: false,
      reason: "capacity_full",
      message: `Capacidad de obras activas agotada (${activeCount}/${capacity})`,
    };
  }
  if (region.megaprojects.length >= regionSlotCapacity(region)) {
    return {
      ok: false,
      reason: "no_free_slot",
      message: `La región "${region.id}" no tiene slots de megaproyecto libres`,
    };
  }
  if (definition.requiresCapital === true && !region.isCapital) {
    return {
      ok: false,
      reason: "requires_capital",
      message: `"${definition.name}" solo puede construirse en la capital nacional`,
    };
  }
  if (
    !definition.allowMultiplePerRegion &&
    region.megaprojects.some((project) => project.definitionId === definition.id)
  ) {
    return {
      ok: false,
      reason: "duplicate_project",
      message: `La región "${region.id}" ya tiene "${definition.name}"`,
    };
  }
  const countryCount = regions.reduce(
    (count, candidate) =>
      count +
      candidate.megaprojects.filter((project) => project.definitionId === definition.id).length,
    0,
  );
  if (countryCount >= definition.maxPerCountry) {
    return {
      ok: false,
      reason: "country_limit_reached",
      message: `Límite nacional de "${definition.name}" alcanzado (${definition.maxPerCountry})`,
    };
  }
  if (definition.requiredLawId !== undefined && !Object.values(laws).includes(definition.requiredLawId)) {
    return {
      ok: false,
      reason: "law_required",
      message: `"${definition.name}" exige la ley "${definition.requiredLawId}"`,
    };
  }
  if (variant === "nuclear" && findLaw(laws.energy_doctrine)?.unlocksNuclearMegaprojects !== true) {
    return {
      ok: false,
      reason: "nuclear_law_required",
      message: `La variante nuclear exige una doctrina energética que habilite proyectos nucleares`,
    };
  }
  if (definition.requiredBudgetMinLevel !== undefined) {
    const currentLevel: BudgetLevel = policies?.budgetLevels.educationScience ?? "austerity";
    if (budgetLevelIndex(currentLevel) < budgetLevelIndex(definition.requiredBudgetMinLevel)) {
      return {
        ok: false,
        reason: "budget_level_too_low",
        message: `"${definition.name}" exige Educación y Ciencia al menos en "${definition.requiredBudgetMinLevel}"`,
      };
    }
  }

  const idealTraitBonus = hasIdealTrait(definition, region);
  const speedMultiplier = idealTraitBonus ? 1 - config.megaprojects.idealTraitSpeedBonus : 1;
  const totalWeeks = Math.max(1, Math.round(definition.baseDurationWeeks * speedMultiplier));
  const cost = computeMegaprojectCostBillions(definition, country, laws, config);
  const weeklyCostBillions = roundTo(
    assertFinite(
      (cost.totalCostBillions * (1 - config.megaprojects.upfrontPct)) / totalWeeks,
      "megaprojects.weeklyCostBillions",
    ),
    6,
  );
  return {
    ok: true,
    hasIdealTraitBonus: idealTraitBonus,
    variant,
    totalWeeks,
    totalCostBillions: cost.totalCostBillions,
    upfrontCostBillions: cost.upfrontCostBillions,
    weeklyCostBillions,
  };
}

export type StartMegaprojectResult =
  | {
      ok: true;
      regions: RegionRuntimeState[];
      instance: MegaprojectInstance;
      upfrontCostBillions: number;
      weeklyCostBillions: number;
      totalCostBillions: number;
      totalWeeks: number;
      hasIdealTraitBonus: boolean;
    }
  | { ok: false; reason: MegaprojectStartRejectionReason; message: string };

/** Inicia una obra en Fase 1, reportando el pago inicial para `fiscal.ts`. */
export function startMegaproject(
  country: CountryRuntimeState,
  regions: readonly RegionRuntimeState[],
  request: MegaprojectStartRequest,
  context: MegaprojectStartContext,
  config: EngineConfig = ENGINE_CONFIG,
): StartMegaprojectResult {
  const check = canStartMegaproject(country, regions, request, context, config);
  if (!check.ok) return check;
  const catalog = context.catalog ?? createDefaultMegaprojectCatalog();
  const definition = catalog[request.definitionId];
  if (definition === undefined) {
    return {
      ok: false,
      reason: "unknown_definition",
      message: `Megaproyecto desconocido: "${request.definitionId}"`,
    };
  }

  const usedIds = new Set<string>();
  for (const region of regions) {
    for (const project of region.megaprojects) usedIds.add(project.instanceId);
  }
  const baseId = `${definition.id}-${request.regionId}-${context.tick}`;
  let instanceId = baseId;
  let suffix = 2;
  while (usedIds.has(instanceId)) {
    instanceId = `${baseId}-${suffix}`;
    suffix += 1;
  }

  const instance = MegaprojectInstanceSchema.parse({
    instanceId,
    definitionId: definition.id,
    regionId: request.regionId,
    variant: check.variant,
    phase: "phase_1_licensing",
    progressPct: 0,
    weeksElapsed: 0,
    totalWeeks: check.totalWeeks,
    costOverrunMultiplier: 1,
    startedTick: context.tick,
    hasIdealTraitBonus: check.hasIdealTraitBonus,
  });
  const nextRegions = regions.map((region) =>
    region.id === request.regionId
      ? { ...region, megaprojects: [...region.megaprojects, instance] }
      : region,
  );
  return {
    ok: true,
    regions: nextRegions,
    instance,
    upfrontCostBillions: check.upfrontCostBillions,
    weeklyCostBillions: check.weeklyCostBillions,
    totalCostBillions: check.totalCostBillions,
    totalWeeks: check.totalWeeks,
    hasIdealTraitBonus: check.hasIdealTraitBonus,
  };
}

export interface CancelMegaprojectResult {
  regions: RegionRuntimeState[];
  cancelled: boolean;
  approvalPenalty: number;
  refundPct: number;
}

/** Cancela una obra no completada: libera slot/capacidad y reporta penalización. */
export function cancelMegaproject(
  regions: readonly RegionRuntimeState[],
  instanceId: string,
  config: EngineConfig = ENGINE_CONFIG,
): CancelMegaprojectResult {
  let cancelled = false;
  let refundPct = 0;
  const nextRegions = regions.map((region) => {
    const target = region.megaprojects.find((project) => project.instanceId === instanceId);
    if (target === undefined || target.phase === "completed") return region;
    cancelled = true;
    refundPct =
      target.phase === "phase_1_licensing" ? config.megaprojects.cancellationRefundPct : 0;
    return {
      ...region,
      megaprojects: region.megaprojects.filter((project) => project.instanceId !== instanceId),
    };
  });
  return {
    regions: nextRegions,
    cancelled,
    approvalPenalty: cancelled ? config.megaprojects.cancellationApprovalPenalty : 0,
    refundPct,
  };
}

export type MegaprojectSignalType = "overcost" | "corruption" | "sabotage";

export interface MegaprojectSignal {
  type: MegaprojectSignalType;
  instanceId: string;
  definitionId: MegaprojectId;
  regionId: string;
  tick: number;
  costOverrunMultiplier?: number;
  message: string;
}

export interface MegaprojectCompletedEvent {
  instanceId: string;
  definitionId: MegaprojectId;
  regionId: string;
  regionName: string;
  tick: number;
  title: string;
  message: string;
  approvalBonus: number;
  effects: MegaprojectEffects;
}

export interface StepMegaprojectsContext extends MegaprojectStartContext {
  infrastructureMinister?: MinisterV2;
  /** Multiplicador de velocidad aportado por el gabinete v2 (1 = neutral). */
  megaprojectSpeedMultiplier?: number;
}

export interface StepMegaprojectsResult {
  regions: RegionRuntimeState[];
  signals: MegaprojectSignal[];
  completedEvents: MegaprojectCompletedEvent[];
  /** Bono total de aprobación por inauguraciones de este tick. */
  approvalBonus: number;
  /** Efectos permanentes de país agregados (excluye los locales ya aplicados a regiones). */
  countryEffects: MegaprojectEffects;
  /** Gasto semanal de obras activas (incluye costOverrunMultiplier). */
  weeklyConstructionCostBillions: number;
  /** Mantenimiento semanal de obras ya completadas. */
  weeklyMaintenanceCostBillions: number;
}

/**
 * Avanza una semana todas las obras activas en orden determinista. Función pura:
 * no muta `country`, `regions` ni el catálogo, y solo consume `rng` inyectado.
 */
export function stepMegaprojects(
  country: CountryRuntimeState,
  regions: readonly RegionRuntimeState[],
  context: StepMegaprojectsContext,
  rng: Rng,
  config: EngineConfig = ENGINE_CONFIG,
): StepMegaprojectsResult {
  const catalog = context.catalog ?? createDefaultMegaprojectCatalog();
  const laws = context.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const minister = context.infrastructureMinister;
  const gdp = country.economy.gdpBillionsUsd;
  const completionPct = config.megaprojects.completionPct;

  const signals: MegaprojectSignal[] = [];
  const completedEvents: MegaprojectCompletedEvent[] = [];
  let weeklyConstructionCost = 0;
  let weeklyMaintenanceCost = 0;
  let approvalBonus = 0;
  const countryEffectTotals: Partial<Record<keyof MegaprojectEffects, number>> = {};

  // Gasto y mantenimiento se calculan sobre el estado al inicio del tick.
  for (const region of regions) {
    for (const project of region.megaprojects) {
      const definition = catalog[project.definitionId];
      if (definition === undefined) {
        throw new RangeError(`megaprojects: definición inexistente "${project.definitionId}"`);
      }
      if (project.phase === "completed") {
        weeklyMaintenanceCost +=
          (definition.annualMaintenancePctGdp * gdp) / config.time.ticksPerYear;
      } else {
        const cost = computeMegaprojectCostBillions(definition, country, laws, config);
        const weeklyBase =
          (cost.totalCostBillions * (1 - config.megaprojects.upfrontPct)) / project.totalWeeks;
        weeklyConstructionCost += weeklyBase * project.costOverrunMultiplier;
      }
    }
  }

  const competence = minister?.competence ?? config.megaprojects.ministerNeutralCompetence;
  const progressFactor =
    context.megaprojectSpeedMultiplier !== undefined
      ? assertFinite(
          context.megaprojectSpeedMultiplier,
          "stepMegaprojects.megaprojectSpeedMultiplier",
        )
      : 1 +
        (competence - config.megaprojects.ministerNeutralCompetence) *
          config.megaprojects.ministerSpeedBonusPerPoint;

  const integrity = minister?.integrity ?? 5;
  const integrityMultiplier =
    1 + (5 - integrity) * config.megaprojects.corruptionIntegrityWeightPerPoint;
  const hiddenCorruptMultiplier =
    minister?.trait === "hidden_corrupt" ? config.megaprojects.corruptionHiddenCorruptMultiplier : 1;
  const corruptionProb = clamp(
    config.megaprojects.corruptionBaseWeeklyProb * integrityMultiplier * hiddenCorruptMultiplier,
    0,
    1,
  );
  const overrunProb = clamp(config.megaprojects.overrunBaseWeeklyProb, 0, 1);
  const sabotageProb = clamp(config.megaprojects.sabotageBaseWeeklyProb, 0, 1);

  const nextRegions = regions.map((region) => {
    let changed = false;
    let runningRegion = region;
    const nextProjects: MegaprojectInstance[] = [];

    for (const project of region.megaprojects) {
      if (project.phase === "completed") {
        nextProjects.push(project);
        continue;
      }
      const definition = catalog[project.definitionId];
      if (definition === undefined) {
        throw new RangeError(`megaprojects: definición inexistente "${project.definitionId}"`);
      }

      changed = true;
      const rawProgress = project.progressPct + (completionPct / project.totalWeeks) * progressFactor;
      const reachedCompletion = rawProgress >= completionPct - EPS;
      const nextProgress = reachedCompletion
        ? completionPct
        : roundTo(clamp(rawProgress, 0, completionPct), 6);
      const weeksElapsed = project.weeksElapsed + 1;

      if (reachedCompletion) {
        nextProjects.push({
          ...project,
          phase: "completed",
          progressPct: completionPct,
          weeksElapsed,
          completedTick: context.tick,
        });
        const effectFactor = project.hasIdealTraitBonus
          ? 1 + config.megaprojects.idealTraitEffectBonus
          : 1;
        const scaledEffects = scaleEffects(definition.effects, effectFactor);
        const eventApproval = roundTo(
          assertFinite(definition.completionApprovalBonus * effectFactor, "megaprojects.approvalBonus"),
          6,
        );
        approvalBonus += eventApproval;
        for (const key of Object.keys(scaledEffects) as (keyof MegaprojectEffects)[]) {
          if (LOCAL_EFFECT_KEYS.has(key)) continue;
          const value = scaledEffects[key];
          if (value !== undefined) {
            countryEffectTotals[key] = (countryEffectTotals[key] ?? 0) + value;
          }
        }
        runningRegion = applyLocalEffects(runningRegion, scaledEffects);
        completedEvents.push({
          instanceId: project.instanceId,
          definitionId: project.definitionId,
          regionId: region.id,
          regionName: region.name,
          tick: context.tick,
          title: `Inauguración: ${definition.name}`,
          message: `${definition.name} fue inaugurado en ${region.name}.`,
          approvalBonus: eventApproval,
          effects: scaledEffects,
        });
        continue;
      }

      let nextPhase: MegaprojectPhase;
      if (nextProgress >= config.megaprojects.phase2EndPct - EPS) {
        nextPhase = "phase_3_commissioning";
      } else if (nextProgress >= config.megaprojects.phase1EndPct - EPS) {
        nextPhase = "phase_2_construction";
      } else {
        nextPhase = "phase_1_licensing";
      }

      let updated: MegaprojectInstance = {
        ...project,
        phase: nextPhase,
        progressPct: nextProgress,
        weeksElapsed,
      };

      if (nextPhase === "phase_2_construction") {
        if (rng.next() < overrunProb) {
          const nextMultiplier = roundTo(
            clamp(
              updated.costOverrunMultiplier + config.megaprojects.overrunMultiplierIncrement,
              project.costOverrunMultiplier,
              config.megaprojects.overrunMaxMultiplier,
            ),
            6,
          );
          updated = { ...updated, costOverrunMultiplier: nextMultiplier };
          signals.push({
            type: "overcost",
            instanceId: project.instanceId,
            definitionId: project.definitionId,
            regionId: region.id,
            tick: context.tick,
            costOverrunMultiplier: nextMultiplier,
            message: `Sobrecosto en "${definition.name}" (${region.name}): multiplicador de costo ${nextMultiplier}`,
          });
        }
        if (rng.next() < corruptionProb) {
          signals.push({
            type: "corruption",
            instanceId: project.instanceId,
            definitionId: project.definitionId,
            regionId: region.id,
            tick: context.tick,
            message: `Señal de corrupción en "${definition.name}" (${region.name})`,
          });
        }
        if (
          region.regionalOrder < config.megaprojects.sabotageOrderThreshold &&
          rng.next() < sabotageProb
        ) {
          signals.push({
            type: "sabotage",
            instanceId: project.instanceId,
            definitionId: project.definitionId,
            regionId: region.id,
            tick: context.tick,
            message: `Sabotaje en "${definition.name}" (${region.name})`,
          });
        }
      }
      nextProjects.push(updated);
    }

    return changed ? { ...runningRegion, megaprojects: nextProjects } : region;
  });

  const countryEffects: Partial<Record<keyof MegaprojectEffects, number>> = {};
  for (const key of Object.keys(countryEffectTotals) as (keyof MegaprojectEffects)[]) {
    const value = countryEffectTotals[key];
    if (value !== undefined) countryEffects[key] = roundTo(value, 6);
  }

  return {
    regions: nextRegions,
    signals,
    completedEvents,
    approvalBonus: roundTo(assertFinite(approvalBonus, "megaprojects.approvalBonus"), 6),
    countryEffects: countryEffects as MegaprojectEffects,
    weeklyConstructionCostBillions: roundTo(
      assertFinite(weeklyConstructionCost, "megaprojects.weeklyConstructionCostBillions"),
      6,
    ),
    weeklyMaintenanceCostBillions: roundTo(
      assertFinite(weeklyMaintenanceCost, "megaprojects.weeklyMaintenanceCostBillions"),
      6,
    ),
  };
}
