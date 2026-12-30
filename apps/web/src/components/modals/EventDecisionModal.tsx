import type {
  DynamicEventCategory,
  DynamicEventOption,
  DynamicEventRiskLabel,
  PendingInteractiveEvent,
} from "@victoria/engine";
import { formatDateLabel } from "../../lib/formatters";

export const EVENT_CATEGORY_LABELS: Record<DynamicEventCategory, string> = {
  economy: "Economía",
  politics: "Política",
  security: "Seguridad",
  social: "Sociedad",
  trade: "Comercio",
  environment: "Medio ambiente",
  technology: "Tecnología",
  foreign: "Exterior",
};

const RISK_LABEL_TEXT: Record<DynamicEventRiskLabel, string> = {
  uncertain: "Resultado incierto",
  risky: "Apuesta arriesgada",
  likely_success: "Éxito probable",
  high_stakes: "Alto riesgo",
};

const RISK_LABEL_STYLES: Record<DynamicEventRiskLabel, string> = {
  uncertain: "border-amber-600/60 bg-amber-950/40 text-amber-200",
  risky: "border-rose-600/60 bg-rose-950/40 text-rose-200",
  likely_success: "border-emerald-600/60 bg-emerald-950/40 text-emerald-200",
  high_stakes: "border-fuchsia-600/60 bg-fuchsia-950/40 text-fuchsia-200",
};

/** `outcomes` probabilísticos: la UI solo muestra narrativa y etiqueta cualitativa. */
export function hasProbabilisticOutcomes(option: DynamicEventOption): boolean {
  return Array.isArray(option.outcomes) && option.outcomes.length > 0;
}

export function getRiskLabelText(riskLabel: DynamicEventRiskLabel | undefined): string {
  return riskLabel ? RISK_LABEL_TEXT[riskLabel] : "Resultado incierto";
}

export function EventOptionContent({
  event,
  option,
}: {
  event: PendingInteractiveEvent;
  option: DynamicEventOption;
}) {
  if (hasProbabilisticOutcomes(option)) {
    const riskLabel = option.riskLabel ?? "uncertain";
    return (
      <>
        <span className="block text-sm font-semibold text-slate-100">{option.label}</span>
        <span className="mt-1 block text-sm text-slate-300">{option.description}</span>
        <span
          data-testid="event-option-risk-badge"
          className={`mt-2 inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${RISK_LABEL_STYLES[riskLabel]}`}
        >
          {getRiskLabelText(option.riskLabel)}
        </span>
      </>
    );
  }

  return (
    <>
      <span className="block text-sm font-semibold text-slate-100">{option.label}</span>
      <span className="mt-1 block text-sm text-slate-300">{option.description}</span>
      <span className="mt-2 block text-xs font-medium text-amber-300">
        {option.tradeoffSummary}
      </span>
      {option.nextEventId ? (
        <span className="mt-2 block text-xs font-medium text-sky-300">
          {event.chainStep !== undefined && event.chainStep > 1
            ? `Continúa cadena (+${option.chainDelayWeeks ?? 4} sem.)`
            : "Inicia cadena"}
        </span>
      ) : null}
      {option.grantsModifier ? (
        <span className="mt-1 block text-xs font-medium text-emerald-300">
          Otorga modificador: {option.grantsModifier.name}
        </span>
      ) : null}
    </>
  );
}

export interface EventDecisionModalProps {
  event: PendingInteractiveEvent | null;
  onResolve: (instanceId: string, optionId: string) => void | Promise<void>;
  onClose?: () => void;
  isSimulating?: boolean;
  /** Total de eventos pendientes en cola (incluye el mostrado), si hay más de uno. */
  queueCount?: number;
}

export function EventDecisionModal({
  event,
  onResolve,
  onClose,
  isSimulating = false,
  queueCount = 0,
}: EventDecisionModalProps) {
  if (!event) {
    return null;
  }

  return (
    <div
      data-testid="event-decision-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-decision-title"
        data-testid="event-decision-modal"
        className="max-h-[90vh] w-full max-w-2xl space-y-5 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
      >
        <header className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-slate-400">
            <span data-testid="event-category">{EVENT_CATEGORY_LABELS[event.category]}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="event-date">{formatDateLabel(event.date)}</span>
            {event.chainId ? (
              <span
                data-testid="event-chain-badge"
                className="rounded-full border border-sky-700/60 bg-sky-950/40 px-2.5 py-0.5 text-[11px] font-medium normal-case text-sky-200"
              >
                Cadena de eventos — Paso {event.chainStep ?? 1}
              </span>
            ) : null}
            {queueCount > 1 ? (
              <span
                data-testid="event-queue-badge"
                className="rounded-full border border-slate-700 bg-slate-800/60 px-2.5 py-0.5 text-[11px] font-medium normal-case text-slate-300"
              >
                {queueCount} eventos en cola
              </span>
            ) : null}
            {onClose ? (
              <button
                type="button"
                onClick={onClose}
                className="ml-auto rounded-lg px-2 py-1 text-xs font-medium normal-case text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
              >
                Cerrar
              </button>
            ) : null}
          </div>
          <h2 id="event-decision-title" className="text-2xl font-bold text-slate-50">
            {event.title}
          </h2>
          <p className="whitespace-pre-line text-base leading-7 text-slate-300">
            {event.description}
          </p>
        </header>

        <ul aria-label="Opciones de decisión" className="flex flex-col gap-3">
          {event.options.map((option) => (
            <li key={option.id}>
              <button
                type="button"
                disabled={isSimulating}
                onClick={() => void onResolve(event.instanceId, option.id)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 p-4 text-left transition-colors hover:border-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <EventOptionContent event={event} option={option} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
