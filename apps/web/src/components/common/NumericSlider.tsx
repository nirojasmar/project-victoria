import { useEffect, useId, useRef, useState } from "react";
import { formatPercent, formatSignedPp } from "../../lib/formatters";

export interface NumericSliderProps {
  id: string;
  label: string;
  description?: string;
  tooltip: string;
  /** Valor en unidades decimales del motor (p. ej. 0.035). */
  value: number;
  currentValue?: number;
  /** Límite inferior en unidades decimales del motor. */
  min: number;
  /** Límite superior en unidades decimales del motor. */
  max: number;
  /** Paso del deslizador en unidades decimales del motor. */
  step?: number;
  /** Decimales que se muestran/editan en el campo de porcentaje. */
  precision?: number;
  testId: string;
  deltaTestId?: string;
  formatValue?: (value: number) => string;
  onChange: (value: number) => void;
}

function parsePercent(raw: string): number | null {
  const normalized = raw.trim().replace(/\s/g, "").replace(/%/g, "").replace(/,/g, ".");
  if (normalized === "") {
    return null;
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatPercentInput(value: number, precision: number): string {
  const fixed = (value * 100).toFixed(precision);
  const [integerPart = fixed, decimalPart] = fixed.split(".");
  if (decimalPart === undefined) {
    return integerPart;
  }
  const trimmed = decimalPart.replace(/0+$/, "");
  return trimmed ? `${integerPart},${trimmed}` : integerPart;
}

function toDecimal(percent: number): number {
  return Number((percent / 100).toFixed(8));
}

/**
 * Deslizador de política con entrada numérica exacta en porcentaje y una
 * explicación accesible del efecto que tiene cada palanca en el motor.
 */
export function NumericSlider({
  id,
  label,
  description,
  tooltip,
  value,
  currentValue,
  min,
  max,
  step = 0.001,
  precision = 2,
  testId,
  deltaTestId,
  formatValue = formatPercent,
  onChange,
}: NumericSliderProps) {
  const [text, setText] = useState(() => formatPercentInput(value, precision));
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pinned, setPinned] = useState(false);
  const tooltipId = useId();
  const tooltipContainerRef = useRef<HTMLSpanElement>(null);
  const open = hovered || focused || pinned;
  const delta = currentValue === undefined ? null : value - currentValue;

  useEffect(() => {
    setText(formatPercentInput(value, precision));
  }, [value, precision]);

  const clampPercent = (percent: number): number =>
    Math.min(Math.max(percent, min * 100), max * 100);

  const commit = () => {
    const parsed = parsePercent(text);
    if (parsed === null) {
      setText(formatPercentInput(value, precision));
      return;
    }
    const decimal = toDecimal(clampPercent(parsed));
    setText(formatPercentInput(decimal, precision));
    if (Math.abs(decimal - value) > 1e-12) {
      onChange(decimal);
    }
  };

  const closeTooltip = () => {
    setHovered(false);
    setFocused(false);
    setPinned(false);
  };

  // Cierra el tooltip abierto con clic fuera del disparador o con Escape global.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!tooltipContainerRef.current?.contains(event.target as Node)) {
        closeTooltip();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeTooltip();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <label htmlFor={id} className="text-sm font-medium text-slate-200">
            {label}
          </label>
          <span
            ref={tooltipContainerRef}
            className="relative inline-flex"
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
          >
            <button
              type="button"
              aria-label={`Explicación de ${label}`}
              aria-expanded={open}
              aria-describedby={open ? tooltipId : undefined}
              onClick={() => {
                if (pinned) {
                  closeTooltip();
                } else {
                  setPinned(true);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  closeTooltip();
                  event.currentTarget.blur();
                }
              }}
              className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-600 text-[11px] font-semibold text-slate-300 transition-colors hover:border-sky-500 hover:text-sky-300 focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              ?
            </button>
            {open ? (
              <span
                role="tooltip"
                id={tooltipId}
                className="absolute left-0 top-full z-30 mt-2 w-72 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-xs leading-relaxed text-slate-300 shadow-xl backdrop-blur"
              >
                {tooltip}
              </span>
            ) : null}
          </span>
        </span>
        <span className="flex items-baseline gap-1 text-sm font-semibold tabular-nums text-slate-100">
          <input
            type="text"
            inputMode="decimal"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commit();
              }
            }}
            aria-label={`${label} en porcentaje`}
            data-testid={`${testId}-input`}
            className="w-20 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-right text-sm tabular-nums text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
          />
          <span className="text-slate-400">%</span>
        </span>
      </div>
      {description ? <p className="mt-0.5 text-xs text-slate-500">{description}</p> : null}
      <input
        id={id}
        type="range"
        min={min * 100}
        max={max * 100}
        step={step * 100}
        value={value * 100}
        onChange={(event) => onChange(toDecimal(clampPercent(Number(event.target.value))))}
        aria-label={label}
        data-testid={testId}
        className="mt-3 w-full accent-sky-500"
      />
      {delta !== null ? (
        <p className="mt-1 text-xs text-slate-400">
          Vigente {formatValue(currentValue ?? 0)} ·{" "}
          <span
            data-testid={deltaTestId ?? `${testId}-delta`}
            className={
              Math.abs(delta) < 1e-9
                ? "text-slate-500"
                : delta > 0
                  ? "text-amber-300"
                  : "text-emerald-300"
            }
          >
            {formatSignedPp(delta)} vs vigente
          </span>
        </p>
      ) : null}
    </div>
  );
}
