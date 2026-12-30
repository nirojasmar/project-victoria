import type { ReactNode } from "react";
import {
  CabinetIcon,
  ChartsIcon,
  DiplomacyIcon,
  EconomyIcon,
  InboxIcon,
  JournalIcon,
  ReformsIcon,
  ResourcesIcon,
  TechIcon,
} from "../icons/GameIcons";

export type HudDrawer =
  | "economy"
  | "reforms"
  | "cabinet"
  | "inbox"
  | "journal"
  | "charts"
  | "tech"
  | "resources"
  | "diplomacy";

interface DockEntry {
  id: HudDrawer;
  label: string;
  icon: ReactNode;
  prepared?: boolean;
}

const ENTRIES: readonly DockEntry[] = [
  { id: "economy", label: "Economía", icon: <EconomyIcon size={17} /> },
  { id: "reforms", label: "Reformas", icon: <ReformsIcon size={17} /> },
  { id: "cabinet", label: "Gabinete", icon: <CabinetIcon size={17} /> },
  { id: "journal", label: "Journal", icon: <JournalIcon size={17} /> },
  { id: "inbox", label: "Buzón", icon: <InboxIcon size={17} /> },
  { id: "charts", label: "Gráficas / Ranking", icon: <ChartsIcon size={17} /> },
  { id: "tech", label: "Ciencia y Tecnología", icon: <TechIcon size={17} />, prepared: true },
  { id: "resources", label: "Recursos Estratégicos", icon: <ResourcesIcon size={17} />, prepared: true },
  { id: "diplomacy", label: "Diplomacia y Ciber", icon: <DiplomacyIcon size={17} />, prepared: true },
];

export interface LeftIconDockProps {
  activeDrawer: HudDrawer | null;
  onSelect: (drawer: HudDrawer) => void;
  unreadCount: number;
}

export function LeftIconDock({ activeDrawer, onSelect, unreadCount }: LeftIconDockProps) {
  return (
    <nav
      data-testid="left-icon-dock"
      aria-label="Cajones de Estado"
      className="pointer-events-auto fixed bottom-0 left-0 top-12 z-40 flex w-14 flex-col items-center gap-1 border-r border-slate-800/90 bg-slate-950/92 py-2 backdrop-blur"
    >
      {ENTRIES.map((entry) => {
        const active = activeDrawer === entry.id;
        return (
          <button
            key={entry.id}
            type="button"
            data-testid={`drawer-button-${entry.id}`}
            data-prepared={entry.prepared ? "true" : undefined}
            aria-label={entry.prepared ? `${entry.label} (Ola 6)` : entry.label}
            aria-pressed={active}
            title={entry.prepared ? `${entry.label} · disponible en Ola 6` : entry.label}
            onClick={() => onSelect(entry.id)}
            className={`relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
              active
                ? "border-sky-500 bg-sky-600/30 text-sky-100"
                : entry.prepared
                  ? "border-slate-800 bg-slate-900/40 text-slate-500 hover:border-slate-600 hover:text-slate-300"
                  : "border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500 hover:text-slate-100"
            }`}
          >
            {entry.icon}
            {entry.id === "inbox" && unreadCount > 0 ? (
              <span
                data-testid="drawer-inbox-badge"
                className="absolute -right-1 -top-1 min-w-4 rounded-full bg-sky-500 px-1 text-center text-[9px] font-bold leading-4 text-white"
              >
                {unreadCount}
              </span>
            ) : null}
            {entry.prepared ? (
              <span aria-hidden="true" className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-slate-600" />
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
