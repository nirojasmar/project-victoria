import { RAW_MACRO_REFORMS } from "@victoria/data";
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
  ScheduledChainEvent,
} from "../schema/interactiveEvents";
import type { InboxMessage } from "../schema/inbox";
import type { ActiveBill, ParliamentState } from "../schema/politicsLaws";
import type { CabinetPortfolioId, CabinetState, CabinetStateV2, Minister } from "../schema/cabinet";
import type { WorldEventCatalog } from "../schema/worldEvents";
import {
  BudgetBlockIdSchema,
  BudgetLevelSchema,
  DiscretePolicyPatchSchema,
  type DiscretePoliciesState,
} from "../schema/discretePolicies";
import {
  DEFAULT_ENACTED_LAWS,
  type EnactedLaws,
  type PoliticsV2State,
} from "../schema/reforms";
import type { MegaprojectDefinition, MegaprojectId, RegionRuntimeState } from "../schema/regions";
import { CyberActionSchema } from "../schema/cyber";
import { DiplomaticActionSchema } from "../schema/diplomacy";
import { TechBranchSchema } from "../schema/technology";
import type { CountryTechnologyState, TechCatalog } from "../schema/technology";
import type { CountryStrategicResourceImpact } from "../systems/strategicResources";
import type {
  StrategicResourceCatalog,
  WorldStrategicResourcesState,
} from "../schema/strategicResources";
import type { WorldDiplomacyState } from "../schema/diplomacy";
import type { WorldCyberState } from "../schema/cyber";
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
  DEFAULT_END_TICK,
  MAX_TRADE_FRICTION,
  type CountryId,
  type GameOverState,
  type WorldDecisions,
  type WorldMonthlyReport,
  type WorldState,
} from "../schema/worldState";
import { decideAiPolicies, decideDiscreteAiPolicies } from "../systems/ai";
import {
  applyDiscretePolicyPatch,
  createInitialDiscretePolicies,
  resolveEffectivePolicies,
} from "../systems/discretePolicies";
import {
  offerReformConcession,
  bribeForReform,
  startMacroReform,
  stepMacroReform,
  withdrawMacroReform,
  createDefaultMacroReformCatalog,
  type MacroReformCatalog,
} from "../systems/reforms";
import {
  getRegimeModifiers,
  stepRegimeAndCivilWar,
} from "../systems/regimeAndCivilWar";
import { stepPoliticsV2 } from "../systems/politicsV2";
import {
  computeCabinetV2Bonuses,
  stepCabinetV2,
  type CabinetV2Bonuses,
} from "../systems/cabinetV2";
import { aggregateRegionsToCountry, stepRegions } from "../systems/regions";
import {
  cancelMegaproject,
  createDefaultMegaprojectCatalog,
  createDefaultUniqueMegaprojectCatalog,
  startMegaproject,
  startUniqueMegaproject,
  stepMegaprojects,
  type MegaprojectCatalog,
  type UniqueMegaprojectCatalogMap,
} from "../systems/megaprojects";
import {
  applyCabinetAction,
  createDefaultMinistersPool,
  isCabinetAction,
  stepCabinet,
} from "../systems/cabinet";
import {
  crisisDefeatCause,
  evaluateAcuteCrisisDefeat,
  getCrisisDefeatWindow,
  stepCrises,
} from "../systems/crises";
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
import { applyPolicies, POLICY_LIMITS } from "../systems/policies";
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
import {
  aggregateTechPassiveEffects,
  createDefaultTechCatalog,
  createInitialCountryTechnologyState,
  selectTechForBranch,
  stepTechnology,
} from "../systems/technology";
import {
  createDefaultStrategicResourceCatalog,
  createInitialStrategicResourcesState,
  stepStrategicResources,
} from "../systems/strategicResources";
import {
  applyDiplomaticAction,
  computeVassalTribute,
  createInitialDiplomacyState,
  diplomaticPairKey,
  getEmbargoedPairs,
  stepDiplomacy,
} from "../systems/diplomacy";
import {
  applyCyberAction,
  createInitialCyberState,
  stepCyber,
} from "../systems/cyber";
import { historyDate } from "./history";
import { annualToWeeklyRate, assertFinite, clamp, monthlyInertiaToWeekly } from "./math";
import { createRng, type Rng } from "./rng";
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
  /** Catálogo de Reformas Macro; sin él se usa el catálogo por defecto. */
  macroReformCatalog?: MacroReformCatalog;
  /** Catálogo de megaproyectos; sin él se usa el catálogo por defecto. */
  megaprojectCatalog?: Readonly<MegaprojectCatalog>;
  /** Catálogo de Obras Únicas; sin él se usa el catálogo por defecto. */
  uniqueMegaprojectCatalog?: UniqueMegaprojectCatalogMap;
  /** Catálogo tecnológico; sin él se usa el catálogo por defecto. */
  techCatalog?: TechCatalog;
  /** Catálogo de recursos estratégicos; sin él se usa el catálogo por defecto. */
  strategicResourceCatalog?: StrategicResourceCatalog;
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

const AUTOCRATIC_LAW_IDS: ReadonlySet<string> = new Set(
  RAW_MACRO_REFORMS.filter((law) => law.autocraticDriftDelta > 0).map((law) => law.id),
);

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
  if (override.startUniqueMegaproject !== undefined || base.startUniqueMegaproject !== undefined) {
    merged.startUniqueMegaproject =
      override.startUniqueMegaproject ?? base.startUniqueMegaproject;
  }
  const selectTech = override.selectTech ?? base.selectTech;
  if (selectTech !== undefined) merged.selectTech = selectTech;
  const diplomaticActions = override.diplomaticActions ?? base.diplomaticActions;
  if (diplomaticActions !== undefined) merged.diplomaticActions = diplomaticActions;
  const cyberActions = override.cyberActions ?? base.cyberActions;
  if (cyberActions !== undefined) merged.cyberActions = cyberActions;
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

/** Derrota si una crisis letal sigue activa; hito o fin de era si no la hay. */
function resolveGameStatus(
  previous: GameOverState,
  playerCountry: CountryRuntimeState | undefined,
  activationThresholdWeeks: number,
  defeatThresholdWeeks: number,
  milestoneTicks: number,
  endTick: number,
  nextTick: number,
  defeatOutcome: GameOverState | undefined,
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
          cause: crisisDefeatCause(crisisType),
          reason: `${CRISIS_LABELS[crisisType]} se mantuvo activa durante ${weeksSinceActivation} semanas consecutivas.`,
          crisisType,
          tick: nextTick,
        };
      }
    }
  }
  if (defeatOutcome !== undefined) {
    const cause = defeatOutcome.cause ?? "economic_collapse";
    return {
      status: "defeat",
      cause,
      reason:
        defeatOutcome.reason ??
        (cause === "anarchy_civil_war"
          ? "La Guerra Civil alcanzó su cuenta regresiva final."
          : "El colapso económico se mantuvo activo hasta la derrota."),
      ...(defeatOutcome.crisisType !== undefined
        ? { crisisType: defeatOutcome.crisisType }
        : {}),
      tick: nextTick,
    };
  }
  if (nextTick === milestoneTicks && previous.status === "playing") {
    return {
      status: "milestone_reached",
      cause: "milestone_reached",
      reason: `Se alcanzaron 10 años de simulación (tick ${nextTick}). El mundo puede continuar en modo sandbox.`,
      tick: nextTick,
      milestoneTick: milestoneTicks,
      endTick,
    };
  }
  if (nextTick >= endTick) {
    return {
      status: "milestone_reached",
      cause: "end_of_era_2200",
      reason: `Se alcanzó el fin de la era en el año 2200 (tick ${nextTick}).`,
      tick: nextTick,
      milestoneTick: milestoneTicks,
      endTick,
    };
  }
  return previous;
}

/** Aplica un delta de aprobación o estabilidad y devuelve su métrica trazable. */
function applyPoliticsDelta(
  country: CountryRuntimeState,
  field: "governmentApproval" | "socialStability",
  delta: number,
  driverId: string,
  label: string,
  config: EngineConfig,
): { country: CountryRuntimeState; metric: TrackedMetric | undefined } {
  if (delta === 0) return { country, metric: undefined };
  const range = [config.politics.minIndex, config.politics.maxIndex] as const;
  const previous = country.politics[field];
  const metric = createTrackedMetric(
    previous,
    [{ id: driverId, label, delta }],
    range,
  );
  return {
    country: {
      ...country,
      politics: { ...country.politics, [field]: metric.value },
    },
    metric,
  };
}

/** Construye un mensaje del Buzón válido para eventos de Capa 1. */
function makeInboxMessage(
  id: string,
  tick: number,
  date: string,
  title: string,
  body: string,
  severity: InboxMessage["severity"],
  sender: string,
): InboxMessage {
  return {
    id,
    tick,
    date,
    category: "news",
    sender,
    title,
    body,
    severity,
    read: false,
  };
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

/** Añade un shock uniforme a todos los sectores (bonos pasivos de tecnología). */
function addUniformSectorShock(
  shocks: Partial<Record<SectorId, number>>,
  delta: number,
): Partial<Record<SectorId, number>> {
  if (delta === 0) return shocks;
  const out: Partial<Record<SectorId, number>> = { ...shocks };
  for (const sector of SECTOR_IDS) {
    out[sector] = (out[sector] ?? 0) + delta;
  }
  return out;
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
    const raw = decision as unknown as Record<string, unknown>;
    checkActions(
      raw.diplomaticActions,
      `stepWorld.decisions(${id}).diplomaticActions`,
      (candidate) => DiplomaticActionSchema.safeParse(candidate).success,
    );
    checkActions(
      raw.cyberActions,
      `stepWorld.decisions(${id}).cyberActions`,
      (candidate) => CyberActionSchema.safeParse(candidate).success,
    );
    if (raw.selectTech !== undefined) {
      const value = raw.selectTech;
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        !TechBranchSchema.safeParse((value as Record<string, unknown>).branch).success ||
        typeof (value as Record<string, unknown>).techId !== "string" ||
        (value as Record<string, unknown>).techId === ""
      ) {
        throw new RangeError(
          `stepWorld.decisions(${id}).selectTech requiere branch y techId válidos`,
        );
      }
    }
    if (raw.discretePolicyPatch !== undefined) {
      const parsed = DiscretePolicyPatchSchema.safeParse(raw.discretePolicyPatch);
      if (!parsed.success) {
        throw new RangeError(
          `stepWorld.decisions(${id}).discretePolicyPatch no es un parche válido`,
        );
      }
    }
    if (raw.startMegaproject !== undefined) {
      const value = raw.startMegaproject;
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        typeof (value as Record<string, unknown>).regionId !== "string" ||
        typeof (value as Record<string, unknown>).definitionId !== "string"
      ) {
        throw new RangeError(
          `stepWorld.decisions(${id}).startMegaproject requiere regionId y definitionId`,
        );
      }
    }
    if (raw.startUniqueMegaproject !== undefined) {
      const value = raw.startUniqueMegaproject;
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        typeof (value as Record<string, unknown>).definitionId !== "string" ||
        ((value as Record<string, unknown>).regionId !== undefined &&
          typeof (value as Record<string, unknown>).regionId !== "string")
      ) {
        throw new RangeError(
          `stepWorld.decisions(${id}).startUniqueMegaproject requiere definitionId`,
        );
      }
    }
    if (raw.cancelMegaproject !== undefined) {
      const value = raw.cancelMegaproject;
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        typeof (value as Record<string, unknown>).instanceId !== "string" ||
        ((value as Record<string, unknown>).regionId !== undefined &&
          typeof (value as Record<string, unknown>).regionId !== "string")
      ) {
        throw new RangeError(
          `stepWorld.decisions(${id}).cancelMegaproject requiere instanceId`,
        );
      }
    }
    if (raw.startReform !== undefined && (typeof raw.startReform !== "string" || raw.startReform.length === 0)) {
      throw new RangeError(`stepWorld.decisions(${id}).startReform debe ser un ID de ley`);
    }
    if (raw.reformConcession !== undefined) {
      const value = raw.reformConcession;
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        typeof (value as Record<string, unknown>).partyId !== "string" ||
        !BudgetBlockIdSchema.safeParse((value as Record<string, unknown>).budgetBlock).success ||
        !BudgetLevelSchema.safeParse((value as Record<string, unknown>).minBudgetLevel).success
      ) {
        throw new RangeError(
          `stepWorld.decisions(${id}).reformConcession no es una concesión válida`,
        );
      }
    }
    for (const key of [
      "reformBribe",
      "withdrawReform",
      "consolidateAutocracy",
      "restoreDemocracy",
    ] as const) {
      if (raw[key] !== undefined && typeof raw[key] !== "boolean") {
        throw new RangeError(`stepWorld.decisions(${id}).${key} debe ser booleano`);
      }
    }
  }
}

/** Normaliza estados políticos v2 legacy/incompletos sin romper contratos actuales. */
function normalizePoliticsV2(state: PoliticsV2State): PoliticsV2State {
  const raw = state as unknown as Record<string, unknown>;
  const valid =
    (raw.regimeType === "democracy" || raw.regimeType === "hybrid" || raw.regimeType === "autocracy") &&
    Array.isArray(state.mandatePromises) &&
    typeof raw.electionIntervalWeeks === "number" &&
    raw.electionIntervalWeeks > 0 &&
    typeof raw.weeksUntilElection === "number" &&
    raw.weeksUntilElection >= 0 &&
    typeof raw.autocraticDrift === "number" &&
    Number.isFinite(raw.autocraticDrift) &&
    typeof raw.civilWarActive === "boolean" &&
    typeof raw.recentScandals === "number" &&
    raw.recentScandals >= 0;
  if (valid) return state;
  const regimeType =
    raw.regimeType === "democracy" || raw.regimeType === "hybrid" || raw.regimeType === "autocracy"
      ? raw.regimeType
      : "democracy";
  return {
    ...state,
    regimeType,
    mandatePromises: Array.isArray(state.mandatePromises) ? state.mandatePromises : [],
    electionIntervalWeeks:
      typeof raw.electionIntervalWeeks === "number" && raw.electionIntervalWeeks > 0
        ? raw.electionIntervalWeeks
        : 192,
    weeksUntilElection:
      typeof raw.weeksUntilElection === "number" && raw.weeksUntilElection >= 0
        ? raw.weeksUntilElection
        : 0,
    autocraticDrift:
      typeof raw.autocraticDrift === "number" && Number.isFinite(raw.autocraticDrift)
        ? raw.autocraticDrift
        : 0,
    civilWarActive: raw.civilWarActive === true,
    recentScandals:
      typeof raw.recentScandals === "number" && raw.recentScandals >= 0
        ? raw.recentScandals
        : 0,
  };
}

/** Aplica deltas de afinidad partidaria devueltos por palancas o gabinete v2. */
function applyPartyAffinityDeltas(
  politics: PoliticsV2State,
  deltas: readonly { partyId: string; delta: number }[],
): PoliticsV2State {
  if (deltas.length === 0) return politics;
  const totals = new Map<string, number>();
  for (const entry of deltas) {
    totals.set(entry.partyId, (totals.get(entry.partyId) ?? 0) + entry.delta);
  }
  return {
    ...politics,
    parties: politics.parties.map((party) => {
      const delta = totals.get(party.id) ?? 0;
      if (delta === 0) return party;
      return {
        ...party,
        affinity: clamp(party.affinity + delta, 0, 100),
      };
    }),
  };
}

/** Combina los parámetros efectivos v2 con los overrides legacy explícitos. */
function mergeEffectivePolicies(
  resolved: ReturnType<typeof resolveEffectivePolicies>,
  explicit: PolicyDecisions,
  currentBudget: CountryRuntimeState["fiscal"]["budgetPctGdp"],
): PolicyDecisions {
  let budgetPctGdp = resolved.budgetPctGdp;
  if (explicit.budgetPctGdp !== undefined) {
    const overlayed = { ...resolved.budgetPctGdp, ...explicit.budgetPctGdp };
    const total = Object.values(overlayed).reduce((sum, value) => sum + value, 0);
    // Si superar el tope obligaría a reescalar, el override legacy parte del
    // presupuesto vigente del país para respetar las partidas no mencionadas.
    budgetPctGdp =
      total > POLICY_LIMITS.budgetTotalMax
        ? { ...currentBudget, ...explicit.budgetPctGdp }
        : overlayed;
  }
  const merged: PolicyDecisions = {
    taxRates: explicit.taxRates ?? resolved.taxRates,
    centralBankRate: explicit.centralBankRate ?? resolved.centralBankRate,
    budgetPctGdp,
    avgTariffRate: explicit.avgTariffRate ?? resolved.avgTariffRate,
  };
  if (explicit.resourcePolicies !== undefined) merged.resourcePolicies = explicit.resourcePolicies;
  if (explicit.legislativeActions !== undefined) merged.legislativeActions = explicit.legislativeActions;
  if (explicit.cabinetActions !== undefined) merged.cabinetActions = explicit.cabinetActions;
  if (explicit.discretePolicyPatch !== undefined) merged.discretePolicyPatch = explicit.discretePolicyPatch;
  if (explicit.startUniqueMegaproject !== undefined) merged.startUniqueMegaproject = explicit.startUniqueMegaproject;
  if (explicit.selectTech !== undefined) merged.selectTech = explicit.selectTech;
  if (explicit.diplomaticActions !== undefined) merged.diplomaticActions = explicit.diplomaticActions;
  if (explicit.cyberActions !== undefined) merged.cyberActions = explicit.cyberActions;
  return merged;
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

  // 2. Decisiones (Capa 1): acciones del jugador, gabinete v2 delegado,
  // palancas discretas, reformas, megaproyectos y decisiones IA.
  const decisions: Record<CountryId, PolicyDecisions> = {};
  const aiActions: WorldMonthlyReport["aiActions"] = {};
  const aiMemory = { ...world.aiMemory };
  const resolvedResourcePolicies: Record<CountryId, ResourcePolicyMap> = {};
  const cabinetAfterStep: Record<CountryId, CabinetState> = {};
  const cabinetIntegrityByCountry: Record<CountryId, number> = {};
  const cabinetMemos: InboxMessage[] = [];

  const decisionCountries: Record<CountryId, CountryRuntimeState> = {};
  const discreteByCountry: Record<CountryId, DiscretePoliciesState> = {};
  const hasDiscreteByCountry: Record<CountryId, boolean> = {};
  const politicsV2ByCountry: Record<CountryId, PoliticsV2State | undefined> = {};
  const hasPoliticsV2ByCountry: Record<CountryId, boolean> = {};
  const cabinetV2ByCountry: Record<CountryId, CabinetStateV2> = {};
  const hasCabinetV2ByCountry: Record<CountryId, boolean> = {};
  const regionsByCountry: Record<CountryId, RegionRuntimeState[]> = {};
  const hasRegionsByCountry: Record<CountryId, boolean> = {};
  const politicsV2OperableByCountry: Record<CountryId, boolean> = {};
  const pendingApprovalDelta: Record<CountryId, number> = {};
  const pendingStabilityDelta: Record<CountryId, number> = {};
  const pendingConsolidate: Record<CountryId, boolean> = {};
  const pendingRestore: Record<CountryId, boolean> = {};
  const aiStabilizationPlan: Record<CountryId, boolean> = {};
  const upfrontMegaprojectCost: Record<CountryId, number> = {};
  const reformBribeCost: Record<CountryId, number> = {};
  const v2InboxMessages: InboxMessage[] = [];
  const overrideFlagsToAdd: Record<CountryId, string[]> = {};
  const overrideFlagsToRemove: Record<CountryId, string[]> = {};
  const LEGACY_OVERRIDE_KEYS = [
    "taxRates",
    "centralBankRate",
    "budgetPctGdp",
    "avgTariffRate",
  ] as const;
  const LEGACY_OVERRIDE_PREFIX = "legacy_override:";

  const megaprojectCatalog =
    options.megaprojectCatalog ?? createDefaultMegaprojectCatalog();
  const uniqueMegaprojectCatalog =
    options.uniqueMegaprojectCatalog ?? createDefaultUniqueMegaprojectCatalog();
  const v2Rng = config.stochastic.enabled
    ? rng
    : createRng(`cap1-stochastic-disabled:${world.tick}`);
  const macroReformCatalog = options.macroReformCatalog ?? createDefaultMacroReformCatalog();
  const techCatalog = options.techCatalog ?? createDefaultTechCatalog();
  const strategicResourceCatalog =
    options.strategicResourceCatalog ?? createDefaultStrategicResourceCatalog();
  const inboxDate = historyDate(world.year, world.month, world.week);

  // Estado de Capa 2: se reutiliza el persistido o se inicializa de forma
  // determinista para mundos previos a v2.1.0.
  const techByCountry: Record<CountryId, CountryTechnologyState> = {};
  for (const id of events.world.countryOrder) {
    const existingTech = world.technology?.[id];
    const countryForTech = events.world.countries[id];
    if (existingTech !== undefined) {
      techByCountry[id] = existingTech;
    } else if (countryForTech !== undefined) {
      techByCountry[id] = createInitialCountryTechnologyState(
        countryForTech,
        createRng(`step-tech:${world.tick}:${id}`),
        { catalog: techCatalog, config },
      );
    }
  }
  let strategicResourcesState: WorldStrategicResourcesState =
    world.strategicResources ??
    createInitialStrategicResourcesState(
      { ...events.world, technology: techByCountry },
      strategicResourceCatalog,
      config,
    );
  let diplomacyState: WorldDiplomacyState =
    world.diplomacy ?? createInitialDiplomacyState(events.world, config);
  let cyberState: WorldCyberState =
    world.cyber ?? createInitialCyberState(events.world, { catalog: techCatalog }, config);
  const layer2InboxMessages: InboxMessage[] = [];

  for (const id of events.world.countryOrder) {
    const baseCountry = events.world.countries[id];
    if (!baseCountry) {
      throw new RangeError(`stepWorld: país desconocido "${id}"`);
    }
    const rawDiscrete = events.world.discretePolicies?.[id] ?? baseCountry.discretePolicies;
    const rawPoliticsRaw = events.world.politicsV2?.[id] ?? baseCountry.politicsV2;
    const rawPolitics = rawPoliticsRaw !== undefined ? normalizePoliticsV2(rawPoliticsRaw) : undefined;
    const rawCabinetV2 = events.world.cabinetV2?.[id] ?? baseCountry.cabinetV2;
    const rawRegions = baseCountry.regions;
    let decisionCountry = baseCountry;
    let discreteState = rawDiscrete ?? createInitialDiscretePolicies();
    let politicsState = rawPolitics;
    let cabinetV2State = rawCabinetV2 ?? {};
    let regionsState = rawRegions !== undefined ? rawRegions.map((region) => ({
      ...region,
      traits: [...region.traits],
      megaprojects: region.megaprojects.map((project) => ({ ...project })),
    })) : [];
    let hasDiscrete = rawDiscrete !== undefined;
    const hasRegions = rawRegions !== undefined;
    const politicsV2Operable =
      rawPolitics === undefined ||
      rawPolitics.parties.length === 0 ||
      (rawPolitics.parties.length >= 3 && rawPolitics.parties.length <= 5);

    const playerDecision = playerDecisions[id];
    let techState: CountryTechnologyState | undefined = techByCountry[id];
    if (techState === undefined) {
      techState = createInitialCountryTechnologyState(
        decisionCountry,
        createRng(`step-tech:${world.tick}:${id}`),
        { catalog: techCatalog, config },
      );
      techByCountry[id] = techState;
    }
    if (playerDecision?.selectTech !== undefined) {
      const selection = selectTechForBranch(
        techState,
        playerDecision.selectTech.branch,
        playerDecision.selectTech.techId,
        techCatalog,
      );
      if (selection.ok) {
        techState = selection.techState;
        techByCountry[id] = techState;
      }
    }
    decisionCountry = { ...decisionCountry, unlockedTechIds: techState.unlockedTechIds };
    const initialFlags = events.world.eventFlags[id] ?? [];
    const existingOverrideFlags = initialFlags.filter((flag) =>
      flag.startsWith(LEGACY_OVERRIDE_PREFIX),
    );
    const clearedOverrideFlags =
      playerDecision?.discretePolicyPatch !== undefined ? existingOverrideFlags : [];
    const persistedLegacyKeys = new Set(
      existingOverrideFlags
        .filter((flag) => !clearedOverrideFlags.includes(flag))
        .map((flag) => flag.slice(LEGACY_OVERRIDE_PREFIX.length))
        .filter((key) => (LEGACY_OVERRIDE_KEYS as readonly string[]).includes(key)),
    );
    const newOverrideFlags: string[] = [];
    if (playerDecision !== undefined) {
      for (const key of LEGACY_OVERRIDE_KEYS) {
        if (playerDecision[key] !== undefined) {
          persistedLegacyKeys.delete(key);
          const flag = `${LEGACY_OVERRIDE_PREFIX}${key}`;
          if (!newOverrideFlags.includes(flag)) newOverrideFlags.push(flag);
        }
      }
    }
    overrideFlagsToAdd[id] = newOverrideFlags;
    overrideFlagsToRemove[id] = clearedOverrideFlags;
    const enactedForActions = politicsState?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
    const completedDigitalPlatform = regionsState.some((region) =>
      region.megaprojects.some(
        (project) =>
          project.definitionId === "digital_state_platform" && project.phase === "completed",
      ),
    );

    // 2a. Acciones del jugador sobre Capa 1 (antes de la IA y del gabinete v2).
    if (playerDecision !== undefined && playerDecision.discretePolicyPatch !== undefined) {
      hasDiscrete = true;
      const patchResult = applyDiscretePolicyPatch(
        decisionCountry,
        discreteState,
        enactedForActions,
        playerDecision.discretePolicyPatch,
        {
          tick: world.tick,
          ...(politicsState !== undefined ? { parties: politicsState.parties } : {}),
        },
        config,
      );
      discreteState = patchResult.state;
      pendingApprovalDelta[id] = (pendingApprovalDelta[id] ?? 0) + patchResult.approvalImmediateDelta;
      if (politicsState !== undefined && patchResult.partyAffinityDeltas.length > 0) {
        politicsState = applyPartyAffinityDeltas(politicsState, patchResult.partyAffinityDeltas);
      }
    }
    if (playerDecision?.startMegaproject !== undefined && hasRegions) {
      const started = startMegaproject(
        decisionCountry,
        regionsState,
        playerDecision.startMegaproject,
        {
          tick: world.tick,
          discretePolicies: discreteState,
          enactedLaws: enactedForActions,
          catalog: megaprojectCatalog,
        },
        config,
      );
      if (started.ok) {
        regionsState = started.regions;
        upfrontMegaprojectCost[id] =
          (upfrontMegaprojectCost[id] ?? 0) + started.upfrontCostBillions;
        if (id === playerCountryId) {
          const definition = megaprojectCatalog[started.instance.definitionId];
          v2InboxMessages.push(
            makeInboxMessage(
              `megaproject_started:${id}:${world.tick}:${started.instance.instanceId}`,
              world.tick,
              inboxDate,
              `Inicio de megaproyecto: ${definition?.name ?? started.instance.definitionId}`,
              `${definition?.name ?? started.instance.definitionId} inició obras en la región ${started.instance.regionId}.`,
              "info",
              "infrastructure",
            ),
          );
        }
      }
    }
    if (playerDecision?.startUniqueMegaproject !== undefined && hasRegions) {
      const started = startUniqueMegaproject(
        decisionCountry,
        events.world,
        regionsState,
        playerDecision.startUniqueMegaproject,
        {
          tick: world.tick,
          discretePolicies: discreteState,
          enactedLaws: enactedForActions,
          catalog: megaprojectCatalog,
          uniqueCatalog: uniqueMegaprojectCatalog,
          unlockedTechIds: techState.unlockedTechIds,
        },
        config,
      );
      if (started.ok) {
        decisionCountry = started.country;
        regionsState = started.regions;
        upfrontMegaprojectCost[id] =
          (upfrontMegaprojectCost[id] ?? 0) + started.upfrontCostBillions;
        if (id === playerCountryId) {
          const definitionName =
            uniqueMegaprojectCatalog[started.instance.definitionId]?.name ??
            started.instance.definitionId;
          const regionName =
            regionsState.find((region) => region.id === started.instance.regionId)?.name ??
            started.instance.regionId;
          v2InboxMessages.push(
            makeInboxMessage(
              `unique_megaproject_started:${id}:${world.tick}:${started.instance.instanceId}`,
              world.tick,
              inboxDate,
              `Inicio de obra única: ${definitionName}`,
              `${definitionName} inició obras en la región ${regionName}.`,
              "info",
              "infrastructure",
            ),
          );
        }
      }
    }
    if (playerDecision?.cancelMegaproject !== undefined && hasRegions) {
      const cancelled = cancelMegaproject(
        regionsState,
        playerDecision.cancelMegaproject.instanceId,
        config,
      );
      if (cancelled.cancelled) {
        regionsState = cancelled.regions;
        pendingApprovalDelta[id] = (pendingApprovalDelta[id] ?? 0) - cancelled.approvalPenalty;
      }
    }
    if (playerDecision?.diplomaticActions !== undefined) {
      for (const action of playerDecision.diplomaticActions) {
        const outcome = applyDiplomaticAction(
          events.world,
          diplomacyState,
          strategicResourcesState,
          action,
          world.tick,
          config,
        );
        diplomacyState = outcome.diplomacyState;
        strategicResourcesState = outcome.strategicResourcesState;
      }
    }
    if (playerDecision?.cyberActions !== undefined) {
      const unlockedCyberOps = [
        ...new Set(
          techCatalog
            .filter((tech) => techState.unlockedTechIds.includes(tech.id))
            .flatMap((tech) => tech.unlocksCyberOps),
        ),
      ];
      for (const action of playerDecision.cyberActions) {
        const outcome = applyCyberAction(
          events.world,
          cyberState,
          action,
          { catalog: techCatalog, unlockedCyberOps },
          world.tick,
          config,
        );
        cyberState = outcome.cyberState;
      }
    }
    if (politicsState !== undefined) {
      if (playerDecision?.startReform !== undefined) {
        const result = startMacroReform(
          politicsState,
          playerDecision.startReform,
          world.tick,
          macroReformCatalog,
          config,
        );
        if (result.applied) politicsState = result.politicsV2;
      }
      if (playerDecision?.reformConcession !== undefined) {
        const result = offerReformConcession(
          politicsState,
          playerDecision.reformConcession.partyId,
          playerDecision.reformConcession.budgetBlock,
          playerDecision.reformConcession.minBudgetLevel,
          world.tick,
          config,
        );
        if (result.applied) politicsState = result.politicsV2;
      }
      if (playerDecision?.reformBribe === true) {
        const result = bribeForReform(
          politicsState,
          { ...decisionCountry, cabinetV2: cabinetV2State },
          world.tick,
          config,
          { hasDigitalStatePlatform: completedDigitalPlatform },
        );
        if (result.applied) {
          politicsState = result.politicsV2;
          reformBribeCost[id] =
            (reformBribeCost[id] ?? 0) + (result.fiscalCostBillionsUsd ?? 0);
        }
      }
      if (playerDecision?.withdrawReform === true) {
        const result = withdrawMacroReform(politicsState, config);
        if (result.applied) {
          politicsState = result.politicsV2;
          pendingApprovalDelta[id] =
            (pendingApprovalDelta[id] ?? 0) - (result.approvalPenalty ?? 0);
        }
      }
    }
    if (playerDecision?.consolidateAutocracy === true) pendingConsolidate[id] = true;
    if (playerDecision?.restoreDemocracy === true) pendingRestore[id] = true;

    // 2b. Gabinete v2 (escándalos siempre; acciones delegadas trimestrales/emergencia).
    const shouldStepCabinetV2 =
      rawCabinetV2 !== undefined && Object.keys(cabinetV2State).length > 0;
    if (shouldStepCabinetV2) {
      const cabinetV2Result = stepCabinetV2(
        decisionCountry,
        cabinetV2State,
        discreteState,
        politicsState,
        world.tick,
        v2Rng,
        { config, ...(politicsState !== undefined ? { enactedLaws: politicsState.enactedLaws } : {}) },
      );
      cabinetV2State = cabinetV2Result.cabinet;
      discreteState = cabinetV2Result.discretePolicies;
      pendingApprovalDelta[id] = (pendingApprovalDelta[id] ?? 0) + cabinetV2Result.approvalDelta;
      pendingStabilityDelta[id] =
        (pendingStabilityDelta[id] ?? 0) + cabinetV2Result.stabilityDelta;
      if (cabinetV2Result.scandalsTriggered.length > 0 && politicsState !== undefined) {
        politicsState = {
          ...politicsState,
          recentScandals:
            politicsState.recentScandals + cabinetV2Result.scandalsTriggered.length,
        };
      }
      if (politicsState !== undefined && cabinetV2Result.partyAffinityDeltas.length > 0) {
        politicsState = applyPartyAffinityDeltas(politicsState, cabinetV2Result.partyAffinityDeltas);
      }
      if (id === playerCountryId) v2InboxMessages.push(...cabinetV2Result.messages);
    }

    // 2c. Legacy: acciones de gabinete y ministros IA del gabinete clásico.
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

    let baseDecision: PolicyDecisions;
    if (playerDecision !== undefined) {
      baseDecision = cabinetHasDecisions
        ? mergePolicyDecisions(cabinetDecisions, playerDecision)
        : playerDecision;
      aiActions[id] = {
        applied: false,
        decisions: baseDecision,
        reasons: ["Decisión del jugador"],
      };
    } else if (baseCountry.playable) {
      let ai: ReturnType<typeof decideAiPolicies>;
      if (hasDiscrete) {
        const discreteAi = decideDiscreteAiPolicies(events.world, id, config);
        aiStabilizationPlan[id] = discreteAi.stabilizationPlanActive === true;
        if (discreteAi.applied) {
          discreteState = discreteAi.nextDiscretePolicies;
          if (discreteAi.megaprojectProposal !== undefined && hasRegions) {
            const started = startMegaproject(
              decisionCountry,
              regionsState,
              {
                regionId: discreteAi.megaprojectProposal.regionId,
                definitionId: discreteAi.megaprojectProposal.definitionId,
              },
              {
                tick: world.tick,
                discretePolicies: discreteState,
                enactedLaws: enactedForActions,
                catalog: megaprojectCatalog,
              },
              config,
            );
            if (started.ok) {
              regionsState = started.regions;
              upfrontMegaprojectCost[id] =
                (upfrontMegaprojectCost[id] ?? 0) + started.upfrontCostBillions;
            }
          }
        }
        const aiDecisions: PolicyDecisions =
          Object.keys(discreteAi.patch).length > 0
            ? { discretePolicyPatch: discreteAi.patch }
            : {};
        ai = {
          applied: Object.keys(discreteAi.patch).length > 0,
          decisions: aiDecisions,
          reasons: discreteAi.reasons,
        };
      } else {
        ai = decideAiPolicies(events.world, id, config);
      }
      baseDecision = cabinetHasDecisions
        ? mergePolicyDecisions(ai.decisions, cabinetDecisions)
        : ai.decisions;
      aiActions[id] = cabinetHasDecisions ? { ...ai, decisions: baseDecision } : ai;
      if (ai.applied || ai.reasons.length > 0) {
        aiMemory[id] = { lastActionTick: events.world.tick, lastReasons: ai.reasons };
      }
    } else {
      baseDecision = cabinetDecisions;
      aiActions[id] = { applied: false, decisions: cabinetDecisions, reasons: [] };
    }

    // 2d. Resolver palancas discretas a parámetros efectivos; los overrides
    // legacy explícitos del mismo tick tienen prioridad retrocompatible.
    let decision: PolicyDecisions = baseDecision;
    if (hasDiscrete) {
      const resolved = resolveEffectivePolicies(
        decisionCountry,
        discreteState,
        politicsState?.enactedLaws ?? DEFAULT_ENACTED_LAWS,
        config,
      );
      decision = mergeEffectivePolicies(resolved, baseDecision, decisionCountry.fiscal.budgetPctGdp);
      // Los overrides legacy explícitos persisten entre ticks hasta que una
      // palanca discreta o un nuevo override los reemplace.
      for (const key of persistedLegacyKeys) {
        if (key === "taxRates") {
          decision.taxRates = { ...decisionCountry.fiscal.taxRates };
        } else if (key === "budgetPctGdp") {
          decision.budgetPctGdp = { ...decisionCountry.fiscal.budgetPctGdp };
        } else if (key === "centralBankRate") {
          decision.centralBankRate = decisionCountry.economy.centralBankRate;
        } else if (key === "avgTariffRate") {
          decision.avgTariffRate = decisionCountry.trade.avgTariffRate;
        }
      }
    }
    decisions[id] = decision;

    decisionCountries[id] = decisionCountry;
    discreteByCountry[id] = discreteState;
    hasDiscreteByCountry[id] = hasDiscrete;
    politicsV2ByCountry[id] = politicsState;
    hasPoliticsV2ByCountry[id] = rawPolitics !== undefined;
    cabinetV2ByCountry[id] = cabinetV2State;
    hasCabinetV2ByCountry[id] = rawCabinetV2 !== undefined;
    regionsByCountry[id] = regionsState;
    hasRegionsByCountry[id] = hasRegions;
    politicsV2OperableByCountry[id] = politicsV2Operable;
  }

  // 4. Recursos Estratégicos: impactos por país, condiciones para Tecnología
  // y afinidad diplomática por pares, con embargos de la diplomacia vigente.
  const techPassiveByCountry: Record<
    CountryId,
    ReturnType<typeof aggregateTechPassiveEffects>
  > = {};
  const unlockedTechIdsByCountry: Partial<Record<CountryId, readonly string[]>> = {};
  for (const id of events.world.countryOrder) {
    const unlockedIds = techByCountry[id]?.unlockedTechIds ?? [];
    unlockedTechIdsByCountry[id] = unlockedIds;
    techPassiveByCountry[id] = aggregateTechPassiveEffects(unlockedIds, techCatalog);
  }
  const strategicStep = stepStrategicResources(
    { ...events.world, countries: decisionCountries, technology: techByCountry },
    strategicResourcesState,
    {
      embargoedPairs: getEmbargoedPairs(diplomacyState),
      catalog: strategicResourceCatalog,
      unlockedTechIdsByCountry,
      uniqueMegaprojectCatalog,
    },
    config,
  );
  strategicResourcesState = strategicStep.state;
  const resourceImpactByCountry = strategicStep.impactsByCountry;
  const diplomaticAffinityByPair = strategicStep.diplomaticAffinityByPair;

  // 3a. Bloque interno por país antes del comercio de recursos: políticas,
  // demografía, infraestructura, inversión y evolución de recursos.
  const preTradeBase: Record<CountryId, PreTradeBase> = {};
  const baseCountries: Record<CountryId, CountryRuntimeState> = {};
  const resourcesBeforeTrade: Record<CountryId, CountryResourcesState> = {};
  const previousResourcePrices =
    events.world.global.resourcePrices ?? createDefaultResourcePriceMap();
  const cabinetBonusesByCountry: Record<CountryId, CabinetV2Bonuses | undefined> = {};
  const megaprojectConstructionCost: Record<CountryId, number> = {};
  const megaprojectMaintenanceCost: Record<CountryId, number> = {};
  const pendingPrestige: Record<CountryId, number> = {};
  const megaprojectJournalById: Record<CountryId, CountryRuntimeState["journalEntries"]> = {};
  const megaprojectCompletedJournalIds: Record<CountryId, string[]> = {};

  for (const id of events.world.countryOrder) {
    const baseCountry = decisionCountries[id] ?? events.world.countries[id];
    if (!baseCountry) {
      throw new RangeError(`stepWorld: país desconocido "${id}"`);
    }
    const discreteState = discreteByCountry[id] ?? createInitialDiscretePolicies();
    const politicsState = politicsV2ByCountry[id];
    const cabinetV2State = cabinetV2ByCountry[id] ?? {};
    const hasRegions = hasRegionsByCountry[id] === true;
    const hasDiscrete = hasDiscreteByCountry[id] === true;
    const hasCabinetV2 = hasCabinetV2ByCountry[id] === true;
    const hasPoliticsV2 = hasPoliticsV2ByCountry[id] === true;
    const enacted = politicsState?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
    const completedDigitalPlatform = (regionsByCountry[id] ?? []).some((region) =>
      region.megaprojects.some(
        (project) =>
          project.definitionId === "digital_state_platform" && project.phase === "completed",
      ),
    );
    const bonuses = computeCabinetV2Bonuses(cabinetV2State, {
      config,
      hasDigitalStatePlatform: completedDigitalPlatform,
    });
    cabinetBonusesByCountry[id] = bonuses;
    const bonusesForSim = bonuses;
    const techPassive = techPassiveByCountry[id];
    const resourceImpact: CountryStrategicResourceImpact | undefined =
      resourceImpactByCountry[id];

    let regionsState = regionsByCountry[id] ?? [];
    const countryForV2: CountryRuntimeState = {
      ...baseCountry,
      ...(hasRegions ? { regions: regionsState } : {}),
      ...(hasDiscrete ? { discretePolicies: discreteState } : {}),
      ...(politicsState !== undefined ? { politicsV2: politicsState } : {}),
      ...(hasCabinetV2 ? { cabinetV2: cabinetV2State } : {}),
    };

    // 3. Regiones y megaproyectos antes de infraestructura/seguridad.
    if (
      hasRegions &&
      regionsState.length > 0 &&
      politicsV2OperableByCountry[id] !== false
    ) {
      const infrastructureMinister = hasCabinetV2
        ? cabinetV2State.infrastructure?.minister
        : undefined;
      const hasAnyMegaproject = regionsState.some((region) => region.megaprojects.length > 0);
      const megaprojects = hasAnyMegaproject
        ? stepMegaprojects(
            countryForV2,
            regionsState,
            {
              tick: world.tick,
              discretePolicies: discreteState,
              enactedLaws: enacted,
              catalog: megaprojectCatalog,
              uniqueCatalog: uniqueMegaprojectCatalog,
              megaprojectSpeedMultiplier: clamp(
                (bonusesForSim?.megaprojectSpeedMultiplier.value ?? 1) *
                  (resourceImpact?.megaprojectSpeedMultiplier ?? 1) *
                  (1 + (techPassive?.megaprojectSpeedBonus ?? 0)),
                0,
                10,
              ),
              ...(infrastructureMinister !== undefined ? { infrastructureMinister } : {}),
            },
            v2Rng,
            config,
          )
        : undefined;
      if (megaprojects !== undefined) {
        regionsState = megaprojects.regions;
        megaprojectJournalById[id] = megaprojects.journalEntries;
        megaprojectCompletedJournalIds[id] = megaprojects.completedJournalEntries.map(
          (entry) => entry.id,
        );
        if (megaprojects.prestigeBonus > 0) {
          pendingPrestige[id] = (pendingPrestige[id] ?? 0) + megaprojects.prestigeBonus;
        }
      }
      megaprojectConstructionCost[id] =
        ((megaprojects?.weeklyConstructionCostBillions ?? 0) +
          (upfrontMegaprojectCost[id] ?? 0)) *
        (1 + Math.max(0, resourceImpact?.industrialCostPenalty ?? 0));
      megaprojectMaintenanceCost[id] = megaprojects?.weeklyMaintenanceCostBillions ?? 0;
      pendingApprovalDelta[id] = (pendingApprovalDelta[id] ?? 0) + (megaprojects?.approvalBonus ?? 0);
      if (id === playerCountryId && megaprojects !== undefined) {
        for (const signal of megaprojects.signals) {
          v2InboxMessages.push(
            makeInboxMessage(
              `megaproject_signal:${id}:${world.tick}:${signal.instanceId}:${signal.type}`,
              world.tick,
              inboxDate,
              `Señal en megaproyecto (${signal.type})`,
              signal.message,
              signal.type === "sabotage" ? "critical" : "warning",
              "infrastructure",
            ),
          );
        }
        for (const event of megaprojects.completedEvents) {
          v2InboxMessages.push(
            makeInboxMessage(
              `megaproject_completed:${id}:${world.tick}:${event.instanceId}`,
              world.tick,
              inboxDate,
              event.title,
              event.message,
              "info",
              "infrastructure",
            ),
          );
        }
      }
      const regimeModifiers = getRegimeModifiers(
        politicsState?.regimeType ?? "democracy",
        {
          enactedLaws: enacted,
          autocraticDrift: politicsState?.autocraticDrift ?? 0,
        },
        config,
      );
      const regional = stepRegions(
        { ...countryForV2, regions: regionsState },
        {
          year: world.year,
          tick: world.tick,
          discretePolicies: discreteState,
          enactedLaws: enacted,
          megaprojectCatalog,
          uniqueMegaprojectCatalog,
          privateDevSpeedMultiplier: regimeModifiers.privateDevMultiplier,
          regionalOrderEquilibriumDelta: bonusesForSim?.regionalOrderEquilibriumDelta.value ?? 0,
        },
        config,
      );
      regionsState = regional.regions;
      if (id === playerCountryId) {
        for (const tierUp of regional.tierUpEvents) {
          v2InboxMessages.push(
            makeInboxMessage(
              `region_tier_up:${id}:${world.tick}:${tierUp.regionId}`,
              world.tick,
              inboxDate,
              `Ascenso de Tier: ${tierUp.regionName}`,
              `${tierUp.regionName} ascendió del Tier ${tierUp.previousTier} al Tier ${tierUp.nextTier} y desbloqueó ${tierUp.unlockedSlots} espacio(s) de megaproyecto.`,
              "info",
              "interior_seguridad",
            ),
          );
        }
      }
      regionsByCountry[id] = regionsState;
    }

    const journalForV2 = megaprojectJournalById[id];
    const prestigeGain = pendingPrestige[id] ?? 0;
    const countryWithV2: CountryRuntimeState = {
      ...countryForV2,
      ...(hasRegions ? { regions: regionsState } : {}),
      ...(journalForV2 !== undefined ? { journalEntries: journalForV2 } : {}),
      ...(prestigeGain > 0
        ? { prestige: (countryForV2.prestige ?? 0) + prestigeGain }
        : {}),
    };
    const policy = applyPolicies(countryWithV2, decisions[id]);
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
      addUniformSectorShock(
        combineSectorShocks(stochastic.sectorGrowthDeltas, events.sectorGrowthShocks[id]),
        annualToWeeklyRate(
          (techPassiveByCountry[id]?.gdpGrowthAnnual ?? 0) *
            config.technology.passiveGdpGrowthRealization,
        ),
      ),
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
  const embargoFriction = clamp(
    config.diplomacy.weekly.embargoTradeFrictionDelta,
    0,
    MAX_TRADE_FRICTION,
  );
  const effectiveTradeFrictions: Record<CountryId, Record<CountryId, number>> = {};
  for (const from of events.world.countryOrder) {
    const row: Record<CountryId, number> = {};
    const baseRow = preTradeWorld.tradeFrictions[from];
    for (const to of events.world.countryOrder) {
      let friction = baseRow?.[to] ?? 0;
      if (from !== to) {
        const relation = diplomacyState.relations[diplomaticPairKey(from, to)];
        if (relation?.status === "embargoed") friction += embargoFriction;
      }
      row[to] = clamp(friction, 0, MAX_TRADE_FRICTION);
    }
    effectiveTradeFrictions[from] = row;
  }
  const tradedWorld: WorldState = {
    ...preTradeWorld,
    global: markets.global,
    tradeFrictions: effectiveTradeFrictions,
  };
  const trade = stepWorldTrade(tradedWorld, config);
  const postTradeWorld: WorldState = {
    ...tradedWorld,
    countries: trade.countries,
    bilateralTrade: trade.bilateralTrade,
    tradeFrictions: preTradeWorld.tradeFrictions,
  };

  const vassalTributeNetMonthlyByCountry: Record<CountryId, number> = {};
  for (const id of events.world.countryOrder) vassalTributeNetMonthlyByCountry[id] = 0;
  for (const vassalId of Object.keys(diplomacyState.overlordsByVassal).sort()) {
    const overlordId = diplomacyState.overlordsByVassal[vassalId];
    if (overlordId === undefined) continue;
    const weekly = computeVassalTribute(
      { ...postTradeWorld, countries: trade.countries },
      vassalId,
      config,
    );
    const monthly = weekly * config.time.weeksPerMonth;
    vassalTributeNetMonthlyByCountry[vassalId] =
      (vassalTributeNetMonthlyByCountry[vassalId] ?? 0) - monthly;
    vassalTributeNetMonthlyByCountry[overlordId] =
      (vassalTributeNetMonthlyByCountry[overlordId] ?? 0) + monthly;
  }

  // 5. Bloque posterior al comercio y armado de informes por país.
  const finalCountries: Record<CountryId, CountryRuntimeState> = {};
  const finalParliaments: Record<CountryId, ParliamentState> = {};
  const finalActiveBills: Partial<Record<CountryId, ActiveBill>> = {};
  const finalEventFlags: Record<CountryId, readonly string[]> = {};
  const extraInboxMessages: InboxMessage[] = [];
  const newTemporaryModifiers: ActiveTemporaryModifier[] = [];
  const countryReports: Record<CountryId, MonthlyReport> = {};
  const civilWarDefeatByCountry: Record<CountryId, GameOverState> = {};
  const tickDate = historyDate(world.year, world.month, world.week);
  const nextTick = world.tick + 1;

  for (const id of events.world.countryOrder) {
    const country = trade.countries[id];
    const detail = trade.details[id];
    const stage = preTrade[id];
    if (!country || !detail || !stage) {
      throw new RangeError(`stepWorld: faltan resultados para "${id}"`);
    }
    const isPlayer = playerCountryId !== undefined && id === playerCountryId;

    const techPassiveForInflation = techPassiveByCountry[id];
    const inflation = stepInflation(
      country,
      {
        monthlyGdpGrowth: stage.economy.monthlyGdpGrowth,
        energyBottleneck:
          stage.infrastructure.bottlenecks.energy /
          Math.max(1, techPassiveForInflation?.energyEfficiency ?? 1),
        globalOilPriceIndex: markets.global.globalOilPriceIndex,
        previousGlobalOilPriceIndex:
          markets.global.globalOilPriceMetric?.previous ?? world.global.globalOilPriceIndex,
        exchangeRateDelta: detail.exchangeRateDelta,
      },
      config,
    );
    const resourceInflation = resourceImpactByCountry[id]?.inflationAnnualMetric;
    let inflationMetric = inflation.inflationMetric;
    let inflationCountry = inflation.country;
    if (resourceInflation !== undefined && resourceInflation.value !== 0) {
      const weeklyWeight = 1 - monthlyInertiaToWeekly(config.inflation.inertiaWeight);
      const pressureDelta =
        resourceInflation.value *
        weeklyWeight *
        config.strategicResources.inflationRealizationFactor;
      const range = [config.inflation.minRate, config.inflation.maxRate] as const;
      const resourceExtra = createTrackedMetric(
        inflation.inflationMetric.value,
        [
          {
            id: "strategic_resource_deficit",
            label: "Déficit de recursos estratégicos",
            delta: pressureDelta,
          },
        ],
        range,
      );
      inflationMetric = mergeCrisisMetric(inflation.inflationMetric, resourceExtra, range);
      inflationCountry = {
        ...inflation.country,
        economy: { ...inflation.country.economy, inflationRate: inflationMetric.value },
      };
    }

    // 5a-pre. Acciones legislativas y tramitación semanal antes de finanzas y
    // política, para que promulgaciones y concesiones afecten este mismo tick.
    let legislationCountry = inflationCountry;
    const baseParliament = events.world.parliament?.[id];
    let parliamentAfterLegislation = baseParliament;
    let activeBill = events.world.activeBill?.[id];
    let bribeCostBillions = 0;
    const baseFlags = events.world.eventFlags[id] ?? [];
    const removedFlags = overrideFlagsToRemove[id] ?? [];
    const keptBaseFlags = baseFlags.filter((flag) => !removedFlags.includes(flag));
    const addedOverrideFlags = overrideFlagsToAdd[id] ?? [];
    let flags: readonly string[] = [
      ...keptBaseFlags,
      ...addedOverrideFlags.filter((flag) => !keptBaseFlags.includes(flag)),
    ];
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

    const constructionCost = megaprojectConstructionCost[id] ?? 0;
    const maintenanceCost = megaprojectMaintenanceCost[id] ?? 0;
    const reformCost = reformBribeCost[id] ?? 0;
    const cabinetBonuses = cabinetBonusesByCountry[id];
    const taxEfficiencyDelta =
      hasCabinetV2ByCountry[id] === true && cabinetBonuses !== undefined
        ? cabinetBonuses.taxEfficiencyDelta.value
        : 0;
    const fiscal = stepFiscal(
      legislationCountry,
      markets.global,
      {
        tariffRevenueMonthly: detail.tariffRevenueMonthly,
        resourceSubsidiesPctGdp: stage.resources.totalSubsidyPctGdp,
        ...(bribeCostBillions > 0
          ? { legislativeBribeCostBillionsUsd: bribeCostBillions }
          : {}),
        ...(constructionCost > 0
          ? { megaprojectConstructionCostBillionsUsd: constructionCost }
          : {}),
        ...(maintenanceCost > 0
          ? { megaprojectMaintenanceCostBillionsUsd: maintenanceCost }
          : {}),
        ...(reformCost > 0 ? { reformBribeCostBillionsUsd: reformCost } : {}),
        ...((vassalTributeNetMonthlyByCountry[id] ?? 0) !== 0
          ? { vassalTributeNetBillionsUsd: vassalTributeNetMonthlyByCountry[id] ?? 0 }
          : {}),
        taxEfficiencyDelta,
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

    const politicsRange = [config.politics.minIndex, config.politics.maxIndex] as const;
    const approvalMetrics: TrackedMetric[] = [
      ...legislativeApprovalMetrics,
      politics.governmentApproval,
    ];
    const stabilityMetrics: TrackedMetric[] = [
      ...legislativeStabilityMetrics,
      politics.socialStability,
    ];
    let countryAfterPolitics = politics.country;

    // Efectos inmediatos acumulados de decisiones Capa 1 (aprobación/estabilidad).
    const pendingApproval = pendingApprovalDelta[id] ?? 0;
    if (pendingApproval !== 0) {
      const deltaResult = applyPoliticsDelta(
        countryAfterPolitics,
        "governmentApproval",
        pendingApproval,
        "v2_decisions_approval",
        "Decisiones de Capa 1 sobre aprobación",
        config,
      );
      countryAfterPolitics = deltaResult.country;
      if (deltaResult.metric !== undefined) approvalMetrics.push(deltaResult.metric);
    }
    const pendingStability = pendingStabilityDelta[id] ?? 0;
    if (pendingStability !== 0) {
      const deltaResult = applyPoliticsDelta(
        countryAfterPolitics,
        "socialStability",
        pendingStability,
        "v2_decisions_stability",
        "Decisiones de Capa 1 sobre estabilidad",
        config,
      );
      countryAfterPolitics = deltaResult.country;
      if (deltaResult.metric !== undefined) stabilityMetrics.push(deltaResult.metric);
    }

    let countryAfterElections = countryAfterPolitics;
    if (baseParliament !== undefined && parliamentAfterLegislation !== undefined) {
      const recentScandal = flags.includes(LEGISLATIVE_CORRUPTION_ELECTION_FLAG);
      const elections = stepElections(
        countryAfterPolitics,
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

    // 6. Política v2, Reformas Macro, Deriva/Guerra Civil, Crisis y Journal.
    let countryAfterV2 = security.country;
    let activePoliticsV2 = politicsV2ByCountry[id];
    const discreteForCountry = discreteByCountry[id] ?? createInitialDiscretePolicies();

    const politicsV2Operable =
      activePoliticsV2 !== undefined && politicsV2OperableByCountry[id] !== false;
    if (activePoliticsV2 !== undefined && politicsV2Operable) {
      const politicsV2Step = stepPoliticsV2(
        countryAfterV2,
        activePoliticsV2,
        discreteForCountry,
        world.tick,
        config,
      );
      countryAfterV2 = politicsV2Step.country;
      activePoliticsV2 = politicsV2Step.politicsV2;
      politicsV2ByCountry[id] = activePoliticsV2;
      if (politicsV2Step.approval.drivers.length > 0) approvalMetrics.push(politicsV2Step.approval);
      if (politicsV2Step.stability.drivers.length > 0) stabilityMetrics.push(politicsV2Step.stability);
      if (politicsV2Step.electionOccurred && politicsV2Step.electionSummary !== undefined && isPlayer) {
        extraInboxMessages.push(politicsV2Step.electionSummary.inboxMessage);
      }
      if (
        activePoliticsV2.activeReform !== undefined &&
        Object.hasOwn(macroReformCatalog, activePoliticsV2.activeReform.lawId)
      ) {
        const reformStep = stepMacroReform(
          countryAfterV2,
          activePoliticsV2,
          world.tick,
          v2Rng,
          {
            config,
            catalog: macroReformCatalog,
            cabinetV2: cabinetV2ByCountry[id] ?? {},
            date: tickDate,
          },
        );
        countryAfterV2 = reformStep.country;
        activePoliticsV2 = reformStep.politicsV2;
        politicsV2ByCountry[id] = activePoliticsV2;
        if (reformStep.approvalMetric !== undefined) approvalMetrics.push(reformStep.approvalMetric);
        if (reformStep.stabilityMetric !== undefined) stabilityMetrics.push(reformStep.stabilityMetric);
        if (reformStep.message !== undefined && isPlayer) extraInboxMessages.push(reformStep.message);
      }
    }

    let countryBeforeCrises = countryAfterV2;
    let regimeResult: ReturnType<typeof stepRegimeAndCivilWar> | undefined;
    const regimeNeedsStep =
      activePoliticsV2 !== undefined &&
      (activePoliticsV2.civilWarActive ||
        pendingConsolidate[id] === true ||
        pendingRestore[id] === true ||
        activePoliticsV2.autocraticDrift > 0 ||
        activePoliticsV2.regimeType !== "democracy" ||
        Object.values(activePoliticsV2.enactedLaws).some((lawId) =>
          AUTOCRATIC_LAW_IDS.has(lawId),
        ));
    if (activePoliticsV2 !== undefined && politicsV2Operable && regimeNeedsStep) {
      regimeResult = stepRegimeAndCivilWar(
        countryBeforeCrises,
        activePoliticsV2,
        world.tick,
        {
          config,
          difficulty: isPlayer ? world.difficulty : "standard",
          ...(pendingConsolidate[id] === true ? { consolidateRegimeTransition: true } : {}),
          ...(pendingRestore[id] === true || aiStabilizationPlan[id] === true
            ? { rollbackAutocraticMeasures: true }
            : {}),
        },
      );
      countryBeforeCrises = regimeResult.country;
      activePoliticsV2 = regimeResult.politicsV2;
      politicsV2ByCountry[id] = activePoliticsV2;
      if (regimeResult.defeatState !== undefined) {
        civilWarDefeatByCountry[id] = regimeResult.defeatState;
      }
    }

    const crises = stepCrises(
      countryBeforeCrises,
      config,
      isPlayer ? world.difficulty : "standard",
      {
        interestServiceBillions: fiscal.interestServiceBillions,
        ...(aiStabilizationPlan[id] === true ? { stabilizationPlanActive: true } : {}),
      },
    );
    const journal = stepJournal(crises.country, config);

    const hasRegionsForCountry = hasRegionsByCountry[id] === true;
    const hasDiscreteForCountry = hasDiscreteByCountry[id] === true;
    const hasCabinetV2ForCountry = hasCabinetV2ByCountry[id] === true;
    finalCountries[id] = {
      ...journal.country,
      ...(hasRegionsForCountry ? { regions: regionsByCountry[id] ?? [] } : {}),
      ...(hasDiscreteForCountry ? { discretePolicies: discreteForCountry } : {}),
      ...(activePoliticsV2 !== undefined ? { politicsV2: activePoliticsV2 } : {}),
      ...(hasCabinetV2ForCountry ? { cabinetV2: cabinetV2ByCountry[id] ?? {} } : {}),
    };

    const approvalAfterPolitics = approvalMetrics.reduce((merged, metric) =>
      mergeCrisisMetric(merged, metric, politicsRange),
    );
    const stabilityAfterPolitics = stabilityMetrics.reduce((merged, metric) =>
      mergeCrisisMetric(merged, metric, politicsRange),
    );
    const gdpMetrics = [
      stage.economy.gdpMetric,
      ...(regimeResult !== undefined ? [regimeResult.metrics.gdp] : []),
    ];
    const gdpAfterRegime = gdpMetrics.reduce((merged, metric) => mergeCrisisMetric(merged, metric));
    const investmentMetrics = [
      stage.investmentClimate,
      ...(regimeResult !== undefined ? [regimeResult.metrics.investmentClimate] : []),
    ];
    const investmentAfterRegime = investmentMetrics.reduce((merged, metric) =>
      mergeCrisisMetric(merged, metric, [
        config.investmentClimate.minIndex,
        config.investmentClimate.maxIndex,
      ]),
    );
    const securityAfterRegime =
      regimeResult !== undefined
        ? mergeCrisisMetric(security.securityMetric, regimeResult.metrics.securityIndex, [
            config.security.minIndex,
            config.security.maxIndex,
          ])
        : security.securityMetric;
    const stabilityWithRegime =
      regimeResult !== undefined
        ? mergeCrisisMetric(stabilityAfterPolitics, regimeResult.metrics.socialStability, politicsRange)
        : stabilityAfterPolitics;

    countryReports[id] = {
      gdp: mergeCrisisMetric(gdpAfterRegime, crises.metrics.gdp),
      inflationRate: inflationMetric,
      unemploymentRate: stage.labor.unemploymentMetric,
      informalityRate: stage.labor.informalityMetric,
      debtToGdpRatio: mergeCrisisMetric(
        fiscal.debtToGdpRatioMetric,
        crises.metrics.debtToGdpRatio,
      ),
      investmentClimate: mergeCrisisMetric(
        investmentAfterRegime,
        crises.metrics.investmentClimate,
        [config.investmentClimate.minIndex, config.investmentClimate.maxIndex],
      ),
      governmentApproval: mergeCrisisMetric(
        approvalAfterPolitics,
        crises.metrics.governmentApproval,
        politicsRange,
      ),
      socialStability: mergeCrisisMetric(
        stabilityWithRegime,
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
      securityIndex: securityAfterRegime,
      crisisAlerts: crises.alerts,
      newlyCompletedJournalIds: [
        ...journal.newlyCompletedEntries.map((entry) => entry.id),
        ...(megaprojectCompletedJournalIds[id] ?? []),
      ],
    };
  }

  // 6. Tecnología híbrida, dominio Ciber y Diplomacia (Capa 2).
  const layer2ScheduledEvents: ScheduledChainEvent[] = [];
  for (const id of events.world.countryOrder) {
    const country = finalCountries[id];
    const currentTech = techByCountry[id];
    if (country === undefined || currentTech === undefined) continue;
    const politicsState = politicsV2ByCountry[id];
    const impact = resourceImpactByCountry[id];
    const techResult = stepTechnology(
      country,
      currentTech,
      {
        tick: world.tick,
        isAi: id !== playerCountryId,
        catalog: techCatalog,
        uniqueCatalog: uniqueMegaprojectCatalog,
        ...(country.regions !== undefined ? { regions: country.regions } : {}),
        ...(country.discretePolicies !== undefined
          ? { discretePolicies: country.discretePolicies }
          : {}),
        ...(politicsState !== undefined
          ? { enactedLaws: politicsState.enactedLaws, regimeType: politicsState.regimeType }
          : {}),
        ...(country.cabinetV2 !== undefined ? { cabinetV2: country.cabinetV2 } : {}),
        unlockedTechIds: currentTech.unlockedTechIds,
        ...(impact !== undefined
          ? { strategicResourceConditions: impact.resourceConditions }
          : {}),
      },
      v2Rng,
      config,
    );
    techByCountry[id] = techResult.techState;
    finalCountries[id] = {
      ...country,
      unlockedTechIds: techResult.techState.unlockedTechIds,
    };
    if (id === playerCountryId) layer2InboxMessages.push(...techResult.inboxNotifications);
    for (const eventId of techResult.triggeredEventIds) {
      const event = options.dynamicEventCatalog?.events.find(
        (candidate) => candidate.id === eventId,
      );
      if (event === undefined) continue;
      const alreadyScheduled = layer2ScheduledEvents.some(
        (scheduled) => scheduled.eventId === eventId && scheduled.countryId === id,
      );
      if (alreadyScheduled) continue;
      layer2ScheduledEvents.push({
        eventId,
        countryId: id,
        triggerTick: world.tick + 1,
        chainId: event.chainId ?? event.id,
      });
    }
  }

  const cyberResult = stepCyber(
    { ...events.world, countries: finalCountries },
    cyberState,
    diplomacyState,
    { catalog: techCatalog },
    v2Rng,
    config,
  );
  cyberState = cyberResult.cyberState;
  diplomacyState = cyberResult.diplomacyState;
  for (const [attackerId, bonuses] of Object.entries(cyberResult.espionageBonusesByCountry)) {
    const attackerTech = techByCountry[attackerId];
    if (attackerTech === undefined) continue;
    const merged: Record<string, number> = { ...(attackerTech.espionageBonusByTechId ?? {}) };
    for (const [techId, bonus] of Object.entries(bonuses)) {
      merged[techId] = (merged[techId] ?? 0) + bonus;
    }
    techByCountry[attackerId] = { ...attackerTech, espionageBonusByTechId: merged };
  }
  for (const id of events.world.countryOrder) {
    const country = finalCountries[id];
    if (country === undefined) continue;
    const delayWeeks = cyberResult.megaprojectDelayByCountry[id] ?? 0;
    if (country.regions !== undefined) {
      const updatedRegions = country.regions.map((region) => {
        const orderDelta = cyberResult.regionOrderDeltaByRegion[region.id] ?? 0;
        const megaprojects = region.megaprojects.map((project) => {
          let next = project;
          if (delayWeeks > 0 && project.phase !== "completed") {
            next = { ...next, totalWeeks: next.totalWeeks + Math.ceil(delayWeeks) };
          }
          const penalty =
            cyberResult.megaprojectProgressPenaltyByInstance[project.instanceId] ?? 0;
          if (penalty > 0) {
            next = { ...next, progressPct: clamp(next.progressPct - penalty, 0, 100) };
          }
          return next;
        });
        return orderDelta === 0 && megaprojects.every((project, index) => project === region.megaprojects[index])
          ? region
          : {
              ...region,
              regionalOrder: clamp(region.regionalOrder + orderDelta, 0, 100),
              megaprojects,
            };
      });
      finalCountries[id] = { ...country, regions: updatedRegions };
    }
    const effect = cyberResult.politicalEffectsByCountry[id];
    if (effect !== undefined) {
      const report = countryReports[id];
      const politicsRange = [config.politics.minIndex, config.politics.maxIndex] as const;
      let updatedCountry = finalCountries[id] ?? country;
      if (effect.governmentApprovalDelta !== 0) {
        const delta = applyPoliticsDelta(
          updatedCountry,
          "governmentApproval",
          effect.governmentApprovalDelta,
          "cyber_destabilization_approval",
          "Desestabilización política cibernética",
          config,
        );
        updatedCountry = delta.country;
        if (delta.metric !== undefined && report !== undefined) {
          report.governmentApproval = mergeCrisisMetric(
            report.governmentApproval,
            delta.metric,
            politicsRange,
          );
        }
      }
      if (effect.socialStabilityDelta !== 0) {
        const delta = applyPoliticsDelta(
          updatedCountry,
          "socialStability",
          effect.socialStabilityDelta,
          "cyber_destabilization_stability",
          "Desestabilización política cibernética",
          config,
        );
        updatedCountry = delta.country;
        if (delta.metric !== undefined && report !== undefined) {
          report.socialStability = mergeCrisisMetric(
            report.socialStability,
            delta.metric,
            politicsRange,
          );
        }
      }
      finalCountries[id] = updatedCountry;
    }
  }
  if (playerCountryId !== undefined) {
    for (const notification of cyberResult.inboxNotifications) {
      if (
        notification.id.endsWith(`_attacker_${playerCountryId}`) ||
        notification.id.endsWith(`_target_${playerCountryId}`)
      ) {
        layer2InboxMessages.push(notification);
      }
    }
  }

  const diplomacyStep = stepDiplomacy(
    { ...events.world, countries: finalCountries },
    diplomacyState,
    strategicResourcesState,
    { diplomaticAffinityByPair },
    config,
  );
  diplomacyState = diplomacyStep.diplomacyState;
  strategicResourcesState = diplomacyStep.strategicResourcesState;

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
      {
        ...postTradeWorld,
        countries: finalCountries,
        scheduledChainEvents: [
          ...postTradeWorld.scheduledChainEvents,
          ...layer2ScheduledEvents,
        ],
      },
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

  const defeatWindow = getCrisisDefeatWindow(
    config,
    playerCountryId === undefined ? "standard" : world.difficulty,
  );
  const playerFinalCountry =
    playerCountryId === undefined ? undefined : finalCountries[playerCountryId];
  const rawAcuteDefeat =
    playerFinalCountry === undefined
      ? undefined
      : evaluateAcuteCrisisDefeat(
          playerFinalCountry.crises,
          nextTick,
          config,
          world.difficulty,
        );
  const acuteDefeat =
    rawAcuteDefeat !== undefined &&
    (rawAcuteDefeat.crisisType === "debt" || rawAcuteDefeat.crisisType === "social")
      ? rawAcuteDefeat
      : undefined;
  const civilWarDefeat =
    playerCountryId === undefined ? undefined : civilWarDefeatByCountry[playerCountryId];
  const defeatOutcome = civilWarDefeat ?? acuteDefeat;
  const milestoneTick = world.milestoneTick ?? config.gameStatus.milestoneTicks;
  const endTick = world.endTick ?? DEFAULT_END_TICK;
  const gameStatus = resolveGameStatus(
    previousGameStatus,
    playerFinalCountry,
    defeatWindow.activationWeeks,
    defeatWindow.defeatWeeks,
    milestoneTick,
    endTick,
    nextTick,
    defeatOutcome,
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

  const finalDiscretePolicies: Record<CountryId, DiscretePoliciesState> = {};
  const finalPoliticsV2: Record<CountryId, PoliticsV2State> = {};
  const finalCabinetV2: Record<CountryId, CabinetStateV2> = {};
  for (const id of world.countryOrder) {
    if (hasDiscreteByCountry[id] === true) {
      finalDiscretePolicies[id] = discreteByCountry[id] ?? createInitialDiscretePolicies();
    }
    const politics = politicsV2ByCountry[id];
    if (hasPoliticsV2ByCountry[id] === true && politics !== undefined) {
      finalPoliticsV2[id] = politics;
    }
    if (hasCabinetV2ByCountry[id] === true) {
      finalCabinetV2[id] = cabinetV2ByCountry[id] ?? {};
    }
  }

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
    milestoneTick,
    endTick,
    ...(hasDiscreteByCountry !== undefined
      ? { discretePolicies: finalDiscretePolicies }
      : {}),
    politicsV2: finalPoliticsV2,
    cabinetV2: finalCabinetV2,
    technology: techByCountry,
    strategicResources: strategicResourcesState,
    diplomacy: diplomacyState,
    cyber: cyberState,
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
    interactiveResolved,
    playerCountryId,
    ...(options.newsTemplates !== undefined ? { newsTemplates: options.newsTemplates } : {}),
    config,
  });

  const combinedInbox = [
    ...inbox.inbox,
    ...cabinetMemos,
    ...v2InboxMessages,
    ...extraInboxMessages,
    ...layer2InboxMessages,
  ];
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
