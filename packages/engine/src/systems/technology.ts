import { RAW_TECH_ERAS_1_2 } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, roundTo } from "../core/math";
import type { Rng } from "../core/rng";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CabinetState, CabinetStateV2 } from "../schema/cabinet";
import {
  BUDGET_LEVELS,
  type BudgetBlockId,
  type BudgetLevel,
  type DiscretePoliciesState,
} from "../schema/discretePolicies";
import { InboxMessageSchema, type InboxMessage } from "../schema/inbox";
import type { RegimeType } from "../schema/politicsLaws";
import { DEFAULT_ENACTED_LAWS, type EnactedLaws } from "../schema/reforms";
import type { MegaprojectId, RegionRuntimeState } from "../schema/regions";
import type { CountryRuntimeState } from "../schema/simulationState";
import {
  TECH_BRANCHES,
  TechCatalogSchema,
  type ActiveTechResearch,
  type CountryTechnologyState,
  type CyberOpId,
  type StrategicResourceCondition,
  type TechBranch,
  type TechCatalog,
  type TechDefinition,
  type TechEra,
} from "../schema/technology";
import type { StrategicResourceId } from "../schema/uniqueMegaprojects";
import {
  createDefaultUniqueMegaprojectCatalog,
  type UniqueMegaprojectCatalogMap,
} from "./megaprojects";

const DEFAULT_CATALOG_RAW: TechCatalog = TechCatalogSchema.parse(RAW_TECH_ERAS_1_2);
const DEFAULT_UNIQUE_CATALOG: UniqueMegaprojectCatalogMap =
  createDefaultUniqueMegaprojectCatalog();

function cloneTech(tech: TechDefinition): TechDefinition {
  return {
    ...tech,
    prerequisites: [...tech.prerequisites],
    drawWeights: tech.drawWeights.map((weight) => ({ ...weight })),
    unlocksLawIds: [...tech.unlocksLawIds],
    unlocksUniqueMegaprojectIds: [...tech.unlocksUniqueMegaprojectIds],
    unlocksProjectUpgrades: [...tech.unlocksProjectUpgrades],
    unlocksCyberOps: [...tech.unlocksCyberOps],
    ...(tech.passiveEffects !== undefined ? { passiveEffects: { ...tech.passiveEffects } } : {}),
  };
}

/** Carga y valida el catálogo híbrido por defecto (`tech_eras_1_2.json`). */
export function createDefaultTechCatalog(): TechCatalog {
  return DEFAULT_CATALOG_RAW.map(cloneTech);
}

/** Contexto de país/subsistemas para ciencia, mazo, IA y paso semanal. */
export interface TechnologyContext {
  tick?: number;
  isAi?: boolean;
  catalog?: TechCatalog;
  uniqueCatalog?: UniqueMegaprojectCatalogMap;
  regions?: readonly RegionRuntimeState[];
  discretePolicies?: DiscretePoliciesState;
  enactedLaws?: EnactedLaws;
  cabinetV2?: CabinetStateV2;
  cabinet?: CabinetState;
  regimeType?: RegimeType;
  unlockedTechIds?: readonly string[];
  strategicResourceConditions?: Partial<Record<StrategicResourceId, StrategicResourceCondition>>;
}

export interface WeeklyScienceResult {
  sciencePointsPerWeek: number;
  metric: TrackedMetric;
}

export interface TechPassiveEffectsAggregate {
  scienceRateMultiplier: number;
  gdpGrowthAnnual: number;
  cyberCapacityBonus: number;
  energyEfficiency: number;
  megaprojectSpeedBonus: number;
}

export type TechSelectionRejectionReason =
  | "branch_busy"
  | "unknown_tech"
  | "wrong_branch"
  | "already_unlocked"
  | "era_locked"
  | "missing_prerequisites";

export type SelectTechResult =
  | { ok: true; techState: CountryTechnologyState }
  | { ok: false; reason: TechSelectionRejectionReason; message: string };

export interface TechnologyUnlockSummary {
  techId: string;
  branch: TechBranch;
  unlockedLawIds: string[];
  unlockedUniqueMegaprojectIds: string[];
  unlockedProjectUpgrades: MegaprojectId[];
  unlockedCyberOps: CyberOpId[];
  triggeredEventId?: string;
}

export interface StepTechnologyResult {
  techState: CountryTechnologyState;
  scienceMetric: TrackedMetric;
  sciencePointsPerWeek: number;
  completedTechIds: string[];
  completedSummaries: TechnologyUnlockSummary[];
  unlockedLawIds: string[];
  unlockedUniqueMegaprojectIds: string[];
  unlockedProjectUpgrades: MegaprojectId[];
  unlockedCyberOps: CyberOpId[];
  triggeredEventIds: string[];
  triggeredEventId?: string;
  inboxNotifications: InboxMessage[];
  eraAdvanced: boolean;
  previousEra: TechEra;
  currentEra: TechEra;
}

function catalogMap(catalog: TechCatalog): Map<string, TechDefinition> {
  const map = new Map<string, TechDefinition>();
  for (const tech of catalog) map.set(tech.id, tech);
  return map;
}

function regimeOf(country: CountryRuntimeState, context: TechnologyContext): RegimeType {
  if (context.regimeType !== undefined) return context.regimeType;
  if (country.politicsV2?.regimeType !== undefined) return country.politicsV2.regimeType;
  const legacy = (country as CountryRuntimeState & { regimeType?: RegimeType }).regimeType;
  return legacy ?? "democracy";
}

function sumObjectNumbers(object: object): number {
  let total = 0;
  for (const value of Object.values(object)) {
    if (typeof value === "number" && Number.isFinite(value)) total += value;
  }
  return total;
}

function fiscalShareForBlock(country: CountryRuntimeState, block: BudgetBlockId): number {
  const budget = country.fiscal.budgetPctGdp;
  switch (block) {
    case "infrastructure":
      return budget.infrastructure;
    case "welfare":
      return budget.healthAndSocial;
    case "educationScience":
      return budget.education + budget.researchAndDev;
    case "securityJustice":
      return budget.adminAndJustice;
    case "defense":
      return budget.defense;
  }
}

function resolveBudgetLevel(
  country: CountryRuntimeState,
  block: BudgetBlockId,
  policies: DiscretePoliciesState | undefined,
  config: EngineConfig,
): BudgetLevel {
  if (policies !== undefined) return policies.budgetLevels[block];
  const share = assertFinite(fiscalShareForBlock(country, block), `technology.fiscalShare.${block}`);
  const sharesByLevel = config.discretePolicies.budgetBlockShares[block];
  const descending: readonly BudgetLevel[] = [
    "national_priority",
    "expansion",
    "maintenance",
    "austerity",
  ];
  for (const level of descending) {
    const required = sumObjectNumbers(sharesByLevel[level]);
    if (share >= required - 1e-9) return level;
  }
  return "austerity";
}

function budgetLevelIndex(level: BudgetLevel): number {
  return BUDGET_LEVELS.indexOf(level);
}

function resolvedRegions(
  country: CountryRuntimeState,
  context: TechnologyContext,
): readonly RegionRuntimeState[] {
  return context.regions ?? country.regions ?? [];
}

function resolvedLaws(country: CountryRuntimeState, context: TechnologyContext): EnactedLaws {
  return context.enactedLaws ?? country.politicsV2?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
}

function resolvedUnlockedTechIds(
  country: CountryRuntimeState,
  context: TechnologyContext,
): readonly string[] {
  return context.unlockedTechIds ?? country.unlockedTechIds ?? [];
}

/** Agrega los efectos pasivos de todas las tecnologías desbloqueadas. */
export function aggregateTechPassiveEffects(
  unlockedTechIds: readonly string[],
  catalog: TechCatalog = DEFAULT_CATALOG_RAW,
): TechPassiveEffectsAggregate {
  const byId = catalogMap(catalog);
  const uniqueIds = [...new Set(unlockedTechIds)].sort();
  let scienceRateMultiplier = 1;
  let gdpGrowthAnnual = 0;
  let cyberCapacityBonus = 0;
  let energyEfficiency = 1;
  let megaprojectSpeedBonus = 0;
  for (const id of uniqueIds) {
    const tech = byId.get(id);
    const effects = tech?.passiveEffects;
    if (effects === undefined) continue;
    if (effects.scienceRateMultiplier !== undefined) {
      scienceRateMultiplier *= effects.scienceRateMultiplier;
    }
    if (effects.energyEfficiency !== undefined) {
      energyEfficiency *= effects.energyEfficiency;
    }
    if (effects.gdpGrowthAnnual !== undefined) gdpGrowthAnnual += effects.gdpGrowthAnnual;
    if (effects.cyberCapacityBonus !== undefined) cyberCapacityBonus += effects.cyberCapacityBonus;
    if (effects.megaprojectSpeedBonus !== undefined) {
      megaprojectSpeedBonus += effects.megaprojectSpeedBonus;
    }
  }
  return {
    scienceRateMultiplier: roundTo(
      assertFinite(scienceRateMultiplier, "technology.passive.scienceRateMultiplier"),
      6,
    ),
    gdpGrowthAnnual: roundTo(assertFinite(gdpGrowthAnnual, "technology.passive.gdpGrowthAnnual"), 6),
    cyberCapacityBonus: roundTo(
      assertFinite(cyberCapacityBonus, "technology.passive.cyberCapacityBonus"),
      6,
    ),
    energyEfficiency: roundTo(
      assertFinite(energyEfficiency, "technology.passive.energyEfficiency"),
      6,
    ),
    megaprojectSpeedBonus: roundTo(
      assertFinite(megaprojectSpeedBonus, "technology.passive.megaprojectSpeedBonus"),
      6,
    ),
  };
}

function cabinetCompetenceFactor(
  country: CountryRuntimeState,
  context: TechnologyContext,
  config: EngineConfig,
): { factor: number; source: "v2" | "legacy" | "none" } {
  const cabinetV2 = context.cabinetV2 ?? country.cabinetV2;
  const v2Values: number[] = [];
  if (cabinetV2 !== undefined) {
    for (const slot of Object.values(cabinetV2)) {
      if (slot !== undefined) v2Values.push(slot.minister.competence);
    }
  }
  const rules = config.technology.cabinetCompetence;
  if (v2Values.length > 0) {
    const average = v2Values.reduce((sum, value) => sum + value, 0) / v2Values.length;
    const factor = clamp(
      assertFinite(
        1 + (average - rules.neutralV2) * rules.perPointV2,
        "technology.cabinetCompetence.v2Factor",
      ),
      rules.minFactor,
      rules.maxFactor,
    );
    return { factor, source: "v2" };
  }
  const legacy = context.cabinet;
  if (legacy !== undefined) {
    const legacyValues: number[] = [];
    for (const slot of Object.values(legacy)) {
      if (slot !== undefined) legacyValues.push(slot.minister.competence);
    }
    if (legacyValues.length > 0) {
      const average = legacyValues.reduce((sum, value) => sum + value, 0) / legacyValues.length;
      const factor = clamp(
        assertFinite(
          1 + (average - rules.neutralLegacy) * rules.perPointLegacy,
          "technology.cabinetCompetence.legacyFactor",
        ),
        rules.minFactor,
        rules.maxFactor,
      );
      return { factor, source: "legacy" };
    }
  }
  return { factor: 1, source: "none" };
}

function countCompletedUniversityHubs(regions: readonly RegionRuntimeState[]): number {
  let count = 0;
  for (const region of regions) {
    for (const project of region.megaprojects) {
      if (project.phase === "completed" && project.definitionId === "tech_university_hub") {
        count += 1;
      }
    }
  }
  return count;
}

function countCompletedScienceMegaprojects(
  regions: readonly RegionRuntimeState[],
  uniqueCatalog: UniqueMegaprojectCatalogMap,
  config: EngineConfig,
): number {
  const seen = new Set<string>();
  for (const region of regions) {
    for (const project of region.megaprojects) {
      if (project.phase !== "completed") continue;
      const definition = uniqueCatalog[project.definitionId];
      if (definition === undefined) continue;
      const telecom = definition.effects.telecom ?? 0;
      const growth = definition.effects.gdpGrowthAnnual ?? 0;
      const qualifies =
        definition.requiredTechId !== undefined ||
        telecom >= config.technology.scienceMegaprojectMinTelecomEffect ||
        growth >= config.technology.scienceMegaprojectMinGrowthAnnual;
      if (qualifies) seen.add(definition.id);
    }
  }
  return seen.size;
}

const REGIME_DRIVER_LABELS: Record<RegimeType, string> = {
  democracy: "Régimen democrático",
  hybrid: "Régimen híbrido",
  autocracy: "Régimen autocrático",
};

function pushFactorDriver(
  drivers: Driver[],
  running: number,
  id: string,
  label: string,
  factor: number,
): number {
  const safeFactor = assertFinite(factor, `technology.driver.${id}`);
  if (Math.abs(safeFactor - 1) <= 0) return running;
  const delta = assertFinite(running * (safeFactor - 1), `technology.driver.${id}.delta`);
  if (Math.abs(delta) > 0) drivers.push({ id, label, delta });
  return running + delta;
}

/**
 * Genera puntos de ciencia semanales por rama con desglose causal exacto
 * (`value - previous = sum(drivers)`). 100 % data-driven y puro.
 */
export function computeWeeklySciencePoints(
  country: CountryRuntimeState,
  context: TechnologyContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): WeeklyScienceResult {
  const catalog = context.catalog ?? DEFAULT_CATALOG_RAW;
  const uniqueCatalog = context.uniqueCatalog ?? DEFAULT_UNIQUE_CATALOG;
  const techConfig = config.technology;
  const gdp = assertFinite(country.economy.gdpBillionsUsd, "technology.science.gdp");
  if (gdp <= 0) {
    throw new RangeError(`technology.science.gdp debe ser positivo, recibido ${gdp}`);
  }
  const economyScale = clamp(
    Math.sqrt(gdp / techConfig.referenceGdpBillionsUsd),
    techConfig.minEconomyScale,
    techConfig.maxEconomyScale,
  );
  const base = assertFinite(
    techConfig.baseSciencePointsPerWeek * economyScale,
    "technology.science.base",
  );
  const drivers: Driver[] = [
    {
      id: "base_nacional",
      label: "Base nacional de ciencia y tamaño económico",
      delta: base,
    },
  ];
  let running = base;

  const regions = resolvedRegions(country, context);
  const policies = context.discretePolicies ?? country.discretePolicies;
  const educationLevel = resolveBudgetLevel(
    country,
    "educationScience",
    policies,
    config,
  );
  running = pushFactorDriver(
    drivers,
    running,
    "educacion_ciencia",
    `Bloque Educación y Ciencia (${educationLevel})`,
    techConfig.educationScienceBudgetMultipliers[educationLevel],
  );

  const universityHubs = countCompletedUniversityHubs(regions);
  const hubsFactor =
    1 +
    Math.min(
      universityHubs * techConfig.universityHubBonusPerPolo,
      techConfig.maxUniversityHubBonus,
    );
  running = pushFactorDriver(
    drivers,
    running,
    "polos_universitarios",
    `Polos Universitarios completados (${universityHubs})`,
    hubsFactor,
  );

  const scienceMegaprojects = countCompletedScienceMegaprojects(
    regions,
    uniqueCatalog,
    config,
  );
  const megaprojectFactor =
    1 +
    Math.min(
      scienceMegaprojects * techConfig.uniqueMegaprojectBonus,
      techConfig.maxUniqueMegaprojectBonus,
    );
  running = pushFactorDriver(
    drivers,
    running,
    "megaproyectos_cientificos",
    `Megaproyectos Únicos científicos completados (${scienceMegaprojects})`,
    megaprojectFactor,
  );

  const regime = regimeOf(country, context);
  running = pushFactorDriver(
    drivers,
    running,
    "regimen",
    REGIME_DRIVER_LABELS[regime],
    techConfig.regimeScienceMultipliers[regime],
  );

  const cabinet = cabinetCompetenceFactor(country, context, config);
  const cabinetLabel =
    cabinet.source === "v2"
      ? "Competencia media del gabinete"
      : cabinet.source === "legacy"
        ? "Competencia media del gabinete (legacy)"
        : "Gabinete vacante (neutral)";
  running = pushFactorDriver(
    drivers,
    running,
    "gabinete",
    cabinetLabel,
    cabinet.factor,
  );

  const unlockedTechIds =
    context.unlockedTechIds ??
    (country.unlockedTechIds !== undefined ? country.unlockedTechIds : undefined) ??
    [];
  const passives = aggregateTechPassiveEffects(unlockedTechIds, catalog);
  const passiveFactor = clamp(
    passives.scienceRateMultiplier,
    techConfig.passiveScienceMultiplierMin,
    techConfig.passiveScienceMultiplierMax,
  );
  running = pushFactorDriver(
    drivers,
    running,
    "tecnologias_pasivas",
    "Tecnologías pasivas desbloqueadas",
    passiveFactor,
  );

  const metric = createTrackedMetric(0, drivers, [0, techConfig.maxSciencePointsPerWeek]);
  const sciencePointsPerWeek = assertFinite(
    metric.value,
    "technology.sciencePointsPerWeek",
  );
  return { sciencePointsPerWeek, metric };
}

function isEligibleTech(
  tech: TechDefinition,
  currentEra: TechEra,
  unlockedSet: ReadonlySet<string>,
): boolean {
  if (tech.era > currentEra) return false;
  if (unlockedSet.has(tech.id)) return false;
  return tech.prerequisites.every((prerequisite) => unlockedSet.has(prerequisite));
}

function effectiveDrawWeight(
  tech: TechDefinition,
  country: CountryRuntimeState,
  context: TechnologyContext,
  config: EngineConfig,
): number {
  const regions = resolvedRegions(country, context);
  const laws = resolvedLaws(country, context);
  const lawIds = new Set<string>(Object.values(laws));
  const policies = context.discretePolicies ?? country.discretePolicies;
  let weight = tech.baseDrawWeight;
  for (const condition of tech.drawWeights) {
    let applies = false;
    if ("regionTrait" in condition) {
      applies = regions.some((region) => region.traits.includes(condition.regionTrait));
    } else if ("lawId" in condition) {
      applies = lawIds.has(condition.lawId);
    } else if ("strategicResource" in condition) {
      applies =
        context.strategicResourceConditions?.[condition.strategicResource] ===
        condition.condition;
    } else if ("budgetBlock" in condition) {
      const level = resolveBudgetLevel(country, condition.budgetBlock, policies, config);
      applies = budgetLevelIndex(level) >= budgetLevelIndex(condition.minBudgetLevel);
    }
    if (applies) weight *= condition.multiplier;
  }
  return assertFinite(weight, `technology.drawWeight.${tech.id}`);
}

function drawWeightedWithoutReplacement(
  candidates: readonly { id: string; weight: number }[],
  limit: number,
  rng: Rng,
): string[] {
  const remaining = candidates.map((candidate) => ({ ...candidate }));
  const selected: string[] = [];
  while (selected.length < limit && remaining.length > 0) {
    let totalWeight = 0;
    for (const candidate of remaining) {
      totalWeight += assertFinite(candidate.weight, `technology.drawTotal.${candidate.id}`);
    }
    if (totalWeight <= 0) break;
    const roll = assertFinite(rng.next(), "technology.drawRoll") * totalWeight;
    let cumulative = 0;
    let pickedIndex = remaining.length - 1;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      if (candidate === undefined) continue;
      cumulative += candidate.weight;
      if (roll < cumulative) {
        pickedIndex = index;
        break;
      }
    }
    const picked = remaining[pickedIndex];
    if (picked === undefined) break;
    selected.push(picked.id);
    remaining.splice(pickedIndex, 1);
  }
  return selected;
}

/**
 * Sortea hasta `choicesPerBranch` opciones elegibles de una rama sin reemplazo,
 * ponderando hitos y cartas emergentes por `baseDrawWeight * Π(drawWeights)`.
 */
export function drawBranchOptions(
  country: CountryRuntimeState,
  techState: CountryTechnologyState,
  branch: TechBranch,
  context: TechnologyContext,
  rng: Rng,
  config: EngineConfig = ENGINE_CONFIG,
): string[] {
  const catalog = context.catalog ?? DEFAULT_CATALOG_RAW;
  const unlockedSet = new Set(techState.unlockedTechIds);
  const activeTechId = techState.activeResearchByBranch[branch]?.techId;
  const candidates: { id: string; weight: number }[] = [];
  for (const tech of catalog) {
    if (tech.branch !== branch) continue;
    if (tech.id === activeTechId) continue;
    if (!isEligibleTech(tech, techState.currentEra, unlockedSet)) continue;
    candidates.push({
      id: tech.id,
      weight: effectiveDrawWeight(tech, country, context, config),
    });
  }
  return drawWeightedWithoutReplacement(
    candidates,
    config.technology.choicesPerBranch,
    rng,
  );
}

function cloneActive(active: ActiveTechResearch | null): ActiveTechResearch | null {
  return active === null ? null : { ...active };
}

/** Estado inicial de tecnología: Era I con hasta 3 opciones sorteadas por rama. */
export function createInitialCountryTechnologyState(
  country: CountryRuntimeState,
  rng: Rng,
  options: {
    catalog?: TechCatalog;
    context?: TechnologyContext;
    config?: EngineConfig;
  } = {},
): CountryTechnologyState {
  const config = options.config ?? ENGINE_CONFIG;
  const context: TechnologyContext = {
    ...(options.context ?? {}),
    ...(options.catalog !== undefined ? { catalog: options.catalog } : {}),
  };
  const science = computeWeeklySciencePoints(country, context, config);
  let state: CountryTechnologyState = {
    currentEra: 1,
    unlockedTechIds: [],
    activeResearchByBranch: {
      economy_industry: null,
      society_state: null,
      cyber_defense: null,
    },
    offeredChoicesByBranch: {
      economy_industry: [],
      society_state: [],
      cyber_defense: [],
    },
    sciencePointsPerWeek: science.sciencePointsPerWeek,
  };
  for (const branch of TECH_BRANCHES) {
    const choices = drawBranchOptions(country, state, branch, context, rng, config);
    state = {
      ...state,
      offeredChoicesByBranch: { ...state.offeredChoicesByBranch, [branch]: choices },
    };
  }
  return state;
}

/** Activa una tecnología ofrecida/elegible en su rama sin mutar el estado. */
export function selectTechForBranch(
  techState: CountryTechnologyState,
  branch: TechBranch,
  techId: string,
  catalog: TechCatalog = DEFAULT_CATALOG_RAW,
): SelectTechResult {
  if (techState.activeResearchByBranch[branch] !== null) {
    return {
      ok: false,
      reason: "branch_busy",
      message: `La rama "${branch}" ya tiene una investigación activa`,
    };
  }
  const tech = catalog.find((candidate) => candidate.id === techId);
  if (tech === undefined) {
    return {
      ok: false,
      reason: "unknown_tech",
      message: `Tecnología desconocida: "${techId}"`,
    };
  }
  if (tech.branch !== branch) {
    return {
      ok: false,
      reason: "wrong_branch",
      message: `"${tech.name}" pertenece a la rama "${tech.branch}", no a "${branch}"`,
    };
  }
  const unlockedSet = new Set(techState.unlockedTechIds);
  if (unlockedSet.has(techId)) {
    return {
      ok: false,
      reason: "already_unlocked",
      message: `"${tech.name}" ya fue investigada`,
    };
  }
  if (tech.era > techState.currentEra) {
    return {
      ok: false,
      reason: "era_locked",
      message: `"${tech.name}" es de Era ${tech.era} y aún no está disponible`,
    };
  }
  if (!tech.prerequisites.every((prerequisite) => unlockedSet.has(prerequisite))) {
    return {
      ok: false,
      reason: "missing_prerequisites",
      message: `"${tech.name}" requiere prerrequisitos aún no desbloqueados`,
    };
  }
  const nextState: CountryTechnologyState = {
    ...techState,
    unlockedTechIds: [...techState.unlockedTechIds],
    activeResearchByBranch: {
      ...techState.activeResearchByBranch,
      [branch]: { techId, progressPoints: 0 },
    },
    offeredChoicesByBranch: {
      economy_industry: [...techState.offeredChoicesByBranch.economy_industry],
      society_state: [...techState.offeredChoicesByBranch.society_state],
      cyber_defense: [...techState.offeredChoicesByBranch.cyber_defense],
    },
    ...(techState.espionageBonusByTechId !== undefined
      ? { espionageBonusByTechId: { ...techState.espionageBonusByTechId } }
      : {}),
  };
  return { ok: true, techState: nextState };
}

/**
 * Regla determinista para países IA: prioriza hitos de Era I si faltan para
 * ascender a Era II; si no, elige la opción ofrecida con mayor utilidad
 * contextual (peso efectivo, desbloqueos y era).
 */
export function chooseAiTechForBranch(
  country: CountryRuntimeState,
  techState: CountryTechnologyState,
  branch: TechBranch,
  context: TechnologyContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): string | undefined {
  const catalog = context.catalog ?? DEFAULT_CATALOG_RAW;
  const byId = catalogMap(catalog);
  const unlockedSet = new Set(techState.unlockedTechIds);
  const offered = techState.offeredChoicesByBranch[branch]
    .map((id) => byId.get(id))
    .filter((tech): tech is TechDefinition => {
      if (tech === undefined) return false;
      if (tech.branch !== branch) return false;
      return isEligibleTech(tech, techState.currentEra, unlockedSet);
    });
  if (offered.length === 0) return undefined;

  if (techState.currentEra === 1) {
    const eraOneMilestones = techState.unlockedTechIds.filter((id) => {
      const tech = byId.get(id);
      return tech?.nodeType === "milestone" && tech.era === 1;
    }).length;
    const required = config.technology.milestonesRequiredForEra2;
    if (eraOneMilestones < required) {
      const milestoneOptions = offered.filter(
        (tech) => tech.nodeType === "milestone" && tech.era === 1,
      );
      if (milestoneOptions.length > 0) {
        const sorted = [...milestoneOptions].sort(
          (a, b) => a.researchCost - b.researchCost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
        return sorted[0]?.id;
      }
    }
  }

  const aiConfig = config.technology.ai;
  let best: TechDefinition | undefined;
  let bestScore = -Infinity;
  for (const tech of offered) {
    const weight = effectiveDrawWeight(tech, country, context, config);
    const unlockCount =
      tech.unlocksLawIds.length +
      tech.unlocksUniqueMegaprojectIds.length +
      tech.unlocksProjectUpgrades.length +
      tech.unlocksCyberOps.length +
      (tech.triggersEventId !== undefined ? 1 : 0);
    const score =
      weight * aiConfig.drawWeightFactor +
      (tech.nodeType === "milestone" ? aiConfig.milestoneBonus : 0) +
      (tech.era === techState.currentEra ? aiConfig.currentEraBonus : 0) +
      unlockCount * aiConfig.unlockBonus;
    const better =
      best === undefined ||
      score > bestScore ||
      (score === bestScore &&
        (tech.researchCost < best.researchCost ||
          (tech.researchCost === best.researchCost && tech.id < best.id)));
    if (better) {
      best = tech;
      bestScore = score;
    }
  }
  return best?.id;
}

function techDate(tick: number, config: EngineConfig): string {
  const safeTick = Math.max(0, Math.floor(assertFinite(tick, "technology.tick")));
  const weeksPerYear = config.time.ticksPerYear;
  const year = config.cabinetV2.startYear + Math.floor(safeTick / weeksPerYear);
  const month =
    Math.floor((safeTick % weeksPerYear) / config.time.weeksPerMonth) + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

function describeUnlocks(summary: TechnologyUnlockSummary): string {
  const parts: string[] = [];
  if (summary.unlockedLawIds.length > 0) {
    parts.push(`leyes: ${summary.unlockedLawIds.join(", ")}`);
  }
  if (summary.unlockedUniqueMegaprojectIds.length > 0) {
    parts.push(`obras únicas: ${summary.unlockedUniqueMegaprojectIds.join(", ")}`);
  }
  if (summary.unlockedProjectUpgrades.length > 0) {
    parts.push(`mejoras de proyecto: ${summary.unlockedProjectUpgrades.join(", ")}`);
  }
  if (summary.unlockedCyberOps.length > 0) {
    parts.push(`operaciones ciber: ${summary.unlockedCyberOps.join(", ")}`);
  }
  if (summary.triggeredEventId !== undefined) {
    parts.push(`evento: ${summary.triggeredEventId}`);
  }
  return parts.length > 0 ? parts.join("; ") : "sin desbloqueos adicionales";
}

/**
 * Avanza una semana la investigación de un país. Función pura: no muta
 * `country`, `techState`, `context` ni catálogos; consume solo `rng` inyectado.
 */
export function stepTechnology(
  country: CountryRuntimeState,
  techState: CountryTechnologyState,
  context: TechnologyContext,
  rng: Rng,
  config: EngineConfig = ENGINE_CONFIG,
): StepTechnologyResult {
  const catalog = context.catalog ?? DEFAULT_CATALOG_RAW;
  const uniqueCatalog = context.uniqueCatalog ?? DEFAULT_UNIQUE_CATALOG;
  const resolvedContext: TechnologyContext = { ...context, catalog, uniqueCatalog };
  const byId = catalogMap(catalog);
  const tick = context.tick ?? 0;
  const date = techDate(tick, config);

  const science = computeWeeklySciencePoints(
    country,
    { ...resolvedContext, unlockedTechIds: techState.unlockedTechIds },
    config,
  );
  const rate = science.sciencePointsPerWeek;

  const active: Record<TechBranch, ActiveTechResearch | null> = {
    economy_industry: cloneActive(techState.activeResearchByBranch.economy_industry),
    society_state: cloneActive(techState.activeResearchByBranch.society_state),
    cyber_defense: cloneActive(techState.activeResearchByBranch.cyber_defense),
  };
  const offered: Record<TechBranch, string[]> = {
    economy_industry: [...techState.offeredChoicesByBranch.economy_industry],
    society_state: [...techState.offeredChoicesByBranch.society_state],
    cyber_defense: [...techState.offeredChoicesByBranch.cyber_defense],
  };
  let espionageBonuses: Record<string, number> =
    techState.espionageBonusByTechId !== undefined
      ? { ...techState.espionageBonusByTechId }
      : {};
  let currentEra: TechEra = techState.currentEra;
  const previousEra: TechEra = techState.currentEra;
  let unlocked: string[] = [...techState.unlockedTechIds];
  const unlockedSet = new Set(unlocked);

  if (context.isAi === true) {
    const aiState: CountryTechnologyState = {
      ...techState,
      currentEra,
      unlockedTechIds: unlocked,
      activeResearchByBranch: { ...active },
      offeredChoicesByBranch: { ...offered },
    };
    for (const branch of TECH_BRANCHES) {
      if (active[branch] !== null) continue;
      if (offered[branch].length === 0) continue;
      const chosen = chooseAiTechForBranch(country, aiState, branch, resolvedContext, config);
      if (chosen !== undefined) {
        active[branch] = { techId: chosen, progressPoints: 0 };
        aiState.activeResearchByBranch = { ...active };
      }
    }
  }

  const notifications: InboxMessage[] = [];
  const completedTechIds: string[] = [];
  const completedSummaries: TechnologyUnlockSummary[] = [];
  const completedBranches: TechBranch[] = [];
  const unlockedLawIds: string[] = [];
  const unlockedUniqueMegaprojectIds: string[] = [];
  const unlockedProjectUpgrades: MegaprojectId[] = [];
  const unlockedCyberOps: CyberOpId[] = [];

  for (const branch of TECH_BRANCHES) {
    const research = active[branch];
    if (research === null) continue;
    const tech = byId.get(research.techId);
    if (tech === undefined) {
      throw new RangeError(`technology: definición inexistente "${research.techId}"`);
    }
    let bonusPoints = 0;
    if (Object.prototype.hasOwnProperty.call(espionageBonuses, tech.id)) {
      const fraction = assertFinite(
        espionageBonuses[tech.id] ?? 0,
        `technology.espionageBonus.${tech.id}`,
      );
      const clamped = clamp(fraction, 0, config.technology.espionageBonusMaxFraction);
      bonusPoints = assertFinite(
        clamped * tech.researchCost,
        `technology.espionageBonusPoints.${tech.id}`,
      );
      const remaining = { ...espionageBonuses };
      delete remaining[tech.id];
      espionageBonuses = remaining;
    }
    const totalProgress = assertFinite(
      research.progressPoints + rate + bonusPoints,
      `technology.progress.${tech.id}`,
    );
    if (totalProgress >= tech.researchCost) {
      if (!unlockedSet.has(tech.id)) {
        unlocked = [...unlocked, tech.id];
        unlockedSet.add(tech.id);
      }
      active[branch] = null;
      completedBranches.push(branch);
      completedTechIds.push(tech.id);
      const summary: TechnologyUnlockSummary = {
        techId: tech.id,
        branch,
        unlockedLawIds: [...tech.unlocksLawIds],
        unlockedUniqueMegaprojectIds: [...tech.unlocksUniqueMegaprojectIds],
        unlockedProjectUpgrades: [...tech.unlocksProjectUpgrades],
        unlockedCyberOps: [...tech.unlocksCyberOps],
        ...(tech.triggersEventId !== undefined ? { triggeredEventId: tech.triggersEventId } : {}),
      };
      completedSummaries.push(summary);
      unlockedLawIds.push(...summary.unlockedLawIds);
      unlockedUniqueMegaprojectIds.push(...summary.unlockedUniqueMegaprojectIds);
      unlockedProjectUpgrades.push(...summary.unlockedProjectUpgrades);
      unlockedCyberOps.push(...summary.unlockedCyberOps);
      notifications.push(
        InboxMessageSchema.parse({
          id: `technology:unlock:${country.id}:${tech.id}:${tick}`,
          tick: Math.max(0, Math.floor(tick)),
          date,
          category: "news",
          sender: "economia",
          title: `Tecnología completada: ${tech.name}`,
          body: `Se completó la investigación «${tech.name}» en la rama ${branch}. Desbloqueos: ${describeUnlocks(summary)}.`,
          severity: "info",
          read: false,
        }),
      );
    } else {
      active[branch] = {
        techId: tech.id,
        progressPoints: roundTo(clamp(totalProgress, 0, tech.researchCost), 6),
      };
    }
  }

  let eraAdvanced = false;
  if (currentEra === 1) {
    const eraOneMilestones = unlocked.filter((id) => {
      const tech = byId.get(id);
      return tech?.nodeType === "milestone" && tech.era === 1;
    }).length;
    if (eraOneMilestones >= config.technology.milestonesRequiredForEra2) {
      currentEra = 2;
      eraAdvanced = true;
      notifications.push(
        InboxMessageSchema.parse({
          id: `technology:era:${country.id}:${tick}`,
          tick: Math.max(0, Math.floor(tick)),
          date,
          category: "news",
          sender: "economia",
          title: "Nueva Era Tecnológica: Era II",
          body: `Se completaron ${eraOneMilestones} hitos de Era I. La investigación nacional entra en la Era II con nuevas tecnologías disponibles.`,
          severity: "warning",
          read: false,
        }),
      );
    }
  }

  const buildState = (): CountryTechnologyState => ({
    currentEra,
    unlockedTechIds: [...unlocked],
    activeResearchByBranch: {
      economy_industry: cloneActive(active.economy_industry),
      society_state: cloneActive(active.society_state),
      cyber_defense: cloneActive(active.cyber_defense),
    },
    offeredChoicesByBranch: {
      economy_industry: [...offered.economy_industry],
      society_state: [...offered.society_state],
      cyber_defense: [...offered.cyber_defense],
    },
    sciencePointsPerWeek: rate,
    ...(Object.keys(espionageBonuses).length > 0
      ? { espionageBonusByTechId: { ...espionageBonuses } }
      : {}),
  });

  let workingState = buildState();
  for (const branch of completedBranches) {
    offered[branch] = drawBranchOptions(
      country,
      workingState,
      branch,
      resolvedContext,
      rng,
      config,
    );
    workingState = buildState();
  }

  if (completedTechIds.length > 0) {
    for (const branch of TECH_BRANCHES) {
      if (completedBranches.includes(branch)) continue;
      if (active[branch] !== null) continue;
      if (offered[branch].length >= config.technology.choicesPerBranch) continue;
      const currentOffered = new Set(offered[branch]);
      const unlockedNow = new Set(workingState.unlockedTechIds);
      const hasNewCandidate = catalog.some(
        (tech) =>
          tech.branch === branch &&
          !currentOffered.has(tech.id) &&
          isEligibleTech(tech, workingState.currentEra, unlockedNow),
      );
      if (!hasNewCandidate) continue;
      offered[branch] = drawBranchOptions(
        country,
        workingState,
        branch,
        resolvedContext,
        rng,
        config,
      );
      workingState = buildState();
    }
  }

  if (eraAdvanced) {
    for (const branch of TECH_BRANCHES) {
      if (active[branch] !== null) continue;
      const choices = offered[branch];
      const hasNewEraChoice = choices.some((id) => byId.get(id)?.era === currentEra);
      if (choices.length < config.technology.choicesPerBranch || !hasNewEraChoice) {
        offered[branch] = drawBranchOptions(
          country,
          workingState,
          branch,
          resolvedContext,
          rng,
          config,
        );
        workingState = buildState();
      }
    }
  }

  const techStateNext = buildState();
  const triggeredEventIds = completedSummaries
    .map((summary) => summary.triggeredEventId)
    .filter((eventId): eventId is string => eventId !== undefined);
  return {
    techState: techStateNext,
    scienceMetric: science.metric,
    sciencePointsPerWeek: rate,
    completedTechIds,
    completedSummaries,
    unlockedLawIds,
    unlockedUniqueMegaprojectIds,
    unlockedProjectUpgrades,
    unlockedCyberOps,
    triggeredEventIds,
    ...(triggeredEventIds[0] !== undefined ? { triggeredEventId: triggeredEventIds[0] } : {}),
    inboxNotifications: notifications,
    eraAdvanced,
    previousEra,
    currentEra,
  };
}
