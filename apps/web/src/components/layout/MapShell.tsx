import { useEffect, useState } from "react";
import type { CountryId } from "@victoria/engine";
import { selectors, useGameStore, type DashboardTab } from "../../store/useGameStore";
import { WorldMap2D } from "../map/WorldMap2D";
import { CityDrawer } from "../city/CityDrawer";
import { TopBar } from "./TopBar";
import { CrisisBanner, type CrisisDrawerTarget } from "./CrisisBanner";
import { EconomyDrawer } from "../drawers/EconomyDrawer";
import { ReformsDrawer } from "../drawers/ReformsDrawer";
import { CabinetDrawer } from "../drawers/CabinetDrawer";
import { InboxDrawer } from "../drawers/InboxDrawer";
import { JournalTab } from "../journal/JournalTab";
import { ChartsTab } from "../charts/ChartsTab";
import { WorldRankingTable } from "../trade/WorldRankingTable";
import { TutorialMissionBanner } from "../onboarding/TutorialMissionBanner";
import { GameOverModal } from "../modals/GameOverModal";
import { GlossaryModal } from "../modals/GlossaryModal";

export interface MapShellProps {
  onOpenSaveModal?: () => void;
}

type ShellDrawer = "economy" | "reforms" | "cabinet" | "inbox" | "journal" | "charts";

const DRAWER_BUTTONS: ReadonlyArray<{ id: ShellDrawer; label: string; icon: string }> = [
  { id: "economy", label: "Economía", icon: "📈" },
  { id: "reforms", label: "Reformas", icon: "🏛️" },
  { id: "cabinet", label: "Gabinete", icon: "💼" },
  { id: "inbox", label: "Buzón", icon: "📥" },
  { id: "journal", label: "Journal", icon: "📓" },
  { id: "charts", label: "Gráficas / Ranking", icon: "📉" },
];

const PANEL_CLASS =
  "fixed inset-y-0 right-0 z-50 w-full max-w-xl overflow-y-auto border-l border-slate-700 bg-slate-950 shadow-2xl shadow-slate-950/70";

/**
 * Cascarón principal de Capa 1: mapa 2D siempre montado como lienzo central,
 * TopBar, franja de crisis y cajones de estado que se abren/cierran encima.
 */
export function MapShell({ onOpenSaveModal }: MapShellProps = {}) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const isSimulating = useGameStore(selectors.isSimulating);
  const startMegaproject = useGameStore((state) => state.startMegaproject);
  const cancelMegaproject = useGameStore((state) => state.cancelMegaproject);

  const [activeDrawer, setActiveDrawer] = useState<ShellDrawer | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [glossaryOpen, setGlossaryOpen] = useState(false);

  useEffect(() => {
    if (activeDrawer === "journal") {
      useGameStore.getState().recordTutorialSignal("journal-visited");
    }
  }, [activeDrawer]);

  if (!world || !playerCountryId) {
    return null;
  }

  const playerCountry = world.countries[playerCountryId];
  if (!playerCountry) {
    return null;
  }

  const unreadCount = (world.inbox ?? []).filter((message) => !message.read).length;
  const openDrawer = (drawer: ShellDrawer) => {
    setActiveDrawer((current) => (current === drawer ? null : drawer));
  };
  const handleCrisisDrawer = (drawer: CrisisDrawerTarget) => {
    setActiveDrawer(drawer);
  };
  const handleTutorialNavigate = (tab: DashboardTab) => {
    setSelectedRegionId(null);
    switch (tab) {
      case "economy":
      case "budget":
        setActiveDrawer("economy");
        break;
      case "cabinet":
        setActiveDrawer("cabinet");
        break;
      case "inbox":
        setActiveDrawer("inbox");
        break;
      case "journal":
        setActiveDrawer("journal");
        break;
      case "charts":
        setActiveDrawer("charts");
        break;
      default:
        setActiveDrawer(null);
        break;
    }
  };
  const selectedRegion =
    selectedRegionId !== null
      ? (playerCountry.regions ?? []).find((region) => region.id === selectedRegionId)
      : undefined;

  const handleSelectRegion = (regionId: string, countryId: CountryId) => {
    if (countryId === playerCountryId) {
      setSelectedRegionId(regionId);
      return;
    }
    setSelectedRegionId(null);
  };

  return (
    <div
      data-testid="map-shell"
      className="flex min-h-screen flex-col bg-slate-950 text-slate-100"
    >
      <div className="sticky top-0 z-30">
        <TopBar
          onOpenSaveModal={onOpenSaveModal}
          onOpenGlossary={() => setGlossaryOpen(true)}
          onOpenInbox={() => setActiveDrawer("inbox")}
          onOpenJournal={() => setActiveDrawer("journal")}
        />
        <CrisisBanner onOpenDrawer={handleCrisisDrawer} />
      </div>

      <nav
        data-testid="drawer-bar"
        aria-label="Cajones de Estado"
        className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900/70 px-3 py-1.5 sm:px-4"
      >
        <span className="mr-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          Cajones de Estado
        </span>
        {DRAWER_BUTTONS.map((drawer) => (
          <button
            key={drawer.id}
            type="button"
            data-testid={`drawer-button-${drawer.id}`}
            aria-pressed={activeDrawer === drawer.id}
            onClick={() => openDrawer(drawer.id)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
              activeDrawer === drawer.id
                ? "border-sky-500 bg-sky-600/30 text-sky-100"
                : "border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-slate-100"
            }`}
          >
            <span aria-hidden="true" className="mr-1">
              {drawer.icon}
            </span>
            {drawer.label}
            {drawer.id === "inbox" && unreadCount > 0 ? (
              <span
                data-testid="drawer-inbox-badge"
                className="ml-1.5 rounded-full bg-sky-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
              >
                {unreadCount}
              </span>
            ) : null}
          </button>
        ))}
        <span className="ml-auto hidden text-[11px] text-slate-500 sm:inline">
          Clic en un pin de ciudad para abrir su panel · Espacio pausa · 1–5 velocidad
        </span>
      </nav>

      <main className="relative flex flex-1 flex-col">
        <div className="mx-auto w-full max-w-3xl px-3 pt-2 empty:hidden">
          <TutorialMissionBanner onNavigate={handleTutorialNavigate} />
        </div>
        <section
          data-testid="map-canvas"
          aria-label="Mapa 2D"
          className="relative flex min-h-[65vh] flex-1 flex-col p-2 sm:p-3"
        >
          <WorldMap2D
            world={world}
            playerCountryId={playerCountryId}
            selectedRegionId={selectedRegionId}
            onSelectRegion={handleSelectRegion}
            onSelectCountry={(countryId) => {
              if (countryId !== playerCountryId) {
                setSelectedRegionId(null);
              }
            }}
          />
        </section>
      </main>

      {selectedRegion ? (
        <div className="fixed inset-y-0 right-0 z-40 w-full max-w-md shadow-2xl shadow-slate-950/70">
          <CityDrawer
            region={selectedRegion}
            country={playerCountry}
            world={world}
            isSimulating={isSimulating}
            onStartMegaproject={(regionId, definitionId) =>
              startMegaproject(regionId, definitionId)
            }
            onCancelMegaproject={(regionId, instanceId) =>
              cancelMegaproject(regionId, instanceId)
            }
            onClose={() => setSelectedRegionId(null)}
          />
        </div>
      ) : null}

      {activeDrawer === "economy" ? (
        <div className={PANEL_CLASS}>
          <EconomyDrawer onClose={() => setActiveDrawer(null)} />
        </div>
      ) : null}
      {activeDrawer === "reforms" ? (
        <div className={PANEL_CLASS}>
          <ReformsDrawer onClose={() => setActiveDrawer(null)} />
        </div>
      ) : null}
      {activeDrawer === "cabinet" ? (
        <div className={PANEL_CLASS}>
          <CabinetDrawer onClose={() => setActiveDrawer(null)} />
        </div>
      ) : null}
      {activeDrawer === "inbox" ? (
        <div className={PANEL_CLASS}>
          <InboxDrawer onClose={() => setActiveDrawer(null)} />
        </div>
      ) : null}
      {activeDrawer === "journal" ? (
        <div className={PANEL_CLASS} data-testid="journal-drawer">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-sky-400">
              Cajón de Estado · Journal
            </span>
            <button
              type="button"
              aria-label="Cerrar Journal"
              onClick={() => setActiveDrawer(null)}
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cerrar
            </button>
          </div>
          <div className="p-4">
            <JournalTab />
          </div>
        </div>
      ) : null}
      {activeDrawer === "charts" ? (
        <div className={PANEL_CLASS} data-testid="charts-drawer">
          <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
            <span className="text-[11px] font-semibold uppercase tracking-widest text-sky-400">
              Cajón de Estado · Gráficas y Ranking
            </span>
            <button
              type="button"
              aria-label="Cerrar Gráficas"
              onClick={() => setActiveDrawer(null)}
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
            >
              Cerrar
            </button>
          </div>
          <div className="space-y-4 p-4">
            <WorldRankingTable />
            <ChartsTab />
          </div>
        </div>
      ) : null}

      <GameOverModal />
      <GlossaryModal open={glossaryOpen} onClose={() => setGlossaryOpen(false)} />
    </div>
  );
}
