import { useEffect, useState, type CSSProperties } from "react";
import type { DashboardTab } from "../../store/useGameStore";
import { getTabTourSteps, type TourPlacement } from "../../lib/tourSteps";

const POPOVER_WIDTH = 320;
const POPOVER_HEIGHT = 240;
const EDGE_MARGIN = 12;

export interface SpotlightTourProps {
  /** Pestaña activa cuyo micro-recorrido se muestra; `null` lo cierra. */
  tab: DashboardTab | null;
  label?: string;
  /** Se llama al terminar, omitir con Escape o pulsar «Omitir». */
  onClose: () => void;
  /** «Saltar todo»: marca todas las pestañas como vistas y cierra. */
  onSkipAll: () => void;
  /** Oculta el recorrido sin perder el paso mientras hay un modal bloqueante. */
  suspended?: boolean;
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
  bottom: number;
}

function toTargetRect(rect: DOMRect): TargetRect {
  return {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    bottom: rect.bottom,
  };
}

/** Rectángulo del objetivo; `null` si no existe o no está medible (jsdom, oculto). */
function measure(targetId: string): TargetRect | null {
  if (typeof document === "undefined") return null;
  const element = document.querySelector(`[data-tour-id="${targetId}"]`);
  if (!element) return null;
  const rect = toTargetRect(element.getBoundingClientRect());
  if (rect.width === 0 || rect.height === 0) return null;
  return rect;
}

function popoverStyle(rect: TargetRect | null, placement?: TourPlacement): CSSProperties {
  if (!rect || typeof window === "undefined") {
    return { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  }
  const width = Math.min(POPOVER_WIDTH, window.innerWidth - EDGE_MARGIN * 2);
  const left = Math.min(
    Math.max(rect.left + rect.width / 2 - width / 2, EDGE_MARGIN),
    window.innerWidth - width - EDGE_MARGIN,
  );
  const fitsAbove = rect.top >= POPOVER_HEIGHT + EDGE_MARGIN * 2;
  const fitsBelow = rect.bottom + POPOVER_HEIGHT + EDGE_MARGIN <= window.innerHeight;
  const maxTop = Math.max(EDGE_MARGIN, window.innerHeight - POPOVER_HEIGHT - EDGE_MARGIN);
  const clampTop = (value: number) => Math.min(Math.max(value, EDGE_MARGIN), maxTop);
  // Preferir el lado pedido; caer al contrario si no cabe y acotar al viewport
  // cuando el objetivo es más alto que la pantalla (sin `translateY`, que podría
  // empujar el popover fuera de `y = 0`).
  const aboveTop = rect.top - POPOVER_HEIGHT - EDGE_MARGIN;
  const belowTop = rect.bottom + EDGE_MARGIN;
  const prefersAbove = placement === "top";
  const primaryTop = prefersAbove ? aboveTop : belowTop;
  const fallbackTop = prefersAbove ? belowTop : aboveTop;
  const fitsPreferred = prefersAbove ? fitsAbove : fitsBelow;
  const fitsFallback = prefersAbove ? fitsBelow : fitsAbove;
  const top = fitsPreferred ? primaryTop : fitsFallback ? fallbackTop : rect.top;
  return { left, top: clampTop(top), width };
}

/**
 * Recorrido contextual por pestaña: oscurece el fondo salvo la sección
 * resaltada y ancla un popover explicativo junto a ella.
 */
export function SpotlightTour({
  tab,
  label,
  onClose,
  onSkipAll,
  suspended = false,
}: SpotlightTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);

  const steps = tab ? getTabTourSteps(tab) : [];
  const safeIndex = Math.min(stepIndex, Math.max(steps.length - 1, 0));
  const step = steps[safeIndex];

  useEffect(() => {
    setStepIndex(0);
  }, [tab]);

  useEffect(() => {
    if (!tab || !step || suspended) {
      setRect(null);
      return;
    }
    const update = () => setRect(measure(step.targetId));
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);

    const target = document.querySelector(`[data-tour-id="${step.targetId}"]`);
    const resizeObserver =
      typeof ResizeObserver !== "undefined" && target
        ? new ResizeObserver(update)
        : null;
    if (target) resizeObserver?.observe(target);

    const mutationObserver = new MutationObserver(update);
    if (target) {
      mutationObserver.observe(target, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      if (target.parentElement) {
        mutationObserver.observe(target.parentElement, { childList: true });
      }
    } else {
      mutationObserver.observe(document.body, { childList: true, subtree: true });
    }

    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
    };
  }, [tab, step, suspended]);

  useEffect(() => {
    if (!tab || suspended) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, onClose, suspended]);

  if (!tab || !step || suspended) {
    return null;
  }

  const isLast = safeIndex === steps.length - 1;

  return (
    <>
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-40">
        {rect ? (
          <div
            data-testid="spotlight-highlight"
            className="absolute rounded-xl ring-2 ring-sky-400"
            style={{
              top: rect.top - 6,
              left: rect.left - 6,
              width: rect.width + 12,
              height: rect.height + 12,
              boxShadow: "0 0 0 9999px rgb(2 6 23 / 0.72)",
            }}
          />
        ) : (
          <div className="absolute inset-0 bg-slate-950/72" />
        )}
      </div>

      <aside
        aria-labelledby="spotlight-title"
        aria-describedby="spotlight-body"
        data-testid="spotlight-tour"
        data-target-id={step.targetId}
        style={popoverStyle(rect, step.placement)}
        className="fixed z-40 rounded-2xl border border-sky-700/60 bg-slate-900 p-4 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs uppercase tracking-wide text-sky-400">
            {label ? `${label} · ` : ""}Paso {safeIndex + 1} de {steps.length}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-slate-400 underline hover:text-slate-200"
          >
            Omitir
          </button>
        </div>
        <h2 id="spotlight-title" className="mt-2 font-semibold">
          {step.title}
        </h2>
        <p id="spotlight-body" className="mt-1 text-sm text-slate-300">
          {step.body}
        </p>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setStepIndex((value) => Math.max(0, value - 1))}
            disabled={safeIndex === 0}
            className="rounded-lg border border-slate-600 px-3 py-1 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-40"
          >
            Anterior
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSkipAll}
              className="rounded-lg px-2 py-1 text-xs font-medium text-slate-400 underline hover:text-slate-200"
            >
              Saltar todo
            </button>
            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  onClose();
                } else {
                  setStepIndex((value) => Math.min(steps.length - 1, value + 1));
                }
              }}
              className="rounded-lg bg-sky-600 px-3 py-1 text-sm font-medium text-white hover:bg-sky-500"
            >
              {isLast ? "Entendido" : "Siguiente"}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
