import {
  ENGINE_CONFIG,
  getActiveCrisisCountdowns,
  type PendingInteractiveEvent,
} from "@victoria/engine";
import { selectors, useGameStore } from "../../store/useGameStore";
import { AlertIcon } from "../icons/GameIcons";

export interface AlertBubblesProps {
  onOpenEvent: (event: PendingInteractiveEvent) => void;
  onOpenReforms: () => void;
  onOpenResources: () => void;
}

const RESOURCE_LABELS: Record<string, string> = {
  energy: "Energía",
  critical_minerals: "Minerales críticos",
  semiconductors: "Semiconductores",
  strategic_food: "Alimentos estratégicos",
  advanced_tech: "Tecnología avanzada",
};

export function AlertBubbles({
  onOpenEvent,
  onOpenReforms,
  onOpenResources,
}: AlertBubblesProps) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const difficulty = useGameStore(selectors.difficulty);

  if (!world || !playerCountryId) return null;
  const country = world.countries[playerCountryId];
  if (!country) return null;

  const pendingEvents = (world.pendingEvents ?? []).filter(
    (event) => event.countryId === playerCountryId,
  );
  const countdowns = getActiveCrisisCountdowns(country.crises, ENGINE_CONFIG, difficulty);
  const activeCrises = countdowns.filter((entry) => entry.status === "active");
  const politics = world.politicsV2?.[playerCountryId] ?? country.politicsV2;
  const weeksUntilElection = politics?.weeksUntilElection ?? world.parliament?.[playerCountryId]?.weeksUntilElection;
  const showElection =
    weeksUntilElection !== undefined && weeksUntilElection > 0 && weeksUntilElection <= 12;

  const recentlyCompleted = (country.regions ?? [])
    .flatMap((region) => region.megaprojects)
    .filter(
      (project) =>
        project.phase === "completed" &&
        project.completedTick !== undefined &&
        world.tick - project.completedTick <= 4,
    )
    .sort((a, b) => (b.completedTick ?? 0) - (a.completedTick ?? 0))
    .slice(0, 2);

  const balances = world.strategicResources?.balancesByCountry[playerCountryId];
  const deficits = balances
    ? (Object.entries(balances) as Array<[string, { uncoveredDeficit: number }]>).filter(
        ([, balance]) => balance.uncoveredDeficit >= 0.05,
      )
    : [];

  const hasAny =
    pendingEvents.length > 0 ||
    activeCrises.length > 0 ||
    politics?.civilWarActive === true ||
    showElection ||
    recentlyCompleted.length > 0 ||
    deficits.length > 0;

  if (!hasAny) {
    return <div data-testid="alert-bubbles" className="pointer-events-none absolute left-1/2 top-14 z-30 -translate-x-1/2" />;
  }

  const bubbleClass =
    "pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium shadow-lg shadow-slate-950/40 transition-colors";

  return (
    <div
      data-testid="alert-bubbles"
      role="region"
      aria-label="Alertas contextuales"
      className="pointer-events-none absolute left-1/2 top-14 z-30 flex max-w-[calc(100vw-18rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 px-2"
    >
      {pendingEvents.map((event) => (
        <button
          key={event.instanceId}
          type="button"
          data-testid={`alert-event-${event.instanceId}`}
          onClick={() => onOpenEvent(event)}
          className={`${bubbleClass} border-amber-500/70 bg-amber-950/90 text-amber-100 hover:bg-amber-900`}
        >
          <AlertIcon size={13} />
          <span className="max-w-64 truncate">Decisión pendiente: {event.title}</span>
        </button>
      ))}

      {activeCrises.map((entry) => (
        <button
          key={entry.crisis}
          type="button"
          data-testid={`alert-crisis-${entry.crisis}`}
          onClick={onOpenReforms}
          className={`${bubbleClass} border-rose-500/70 bg-rose-950/90 text-rose-100 hover:bg-rose-900`}
        >
          <AlertIcon size={13} />
          <span
            data-testid={`crisis-countdown-${entry.crisis}`}
            data-weeks-remaining={entry.weeksRemaining}
          >
            {entry.label}: {entry.weeksRemaining} semanas antes del Game Over
          </span>
        </button>
      ))}

      {politics?.civilWarActive ? (
        <button
          type="button"
          data-testid="alert-civil-war"
          onClick={onOpenReforms}
          className={`${bubbleClass} border-rose-700 bg-rose-950/90 text-rose-100 hover:bg-rose-900`}
        >
          <AlertIcon size={13} />
          <span
            data-testid="civil-war-countdown"
            data-weeks-remaining={politics.civilWarCountdownWeeks ?? 0}
          >
            {politics.civilWarCountdownWeeks ?? 0} semanas antes del Game Over
          </span>
        </button>
      ) : null}

      {showElection ? (
        <button
          type="button"
          data-testid="alert-election"
          onClick={onOpenReforms}
          className={`${bubbleClass} border-sky-500/70 bg-sky-950/90 text-sky-100 hover:bg-sky-900`}
        >
          Elección en {weeksUntilElection} sem.
        </button>
      ) : null}

      {recentlyCompleted.map((project) => (
        <span
          key={project.instanceId}
          data-testid={`alert-completed-${project.instanceId}`}
          className={`${bubbleClass} border-emerald-500/60 bg-emerald-950/85 text-emerald-200`}
        >
          Obra terminada: {project.definitionId}
        </span>
      ))}

      {deficits.map(([resource, balance]) => (
        <button
          key={resource}
          type="button"
          data-testid={`alert-deficit-${resource}`}
          onClick={onOpenResources}
          className={`${bubbleClass} border-orange-500/70 bg-orange-950/90 text-orange-100 hover:bg-orange-900`}
        >
          <AlertIcon size={13} />
          <span>
            Déficit de {RESOURCE_LABELS[resource] ?? resource}:{" "}
            {balance.uncoveredDeficit.toFixed(1)}
          </span>
        </button>
      ))}
    </div>
  );
}
