import type {
  CabinetAction,
  CountryId,
  DifficultyLevel,
  LegislativeAction,
  RngState,
  SimulationMode,
  WorldDecisions,
  WorldHistorySeries,
  WorldMonthlyReport,
  WorldState,
} from "@victoria/engine";

/** Meses de informes que conserva la ventana deslizante de causalidad. */
export const CAUSAL_LOG_MONTHS = 12;

/** Códigos de error controlados del protocolo de simulación. */
export type SimulationErrorCode =
  | "NOT_INITIALIZED"
  | "INVALID_REQUEST"
  | "LOAD_FAILED"
  | "INTERNAL"
  | "DISPOSED";

/** Estado completo que devuelve la simulación tras un avance o una carga. */
export interface SimulationStatePayload {
  world: WorldState;
  history: WorldHistorySeries;
  /** Informe del último mes simulado; `null` si todavía no se avanzó ningún mes. */
  lastReport: WorldMonthlyReport | null;
  /** Últimos `CAUSAL_LOG_MONTHS` informes, del más antiguo al más reciente. */
  causalLog: WorldMonthlyReport[];
}

/** Punto de guardado serializable, suficiente para reanudar con determinismo exacto. */
export interface SimulationSavePayload {
  world: WorldState;
  history: WorldHistorySeries;
  causalLog: WorldMonthlyReport[];
  rngState: RngState;
}

/** Datos de `INIT_WORLD`. */
export interface InitWorldPayload {
  seed: string | number;
  mode: SimulationMode;
  playerCountryId: CountryId;
  /** Si se omite, el motor usa `DEFAULT_DIFFICULTY` ("standard"). */
  difficulty?: DifficultyLevel;
}

/** Datos de `STEP_MONTHS`. */
export interface StepMonthsPayload {
  count: number;
  playerDecisions?: WorldDecisions;
  /** Elección por `instanceId` para eventos interactivos pendientes. */
  eventChoices?: Record<string, string>;
}

/** Datos de `MARK_INBOX_READ`. */
export interface MarkInboxReadPayload {
  messageId: string;
}

/** Datos de `APPLY_LEGISLATIVE_ACTION`. */
export interface ApplyLegislativeActionPayload {
  action: LegislativeAction;
}

/** Datos de `APPLY_CABINET_ACTION`. */
export interface ApplyCabinetActionPayload {
  action: CabinetAction;
}

export type InitWorldRequest = {
  type: "INIT_WORLD";
  requestId: string;
  payload: InitWorldPayload;
};

export type StepMonthsRequest = {
  type: "STEP_MONTHS";
  requestId: string;
  payload: StepMonthsPayload;
};

export type LoadSaveRequest = {
  type: "LOAD_SAVE";
  requestId: string;
  payload: SimulationSavePayload;
};

export type GetSaveSnapshotRequest = {
  type: "GET_SAVE_SNAPSHOT";
  requestId: string;
};

export type MarkInboxReadRequest = {
  type: "MARK_INBOX_READ";
  requestId: string;
  payload: MarkInboxReadPayload;
};

export type ContinueGameRequest = {
  type: "CONTINUE_GAME";
  requestId: string;
};

export type ApplyLegislativeActionRequest = {
  type: "APPLY_LEGISLATIVE_ACTION";
  requestId: string;
  payload: ApplyLegislativeActionPayload;
};

export type ApplyCabinetActionRequest = {
  type: "APPLY_CABINET_ACTION";
  requestId: string;
  payload: ApplyCabinetActionPayload;
};

export type SimulationRequest =
  | InitWorldRequest
  | StepMonthsRequest
  | LoadSaveRequest
  | GetSaveSnapshotRequest
  | MarkInboxReadRequest
  | ContinueGameRequest
  | ApplyLegislativeActionRequest
  | ApplyCabinetActionRequest;

/** El worker está cargado y listo para recibir peticiones. */
export interface ReadyResponse {
  type: "READY";
}

export interface StateUpdatedResponse {
  type: "STATE_UPDATED";
  requestId: string;
  payload: SimulationStatePayload;
}

export interface SaveSnapshotResponse {
  type: "SAVE_SNAPSHOT";
  requestId: string;
  payload: SimulationSavePayload;
}

export interface ErrorResponse {
  type: "ERROR";
  /** `null` cuando el mensaje recibido no era una petición correlacionable. */
  requestId: string | null;
  error: {
    code: SimulationErrorCode;
    message: string;
  };
}

export type SimulationResponse =
  | ReadyResponse
  | StateUpdatedResponse
  | SaveSnapshotResponse
  | ErrorResponse;

const REQUEST_TYPES: ReadonlySet<string> = new Set([
  "INIT_WORLD",
  "STEP_MONTHS",
  "LOAD_SAVE",
  "GET_SAVE_SNAPSHOT",
  "MARK_INBOX_READ",
  "CONTINUE_GAME",
  "APPLY_LEGISLATIVE_ACTION",
  "APPLY_CABINET_ACTION",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Valida lo mínimo para enrutar un mensaje recibido del hilo principal. */
export function isSimulationRequest(value: unknown): value is SimulationRequest {
  if (
    !isRecord(value) ||
    typeof value.type !== "string" ||
    !REQUEST_TYPES.has(value.type) ||
    typeof value.requestId !== "string" ||
    value.requestId.length === 0
  ) {
    return false;
  }
  return (
    value.type === "GET_SAVE_SNAPSHOT" ||
    value.type === "CONTINUE_GAME" ||
    isRecord(value.payload)
  );
}

/** Valida la forma externa de una respuesta antes de correlacionarla. */
export function isSimulationResponse(value: unknown): value is SimulationResponse {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }
  if (value.type === "READY") {
    return true;
  }
  if (value.type === "ERROR") {
    return isRecord(value.error) && typeof value.error.code === "string";
  }
  return (
    (value.type === "STATE_UPDATED" || value.type === "SAVE_SNAPSHOT") &&
    typeof value.requestId === "string" &&
    isRecord(value.payload)
  );
}
