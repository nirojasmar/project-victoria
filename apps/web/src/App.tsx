import { useEffect, useState } from "react";
import { useSimulationClock } from "./hooks/useSimulationClock";
import { useAutosave } from "./hooks/useAutosave";
import { selectors, useGameStore } from "./store/useGameStore";
import { CountrySelectScreen } from "./components/setup/CountrySelectScreen";
import { GameHudShell } from "./components/hud/GameHudShell";
import { SaveLoadModal, type SaveLoadModalMode } from "./components/modals/SaveLoadModal";

export default function App() {
  useSimulationClock();
  useAutosave();
  const screen = useGameStore(selectors.screen);
  const [modalMode, setModalMode] = useState<SaveLoadModalMode | null>(null);

  useEffect(() => {
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [screen]);

  return (
    <>
      {screen === "dashboard" ? (
        <GameHudShell onOpenSaveModal={() => setModalMode("save")} />
      ) : (
        <CountrySelectScreen onOpenLoadModal={() => setModalMode("load")} />
      )}
      {modalMode ? (
        <SaveLoadModal mode={modalMode} onClose={() => setModalMode(null)} />
      ) : null}
    </>
  );
}
