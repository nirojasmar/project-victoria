import { ENGINE_CONFIG, getActiveCrisisCountdowns } from "@victoria/engine";
import { formatIndex } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

export type CrisisDrawerTarget = "economy" | "reforms";

export interface CrisisBannerProps {
  onOpenDrawer?: (drawer: CrisisDrawerTarget) => void;
}

const DEFEAT_CAUSE_LABELS = {
  economic_collapse: "colapso económico",
  anarchy_civil_war: "anarquía / Guerra Civil",
} as const;

/** Franja roja fija bajo la TopBar con la cuenta regresiva exacta antes del Game Over. */
export function CrisisBanner({ onOpenDrawer }: CrisisBannerProps) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const difficulty = useGameStore(selectors.difficulty);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const countdowns = getActiveCrisisCountdowns(country.crises, ENGINE_CONFIG, difficulty);
  const politics = world.politicsV2?.[playerCountryId] ?? country.politicsV2;
  const civilWarActive = politics?.civilWarActive === true;
  const civilWarWeeks = politics?.civilWarCountdownWeeks;

  if (countdowns.length === 0 && !civilWarActive) {
    return null;
  }

  return (
    <div
      role="alert"
      data-testid="crisis-banner"
      className="z-20 border-b border-rose-700 bg-rose-950/95 px-4 py-1.5 text-xs text-rose-100 shadow-lg shadow-rose-950/30"
    >
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {countdowns.map((entry) => (
            <li
              key={entry.crisis}
              data-testid={`crisis-countdown-${entry.crisis}`}
              data-weeks-remaining={entry.weeksRemaining}
              className="flex flex-wrap items-center gap-1"
            >
              <span aria-hidden="true">{entry.status === "active" ? "🚨" : "⚠️"}</span>
              <strong>{entry.label}</strong>
              <span>
                — {entry.status === "active" ? "crisis activa" : "en aviso"} —{" "}
                <strong data-testid={`crisis-weeks-remaining-${entry.crisis}`}>
                  {entry.weeksRemaining} {entry.weeksRemaining === 1 ? "semana" : "semanas"}
                </strong>{" "}
                antes del Game Over ({DEFEAT_CAUSE_LABELS[entry.defeatCause]}; ventana{" "}
                {entry.severityWeeks}/{entry.totalDefeatWeeks} sem.)
              </span>
            </li>
          ))}
          {civilWarActive ? (
            <li
              data-testid="civil-war-countdown"
              data-weeks-remaining={civilWarWeeks ?? 0}
              className="flex flex-wrap items-center gap-1 font-semibold"
            >
              <span aria-hidden="true">⚔️</span>
              <strong>Guerra Civil activa</strong>
              <span>
                — quedan{" "}
                <strong data-testid="civil-war-weeks-remaining">
                  {civilWarWeeks ?? 0} {civilWarWeeks === 1 ? "semana" : "semanas"}
                </strong>{" "}
                antes del Game Over (anarquía; deriva autocrática {formatIndex(politics?.autocraticDrift ?? 0)}
                /100)
              </span>
            </li>
          ) : null}
        </ul>
        {onOpenDrawer ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="crisis-open-economy"
              onClick={() => onOpenDrawer("economy")}
              className="rounded-md border border-rose-400/60 bg-rose-900/60 px-2.5 py-1 text-[11px] font-semibold text-rose-50 hover:bg-rose-800"
            >
              Abrir Economía
            </button>
            <button
              type="button"
              data-testid="crisis-open-reforms"
              onClick={() => onOpenDrawer("reforms")}
              className="rounded-md border border-rose-400/60 bg-rose-900/60 px-2.5 py-1 text-[11px] font-semibold text-rose-50 hover:bg-rose-800"
            >
              Abrir Reformas
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
