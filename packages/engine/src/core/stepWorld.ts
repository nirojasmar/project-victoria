import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { getDifficultyPreset } from "../config/difficulty";
import { CRISIS_LABELS, type CrisisId } from "../schema/crises";
import type {
  CountryRuntimeState,
  MonthlyReport,
  PolicyDecisions,
  SectorId,
  WeekOfMonth,
} from "../schema/simulationState";
import type {
  ActiveTemporaryModifier,
  DynamicEventCatalog,
  NewsTemplateCatalog,
  PendingInteractiveEvent,
  ResolvedInteractiveEvent,
} from "../schema/interactiveEvents";
import type { InboxMessage } from "../schema/inbox";
import type { ActiveBill, ParliamentState } from "../schema/politicsLaws";
import type { CabinetState, Minister } from "../schema/cabinet";
import type { WorldEventCatalog } from "../schema/worldEvents";
import {
  RESOURCE_IDS,
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createDefaultResourceStateMap,
  type CountryResourcesState,
  type ResourceId,
  type ResourcePolicy,
  type ResourcePolicyMap,
} from "../schema/resources";
import {
  assertCountryId,
  type CountryId,
  type GameOverState,
  type WorldDecisions,
  type WorldMonthlyReport,
  type WorldState,
} from "../schema/worldState";
import { decideAiPolicies } from "../systems/ai";
import {
  applyCabinetAction,
  createDefaultMinistersPool,
  isCabinetAction,
  stepCabinet,
} from "../systems/cabinet";
import { getCrisisDefeatWindow, stepCrises } from "../systems/crises";
import { stepDemographics } from "../systems/demographics";
import { stepElections } from "../systems/elections";
import { stepEconomy, type EconomyStepResult } from "../systems/economy";
import { stepEvents, type SectorGrowthShocks } from "../systems/events";
import { stepFiscal } from "../systems/fiscal";
import { stepGlobalMarkets, computeGlobalRiskFreeRateMetric } from "../systems/globalMarkets";
import { stepInflation } from "../systems/inflation";
import { stepInfrastructure, type InfrastructureStepResult } from "../systems/infrastructure";
import {
  mergeActiveTemporaryModifiers,
  stepInteractiveEvents,
  type InteractiveMetricEffect,
} from "../systems/interactiveEvents";
import { stepInbox, trimInboxPreservingPending } from "../systems/inbox";
import { stepInvestmentClimate } from "../systems/investment";
import { stepJournal } from "../systems/journal";
import { stepLabor, type LaborStepResult } from "../systems/labor";
import {
  applyLegislativeAction,
  createDefaultReformCatalog,
  isLegislativeAction,
  LEGISLATIVE_CORRUPTION_ELECTION_FLAG,
  stepLegislation,
  type ReformCatalog,
} from "../systems/legislation";
import { applyPolicies } from "../systems/policies";
import { stepPolitics } from "../systems/politics";
import {
  createDefaultResourceCatalogMap,
  mergeResourcePolicyPatch,
  stepResources,
  type ResourceCatalogMap,
  type ResourcesStepResult,
} from "../systems/resources";
import { stepSecurity } from "../systems/security";
import { sampleGlobalStochastics } from "../systems/stochastic";
import { stepWorldResourceTrade } from "../systems/worldResourceTrade";
import { stepWorldTrade } from "../systems/worldTrade";
import { historyDate } from "./history";
import { annualToWeeklyRate, assertFinite } from "./math";
import type { Rng } from "./rng";
import { averageInfrastructureMetric } from "./step";
import { createTrackedMetric, type Driver, type TrackedMetric } from "./tracked";

/** Opciones de `stepWorld`: catálogo de eventos y configuración del motor. */
export interface WorldStepOptions {
  config?: EngineConfig;
  /** Catálogo de eventos; sólo se aplica en modo `historical_2022`. */
  eventCatalog?: WorldEventCatalog;
  /** País jugador; si se omite se usa el guardado en `world.playerCountryId`. */
  playerCountryId?: CountryId;
  /** Catálogo de eventos interactivos; sin él no se disparan eventos nuevos. */
  dynamicEventCatalog?: DynamicEventCatalog;
  /** Elecciones del jugador para eventos pendientes: `instanceId -> optionId`. */
  eventChoices?: Record<string, string>;
  /** Catálogo de plantillas del Buzón; sin él se usan textos fallback. */
  newsTemplates?: NewsTemplateCatalog;
  /** Catálogo de recursos; sin él se usa el catálogo por defecto. */
  resourceCatalog?: ResourceCatalogMap;
  /** Catálogo de reformas; sin él se usa el catálogo por defecto. */
  reformCatalog?: ReformCatalog;
  /** Pool de ministros para acciones de gabinete; sin él se usa el pool por defecto. */
  ministersPool?: readonly Minister[];
}

/** Resultado de un tick mundial. */
export interface WorldStepResult {
  /** Estado del mundo al cierre del tick (nuevo objeto, la entrada no se muta). */
  world: WorldState;
  /** Informe del mes recién simulado. */
  report: WorldMonthlyReport;
}

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

/** Suma los shocks estocásticos y de eventos por sector, descartando los nulos. */
function combineSectorShocks(
  stochastic: Record<SectorId, number>,
  eventShocks: Partial<Record<SectorId, number>> | undefined,
): Partial<Record<SectorId, number>> {
  const combined: Partial<Record<SectorId, number>> = {};
  for (const id of SECTOR_IDS) {
    const total = assertFinite(
      stochastic[id] + (eventShocks?.[id] ?? 0),
      `stepWorld.sectorShock.${id}`,
    );
    if (total !== 0) {
      combined[id] = total;
    }
  }
  return combined;
}

interface PreTradeStage {
  infrastructure: InfrastructureStepResult;
  investmentClimate: TrackedMetric;
  economy: EconomyStepResult;
  labor: LaborStepResult;
  resources: ResourcesStepResult;
  taxChangeDelta: number;
}

interface PreTradeBase {
  country: CountryRuntimeState;
  infrastructure: InfrastructureStepResult;
  investmentClimate: TrackedMetric;
  resources: ResourcesStepResult;
  taxChangeDelta: number;
}

/** Crisis cuya actividad sostenida termina la partida del jugador. */
const DEFEAT_CRISES: readonly CrisisId[] = ["debt", "social"];

const DEFAULT_RESOURCE_CATALOG = createDefaultResourceCatalogMap();
const DEFAULT_REFORM_CATALOG = createDefaultReformCatalog();
const DEFAULT_MINISTERS_POOL = createDefaultMinistersPool();

/** Fusiona decisiones base y override; el override gana por palanca y sub-clave. */
function mergePolicyDecisions(
  base: PolicyDecisions,
  override: PolicyDecisions,
): PolicyDecisions {
  const merged: PolicyDecisions = {};
  if (base.taxRates !== undefined || override.taxRates !== undefined) {
    merged.taxRates = { ...(base.taxRates ?? {}), ...(override.taxRates ?? {}) };
  }
  if (base.centralBankRate !== undefined || override.centralBankRate !== undefined) {
    merged.centralBankRate = override.centralBankRate ?? base.centralBankRate;
  }
  if (base.budgetPctGdp !== undefined || override.budgetPctGdp !== undefined) {
    merged.budgetPctGdp = { ...(base.budgetPctGdp ?? {}), ...(override.budgetPctGdp ?? {}) };
  }
  if (base.avgTariffRate !== undefined || override.avgTariffRate !== undefined) {
    merged.avgTariffRate = override.avgTariffRate ?? base.avgTariffRate;
  }
  if (base.resourcePolicies !== undefined || override.resourcePolicies !== undefined) {
    const combined: Partial<Record<ResourceId, Partial<ResourcePolicy>>> = {};
    for (const id of RESOURCE_IDS) {
      const basePolicy = base.resourcePolicies?.[id];
      const overridePolicy = override.resourcePolicies?.[id];
      if (basePolicy !== undefined || overridePolicy !== undefined) {
        combined[id] = { ...(basePolicy ?? {}), ...(overridePolicy ?? {}) };
      }
    }
    merged.resourcePolicies = combined;
  }
  const legislativeActions = override.legislativeActions ?? base.legislativeActions;
  if (legislativeActions !== undefined) merged.legislativeActions = legislativeActions;
  const cabinetActions = override.cabinetActions ?? base.cabinetActions;
  if (cabinetActions !== undefined) merged.cabinetActions = cabinetActions;
  return merged;
}

function emptyCountryResources(): CountryResourcesState {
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

/**
 * Extiende una métrica del informe con los efectos de crisis del mismo tick.
 * `extra.previous` es el valor ya calculado por `base`, así que la suma de
 * drivers sigue explicando el valor final sin duplicar deltas.
 */
function mergeCrisisMetric(
  base: TrackedMetric,
  extra: TrackedMetric,
  clampRange?: readonly [number, number],
): TrackedMetric {
  const merged = new Map<string, Driver>();
  let nonCapSum = 0;
  for (const driver of [...base.drivers, ...extra.drivers]) {
    if (driver.id === "range_cap") {
      continue;
    }
    nonCapSum += driver.delta;
    const existing = merged.get(driver.id);
    merged.set(
      driver.id,
      existing ? { ...existing, delta: existing.delta + driver.delta } : driver,
    );
  }
  // Conserva cualquier recorte previo en `base` o posterior en `extra` en un único `range_cap`
  // para que el valor del informe siempre coincida exactamente con el estado final `extra.value`.
  const capDelta = extra.value - (base.previous + nonCapSum);
  if (capDelta !== 0) {
    merged.set("range_cap", {
      id: "range_cap",
      label: "Límite de rango",
      delta: capDelta,
    });
  }
  const mergedMetric = createTrackedMetric(base.previous, [...merged.values()], clampRange);
  // El recorte puede quedar por debajo de `DRIVER_EPSILON` y desaparecer del
  // informe: conserva el valor exacto que ya aplicó `extra`.
  return mergedMetric.value === extra.value ? mergedMetric : { ...mergedMetric, value: extra.value };
}

/** Añade el delta de un evento interactivo como driver de la métrica del informe. */
function addInteractiveDriver(
  metric: TrackedMetric,
  effect: InteractiveMetricEffect,
  clampRange?: readonly [number, number],
): TrackedMetric {
  const extra = createTrackedMetric(
    metric.value,
    [{ id: effect.driverId, label: effect.label, delta: effect.delta }],
    clampRange === undefined ? undefined : [clampRange[0], clampRange[1]],
  );
  return mergeCrisisMetric(metric, extra, clampRange);
}

/** Refleja en los informes por país los efectos ya aplicados por `stepInteractiveEvents`. */
function mergeInteractiveEffects(
  reports: Record<CountryId, MonthlyReport>,
  effects: readonly InteractiveMetricEffect[],
  config: EngineConfig,
): void {
  const infrastructureTouched = new Set<CountryId>();

  for (const effect of effects) {
    const report = reports[effect.countryId];
    if (report === undefined) {
      continue;
    }

    switch (effect.metric) {
      case "gdp":
        report.gdp = addInteractiveDriver(report.gdp, effect);
        break;
      case "inflationRate":
        report.inflationRate = addInteractiveDriver(report.inflationRate, effect, [
          config.inflation.minRate,
          config.inflation.maxRate,
        ]);
        break;
      case "unemploymentRate":
        report.unemploymentRate = addInteractiveDriver(report.unemploymentRate, effect, [
          config.labor.unemploymentMin,
          config.labor.unemploymentMax,
        ]);
        break;
      case "debtToGdpRatio":
        report.debtToGdpRatio = addInteractiveDriver(report.debtToGdpRatio, effect);
        break;
      case "investmentClimate":
        report.investmentClimate = addInteractiveDriver(report.investmentClimate, effect, [
          config.investmentClimate.minIndex,
          config.investmentClimate.maxIndex,
        ]);
        break;
      case "governmentApproval":
        report.governmentApproval = addInteractiveDriver(report.governmentApproval, effect, [
          config.politics.minIndex,
          config.politics.maxIndex,
        ]);
        break;
      case "socialStability":
        report.socialStability = addInteractiveDriver(report.socialStability, effect, [
          config.politics.minIndex,
          config.politics.maxIndex,
        ]);
        break;
      case "fiscalBalance":
        report.fiscalBalance = addInteractiveDriver(report.fiscalBalance, effect);
        break;
      case "exchangeRateIndex":
        report.exchangeRateIndex = addInteractiveDriver(report.exchangeRateIndex, effect, [
          config.crises.minExchangeRateIndex,
          config.crises.maxExchangeRateIndex,
        ]);
        break;
      case "bondYield10y":
        report.bondYield10y = addInteractiveDriver(report.bondYield10y, effect, [
          config.events.minBondYield,
          config.crises.maxBondYield,
        ]);
        break;
      case "securityIndex":
        if (report.securityIndex !== undefined) {
          report.securityIndex = addInteractiveDriver(report.securityIndex, effect, [
            config.security.minIndex,
            config.security.maxIndex,
          ]);
        }
        break;
      case "infrastructureEnergy":
        report.infrastructureBreakdown.energy = addInteractiveDriver(
          report.infrastructureBreakdown.energy,
          effect,
          [config.infrastructure.minIndex, config.infrastructure.maxIndex],
        );
        infrastructureTouched.add(effect.countryId);
        break;
      case "infrastructureTransport":
        report.infrastructureBreakdown.transport = addInteractiveDriver(
          report.infrastructureBreakdown.transport,
          effect,
          [config.infrastructure.minIndex, config.infrastructure.maxIndex],
        );
        infrastructureTouched.add(effect.countryId);
        break;
      case "infrastructureTelecom":
        report.infrastructureBreakdown.telecom = addInteractiveDriver(
          report.infrastructureBreakdown.telecom,
          effect,
          [config.infrastructure.minIndex, config.infrastructure.maxIndex],
        );
        infrastructureTouched.add(effect.countryId);
        break;
      default: {
        const exhaustive: never = effect.metric;
        throw new Error(`Métrica interactiva no contemplada: ${String(exhaustive)}`);
      }
    }
  }

  for (const countryId of infrastructureTouched) {
    const report = reports[countryId];
    if (report !== undefined) {
      report.infrastructure = averageInfrastructureMetric(report.infrastructureBreakdown, config);
    }
  }
}

/** Derrota si una crisis letal sigue activa; hito de 10 años si no la hay. */
function resolveGameStatus(
  previous: GameOverState,
  playerCountry: CountryRuntimeState | undefined,
  activationThresholdWeeks: number,
  defeatThresholdWeeks: number,
  milestoneTicks: number,
  nextTick: number,
): GameOverState {
  if (previous.status === "defeat") {
    return previous;
  }
  if (playerCountry !== undefined) {
    for (const crisisType of DEFEAT_CRISES) {
      const crisis = playerCountry.crises[crisisType];
      // `severityWeeks` cuenta ticks consecutivos en condición de crisis desde el primer aviso;
      // la crisis pasa a `active` al alcanzar `activationThresholdWeeks`, así que sumamos 1 para contar la semana de activación.
      const weeksSinceActivation = crisis.severityWeeks - activationThresholdWeeks + 1;
      if (crisis.status === "active" && weeksSinceActivation >= defeatThresholdWeeks) {
        return {
          status: "defeat",
          reason: `${CRISIS_LABELS[crisisType]} se mantuvo activa durante ${weeksSinceActivation} semanas consecutivas.`,
          crisisType,
          tick: nextTick,
        };
      }
    }
  }
  if (nextTick === milestoneTicks && previous.status === "playing") {
    return {
      status: "milestone_reached",
      reason: `Se alcanzaron 10 años de simulación (tick ${nextTick}). El mundo puede continuar en modo sandbox.`,
      tick: nextTick,
    };
  }
  return previous;
}

/** Quita del país y de sus temporizadores los modificadores ya vencidos al iniciar el tick. */
function expireTemporaryModifiers(world: WorldState): WorldState {
  const expired = world.activeTemporaryModifiers.filter(
    (modifier) => modifier.expiresTick <= world.tick,
  );
  if (expired.length === 0) {
    return world;
  }
  const expiredByCountry = new Map<CountryId, Set<string>>();
  for (const active of expired) {
    const ids = expiredByCountry.get(active.countryId) ?? new Set<string>();
    ids.add(active.modifier.id);
    expiredByCountry.set(active.countryId, ids);
  }
  const countries: Record<CountryId, CountryRuntimeState> = { ...world.countries };
  for (const [countryId, modifierIds] of expiredByCountry) {
    const country = countries[countryId];
    if (country === undefined) continue;
    countries[countryId] = {
      ...country,
      structuralModifiers: country.structuralModifiers.filter(
        (modifier) => !modifierIds.has(modifier.id),
      ),
    };
  }
  return {
    ...world,
    countries,
    activeTemporaryModifiers: world.activeTemporaryModifiers.filter(
      (modifier) => modifier.expiresTick > world.tick,
    ),
  };
}

/** Valida decisiones discretas antes de consumir el RNG del tick. */
function assertValidDecisions(decisions: WorldDecisions): void {
  if (typeof decisions !== "object" || decisions === null || Array.isArray(decisions)) {
    throw new RangeError("stepWorld: las decisiones deben ser un objeto");
  }
  const checkActions = (
    value: unknown,
    label: string,
    isValid: (candidate: unknown) => boolean,
  ): void => {
    if (value === undefined) return;
    if (!Array.isArray(value)) {
      throw new RangeError(`${label} debe ser un arreglo`);
    }
    value.forEach((action, index) => {
      if (!isValid(action)) {
        throw new RangeError(`${label}[${index}] no es una acción válida`);
      }
    });
  };
  for (const [id, decision] of Object.entries(decisions)) {
    if (decision === undefined) continue;
    if (typeof decision !== "object" || decision === null || Array.isArray(decision)) {
      throw new RangeError(`stepWorld.decisions(${id}) debe ser un objeto`);
    }
    const { cabinetActions, legislativeActions } = decision as unknown as Record<string, unknown>;
    checkActions(cabinetActions, `stepWorld.decisions(${id}).cabinetActions`, isCabinetAction);
    checkActions(
      legislativeActions,
      `stepWorld.decisions(${id}).legislativeActions`,
      isLegislativeAction,
    );
  }
}

/**
 * Avanza el mundo un tick semanal completo con el orden estricto del plan de Fase 2:
 * eventos y estocasticidad, decisiones, bloques internos por país, mercados
 * globales y comercio, bloques posteriores y cierre de tick.
 *
 * Semántica de dificultad (`world.difficulty`): los modificadores del preset
 * (`shockSeverityMultiplier`, `riskPremiumDelta`, `approvalDecayMultiplier`,
 * `approvalRecoveryMultiplier`) se aplican solo al país del jugador. El resto
 * de países conserva el preset `"standard"`, de modo que elegir dificultad
 * cambia la ventaja relativa del jugador sin alterar el mundo de forma global.
 * Sin jugador definido, todos los países usan `"standard"`.
 */
export function stepWorld(
  inputWorld: WorldState,
  playerDecisions: WorldDecisions = {},
  rng: Rng,
  options: WorldStepOptions = {},
): WorldStepResult {
  const world = expireTemporaryModifiers(inputWorld);
  const config = options.config ?? ENGINE_CONFIG;
  const resourceCatalog = options.resourceCatalog ?? DEFAULT_RESOURCE_CATALOG;
  const reformCatalog = options.reformCatalog ?? DEFAULT_REFORM_CATALOG;
  const ministersPool = options.ministersPool ?? DEFAULT_MINISTERS_POOL;
  assertFinite(world.tick, "stepWorld.tick");
  assertFinite(world.year, "stepWorld.year");
  assertFinite(world.month, "stepWorld.month");
  assertFinite(world.week, "stepWorld.week");
  if (
    !Number.isInteger(world.week) ||
    world.week < 1 ||
    world.week > config.time.weeksPerMonth
  ) {
    throw new RangeError(
      `stepWorld.week debe ser un entero en [1, ${config.time.weeksPerMonth}], recibido: ${world.week}`,
    );
  }
  const difficultyPreset = getDifficultyPreset(world.difficulty);
  const previousGameStatus: GameOverState = world.gameStatus ?? { status: "playing" };
  const playerCountryId = options.playerCountryId ?? world.playerCountryId;
  if (playerCountryId !== undefined) {
    assertCountryId(playerCountryId, "stepWorld.playerCountryId");
    if (!Object.hasOwn(world.countries, playerCountryId)) {
      throw new RangeError(`stepWorld: país del jugador desconocido "${playerCountryId}"`);
    }
  }

  assertValidDecisions(playerDecisions);

  // 1. Eventos históricos y estocasticidad global.
  const events = options.eventCatalog
    ? stepEvents(world, options.eventCatalog, config, playerCountryId)
    : {
        world,
        triggered: [] as WorldMonthlyReport["eventsTriggered"],
        oilPriceShockMultiplier: 1,
        sectorGrowthShocks: {} as SectorGrowthShocks,
      };
  const stochastic = sampleGlobalStochastics(rng, config, 1);

  // 2. Decisiones: acciones de gabinete, ministros IA delegados y decisiones
  // del jugador/IA nacional, con prioridad del jugador palanca por palanca.
  const decisions: Record<CountryId, PolicyDecisions> = {};
  const aiActions: WorldMonthlyReport["aiActions"] = {};
  const aiMemory = { ...world.aiMemory };
  const resolvedResourcePolicies: Record<CountryId, ResourcePolicyMap> = {};
  const cabinetAfterStep: Record<CountryId, CabinetState> = {};
  const cabinetIntegrityByCountry: Record<CountryId, number> = {};
  const cabinetMemos: InboxMessage[] = [];

  for (const id of events.world.countryOrder) {
    const playerDecision = playerDecisions[id];
    const currentCabinet = events.world.cabinet?.[id] ?? {};
    let cabinetAfterActions: CabinetState = currentCabinet;
    for (const action of playerDecision?.cabinetActions ?? []) {
      const result = applyCabinetAction(cabinetAfterActions, action, { pool: ministersPool });
      if (result.applied) cabinetAfterActions = result.cabinet;
    }
    const hasCabinet =
      cabinetAfterActions.finance !== undefined ||
      cabinetAfterActions.central_bank !== undefined ||
      cabinetAfterActions.industry_trade !== undefined ||
      cabinetAfterActions.infra_social !== undefined ||
      cabinetAfterActions.security_defense !== undefined;
    let cabinetAfterStepState: CabinetState = cabinetAfterActions;
    let cabinetDecisions: PolicyDecisions = {};
    let cabinetResourcePolicies: ResourcePolicyMap | undefined;
    let cabinetIntegrity: number = config.cabinet.passives.neutralIntegrity;
    if (hasCabinet) {
      const cabinetWorld: WorldState = {
        ...events.world,
        cabinet: { ...events.world.cabinet, [id]: cabinetAfterActions },
      };
      const cabinetResult = stepCabinet(cabinetWorld, id, config, playerDecision);
      cabinetAfterStepState = cabinetResult.cabinet;
      cabinetDecisions = cabinetResult.decisions;
      cabinetResourcePolicies = cabinetResult.resourcePolicies;
      cabinetIntegrity = cabinetResult.cabinetPassives.averageIntegrity.value;
      if (id === playerCountryId) cabinetMemos.push(...cabinetResult.messages);
    }
    cabinetAfterStep[id] = cabinetAfterStepState;
    cabinetIntegrityByCountry[id] = cabinetIntegrity;

    const basePolicies =
      events.world.resources?.[id]?.policies ?? createDefaultResourcePolicyMap();
    let policies = basePolicies;
    if (cabinetResourcePolicies !== undefined) {
      policies = mergeResourcePolicyPatch(policies, cabinetResourcePolicies);
    }
    if (playerDecision?.resourcePolicies !== undefined) {
      policies = mergeResourcePolicyPatch(policies, playerDecision.resourcePolicies);
    }
    resolvedResourcePolicies[id] = policies;

    const cabinetHasDecisions =
      cabinetDecisions.taxRates !== undefined ||
      cabinetDecisions.centralBankRate !== undefined ||
      cabinetDecisions.budgetPctGdp !== undefined ||
      cabinetDecisions.avgTariffRate !== undefined ||
      cabinetDecisions.resourcePolicies !== undefined;
    if (playerDecision !== undefined) {
      const merged = cabinetHasDecisions
        ? mergePolicyDecisions(cabinetDecisions, playerDecision)
        : playerDecision;
      decisions[id] = merged;
      aiActions[id] = {
        applied: false,
        decisions: merged,
        reasons: ["Decisión del jugador"],
      };
      continue;
    }

    const country = events.world.countries[id];
    if (country?.playable) {
      const ai = decideAiPolicies(events.world, id, config);
      const merged = cabinetHasDecisions
        ? mergePolicyDecisions(ai.decisions, cabinetDecisions)
        : ai.decisions;
      decisions[id] = merged;
      aiActions[id] = cabinetHasDecisions ? { ...ai, decisions: merged } : ai;
      if (ai.applied) {
        aiMemory[id] = { lastActionTick: events.world.tick, lastReasons: ai.reasons };
      }
    } else {
      decisions[id] = cabinetDecisions;
      aiActions[id] = { applied: false, decisions: cabinetDecisions, reasons: [] };
    }
  }

  // 3a. Bloque interno por país antes del comercio de recursos: políticas,
  // demografía, infraestructura, inversión y evolución de recursos.
  const preTradeBase: Record<CountryId, PreTradeBase> = {};
  const baseCountries: Record<CountryId, CountryRuntimeState> = {};
  const resourcesBeforeTrade: Record<CountryId, CountryResourcesState> = {};
  const previousResourcePrices =
    events.world.global.resourcePrices ?? createDefaultResourcePriceMap();

  for (const id of events.world.countryOrder) {
    const country = events.world.countries[id];
    if (!country) {
      throw new RangeError(`stepWorld: país desconocido "${id}"`);
    }

    const policy = applyPolicies(country, decisions[id]);
    const demographics = stepDemographics(policy.country);
    const infrastructure = stepInfrastructure(demographics, config);
    const investment = stepInvestmentClimate(infrastructure.country, infrastructure, config);
    const previousResources = events.world.resources?.[id] ?? emptyCountryResources();
    const resolvedPolicies = resolvedResourcePolicies[id] ?? previousResources.policies;
    const resourcesWithPolicies: CountryResourcesState =
      resolvedPolicies === previousResources.policies
        ? previousResources
        : { ...previousResources, policies: resolvedPolicies };
    const resourceStep = stepResources(
      investment.country,
      resourcesWithPolicies,
      previousResourcePrices,
      resourceCatalog,
      config,
    );

    baseCountries[id] = investment.country;
    resourcesBeforeTrade[id] = resourceStep.resources;
    preTradeBase[id] = {
      country: investment.country,
      infrastructure,
      investmentClimate: investment.metric,
      resources: resourceStep,
      taxChangeDelta: policy.taxChangeDelta,
    };
  }

  // 3b. Comercio bilateral de recursos y precios globales, antes del PIB para
  // que los costos de insumos y la demanda exportadora afecten al mismo tick.
  const resourceTradeInputWorld: WorldState = {
    ...events.world,
    countries: baseCountries,
    resources: resourcesBeforeTrade,
    global: { ...events.world.global, resourcePrices: previousResourcePrices },
  };
  const resourceTrade = stepWorldResourceTrade(
    resourceTradeInputWorld,
    resourceCatalog,
    config,
  );

  // 3c. PIB sectorial y trabajo con el canal de recursos y comercio ya acoplado.
  const staged: Record<CountryId, CountryRuntimeState> = {};
  const preTrade: Record<CountryId, PreTradeStage> = {};

  for (const id of events.world.countryOrder) {
    const base = preTradeBase[id];
    if (!base) {
      throw new RangeError(`stepWorld: faltan resultados base para "${id}"`);
    }
    const tradeMetrics = resourceTrade.metrics[id];
    const economy = stepEconomy(
      base.country,
      events.world.global,
      base.infrastructure,
      base.investmentClimate,
      config,
      combineSectorShocks(stochastic.sectorGrowthDeltas, events.sectorGrowthShocks[id]),
      {
        sectorProductivityMultipliers: base.resources.sectorProductivityMultipliers,
        importedInputCostIndex: tradeMetrics?.importedInputCostIndex,
        importDependencyRatio: tradeMetrics?.importDependencyRatio,
        importContraction: tradeMetrics?.importContraction,
        exportBarrier: tradeMetrics?.exportBarrier,
        sectorExportExposure: tradeMetrics?.sectorExportExposure,
      },
    );
    const labor = stepLabor(economy.country, economy.monthlyGdpGrowth, config);

    staged[id] = labor.country;
    preTrade[id] = {
      infrastructure: base.infrastructure,
      investmentClimate: base.investmentClimate,
      economy,
      labor,
      resources: base.resources,
      taxChangeDelta: base.taxChangeDelta,
    };
  }

  // 4. Mercados globales y comercio bilateral.
  const preTradeWorld: WorldState = {
    ...events.world,
    countries: staged,
    resources: resourceTrade.resources,
    global: { ...events.world.global, resourcePrices: resourceTrade.resourcePrices },
    aiMemory,
  };
  const markets = stepGlobalMarkets(
    preTradeWorld,
    {
      oilPriceShockMultiplier: events.oilPriceShockMultiplier,
      stochasticOilDelta: stochastic.oilPriceDelta,
      stochasticDemandDelta: stochastic.globalDemandGrowthDelta,
    },
    config,
  );
  const tradedWorld: WorldState = { ...preTradeWorld, global: markets.global };
  const trade = stepWorldTrade(tradedWorld, config);
  const postTradeWorld: WorldState = {
    ...tradedWorld,
    countries: trade.countries,
    bilateralTrade: trade.bilateralTrade,
  };

  // 5. Bloque posterior al comercio y armado de informes por país.
  const finalCountries: Record<CountryId, CountryRuntimeState> = {};
  const finalParliaments: Record<CountryId, ParliamentState> = {};
  const finalActiveBills: Partial<Record<CountryId, ActiveBill>> = {};
  const finalEventFlags: Record<CountryId, readonly string[]> = {};
  const extraInboxMessages: InboxMessage[] = [];
  const newTemporaryModifiers: ActiveTemporaryModifier[] = [];
  const countryReports: Record<CountryId, MonthlyReport> = {};
  const tickDate = historyDate(world.year, world.month, world.week);

  for (const id of events.world.countryOrder) {
    const country = trade.countries[id];
    const detail = trade.details[id];
    const stage = preTrade[id];
    if (!country || !detail || !stage) {
      throw new RangeError(`stepWorld: faltan resultados para "${id}"`);
    }
    const isPlayer = playerCountryId !== undefined && id === playerCountryId;

    const inflation = stepInflation(
      country,
      {
        monthlyGdpGrowth: stage.economy.monthlyGdpGrowth,
        energyBottleneck: stage.infrastructure.bottlenecks.energy,
        globalOilPriceIndex: markets.global.globalOilPriceIndex,
        exchangeRateDelta: detail.exchangeRateDelta,
      },
      config,
    );

    // 5a-pre. Acciones legislativas y tramitación semanal antes de finanzas y
    // política, para que promulgaciones y concesiones afecten este mismo tick.
    let legislationCountry = inflation.country;
    const baseParliament = events.world.parliament?.[id];
    let parliamentAfterLegislation = baseParliament;
    let activeBill = events.world.activeBill?.[id];
    let bribeCostBillions = 0;
    const existingFlags = events.world.eventFlags[id] ?? [];
    let flags: readonly string[] = existingFlags;
    const legislativeApprovalMetrics: TrackedMetric[] = [];
    const legislativeStabilityMetrics: TrackedMetric[] = [];

    if (baseParliament !== undefined) {
      let workingParliament: ParliamentState = baseParliament;
      for (const action of decisions[id]?.legislativeActions ?? []) {
        const actionResult = applyLegislativeAction(
          legislationCountry,
          workingParliament,
          activeBill,
          action,
          {
            catalog: reformCatalog,
            config,
            cabinetIntegrity: cabinetIntegrityByCountry[id],
          },
        );
        legislationCountry = actionResult.country;
        workingParliament = actionResult.parliament;
        activeBill = actionResult.activeBill;
        if (actionResult.approvalMetric !== undefined) {
          legislativeApprovalMetrics.push(actionResult.approvalMetric);
        }
        if (actionResult.applied && actionResult.bribeCostBillionsUsd !== undefined) {
          bribeCostBillions += actionResult.bribeCostBillionsUsd;
        }
        if (actionResult.applied && actionResult.concession !== undefined) {
          const { concession } = actionResult;
          const modifier = concession.modifier;
          newTemporaryModifiers.push({
            instanceId: `concession:${id}:${world.tick}:${concession.factionId}`,
            countryId: id,
            modifierId: modifier.id,
            expiresTick: world.tick + concession.durationWeeks,
            modifier,
          });
          const withoutModifier =
            legislationCountry.structuralModifiers.filter((entry) => entry.id !== modifier.id);
          legislationCountry = {
            ...legislationCountry,
            structuralModifiers: [...withoutModifier, modifier],
          };
        }
      }

      if (activeBill !== undefined) {
        const legislation = stepLegislation(
          legislationCountry,
          workingParliament,
          activeBill,
          reformCatalog,
          config,
          cabinetAfterStep[id],
          rng,
          { tick: world.tick, date: tickDate },
        );
        legislationCountry = legislation.country;
        workingParliament = legislation.parliament;
        activeBill = legislation.activeBill;
        if (legislation.scandal !== undefined) {
          legislativeApprovalMetrics.push(legislation.scandal.approvalMetric);
          legislativeStabilityMetrics.push(legislation.scandal.stabilityMetric);
          if (isPlayer) extraInboxMessages.push(legislation.scandal.message);
          if (!flags.includes(legislation.scandal.flag)) {
            flags = [...flags, legislation.scandal.flag];
          }
          if (!flags.includes(LEGISLATIVE_CORRUPTION_ELECTION_FLAG)) {
            flags = [...flags, LEGISLATIVE_CORRUPTION_ELECTION_FLAG];
          }
        }
        if (legislation.approvalMetric !== undefined) {
          legislativeApprovalMetrics.push(legislation.approvalMetric);
        }
      }
      parliamentAfterLegislation = workingParliament;
    }

    const fiscal = stepFiscal(
      legislationCountry,
      markets.global,
      {
        tariffRevenueMonthly: detail.tariffRevenueMonthly,
        resourceSubsidiesPctGdp: stage.resources.totalSubsidyPctGdp,
        ...(bribeCostBillions > 0
          ? { legislativeBribeCostBillionsUsd: bribeCostBillions }
          : {}),
      },
      config,
      isPlayer ? { fiscalToleranceBonus: -difficultyPreset.riskPremiumDelta } : {},
    );
    const populationWeeklyGrowth = annualToWeeklyRate(
      fiscal.country.demographics.populationGrowthRate,
    );
    const weeklyGdpPerCapitaGrowth =
      (1 + stage.economy.monthlyGdpGrowth) / Math.max(1 + populationWeeklyGrowth, 1e-9) - 1;
    const politics = stepPolitics(
      fiscal.country,
      {
        taxChangeDelta: stage.taxChangeDelta,
        monthlyGdpPerCapitaGrowth: weeklyGdpPerCapitaGrowth,
        inflationRate: fiscal.country.economy.inflationRate,
        unemploymentRate: fiscal.country.economy.unemploymentRate,
      },
      config,
      isPlayer
        ? {
            approvalDecayMultiplier: difficultyPreset.approvalDecayMultiplier,
            approvalRecoveryMultiplier: difficultyPreset.approvalRecoveryMultiplier,
          }
        : {},
    );

    let countryAfterElections = politics.country;
    if (baseParliament !== undefined && parliamentAfterLegislation !== undefined) {
      const recentScandal = flags.includes(LEGISLATIVE_CORRUPTION_ELECTION_FLAG);
      const elections = stepElections(
        politics.country,
        parliamentAfterLegislation,
        rng,
        config,
        { recentScandal, tick: world.tick, date: tickDate },
      );
      countryAfterElections = elections.country;
      parliamentAfterLegislation = elections.parliament;
      if (elections.held && elections.message !== undefined && isPlayer) {
        extraInboxMessages.push(elections.message);
      }
      if (elections.held) {
        flags = flags.filter((flag) => flag !== LEGISLATIVE_CORRUPTION_ELECTION_FLAG);
      }
      finalParliaments[id] = parliamentAfterLegislation;
      if (activeBill !== undefined) finalActiveBills[id] = activeBill;
    }
    finalEventFlags[id] = flags;

    const security = stepSecurity(countryAfterElections, config);
    const crises = stepCrises(
      security.country,
      config,
      isPlayer ? world.difficulty : "standard",
      { interestServiceBillions: fiscal.interestServiceBillions },
    );
    const journal = stepJournal(crises.country, config);

    finalCountries[id] = journal.country;
    const politicsRange = [config.politics.minIndex, config.politics.maxIndex] as const;
    const approvalAfterPolitics = [
      ...legislativeApprovalMetrics,
      politics.governmentApproval,
    ].reduce((merged, metric) => mergeCrisisMetric(merged, metric, politicsRange));
    const stabilityAfterPolitics = [
      ...legislativeStabilityMetrics,
      politics.socialStability,
    ].reduce((merged, metric) => mergeCrisisMetric(merged, metric, politicsRange));
    countryReports[id] = {
      gdp: mergeCrisisMetric(stage.economy.gdpMetric, crises.metrics.gdp),
      inflationRate: inflation.inflationMetric,
      unemploymentRate: stage.labor.unemploymentMetric,
      informalityRate: stage.labor.informalityMetric,
      debtToGdpRatio: fiscal.debtToGdpRatioMetric,
      investmentClimate: mergeCrisisMetric(
        stage.investmentClimate,
        crises.metrics.investmentClimate,
        [config.investmentClimate.minIndex, config.investmentClimate.maxIndex],
      ),
      governmentApproval: mergeCrisisMetric(
        approvalAfterPolitics,
        crises.metrics.governmentApproval,
        politicsRange,
      ),
      socialStability: mergeCrisisMetric(
        stabilityAfterPolitics,
        crises.metrics.socialStability,
        politicsRange,
      ),
      fiscalBalance: fiscal.fiscalBalanceMetric,
      infrastructure: averageInfrastructureMetric(stage.infrastructure.metrics, config),
      infrastructureBreakdown: {
        energy: stage.infrastructure.metrics.energy,
        transport: stage.infrastructure.metrics.transport,
        telecom: stage.infrastructure.metrics.telecom,
      },
      tradeBalance: detail.tradeBalanceMetric,
      exchangeRateIndex: mergeCrisisMetric(
        detail.exchangeRateMetric,
        crises.metrics.exchangeRateIndex,
        [config.crises.minExchangeRateIndex, config.crises.maxExchangeRateIndex],
      ),
      bondYield10y: mergeCrisisMetric(
        fiscal.bondYield10yMetric,
        crises.metrics.bondYield10y,
        [0, config.crises.maxBondYield],
      ),
      securityIndex: security.securityMetric,
      crisisAlerts: crises.alerts,
      newlyCompletedJournalIds: journal.newlyCompletedEntries.map((entry) => entry.id),
    };
  }

  // 5b. Eventos interactivos: expiración, elecciones del jugador y disparos.
  let interactiveWorld: WorldState = postTradeWorld;
  let interactiveTriggered: readonly PendingInteractiveEvent[] = [];
  let interactiveResolved: readonly ResolvedInteractiveEvent[] = [];

  if (
    options.dynamicEventCatalog !== undefined ||
    options.eventChoices !== undefined ||
    world.activeTemporaryModifiers.length > 0 ||
    world.scheduledChainEvents.length > 0
  ) {
    const interactive = stepInteractiveEvents(
      { ...postTradeWorld, countries: finalCountries },
      {
        ...(options.dynamicEventCatalog !== undefined ? { catalog: options.dynamicEventCatalog } : {}),
        ...(options.eventChoices !== undefined ? { eventChoices: options.eventChoices } : {}),
        ...(playerCountryId !== undefined ? { playerCountryId } : {}),
        config,
      },
      rng,
    );
    interactiveWorld = interactive.world;
    interactiveTriggered = interactive.triggered;
    interactiveResolved = interactive.resolved;
    mergeInteractiveEffects(countryReports, interactive.effects, config);
    for (const id of world.countryOrder) {
      const updated = interactive.world.countries[id];
      if (updated !== undefined) {
        finalCountries[id] = updated;
      }
    }
  }

  // 6. Cierre de tick: agregados del mundo con el estado final del mes.
  let worldGdp = 0;
  let weightedInflation = 0;
  let worldTrade = 0;
  const finalCountryList: CountryRuntimeState[] = [];

  for (const id of world.countryOrder) {
    const country = finalCountries[id];
    if (!country) {
      throw new RangeError(`stepWorld: falta el estado final de "${id}"`);
    }
    const gdp = assertFinite(country.economy.gdpBillionsUsd, `stepWorld(${id}).gdp`);
    const inflation = assertFinite(country.economy.inflationRate, `stepWorld(${id}).inflation`);
    const exports = assertFinite(country.trade.exportsBillionsUsd, `stepWorld(${id}).exports`);
    worldGdp += gdp;
    weightedInflation += gdp * inflation;
    worldTrade += exports;
    finalCountryList.push(country);
  }

  const previousGlobal = world.global;
  const worldInflation = worldGdp > 0 ? weightedInflation / worldGdp : previousGlobal.worldInflationWeighted;
  // Misma función que `stepGlobalMarkets`: drivers por país emisor y cotas.
  const riskFreeMetric = computeGlobalRiskFreeRateMetric(
    finalCountryList,
    previousGlobal.globalRiskFreeRate,
    config,
  );

  const global = {
    ...markets.global,
    worldGdpBillionsUsd: worldGdp,
    worldInflationWeighted: worldInflation,
    worldTradeBillionsUsd: worldTrade,
    globalRiskFreeRate: riskFreeMetric.value,
  };

  const aggregateDriver = (id: string, label: string, delta: number): Driver => ({
    id,
    label,
    delta,
  });
  const worldGdpMetric = createTrackedMetric(previousGlobal.worldGdpBillionsUsd, [
    aggregateDriver(
      "country_gdp_aggregate",
      "Suma del PIB de los países",
      worldGdp - previousGlobal.worldGdpBillionsUsd,
    ),
  ]);

  const report: WorldMonthlyReport = {
    tick: world.tick,
    date: historyDate(world.year, world.month, world.week),
    global: {
      worldGdp: worldGdpMetric,
      globalOilPriceIndex: markets.globalOilPriceIndex,
      globalRiskFreeRate: riskFreeMetric,
      worldTradeVolume: trade.worldTradeVolumeMetric,
    },
    countries: countryReports,
    aiActions,
    eventsTriggered: events.triggered,
    interactiveEvents: {
      triggered: interactiveTriggered,
      resolved: interactiveResolved,
    },
  };

  const weeksPerMonth = config.time.weeksPerMonth;
  const monthsPerYear = config.time.monthsPerYear;
  const isMonthEnd = world.week >= weeksPerMonth;
  const week = (isMonthEnd ? 1 : world.week + 1) as WeekOfMonth;
  const month = isMonthEnd ? (world.month % monthsPerYear) + 1 : world.month;
  const year = isMonthEnd && world.month === monthsPerYear ? world.year + 1 : world.year;

  const nextTick = world.tick + 1;
  const defeatWindow = getCrisisDefeatWindow(
    config,
    playerCountryId === undefined ? "standard" : world.difficulty,
  );
  const gameStatus = resolveGameStatus(
    previousGameStatus,
    playerCountryId === undefined ? undefined : finalCountries[playerCountryId],
    defeatWindow.activationWeeks,
    defeatWindow.defeatWeeks,
    config.gameStatus.milestoneTicks,
    nextTick,
  );

  const mergedEventFlags: Record<CountryId, readonly string[]> = {};
  for (const id of world.countryOrder) {
    const interactiveFlags = interactiveWorld.eventFlags[id] ?? [];
    const previousFlags = events.world.eventFlags[id] ?? [];
    const nextFlags = finalEventFlags[id] ?? interactiveFlags;
    if (nextFlags === previousFlags && interactiveFlags === previousFlags) {
      mergedEventFlags[id] = interactiveFlags;
      continue;
    }
    const removed = previousFlags.filter((flag) => !nextFlags.includes(flag));
    const added = nextFlags.filter((flag) => !previousFlags.includes(flag));
    mergedEventFlags[id] =
      removed.length === 0 && added.length === 0
        ? interactiveFlags
        : [
            ...interactiveFlags.filter((flag) => !removed.includes(flag)),
            ...added.filter((flag) => !interactiveFlags.includes(flag)),
          ];
  }

  const existingActiveModifiers =
    interactiveWorld.activeTemporaryModifiers ?? events.world.activeTemporaryModifiers;

  const finalWorld: WorldState = {
    ...interactiveWorld,
    global,
    countries: finalCountries,
    aiMemory,
    parliament: { ...events.world.parliament, ...finalParliaments },
    activeBill: finalActiveBills,
    cabinet: cabinetAfterStep,
    eventFlags: mergedEventFlags,
    activeTemporaryModifiers: mergeActiveTemporaryModifiers(
      existingActiveModifiers,
      newTemporaryModifiers,
    ),
    tick: nextTick,
    year,
    month,
    week,
    gameStatus,
    ...(playerCountryId !== undefined ? { playerCountryId } : {}),
  };

  if (playerCountryId === undefined) {
    return { world: finalWorld, report };
  }

  const inbox = stepInbox({
    previousWorld: world,
    world: finalWorld,
    report,
    eventsTriggered: events.triggered,
    interactiveTriggered,
    playerCountryId,
    ...(options.newsTemplates !== undefined ? { newsTemplates: options.newsTemplates } : {}),
    config,
  });

  const combinedInbox = [...inbox.inbox, ...cabinetMemos, ...extraInboxMessages];
  const boundedInbox = trimInboxPreservingPending(
    combinedInbox,
    finalWorld.pendingEvents,
    config.inbox.maxMessages,
  );

  return {
    world: {
      ...finalWorld,
      inbox: boundedInbox,
      inboxCooldowns: inbox.inboxCooldowns,
    },
    report,
  };
}
