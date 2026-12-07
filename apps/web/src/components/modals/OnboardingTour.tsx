import { useEffect, useState } from "react";

export const ONBOARDING_STORAGE_KEY = "victoria_onboarding_completed_v1";

interface TourStep {
  title: string;
  body: string;
}

const TOUR_STEPS: readonly TourStep[] = [
  {
    title: "Barra de KPIs fija",
    body: "La franja superior muestra PIB, inflación, desempleo, deuda, Saldo Fiscal, aprobación, estabilidad y Seguridad. Haz clic en cualquier tarjeta para ver el desglose causal: qué provocó el último cambio semana a semana.",
  },
  {
    title: "Política y tiempo",
    body: "Ajusta los sliders de política o escribe valores decimales exactos en sus campos. Cuando estés conforme, aplica los cambios y avanza el reloj con +1 Sem o +4 Sem; también puedes usar Play/Pausa y las velocidades 1x, 2x y 4x.",
  },
  {
    title: "Buzón y eventos",
    body: "El buzón reúne mensajes de ministros, noticias y decisiones pendientes. Cuando aparece un evento interactivo, elige una opción antes de que expire: cada decisión tiene consecuencias económicas y políticas.",
  },
  {
    title: "Journal, debuffs y crisis",
    body: "El Journal registra objetivos y reformas; algunos permiten eliminar modificadores estructurales (crippling debuffs) que lastran al país. Vigila los umbrales de crisis: si la deuda o la inestabilidad se descontrolan, puedes llegar al default soberano y perder la partida.",
  },
];

function safeGetCompleted(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function safeSetCompleted(): void {
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
  } catch {
    // Almacenamiento restringido (SecurityError, modo privado): el tour se
    // reabrirá la próxima vez, pero nunca rompe el dashboard.
  }
}

/** ¿El jugador ya completó u omitió el tutorial alguna vez? */
export function hasCompletedOnboarding(): boolean {
  return safeGetCompleted();
}

/** Marca el tutorial como visto para no volver a abrirlo automáticamente. */
export function markOnboardingCompleted(): void {
  safeSetCompleted();
}

export interface OnboardingTourProps {
  open: boolean;
  /** Se llama al finalizar, omitir o pulsar Escape. */
  onClose: () => void;
}

/** Tutorial breve no modal: se puede cerrar sin bloquear el resto del panel. */
export function OnboardingTour({ open, onClose }: OnboardingTourProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (open) {
      setStep(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const current = TOUR_STEPS[step];
  const isLast = step === TOUR_STEPS.length - 1;

  return (
    <aside
      aria-labelledby="onboarding-title"
      aria-describedby="onboarding-body"
      className="fixed bottom-4 right-4 z-40 w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-emerald-700/60 bg-slate-900 p-4 text-slate-100 shadow-2xl"
      data-testid="onboarding-tour"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs uppercase tracking-wide text-emerald-400">
          Tutorial · Paso {step + 1} de {TOUR_STEPS.length}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-slate-400 underline hover:text-slate-200"
        >
          Omitir
        </button>
      </div>
      <h2 id="onboarding-title" className="mt-2 font-semibold">
        {current?.title}
      </h2>
      <p id="onboarding-body" className="mt-1 text-sm text-slate-300">
        {current?.body}
      </p>
      <div className="mt-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setStep((value) => Math.max(0, value - 1))}
          disabled={step === 0}
          className="rounded-lg border border-slate-600 px-3 py-1 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          Anterior
        </button>
        {isLast ? (
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-emerald-600 px-3 py-1 text-sm font-medium text-white hover:bg-emerald-500"
          >
            Finalizar
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setStep((value) => Math.min(TOUR_STEPS.length - 1, value + 1))}
            className="rounded-lg bg-emerald-600 px-3 py-1 text-sm font-medium text-white hover:bg-emerald-500"
          >
            Siguiente
          </button>
        )}
      </div>
    </aside>
  );
}
