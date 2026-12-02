import { describe, expect, it } from "vitest";
import { createRng, restoreRng } from "../src/core/rng";
import type { RngState } from "../src/core/rng";

describe("createRng", () => {
  it("reproduce la misma secuencia de 100 valores con la misma semilla", () => {
    const a = createRng("victoria");
    const b = createRng("victoria");
    const sequenceA = Array.from({ length: 100 }, () => a.next());
    const sequenceB = Array.from({ length: 100 }, () => b.next());
    expect(sequenceA).toEqual(sequenceB);
  });

  it("genera secuencias distintas con semillas distintas", () => {
    const a = createRng("alpha");
    const b = createRng("beta");
    const sequenceA = Array.from({ length: 100 }, () => a.next());
    const sequenceB = Array.from({ length: 100 }, () => b.next());
    expect(sequenceA).not.toEqual(sequenceB);
  });

  it("mantiene next() dentro de [0, 1)", () => {
    const rng = createRng(42);
    for (let i = 0; i < 1000; i += 1) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it("mantiene range() dentro de sus límites y es determinista", () => {
    const a = createRng("range");
    const b = createRng("range");
    for (let i = 0; i < 100; i += 1) {
      const value = a.range(-5, 12);
      expect(value).toBeGreaterThanOrEqual(-5);
      expect(value).toBeLessThan(12);
      expect(value).toBe(b.range(-5, 12));
    }
  });

  it("conserva el algoritmo para una semilla fija", () => {
    const rng = createRng("victoria");
    expect([rng.next(), rng.next(), rng.next()]).toEqual([
      0.9024698083132915, 0.7040287352001159, 0.41061816934331996,
    ]);
  });
});

describe("getState / restoreRng", () => {
  it("restaura la misma secuencia tras un round-trip JSON a 0 pasos", () => {
    const rng = createRng("fresh-save");
    const restored = restoreRng(JSON.parse(JSON.stringify(rng.getState())) as RngState);

    const expected = Array.from({ length: 10 }, () => rng.next());
    const actual = Array.from({ length: 10 }, () => restored.next());
    expect(actual).toEqual(expected);
  });

  it("restaura la misma secuencia tras un round-trip JSON", () => {
    const rng = createRng("save-test");
    for (let i = 0; i < 50; i += 1) rng.next();
    const saved = rng.getState();
    const restored = restoreRng(JSON.parse(JSON.stringify(saved)) as RngState);

    const expected = Array.from({ length: 100 }, () => rng.next());
    const actual = Array.from({ length: 100 }, () => restored.next());
    expect(actual).toEqual(expected);
  });

  it("el snapshot no comparte memoria con el generador en ejecución", () => {
    const rng = createRng("snapshot-isolation");
    const control = createRng("snapshot-isolation");
    for (let i = 0; i < 50; i += 1) {
      rng.next();
      control.next();
    }

    const saved = rng.getState();
    const mutable = saved.S as number[];
    const [first] = mutable;
    if (first === undefined) throw new Error("snapshot sin S");
    mutable[0] = (first + 1) % 256;

    expect(rng.next()).toBe(control.next());
  });

  it("mutar el estado deserializado no afecta a un RNG ya restaurado", () => {
    const rng = createRng("restore-isolation");
    for (let i = 0; i < 50; i += 1) rng.next();
    const copy = JSON.parse(JSON.stringify(rng.getState())) as { i: number; j: number; S: number[] };
    const restored = restoreRng(copy);

    copy.i = (copy.i + 1) % 256;
    const [first] = copy.S;
    if (first === undefined) throw new Error("snapshot sin S");
    copy.S[0] = (first + 1) % 256;

    const expected = rng.next();
    expect(restored.next()).toBe(expected);
  });

  it("dos RNGs restaurados desde el mismo snapshot avanzan de forma independiente", () => {
    const rng = createRng("independent");
    for (let i = 0; i < 20; i += 1) rng.next();
    const saved = JSON.parse(JSON.stringify(rng.getState())) as RngState;

    const a = restoreRng(saved);
    const b = restoreRng(saved);
    const control = restoreRng(saved);

    const controlFirst = control.next();
    expect(b.next()).toBe(controlFirst);

    for (let i = 0; i < 100; i += 1) a.next();
    // Avanzar `a` no debe mover a `b`: debe seguir en el segundo valor del snapshot.
    expect(b.next()).toBe(control.next());

    // Un RNG restaurado de nuevo no hereda el avance de ninguno de los dos.
    const fresh = restoreRng(saved);
    expect(fresh.next()).toBe(controlFirst);
  });

  it("rechaza estados inválidos", () => {
    const validS = (): number[] => Array.from({ length: 256 }, (_, index) => index);
    const invalidStates = [
      null,
      { i: 0, j: 0, S: [] },
      { i: 256, j: 0, S: [] },
      { i: 0, j: -1, S: validS() },
      { i: 0, j: 256, S: validS() },
      { i: 0, j: 0, S: [...validS().slice(1), NaN] },
      { i: 0, j: 0, S: [...validS().slice(1), -1] },
      { i: 0, j: 0, S: [...validS().slice(1), 256] },
      { i: 0, j: 0, S: [...validS().slice(1), 1.5] },
      { i: 0, j: 0, S: new Array<number>(256) },
      // 256 bytes válidos pero con duplicados: no es una permutación.
      { i: 0, j: 0, S: Array<number>(256).fill(0) },
      { i: 0, j: 0, S: [...validS().slice(0, 255), 0] },
    ];
    for (const state of invalidStates) {
      expect(() => restoreRng(state as unknown as RngState)).toThrow(TypeError);
    }
  });
});
