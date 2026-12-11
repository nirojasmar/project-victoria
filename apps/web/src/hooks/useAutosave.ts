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
  const previousTick = useRef<number | null>(null);
  const previousSteps = useRef<number | null>(null);
  const failedRef = useRef(false);

  useEffect(() => {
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

    let cancelled = false;
    void useGameStore.getState().exportSaveSnapshot().then(async (snapshot) => {
      if (cancelled || !snapshot || !world) return;
      const result = await defaultSaveAdapter.saveAutosave(
        createSaveGame(snapshot, { playerCountryId, seed, mode: world.mode }),
      );
      if (cancelled) return;
      if (result.ok) {
        failedRef.current = false;
        return;
      }
      // Un fallo persistente no debe repetir la alerta en cada trimestre.
      if (!failedRef.current) {
        failedRef.current = true;
        useGameStore.setState({ error: result.error });
      }
    });
    return () => { cancelled = true; };
  }, [world, playerCountryId, seed, simulationStepsApplied]);
}
