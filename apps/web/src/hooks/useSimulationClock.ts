import { useEffect } from "react";
import { selectors, useGameStore, type SimulationSpeed } from "../store/useGameStore";

/** Intervalo real entre semanas simuladas para cada velocidad. */
export const SIMULATION_INTERVAL_MS: Record<SimulationSpeed, number> = {
  1: 1200,
  2: 600,
  4: 250,
};

/**
 * Avanza una semana mientras la partida está en marcha y no hay una simulación
 * en curso. La pausa de la semana 480 la decide el store, que también corta el intervalo.
 */
export function useSimulationClock(): void {
  const isPlaying = useGameStore(selectors.isPlaying);
  const isSimulating = useGameStore(selectors.isSimulating);
  const speed = useGameStore(selectors.speed);

  useEffect(() => {
    if (!isPlaying || isSimulating) {
      return;
    }
    const interval = setInterval(() => {
      // El efecto se limpia al pausar, pero un tick ya programado no debe avanzar.
      const state = useGameStore.getState();
      if (!state.isPlaying) {
        return;
      }
      void state.advanceMonths(1);
    }, SIMULATION_INTERVAL_MS[speed]);
    return () => clearInterval(interval);
  }, [isPlaying, isSimulating, speed]);
}
