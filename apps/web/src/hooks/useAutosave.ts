import { useEffect, useRef } from "react";
import { selectors, useGameStore } from "../store/useGameStore";
import { createSaveGame } from "../persistence/saveSchema";
import { saveAutosave, shouldAutosave } from "../persistence/storage";

/** Guarda automáticamente en localStorage al cerrar cada trimestre. */
export function useAutosave(): void {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const seed = useGameStore(selectors.seed);
  const previousTick = useRef<number | null>(null);

  useEffect(() => {
    const tick = world?.tick ?? null;
    const previous = previousTick.current;
    previousTick.current = tick;

    if (tick === null || previous === null || tick <= previous) {
      return;
    }
    if (!playerCountryId || !shouldAutosave(tick)) {
      return;
    }

    let cancelled = false;
    void useGameStore
      .getState()
      .exportSaveSnapshot()
      .then((snapshot) => {
        if (cancelled || !snapshot || !world) {
          return;
        }
        saveAutosave(
          createSaveGame(snapshot, {
            playerCountryId,
            seed,
            mode: world.mode,
          }),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [world, playerCountryId, seed]);
}
