import {
  selectors,
  useGameStore,
  type DashboardTab,
} from "../../store/useGameStore";
import { nextTutorialMission, TUTORIAL_MISSIONS } from "../../lib/tutorialScenario";

const TAB_LABELS: Record<DashboardTab, string> = {
  overview: "Resumen",
  economy: "Economía",
  budget: "Presupuesto",
  resources: "Recursos",
  congress: "Congreso",
  trade: "Comercio y Mundo",
  journal: "Journal",
  charts: "Gráficas",
  inbox: "Buzón",
  cabinet: "Gabinete",
};

export interface TutorialMissionBannerProps {
  onNavigate?: (tab: DashboardTab) => void;
}

export function TutorialMissionBanner({ onNavigate }: TutorialMissionBannerProps = {}) {
  const isTutorialMode = useGameStore(selectors.isTutorialMode);
  const progress = useGameStore(selectors.tutorialProgress);
  const setActiveTab = useGameStore((state) => state.setActiveTab);
  const continueFreePlayFromTutorial = useGameStore(
    (state) => state.continueFreePlayFromTutorial,
  );
  const resetGame = useGameStore((state) => state.resetGame);

  if (!isTutorialMode) {
    return null;
  }

  const completed = progress.completedMissionIds;
  const active = nextTutorialMission(progress);
  const isComplete = active === null;

  return (
    <section
      data-testid="tutorial-banner"
      aria-label="Partida tutorial"
      className="rounded-xl border border-sky-700/60 bg-sky-950/40 p-4 shadow-lg shadow-slate-950/40 pointer-events-auto"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-sky-300">
          Partida tutorial · Colombia
        </h2>
        <span data-testid="tutorial-progress" className="text-sm font-semibold text-sky-200">
          {completed.length} / {TUTORIAL_MISSIONS.length}
        </span>
      </div>

      {isComplete ? (
        <div data-testid="tutorial-complete" className="mt-3 space-y-3">
          <p className="text-sm text-slate-100">
            🎉 ¡Has completado las 5 misiones! Ya conoces las palancas clave del gobierno.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="tutorial-continue-button"
              onClick={continueFreePlayFromTutorial}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500"
            >
              Continuar partida libremente
            </button>
            <button
              type="button"
              data-testid="tutorial-menu-button"
              onClick={resetGame}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
            >
              Volver al menú principal
            </button>
          </div>
        </div>
      ) : (
        <>
          <ol className="mt-3 space-y-1.5">
            {TUTORIAL_MISSIONS.map((mission, index) => {
              const status = completed.includes(mission.id)
                ? "completed"
                : mission.id === active.id
                  ? "active"
                  : "pending";
              return (
                <li
                  key={mission.id}
                  data-testid={`tutorial-mission-${mission.id}`}
                  data-status={status}
                  className={
                    status === "active"
                      ? "flex items-start gap-2 rounded-md bg-sky-900/50 px-2 py-1.5 text-sm text-sky-50"
                      : status === "completed"
                        ? "flex items-start gap-2 px-2 py-1 text-sm text-emerald-300"
                        : "flex items-start gap-2 px-2 py-1 text-sm text-slate-500"
                  }
                >
                  <span aria-hidden="true" className="w-4 shrink-0">
                    {status === "completed" ? "✓" : status === "active" ? "▸" : index + 1}
                  </span>
                  <span>
                    <span className="font-medium">
                      {index + 1}. {mission.title}
                    </span>
                    {status === "active" ? (
                      <span className="mt-0.5 block text-xs text-sky-200">{mission.hint}</span>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            data-testid="tutorial-shortcut-button"
            onClick={() => {
              setActiveTab(active.tab);
              onNavigate?.(active.tab);
            }}
            className="mt-3 rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-500"
          >
            Ir a {TAB_LABELS[active.tab]}
          </button>
        </>
      )}
    </section>
  );
}
