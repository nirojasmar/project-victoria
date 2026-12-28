import type { CountryId, WorldState } from "@victoria/engine";

/** País, dificultad y semilla fija de la partida tutorial (~16 semanas). */
export const TUTORIAL_SCENARIO = {
  playerCountryId: "COL" as CountryId,
  difficulty: "easy",
  mode: "sandbox",
  seed: "tutorial-2022",
} as const;

export type TutorialMissionId =
  | "causal-insight"
  | "inflation-control"
  | "fiscal-balance"
  | "security-investment"
  | "inbox-response";

/** Señales de interacción de UI que el motor no puede observar por sí solo. */
export type TutorialSignal =
  | "causal-tooltip-opened"
  | "policy-adjusted"
  | "journal-visited";

export type TutorialSignals = Record<TutorialSignal, boolean>;

export type TutorialBudgetKey = "infrastructure" | "defense" | "adminAndJustice";

export type TutorialBudgetSnapshot = Record<TutorialBudgetKey, number>;

export interface TutorialProgress {
  completedMissionIds: TutorialMissionId[];
  signals: TutorialSignals;
  /** Tick en el que empezó la misión activa. */
  activeMissionStartedTick: number;
  /** Saldo fiscal al activarse la misión de saldo; `null` si no aplica. */
  fiscalBaseline: number | null;
  /** Presupuestos al activarse la misión de inversión; `null` si no aplica. */
  budgetBaseline: TutorialBudgetSnapshot | null;
}

export interface TutorialMission {
  id: TutorialMissionId;
  title: string;
  hint: string;
  /** Pestaña sugerida para resolverla. */
  tab: "overview" | "economy" | "budget" | "journal" | "inbox";
}

export const TUTORIAL_MISSIONS: readonly TutorialMission[] = [
  {
    id: "causal-insight",
    title: "Inspeccionar causa y efecto",
    hint: "Haz clic en una tarjeta de KPI de la barra superior (p. ej. Inflación) para abrir su desglose causal.",
    tab: "overview",
  },
  {
    id: "inflation-control",
    title: "Controlar la inflación",
    hint: "Abre Economía, elige Postura Comercial → Libre Comercio o Apertura Selectiva, pulsa Confirmar cambio y avanza 4 semanas con +1 sem.",
    tab: "economy",
  },
  {
    id: "fiscal-balance",
    title: "Mejorar el saldo fiscal",
    hint: "En Economía, sube la Carga Tributaria a Alta (o recorta un gasto), confirma y avanza 4 semanas con +1 sem.",
    tab: "economy",
  },
  {
    id: "security-investment",
    title: "Invertir en Seguridad / Infraestructura",
    hint: "En Economía, sube Infraestructura y Energía, Seguridad y Justicia o Defensa y confirma; luego abre el Journal.",
    tab: "economy",
  },
  {
    id: "inbox-response",
    title: "Responder al Buzón",
    hint: "Abre el Buzón, entra a un mensaje con decisión pendiente y elige una opción.",
    tab: "inbox",
  },
];

const EMPTY_SIGNALS: TutorialSignals = {
  "causal-tooltip-opened": false,
  "policy-adjusted": false,
  "journal-visited": false,
};

export function createInitialTutorialProgress(startTick = 0): TutorialProgress {
  return {
    completedMissionIds: [],
    signals: { ...EMPTY_SIGNALS },
    activeMissionStartedTick: startTick,
    fiscalBaseline: null,
    budgetBaseline: null,
  };
}

export function nextTutorialMission(progress: TutorialProgress): TutorialMission | null {
  return TUTORIAL_MISSIONS.find((mission) => !progress.completedMissionIds.includes(mission.id)) ?? null;
}

function budgetSnapshot(world: WorldState, playerCountryId: CountryId): TutorialBudgetSnapshot {
  const budget = world.countries[playerCountryId]?.fiscal.budgetPctGdp;
  return {
    infrastructure: budget?.infrastructure ?? 0,
    defense: budget?.defense ?? 0,
    adminAndJustice: budget?.adminAndJustice ?? 0,
  };
}

function missionSatisfied(
  missionId: TutorialMissionId,
  world: WorldState,
  playerCountryId: CountryId,
  progress: TutorialProgress,
): boolean {
  const country = world.countries[playerCountryId];
  if (!country) {
    return false;
  }
  const weeksSinceStart = world.tick - progress.activeMissionStartedTick;
  switch (missionId) {
    case "causal-insight":
      return progress.signals["causal-tooltip-opened"];
    case "inflation-control": {
      const tradeStance =
        world.discretePolicies?.[playerCountryId]?.tradeStance ??
        country.discretePolicies?.tradeStance;
      return (
        progress.signals["policy-adjusted"] &&
        (tradeStance === "free_trade" || tradeStance === "selective_openness") &&
        weeksSinceStart >= 4
      );
    }
    case "fiscal-balance":
      return (
        progress.signals["policy-adjusted"] &&
        weeksSinceStart >= 4 &&
        progress.fiscalBaseline !== null &&
        country.lastFiscalBalanceBillions > progress.fiscalBaseline
      );
    case "security-investment": {
      if (!progress.signals["journal-visited"] || progress.budgetBaseline === null) {
        return false;
      }
      const budgets = country.fiscal.budgetPctGdp;
      return (
        budgets.infrastructure > progress.budgetBaseline.infrastructure ||
        budgets.defense > progress.budgetBaseline.defense ||
        budgets.adminAndJustice > progress.budgetBaseline.adminAndJustice
      );
    }
    case "inbox-response":
      return world.resolvedEvents.some(
        (event) =>
          event.countryId === playerCountryId &&
          event.resolvedBy === "player" &&
          event.tick >= progress.activeMissionStartedTick,
      );
  }
}

export interface EvaluateTutorialArgs {
  world: WorldState;
  playerCountryId: CountryId;
  progress: TutorialProgress;
  signals?: TutorialSignals;
}

/**
 * Evalúa las misiones en orden y devuelve un progreso nuevo. Es monótono: una
 * misión completada nunca se pierde. Las líneas base se capturan al activarse
 * cada misión para que el jugador deba mejorar desde ese punto.
 */
export function evaluateTutorialProgress({
  world,
  playerCountryId,
  progress,
  signals,
}: EvaluateTutorialArgs): TutorialProgress {
  const country = world.countries[playerCountryId];
  if (!country) {
    return progress;
  }

  let mergedSignals = signals ?? progress.signals;
  const completed = new Set(progress.completedMissionIds);
  let startedTick = progress.activeMissionStartedTick;
  let fiscalBaseline = progress.fiscalBaseline;
  let budgetBaseline = progress.budgetBaseline;

  for (const mission of TUTORIAL_MISSIONS) {
    if (completed.has(mission.id)) {
      continue;
    }
    if (mission.id === "fiscal-balance" && fiscalBaseline === null) {
      fiscalBaseline = country.lastFiscalBalanceBillions;
    }
    if (mission.id === "security-investment" && budgetBaseline === null) {
      budgetBaseline = budgetSnapshot(world, playerCountryId);
    }
    const current: TutorialProgress = {
      completedMissionIds: [...completed],
      signals: mergedSignals,
      activeMissionStartedTick: startedTick,
      fiscalBaseline,
      budgetBaseline,
    };
    if (!missionSatisfied(mission.id, world, playerCountryId, current)) {
      break;
    }
    completed.add(mission.id);
    startedTick = world.tick;
    fiscalBaseline = null;
    budgetBaseline = null;
    const next = TUTORIAL_MISSIONS.find((candidate) => !completed.has(candidate.id));
    if (next?.id === "fiscal-balance") {
      fiscalBaseline = country.lastFiscalBalanceBillions;
      // La señal de UI debe re-emitirse dentro de esta misión, no heredarse.
      mergedSignals = { ...mergedSignals, "policy-adjusted": false };
    }
    if (next?.id === "security-investment") {
      budgetBaseline = budgetSnapshot(world, playerCountryId);
      mergedSignals = { ...mergedSignals, "journal-visited": false };
    }
  }

  const completedMissionIds = TUTORIAL_MISSIONS.filter((mission) =>
    completed.has(mission.id),
  ).map((mission) => mission.id);
  const unchanged =
    completedMissionIds.length === progress.completedMissionIds.length &&
    startedTick === progress.activeMissionStartedTick &&
    fiscalBaseline === progress.fiscalBaseline &&
    budgetBaseline === progress.budgetBaseline &&
    mergedSignals === progress.signals;
  if (unchanged) {
    return progress;
  }
  return {
    completedMissionIds,
    signals: mergedSignals,
    activeMissionStartedTick: startedTick,
    fiscalBaseline,
    budgetBaseline,
  };
}
