import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { historyDate } from "../core/history";
import { assertFinite, clamp } from "../core/math";
import type { Rng } from "../core/rng";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import {
  CyberOperationSchema,
  WorldCyberStateSchema,
  type CountryCyberState,
  type CyberAction,
  type CyberAttributionRiskLabel,
  type CyberDefensePosture,
  type CyberOperation,
  type WorldCyberState,
} from "../schema/cyber";
import type { WorldDiplomacyState } from "../schema/diplomacy";
import type {
  BudgetBlockId,
  BudgetLevel,
  DiscretePoliciesState,
} from "../schema/discretePolicies";
import { InboxMessageSchema, type InboxMessage } from "../schema/inbox";
import { DEFAULT_ENACTED_LAWS, type EnactedLaws } from "../schema/reforms";
import type { RegionRuntimeState } from "../schema/regions";
import type { CountryRuntimeState } from "../schema/simulationState";
import type { CyberOpId, TechCatalog } from "../schema/technology";
import type { CountryId, WorldState } from "../schema/worldState";
import { applyCyberAttributionPenalty } from "./diplomacy";
import { aggregateTechPassiveEffects, createDefaultTechCatalog } from "./technology";

type CyberConfig = EngineConfig["cyber"];

const DESCENDING_BUDGET_LEVELS: readonly BudgetLevel[] = [
  "national_priority",
  "expansion",
  "maintenance",
  "austerity",
];

/** Contexto opcional de cálculo/acción del dominio Ciber. */
export interface CyberContext {
  catalog?: TechCatalog;
  regions?: readonly RegionRuntimeState[];
  discretePolicies?: DiscretePoliciesState;
  enactedLaws?: EnactedLaws;
  unlockedTechIds?: readonly string[];
  unlockedCyberOps?: readonly CyberOpId[];
  defensePosture?: CyberDefensePosture;
  initialPostureByCountry?: Readonly<Record<string, CyberDefensePosture>>;
}

export interface CyberCapabilities {
  cyberCapacity: number;
  cyberDefense: number;
  maxActiveOperations: 1 | 2;
  metric: TrackedMetric;
  defenseMetric: TrackedMetric;
}

export interface CyberAttributionAssessment {
  riskLabel: CyberAttributionRiskLabel;
  probability: number;
}

export interface CyberLaunchValidation {
  allowed: boolean;
  reason?: string;
}

export interface CyberActionResult {
  cyberState: WorldCyberState;
  applied: boolean;
  reason?: string;
  operation?: CyberOperation;
}

export interface CyberDiplomaticIncidentEvent {
  id: string;
  tick: number;
  attackerId: CountryId;
  targetCountryId: CountryId;
  operationId: string;
  opType: CyberOpId;
  riskLabel: CyberAttributionRiskLabel;
  severity: "info" | "warning" | "critical";
  title: string;
  body: string;
}

export interface CyberPoliticalEffect {
  socialStabilityDelta: number;
  governmentApprovalDelta: number;
  protestRiskDelta: number;
}

export interface CyberStepResult {
  cyberState: WorldCyberState;
  diplomacyState: WorldDiplomacyState;
  capabilitiesByCountry: Record<CountryId, CyberCapabilities>;
  espionageBonusesByCountry: Record<CountryId, Record<string, number>>;
  megaprojectDelayByCountry: Record<CountryId, number>;
  megaprojectProgressPenaltyByInstance: Record<string, number>;
  regionOrderDeltaByRegion: Record<string, number>;
  politicalEffectsByCountry: Record<CountryId, CyberPoliticalEffect>;
  inboxNotifications: InboxMessage[];
  diplomaticIncidentEvents: CyberDiplomaticIncidentEvent[];
  completedOperationIds: string[];
  blockedOperationIds: string[];
  attributedOperationIds: string[];
}

function fiscalShareForBlock(
  country: CountryRuntimeState,
  block: BudgetBlockId,
): number {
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
  if (policies !== undefined) {
    return policies.budgetLevels[block];
  }
  const share = assertFinite(fiscalShareForBlock(country, block), "cyber.fiscalShare");
  const sharesByLevel = config.discretePolicies.budgetBlockShares[block];
  for (const level of DESCENDING_BUDGET_LEVELS) {
    const threshold = Object.values(sharesByLevel[level]).reduce(
      (sum, value) => sum + value,
      0,
    );
    if (share >= threshold - 1e-9) return level;
  }
  return "austerity";
}

function resolvedRegions(
  country: CountryRuntimeState,
  context: CyberContext,
): readonly RegionRuntimeState[] {
  return context.regions ?? country.regions ?? [];
}

function resolvedLaws(country: CountryRuntimeState, context: CyberContext): EnactedLaws {
  return context.enactedLaws ?? country.politicsV2?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
}

function resolvedPolicies(
  country: CountryRuntimeState,
  context: CyberContext,
): DiscretePoliciesState | undefined {
  return context.discretePolicies ?? country.discretePolicies;
}

function resolvedUnlockedTechIds(
  country: CountryRuntimeState,
  context: CyberContext,
): readonly string[] {
  return context.unlockedTechIds ?? country.unlockedTechIds ?? [];
}

function digitalStateLawCount(laws: EnactedLaws, config: CyberConfig): number {
  const ids: readonly string[] = config.digitalStateLawIds;
  return Object.values(laws).filter((lawId) => ids.includes(lawId)).length;
}

function completedDigitalStateProjects(
  regions: readonly RegionRuntimeState[],
  config: CyberConfig,
): number {
  let count = 0;
  for (const region of regions) {
    for (const megaproject of region.megaprojects) {
      if (
        megaproject.phase === "completed" &&
        megaproject.definitionId === config.digitalStateProjectId
      ) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Calcula capacidad y defensa cibernética de un país a partir de su
 * infraestructura, tecnología, Estado Digital, presupuesto y postura.
 */
export function computeCyberCapabilities(
  country: CountryRuntimeState,
  context: CyberContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): CyberCapabilities {
  const cyber = config.cyber;
  const catalog = context.catalog ?? createDefaultTechCatalog();
  const unlockedTechIds = resolvedUnlockedTechIds(country, context);
  const unlockedSet = new Set(unlockedTechIds);
  const regions = resolvedRegions(country, context);
  const laws = resolvedLaws(country, context);
  const policies = resolvedPolicies(country, context);
  const posture = context.defensePosture ?? "standard";

  const telecom = assertFinite(
    country.infrastructure.telecom * cyber.telecomCapacityWeight,
    "cyber.telecom",
  );
  const passive = aggregateTechPassiveEffects(unlockedTechIds, catalog);
  const techBonus = assertFinite(
    passive.cyberCapacityBonus +
      catalog.filter((tech) => unlockedSet.has(tech.id) && tech.branch === "cyber_defense")
        .length *
        cyber.capacityPerCyberTech,
    "cyber.techBonus",
  );
  const digitalLaws = digitalStateLawCount(laws, cyber) * cyber.digitalStateLawBonus;
  const digitalProjects =
    Math.min(
      completedDigitalStateProjects(regions, cyber),
      cyber.digitalStateProjectCap,
    ) * cyber.digitalStateProjectBonus;
  const digitalState = assertFinite(digitalLaws + digitalProjects, "cyber.digitalState");
  const securityLevel = resolveBudgetLevel(country, "securityJustice", policies, config);
  const defenseLevel = resolveBudgetLevel(country, "defense", policies, config);
  const securityFactor = cyber.budgetLevelFactor[securityLevel];
  const defenseFactor = cyber.budgetLevelFactor[defenseLevel];

  const capacityDrivers: Driver[] = [
    { id: "cyber_base_capacity", label: "Capacidad base del dominio", delta: cyber.baseCapacity },
    {
      id: "cyber_telecom",
      label: "Infraestructura de telecomunicaciones",
      delta: telecom,
    },
    {
      id: "cyber_tech",
      label: "Tecnologías de ciberdefensa",
      delta: techBonus,
    },
    {
      id: "cyber_digital_state",
      label: "Estado Digital (leyes y proyectos)",
      delta: digitalState,
    },
    {
      id: "cyber_security_budget",
      label: "Bloque Seguridad y Justicia",
      delta: cyber.securityBudgetCapacityBonus * securityFactor,
    },
    {
      id: "cyber_defense_budget",
      label: "Bloque Defensa",
      delta: cyber.defenseBudgetCapacityBonus * defenseFactor,
    },
  ];
  const capacityMetric = createTrackedMetric(0, capacityDrivers, [0, 100]);
  const cyberCapacity = assertFinite(capacityMetric.value, "cyber.cyberCapacity");

  const postureMultiplier = cyber.postureDefenseMultiplier[posture];
  const prePostureDefenseDrivers: Driver[] = [
    { id: "cyber_base_defense", label: "Defensa base del dominio", delta: cyber.baseDefense },
    {
      id: "cyber_defense_telecom",
      label: "Telecomunicaciones protegidas",
      delta: telecom,
    },
    {
      id: "cyber_defense_tech",
      label: "Tecnologías de ciberdefensa",
      delta: techBonus,
    },
    {
      id: "cyber_defense_digital_state",
      label: "Estado Digital (leyes y proyectos)",
      delta: digitalState,
    },
    {
      id: "cyber_defense_security_budget",
      label: "Bloque Seguridad y Justicia (defensa)",
      delta: cyber.securityBudgetDefenseBonus * securityFactor,
    },
    {
      id: "cyber_defense_defense_budget",
      label: "Bloque Defensa (defensa)",
      delta: cyber.defenseBudgetDefenseBonus * defenseFactor,
    },
  ];
  const defenseDrivers: Driver[] = prePostureDefenseDrivers.map((driver) => ({
    ...driver,
    delta: assertFinite(driver.delta * postureMultiplier, `cyber.defense.${driver.id}`),
  }));
  const defenseMetric = createTrackedMetric(0, defenseDrivers, [0, 100]);
  const cyberDefense = assertFinite(defenseMetric.value, "cyber.cyberDefense");

  const maxActiveOperations = (cyberCapacity >= cyber.secondOperationCapacityThreshold
    ? cyber.maxActiveOperationsCap
    : cyber.maxActiveOperationsBase) as 1 | 2;

  return {
    cyberCapacity,
    cyberDefense,
    maxActiveOperations,
    metric: capacityMetric,
    defenseMetric,
  };
}

/** Evalúa el riesgo de atribución de una operación según ofensiva y defensa rival. */
export function assessCyberAttributionRisk(
  attackerCapacity: number,
  defenderDefense: number,
  opType: CyberOpId,
  config: EngineConfig = ENGINE_CONFIG,
): CyberAttributionAssessment {
  const attribution = config.cyber.attribution;
  const capacity = assertFinite(attackerCapacity, "cyber.attackerCapacity");
  const defense = assertFinite(defenderDefense, "cyber.defenderDefense");
  const raw =
    attribution.baseProbability +
    defense * attribution.defenderDefenseWeight -
    capacity * attribution.attackerCapacityWeight +
    attribution.opTypeRiskBonus[opType];
  const probability = clamp(
    roundProbability(raw),
    attribution.minProbability,
    attribution.maxProbability,
  );
  let riskLabel: CyberAttributionRiskLabel = "extreme";
  if (probability < attribution.lowThreshold) {
    riskLabel = "low";
  } else if (probability < attribution.moderateThreshold) {
    riskLabel = "moderate";
  } else if (probability < attribution.highThreshold) {
    riskLabel = "high";
  }
  return { riskLabel, probability };
}

function roundProbability(value: number): number {
  return Math.round(assertFinite(value, "cyber.probability") * 1e6) / 1e6;
}

function cloneOperation(operation: CyberOperation): CyberOperation {
  return { ...operation };
}

function cloneCyberState(state: WorldCyberState): WorldCyberState {
  const byCountry: Record<CountryId, CountryCyberState> = {};
  for (const [countryId, countryState] of Object.entries(state.byCountry)) {
    byCountry[countryId] = {
      ...countryState,
      activeOperations: countryState.activeOperations.map(cloneOperation),
      recentCompletedOperations: countryState.recentCompletedOperations.map(cloneOperation),
    };
  }
  return { byCountry };
}

/** Construye el estado cibernético inicial para todos los países del mundo. */
export function createInitialCyberState(
  world: WorldState,
  context: CyberContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): WorldCyberState {
  const byCountry: Record<CountryId, CountryCyberState> = {};
  for (const countryId of world.countryOrder) {
    const country = world.countries[countryId];
    if (country === undefined) continue;
    const posture = context.initialPostureByCountry?.[countryId] ?? "standard";
    const capabilities = computeCyberCapabilities(
      country,
      { ...context, defensePosture: posture },
      config,
    );
    byCountry[countryId] = {
      cyberCapacity: capabilities.cyberCapacity,
      cyberDefense: capabilities.cyberDefense,
      defensePosture: posture,
      maxActiveOperations: capabilities.maxActiveOperations,
      activeOperations: [],
      recentCompletedOperations: [],
    };
  }
  return WorldCyberStateSchema.parse({ byCountry });
}

/** Valida si un actor puede lanzar una operación contra un objetivo. */
export function canLaunchCyberOperation(
  world: WorldState,
  cyberState: WorldCyberState,
  actorId: CountryId,
  targetCountryId: CountryId,
  opType: CyberOpId,
  context: CyberContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): CyberLaunchValidation {
  const actorCountry = world.countries[actorId];
  const targetCountry = world.countries[targetCountryId];
  const actorState = cyberState.byCountry[actorId];
  if (actorCountry === undefined || actorState === undefined) {
    return { allowed: false, reason: "El país atacante no existe en el mundo" };
  }
  if (targetCountry === undefined || cyberState.byCountry[targetCountryId] === undefined) {
    return { allowed: false, reason: "El país objetivo no existe en el mundo" };
  }
  if (actorId === targetCountryId) {
    return { allowed: false, reason: "No se permiten operaciones cibernéticas auto-dirigidas" };
  }
  if (
    context.unlockedCyberOps !== undefined &&
    !context.unlockedCyberOps.includes(opType)
  ) {
    return {
      allowed: false,
      reason: `La operación "${opType}" no está desbloqueada por tecnología`,
    };
  }
  if (actorState.activeOperations.length >= actorState.maxActiveOperations) {
    return {
      allowed: false,
      reason: `El país alcanzó su límite de ${actorState.maxActiveOperations} operaciones activas`,
    };
  }
  const duplicate = actorState.activeOperations.some(
    (operation) =>
      operation.targetCountryId === targetCountryId && operation.opType === opType,
  );
  if (duplicate) {
    return {
      allowed: false,
      reason: "Ya existe una operación activa contra el mismo objetivo y tipo",
    };
  }
  if (config.cyber.maxActiveOperationsBase < 1) {
    return { allowed: false, reason: "Configuración inválida de operaciones activas" };
  }
  return { allowed: true };
}

function nextOperationId(
  actorState: CountryCyberState,
  actorId: CountryId,
  targetCountryId: CountryId,
  opType: CyberOpId,
  tick: number,
): string {
  const base = `${actorId}_${opType}_${targetCountryId}_${tick}`;
  const existing = new Set<string>([
    ...actorState.activeOperations.map((operation) => operation.id),
    ...actorState.recentCompletedOperations.map((operation) => operation.id),
  ]);
  if (!existing.has(base)) return base;
  let sequence = 1;
  while (existing.has(`${base}_${sequence}`)) sequence += 1;
  return `${base}_${sequence}`;
}

function pushRecentOperation(
  state: CountryCyberState,
  operation: CyberOperation,
  config: EngineConfig,
): void {
  state.recentCompletedOperations.push(cloneOperation(operation));
  const limit = config.cyber.recentCompletedOperationsLimit;
  if (state.recentCompletedOperations.length > limit) {
    state.recentCompletedOperations = state.recentCompletedOperations.slice(-limit);
  }
}

/** Aplica una acción tipada del dominio Ciber sin mutar las entradas. */
export function applyCyberAction(
  world: WorldState,
  cyberState: WorldCyberState,
  action: CyberAction,
  context: CyberContext = {},
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
): CyberActionResult {
  const safeTick = Math.max(0, Math.trunc(assertFinite(tick, "cyber.tick")));
  const next = cloneCyberState(cyberState);

  if (action.type === "setCyberPosture") {
    const country = world.countries[action.actorId];
    const countryState = next.byCountry[action.actorId];
    if (country === undefined || countryState === undefined) {
      return { cyberState: next, applied: false, reason: "El país no existe en el mundo" };
    }
    const capabilities = computeCyberCapabilities(
      country,
      { ...context, defensePosture: action.posture },
      config,
    );
    countryState.defensePosture = action.posture;
    countryState.cyberCapacity = capabilities.cyberCapacity;
    countryState.cyberDefense = capabilities.cyberDefense;
    countryState.maxActiveOperations = capabilities.maxActiveOperations;
    return { cyberState: WorldCyberStateSchema.parse(next), applied: true };
  }

  if (action.type === "launchCyberOperation") {
    const validation = canLaunchCyberOperation(
      world,
      next,
      action.actorId,
      action.targetCountryId,
      action.opType,
      context,
      config,
    );
    if (!validation.allowed) {
      return { cyberState: next, applied: false, reason: validation.reason };
    }
    const actorState = next.byCountry[action.actorId];
    const targetState = next.byCountry[action.targetCountryId];
    if (actorState === undefined || targetState === undefined) {
      return { cyberState: next, applied: false, reason: "Estado cibernético inexistente" };
    }
    const assessment = assessCyberAttributionRisk(
      actorState.cyberCapacity,
      targetState.cyberDefense,
      action.opType,
      config,
    );
    const operation = CyberOperationSchema.parse({
      id: nextOperationId(
        actorState,
        action.actorId,
        action.targetCountryId,
        action.opType,
        safeTick,
      ),
      attackerId: action.actorId,
      targetCountryId: action.targetCountryId,
      ...(action.targetRegionId !== undefined ? { targetRegionId: action.targetRegionId } : {}),
      ...(action.targetTechId !== undefined ? { targetTechId: action.targetTechId } : {}),
      opType: action.opType,
      progressPct: 0,
      status: "active",
      startedTick: safeTick,
      attributed: false,
      riskLabel: assessment.riskLabel,
    });
    actorState.activeOperations.push(operation);
    return {
      cyberState: WorldCyberStateSchema.parse(next),
      applied: true,
      operation,
    };
  }

  const actorState = next.byCountry[action.actorId];
  if (actorState === undefined) {
    return { cyberState: next, applied: false, reason: "El país no existe en el mundo" };
  }
  const index = actorState.activeOperations.findIndex(
    (operation) => operation.id === action.operationId,
  );
  if (index < 0) {
    return {
      cyberState: next,
      applied: false,
      reason: "La operación activa no existe para el actor",
    };
  }
  const [operation] = actorState.activeOperations.splice(index, 1);
  if (operation === undefined) {
    return { cyberState: next, applied: false, reason: "Operación inexistente" };
  }
  const cancelled: CyberOperation = { ...operation, status: "cancelled" };
  pushRecentOperation(actorState, cancelled, config);
  return {
    cyberState: WorldCyberStateSchema.parse(next),
    applied: true,
    operation: cancelled,
  };
}

function countryDisplayName(world: WorldState, countryId: CountryId): string {
  return world.countries[countryId]?.name ?? countryId;
}

function chooseEspionageTech(
  attacker: CountryRuntimeState,
  target: CountryRuntimeState,
  requestedTechId: string | undefined,
  catalog: TechCatalog,
): string | undefined {
  const attackerTechs = new Set(attacker.unlockedTechIds ?? []);
  const targetTechs = new Set(target.unlockedTechIds ?? []);
  const validTechIds = new Set(catalog.map((tech) => tech.id));
  if (
    requestedTechId !== undefined &&
    validTechIds.has(requestedTechId) &&
    !attackerTechs.has(requestedTechId) &&
    targetTechs.has(requestedTechId)
  ) {
    return requestedTechId;
  }
  if (requestedTechId !== undefined && validTechIds.has(requestedTechId) && !attackerTechs.has(requestedTechId) && targetTechs.size === 0) {
    return requestedTechId;
  }
  const candidates = catalog
    .filter(
      (tech) =>
        targetTechs.has(tech.id) &&
        !attackerTechs.has(tech.id) &&
        validTechIds.has(tech.id),
    )
    .sort((a, b) => b.researchCost - a.researchCost || a.id.localeCompare(b.id));
  return candidates[0]?.id;
}

function findSabotageTarget(
  targetRegions: readonly RegionRuntimeState[],
  requestedRegionId: string | undefined,
): {
  region: RegionRuntimeState | undefined;
  megaprojectRegionId: string | undefined;
  megaprojectInstanceId: string | undefined;
} {
  const region =
    (requestedRegionId !== undefined
      ? targetRegions.find((candidate) => candidate.id === requestedRegionId)
      : undefined) ??
    targetRegions.find((candidate) => candidate.isCapital) ??
    targetRegions[0];
  const candidateRegions =
    requestedRegionId !== undefined
      ? targetRegions.filter((candidate) => candidate.id === requestedRegionId)
      : targetRegions;
  let selectedRegionId: string | undefined;
  let selectedInstanceId: string | undefined;
  let selectedProgress = -1;
  for (const candidateRegion of candidateRegions) {
    for (const megaproject of candidateRegion.megaprojects) {
      if (megaproject.phase === "completed") continue;
      const isBetter =
        megaproject.progressPct > selectedProgress ||
        (megaproject.progressPct === selectedProgress &&
          selectedInstanceId !== undefined &&
          megaproject.instanceId.localeCompare(selectedInstanceId) < 0);
      if (isBetter) {
        selectedProgress = megaproject.progressPct;
        selectedRegionId = candidateRegion.id;
        selectedInstanceId = megaproject.instanceId;
      }
    }
  }
  return {
    region,
    megaprojectRegionId: selectedRegionId,
    megaprojectInstanceId: selectedInstanceId,
  };
}

/** Avanza un tick semanal del dominio Ciber y devuelve efectos puros para 4.2. */
export function stepCyber(
  world: WorldState,
  cyberState: WorldCyberState,
  diplomacyState: WorldDiplomacyState,
  context: CyberContext,
  rng: Rng,
  config: EngineConfig = ENGINE_CONFIG,
): CyberStepResult {
  const cyber = config.cyber;
  const nextCyberState = cloneCyberState(cyberState);
  let nextDiplomacyState = diplomacyState;
  const capabilitiesByCountry: Record<CountryId, CyberCapabilities> = {};
  const espionageBonusesByCountry: Record<CountryId, Record<string, number>> = {};
  const megaprojectDelayByCountry: Record<CountryId, number> = {};
  const megaprojectProgressPenaltyByInstance: Record<string, number> = {};
  const regionOrderDeltaByRegion: Record<string, number> = {};
  const politicalEffectsByCountry: Record<CountryId, CyberPoliticalEffect> = {};
  const inboxNotifications: InboxMessage[] = [];
  const diplomaticIncidentEvents: CyberDiplomaticIncidentEvent[] = [];
  const completedOperationIds: string[] = [];
  const blockedOperationIds: string[] = [];
  const attributedOperationIds: string[] = [];

  const {
    unlockedTechIds: _unlockedTechOverride,
    defensePosture: _postureOverride,
    unlockedCyberOps: _unlockedOpsOverride,
    ...sharedContext
  } = context;
  const catalog = context.catalog ?? createDefaultTechCatalog();
  const tick = Math.max(0, Math.trunc(assertFinite(world.tick, "cyber.world.tick")));
  const date = historyDate(world.year, world.month, world.week);

  for (const countryId of world.countryOrder) {
    const country = world.countries[countryId];
    if (country === undefined) continue;
    const posture = nextCyberState.byCountry[countryId]?.defensePosture ?? "standard";
    const capabilities = computeCyberCapabilities(
      country,
      { ...sharedContext, catalog, defensePosture: posture },
      config,
    );
    capabilitiesByCountry[countryId] = capabilities;
    const existing = nextCyberState.byCountry[countryId];
    if (existing === undefined) {
      nextCyberState.byCountry[countryId] = {
        cyberCapacity: capabilities.cyberCapacity,
        cyberDefense: capabilities.cyberDefense,
        defensePosture: posture,
        maxActiveOperations: capabilities.maxActiveOperations,
        activeOperations: [],
        recentCompletedOperations: [],
      };
    } else {
      existing.cyberCapacity = capabilities.cyberCapacity;
      existing.cyberDefense = capabilities.cyberDefense;
      existing.maxActiveOperations = capabilities.maxActiveOperations;
    }
  }

  const activeEntries: Array<{ attackerId: CountryId; operation: CyberOperation }> = [];
  for (const countryId of world.countryOrder) {
    const countryState = nextCyberState.byCountry[countryId];
    if (countryState === undefined) continue;
    const sorted = [...countryState.activeOperations].sort(
      (a, b) => a.startedTick - b.startedTick || a.id.localeCompare(b.id),
    );
    for (const operation of sorted) {
      activeEntries.push({ attackerId: countryId, operation });
    }
  }

  for (const { attackerId, operation } of activeEntries) {
    const attackerState = nextCyberState.byCountry[attackerId];
    const targetState = nextCyberState.byCountry[operation.targetCountryId];
    const attackerCountry = world.countries[attackerId];
    const targetCountry = world.countries[operation.targetCountryId];
    if (
      attackerState === undefined ||
      targetState === undefined ||
      attackerCountry === undefined ||
      targetCountry === undefined
    ) {
      continue;
    }
    const entryIndex = attackerState.activeOperations.findIndex(
      (candidate) => candidate.id === operation.id,
    );
    if (entryIndex < 0) continue;

    const attackerCapacity = capabilitiesByCountry[attackerId]?.cyberCapacity ?? attackerState.cyberCapacity;
    const targetDefense = capabilitiesByCountry[operation.targetCountryId]?.cyberDefense ?? targetState.cyberDefense;
    const advantage = targetDefense - attackerCapacity;

    let blocked = false;
    if (advantage >= cyber.block.advantageThreshold) {
      const blockChance = clamp(
        cyber.block.baseChance + advantage * cyber.block.perAdvantagePoint,
        0,
        cyber.block.maxChance,
      );
      blocked = rng.next() < blockChance;
    }

    let updated: CyberOperation = { ...operation };
    const assessment = assessCyberAttributionRisk(
      attackerCapacity,
      targetDefense,
      operation.opType,
      config,
    );
    updated.riskLabel = assessment.riskLabel;
    const progressDelta = clamp(
      cyber.progress.basePerWeek +
        attackerCapacity * cyber.progress.attackerCapacityWeight -
        targetDefense * cyber.progress.defenderDefenseWeight,
      cyber.progress.minPerWeek,
      cyber.progress.maxPerWeek,
    );
    updated.progressPct = clamp(operation.progressPct + progressDelta, 0, 100);

    if (blocked) {
      updated.status = "blocked";
      updated.attributed = false;
      updated.progressPct = operation.progressPct;
      attackerState.activeOperations.splice(entryIndex, 1);
      pushRecentOperation(attackerState, updated, config);
      blockedOperationIds.push(updated.id);
      continue;
    }

    const attributionRoll = rng.next();
    const attributedThisWeek = attributionRoll < assessment.probability;
    const completesThisWeek = updated.progressPct >= 100;

    const applyCompletionEffect = (): void => {
      if (updated.opType === "tech_espionage") {
        const techId = chooseEspionageTech(
          attackerCountry,
          targetCountry,
          updated.targetTechId,
          catalog,
        );
        if (techId !== undefined) {
          const bonuses = espionageBonusesByCountry[attackerId] ?? {};
          const current = bonuses[techId] ?? 0;
          bonuses[techId] = clamp(
            current + cyber.effects.techEspionageResearchCostFraction,
            0,
            cyber.effects.espionageBonusMaxFraction,
          );
          espionageBonusesByCountry[attackerId] = bonuses;
        }
      } else if (updated.opType === "infra_sabotage") {
        const targetRegions = resolvedRegions(targetCountry, {
          ...sharedContext,
          catalog,
        });
        const requestedRegionId = updated.targetRegionId;
        const sabotage = findSabotageTarget(targetRegions, requestedRegionId);
        if (sabotage.megaprojectInstanceId !== undefined) {
          megaprojectDelayByCountry[updated.targetCountryId] =
            (megaprojectDelayByCountry[updated.targetCountryId] ?? 0) +
            cyber.effects.sabotageMegaprojectDelayWeeks;
          megaprojectProgressPenaltyByInstance[sabotage.megaprojectInstanceId] = clamp(
            (megaprojectProgressPenaltyByInstance[sabotage.megaprojectInstanceId] ?? 0) +
              cyber.effects.sabotageMegaprojectProgressPenaltyPct,
            0,
            100,
          );
        }
        const regionKey = sabotage.region?.id ?? requestedRegionId;
        if (regionKey !== undefined) {
          regionOrderDeltaByRegion[regionKey] = assertFinite(
            (regionOrderDeltaByRegion[regionKey] ?? 0) +
              cyber.effects.sabotageRegionOrderDelta,
            "cyber.regionOrderDelta",
          );
        }
      } else {
        const current = politicalEffectsByCountry[updated.targetCountryId] ?? {
          socialStabilityDelta: 0,
          governmentApprovalDelta: 0,
          protestRiskDelta: 0,
        };
        politicalEffectsByCountry[updated.targetCountryId] = {
          socialStabilityDelta: assertFinite(
            current.socialStabilityDelta + cyber.effects.politicalStabilityDelta,
            "cyber.politicalStabilityDelta",
          ),
          governmentApprovalDelta: assertFinite(
            current.governmentApprovalDelta + cyber.effects.politicalApprovalDelta,
            "cyber.politicalApprovalDelta",
          ),
          protestRiskDelta: assertFinite(
            current.protestRiskDelta + cyber.effects.politicalProtestRiskDelta,
            "cyber.protestRiskDelta",
          ),
        };
      }
    };

    const triggerAttribution = (): void => {
      updated.attributed = true;
      updated.status = "attributed";
      nextDiplomacyState = applyCyberAttributionPenalty(
        nextDiplomacyState,
        attackerId,
        updated.targetCountryId,
        tick,
        config,
      );
      const incidentId = `cyber_attribution_${attackerId}_${updated.targetCountryId}_${updated.id}_${tick}`;
      const attackerName = countryDisplayName(world, attackerId);
      const targetName = countryDisplayName(world, updated.targetCountryId);
      const incident: CyberDiplomaticIncidentEvent = {
        id: incidentId,
        tick,
        attackerId,
        targetCountryId: updated.targetCountryId,
        operationId: updated.id,
        opType: updated.opType,
        riskLabel: updated.riskLabel,
        severity: "critical",
        title: `Incidente diplomático: ciberataque atribuido a ${attackerName}`,
        body: `${targetName} atribuyó la operación "${updated.opType}" a ${attackerName}. La relación bilateral y la confianza sufren un deterioro inmediato.`,
      };
      diplomaticIncidentEvents.push(incident);
      inboxNotifications.push(
        InboxMessageSchema.parse({
          id: `${incidentId}_attacker_${attackerId}`,
          tick,
          date,
          category: "news",
          sender: "cancilleria",
          title: `Operación cibernética atribuida a ${attackerName}`,
          body: `${targetName} atribuyó oficialmente el incidente cibernético "${updated.opType}" a tu país. La relación bilateral cae y existe riesgo de embargo de represalia.`,
          severity: "warning",
          read: false,
          linkedEventId: incidentId,
        }),
      );
      inboxNotifications.push(
        InboxMessageSchema.parse({
          id: `${incidentId}_target_${updated.targetCountryId}`,
          tick,
          date,
          category: "news",
          sender: "cancilleria",
          title: `Ciberataque atribuido a ${attackerName}`,
          body: `${targetName} sufrió una operación cibernética del tipo "${updated.opType}" que fue atribuida a ${attackerName}. Se aplica una penalización diplomática y se evalúa un embargo de represalia.`,
          severity: "critical",
          read: false,
          linkedEventId: incidentId,
        }),
      );
      attributedOperationIds.push(updated.id);
    };

    if (completesThisWeek) {
      applyCompletionEffect();
      completedOperationIds.push(updated.id);
      attackerState.activeOperations.splice(entryIndex, 1);
      if (attributedThisWeek) {
        triggerAttribution();
      } else {
        updated.status = "completed";
        updated.attributed = false;
      }
      pushRecentOperation(attackerState, updated, config);
      continue;
    }

    if (attributedThisWeek) {
      triggerAttribution();
      attackerState.activeOperations.splice(entryIndex, 1);
      pushRecentOperation(attackerState, updated, config);
      continue;
    }

    updated.status = "active";
    attackerState.activeOperations[entryIndex] = updated;
  }

  return {
    cyberState: WorldCyberStateSchema.parse(nextCyberState),
    diplomacyState: nextDiplomacyState,
    capabilitiesByCountry,
    espionageBonusesByCountry,
    megaprojectDelayByCountry,
    megaprojectProgressPenaltyByInstance,
    regionOrderDeltaByRegion,
    politicalEffectsByCountry,
    inboxNotifications,
    diplomaticIncidentEvents,
    completedOperationIds,
    blockedOperationIds,
    attributedOperationIds,
  };
}
