import seedrandom from "seedrandom";

/**
 * Snapshot opaco y serializable a JSON del estado del `Rng`.
 * Trátalo como un valor opaco: no leas ni modifiques sus campos.
 */
export interface RngState {
  readonly i: number;
  readonly j: number;
  readonly S: readonly number[];
}

/** Generador pseudoaleatorio determinista inyectado en los sistemas de simulación. */
export interface Rng {
  /** Siguiente valor en `[0, 1)`. */
  next(): number;
  /** Siguiente valor en `[min, max)`. */
  range(min: number, max: number): number;
  /** Snapshot del estado actual, sin memoria compartida con el generador. */
  getState(): RngState;
}

/** Forma mínima que necesitamos de `seedrandom` con `{ state: true }`. */
interface StatefulRandom {
  (): number;
  state(): RngState;
}

const ARC4_STATE_SIZE = 256;

function snapshot(state: RngState): RngState {
  return { i: state.i, j: state.j, S: [...state.S] };
}

function isByte(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255;
}

/** Valida un estado deserializado antes de reanudar la secuencia. */
function assertValidState(state: unknown): asserts state is RngState {
  if (typeof state !== "object" || state === null) {
    throw new TypeError("RngState inválido: se esperaba un objeto con i, j y S");
  }
  const { i, j, S } = state as { i?: unknown; j?: unknown; S?: unknown };
  if (!isByte(i) || !isByte(j)) {
    throw new TypeError("RngState inválido: i y j deben ser enteros en [0, 255]");
  }
  if (!Array.isArray(S) || S.length !== ARC4_STATE_SIZE) {
    throw new TypeError(`RngState inválido: S debe contener ${ARC4_STATE_SIZE} enteros en [0, 255]`);
  }
  // Indexado a propósito: every() omite los huecos de un arreglo disperso y los deja pasar.
  const values = new Set<number>();
  for (let index = 0; index < ARC4_STATE_SIZE; index += 1) {
    const value = S[index];
    if (!isByte(value)) {
      throw new TypeError(`RngState inválido: S debe contener ${ARC4_STATE_SIZE} enteros en [0, 255]`);
    }
    values.add(value);
  }
  // 256 bytes distintos en [0, 255] son necesariamente una permutación. Sin esto,
  // seedrandom puede quedar atrapado en un ciclo infinito al reanudar la secuencia.
  if (values.size !== ARC4_STATE_SIZE) {
    throw new TypeError(
      `RngState inválido: S debe ser una permutación de 0..${ARC4_STATE_SIZE - 1}`,
    );
  }
}

function wrap(random: StatefulRandom): Rng {
  return {
    next: () => random(),
    range: (min, max) => min + random() * (max - min),
    getState: () => snapshot(random.state()),
  };
}

/** Crea un `Rng` reproducible: la misma semilla devuelve siempre la misma secuencia. */
export function createRng(seed: string | number): Rng {
  return wrap(seedrandom(String(seed), { state: true }));
}

/** Reanuda un `Rng` desde un snapshot de `getState()` (serializable a JSON). */
export function restoreRng(state: RngState): Rng {
  assertValidState(state);
  return wrap(seedrandom("", { state: { i: state.i, j: state.j, S: [...state.S] } }));
}
