import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CountryId, PendingInteractiveEvent } from "@victoria/engine";
import { selectors, useGameStore, type DashboardTab } from "../../store/useGameStore";
import { markTabTourSeen, skipAllTabTours } from "../../lib/tourSteps";
import { WorldMapGL } from "../map/WorldMapGL";
import { CityDrawer } from "../city/CityDrawer";
import { EconomyDrawer } from "../drawers/EconomyDrawer";
import { ReformsDrawer } from "../drawers/ReformsDrawer";
import { CabinetDrawer } from "../drawers/CabinetDrawer";
import { InboxPanel } from "../inbox/InboxPanel";
import { JournalTab } from "../journal/JournalTab";
import { ChartsTab } from "../charts/ChartsTab";
import { TechPanel } from "../panels/TechPanel";
import { ResourcesPanel } from "../panels/ResourcesPanel";
import { DiplomacyPanel } from "../panels/DiplomacyPanel";
import { WorldRankingTable } from "../trade/WorldRankingTable";
import { TutorialMissionBanner } from "../onboarding/TutorialMissionBanner";
import { SpotlightTour } from "../onboarding/SpotlightTour";
import { GameOverModal } from "../modals/GameOverModal";
import { GlossaryModal } from "../modals/GlossaryModal";
import { EventDecisionModal } from "../modals/EventDecisionModal";
import { TopVitalBar } from "./TopVitalBar";
import { LeftIconDock, type HudDrawer } from "./LeftIconDock";
import { ExpandablePanel } from "./ExpandablePanel";
import { RightOutliner } from "./RightOutliner";
import { AlertBubbles } from "./AlertBubbles";
import { BottomLensesBar } from "./BottomLensesBar";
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

export interface GameHudShellProps {
  onOpenSaveModal?: () => void;
}

const DRAWER_META: Record<HudDrawer, { title: string; icon: ReactNode; closeLabel?: string }> = {
  economy: { title: "Economía", icon: <EconomyIcon size={15} /> },
  reforms: { title: "Reformas", icon: <ReformsIcon size={15} /> },
  cabinet: { title: "Gabinete", icon: <CabinetIcon size={15} /> },
  inbox: { title: "Buzón", icon: <InboxIcon size={15} />, closeLabel: "Cerrar Buzón" },
  journal: { title: "Journal", icon: <JournalIcon size={15} />, closeLabel: "Cerrar Journal" },
  charts: { title: "Gráficas y Ranking", icon: <ChartsIcon size={15} />, closeLabel: "Cerrar Gráficas" },
  tech: { title: "Ciencia y Tecnología", icon: <TechIcon size={15} /> },
  resources: { title: "Recursos Estratégicos", icon: <ResourcesIcon size={15} /> },
  diplomacy: { title: "Diplomacia y Ciber", icon: <DiplomacyIcon size={15} /> },
};

export function GameHudShell({ onOpenSaveModal }: GameHudShellProps = {}) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const isSimulating = useGameStore(selectors.isSimulating);
  const activeLens = useGameStore(selectors.activeLens);
  const focusedCountryId = useGameStore(selectors.focusedCountryId);
  const autoPauseOnEvent = useGameStore(selectors.autoPauseOnEvent);
  const activeTab = useGameStore(selectors.activeTab);
  const startMegaproject = useGameStore((state) => state.startMegaproject);
  const cancelMegaproject = useGameStore((state) => state.cancelMegaproject);
  const resolveEvent = useGameStore((state) => state.resolveEvent);
  const setActiveLens = useGameStore((state) => state.setActiveLens);
  const setFocusedCountryId = useGameStore((state) => state.setFocusedCountryId);

  const [activeDrawer, setActiveDrawer] = useState<HudDrawer | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [tourTab, setTourTab] = useState<DashboardTab | null>(null);
  const [eventModalId, setEventModalId] = useState<string | null>(null);
  const autoOpenedRef = useRef<Set<string>>(new Set());

  const pendingEvents = (world?.pendingEvents ?? []).filter(
    (event) => event.countryId === playerCountryId,
  );
  const pendingKey = pendingEvents.map((event) => event.instanceId).join("|");

  useEffect(() => {
    if (activeDrawer === "journal") {
      useGameStore.getState().recordTutorialSignal("journal-visited");
    }
  }, [activeDrawer]);

  useEffect(() => {
    if (!autoPauseOnEvent) return;
    for (const event of pendingEvents) {
      if (!autoOpenedRef.current.has(event.instanceId)) {
        autoOpenedRef.current.add(event.instanceId);
        setEventModalId(event.instanceId);
        break;
      }
    }
  }, [autoPauseOnEvent, pendingKey]);

  useEffect(() => {
    if (eventModalId !== null && !pendingEvents.some((event) => event.instanceId === eventModalId)) {
      setEventModalId(null);
    }
  }, [eventModalId, pendingKey]);

  if (!world || !playerCountryId) return null;
  const playerCountry = world.countries[playerCountryId];
  if (!playerCountry) return null;

  const unreadCount = (world.inbox ?? []).filter((message) => !message.read).length;
  const modalEvent = pendingEvents.find((event) => event.instanceId === eventModalId) ?? null;
  const selectedRegion =
    selectedRegionId !== null
      ? (playerCountry.regions ?? []).find((region) => region.id === selectedRegionId)
      : undefined;

  const openDrawer = (drawer: HudDrawer) => {
    const nextDrawer = activeDrawer === drawer ? null : drawer;
    setActiveDrawer(nextDrawer);
    if (nextDrawer === "resources") setActiveLens("resources");
    if (nextDrawer === "diplomacy") setActiveLens("diplomacy_cyber");
  };
  const handleSelectRegion = (regionId: string, countryId: CountryId) => {
    if (countryId === playerCountryId) {
      setSelectedRegionId(regionId);
      return;
    }
    setSelectedRegionId(null);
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
  const handleOpenEventModal = (event: PendingInteractiveEvent) => {
    autoOpenedRef.current.add(event.instanceId);
    setEventModalId(event.instanceId);
  };
  const handleResolveEvent = async (instanceId: string, optionId: string) => {
    await resolveEvent(instanceId, optionId);
    setEventModalId((current) => (current === instanceId ? null : current));
  };

  const meta = activeDrawer ? DRAWER_META[activeDrawer] : null;

  return (
    <div
      data-testid="game-hud-shell"
      className="relative h-screen w-screen overflow-hidden bg-slate-950 text-slate-100"
    >
      <div data-testid="hud-map-layer" className="absolute inset-0">
        <WorldMapGL
          world={world}
          playerCountryId={playerCountryId}
          activeLens={activeLens}
          selectedRegionId={selectedRegionId}
          focusedCountryId={focusedCountryId}
          onSelectCountry={(countryId) => {
            setFocusedCountryId(countryId);
            if (countryId !== playerCountryId) {
              setSelectedRegionId(null);
              setActiveDrawer("diplomacy");
              setActiveLens("diplomacy_cyber");
            }
          }}
          onSelectRegion={handleSelectRegion}
          onLensChange={(lens) => setActiveLens(lens)}
          fillViewport
          hideLensControls
        />
      </div>

      <div className="pointer-events-none absolute inset-0 z-20">
        <TopVitalBar
          onOpenSaveModal={onOpenSaveModal}
          onOpenGlossary={() => setGlossaryOpen(true)}
          onStartTour={() => setTourTab(activeTab)}
        />

        <div data-testid="tutorial-banner-wrapper" className="pointer-events-none absolute bottom-16 left-16 right-72 z-30">
          <TutorialMissionBanner onNavigate={handleTutorialNavigate} />
        </div>

        <AlertBubbles
          onOpenEvent={handleOpenEventModal}
          onOpenReforms={() => setActiveDrawer("reforms")}
          onOpenResources={() => {
            setActiveDrawer("resources");
            setActiveLens("resources");
          }}
        />

        <LeftIconDock
          activeDrawer={activeDrawer}
          onSelect={openDrawer}
          unreadCount={unreadCount}
        />

        <RightOutliner />

        <BottomLensesBar
          activeLens={activeLens}
          onLensChange={(lens) => setActiveLens(lens)}
        />
      </div>

      {activeDrawer && meta ? (
        <ExpandablePanel
          title={meta.title}
          icon={meta.icon}
          closeLabel={meta.closeLabel}
          onClose={() => setActiveDrawer(null)}
        >
          {activeDrawer === "economy" ? <EconomyDrawer onClose={() => setActiveDrawer(null)} /> : null}
          {activeDrawer === "reforms" ? <ReformsDrawer onClose={() => setActiveDrawer(null)} /> : null}
          {activeDrawer === "cabinet" ? <CabinetDrawer onClose={() => setActiveDrawer(null)} /> : null}
          {activeDrawer === "inbox" ? (
            <div data-testid="inbox-drawer" className="h-full overflow-y-auto p-3">
              <InboxPanel onOpenEventModal={handleOpenEventModal} />
            </div>
          ) : null}
          {activeDrawer === "journal" ? (
            <div data-testid="journal-drawer" className="p-3">
              <JournalTab />
            </div>
          ) : null}
          {activeDrawer === "charts" ? (
            <div data-testid="charts-drawer" className="space-y-4 p-3">
              <WorldRankingTable />
              <ChartsTab />
            </div>
          ) : null}
          {activeDrawer === "tech" ? <TechPanel /> : null}
          {activeDrawer === "resources" ? <ResourcesPanel /> : null}
          {activeDrawer === "diplomacy" ? <DiplomacyPanel /> : null}
        </ExpandablePanel>
      ) : null}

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

      <EventDecisionModal
        event={modalEvent}
        onResolve={handleResolveEvent}
        onClose={() => setEventModalId(null)}
        isSimulating={isSimulating}
        queueCount={pendingEvents.length}
      />

      <GameOverModal />
      <GlossaryModal open={glossaryOpen} onClose={() => setGlossaryOpen(false)} />
      <SpotlightTour
        tab={tourTab}
        onClose={() => {
          if (tourTab) markTabTourSeen(tourTab);
          setTourTab(null);
        }}
        onSkipAll={() => {
          skipAllTabTours();
          setTourTab(null);
        }}
        suspended={modalEvent !== null || glossaryOpen}
      />
    </div>
  );
}

