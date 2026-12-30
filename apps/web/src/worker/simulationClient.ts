import {
  isSimulationResponse,
  type AppointMinisterPayload,
  type ApplyCabinetActionPayload,
  type ApplyCyberActionPayload,
  type ApplyDiplomaticActionPayload,
  type ApplyDiscretePolicyPayload,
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
  type StateUpdatedResponse,
  type SaveSnapshotResponse,
  type StepMonthsPayload,
  type StepWeeksPayload,
} from "./protocol";
import type { SimulationSession } from "./simulationSession";

/** Error de cliente con el código controlado devuelto por el worker. */
export class SimulationClientError extends Error {
  constructor(
    readonly code: SimulationErrorCode,
    message: string,
    /** `true` si el transporte ya no puede atender peticiones (worker caído). */
    readonly fatal = false,
  ) {
    super(message);
    this.name = "SimulationClientError";
  }
}

/**
 * Contrato asíncrono que consumirá el store de la interfaz. Ninguna operación
 * reimplementa economía: solo envía peticiones y correlaciona respuestas.
 */
export interface SimulationClient {
  initWorld(payload: InitWorldPayload): Promise<SimulationStatePayload>;
  stepMonths(payload: StepMonthsPayload): Promise<SimulationStatePayload>;
  loadSave(payload: SimulationSavePayload): Promise<SimulationStatePayload>;
  getSaveSnapshot(): Promise<SimulationSavePayload>;
  markInboxRead(payload: MarkInboxReadPayload): Promise<SimulationStatePayload>;
  continueGame(): Promise<SimulationStatePayload>;
  applyLegislativeAction?(payload: ApplyLegislativeActionPayload): Promise<SimulationStatePayload>;
  applyCabinetAction?(payload: ApplyCabinetActionPayload): Promise<SimulationStatePayload>;
  stepWeeks?(payload: StepWeeksPayload): Promise<SimulationStatePayload>;
  applyDiscretePolicy?(payload: ApplyDiscretePolicyPayload): Promise<SimulationStatePayload>;
  startMegaproject?(payload: StartMegaprojectPayload): Promise<SimulationStatePayload>;
  cancelMegaproject?(payload: CancelMegaprojectPayload): Promise<SimulationStatePayload>;
  selectTech?(payload: SelectTechPayload): Promise<SimulationStatePayload>;
  startUniqueMegaproject?(
    payload: StartUniqueMegaprojectPayload,
  ): Promise<SimulationStatePayload>;
  applyDiplomaticAction?(
    payload: ApplyDiplomaticActionPayload,
  ): Promise<SimulationStatePayload>;
  applyCyberAction?(payload: ApplyCyberActionPayload): Promise<SimulationStatePayload>;
  startReform?(payload: StartReformPayload): Promise<SimulationStatePayload>;
  reformAction?(payload: ReformActionPayload): Promise<SimulationStatePayload>;
  appointMinister?(payload: AppointMinisterPayload): Promise<SimulationStatePayload>;
  dismissMinister?(payload: DismissMinisterPayload): Promise<SimulationStatePayload>;
  setMinisterMandate?(payload: SetMinisterMandatePayload): Promise<SimulationStatePayload>;
  setMinisterDelegation?(payload: SetMinisterDelegationPayload): Promise<SimulationStatePayload>;
  consolidateRegime?(): Promise<SimulationStatePayload>;
  rollbackAutocraticMeasures?(): Promise<SimulationStatePayload>;
  resolveEvent?(payload: ResolveEventPayload): Promise<SimulationStatePayload>;
  dispose(): void;
}

interface Transport {
  send(request: SimulationRequest): void;
  dispose(): void;
  onMessage: ((response: SimulationResponse) => void) | null;
  onFatal: ((error: Error) => void) | null;
}

function clone<T>(value: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

class WorkerTransport implements Transport {
  onMessage: ((response: SimulationResponse) => void) | null = null;
  onFatal: ((error: Error) => void) | null = null;

  private readonly worker: Worker;

  constructor(worker: Worker) {
    this.worker = worker;
    worker.addEventListener("message", this.handleMessage);
    worker.addEventListener("error", this.handleError);
    worker.addEventListener("messageerror", this.handleMessageError);
  }

  send(request: SimulationRequest): void {
    this.worker.postMessage(request);
  }

  dispose(): void {
    this.worker.removeEventListener("message", this.handleMessage);
    this.worker.removeEventListener("error", this.handleError);
    this.worker.removeEventListener("messageerror", this.handleMessageError);
    this.worker.terminate();
  }

  private readonly handleMessage = (event: MessageEvent<unknown>): void => {
    if (!isSimulationResponse(event.data)) {
      this.onFatal?.(new Error("Respuesta de simulación con formato desconocido"));
      return;
    }
    this.onMessage?.(event.data);
  };

  private readonly handleError = (event: ErrorEvent): void => {
    this.onFatal?.(new Error(event.message || "Error desconocido del Web Worker"));
  };

  private readonly handleMessageError = (): void => {
    this.onFatal?.(new Error("No se pudo deserializar un mensaje del Web Worker"));
  };
}

/**
 * Transporte síncrono para tests (jsdom no implementa `Worker`). Carga la
 * sesión de forma diferida para que el motor nunca entre en el bundle principal
 * cuando se usa el worker real.
 */
class InMemoryTransport implements Transport {
  onMessage: ((response: SimulationResponse) => void) | null = null;
  onFatal: ((error: Error) => void) | null = null;

  private session: SimulationSession | null = null;
  private modulePromise: Promise<typeof import("./simulationSession")> | null = null;
  private disposed = false;

  send(request: SimulationRequest): void {
    const cloned = clone(request);
    queueMicrotask(() => {
      if (this.disposed) {
        return;
      }
      this.loadSession()
        .then(({ SimulationSession: Session, handleSimulationRequest }) => {
          if (this.disposed) {
            return;
          }
          this.session ??= new Session();
          this.onMessage?.(clone(handleSimulationRequest(this.session, cloned)));
        })
        .catch((error: unknown) => {
          this.onFatal?.(error instanceof Error ? error : new Error(String(error)));
        });
    });
  }

  dispose(): void {
    this.disposed = true;
  }

  private loadSession(): Promise<typeof import("./simulationSession")> {
    this.modulePromise ??= import("./simulationSession");
    return this.modulePromise;
  }
}

interface PendingRequest {
  onResponse: (response: StateUpdatedResponse | SaveSnapshotResponse) => void;
  reject: (error: SimulationClientError) => void;
}

function expectState(response: StateUpdatedResponse | SaveSnapshotResponse): SimulationStatePayload {
  if (response.type !== "STATE_UPDATED") {
    throw new SimulationClientError(
      "INTERNAL",
      `Respuesta inesperada: se esperaba STATE_UPDATED y llegó ${response.type}`,
    );
  }
  return response.payload;
}

function expectSnapshot(
  response: StateUpdatedResponse | SaveSnapshotResponse,
): SimulationSavePayload {
  if (response.type !== "SAVE_SNAPSHOT") {
    throw new SimulationClientError(
      "INTERNAL",
      `Respuesta inesperada: se esperaba SAVE_SNAPSHOT y llegó ${response.type}`,
    );
  }
  return response.payload;
}

class SimulationClientImpl implements SimulationClient {
  private readonly pending = new Map<string, PendingRequest>();
  private nextRequestId = 0;
  private disposed = false;
  private fatalError: SimulationClientError | null = null;

  constructor(private readonly transport: Transport) {
    transport.onMessage = (response) => this.handleResponse(response);
    transport.onFatal = (error) => {
      if (this.disposed || this.fatalError) {
        return;
      }
      // El worker no volverá a responder: se retira para que el store lo recree.
      const fatal = new SimulationClientError("INTERNAL", error.message, true);
      this.fatalError = fatal;
      this.transport.dispose();
      this.failAll(fatal);
    };
  }

  initWorld(payload: InitWorldPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "INIT_WORLD", requestId, payload }),
      expectState,
    );
  }

  stepMonths(payload: StepMonthsPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "STEP_MONTHS", requestId, payload }),
      expectState,
    );
  }

  loadSave(payload: SimulationSavePayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "LOAD_SAVE", requestId, payload }),
      expectState,
    );
  }

  getSaveSnapshot(): Promise<SimulationSavePayload> {
    return this.request((requestId) => ({ type: "GET_SAVE_SNAPSHOT", requestId }), expectSnapshot);
  }

  markInboxRead(payload: MarkInboxReadPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "MARK_INBOX_READ", requestId, payload }),
      expectState,
    );
  }

  continueGame(): Promise<SimulationStatePayload> {
    return this.request((requestId) => ({ type: "CONTINUE_GAME", requestId }), expectState);
  }

  applyLegislativeAction(
    payload: ApplyLegislativeActionPayload,
  ): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "APPLY_LEGISLATIVE_ACTION", requestId, payload }),
      expectState,
    );
  }

  applyCabinetAction(payload: ApplyCabinetActionPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "APPLY_CABINET_ACTION", requestId, payload }),
      expectState,
    );
  }

  stepWeeks(payload: StepWeeksPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "STEP_WEEKS", requestId, payload }),
      expectState,
    );
  }

  applyDiscretePolicy(payload: ApplyDiscretePolicyPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "APPLY_DISCRETE_POLICY", requestId, payload }),
      expectState,
    );
  }

  startMegaproject(payload: StartMegaprojectPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "START_MEGAPROJECT", requestId, payload }),
      expectState,
    );
  }

  selectTech(payload: SelectTechPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "SELECT_TECH", requestId, payload }),
      expectState,
    );
  }

  startUniqueMegaproject(
    payload: StartUniqueMegaprojectPayload,
  ): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "START_UNIQUE_MEGAPROJECT", requestId, payload }),
      expectState,
    );
  }

  applyDiplomaticAction(
    payload: ApplyDiplomaticActionPayload,
  ): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "APPLY_DIPLOMATIC_ACTION", requestId, payload }),
      expectState,
    );
  }

  applyCyberAction(payload: ApplyCyberActionPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "APPLY_CYBER_ACTION", requestId, payload }),
      expectState,
    );
  }

  cancelMegaproject(payload: CancelMegaprojectPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "CANCEL_MEGAPROJECT", requestId, payload }),
      expectState,
    );
  }

  startReform(payload: StartReformPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "START_REFORM", requestId, payload }),
      expectState,
    );
  }

  reformAction(payload: ReformActionPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "REFORM_ACTION", requestId, payload }),
      expectState,
    );
  }

  appointMinister(payload: AppointMinisterPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "APPOINT_MINISTER", requestId, payload }),
      expectState,
    );
  }

  dismissMinister(payload: DismissMinisterPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "DISMISS_MINISTER", requestId, payload }),
      expectState,
    );
  }

  setMinisterMandate(payload: SetMinisterMandatePayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "SET_MINISTER_MANDATE", requestId, payload }),
      expectState,
    );
  }

  setMinisterDelegation(payload: SetMinisterDelegationPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "SET_MINISTER_DELEGATION", requestId, payload }),
      expectState,
    );
  }

  consolidateRegime(): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "CONSOLIDATE_REGIME", requestId, payload: {} }),
      expectState,
    );
  }

  rollbackAutocraticMeasures(): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "ROLLBACK_AUTOCRATIC_MEASURES", requestId, payload: {} }),
      expectState,
    );
  }

  resolveEvent(payload: ResolveEventPayload): Promise<SimulationStatePayload> {
    return this.request(
      (requestId) => ({ type: "RESOLVE_EVENT", requestId, payload }),
      expectState,
    );
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.transport.dispose();
    this.failAll(new SimulationClientError("DISPOSED", "El cliente de simulación fue liberado"));
  }

  private request<T>(
    build: (requestId: string) => SimulationRequest,
    read: (response: StateUpdatedResponse | SaveSnapshotResponse) => T,
  ): Promise<T> {
    if (this.disposed) {
      return Promise.reject(
        new SimulationClientError("DISPOSED", "El cliente de simulación fue liberado"),
      );
    }
    if (this.fatalError) {
      return Promise.reject(this.fatalError);
    }

    this.nextRequestId += 1;
    const requestId = `req_${this.nextRequestId}`;

    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, {
        onResponse: (response) => resolve(read(response)),
        reject,
      });
      try {
        this.transport.send(build(requestId));
      } catch (error) {
        this.pending.delete(requestId);
        reject(
          new SimulationClientError(
            "INTERNAL",
            error instanceof Error ? error.message : String(error),
          ),
        );
      }
    });
  }

  private handleResponse(response: SimulationResponse): void {
    if (response.type === "READY") {
      return;
    }

    if (response.type === "ERROR") {
      if (response.requestId === null) {
        this.failAll(new SimulationClientError("INTERNAL", response.error.message));
        return;
      }
      const pending = this.pending.get(response.requestId);
      if (!pending) {
        this.failAll(new SimulationClientError("INTERNAL", response.error.message));
        return;
      }
      this.pending.delete(response.requestId);
      pending.reject(new SimulationClientError(response.error.code, response.error.message));
      return;
    }

    const pending = this.pending.get(response.requestId);
    if (!pending) {
      this.failAll(
        new SimulationClientError(
          "INTERNAL",
          `Respuesta sin petición pendiente: ${response.requestId}`,
        ),
      );
      return;
    }
    this.pending.delete(response.requestId);

    try {
      pending.onResponse(response);
    } catch (error) {
      pending.reject(
        error instanceof SimulationClientError
          ? error
          : new SimulationClientError(
              "INTERNAL",
              error instanceof Error ? error.message : String(error),
            ),
      );
    }
  }

  private failAll(error: SimulationClientError): void {
    for (const pending of this.pending.values()) {
      pending.reject(error);
    }
    this.pending.clear();
  }
}

export interface SimulationClientOptions {
  /** Fuerza el transporte en memoria (tests de jsdom, SSR). */
  inMemory?: boolean;
  /** Inyecta un `Worker` ya creado; útil para entornos no estándar. */
  workerFactory?: () => Worker;
}

/**
 * Crea el cliente: Web Worker real cuando existe `Worker`, sesión en memoria en
 * caso contrario. El patrón `new URL` es estático para que Vite empaquete el worker.
 */
export function createSimulationClient(options: SimulationClientOptions = {}): SimulationClient {
  const inMemory = options.inMemory ?? typeof Worker === "undefined";
  let transport: Transport;
  if (inMemory) {
    transport = new InMemoryTransport();
  } else {
    const worker = options.workerFactory
      ? options.workerFactory()
      : new Worker(new URL("./simulation.worker.ts", import.meta.url), { type: "module" });
    transport = new WorkerTransport(worker);
  }
  return new SimulationClientImpl(transport);
}
