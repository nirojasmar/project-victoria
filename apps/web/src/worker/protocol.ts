import {
  BudgetBlockIdSchema,
  BudgetLevelSchema,
  CyberActionSchema,
  DiplomaticActionSchema,
  DiscretePolicyPatchSchema,
  MegaprojectIdSchema,
  TechBranchSchema,
  isCabinetPortfolioId,
  type BudgetBlockId,
  type BudgetLevel,
  type CabinetAction,
  type CabinetPortfolioId,
  type CountryId,
  type CyberAction,
  type DifficultyLevel,
  type DiplomaticAction,
  type DiscretePolicyPatch,
  type LegislativeAction,
  type MegaprojectId,
  type TechBranch,
  type RngState,
  type SimulationMode,
  type WorldDecisions,
  type WorldHistorySeries,
  type WorldMonthlyReport,
  type WorldState,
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

/** Datos de `STEP_WEEKS` (alias semántico de `STEP_MONTHS`). */
export type StepWeeksPayload = StepMonthsPayload;

/** Datos de `APPLY_DISCRETE_POLICY`. */
export interface ApplyDiscretePolicyPayload {
  patch: DiscretePolicyPatch;
}

/** Datos de `START_MEGAPROJECT`. */
export interface StartMegaprojectPayload {
  regionId: string;
  definitionId: MegaprojectId;
}

/** Datos de `CANCEL_MEGAPROJECT`. */
export interface CancelMegaprojectPayload {
  regionId: string;
  instanceId: string;
}

/** Datos de `START_REFORM`. */
export interface StartReformPayload {
  lawId: string;
}

/** Acción sobre la reforma macro activa. */
export type ReformAction =
  | {
      type: "concession";
      partyId: string;
      budgetBlock: BudgetBlockId;
      minBudgetLevel: BudgetLevel;
    }
  | { type: "bribe" }
  | { type: "withdraw" };

/** Datos de `REFORM_ACTION`. */
export interface ReformActionPayload {
  action: ReformAction;
}

/** Datos de `APPOINT_MINISTER`. */
export interface AppointMinisterPayload {
  portfolio: CabinetPortfolioId;
  ministerId: string;
  mandate?: string;
  delegated?: boolean;
}

/** Datos de `DISMISS_MINISTER`. */
export interface DismissMinisterPayload {
  portfolio: CabinetPortfolioId;
}

/** Datos de `SET_MINISTER_MANDATE`. */
export interface SetMinisterMandatePayload {
  portfolio: CabinetPortfolioId;
  mandate: string;
}

/** Datos de `SET_MINISTER_DELEGATION`. */
export interface SetMinisterDelegationPayload {
  portfolio: CabinetPortfolioId;
  delegated: boolean;
}

/** Datos de `CONSOLIDATE_REGIME` y `ROLLBACK_AUTOCRATIC_MEASURES`. */
export type RegimeActionPayload = Record<string, never>;

/** Datos de `RESOLVE_EVENT`. */
export interface ResolveEventPayload {
  instanceId: string;
  optionId: string;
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

/** Datos de `SELECT_TECH` (Capa 2). */
export interface SelectTechPayload {
  branch: TechBranch;
  techId: string;
}

/** Datos de `START_UNIQUE_MEGAPROJECT` (Capa 2). */
export interface StartUniqueMegaprojectPayload {
  definitionId: string;
  regionId?: string;
}

/** Datos de `APPLY_DIPLOMATIC_ACTION` (Capa 2). */
export interface ApplyDiplomaticActionPayload {
  action: DiplomaticAction;
}

/** Datos de `APPLY_CYBER_ACTION` (Capa 2). */
export interface ApplyCyberActionPayload {
  action: CyberAction;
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

export type StepWeeksRequest = {
  type: "STEP_WEEKS";
  requestId: string;
  payload: StepWeeksPayload;
};

export type ApplyDiscretePolicyRequest = {
  type: "APPLY_DISCRETE_POLICY";
  requestId: string;
  payload: ApplyDiscretePolicyPayload;
};

export type StartMegaprojectRequest = {
  type: "START_MEGAPROJECT";
  requestId: string;
  payload: StartMegaprojectPayload;
};

export type SelectTechRequest = {
  type: "SELECT_TECH";
  requestId: string;
  payload: SelectTechPayload;
};

export type StartUniqueMegaprojectRequest = {
  type: "START_UNIQUE_MEGAPROJECT";
  requestId: string;
  payload: StartUniqueMegaprojectPayload;
};

export type ApplyDiplomaticActionRequest = {
  type: "APPLY_DIPLOMATIC_ACTION";
  requestId: string;
  payload: ApplyDiplomaticActionPayload;
};

export type ApplyCyberActionRequest = {
  type: "APPLY_CYBER_ACTION";
  requestId: string;
  payload: ApplyCyberActionPayload;
};

export type CancelMegaprojectRequest = {
  type: "CANCEL_MEGAPROJECT";
  requestId: string;
  payload: CancelMegaprojectPayload;
};

export type StartReformRequest = {
  type: "START_REFORM";
  requestId: string;
  payload: StartReformPayload;
};

export type ReformActionRequest = {
  type: "REFORM_ACTION";
  requestId: string;
  payload: ReformActionPayload;
};

export type AppointMinisterRequest = {
  type: "APPOINT_MINISTER";
  requestId: string;
  payload: AppointMinisterPayload;
};

export type DismissMinisterRequest = {
  type: "DISMISS_MINISTER";
  requestId: string;
  payload: DismissMinisterPayload;
};

export type SetMinisterMandateRequest = {
  type: "SET_MINISTER_MANDATE";
  requestId: string;
  payload: SetMinisterMandatePayload;
};

export type SetMinisterDelegationRequest = {
  type: "SET_MINISTER_DELEGATION";
  requestId: string;
  payload: SetMinisterDelegationPayload;
};

export type ConsolidateRegimeRequest = {
  type: "CONSOLIDATE_REGIME";
  requestId: string;
  payload: RegimeActionPayload;
};

export type RollbackAutocraticMeasuresRequest = {
  type: "ROLLBACK_AUTOCRATIC_MEASURES";
  requestId: string;
  payload: RegimeActionPayload;
};

export type ResolveEventRequest = {
  type: "RESOLVE_EVENT";
  requestId: string;
  payload: ResolveEventPayload;
};

export type SimulationRequest =
  | InitWorldRequest
  | StepMonthsRequest
  | LoadSaveRequest
  | GetSaveSnapshotRequest
  | MarkInboxReadRequest
  | ContinueGameRequest
  | ApplyLegislativeActionRequest
  | ApplyCabinetActionRequest
  | StepWeeksRequest
  | ApplyDiscretePolicyRequest
  | StartMegaprojectRequest
  | SelectTechRequest
  | StartUniqueMegaprojectRequest
  | ApplyDiplomaticActionRequest
  | ApplyCyberActionRequest
  | CancelMegaprojectRequest
  | StartReformRequest
  | ReformActionRequest
  | AppointMinisterRequest
  | DismissMinisterRequest
  | SetMinisterMandateRequest
  | SetMinisterDelegationRequest
  | ConsolidateRegimeRequest
  | RollbackAutocraticMeasuresRequest
  | ResolveEventRequest;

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
  "STEP_WEEKS",
  "APPLY_DISCRETE_POLICY",
  "START_MEGAPROJECT",
  "SELECT_TECH",
  "START_UNIQUE_MEGAPROJECT",
  "APPLY_DIPLOMATIC_ACTION",
  "APPLY_CYBER_ACTION",
  "CANCEL_MEGAPROJECT",
  "START_REFORM",
  "REFORM_ACTION",
  "APPOINT_MINISTER",
  "DISMISS_MINISTER",
  "SET_MINISTER_MANDATE",
  "SET_MINISTER_DELEGATION",
  "CONSOLIDATE_REGIME",
  "ROLLBACK_AUTOCRATIC_MEASURES",
  "RESOLVE_EVENT",
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isOptionalStringRecord(value: unknown): boolean {
  return (
    value === undefined ||
    (isRecord(value) && Object.values(value).every((entry) => typeof entry === "string"))
  );
}

function isValidNewPayload(type: string, payload: Record<string, unknown>): boolean {
  switch (type) {
    case "STEP_WEEKS":
      return (
        typeof payload.count === "number" &&
        Number.isInteger(payload.count) &&
        payload.count >= 1 &&
        (payload.playerDecisions === undefined || isRecord(payload.playerDecisions)) &&
        (payload.eventChoices === undefined || isOptionalStringRecord(payload.eventChoices))
      );
    case "APPLY_DISCRETE_POLICY":
      return DiscretePolicyPatchSchema.safeParse(payload.patch).success;
    case "START_MEGAPROJECT":
      return (
        isNonEmptyString(payload.regionId) &&
        MegaprojectIdSchema.safeParse(payload.definitionId).success
      );
    case "SELECT_TECH":
      return (
        TechBranchSchema.safeParse(payload.branch).success &&
        isNonEmptyString(payload.techId)
      );
    case "START_UNIQUE_MEGAPROJECT":
      return (
        isNonEmptyString(payload.definitionId) &&
        (payload.regionId === undefined || isNonEmptyString(payload.regionId))
      );
    case "APPLY_DIPLOMATIC_ACTION":
      return DiplomaticActionSchema.safeParse(payload.action).success;
    case "APPLY_CYBER_ACTION":
      return CyberActionSchema.safeParse(payload.action).success;
    case "CANCEL_MEGAPROJECT":
      return isNonEmptyString(payload.regionId) && isNonEmptyString(payload.instanceId);
    case "START_REFORM":
      return isNonEmptyString(payload.lawId);
    case "REFORM_ACTION": {
      if (!isRecord(payload.action)) return false;
      const action = payload.action;
      if (action.type === "bribe" || action.type === "withdraw") return true;
      if (action.type !== "concession") return false;
      return (
        isNonEmptyString(action.partyId) &&
        BudgetBlockIdSchema.safeParse(action.budgetBlock).success &&
        BudgetLevelSchema.safeParse(action.minBudgetLevel).success
      );
    }
    case "APPOINT_MINISTER":
      return (
        isCabinetPortfolioId(payload.portfolio) &&
        isNonEmptyString(payload.ministerId) &&
        (payload.mandate === undefined || typeof payload.mandate === "string") &&
        (payload.delegated === undefined || typeof payload.delegated === "boolean")
      );
    case "DISMISS_MINISTER":
      return isCabinetPortfolioId(payload.portfolio);
    case "SET_MINISTER_MANDATE":
      return isCabinetPortfolioId(payload.portfolio) && typeof payload.mandate === "string";
    case "SET_MINISTER_DELEGATION":
      return isCabinetPortfolioId(payload.portfolio) && typeof payload.delegated === "boolean";
    case "CONSOLIDATE_REGIME":
    case "ROLLBACK_AUTOCRATIC_MEASURES":
      return true;
    case "RESOLVE_EVENT":
      return isNonEmptyString(payload.instanceId) && isNonEmptyString(payload.optionId);
    default:
      return true;
  }
}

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
  if (value.type === "GET_SAVE_SNAPSHOT" || value.type === "CONTINUE_GAME") {
    return true;
  }
  if (!isRecord(value.payload)) return false;
  return isValidNewPayload(value.type, value.payload);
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
