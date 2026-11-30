import type { CountryProfile } from "../schema/countryProfile";
import type {
  MonthlyReport,
  PolicyDecisions,
  SingleCountryWorldState,
} from "../schema/simulationState";
import { appendHistoryPoint, createHistorySeries, type HistorySeries } from "./history";
import { createInitialState } from "./initState";
import { createRng } from "./rng";
import { step } from "./step";

/** Decide las políticas de cada mes a partir del estado del tick en curso. */
export type PolicyProvider = (state: SingleCountryWorldState) => PolicyDecisions;

export interface RunSimulationOptions {
  /** Número de ticks mensuales a simular (entero no negativo). */
  months: number;
  /** Semilla reproducible, string o número. */
  seed: string | number;
  /** Políticas por tick; sin proveedor se simula sin intervención. */
  policyProvider?: PolicyProvider;
}

export interface SimulationResult {
  /** Estado tras el último tick (el inicial si `months` es 0). */
  finalState: SingleCountryWorldState;
  /** Series con `months + 1` puntos: tick 0 y cada tick simulado. */
  history: HistorySeries;
  /** Informe del último tick simulado; `null` si no se simuló ninguno. */
  lastReport: MonthlyReport | null;
}

/**
 * Ejecuta `months` ticks mensuales desde el estado inicial del perfil.
 *
 * Función pura: no muta `profile` ni los estados intermedios, y toda la
 * aleatoriedad entra por el `rng` sembrado con `seed`.
 */
export function runSimulation(
  profile: CountryProfile,
  options: RunSimulationOptions,
): SimulationResult {
  const { months, seed, policyProvider } = options;
  if (!Number.isInteger(months) || months < 0) {
    throw new RangeError(`runSimulation.months debe ser un entero >= 0, recibido ${months}`);
  }

  const rng = createRng(seed);
  const history = createHistorySeries();
  let state = createInitialState(profile);
  appendHistoryPoint(history, state);

  let lastReport: MonthlyReport | null = null;
  for (let tick = 0; tick < months; tick += 1) {
    const decisions = policyProvider ? policyProvider(state) : {};
    const result = step(state, decisions, rng);
    state = result.state;
    lastReport = result.report;
    appendHistoryPoint(history, state);
  }

  return { finalState: state, history, lastReport };
}
