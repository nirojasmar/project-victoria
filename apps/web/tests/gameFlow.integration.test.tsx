import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

async function startFromCountryScreen(seed: string, difficultyLabel?: string): Promise<SimulationClient> {
  const client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  render(<App />);

  const cards = await screen.findAllByTestId("country-card");
  const colombia = cards.find((card) => card.getAttribute("data-country-id") === "COL");
  if (!colombia) throw new Error("No se encontró la tarjeta de Colombia");
  fireEvent.click(colombia);
  fireEvent.click(screen.getByRole("radio", { name: /^Sandbox Puro/ }));
  if (difficultyLabel) {
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${difficultyLabel}`) }));
  }
  fireEvent.change(screen.getByLabelText("Semilla reproducible"), { target: { value: seed } });
  fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));

  await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });
  await screen.findByTestId("topbar-country");
  return client;
}

describe("flujo completo de juego — MapShell y Escenario Año 2000", () => {
  let client: SimulationClient | null = null;

  beforeEach(() => {
    localStorage.clear();
    setSimulationClient(null);
    act(() => {
      state().resetGame();
    });
  });

  afterEach(() => {
    cleanup();
    setSimulationClient(null);
    client?.dispose();
    client = null;
    act(() => {
      state().resetGame();
    });
    localStorage.clear();
  });

  it("inicia una partida desde el Escenario Año 2000 y muestra MapShell con WorldMap2D y KPIs", async () => {
    client = await startFromCountryScreen("flujo-5-3");

    expect(state().playerCountryId).toBe("COL");
    expect(state().mode).toBe("sandbox");
    expect(screen.getByTestId("game-hud-shell")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toBeInTheDocument();
    expect(screen.getByTestId("topbar-country")).toHaveTextContent("Colombia");
    expect(screen.getByTestId("regime-badge")).toHaveTextContent("Democracia");
    expect(screen.getByTestId("topbar-date")).toHaveTextContent("2000-01-S1");
    for (const label of [
      "Saldo Fiscal",
      "PIB",
      "Inflación",
      "Estabilidad",
      "Orden",
      "Ciencia",
    ]) {
      expect(screen.getByRole("button", { name: `Desglose causal de ${label}` })).toBeInTheDocument();
    }
    expect(document.querySelectorAll('input[type="range"]')).toHaveLength(0);
  });

  it("propaga la dificultad, avanza una semana y muestra drivers causales reales", async () => {
    client = await startFromCountryScreen("flujo-semanal-5-3", "Realista");

    expect(state().difficulty).toBe("hard");
    expect(screen.getByTestId("difficulty-badge")).toHaveTextContent("Realista");

    fireEvent.click(screen.getByTestId("topbar-step"));
    await waitFor(() => expect(state().world?.tick).toBe(1), { timeout: 10_000 });
    expect(screen.getByTestId("topbar-date")).toHaveTextContent("2000-01-S2");
    expect(screen.getAllByTestId(/^kpi-delta-/)).toHaveLength(6);

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de PIB" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de PIB" });
    expect(dialog).not.toHaveTextContent("Estado inicial de enero 2000");
    expect(dialog.querySelectorAll('[data-testid^="causal-driver-"]').length).toBeGreaterThan(0);
    fireEvent.keyDown(document, { key: "Escape" });
  });

  it("controla pausa, reanudación y velocidades 1x–5x desde la TopBar", async () => {
    client = await startFromCountryScreen("controles-reloj-5-3");

    expect(screen.getByTestId("clock-status")).toHaveTextContent("En pausa");
    fireEvent.click(screen.getByTestId("topbar-play-toggle"));
    expect(state().isPlaying).toBe(true);
    expect(screen.getByTestId("topbar-play-toggle")).toHaveTextContent("Pausa");

    for (const speed of [1, 2, 3, 4, 5] as const) {
      fireEvent.click(screen.getByTestId(`speed-${speed}x`));
      expect(state().speed).toBe(speed);
      expect(screen.getByTestId(`speed-${speed}x`)).toHaveAttribute("aria-pressed", "true");
    }

    fireEvent.click(screen.getByTestId("topbar-play-toggle"));
    expect(state().isPlaying).toBe(false);
    expect(screen.getByTestId("topbar-play-toggle")).toHaveTextContent("Reanudar");
  });

  it("abre y cierra cajones sin desmontar el mapa ni mostrar sliders continuos", async () => {
    client = await startFromCountryScreen("cajones-5-3");
    const mapBefore = screen.getByTestId("world-map-gl");

    fireEvent.click(screen.getByTestId("drawer-button-economy"));
    expect(screen.getByTestId("economy-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toBe(mapBefore);
    expect(document.querySelectorAll('input[type="range"]')).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar Economía" }));
    expect(screen.queryByTestId("economy-drawer")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("drawer-button-inbox"));
    expect(screen.getByTestId("inbox-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toBe(mapBefore);
  });

  it("vuelve a la pantalla Año 2000 con Nueva partida", async () => {
    client = await startFromCountryScreen("navegacion-5-3");

    fireEvent.click(screen.getByTestId("hud-menu-button"));
    fireEvent.click(screen.getByTestId("topbar-new-game"));
    expect(state().screen).toBe("select_country");
    expect(await screen.findByTestId("start-tutorial-button")).toBeInTheDocument();
    expect(screen.getByText("NeoWorld · Escenario Año 2000")).toBeInTheDocument();
  });
});
