import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { TrackedMetric } from "@victoria/engine";
import {
  formatMetricValue,
  formatSignedMetricDelta,
  type MetricUnit,
} from "../../lib/formatters";

export interface CausalTooltipProps {
  /** Título de la métrica, usado también como nombre accesible del popover. */
  label: string;
  /** Métrica trazable del tick actual; `null`/`undefined` en el tick 0. */
  metric?: TrackedMetric | null;
  /** Unidad del motor que define el formato por defecto de valores y deltas. */
  unit: MetricUnit;
  /** `true` para métricas donde subir es malo (inflación, desempleo, deuda/PIB). */
  invertColor?: boolean;
  /** Sobrescribe el formato del valor actual y anterior. */
  format?: (value: number) => string;
  /** Sobrescribe el formato del delta total y de cada driver. */
  formatDelta?: (delta: number) => string;
  /** Contenido del disparador; por defecto muestra solo `label`. */
  children?: ReactNode;
  /** Alineación del popover; `right` evita recortes en las tarjetas de la derecha. */
  align?: "left" | "right";
  /** Se invoca al pasar de cerrado a abierto (clic, hover o foco). */
  onOpen?: () => void;
}

/** Deltas por debajo de este umbral se consideran ruido de redondeo. */
const NOISE_EPSILON = 1e-7;

const INITIAL_STATE_MESSAGE = "Estado inicial de enero 2022 — avanza 1 semana para ver drivers";
const NO_DRIVERS_MESSAGE = "Sin cambios registrados esta semana";

/** Clase de color semántico para un delta, respetando `invertColor`. */
export function deltaToneClass(delta: number, invertColor = false): string {
  if (!Number.isFinite(delta) || Math.abs(delta) < NOISE_EPSILON) return "text-slate-400";
  const isGoodDirection = invertColor ? delta < 0 : delta > 0;
  return isGoodDirection ? "text-emerald-400" : "text-rose-400";
}

export function CausalTooltip({
  label,
  metric,
  unit,
  invertColor = false,
  format,
  formatDelta,
  children,
  align = "left",
  onOpen,
}: CausalTooltipProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const descriptionId = useId();
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const wasOpen = useRef(false);

  const open = pinned || hovered || focused;

  useEffect(() => {
    if (open && !wasOpen.current) onOpenRef.current?.();
    wasOpen.current = open;
  }, [open]);
  const formatValue = format ?? ((value: number) => formatMetricValue(value, unit));
  const formatDeltaValue = formatDelta ?? ((delta: number) => formatSignedMetricDelta(delta, unit));

  const close = () => {
    setPinned(false);
    setHovered(false);
    setFocused(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    close();
  };

  // Escape global: cierra el popover abierto (fijado o por hover) aunque el foco esté fuera.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setPinned(false);
      setHovered(false);
      setFocused(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // Los drivers se ordenan por impacto absoluto aunque el motor ya los entregue ordenados.
  const drivers = metric
    ? [...metric.drivers].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    : [];
  const totalDelta = metric ? metric.value - metric.previous : 0;

  return (
    <div
      data-testid="causal-tooltip"
      className="relative block text-left"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        aria-label={`Desglose causal de ${label}`}
        aria-describedby={children ? descriptionId : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setPinned((current) => !current)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="block w-full cursor-pointer rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        {children ? (
          // El `aria-label` oculta el contenido visible del nombre accesible; se expone como descripción.
          <span id={descriptionId} className="block">
            {children}
          </span>
        ) : (
          <span className="text-sm font-medium text-slate-200 underline decoration-slate-600 decoration-dotted underline-offset-4">
            {label}
          </span>
        )}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label={`Desglose causal de ${label}`}
          className={`absolute ${
            align === "right" ? "right-0" : "left-0"
          } top-full z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-xs text-slate-300 shadow-xl shadow-slate-950/60 backdrop-blur`}
        >
          <header className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <span className="text-sm font-semibold text-slate-100">{label}</span>
            {pinned ? (
              <button
                type="button"
                aria-label="Desfijar desglose causal"
                onClick={close}
                className="rounded-md border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-300 hover:bg-sky-500/20"
              >
                Fijado · cerrar
              </button>
            ) : null}
          </header>

          {!metric ? (
            <p className="pt-3 text-slate-400">{INITIAL_STATE_MESSAGE}</p>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-3">
                <dt className="text-slate-500">Actual</dt>
                <dd className="text-right font-medium tabular-nums text-slate-100">
                  {formatValue(metric.value)}
                </dd>
                <dt className="text-slate-500">Anterior</dt>
                <dd className="text-right tabular-nums text-slate-300">
                  {formatValue(metric.previous)}
                </dd>
                <dt className="text-slate-500">Variación</dt>
                <dd
                  data-testid="causal-delta-total"
                  className={`text-right font-semibold tabular-nums ${deltaToneClass(totalDelta, invertColor)}`}
                >
                  {formatDeltaValue(totalDelta)}
                </dd>
              </dl>

              <div className="mt-3 border-t border-slate-800 pt-2">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Causas de la semana
                </p>
                {drivers.length === 0 ? (
                  <p className="text-slate-400">{NO_DRIVERS_MESSAGE}</p>
                ) : (
                  <ul className="space-y-1">
                    {drivers.map((driver) => (
                      <li
                        key={driver.id}
                        className="flex items-baseline justify-between gap-3"
                      >
                        <span className="truncate text-slate-300">{driver.label}</span>
                        <span
                          data-testid={`causal-driver-${driver.id}`}
                          className={`shrink-0 font-medium tabular-nums ${deltaToneClass(driver.delta, invertColor)}`}
                        >
                          {formatDeltaValue(driver.delta)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
