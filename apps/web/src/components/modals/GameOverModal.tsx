import { CRISIS_LABELS } from "@victoria/engine";
import { getCountryProfile } from "../../lib/countryCatalog";
import {
  formatBillionsUsd,
  formatDateLabel,
  formatIndex,
  formatPercent,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

export function GameOverModal() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const isSimulating = useGameStore(selectors.isSimulating);
  const resetGame = useGameStore((state) => state.resetGame);
  const continueAfterMilestone = useGameStore((state) => state.continueAfterMilestone);

  const status = world?.gameStatus.status;
  if (!world || (status !== "defeat" && status !== "milestone_reached")) {
    return null;
  }

  const country = playerCountryId ? world.countries[playerCountryId] : undefined;
  const countryName = playerCountryId
    ? (getCountryProfile(playerCountryId)?.name ?? country?.name ?? playerCountryId)
    : "Tu país";
  const defeated = status === "defeat";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gameover-title"
        data-testid="gameover-modal"
        className={`w-full max-w-2xl space-y-5 rounded-2xl border p-6 shadow-2xl ${
          defeated
            ? "border-rose-700 bg-slate-900"
            : "border-sky-600 bg-slate-900"
        }`}
      >
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-widest text-slate-400">
            {defeated ? "Partida terminada" : "Hito de 10 años"}
          </p>
          <h2 id="gameover-title" className="text-2xl font-bold text-slate-50">
            {defeated ? `Colapso de ${countryName}` : `${countryName} completó 10 años`}
          </h2>
          <p className="text-sm text-slate-300" data-testid="gameover-reason">
            {defeated
              ? (world.gameStatus.reason ??
                "La situación del país se volvió insostenible y el gobierno no pudo continuar.")
              : "La simulación alcanzó la semana 480. Puedes continuar en modo sandbox libre o iniciar una nueva partida."}
          </p>
        </header>

        {defeated ? (
          <dl className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate-400">Crisis</dt>
              <dd className="font-medium text-slate-100">
                {world.gameStatus.crisisType
                  ? CRISIS_LABELS[world.gameStatus.crisisType]
                  : "Colapso económico"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Semana</dt>
              <dd className="font-medium text-slate-100">
                {world.gameStatus.tick ?? world.tick}/480
              </dd>
            </div>
          </dl>
        ) : (
          <p className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
            Semana {world.tick}/480 ·{" "}
            {formatDateLabel(
              `${world.year}-${String(world.month).padStart(2, "0")}-S${world.week}`,
            )}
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
          {!defeated ? (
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
              defeated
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
