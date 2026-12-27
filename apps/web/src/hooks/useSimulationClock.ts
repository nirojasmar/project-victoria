import { useEffect } from "react";
import { selectors, useGameStore, type SimulationSpeed } from "../store/useGameStore";

/** Intervalo real entre semanas simuladas para cada velocidad (1x–5x). */
export const SIMULATION_INTERVAL_MS: Record<SimulationSpeed, number> = {
  1: 1450,
  2: 670,
  3: 330,
  4: 165,
  5: 85,
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
}

/**
 * Avanza una semana mientras la partida está en marcha y no hay una simulación
 * en curso. La pausa de la semana 480 la decide el store, que también corta el intervalo.
 * Atajos globales: Espacio alterna pausa, teclas 1–5 cambian la velocidad.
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
      void state.stepWeeks(1);
    }, SIMULATION_INTERVAL_MS[speed]);
    return () => clearInterval(interval);
  }, [isPlaying, isSimulating, speed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isTypingTarget(event.target)) {
        return;
      }
      const state = useGameStore.getState();
      if (state.screen !== "dashboard" || !state.world) {
        return;
      }
      if (event.code === "Space" || event.key === " ") {
        event.preventDefault();
        state.setPlaying(!state.isPlaying);
        return;
      }
      if (event.key >= "1" && event.key <= "5") {
        event.preventDefault();
        state.setSpeed(Number(event.key) as SimulationSpeed);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
