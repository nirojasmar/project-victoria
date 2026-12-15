import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  CRISIS_IDS,
  CRISIS_LABELS,
  ENGINE_CONFIG,
  getCrisisDefeatWindow,
  type CrisisId,
} from "@victoria/engine";
import type { DashboardTab } from "../../store/useGameStore";
import { selectors, useGameStore } from "../../store/useGameStore";
import { TAB_ICONS } from "../../lib/icons";
import {
  hasSeenTabTour,
  markTabTourSeen,
  resetTabTours,
  skipAllTabTours,
} from "../../lib/tourSteps";
import { KpiStrip } from "./KpiStrip";
import { TopBar } from "./TopBar";
import { GlossaryModal } from "../modals/GlossaryModal";
import { SpotlightTour } from "../onboarding/SpotlightTour";
import { TutorialMissionBanner } from "../onboarding/TutorialMissionBanner";
import { OverviewTab } from "../overview/OverviewTab";
import { EconomyTab } from "../economy/EconomyTab";
import { BudgetTab } from "../budget/BudgetTab";
import { ResourcesTab } from "../resources/ResourcesTab";
import { CongressTab } from "../congress/CongressTab";
import { TradeAndWorldTab } from "../trade/TradeAndWorldTab";
import { JournalTab } from "../journal/JournalTab";
import { ChartsTab } from "../charts/ChartsTab";
import { WorldFeedPanel } from "../news/WorldFeedPanel";
import { InboxTab } from "../inbox/InboxTab";
import { CabinetTab } from "../cabinet/CabinetTab";
import { GameOverModal } from "../modals/GameOverModal";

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
  { id: "resources", label: "Recursos" },
  { id: "congress", label: "Congreso" },
  { id: "trade", label: "Comercio y Mundo" },
  { id: "journal", label: "Journal" },
  { id: "charts", label: "Gráficas" },
  { id: "cabinet", label: "Gabinete" },
  { id: "inbox", label: "Buzón" },
];

/** Crisis cuya actividad sostenida termina la partida (coincide con `stepWorld`). */
const DEFEAT_CRISES: readonly CrisisId[] = ["debt", "social"];

/**
 * Banner fijo bajo los KPIs: muestra cualquier crisis en aviso o activa y la
 * cuenta regresiva derivada de la misma ventana que usa el motor.
 */
function CrisisBanner() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const difficulty = useGameStore(selectors.difficulty);
  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const alerts = CRISIS_IDS.filter(
    (id) => country.crises[id].status !== "inactive",
  );
  if (alerts.length === 0) {
    return null;
  }

  const window = getCrisisDefeatWindow(ENGINE_CONFIG, difficulty);
  return (
    <div
      role="alert"
      data-testid="crisis-banner"
      className="rounded-lg border border-rose-700 bg-rose-950/60 px-3 py-2 text-sm text-rose-100"
    >
      <ul className="space-y-1">
        {alerts.map((id) => {
          const state = country.crises[id];
          const isDefeat = DEFEAT_CRISES.includes(id);
          const isDeescalatingWarning =
            state.status === "warning" &&
            isDefeat &&
            state.severityWeeks >= window.activationWeeks;
          const counter = isDeescalatingWarning
            ? `En desescalada (${state.severityWeeks} semanas acumuladas)`
            : state.status === "active" && isDefeat
              ? `Semana ${state.severityWeeks}/${window.totalWeeks} antes de destitución`
              : state.status === "warning" && isDefeat
                ? `Semana ${state.severityWeeks}/${window.activationWeeks} antes de activación`
                : state.status === "active"
                  ? `Activa desde hace ${state.severityWeeks} semanas`
                  : `Aviso: ${state.severityWeeks} semanas consecutivas`;
          return (
            <li key={id} data-testid={`crisis-banner-${id}`}>
              <span aria-hidden="true">{state.status === "active" ? "🚨" : "⚠️"}</span>{" "}
              <strong>{CRISIS_LABELS[id]}</strong> —{" "}
              {state.status === "active" ? "crisis activa" : "en aviso"} — {counter}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function DashboardShell({ onOpenSaveModal }: DashboardShellProps = {}) {
  const activeTab = useGameStore(selectors.activeTab);
  const world = useGameStore(selectors.world);
  const setActiveTab = useGameStore((state) => state.setActiveTab);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [tourTab, setTourTab] = useState<DashboardTab | null>(null);
  const [tourRestartKey, setTourRestartKey] = useState(0);
  const unreadCount = world?.inbox.filter((message) => !message.read).length ?? 0;
  const gameOverOpen =
    world?.gameStatus?.status === "defeat" ||
    world?.gameStatus?.status === "milestone_reached";

  // Primer acceso a una pestaña: abre su micro-recorrido si aún no se vio.
  useEffect(() => {
    setTourTab(hasSeenTabTour(activeTab) ? null : activeTab);
  }, [activeTab]);

  const closeTour = () => {
    if (tourTab) {
      markTabTourSeen(tourTab);
    }
    setTourTab(null);
  };

  const skipAllTours = () => {
    skipAllTabTours();
    setTourTab(null);
  };

  const restartTours = () => {
    resetTabTours();
    setTourRestartKey((key) => key + 1);
    setTourTab(activeTab);
  };

  const focusTab = (index: number) => {
    const next = (index + TABS.length) % TABS.length;
    tabRefs.current[next]?.focus();
  };

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      focusTab(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusTab(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusTab(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusTab(TABS.length - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      // Activación manual: el foco no cambia la pestaña hasta confirmar.
      event.preventDefault();
      const tab = TABS[index];
      if (tab) setActiveTab(tab.id);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <TopBar
        onOpenSaveModal={onOpenSaveModal}
        onOpenGlossary={() => setGlossaryOpen(true)}
        onOpenTutorial={() => setTourTab(activeTab)}
        onResetTutorials={restartTours}
      />
      <main className="mx-auto max-w-[1400px] space-y-4 px-4 py-4">
        <KpiStrip />
        <CrisisBanner />
        <TutorialMissionBanner />

        <nav
          role="tablist"
          aria-label="Secciones del dashboard"
          className="flex flex-wrap gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1"
        >
          {TABS.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => {
                tabRefs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              aria-controls={`panel-${tab.id}`}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                activeTab === tab.id
                  ? "bg-sky-600 text-white"
                  : "text-slate-300 hover:bg-slate-800 hover:text-slate-100"
              }`}
            >
              <span aria-hidden="true" className="mr-1.5">
                {TAB_ICONS[tab.id]}
              </span>
              {tab.label}
              {tab.id === "inbox" && unreadCount > 0 ? (
                <span
                  data-testid="inbox-unread-count"
                  className="ml-1.5 rounded-full bg-sky-500 px-1.5 py-0.5 text-xs font-bold text-white"
                >
                  {unreadCount}
                </span>
              ) : null}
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
          ) : activeTab === "resources" ? (
            <ResourcesTab />
          ) : activeTab === "congress" ? (
            <CongressTab />
          ) : activeTab === "trade" ? (
            <TradeAndWorldTab />
          ) : activeTab === "journal" ? (
            <JournalTab />
          ) : activeTab === "charts" ? (
            <ChartsTab />
          ) : activeTab === "cabinet" ? (
            <CabinetTab />
          ) : (
            <InboxTab />
          )}
        </div>
      </main>
      <WorldFeedPanel />
      <GameOverModal />
      <GlossaryModal open={glossaryOpen} onClose={() => setGlossaryOpen(false)} />
      <SpotlightTour
        key={tourRestartKey}
        tab={tourTab}
        label={TABS.find((tab) => tab.id === tourTab)?.label}
        suspended={glossaryOpen || gameOverOpen}
        onClose={closeTour}
        onSkipAll={skipAllTours}
      />
    </div>
  );
}
