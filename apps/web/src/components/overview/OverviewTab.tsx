import {
  ENGINE_CONFIG,
  type CountryId,
  type CountryRuntimeState,
  type WorldMonthlyReport,
} from "@victoria/engine";
import {
  formatBillionsUsd,
  formatDateLabel,
  formatDecimal,
  formatIndex,
  formatPercent,
} from "../../lib/formatters";
import { getCountryProfile } from "../../lib/countryCatalog";
import { selectors, useGameStore } from "../../store/useGameStore";

/** Umbrales de la vista ejecutiva definidos por la Tarea 2.3. */
const HIGH_INFLATION_THRESHOLD = 0.1;
const RESERVES_ALERT_MONTHS = 3;

interface OverviewAlert {
  id: string;
  title: string;
  detail: string;
}

const INFRASTRUCTURE_LABELS = [
  { key: "energy", label: "energía" },
  { key: "transport", label: "transporte" },
  { key: "telecom", label: "telecomunicaciones" },
] as const;

/** Diagnóstico automático del mes a partir del estado del país, sin cálculos nuevos. */
function buildAlerts(country: CountryRuntimeState): OverviewAlert[] {
  const alerts: OverviewAlert[] = [];
  const bottleneck = ENGINE_CONFIG.infrastructure.bottleneckThreshold;

  for (const { key, label } of INFRASTRUCTURE_LABELS) {
    const value = country.infrastructure[key];
    if (value < bottleneck) {
      alerts.push({
        id: `infrastructure-${key}`,
        title: `Cuello de botella en ${label}`,
        detail: `Índice de ${formatIndex(value)} por debajo del umbral ${formatIndex(bottleneck)}.`,
      });
    }
  }

  if (country.economy.inflationRate > HIGH_INFLATION_THRESHOLD) {
    alerts.push({
      id: "inflation",
      title: "Inflación elevada",
      detail: `Inflación anual de ${formatPercent(country.economy.inflationRate)} frente al umbral ${formatPercent(HIGH_INFLATION_THRESHOLD)}.`,
    });
  }

  const imports = country.trade.importsBillionsUsd;
  const reserves = country.fiscal.reservesBillionsUsd;
  if (imports > 0) {
    const monthsOfImports =
      reserves / (imports / ENGINE_CONFIG.time.monthsPerYear);
    if (Number.isFinite(monthsOfImports) && monthsOfImports < RESERVES_ALERT_MONTHS) {
      alerts.push({
        id: "reserves",
        title: "Reservas bajas",
        detail: `Reservas de ${formatBillionsUsd(reserves)}: cubren ${formatDecimal(monthsOfImports)} meses de importaciones (umbral: ${RESERVES_ALERT_MONTHS} meses).`,
      });
    }
  }

  const approvalThreshold = ENGINE_CONFIG.politics.stability.approvalThreshold;
  if (country.politics.governmentApproval < approvalThreshold) {
    alerts.push({
      id: "approval",
      title: "Aprobación crítica",
      detail: `Aprobación de ${formatIndex(country.politics.governmentApproval)} sobre 100 (umbral: ${formatIndex(approvalThreshold)}).`,
    });
  }

  return alerts;
}

interface AiActionRow {
  key: string;
  date: string;
  countryId: CountryId;
  reasons: readonly string[];
}

/** Acciones de la IA aplicadas este mes por el resto de países, de la más reciente a la más antigua. */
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
  return rows.reverse().slice(0, 6);
}

function countryName(id: CountryId): string {
  return getCountryProfile(id)?.name ?? id;
}

export function OverviewTab() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const causalLog = useGameStore(selectors.causalLog);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const alerts = buildAlerts(country);
  const events = [...world.triggeredEvents].reverse().slice(0, 5);
  const aiActions = collectAiActions(causalLog, playerCountryId);

  return (
    <div data-tour-id="overview-tab" className="grid gap-4 lg:grid-cols-3">
      <section
        data-testid="overview-alerts"
        data-tour-id="overview-alerts"
        aria-label="Alertas del mes"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Alertas del mes
          </h2>
          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
            {alerts.length}
          </span>
        </div>
        {alerts.length === 0 ? (
          <p className="text-sm text-emerald-300">Sin alertas críticas este mes.</p>
        ) : (
          <ul className="space-y-3">
            {alerts.map((alert) => (
              <li
                key={alert.id}
                data-testid={`overview-alert-${alert.id}`}
                className="rounded-lg border border-amber-800/50 bg-amber-950/30 p-3"
              >
                <p className="text-sm font-medium text-amber-200">{alert.title}</p>
                <p className="mt-1 text-xs text-amber-100/80">{alert.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        data-testid="overview-events"
        aria-label="Últimos eventos globales"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
          Últimos eventos globales
        </h2>
        {events.length === 0 ? (
          <p className="text-sm text-slate-400">
            {world.mode === "sandbox"
              ? "El modo sandbox no activa eventos históricos."
              : "Aún no se registraron eventos globales. Avanza un mes para verlos."}
          </p>
        ) : (
          <ul className="space-y-3">
            {events.map((event) => (
              <li
                key={`${event.date}-${event.id}`}
                data-testid="overview-event"
                className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
              >
                <p className="text-xs font-semibold uppercase tracking-wide text-sky-400">
                  {formatDateLabel(event.date)}
                </p>
                <p className="mt-1 text-sm font-medium text-slate-100">{event.title}</p>
                <p className="mt-1 text-xs text-slate-400">
                  Afecta a {event.affectedCountries.length}{" "}
                  {event.affectedCountries.length === 1 ? "país" : "países"}:{" "}
                  {event.affectedCountries.map(countryName).join(", ")}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        data-testid="overview-ai-actions"
        aria-label="Acciones recientes de la IA"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
          Acciones recientes de la IA
        </h2>
        {aiActions.length === 0 ? (
          <p className="text-sm text-slate-400">
            {causalLog.length === 0
              ? "Aún no hay acciones de la IA registradas. Avanza un mes para verlas."
              : "Ningún otro país aplicó cambios de política en los últimos meses."}
          </p>
        ) : (
          <ul className="space-y-3">
            {aiActions.map((action) => (
              <li
                key={action.key}
                data-testid="overview-ai-action"
                className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
              >
                <p className="flex items-baseline justify-between gap-2 text-sm font-medium text-slate-100">
                  <span>{countryName(action.countryId)}</span>
                  <span className="text-xs font-normal text-slate-400">
                    {action.countryId} · {formatDateLabel(action.date)}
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
    </div>
  );
}
