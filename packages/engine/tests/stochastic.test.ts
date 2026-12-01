import { describe, expect, it } from "vitest";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createRng } from "../src/core/rng";
import type { SectorId } from "../src/schema/simulationState";
import { sampleGlobalStochastics } from "../src/systems/stochastic";

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

/** Construye un config con las mismas settings sectoriales en otro orden de claves. */
function withSectorOrder(order: readonly SectorId[]): EngineConfig {
  const sectors = Object.fromEntries(
    order.map((id) => [id, ENGINE_CONFIG.economy.sectors[id]]),
  ) as EngineConfig["economy"]["sectors"];
  return {
    ...ENGINE_CONFIG,
    economy: { ...ENGINE_CONFIG.economy, sectors },
  };
}

describe("sampleGlobalStochastics", () => {
  it("asigna los draws en orden canónico sin importar el orden de claves del config", () => {
    const forward = withSectorOrder(SECTOR_IDS);
    const reversed = withSectorOrder([...SECTOR_IDS].reverse());

    for (const seed of ["victoria", "otra-semilla", "orden-de-claves"]) {
      expect(sampleGlobalStochastics(createRng(seed), reversed)).toEqual(
        sampleGlobalStochastics(createRng(seed), forward),
      );
    }
  });

  it("rellena con ceros en orden canónico cuando está desactivado", () => {
    const disabled = {
      ...ENGINE_CONFIG,
      stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
    } as unknown as EngineConfig;
    const reversed = withSectorOrder([...SECTOR_IDS].reverse());
    const config = { ...reversed, stochastic: disabled.stochastic };

    const sample = sampleGlobalStochastics(createRng("sin-consumo"), config);
    expect(Object.keys(sample.sectorGrowthDeltas)).toEqual([...SECTOR_IDS]);
    for (const delta of Object.values(sample.sectorGrowthDeltas)) {
      expect(delta).toBe(0);
    }
  });
});
