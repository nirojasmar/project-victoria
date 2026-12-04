import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite } from "../core/math";
import type { Rng } from "../core/rng";
import type { SectorId } from "../schema/simulationState";

/** Shocks aleatorios globales de un tick, en decimal y con media cero. */
export interface GlobalStochasticSample {
  /** Variación del precio del petróleo, en `[-amplitud, +amplitud]`. */
  oilPriceDelta: number;
  /** Variación del crecimiento anual de la demanda global. */
  globalDemandGrowthDelta: number;
  /** Micro-shock de crecimiento mensual aplicable a cada sector. */
  sectorGrowthDeltas: Record<SectorId, number>;
}

/**
 * Sectores en orden canónico, idéntico al orden de `ENGINE_CONFIG.economy.sectors`.
 * Fijarlo evita que el orden de inserción de claves de un `EngineConfig` altere
 * a qué sector va cada draw sembrado. Si se añade un sector, actualizar ambos.
 */
const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

function zeroSample(): GlobalStochasticSample {
  const sectorGrowthDeltas = {} as Record<SectorId, number>;
  for (const sector of SECTOR_IDS) {
    sectorGrowthDeltas[sector] = 0;
  }
  return { oilPriceDelta: 0, globalDemandGrowthDelta: 0, sectorGrowthDeltas };
}

function nonNegativeAmplitude(value: number, label: string): number {
  const amplitude = assertFinite(value, label);
  if (amplitude < 0) {
    throw new RangeError(`${label} must be >= 0, received ${amplitude}`);
  }
  return amplitude;
}

/**
 * Muestrea las perturbaciones estocásticas globales del tick con el `rng`
 * inyectado. Cada valor es uniforme y centrado en cero dentro de su amplitud
 * configurada, de modo que la media esperada es nula y el determinismo depende
 * solo de la semilla. Con `config.stochastic.enabled = false` devuelve ceros
 * sin consumir el generador.
 */
export function sampleGlobalStochastics(
  rng: Rng,
  config: EngineConfig = ENGINE_CONFIG,
  shockSeverityMultiplier = 1,
): GlobalStochasticSample {
  const { enabled, oilPriceAmplitude, sectorGrowthAmplitude, demandGrowthAmplitude } =
    config.stochastic;
  if (!enabled) {
    return zeroSample();
  }

  const difficultyScale = nonNegativeAmplitude(
    shockSeverityMultiplier,
    "difficulty.shockSeverityMultiplier",
  );
  const scale = (1 / Math.sqrt(config.time.weeksPerMonth)) * difficultyScale;
  const oilAmplitude =
    nonNegativeAmplitude(oilPriceAmplitude, "stochastic.oilPriceAmplitude") * scale;
  const sectorAmplitude =
    nonNegativeAmplitude(sectorGrowthAmplitude, "stochastic.sectorGrowthAmplitude") * scale;
  const demandAmplitude =
    nonNegativeAmplitude(demandGrowthAmplitude, "stochastic.demandGrowthAmplitude") * scale;

  const oilPriceDelta = rng.range(-oilAmplitude, oilAmplitude);
  const globalDemandGrowthDelta = rng.range(-demandAmplitude, demandAmplitude);
  const sectorGrowthDeltas = {} as Record<SectorId, number>;
  for (const sector of SECTOR_IDS) {
    sectorGrowthDeltas[sector] = rng.range(-sectorAmplitude, sectorAmplitude);
  }

  return { oilPriceDelta, globalDemandGrowthDelta, sectorGrowthDeltas };
}
