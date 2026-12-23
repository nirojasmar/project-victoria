import {
  RAW_COUNTRY_PROFILES,
  RAW_DYNAMIC_EVENTS,
  RAW_EVENTS_2022_2026,
  RAW_NEWS_TEMPLATES,
} from "@victoria/data";
import {
  applyCabinetAction,
  applyLegislativeAction,
  CountryProfileSchema,
  createDefaultMinistersPool,
  createDefaultReformCatalog,
  DynamicEventCatalogSchema,
  NewsTemplateCatalogSchema,
  WorldEventCatalogSchema,
  appendWorldHistoryPoint,
  createInitialWorldState,
  createRng,
  createWorldHistorySeries,
  DEFAULT_DIFFICULTY,
  isCabinetAction,
  isDifficultyLevel,
  isLegislativeAction,
  markInboxMessageRead,
  mergeActiveTemporaryModifiers,
  restoreRng,
  computeCabinetPassives,
  stepWorld,
  type ActiveTemporaryModifier,
  type DynamicEventCatalog,
  type NewsTemplateCatalog,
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
  type ApplyCabinetActionPayload,
  type ApplyLegislativeActionPayload,
  type InitWorldPayload,
  type MarkInboxReadPayload,
  type SimulationErrorCode,
  type SimulationRequest,
  type SimulationResponse,
  type SimulationSavePayload,
  type SimulationStatePayload,
  type StepMonthsPayload,
} from "./protocol";

/** Perfiles validados una sola vez al cargar el módulo del worker. */
const COUNTRY_PROFILES = Object.freeze(
  RAW_COUNTRY_PROFILES.map((profile) => CountryProfileSchema.parse(profile)),
);

/** Catálogo histórico validado una sola vez al cargar el módulo del worker. */
const EVENT_CATALOG: WorldEventCatalog = WorldEventCatalogSchema.parse(RAW_EVENTS_2022_2026);

/** Eventos interactivos y plantillas del Buzón, validados una sola vez. */
const DYNAMIC_EVENT_CATALOG: DynamicEventCatalog =
  DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS);
const NEWS_TEMPLATE_CATALOG: NewsTemplateCatalog =
  NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES);
const REFORM_CATALOG = createDefaultReformCatalog();
const MINISTERS_POOL = createDefaultMinistersPool();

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
    const active = this.requireActive();
    if (!isRecord(payload) || !Number.isInteger(payload.count) || payload.count <= 0) {
      throw invalid("STEP_MONTHS.count debe ser un entero ≥ 1");
    }
    if (payload.playerDecisions !== undefined && !isRecord(payload.playerDecisions)) {
      throw invalid("STEP_MONTHS.playerDecisions debe ser un objeto");
    }
    if (
      payload.eventChoices !== undefined &&
      (!isRecord(payload.eventChoices) ||
        Object.values(payload.eventChoices).some((value) => typeof value !== "string"))
    ) {
      throw invalid("STEP_MONTHS.eventChoices debe ser un objeto de textos");
    }

    const playerDecisions = payload.playerDecisions ?? {};
    for (const [countryId, decision] of Object.entries(playerDecisions)) {
      if (!isRecord(decision)) {
        throw invalid(`STEP_MONTHS.playerDecisions.${countryId} debe ser un objeto`);
      }
      assertValidActionArray(
        decision.cabinetActions,
        `STEP_MONTHS.playerDecisions.${countryId}.cabinetActions`,
        isCabinetAction,
      );
      assertValidActionArray(
        decision.legislativeActions,
        `STEP_MONTHS.playerDecisions.${countryId}.legislativeActions`,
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

  continueAfterMilestone(): SimulationStatePayload {
    const active = this.requireActive();
    if (active.world.gameStatus.status !== "milestone_reached") {
      throw invalid("CONTINUE_GAME solo está disponible tras alcanzar el hito");
    }
    // Semana 480 ya quedó atrás: el hito no vuelve a dispararse.
    active.world = { ...active.world, gameStatus: { status: "playing" } };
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
}

/** Tipo de petición aceptado por el handler, reexportado para el worker. */
export type SimulationHandlerRequest = SimulationRequest;
