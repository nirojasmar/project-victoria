import {
  RAW_COUNTRY_PROFILES,
  RAW_DYNAMIC_EVENTS,
  RAW_EVENTS_2000_ERA1,
  RAW_EVENTS_2022_2026,
  RAW_NEWS_TEMPLATES,
} from "@victoria/data";
import {
  applyCabinetAction,
  applyCyberAction,
  applyDiplomaticAction,
  applyDiscretePolicyPatch,
  applyLegislativeAction,
  appointMinisterV2,
  createDefaultTechCatalog,
  createDefaultUniqueMegaprojectCatalog,
  createInitialCountryTechnologyState,
  createInitialCyberState,
  createInitialDiplomacyState,
  createInitialStrategicResourcesState,
  CyberActionSchema,
  DiplomaticActionSchema,
  selectTechForBranch,
  startUniqueMegaproject,
  TechBranchSchema,
  bribeForReform,
  BudgetBlockIdSchema,
  BudgetLevelSchema,
  cancelMegaproject,
  clamp,
  consolidateAutocracy,
  CountryProfileSchema,
  createDefaultMacroReformCatalog,
  createDefaultMegaprojectCatalog,
  createDefaultMinistersPool,
  createDefaultReformCatalog,
  dismissMinisterV2,
  DiscretePolicyPatchSchema,
  DynamicEventCatalogSchema,
  isCabinetPortfolioId,
  MegaprojectIdSchema,
  NewsTemplateCatalogSchema,
  offerReformConcession,
  restoreDemocracy,
  setMinisterDelegationV2,
  setMinisterMandateV2,
  startMacroReform,
  startMegaproject,
  stepInteractiveEvents,
  withdrawMacroReform,
  WorldEventCatalogSchema,
  appendWorldHistoryPoint,
  createInitialWorldState,
  createRng,
  createWorldHistorySeries,
  DEFAULT_DIFFICULTY,
  DEFAULT_ENACTED_LAWS,
  ENGINE_CONFIG,
  isCabinetAction,
  isDifficultyLevel,
  isLegislativeAction,
  markInboxMessageRead,
  mergeActiveTemporaryModifiers,
  restoreRng,
  computeCabinetPassives,
  stepWorld,
  type ActiveTemporaryModifier,
  type CabinetPortfolioId,
  type CabinetStateV2,
  type DiscretePoliciesState,
  type DynamicEventCatalog,
  type NewsTemplateCatalog,
  type PoliticsV2State,
  type Rng,
  type WorldDecisions,
  type WorldEventCatalog,
  type WorldHistorySeries,
  type WorldMonthlyReport,
  type WorldState,
} from "@victoria/engine";
import { isCausalLog, isWorldState } from "../persistence/saveSchema";
import {
  CAUSAL_LOG_MONTHS,
  isSimulationRequest,
  type AppointMinisterPayload,
  type ApplyCabinetActionPayload,
  type ApplyDiscretePolicyPayload,
  type ApplyCyberActionPayload,
  type ApplyDiplomaticActionPayload,
  type ApplyLegislativeActionPayload,
  type CancelMegaprojectPayload,
  type DismissMinisterPayload,
  type InitWorldPayload,
  type MarkInboxReadPayload,
  type ReformActionPayload,
  type ResolveEventPayload,
  type SelectTechPayload,
  type SetMinisterDelegationPayload,
  type SetMinisterMandatePayload,
  type SimulationErrorCode,
  type SimulationRequest,
  type SimulationResponse,
  type SimulationSavePayload,
  type SimulationStatePayload,
  type StartMegaprojectPayload,
  type StartReformPayload,
  type StartUniqueMegaprojectPayload,
  type StepMonthsPayload,
  type StepWeeksPayload,
} from "./protocol";

/** Perfiles validados una sola vez al cargar el módulo del worker. */
const COUNTRY_PROFILES = Object.freeze(
  RAW_COUNTRY_PROFILES.map((profile) => CountryProfileSchema.parse(profile)),
);

/** Catálogo histórico validado una sola vez al cargar el módulo del worker. */
const EVENT_CATALOG: WorldEventCatalog = WorldEventCatalogSchema.parse(RAW_EVENTS_2022_2026);

/** Eventos interactivos y plantillas del Buzón, validados una sola vez. */
const DYNAMIC_EVENT_CATALOG: DynamicEventCatalog = DynamicEventCatalogSchema.parse({
  description: RAW_DYNAMIC_EVENTS.description,
  events: [...RAW_DYNAMIC_EVENTS.events, ...RAW_EVENTS_2000_ERA1.events],
});
const NEWS_TEMPLATE_CATALOG: NewsTemplateCatalog =
  NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES);
const REFORM_CATALOG = createDefaultReformCatalog();
const TECH_CATALOG = createDefaultTechCatalog();
const UNIQUE_MEGAPROJECT_CATALOG = createDefaultUniqueMegaprojectCatalog();
const MEGAPROJECT_CATALOG = createDefaultMegaprojectCatalog();
const MINISTERS_POOL = createDefaultMinistersPool();
const PROFILE_BY_ID = new Map(COUNTRY_PROFILES.map((profile) => [profile.id, profile]));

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
      return delta === 0
        ? party
        : { ...party, affinity: clamp(party.affinity + delta, 0, 100) };
    }),
  };
}

function applyFiscalCost(country: WorldState["countries"][string], cost: number) {
  if (!(cost > 0)) return country;
  const newDebt = Math.max(0, country.fiscal.debtBillionsUsd + cost);
  const gdp = country.economy.gdpBillionsUsd;
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      debtBillionsUsd: newDebt,
      debtToGdpRatio: gdp > 0 ? newDebt / gdp : country.fiscal.debtToGdpRatio,
    },
    lastFiscalBalanceBillions: country.lastFiscalBalanceBillions - cost,
  };
}

function applyIndexDelta(
  country: WorldState["countries"][string],
  field: "governmentApproval" | "socialStability",
  delta: number,
) {
  if (delta === 0) return country;
  const range = [ENGINE_CONFIG.politics.minIndex, ENGINE_CONFIG.politics.maxIndex] as const;
  return {
    ...country,
    politics: {
      ...country.politics,
      [field]: clamp(country.politics[field] + delta, range[0], range[1]),
    },
  };
}

/** Error controlado que el worker traduce a una respuesta `ERROR`. */
export class SimulationSessionError extends Error {
  constructor(
    readonly code: SimulationErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SimulationSessionError";
  }
}

interface ActiveSimulation {
  world: WorldState;
  history: WorldHistorySeries;
  rng: Rng;
  causalLog: WorldMonthlyReport[];
  lastReport: WorldMonthlyReport | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(message: string): SimulationSessionError {
  return new SimulationSessionError("INVALID_REQUEST", message);
}

function assertValidActionArray(
  value: unknown,
  label: string,
  isValid: (candidate: unknown) => boolean,
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    throw invalid(`${label} debe ser un arreglo`);
  }
  value.forEach((action, index) => {
    if (!isValid(action)) {
      throw invalid(`${label}[${index}] no es una acción válida`);
    }
  });
}

function loadFailed(message: string): SimulationSessionError {
  return new SimulationSessionError("LOAD_FAILED", message);
}

function toStatePayload(active: ActiveSimulation): SimulationStatePayload {
  return {
    world: active.world,
    history: active.history,
    lastReport: active.lastReport,
    causalLog: active.causalLog,
  };
}

/**
 * Claves de las series globales y por país que deben existir en un guardado.
 * Deben coincidir con `createWorldHistorySeries` y `createHistorySeries`.
 */
const GLOBAL_HISTORY_KEYS = [
  "worldGdp",
  "worldInflation",
  "worldTrade",
  "oilPriceIndex",
  "riskFreeRate",
] as const;

const COUNTRY_HISTORY_KEYS = [
  "ticks",
  "dates",
  "gdp",
  "inflation",
  "unemployment",
  "informality",
  "debtToGdp",
  "bondYield",
  "energyInfra",
  "transportInfra",
  "telecomInfra",
  "investmentClimate",
  "approval",
  "stability",
] as const;

const SECTOR_HISTORY_KEYS = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
] as const;

/**
 * Valida la estructura de un guardado antes de reemplazar el estado activo.
 *
 * Reutiliza `isWorldState` para exigir los mismos campos obligatorios que
 * `SaveGameSchema`, incluidos los añadidos en la versión 0.2.0.
 */
function assertValidSave(payload: SimulationSavePayload): void {
  const { world, history, causalLog, rngState } = payload;

  if (!isWorldState(world)) {
    throw loadFailed("Guardado inválido: world incompleto");
  }

  if (
    !isRecord(history) ||
    !Array.isArray(history.ticks) ||
    !Array.isArray(history.dates) ||
    !isRecord(history.global) ||
    !isRecord(history.countries) ||
    history.ticks.length !== world.tick + 1 ||
    history.dates.length !== history.ticks.length ||
    history.ticks[history.ticks.length - 1] !== world.tick
  ) {
    throw loadFailed("Guardado inválido: history no coincide con el tick del mundo");
  }

  const expectedPoints = history.ticks.length;
  for (const key of GLOBAL_HISTORY_KEYS) {
    const series = history.global[key];
    if (!Array.isArray(series) || series.length !== expectedPoints) {
      throw loadFailed(`Guardado inválido: serie global "${key}" incompleta`);
    }
  }
  for (const id of world.countryOrder) {
    const series = history.countries[id];
    if (!isRecord(series)) {
      throw loadFailed(`Guardado inválido: falta el historial del país "${id}"`);
    }
    for (const key of COUNTRY_HISTORY_KEYS) {
      const values = series[key];
      if (!Array.isArray(values) || values.length !== expectedPoints) {
        throw loadFailed(`Guardado inválido: serie "${key}" incompleta para "${id}"`);
      }
    }
    const sectorGdp = series.sectorGdp;
    if (!isRecord(sectorGdp)) {
      throw loadFailed(`Guardado inválido: falta el PIB sectorial de "${id}"`);
    }
    for (const key of SECTOR_HISTORY_KEYS) {
      const values = sectorGdp[key];
      if (!Array.isArray(values) || values.length !== expectedPoints) {
        throw loadFailed(`Guardado inválido: sector "${key}" incompleto para "${id}"`);
      }
    }
  }

  if (!isCausalLog(causalLog)) {
    throw loadFailed("Guardado inválido: causalLog contiene informes malformados");
  }

  if (!isRecord(rngState)) {
    throw loadFailed("Guardado inválido: rngState ausente");
  }
}

/**
 * Núcleo síncrono de la simulación: mantiene el estado en memoria y expone
 * operaciones puras sobre él. Lo comparten el Web Worker real y el transporte
 * en memoria para garantizar paridad exacta.
 */
export class SimulationSession {
  private active: ActiveSimulation | null = null;

  private requireActive(): ActiveSimulation {
    if (!this.active) {
      throw new SimulationSessionError(
        "NOT_INITIALIZED",
        "La simulación no está inicializada; envía INIT_WORLD primero",
      );
    }
    return this.active;
  }

  initWorld(payload: InitWorldPayload): SimulationStatePayload {
    if (!isRecord(payload)) {
      throw invalid("INIT_WORLD requiere un payload");
    }
    const { seed, mode, playerCountryId, difficulty } = payload;
    if (typeof seed !== "string" && !(typeof seed === "number" && Number.isFinite(seed))) {
      throw invalid("INIT_WORLD.seed debe ser texto o número finito");
    }
    if (mode !== "sandbox" && mode !== "historical_2022") {
      throw invalid(`INIT_WORLD.mode desconocido: "${String(mode)}"`);
    }
    if (typeof playerCountryId !== "string" || playerCountryId.length === 0) {
      throw invalid("INIT_WORLD.playerCountryId es obligatorio");
    }
    if (difficulty !== undefined && !isDifficultyLevel(difficulty)) {
      throw invalid(`INIT_WORLD.difficulty desconocida: "${String(difficulty)}"`);
    }

    const world = createInitialWorldState(COUNTRY_PROFILES, {
      mode,
      playerCountryId,
      difficulty: difficulty ?? DEFAULT_DIFFICULTY,
    });
    const country = world.countries[playerCountryId];
    if (!country) {
      throw invalid(`INIT_WORLD: país desconocido "${playerCountryId}"`);
    }
    if (!country.playable) {
      throw invalid(`INIT_WORLD: "${playerCountryId}" no es jugable`);
    }

    const history = createWorldHistorySeries(world.countryOrder);
    appendWorldHistoryPoint(history, world);

    this.active = {
      world,
      history,
      rng: createRng(seed),
      causalLog: [],
      lastReport: null,
    };
    return toStatePayload(this.active);
  }

  stepMonths(payload: StepMonthsPayload): SimulationStatePayload {
    return this.stepAdvance(payload, "STEP_MONTHS");
  }

  stepWeeks(payload: StepWeeksPayload): SimulationStatePayload {
    return this.stepAdvance(payload, "STEP_WEEKS");
  }

  private stepAdvance(payload: StepMonthsPayload, label: string): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || !Number.isInteger(payload.count) || payload.count <= 0) {
      throw invalid(`${label}.count debe ser un entero ≥ 1`);
    }
    if (payload.playerDecisions !== undefined && !isRecord(payload.playerDecisions)) {
      throw invalid(`${label}.playerDecisions debe ser un objeto`);
    }
    if (
      payload.eventChoices !== undefined &&
      (!isRecord(payload.eventChoices) ||
        Object.values(payload.eventChoices).some((value) => typeof value !== "string"))
    ) {
      throw invalid(`${label}.eventChoices debe ser un objeto de textos`);
    }

    const playerDecisions = payload.playerDecisions ?? {};
    for (const [countryId, decision] of Object.entries(playerDecisions)) {
      if (!isRecord(decision)) {
        throw invalid(`${label}.playerDecisions.${countryId} debe ser un objeto`);
      }
      assertValidActionArray(
        decision.cabinetActions,
        `${label}.playerDecisions.${countryId}.cabinetActions`,
        isCabinetAction,
      );
      assertValidActionArray(
        decision.legislativeActions,
        `${label}.playerDecisions.${countryId}.legislativeActions`,
        isLegislativeAction,
      );
    }
    // El parche de política solo se aplica en el primer mes: en los meses
    // siguientes el jugador conserva el control (la IA no actúa) sin repetir
    // decisiones que `applyPolicies` volvería a reescalar mes tras mes.
    const holdDecisions: WorldDecisions = {};
    for (const id of Object.keys(playerDecisions)) {
      holdDecisions[id] = {};
    }
    for (let index = 0; index < payload.count; index += 1) {
      const result = stepWorld(
        active.world,
        index === 0 ? playerDecisions : holdDecisions,
        active.rng,
        {
          eventCatalog: EVENT_CATALOG,
          dynamicEventCatalog: DYNAMIC_EVENT_CATALOG,
          newsTemplates: NEWS_TEMPLATE_CATALOG,
          playerCountryId: active.world.playerCountryId,
          eventChoices: index === 0 ? payload.eventChoices : undefined,
        },
      );
      // Se confirma cada mes completo: un fallo del motor deja el estado en el
      // último mes cerrado, nunca a medio actualizar.
      appendWorldHistoryPoint(active.history, result.world);
      active.world = result.world;
      active.lastReport = result.report;
      active.causalLog.push(result.report);
    }
    active.causalLog = active.causalLog.slice(-CAUSAL_LOG_MONTHS);

    return toStatePayload(active);
  }

  loadSave(payload: SimulationSavePayload): SimulationStatePayload {
    if (!isRecord(payload)) {
      throw loadFailed("LOAD_SAVE requiere un payload");
    }
    assertValidSave(payload);

    let rng: Rng;
    try {
      rng = restoreRng(payload.rngState);
    } catch (error) {
      const message = error instanceof Error ? error.message : "rngState inválido";
      throw loadFailed(`Guardado inválido: ${message}`);
    }

    const causalLog = payload.causalLog.slice(-CAUSAL_LOG_MONTHS);
    this.active = {
      world: payload.world,
      history: payload.history,
      rng,
      causalLog,
      lastReport: causalLog.at(-1) ?? null,
    };
    return toStatePayload(this.active);
  }

  markInboxRead(payload: MarkInboxReadPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || typeof payload.messageId !== "string" || payload.messageId.length === 0) {
      throw invalid("MARK_INBOX_READ.messageId es obligatorio");
    }
    active.world = {
      ...active.world,
      inbox: markInboxMessageRead(active.world.inbox, payload.messageId),
    };
    return toStatePayload(active);
  }

  applyLegislativeAction(payload: ApplyLegislativeActionPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || !isRecord(payload.action) || typeof payload.action.type !== "string") {
      throw invalid("APPLY_LEGISLATIVE_ACTION requiere una acción válida");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    const parliament = countryId !== undefined ? active.world.parliament?.[countryId] : undefined;
    if (countryId === undefined || country === undefined || parliament === undefined) {
      throw invalid("No hay país jugador con parlamento inicializado");
    }
    const cabinet = active.world.cabinet?.[countryId] ?? {};
    const cabinetIntegrity = computeCabinetPassives(cabinet).averageIntegrity.value;
    const result = applyLegislativeAction(
      country,
      parliament,
      active.world.activeBill?.[countryId],
      payload.action,
      { catalog: REFORM_CATALOG, cabinetIntegrity },
    );
    if (!result.applied) {
      throw invalid(`Acción legislativa rechazada: ${result.reason ?? "desconocida"}`);
    }
    let nextCountry = result.country;
    let temporaryModifiers: ActiveTemporaryModifier[] = [];
    if (result.concession !== undefined) {
      const { concession } = result;
      const modifier = concession.modifier;
      temporaryModifiers = [
        {
          instanceId: `concession:${countryId}:${active.world.tick}:${concession.factionId}`,
          countryId,
          modifierId: modifier.id,
          expiresTick: active.world.tick + concession.durationWeeks,
          modifier,
        },
      ];
      const remaining = nextCountry.structuralModifiers.filter((entry) => entry.id !== modifier.id);
      nextCountry = { ...nextCountry, structuralModifiers: [...remaining, modifier] };
    }
    if (result.bribeCostBillionsUsd !== undefined && result.bribeCostBillionsUsd > 0) {
      const cost = result.bribeCostBillionsUsd;
      const newDebt = Math.max(0, nextCountry.fiscal.debtBillionsUsd + cost);
      const gdp = nextCountry.economy.gdpBillionsUsd;
      nextCountry = {
        ...nextCountry,
        fiscal: {
          ...nextCountry.fiscal,
          debtBillionsUsd: newDebt,
          debtToGdpRatio: gdp > 0 ? newDebt / gdp : nextCountry.fiscal.debtToGdpRatio,
        },
        lastFiscalBalanceBillions: nextCountry.lastFiscalBalanceBillions - cost,
      };
    }
    const nextActiveBill = { ...(active.world.activeBill ?? {}) };
    if (result.activeBill !== undefined) {
      nextActiveBill[countryId] = result.activeBill;
    } else {
      delete nextActiveBill[countryId];
    }
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
      parliament: { ...(active.world.parliament ?? {}), [countryId]: result.parliament },
      activeBill: nextActiveBill,
      activeTemporaryModifiers: mergeActiveTemporaryModifiers(
        active.world.activeTemporaryModifiers,
        temporaryModifiers,
      ),
    };
    return toStatePayload(active);
  }

  applyCabinetAction(payload: ApplyCabinetActionPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || !isRecord(payload.action) || typeof payload.action.type !== "string") {
      throw invalid("APPLY_CABINET_ACTION requiere una acción válida");
    }
    const countryId = active.world.playerCountryId;
    if (countryId === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const cabinet = active.world.cabinet?.[countryId] ?? {};
    const result = applyCabinetAction(cabinet, payload.action, { pool: MINISTERS_POOL });
    if (!result.applied) {
      throw invalid(`Acción de gabinete rechazada: ${result.reason ?? "desconocida"}`);
    }
    active.world = {
      ...active.world,
      cabinet: { ...(active.world.cabinet ?? {}), [countryId]: result.cabinet },
    };
    return toStatePayload(active);
  }

  applyDiscretePolicy(payload: ApplyDiscretePolicyPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload)) throw invalid("APPLY_DISCRETE_POLICY requiere un payload");
    const parsed = DiscretePolicyPatchSchema.safeParse(payload.patch);
    if (!parsed.success) throw invalid("APPLY_DISCRETE_POLICY.patch no es un parche válido");
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    const discrete =
      countryId !== undefined
        ? active.world.discretePolicies?.[countryId] ?? country?.discretePolicies
        : undefined;
    if (countryId === undefined || country === undefined || discrete === undefined) {
      throw invalid("No hay país jugador con palancas discretas inicializadas");
    }
    const politics = active.world.politicsV2?.[countryId] ?? country.politicsV2;
    const enacted = politics?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
    const result = applyDiscretePolicyPatch(
      country,
      discrete,
      enacted,
      parsed.data,
      {
        tick: active.world.tick,
        ...(politics !== undefined ? { parties: politics.parties } : {}),
      },
      ENGINE_CONFIG,
    );
    if (result.appliedLevers.length === 0) {
      const detail = result.blockedLevers
        .map((entry) => `${entry.lever}:${entry.reason}`)
        .join(", ");
      throw invalid(`Cambio de política rechazado: ${detail || "sin cambios"}`);
    }
    let nextCountry = applyIndexDelta(
      country,
      "governmentApproval",
      result.approvalImmediateDelta,
    );
    let nextPolitics = politics;
    if (politics !== undefined && result.partyAffinityDeltas.length > 0) {
      nextPolitics = applyPartyAffinityDeltas(politics, result.partyAffinityDeltas);
    }
    nextCountry = {
      ...nextCountry,
      economy: { ...nextCountry.economy, centralBankRate: result.resolved.centralBankRate },
      fiscal: {
        ...nextCountry.fiscal,
        taxRates: { ...result.resolved.taxRates },
        budgetPctGdp: { ...result.resolved.budgetPctGdp },
      },
      trade: { ...nextCountry.trade, avgTariffRate: result.resolved.avgTariffRate },
      discretePolicies: result.state,
      ...(nextPolitics !== undefined ? { politicsV2: nextPolitics } : {}),
    };
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
      eventFlags: {
        ...active.world.eventFlags,
        [countryId]: (active.world.eventFlags[countryId] ?? []).filter(
          (flag) => !flag.startsWith("legacy_override:"),
        ),
      },
      discretePolicies: {
        ...(active.world.discretePolicies ?? {}),
        [countryId]: result.state,
      },
      ...(nextPolitics !== undefined
        ? {
            politicsV2: {
              ...(active.world.politicsV2 ?? {}),
              [countryId]: nextPolitics,
            },
          }
        : {}),
    };
    return toStatePayload(active);
  }

  startMegaproject(payload: StartMegaprojectPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      typeof payload.regionId !== "string" ||
      payload.regionId.length === 0 ||
      !MegaprojectIdSchema.safeParse(payload.definitionId).success
    ) {
      throw invalid("START_MEGAPROJECT requiere regionId y definitionId válidos");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined || country.regions === undefined) {
      throw invalid("No hay país jugador con regiones inicializadas");
    }
    const discrete =
      active.world.discretePolicies?.[countryId] ?? country.discretePolicies;
    const enacted = (active.world.politicsV2?.[countryId] ?? country.politicsV2)?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
    const result = startMegaproject(
      country,
      country.regions,
      { regionId: payload.regionId, definitionId: payload.definitionId },
      {
        tick: active.world.tick,
        ...(discrete !== undefined ? { discretePolicies: discrete } : {}),
        enactedLaws: enacted,
        catalog: createDefaultMegaprojectCatalog(),
      },
      ENGINE_CONFIG,
    );
    if (!result.ok) throw invalid(`Megaproyecto rechazado: ${result.message}`);
    const nextCountry = applyFiscalCost(
      { ...country, regions: result.regions },
      result.upfrontCostBillions,
    );
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
    };
    return toStatePayload(active);
  }

  cancelMegaproject(payload: CancelMegaprojectPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      typeof payload.regionId !== "string" ||
      payload.regionId.length === 0 ||
      typeof payload.instanceId !== "string" ||
      payload.instanceId.length === 0
    ) {
      throw invalid("CANCEL_MEGAPROJECT requiere regionId e instanceId");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined || country.regions === undefined) {
      throw invalid("No hay país jugador con regiones inicializadas");
    }
    const region = country.regions.find((candidate) => candidate.id === payload.regionId);
    if (region === undefined) throw invalid(`Región desconocida: "${payload.regionId}"`);
    const result = cancelMegaproject(country.regions, payload.instanceId, ENGINE_CONFIG);
    if (!result.cancelled) throw invalid(`No se pudo cancelar el megaproyecto "${payload.instanceId}"`);
    const nextCountry = applyIndexDelta(
      { ...country, regions: result.regions },
      "governmentApproval",
      -result.approvalPenalty,
    );
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
    };
    return toStatePayload(active);
  }

  selectTech(payload: SelectTechPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      !TechBranchSchema.safeParse(payload.branch).success ||
      typeof payload.techId !== "string" ||
      payload.techId.length === 0
    ) {
      throw invalid("SELECT_TECH requiere branch y techId válidos");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const currentTech =
      active.world.technology?.[countryId] ??
      createInitialCountryTechnologyState(country, createRng(`session-tech:${countryId}`), {
        catalog: TECH_CATALOG,
      });
    const result = selectTechForBranch(
      currentTech,
      payload.branch,
      payload.techId,
      TECH_CATALOG,
    );
    if (!result.ok) throw invalid(`Tecnología rechazada: ${result.message}`);
    active.world = {
      ...active.world,
      technology: { ...(active.world.technology ?? {}), [countryId]: result.techState },
      countries: {
        ...active.world.countries,
        [countryId]: { ...country, unlockedTechIds: result.techState.unlockedTechIds },
      },
    };
    return toStatePayload(active);
  }

  startUniqueMegaproject(payload: StartUniqueMegaprojectPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      typeof payload.definitionId !== "string" ||
      payload.definitionId.length === 0 ||
      (payload.regionId !== undefined &&
        (typeof payload.regionId !== "string" || payload.regionId.length === 0))
    ) {
      throw invalid("START_UNIQUE_MEGAPROJECT requiere definitionId válido");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined || country.regions === undefined) {
      throw invalid("No hay país jugador con regiones inicializadas");
    }
    const discrete = active.world.discretePolicies?.[countryId] ?? country.discretePolicies;
    const enacted =
      (active.world.politicsV2?.[countryId] ?? country.politicsV2)?.enactedLaws ??
      DEFAULT_ENACTED_LAWS;
    const unlockedTechIds =
      active.world.technology?.[countryId]?.unlockedTechIds ?? country.unlockedTechIds ?? [];
    const result = startUniqueMegaproject(
      country,
      active.world,
      country.regions,
      {
        definitionId: payload.definitionId,
        ...(payload.regionId !== undefined ? { regionId: payload.regionId } : {}),
      },
      {
        tick: active.world.tick,
        ...(discrete !== undefined ? { discretePolicies: discrete } : {}),
        enactedLaws: enacted,
        catalog: MEGAPROJECT_CATALOG,
        uniqueCatalog: UNIQUE_MEGAPROJECT_CATALOG,
        unlockedTechIds,
      },
      ENGINE_CONFIG,
    );
    if (!result.ok) throw invalid(`Obra única rechazada: ${result.message}`);
    const nextCountry = applyFiscalCost(
      { ...result.country, regions: result.regions },
      result.upfrontCostBillions,
    );
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
    };
    return toStatePayload(active);
  }

  applyDiplomaticAction(payload: ApplyDiplomaticActionPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || !DiplomaticActionSchema.safeParse(payload.action).success) {
      throw invalid("APPLY_DIPLOMATIC_ACTION requiere una acción diplomática válida");
    }
    const countryId = active.world.playerCountryId;
    if (countryId === undefined || active.world.countries[countryId] === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const diplomacy = active.world.diplomacy ?? createInitialDiplomacyState(active.world, ENGINE_CONFIG);
    const strategic =
      active.world.strategicResources ??
      createInitialStrategicResourcesState(active.world, undefined, ENGINE_CONFIG);
    const result = applyDiplomaticAction(
      active.world,
      diplomacy,
      strategic,
      payload.action,
      active.world.tick,
      ENGINE_CONFIG,
    );
    if (!result.applied) {
      throw invalid(`Acción diplomática rechazada: ${result.reason ?? "no aplicable"}`);
    }
    active.world = {
      ...active.world,
      diplomacy: result.diplomacyState,
      strategicResources: result.strategicResourcesState,
    };
    return toStatePayload(active);
  }

  applyCyberAction(payload: ApplyCyberActionPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || !CyberActionSchema.safeParse(payload.action).success) {
      throw invalid("APPLY_CYBER_ACTION requiere una acción cibernética válida");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const techState =
      active.world.technology?.[countryId] ??
      createInitialCountryTechnologyState(country, createRng(`session-tech:${countryId}`), {
        catalog: TECH_CATALOG,
      });
    const unlockedCyberOps = [
      ...new Set(
        TECH_CATALOG.filter((tech) => techState.unlockedTechIds.includes(tech.id)).flatMap(
          (tech) => tech.unlocksCyberOps,
        ),
      ),
    ];
    const cyber =
      active.world.cyber ??
      createInitialCyberState(active.world, { catalog: TECH_CATALOG }, ENGINE_CONFIG);
    const result = applyCyberAction(
      active.world,
      cyber,
      payload.action,
      { catalog: TECH_CATALOG, unlockedCyberOps },
      active.world.tick,
      ENGINE_CONFIG,
    );
    if (!result.applied) {
      throw invalid(`Acción cibernética rechazada: ${result.reason ?? "no aplicable"}`);
    }
    active.world = { ...active.world, cyber: result.cyberState };
    return toStatePayload(active);
  }

  startReform(payload: StartReformPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || typeof payload.lawId !== "string" || payload.lawId.length === 0) {
      throw invalid("START_REFORM requiere lawId");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    const politics = countryId !== undefined
      ? active.world.politicsV2?.[countryId] ?? country?.politicsV2
      : undefined;
    if (countryId === undefined || country === undefined || politics === undefined) {
      throw invalid("No hay país jugador con política v2 inicializada");
    }
    const result = startMacroReform(
      politics,
      payload.lawId,
      active.world.tick,
      createDefaultMacroReformCatalog(),
      ENGINE_CONFIG,
    );
    if (!result.applied) {
      throw invalid(`Reforma rechazada: ${result.reason ?? "desconocida"}`);
    }
    this.commitPoliticsV2(active, countryId, result.politicsV2);
    return toStatePayload(active);
  }

  reformAction(payload: ReformActionPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || !isRecord(payload.action) || typeof payload.action.type !== "string") {
      throw invalid("REFORM_ACTION requiere una acción válida");
    }
    const action = payload.action;
    const countryId = active.world.playerCountryId;
    let country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    const politics = countryId !== undefined
      ? active.world.politicsV2?.[countryId] ?? country?.politicsV2
      : undefined;
    if (countryId === undefined || country === undefined || politics === undefined) {
      throw invalid("No hay país jugador con reforma macro disponible");
    }
    if (action.type === "concession") {
      if (
        typeof action.partyId !== "string" ||
        !BudgetBlockIdSchema.safeParse(action.budgetBlock).success ||
        !BudgetLevelSchema.safeParse(action.minBudgetLevel).success
      ) {
        throw invalid("REFORM_ACTION concesión malformada");
      }
      const result = offerReformConcession(
        politics,
        action.partyId,
        action.budgetBlock,
        action.minBudgetLevel,
        active.world.tick,
        ENGINE_CONFIG,
      );
      if (!result.applied) throw invalid(`Concesión rechazada: ${result.reason ?? "desconocida"}`);
      this.commitPoliticsV2(active, countryId, result.politicsV2);
      return toStatePayload(active);
    }
    if (action.type === "bribe") {
      const hasDigitalStatePlatform = (country.regions ?? []).some((region) =>
        region.megaprojects.some(
          (project) =>
            project.definitionId === "digital_state_platform" && project.phase === "completed",
        ),
      );
      const cabinet = active.world.cabinetV2?.[countryId] ?? country.cabinetV2;
      const countryForBribe =
        cabinet !== undefined ? { ...country, cabinetV2: cabinet } : country;
      const result = bribeForReform(politics, countryForBribe, active.world.tick, ENGINE_CONFIG, {
        hasDigitalStatePlatform,
      });
      if (!result.applied) throw invalid(`Soborno rechazado: ${result.reason ?? "desconocida"}`);
      country = applyFiscalCost(country, result.fiscalCostBillionsUsd ?? 0);
      active.world = {
        ...active.world,
        countries: { ...active.world.countries, [countryId]: country },
      };
      this.commitPoliticsV2(active, countryId, result.politicsV2);
      return toStatePayload(active);
    }
    if (action.type === "withdraw") {
      const result = withdrawMacroReform(politics, ENGINE_CONFIG);
      if (!result.applied) throw invalid(`Retirada rechazada: ${result.reason ?? "desconocida"}`);
      const nextCountry = applyIndexDelta(
        country,
        "governmentApproval",
        -(result.approvalPenalty ?? 0),
      );
      active.world = {
        ...active.world,
        countries: { ...active.world.countries, [countryId]: nextCountry },
      };
      this.commitPoliticsV2(active, countryId, result.politicsV2);
      return toStatePayload(active);
    }
    throw invalid("REFORM_ACTION desconocida");
  }

  appointMinister(payload: AppointMinisterPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      !isCabinetPortfolioId(payload.portfolio) ||
      typeof payload.ministerId !== "string" ||
      payload.ministerId.length === 0 ||
      (payload.mandate !== undefined && typeof payload.mandate !== "string") ||
      (payload.delegated !== undefined && typeof payload.delegated !== "boolean")
    ) {
      throw invalid("APPOINT_MINISTER requiere portfolio y ministerId válidos");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const pool = PROFILE_BY_ID.get(countryId)?.cabinetPool ?? [];
    const cabinet = active.world.cabinetV2?.[countryId] ?? country.cabinetV2 ?? {};
    const result = appointMinisterV2(cabinet, payload.portfolio, payload.ministerId, pool, {
      ...(payload.mandate !== undefined ? { mandate: payload.mandate } : {}),
      ...(payload.delegated !== undefined ? { delegated: payload.delegated } : {}),
    });
    if (!result.applied) throw invalid(`Nombramiento rechazado: ${result.reason ?? "desconocido"}`);
    this.commitCabinetV2(active, countryId, result.cabinet);
    return toStatePayload(active);
  }

  dismissMinister(payload: DismissMinisterPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload) || !isCabinetPortfolioId(payload.portfolio)) {
      throw invalid("DISMISS_MINISTER requiere un portfolio válido");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const politics = active.world.politicsV2?.[countryId] ?? country.politicsV2;
    const cabinet = active.world.cabinetV2?.[countryId] ?? country.cabinetV2 ?? {};
    const result = dismissMinisterV2(cabinet, payload.portfolio, politics, ENGINE_CONFIG);
    if (!result.applied) throw invalid(`Destitución rechazada: ${result.reason ?? "desconocida"}`);
    let nextCountry = applyIndexDelta(country, "governmentApproval", result.approvalDelta);
    let nextPolitics = politics;
    if (
      politics !== undefined &&
      result.partyId !== undefined &&
      result.partyAffinityDelta !== 0
    ) {
      nextPolitics = applyPartyAffinityDeltas(politics, [
        { partyId: result.partyId, delta: result.partyAffinityDelta },
      ]);
    }
    nextCountry = {
      ...nextCountry,
      cabinetV2: result.cabinet,
      ...(nextPolitics !== undefined ? { politicsV2: nextPolitics } : {}),
    };
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
      cabinetV2: { ...(active.world.cabinetV2 ?? {}), [countryId]: result.cabinet },
      ...(nextPolitics !== undefined
        ? { politicsV2: { ...(active.world.politicsV2 ?? {}), [countryId]: nextPolitics } }
        : {}),
    };
    return toStatePayload(active);
  }

  setMinisterMandate(payload: SetMinisterMandatePayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      !isCabinetPortfolioId(payload.portfolio) ||
      typeof payload.mandate !== "string"
    ) {
      throw invalid("SET_MINISTER_MANDATE requiere portfolio y mandate válidos");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const cabinet = active.world.cabinetV2?.[countryId] ?? country.cabinetV2 ?? {};
    const result = setMinisterMandateV2(cabinet, payload.portfolio, payload.mandate);
    if (!result.applied) throw invalid(`Mandato rechazado: ${result.reason ?? "desconocido"}`);
    this.commitCabinetV2(active, countryId, result.cabinet);
    return toStatePayload(active);
  }

  setMinisterDelegation(payload: SetMinisterDelegationPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      !isCabinetPortfolioId(payload.portfolio) ||
      typeof payload.delegated !== "boolean"
    ) {
      throw invalid("SET_MINISTER_DELEGATION requiere portfolio y delegated booleano");
    }
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    if (countryId === undefined || country === undefined) {
      throw invalid("No hay país jugador inicializado");
    }
    const cabinet = active.world.cabinetV2?.[countryId] ?? country.cabinetV2 ?? {};
    const result = setMinisterDelegationV2(cabinet, payload.portfolio, payload.delegated);
    if (!result.applied) throw invalid(`Delegación rechazada: ${result.reason ?? "desconocida"}`);
    this.commitCabinetV2(active, countryId, result.cabinet);
    return toStatePayload(active);
  }

  consolidateRegime(payload: unknown): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload)) throw invalid("CONSOLIDATE_REGIME requiere un payload");
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    const politics = countryId !== undefined
      ? active.world.politicsV2?.[countryId] ?? country?.politicsV2
      : undefined;
    if (countryId === undefined || country === undefined || politics === undefined) {
      throw invalid("No hay país jugador con política v2 inicializada");
    }
    const result = consolidateAutocracy(country, politics, active.world.tick, {
      config: ENGINE_CONFIG,
      difficulty: active.world.difficulty,
    });
    if (result.consolidationBlocked) {
      throw invalid("La deriva autocrática es insuficiente para consolidar el régimen");
    }
    let nextCountry = {
      ...result.country,
      politicsV2: result.politicsV2,
    };
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
      politicsV2: { ...(active.world.politicsV2 ?? {}), [countryId]: result.politicsV2 },
    };
    return toStatePayload(active);
  }

  rollbackAutocraticMeasures(payload: unknown): SimulationStatePayload {
    const active = this.requireActive();
    if (!isRecord(payload)) throw invalid("ROLLBACK_AUTOCRATIC_MEASURES requiere un payload");
    const countryId = active.world.playerCountryId;
    const country = countryId !== undefined ? active.world.countries[countryId] : undefined;
    const politics = countryId !== undefined
      ? active.world.politicsV2?.[countryId] ?? country?.politicsV2
      : undefined;
    if (countryId === undefined || country === undefined || politics === undefined) {
      throw invalid("No hay país jugador con política v2 inicializada");
    }
    const result = restoreDemocracy(country, politics, active.world.tick, {
      config: ENGINE_CONFIG,
      difficulty: active.world.difficulty,
    });
    const nextCountry = { ...result.country, politicsV2: result.politicsV2 };
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: nextCountry },
      politicsV2: { ...(active.world.politicsV2 ?? {}), [countryId]: result.politicsV2 },
    };
    return toStatePayload(active);
  }

  resolveEvent(payload: ResolveEventPayload): SimulationStatePayload {
    const active = this.requireActive();
    if (
      !isRecord(payload) ||
      typeof payload.instanceId !== "string" ||
      payload.instanceId.length === 0 ||
      typeof payload.optionId !== "string" ||
      payload.optionId.length === 0
    ) {
      throw invalid("RESOLVE_EVENT requiere instanceId y optionId");
    }
    const pending = active.world.pendingEvents.find(
      (event) => event.instanceId === payload.instanceId,
    );
    if (pending === undefined) {
      throw invalid(`Evento pendiente desconocido: "${payload.instanceId}"`);
    }
    if (!pending.options.some((option) => option.id === payload.optionId)) {
      throw invalid(`Opción desconocida para el evento "${payload.instanceId}"`);
    }
    const resolved = stepInteractiveEvents(
      active.world,
      {
        eventChoices: { [payload.instanceId]: payload.optionId },
        ...(active.world.playerCountryId !== undefined
          ? { playerCountryId: active.world.playerCountryId }
          : {}),
        config: ENGINE_CONFIG,
      },
      active.rng,
    );
    active.world = resolved.world;
    return toStatePayload(active);
  }

  private commitPoliticsV2(
    active: ActiveSimulation,
    countryId: string,
    politics: PoliticsV2State,
  ): void {
    const country = active.world.countries[countryId];
    if (country === undefined) return;
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: { ...country, politicsV2: politics } },
      politicsV2: { ...(active.world.politicsV2 ?? {}), [countryId]: politics },
    };
  }

  private commitCabinetV2(
    active: ActiveSimulation,
    countryId: string,
    cabinet: CabinetStateV2,
  ): void {
    const country = active.world.countries[countryId];
    if (country === undefined) return;
    active.world = {
      ...active.world,
      countries: { ...active.world.countries, [countryId]: { ...country, cabinetV2: cabinet } },
      cabinetV2: { ...(active.world.cabinetV2 ?? {}), [countryId]: cabinet },
    };
  }

  continueAfterMilestone(): SimulationStatePayload {
    const active = this.requireActive();
    if (active.world.gameStatus.status !== "milestone_reached") {
      throw invalid("CONTINUE_GAME solo está disponible tras alcanzar el hito");
    }
    // Semana 480 ya quedó atrás: el hito no vuelve a dispararse.
    const { milestoneTick, endTick } = active.world;
    active.world = {
      ...active.world,
      gameStatus: {
        status: "playing",
        ...(milestoneTick !== undefined ? { milestoneTick } : {}),
        ...(endTick !== undefined ? { endTick } : {}),
      },
    };
    return toStatePayload(active);
  }

  getSaveSnapshot(): SimulationSavePayload {
    const active = this.requireActive();
    return {
      world: active.world,
      history: active.history,
      causalLog: [...active.causalLog],
      rngState: active.rng.getState(),
    };
  }
}

function toErrorResponse(requestId: string | null, error: unknown): SimulationResponse {
  if (error instanceof SimulationSessionError) {
    return {
      type: "ERROR",
      requestId,
      error: { code: error.code, message: error.message },
    };
  }
  const message = error instanceof Error ? error.message : "Error interno de simulación";
  return {
    type: "ERROR",
    requestId,
    error: { code: "INTERNAL", message },
  };
}

/**
 * Enruta una petición del protocolo contra una sesión. Es el único punto que
 * traduce excepciones a respuestas `ERROR`; lo usan worker y fallback.
 */
export function handleSimulationRequest(
  session: SimulationSession,
  request: unknown,
): SimulationResponse {
  const requestId =
    isRecord(request) && typeof request.requestId === "string" ? request.requestId : null;

  if (!isSimulationRequest(request)) {
    return toErrorResponse(requestId, invalid("Mensaje de simulación no reconocido"));
  }

  try {
    switch (request.type) {
      case "INIT_WORLD":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.initWorld(request.payload),
        };
      case "STEP_MONTHS":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.stepMonths(request.payload),
        };
      case "LOAD_SAVE":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.loadSave(request.payload),
        };
      case "MARK_INBOX_READ":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.markInboxRead(request.payload),
        };
      case "CONTINUE_GAME":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.continueAfterMilestone(),
        };
      case "APPLY_LEGISLATIVE_ACTION":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.applyLegislativeAction(request.payload),
        };
      case "APPLY_CABINET_ACTION":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.applyCabinetAction(request.payload),
        };
      case "STEP_WEEKS":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.stepWeeks(request.payload),
        };
      case "APPLY_DISCRETE_POLICY":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.applyDiscretePolicy(request.payload),
        };
      case "START_MEGAPROJECT":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.startMegaproject(request.payload),
        };
      case "SELECT_TECH":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.selectTech(request.payload),
        };
      case "START_UNIQUE_MEGAPROJECT":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.startUniqueMegaproject(request.payload),
        };
      case "APPLY_DIPLOMATIC_ACTION":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.applyDiplomaticAction(request.payload),
        };
      case "APPLY_CYBER_ACTION":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.applyCyberAction(request.payload),
        };
      case "CANCEL_MEGAPROJECT":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.cancelMegaproject(request.payload),
        };
      case "START_REFORM":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.startReform(request.payload),
        };
      case "REFORM_ACTION":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.reformAction(request.payload),
        };
      case "APPOINT_MINISTER":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.appointMinister(request.payload),
        };
      case "DISMISS_MINISTER":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.dismissMinister(request.payload),
        };
      case "SET_MINISTER_MANDATE":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.setMinisterMandate(request.payload),
        };
      case "SET_MINISTER_DELEGATION":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.setMinisterDelegation(request.payload),
        };
      case "CONSOLIDATE_REGIME":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.consolidateRegime(request.payload),
        };
      case "ROLLBACK_AUTOCRATIC_MEASURES":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.rollbackAutocraticMeasures(request.payload),
        };
      case "RESOLVE_EVENT":
        return {
          type: "STATE_UPDATED",
          requestId: request.requestId,
          payload: session.resolveEvent(request.payload),
        };
      case "GET_SAVE_SNAPSHOT":
        return {
          type: "SAVE_SNAPSHOT",
          requestId: request.requestId,
          payload: session.getSaveSnapshot(),
        };
    }
  } catch (error) {
    return toErrorResponse(requestId, error);
  }
  return toErrorResponse(requestId, invalid("Tipo de petición no soportado"));
}

/** Tipo de petición aceptado por el handler, reexportado para el worker. */
export type SimulationHandlerRequest = SimulationRequest;
