import {
  RAW_COUNTRY_PROFILES,
  RAW_DYNAMIC_EVENTS,
  RAW_EVENTS_2022,
  RAW_NEWS_TEMPLATES,
} from "@victoria/data";
import {
  CountryProfileSchema,
  DynamicEventCatalogSchema,
  NewsTemplateCatalogSchema,
  WorldEventCatalogSchema,
  appendWorldHistoryPoint,
  createInitialWorldState,
  createRng,
  createWorldHistorySeries,
  DEFAULT_DIFFICULTY,
  isDifficultyLevel,
  markInboxMessageRead,
  restoreRng,
  stepWorld,
  type DynamicEventCatalog,
  type NewsTemplateCatalog,
  type Rng,
  type WorldDecisions,
  type WorldEventCatalog,
  type WorldHistorySeries,
  type WorldMonthlyReport,
  type WorldState,
} from "@victoria/engine";
import { hasValidGlobalMetrics, isCausalLog } from "../persistence/saveSchema";
import {
  CAUSAL_LOG_MONTHS,
  isSimulationRequest,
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
const EVENT_CATALOG: WorldEventCatalog = WorldEventCatalogSchema.parse(RAW_EVENTS_2022);

/** Eventos interactivos y plantillas del Buzón, validados una sola vez. */
const DYNAMIC_EVENT_CATALOG: DynamicEventCatalog =
  DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS);
const NEWS_TEMPLATE_CATALOG: NewsTemplateCatalog =
  NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES);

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
 * shortcut: comprobación estructural, no un esquema Zod completo de WorldState;
 * ampliar si los guardados empiezan a compartirse o editarse fuera de la app.
 */
function assertValidSave(payload: SimulationSavePayload): void {
  const { world, history, causalLog, rngState } = payload;

  if (
    !isRecord(world) ||
    !isRecord(world.countries) ||
    !Array.isArray(world.countryOrder) ||
    !Number.isInteger(world.tick) ||
    world.tick < 0 ||
    (world.mode !== "sandbox" && world.mode !== "historical_2022") ||
    !hasValidGlobalMetrics(world.global)
  ) {
    throw loadFailed("Guardado inválido: world incompleto");
  }

  for (const id of world.countryOrder) {
    if (typeof id !== "string" || !isRecord(world.countries[id])) {
      throw loadFailed(`Guardado inválido: falta el país "${String(id)}"`);
    }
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
