import { useEffect, useRef } from "react";
import { selectors, useGameStore } from "../store/useGameStore";
import { createSaveGame } from "../persistence/saveSchema";
import { defaultSaveAdapter, shouldAutosave } from "../persistence/storage";

/** Guarda automáticamente en el almacenamiento del navegador al cerrar cada trimestre. */
export function useAutosave(): void {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const seed = useGameStore(selectors.seed);
  const simulationStepsApplied = useGameStore(selectors.simulationStepsApplied);
  const sessionId = useGameStore(selectors.sessionId);
  const previousTick = useRef<number | null>(null);
  const previousSteps = useRef<number | null>(null);
  const failedRef = useRef(false);
  const sessionRef = useRef(sessionId);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // Un fallo de una sesión anterior no suprime avisos en la partida nueva.
    if (sessionRef.current !== sessionId) {
      sessionRef.current = sessionId;
      failedRef.current = false;
    }
    const tick = world?.tick ?? null;
    const previous = previousTick.current;
    const steps = simulationStepsApplied;
    const lastSteps = previousSteps.current;
    previousTick.current = tick;
    previousSteps.current = steps;
    // Solo un avance real de `advanceMonths` puede disparar el autoguardado:
    // cargar o iniciar partida reinicia el contador a 0 y no escribe nada.
    if (tick === null || previous === null || steps === 0 || steps === lastSteps) return;
    if (!playerCountryId || !shouldAutosave(tick, previous)) return;

    const writeSession = sessionId;
    const requestSeq = ++requestSeqRef.current;
    void useGameStore.getState().exportSaveSnapshot().then(async (snapshot) => {
      if (!snapshot || !world) return;
      // Solo se descarta el snapshot si cambió la sesión, se desmontó o ya hay
      // una petición de autoguardado más reciente esperando para escribir.
      if (
        !mountedRef.current ||
        useGameStore.getState().sessionId !== writeSession ||
        requestSeq !== requestSeqRef.current
      ) {
        return;
      }
      const result = await defaultSaveAdapter.saveAutosave(
        createSaveGame(snapshot, { playerCountryId, seed, mode: world.mode }),
      );
      // Las escrituras ya iniciadas en esta sesión procesan su resultado aunque
      // la simulación haya avanzado mientras tanto.
      if (!mountedRef.current || useGameStore.getState().sessionId !== writeSession) {
        return;
      }
      if (result.ok) {
        failedRef.current = false;
        useGameStore.getState().dismissAutosaveError();
        return;
      }
      // Un fallo persistente no debe repetir la alerta en cada trimestre.
      if (!failedRef.current) {
        failedRef.current = true;
        useGameStore.getState().setAutosaveError(result.error);
      }
    });
  }, [world, playerCountryId, seed, simulationStepsApplied, sessionId]);
}
