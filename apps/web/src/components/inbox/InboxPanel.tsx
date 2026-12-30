import { useEffect, useMemo, useState } from "react";
import type { InboxMessage, PendingInteractiveEvent } from "@victoria/engine";
import { formatDateLabel } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { EventOptionContent } from "../modals/EventDecisionModal";

const FILTERS: ReadonlyArray<{ id: InboxMessage["category"] | "all"; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "event", label: "Eventos" },
  { id: "cabinet", label: "Gabinete" },
  { id: "minister", label: "Ministerios" },
  { id: "crisis", label: "Crisis" },
  { id: "foreign_impact", label: "Exterior" },
  { id: "journal", label: "Diario" },
  { id: "news", label: "Noticias" },
];

const SENDER_LABELS: Record<string, string> = {
  hacienda: "Hacienda",
  economia: "Economía",
  interior_seguridad: "Interior y Seguridad",
  comercio: "Comercio",
  prensa_internacional: "Prensa internacional",
};

const SEVERITY_STYLES: Record<InboxMessage["severity"], string> = {
  info: "border-slate-700 bg-slate-900",
  warning: "border-amber-700/60 bg-amber-950/30",
  critical: "border-rose-700/60 bg-rose-950/30",
};

function senderLabel(sender: string): string {
  return SENDER_LABELS[sender] ?? sender;
}

const CATEGORY_LABELS: Record<InboxMessage["category"], string> = {
  minister: "Ministerio",
  cabinet: "Gabinete",
  foreign_impact: "Exterior",
  event: "Evento",
  news: "Noticias",
  crisis: "Crisis",
  journal: "Diario",
};

function categoryLabel(category: InboxMessage["category"]): string {
  return CATEGORY_LABELS[category];
}

export interface InboxPanelProps {
  onOpenEventModal?: (event: PendingInteractiveEvent) => void;
}

export function InboxPanel({ onOpenEventModal }: InboxPanelProps = {}) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const isSimulating = useGameStore(selectors.isSimulating);
  const isPlaying = useGameStore(selectors.isPlaying);
  const autoPause = useGameStore(selectors.autoPauseOnEvent);
  const setPlaying = useGameStore((state) => state.setPlaying);
  const setAutoPauseOnEvent = useGameStore((state) => state.setAutoPauseOnEvent);
  const markInboxRead = useGameStore((state) => state.markInboxRead);
  const resolveInboxEvent = useGameStore((state) => state.resolveInboxEvent);
  const [filter, setFilter] = useState<InboxMessage["category"] | "all">("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const inbox = world?.inbox ?? [];
  const pendingEvents = world?.pendingEvents ?? [];
  const pendingIds = new Set(pendingEvents.map((event) => event.instanceId));
  const hasPendingLinkedMessage = inbox.some(
    (message) => message.linkedEventId !== undefined && pendingIds.has(message.linkedEventId),
  );
  const unreadCount = inbox.filter((message) => !message.read).length;

  const visible = useMemo(
    () =>
      [...inbox]
        .sort((a, b) => b.tick - a.tick || b.id.localeCompare(a.id))
        .filter((message) => filter === "all" || message.category === filter),
    [inbox, filter],
  );

  const pendingByInstance = useMemo(
    () => new Map(pendingEvents.map((event) => [event.instanceId, event])),
    [pendingEvents],
  );

  const resolvedEvents = useMemo(
    () =>
      [...(world?.resolvedEvents ?? [])]
        .filter((resolved) => resolved.countryId === playerCountryId)
        .sort((a, b) => b.tick - a.tick || b.instanceId.localeCompare(a.instanceId)),
    [world?.resolvedEvents, playerCountryId],
  );

  const selected = inbox.find((message) => message.id === selectedId) ?? null;
  const pendingEvent = selected?.linkedEventId
    ? (pendingByInstance.get(selected.linkedEventId) ?? null)
    : null;

  useEffect(() => {
    if (selectedId && visible.some((message) => message.id === selectedId)) {
      return;
    }
    setSelectedId(visible[0]?.id ?? null);
  }, [selectedId, visible]);

  useEffect(() => {
    if (autoPause && hasPendingLinkedMessage && isPlaying) {
      setPlaying(false);
    }
  }, [autoPause, hasPendingLinkedMessage, isPlaying, setPlaying]);

  const selectMessage = (message: InboxMessage) => {
    setSelectedId(message.id);
    if (!message.read) {
      void markInboxRead(message.id);
    }
  };

  if (!world) {
    return null;
  }

  return (
    <section
      aria-label="Buzón"
      data-tour-id="inbox-tab"
      data-testid="inbox-panel"
      className="@container space-y-3"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Buzón</h2>
          <p className="text-sm text-slate-400">
            {inbox.length} mensajes · {unreadCount} sin leer
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input
            type="checkbox"
            checked={autoPause}
            onChange={(event) => setAutoPauseOnEvent(event.target.checked)}
            className="h-4 w-4 accent-sky-500"
          />
          Pausar el reloj ante un evento pendiente
        </label>
      </header>

      <div
        data-tour-id="inbox-filters"
        className="flex flex-wrap gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1"
      >
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={filter === option.id}
            onClick={() => setFilter(option.id)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              filter === option.id
                ? "bg-sky-600 text-white"
                : "text-slate-300 hover:bg-slate-800 hover:text-slate-100"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <div data-tour-id="inbox-messages" className="grid gap-4 @[620px]:grid-cols-[260px_1fr]">
        <ul aria-label="Mensajes" className="max-h-[32rem] space-y-2 overflow-y-auto pr-1">
          {visible.length === 0 ? (
            <li className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-sm text-slate-400">
              No hay mensajes en esta categoría.
            </li>
          ) : (
            visible.map((message) => {
              const linkedPending = message.linkedEventId
                ? pendingByInstance.get(message.linkedEventId)
                : undefined;
              return (
                <li key={message.id}>
                  <button
                    type="button"
                    aria-pressed={selectedId === message.id}
                    onClick={() => selectMessage(message)}
                    className={`w-full rounded-xl border p-3 text-left transition-colors ${
                      selectedId === message.id
                        ? "border-sky-500 bg-sky-950/40"
                        : "border-slate-800 bg-slate-900 hover:border-slate-700"
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span>
                        {formatDateLabel(message.date)} · {senderLabel(message.sender)}
                      </span>
                      <span className="flex items-center gap-1">
                        {!message.read ? (
                          <span
                            data-testid="inbox-unread-dot"
                            aria-label="Sin leer"
                            className="h-2 w-2 rounded-full bg-sky-400"
                          />
                        ) : null}
                        <span className="capitalize">{categoryLabel(message.category)}</span>
                      </span>
                    </span>
                    <span className="mt-1 block text-sm font-semibold text-slate-100">
                      {message.title}
                    </span>
                    {linkedPending?.chainId ? (
                      <span className="mt-1 inline-block rounded-full border border-sky-700/60 bg-sky-950/40 px-2 py-0.5 text-[11px] font-medium text-sky-200">
                        Cadena de eventos — Paso {linkedPending.chainStep ?? 1}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <article
          aria-label={selected ? `Mensaje: ${selected.title}` : "Detalle del mensaje"}
          className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-5"
        >
          {selected ? (
            <div className="space-y-4">
              <header className="space-y-1 border-b border-slate-800 pb-3">
                <p className="text-xs uppercase tracking-wide text-slate-400">
                  {formatDateLabel(selected.date)} · {senderLabel(selected.sender)}
                </p>
                <h3 className="text-xl font-semibold text-slate-100">{selected.title}</h3>
              </header>
              <p className="whitespace-pre-line text-sm leading-6 text-slate-300">
                {selected.body}
              </p>

              {pendingEvent ? (
                <section
                  data-testid="inbox-event-pending"
                  className={`space-y-3 rounded-xl border p-4 ${SEVERITY_STYLES[selected.severity]}`}
                >
                  <div>
                    {pendingEvent.chainId ? (
                      <span
                        data-testid="inbox-chain-badge"
                        className="mb-2 inline-block rounded-full border border-sky-700/60 bg-sky-950/40 px-2 py-0.5 text-[11px] font-medium text-sky-200"
                      >
                        Cadena de eventos — Paso {pendingEvent.chainStep ?? 1}
                      </span>
                    ) : null}
                    <h4 className="text-sm font-semibold text-slate-100">Decisión pendiente</h4>
                    <p className="mt-1 text-sm text-slate-300">{pendingEvent.description}</p>
                  </div>
                  {onOpenEventModal ? (
                    <button
                      type="button"
                      data-testid="inbox-open-event"
                      disabled={isSimulating}
                      onClick={() => onOpenEventModal(pendingEvent)}
                      className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Abrir decisión
                    </button>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {pendingEvent.options.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          disabled={isSimulating}
                          onClick={() => void resolveInboxEvent(pendingEvent.instanceId, option.id)}
                          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-left transition-colors hover:border-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <EventOptionContent event={pendingEvent} option={option} />
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              ) : selected.linkedEventId ? (
                <p className="rounded-lg border border-emerald-800/60 bg-emerald-950/30 p-3 text-sm text-emerald-200">
                  Este evento ya fue resuelto.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-slate-400">Selecciona un mensaje para leerlo.</p>
          )}
        </article>
      </div>

      <section
        aria-label="Historial de eventos resueltos"
        data-testid="inbox-resolved-history"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h3 className="text-sm font-semibold text-slate-100">Historial de eventos resueltos</h3>
        {resolvedEvents.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">Aún no hay eventos resueltos.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {resolvedEvents.map((resolved) => (
              <li
                key={resolved.instanceId}
                className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
              >
                <p className="text-xs text-slate-400">
                  {formatDateLabel(resolved.date)} · {resolved.optionLabel}
                </p>
                {resolved.narrativeResult ? (
                  <p className="mt-1 text-sm leading-6 text-slate-200">
                    {resolved.narrativeResult}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </section>
  );
}
