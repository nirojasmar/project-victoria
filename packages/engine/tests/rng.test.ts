import { describe, expect, it } from "vitest";
import { createRng } from "../src/core/rng";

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
