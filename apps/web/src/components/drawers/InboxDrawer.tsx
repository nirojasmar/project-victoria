import { InboxTab } from "../inbox/InboxTab";

export interface InboxDrawerProps {
  onClose?: () => void;
}

/** Cajón lateral del Buzón: reutiliza la lógica de InboxTab con memorandos de gabinete. */
export function InboxDrawer({ onClose }: InboxDrawerProps) {
  return (
    <aside
      data-testid="inbox-drawer"
      aria-label="Cajón del Buzón"
      className="flex h-full w-full flex-col gap-3 overflow-y-auto bg-slate-950 p-4 text-slate-100"
    >
      <header className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-widest text-sky-400">
          Cajón de Estado · Capa 1
        </p>
        {onClose ? (
          <button
            type="button"
            aria-label="Cerrar Buzón"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cerrar
          </button>
        ) : null}
      </header>
      <InboxTab />
    </aside>
  );
}
