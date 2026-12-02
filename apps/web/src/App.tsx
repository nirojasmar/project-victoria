import { useState } from "react";
import { useSimulationClock } from "./hooks/useSimulationClock";
import { useAutosave } from "./hooks/useAutosave";
import { selectors, useGameStore } from "./store/useGameStore";
import { CountrySelectScreen } from "./components/setup/CountrySelectScreen";
import { DashboardShell } from "./components/layout/DashboardShell";
import { SaveLoadModal, type SaveLoadModalMode } from "./components/modals/SaveLoadModal";

export default function App() {
  useSimulationClock();
  useAutosave();
  const screen = useGameStore(selectors.screen);
  const [modalMode, setModalMode] = useState<SaveLoadModalMode | null>(null);

  return (
    <>
      {screen === "dashboard" ? (
        <DashboardShell onOpenSaveModal={() => setModalMode("save")} />
      ) : (
        <CountrySelectScreen onOpenLoadModal={() => setModalMode("load")} />
      )}
      {modalMode ? (
        <SaveLoadModal mode={modalMode} onClose={() => setModalMode(null)} />
      ) : null}
    </>
  );
}
