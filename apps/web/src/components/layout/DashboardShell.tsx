import type { DashboardTab } from "../../store/useGameStore";
import { selectors, useGameStore } from "../../store/useGameStore";
import { KpiStrip } from "./KpiStrip";
import { TopBar } from "./TopBar";
import { OverviewTab } from "../overview/OverviewTab";
import { EconomyTab } from "../economy/EconomyTab";
import { BudgetTab } from "../budget/BudgetTab";
import { TradeAndWorldTab } from "../trade/TradeAndWorldTab";
import { ChartsTab } from "../charts/ChartsTab";
import { WorldFeedPanel } from "../news/WorldFeedPanel";

export interface DashboardShellProps {
  /** Sustituye la descarga rápida de guardado por el modal de la Ola 5. */
  onOpenSaveModal?: () => void;
}

interface TabDefinition {
  id: DashboardTab;
  label: string;
}

const TABS: readonly TabDefinition[] = [
  { id: "overview", label: "Resumen" },
  { id: "economy", label: "Economía" },
  { id: "budget", label: "Presupuesto e Infraestructura" },
  { id: "trade", label: "Comercio y Mundo" },
  { id: "charts", label: "Gráficas" },
];

export function DashboardShell({ onOpenSaveModal }: DashboardShellProps = {}) {
  const activeTab = useGameStore(selectors.activeTab);
  const setActiveTab = useGameStore((state) => state.setActiveTab);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <TopBar onOpenSaveModal={onOpenSaveModal} />
      <main className="mx-auto max-w-[1400px] space-y-4 px-4 py-4">
        <KpiStrip />

        <nav
          role="tablist"
          aria-label="Secciones del dashboard"
          className="flex flex-wrap gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              aria-controls={`panel-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? "bg-sky-600 text-white"
                  : "text-slate-300 hover:bg-slate-800 hover:text-slate-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div
          role="tabpanel"
          id={`panel-${activeTab}`}
          aria-labelledby={`tab-${activeTab}`}
        >
          {activeTab === "overview" ? (
            <OverviewTab />
          ) : activeTab === "economy" ? (
            <EconomyTab />
          ) : activeTab === "budget" ? (
            <BudgetTab />
          ) : activeTab === "trade" ? (
            <TradeAndWorldTab />
          ) : (
            <ChartsTab />
          )}
        </div>
      </main>
      <WorldFeedPanel />
    </div>
  );
}
