import seedrandom from "seedrandom";

/** Generador pseudoaleatorio determinista inyectado en los sistemas de simulación. */
export interface Rng {
  /** Siguiente valor en `[0, 1)`. */
  next(): number;
  /** Siguiente valor en `[min, max)`. */
  range(min: number, max: number): number;
}

/** Crea un `Rng` reproducible: la misma semilla devuelve siempre la misma secuencia. */
export function createRng(seed: string | number): Rng {
  const random = seedrandom(String(seed));
  return {
    next: () => random(),
    range: (min, max) => min + random() * (max - min),
  };
}
