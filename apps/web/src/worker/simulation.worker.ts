import type { SimulationRequest } from "./protocol";
import { SimulationSession, handleSimulationRequest } from "./simulationSession";

/**
 * Superficie mínima del scope de un Web Worker que usa este módulo. Se declara
 * aquí en lugar de depender de `lib.webworker` para no mezclar tipos DOM.
 */
interface WorkerScope {
  postMessage(message: unknown): void;
  addEventListener(
    type: "message",
    listener: (event: MessageEvent<SimulationRequest | unknown>) => void,
  ): void;
}

const scope = self as unknown as WorkerScope;
const session = new SimulationSession();

scope.addEventListener("message", (event) => {
  scope.postMessage(handleSimulationRequest(session, event.data));
});

scope.postMessage({ type: "READY" });
