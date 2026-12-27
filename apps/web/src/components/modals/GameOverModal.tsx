import { CRISIS_LABELS, DEFAULT_END_TICK } from "@victoria/engine";
import { getCountryProfile } from "../../lib/countryCatalog";
import {
  formatBillionsUsd,
  formatIndex,
  formatPercent,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

const CAUSE_LABELS: Record<string, string> = {
  anarchy_civil_war: "Guerra Civil / Anarquía",
  economic_collapse: "Colapso económico",
  milestone_reached: "Hito de 10 años",
  end_of_era_2200: "Fin de la era (año 2200)",
};

export function GameOverModal() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const isSimulating = useGameStore(selectors.isSimulating);
  const resetGame = useGameStore((state) => state.resetGame);
  const continueAfterMilestone = useGameStore((state) => state.continueAfterMilestone);

  const status = world?.gameStatus?.status;
  if (!world || !status || status === "playing") {
    return null;
  }

  const country = playerCountryId ? world.countries[playerCountryId] : undefined;
  const countryName = playerCountryId
    ? (getCountryProfile(playerCountryId)?.name ?? country?.name ?? playerCountryId)
    : "Tu país";
  const cause = world.gameStatus.cause;
  const defeated =
    status === "defeat" ||
    status === "anarchy_civil_war" ||
    status === "economic_collapse" ||
    cause === "anarchy_civil_war" ||
    cause === "economic_collapse";
  const endOfEra = cause === "end_of_era_2200";
  const milestone = status === "milestone_reached" && !endOfEra;
  const endTick = world.gameStatus.endTick ?? world.endTick ?? DEFAULT_END_TICK;
  const currentTick = world.gameStatus.tick ?? world.tick;
  const defeatCause = cause ?? (status === "anarchy_civil_war" ? "anarchy_civil_war" : status === "economic_collapse" ? "economic_collapse" : undefined);

  const title = defeated
    ? defeatCause === "anarchy_civil_war"
      ? `Guerra Civil y anarquía en ${countryName}`
      : `Colapso económico de ${countryName}`
    : endOfEra
      ? `${countryName} llegó al fin de la era (año 2200)`
      : `${countryName} completó 10 años`;

  const defaultReason = defeated
    ? defeatCause === "anarchy_civil_war"
      ? "La Guerra Civil alcanzó su cuenta regresiva final y el Estado colapsó en anarquía."
      : "La crisis económica se mantuvo activa hasta el colapso y el gobierno no pudo sostenerse."
    : endOfEra
      ? `La simulación alcanzó el tick final ${endTick} (año 2200).`
      : "La simulación alcanzó la semana 480. Puedes continuar en modo sandbox libre o iniciar una nueva partida.";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gameover-title"
        data-testid="gameover-modal"
        className={`max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-2xl border p-6 shadow-2xl ${
          defeated ? "border-rose-700 bg-slate-900" : "border-sky-600 bg-slate-900"
        }`}
      >
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">
            {defeated ? "Partida terminada" : endOfEra ? "Fin de la era · Año 2200" : "Hito de 10 años"}
          </p>
          <h2 id="gameover-title" className="text-2xl font-bold text-slate-50">
            {title}
          </h2>
          <p className="text-sm text-slate-300" data-testid="gameover-reason">
            {world.gameStatus.reason ?? defaultReason}
          </p>
        </header>

        {defeated ? (
          <dl className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate-400">Causa</dt>
              <dd data-testid="gameover-cause" className="font-medium text-slate-100">
                {defeatCause ? (CAUSE_LABELS[defeatCause] ?? defeatCause) : "Colapso económico"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Crisis</dt>
              <dd className="font-medium text-slate-100">
                {world.gameStatus.crisisType
                  ? CRISIS_LABELS[world.gameStatus.crisisType]
                  : "Guerra Civil / Colapso"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Semana</dt>
              <dd className="font-medium text-slate-100">
                {currentTick}/{endTick}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Año</dt>
              <dd className="font-medium text-slate-100">{world.year}</dd>
            </div>
          </dl>
        ) : (
          <p
            data-testid="gameover-tick"
            className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300"
          >
            Semana {currentTick}/{endTick} · Año {world.year}
            {endOfEra
              ? " · Se alcanzó el horizonte de la era 2000–2200."
              : " · Puedes continuar en modo sandbox libre."}
          </p>
        )}

        {country ? (
          <section aria-label="Resumen de gestión" className="space-y-3">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-400">
              Resumen de gestión
            </h3>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-lg border border-slate-800 p-3">
                <dt className="text-slate-400">PIB</dt>
                <dd className="font-semibold text-slate-100">
                  {formatBillionsUsd(country.economy.gdpBillionsUsd)}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 p-3">
                <dt className="text-slate-400">Inflación</dt>
                <dd className="font-semibold text-slate-100">
                  {formatPercent(country.economy.inflationRate)}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 p-3">
                <dt className="text-slate-400">Desempleo</dt>
                <dd className="font-semibold text-slate-100">
                  {formatPercent(country.economy.unemploymentRate)}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 p-3">
                <dt className="text-slate-400">Deuda / PIB</dt>
                <dd className="font-semibold text-slate-100">
                  {formatPercent(country.fiscal.debtToGdpRatio)}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 p-3">
                <dt className="text-slate-400">Aprobación</dt>
                <dd className="font-semibold text-slate-100">
                  {formatIndex(country.politics.governmentApproval)}/100
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 p-3">
                <dt className="text-slate-400">Estabilidad social</dt>
                <dd className="font-semibold text-slate-100">
                  {formatIndex(country.politics.socialStability)}/100
                </dd>
              </div>
            </dl>
          </section>
        ) : null}

        <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-800 pt-4">
          {milestone ? (
            <button
              type="button"
              disabled={isSimulating}
              onClick={() => void continueAfterMilestone()}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Seguir en modo sandbox
            </button>
          ) : null}
          <button
            type="button"
            onClick={resetGame}
            className={`rounded-lg px-4 py-2 text-sm font-semibold ${
              defeated || endOfEra
                ? "bg-rose-600 text-white hover:bg-rose-500"
                : "border border-slate-700 text-slate-200 hover:bg-slate-800"
            }`}
          >
            Nueva partida
          </button>
        </footer>
      </div>
    </div>
  );
}
