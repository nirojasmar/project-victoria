import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import type { DifficultyLevel } from "../config/difficulty";
import type { CountryProfile } from "../schema/countryProfile";
import type { DynamicEventCatalog, NewsTemplateCatalog } from "../schema/interactiveEvents";
import type { PolicyDecisions } from "../schema/simulationState";
import type { WorldEventCatalog } from "../schema/worldEvents";
import type {
  CountryId,
  SimulationMode,
  WorldDecisions,
  WorldMonthlyReport,
  WorldState,
} from "../schema/worldState";
import { createInitialWorldState } from "./initWorldState";
import { createRng } from "./rng";
import { stepWorld } from "./stepWorld";
import {
  appendWorldHistoryPoint,
  createWorldHistorySeries,
  type WorldHistorySeries,
} from "./worldHistory";

/** Proveedor de decisiones del jugador; recibe el mundo al inicio del tick. */
export type WorldPolicyProvider = (world: WorldState, countryId: CountryId) => PolicyDecisions;

/** Opciones de `runWorldSimulation`. */
export interface WorldRunOptions {
  /** Cantidad de meses a simular (entero ≥ 0). */
  months: number;
  /** Semilla determinista del generador pseudoaleatorio. */
  seed: string | number;
  mode?: SimulationMode;
  difficulty?: DifficultyLevel;
  /** País controlado por el jugador; debe ser jugable. */
  playerCountryId?: CountryId;
  /** Decisiones mensuales del jugador; por defecto no cambia políticas. */
  playerPolicyProvider?: WorldPolicyProvider;
  eventCatalog?: WorldEventCatalog;
  /** Catálogo de eventos interactivos aplicado en cada tick. */
  dynamicEventCatalog?: DynamicEventCatalog;
  /** Catálogo de plantillas del Buzón; sin él se usan textos fallback. */
  newsTemplates?: NewsTemplateCatalog;
  /** Elecciones del jugador reutilizadas en cada tick. */
  eventChoices?: Record<string, string>;
  /** Tick del hito configurable; por defecto `config.gameStatus.milestoneTicks`. */
  milestoneTick?: number;
  /** Tick de cierre de era; por defecto 9600 (año 2200). */
  endTick?: number;
  config?: EngineConfig;
}

/** Resultado de una simulación mundial. */
export interface WorldSimulationResult {
  finalState: WorldState;
  history: WorldHistorySeries;
  /** Informe del último mes simulado; `null` si `months` es 0. */
  lastReport: WorldMonthlyReport | null;
}

/**
 * Ejecuta una simulación mundial completa con semilla inyectada, historial
 * por tick y sin mutar los perfiles de entrada.
 */
export function runWorldSimulation(
  profiles: readonly CountryProfile[],
  options: WorldRunOptions,
): WorldSimulationResult {
  if (!Number.isInteger(options.months) || options.months < 0) {
    throw new RangeError("runWorldSimulation.months debe ser un entero ≥ 0");
  }

  const config = options.config ?? ENGINE_CONFIG;
  const rng = createRng(options.seed);
  let world = createInitialWorldState(profiles, {
    mode: options.mode ?? "sandbox",
    difficulty: options.difficulty,
    config,
    playerCountryId: options.playerCountryId,
    ...(options.milestoneTick !== undefined ? { milestoneTick: options.milestoneTick } : {}),
    ...(options.endTick !== undefined ? { endTick: options.endTick } : {}),
  });
  const history = createWorldHistorySeries(world.countryOrder);
  appendWorldHistoryPoint(history, world);

  const playerCountryId = options.playerCountryId;
  if (playerCountryId !== undefined) {
    const country = world.countries[playerCountryId];
    if (!country) {
      throw new RangeError(`runWorldSimulation: país desconocido "${playerCountryId}"`);
    }
    if (!country.playable) {
      throw new RangeError(`runWorldSimulation: "${playerCountryId}" no es jugable`);
    }
  }

  let lastReport: WorldMonthlyReport | null = null;

  for (let index = 0; index < options.months; index += 1) {
    const playerDecisions: WorldDecisions = {};
    if (playerCountryId !== undefined) {
      playerDecisions[playerCountryId] = options.playerPolicyProvider
        ? options.playerPolicyProvider(world, playerCountryId)
        : {};
    }

    const result = stepWorld(world, playerDecisions, rng, {
      config,
      eventCatalog: options.eventCatalog,
      dynamicEventCatalog: options.dynamicEventCatalog,
      newsTemplates: options.newsTemplates,
      eventChoices: options.eventChoices,
      playerCountryId,
    });
    world = result.world;
    lastReport = result.report;
    appendWorldHistoryPoint(history, world);
  }

  return { finalState: world, history, lastReport };
}
