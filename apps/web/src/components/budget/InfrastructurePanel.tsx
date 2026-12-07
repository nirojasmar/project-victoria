import { ENGINE_CONFIG, type CountryRuntimeState } from "@victoria/engine";
import { CausalTooltip } from "../common/CausalTooltip";
import { formatIndex, formatPercent } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

type InfrastructureKey = keyof CountryRuntimeState["infrastructure"];

const INFRASTRUCTURE_ITEMS: readonly { key: InfrastructureKey; label: string }[] = [
  { key: "energy", label: "Energía" },
  { key: "transport", label: "Transporte / Logística" },
  { key: "telecom", label: "Telecomunicaciones" },
];

export function InfrastructurePanel() {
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

  const lastReport = causalLog[causalLog.length - 1];
  const report = lastReport?.countries[playerCountryId] ?? null;
  const bottleneck = ENGINE_CONFIG.infrastructure.bottleneckThreshold;
  const bottlenecks = INFRASTRUCTURE_ITEMS.flatMap(({ key, label }) => {
    const metric = report?.infrastructureBreakdown[key] ?? null;
    const value = metric?.value ?? country.infrastructure[key];
    return value < bottleneck ? [{ key, label, value }] : [];
  });

  return (
    <section
      data-testid="infrastructure-panel"
      aria-label="Infraestructura"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
        Infraestructura
      </h2>

      <div className="space-y-4">
        {INFRASTRUCTURE_ITEMS.map(({ key, label }) => {
          const metric = report?.infrastructureBreakdown[key] ?? null;
          const value = metric?.value ?? country.infrastructure[key];
          const isBottleneck = value < bottleneck;

          return (
            <CausalTooltip key={key} label={label} metric={metric} unit="index">
              <div data-testid={`infrastructure-gauge-${key}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-medium text-slate-200">{label}</span>
                  <span
                    data-testid={`infrastructure-value-${key}`}
                    className={`text-sm font-semibold tabular-nums ${
                      isBottleneck ? "text-amber-300" : "text-slate-100"
                    }`}
                  >
                    {formatIndex(value)} / 100
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label={`Índice de ${label.toLowerCase()}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={value}
                  className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800"
                >
                  <div
                    className={`h-full rounded-full ${
                      isBottleneck ? "bg-amber-500" : "bg-sky-500"
                    }`}
                    style={{ width: `${Math.min(Math.max(value, 0), 100)}%` }}
                  />
                </div>
              </div>
            </CausalTooltip>
          );
        })}
      </div>

      <div className="mt-4 border-t border-slate-800 pt-4">
        <CausalTooltip
          label="Seguridad interior"
          metric={report?.securityIndex ?? null}
          unit="index"
        >
          <div data-testid="infrastructure-security">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm font-medium text-slate-200">Seguridad interior</span>
              <span
                data-testid="infrastructure-security-value"
                className="text-sm font-semibold tabular-nums text-slate-100"
              >
                {formatIndex(country.security.securityIndex)} / 100
              </span>
            </div>
            <div
              role="meter"
              aria-label="Índice de seguridad interior"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={country.security.securityIndex}
              className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800"
            >
              <div
                className={`h-full rounded-full ${
                  country.security.securityIndex < 50 ? "bg-amber-500" : "bg-sky-500"
                }`}
                style={{
                  width: `${Math.min(Math.max(country.security.securityIndex, 0), 100)}%`,
                }}
              />
            </div>
          </div>
        </CausalTooltip>
        {country.security.internalConflictSeverity > 0 ? (
          <p data-testid="infrastructure-security-conflict" className="mt-2 text-xs text-amber-300">
            Conflicto interno: {formatPercent(country.security.internalConflictSeverity)}
          </p>
        ) : null}
      </div>

      {bottlenecks.length > 0 ? (
        <ul className="mt-4 space-y-2">
          {bottlenecks.map(({ key, label, value }) => (
            <li
              key={key}
              data-testid={`infrastructure-alert-${key}`}
              role="alert"
              className="rounded-lg border border-amber-800/50 bg-amber-950/30 p-3"
            >
              <p className="text-sm font-medium text-amber-200">Cuello de botella en {label}</p>
              <p className="mt-1 text-xs text-amber-100/80">
                Índice de {formatIndex(value)} por debajo del umbral {formatIndex(bottleneck)}.
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p data-testid="infrastructure-no-bottlenecks" className="mt-4 text-xs text-slate-400">
          Sin cuellos de botella: los tres índices superan el umbral de{" "}
          {formatIndex(bottleneck)}.
        </p>
      )}
    </section>
  );
}
