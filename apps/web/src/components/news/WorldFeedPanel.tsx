import { useEffect, useState } from "react";
import type { CountryId, WorldMonthlyReport } from "@victoria/engine";
import { formatDateLabel } from "../../lib/formatters";
import { getCountryProfile, PLAYABLE_COUNTRY_PROFILES } from "../../lib/countryCatalog";
import { selectors, useGameStore } from "../../store/useGameStore";

const PANEL_ID = "world-feed-panel";

interface AiActionRow {
  key: string;
  date: string;
  countryId: CountryId;
  reasons: readonly string[];
}

function countryName(id: CountryId): string {
  return getCountryProfile(id)?.name ?? id;
}

/** Decisiones aplicadas por la IA en los últimos informes, de la más reciente a la más antigua. */
function collectAiActions(
  causalLog: readonly WorldMonthlyReport[],
  playerCountryId: CountryId,
): AiActionRow[] {
  const rows: AiActionRow[] = [];
  for (const report of causalLog) {
    for (const [countryId, action] of Object.entries(report.aiActions)) {
      if (!action.applied || countryId === playerCountryId) {
        continue;
      }
      rows.push({
        key: `${report.date}-${countryId}`,
        date: report.date,
        countryId,
        reasons: action.reasons,
      });
    }
  }
  return rows.reverse();
}

/** Cajón lateral con los eventos históricos disparados y las decisiones recientes de la IA. */
export function WorldFeedPanel() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const causalLog = useGameStore(selectors.causalLog);
  const [open, setOpen] = useState(false);
  const [countryFilter, setCountryFilter] = useState<CountryId | "all">("all");

  useEffect(() => {
    if (!open) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  if (!world || !playerCountryId) {
    return null;
  }

  const events = [...world.triggeredEvents].reverse();
  const aiActions = collectAiActions(causalLog, playerCountryId);
  const effectiveCountryFilter = countryFilter === playerCountryId ? "all" : countryFilter;
  const filterCountries = PLAYABLE_COUNTRY_PROFILES.filter(
    (profile) => profile.id !== playerCountryId,
  );
  const filteredActions =
    effectiveCountryFilter === "all"
      ? aiActions
      : aiActions.filter((action) => action.countryId === effectiveCountryFilter);
  const feedCount = (world.mode === "historical_2022" ? events.length : 0) + aiActions.length;

  return (
    <>
      <button
        type="button"
        aria-label="Feed mundial"
        aria-expanded={open}
        aria-controls={PANEL_ID}
        onClick={() => setOpen((current) => !current)}
        className="fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-full bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-lg transition-colors hover:bg-sky-500"
      >
        Feed de eventos y acciones
        {feedCount > 0 ? (
          <span
            aria-hidden="true"
            className="rounded-full bg-slate-950/40 px-2 py-0.5 text-xs"
          >
            {feedCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <aside
          id={PANEL_ID}
          data-testid="world-feed-panel"
          aria-label="Feed de eventos y acciones"
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col overflow-y-auto border-l border-slate-800 bg-slate-900 p-4 shadow-2xl"
        >
          <div className="mb-4 flex items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-100">Feed mundial</h2>
              <p className="text-xs text-slate-400">
                Eventos históricos y decisiones recientes de la IA.
              </p>
            </div>
            <button
              type="button"
              aria-label="Cerrar feed mundial"
              onClick={() => setOpen(false)}
              className="rounded-lg border border-slate-700 px-2 py-1 text-sm text-slate-300 hover:bg-slate-800"
            >
              ✕
            </button>
          </div>

          <section data-testid="world-feed-events" aria-label="Eventos históricos" className="mb-6">
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wider text-slate-300">
              Eventos históricos
            </h3>
            {world.mode === "sandbox" ? (
              <p className="text-sm text-slate-400">El modo sandbox no activa eventos históricos.</p>
            ) : events.length === 0 ? (
              <p className="text-sm text-slate-400">
                Aún no se registraron eventos históricos. Avanza un mes para verlos.
              </p>
            ) : (
              <ul className="space-y-3">
                {events.map((event) => (
                  <li
                    key={`${event.date}-${event.id}`}
                    data-testid="world-feed-event"
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide text-sky-400">
                      {formatDateLabel(event.date)}
                    </p>
                    <p className="mt-1 text-sm font-medium text-slate-100">{event.title}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Países afectados:{" "}
                      {event.affectedCountries.length === 0
                        ? "ninguno"
                        : event.affectedCountries.map(countryName).join(", ")}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section data-testid="world-feed-ai" aria-label="Decisiones recientes de la IA">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                Decisiones de la IA
              </h3>
              <label className="flex items-center gap-2 text-xs text-slate-400">
                País
                <select
                  aria-label="Filtrar decisiones por país"
                  value={effectiveCountryFilter}
                  onChange={(event) =>
                    setCountryFilter(event.target.value as CountryId | "all")
                  }
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
                >
                  <option value="all">Todos los países</option>
                  {filterCountries.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name} ({profile.id})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {filteredActions.length === 0 ? (
              <p className="text-sm text-slate-400">
                {aiActions.length === 0
                  ? "Aún no hay acciones de la IA registradas. Avanza un mes para verlas."
                  : effectiveCountryFilter !== "all"
                    ? `${countryName(effectiveCountryFilter)} no aplicó cambios de política en los meses registrados.`
                    : "Ningún otro país aplicó cambios de política en los meses registrados."}
              </p>
            ) : (
              <ul className="space-y-3">
                {filteredActions.map((action) => (
                  <li
                    key={action.key}
                    data-testid="world-feed-ai-action"
                    data-country-id={action.countryId}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                  >
                    <p className="flex items-baseline justify-between gap-2 text-sm font-medium text-slate-100">
                      <span>
                        {countryName(action.countryId)}{" "}
                        <span className="text-xs font-normal text-slate-400">
                          ({action.countryId})
                        </span>
                      </span>
                      <span className="text-xs font-normal text-slate-400">
                        {formatDateLabel(action.date)}
                      </span>
                    </p>
                    {action.reasons.length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">Sin explicación registrada.</p>
                    ) : (
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-400">
                        {action.reasons.map((reason, index) => (
                          <li key={`${action.key}-reason-${index}`}>{reason}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      ) : null}
    </>
  );
}
