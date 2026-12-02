import { useSimulationClock } from "./hooks/useSimulationClock";
import { selectors, useGameStore } from "./store/useGameStore";
import { CountrySelectScreen } from "./components/setup/CountrySelectScreen";
import { DashboardShell } from "./components/layout/DashboardShell";

export default function App() {
  useSimulationClock();
  const screen = useGameStore(selectors.screen);

  return screen === "dashboard" ? <DashboardShell /> : <CountrySelectScreen />;
}
