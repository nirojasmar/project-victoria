import type { TrackedMetric } from "@victoria/engine";
import {
  formatMetricValue,
  formatSignedMetricDelta,
  type MetricUnit,
} from "../../lib/formatters";
import { CausalTooltip, deltaToneClass } from "./CausalTooltip";

export interface KpiCardProps {
  /** Título de la tarjeta. */
  label: string;
  /** Valor del tick 0 (desde `WorldState`); con `metric` presente se usa `metric.value`. */
  value?: number;
  /** Unidad del motor que define el formato de valores y deltas. */
  unit: MetricUnit;
  /** Métrica trazable del último mes; ausente en el tick 0. */
  metric?: TrackedMetric | null;
  /** Texto secundario opcional bajo la variación. */
  subtitle?: string;
  /** `true` para métricas donde subir es malo. */
  invertColor?: boolean;
  /** Sobrescribe el formato del valor. */
  format?: (value: number) => string;
  /** Sobrescribe el formato del delta. */
  formatDelta?: (delta: number) => string;
  /** Alineación del desglose causal; `right` para tarjetas del borde derecho. */
  align?: "left" | "right";
  /** Icono decorativo de la tarjeta (emoji de `icons.ts`). */
  icon?: string;
  /** Se invoca cuando el desglose causal se abre. */
  onOpen?: () => void;
}

export function KpiCard({
  label,
  value,
  unit,
  metric,
  subtitle,
  invertColor = false,
  format,
  formatDelta,
  align,
  icon,
  onOpen,
}: KpiCardProps) {
  const formatValue = format ?? ((current: number) => formatMetricValue(current, unit));
  const formatDeltaValue =
    formatDelta ?? ((delta: number) => formatSignedMetricDelta(delta, unit));

  const currentValue = metric?.value ?? value ?? Number.NaN;
  const delta = metric ? metric.value - metric.previous : null;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-lg shadow-slate-950/40 transition-colors hover:border-slate-700">
      <CausalTooltip
        label={label}
        metric={metric}
        unit={unit}
        invertColor={invertColor}
        format={format}
        formatDelta={formatDelta}
        align={align}
        onOpen={onOpen}
      >
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {icon ? (
              <span aria-hidden="true" className="mr-1.5">
                {icon}
              </span>
            ) : null}
            {label}
          </span>
          <span className="text-2xl font-semibold tabular-nums text-slate-50">
            {formatValue(currentValue)}
          </span>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
            {delta === null ? (
              <span className="text-slate-500">Ene 2022 · sin comparativa</span>
            ) : (
              <span
                data-testid="kpi-delta"
                className={`font-medium tabular-nums ${deltaToneClass(delta, invertColor)}`}
              >
                {formatDeltaValue(delta)} vs semana anterior
              </span>
            )}
            {subtitle ? <span className="text-slate-500">{subtitle}</span> : null}
          </div>
        </div>
      </CausalTooltip>
    </div>
  );
}
