import { useState, type ReactNode } from "react";
import { CollapseIcon, CloseIcon, ExpandIcon } from "../icons/GameIcons";

export interface ExpandablePanelProps {
  title: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  testId?: string;
  closeLabel?: string;
}

/**
 * Cajón anclado a la izquierda que alterna 460px / 860px. El contenido usa
 * `@container` para que sus grids internos respondan al ancho del cajón.
 */
export function ExpandablePanel({
  title,
  icon,
  onClose,
  children,
  testId,
  closeLabel = "Cerrar panel",
}: ExpandablePanelProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <aside
      data-testid={testId ?? "expandable-panel"}
      data-panel-width={expanded ? "expanded" : "normal"}
      aria-label={title}
      className={`pointer-events-auto fixed bottom-0 left-14 top-12 z-40 flex flex-col border-r border-slate-700 bg-slate-950 shadow-2xl shadow-slate-950/70 transition-[width] ${
        expanded
          ? "w-[860px] max-w-[calc(100vw-88px)]"
          : "w-[460px] max-w-[calc(100vw-88px)]"
      }`}
    >
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-slate-800 px-3">
        {icon ? <span className="text-sky-400">{icon}</span> : null}
        <span className="truncate text-[11px] font-semibold uppercase tracking-widest text-sky-400">
          {title}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            data-testid="panel-toggle-width"
            aria-label={expanded ? "Contraer panel" : "Expandir panel"}
            aria-pressed={expanded}
            title={expanded ? "Contraer panel" : "Expandir panel"}
            onClick={() => setExpanded((value) => !value)}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-slate-100"
          >
            {expanded ? <CollapseIcon size={14} /> : <ExpandIcon size={14} />}
          </button>
          <button
            type="button"
            aria-label={closeLabel}
            title="Cerrar panel"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-slate-100"
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>
      <div data-testid="expandable-panel-content" className="@container min-h-0 flex-1 overflow-y-auto">
        {children}
      </div>
    </aside>
  );
}
