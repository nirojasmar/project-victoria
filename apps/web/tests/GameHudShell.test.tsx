import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PendingInteractiveEvent } from "@victoria/engine";
import App from "../src/App";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

const PENDING_EVENT: PendingInteractiveEvent = {
  instanceId: "recession:COL:hud",
  eventId: "recession",
  countryId: "COL",
  tick: 0,
  date: "2000-01-S1",
  title: "Recesión industrial",
  description: "La industria pide una respuesta urgente.",
  category: "economy",
  options: [
    {
      id: "stimulus",
      label: "Estímulo fiscal",
      description: "Aumentar el gasto público.",
      tradeoffSummary: "+PIB y aprobación, más deuda",
      effects: { fiscalBalanceBillionsUsd: -8, governmentApprovalDelta: 3 },
      temporaryModifiers: [],
    },
  ],
};

async function startGame(client: SimulationClient, seed: string): Promise<void> {
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed });
  render(<App />);
  await screen.findByTestId("top-vital-bar");
}

describe("GameHudShell — Tarea 5.2", () => {
  let client: SimulationClient | null = null;

  beforeEach(() => {
    localStorage.clear();
    setSimulationClient(null);
    act(() => state().resetGame());
  });

  afterEach(() => {
    cleanup();
    setSimulationClient(null);
    client?.dispose();
    client = null;
    act(() => state().resetGame());
    localStorage.clear();
  });

  it("monta WorldMapGL, TopVitalBar con 6 vitales, dock, outliner colapsable, burbujas y 4 lentes sincronizadas", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "hud-5-2-base");

    expect(screen.getByTestId("game-hud-shell")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toBeInTheDocument();
    expect(screen.getByTestId("top-vital-bar")).toBeInTheDocument();
    expect(screen.getByTestId("left-icon-dock")).toBeInTheDocument();
    expect(screen.getByTestId("right-outliner")).toBeInTheDocument();
    expect(screen.getByTestId("alert-bubbles")).toBeInTheDocument();
    expect(screen.getByTestId("bottom-lenses-bar")).toBeInTheDocument();

    const causalButtons = screen.getAllByRole("button", { name: /^Desglose causal de / });
    expect(causalButtons).toHaveLength(6);
    expect(document.querySelectorAll('[data-testid="causal-tooltip"]')).toHaveLength(6);
    for (const label of ["Saldo Fiscal", "PIB", "Inflación", "Estabilidad", "Orden", "Ciencia"]) {
      expect(screen.getByRole("button", { name: `Desglose causal de ${label}` })).toBeInTheDocument();
    }

    const toggle = screen.getByTestId("right-outliner-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("outliner-projects")).toBeInTheDocument();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("outliner-projects")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByTestId("outliner-projects")).toBeInTheDocument();

    const map = screen.getByTestId("world-map-gl");
    expect(map).toHaveAttribute("data-active-lens", "build");
    const lenses = within(screen.getByTestId("bottom-lenses-bar")).getAllByRole("button");
    expect(lenses).toHaveLength(4);
    expect(screen.getByTestId("bottom-lens-build")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByTestId("bottom-lens-resources"));
    expect(screen.getByTestId("bottom-lens-resources")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("world-map-gl")).toHaveAttribute("data-active-lens", "resources");
    expect(state().activeLens).toBe("resources");
  });

  it("ExpandablePanel alterna entre 460px y 860px y expone @container", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "hud-5-2-panel");

    fireEvent.click(screen.getByTestId("drawer-button-economy"));
    const panel = screen.getByTestId("expandable-panel");
    expect(panel).toHaveAttribute("data-panel-width", "normal");
    expect(panel.className).toContain("w-[460px]");
    const content = screen.getByTestId("expandable-panel-content");
    expect(content.className).toContain("@container");

    fireEvent.click(screen.getByTestId("panel-toggle-width"));
    expect(panel).toHaveAttribute("data-panel-width", "expanded");
    expect(panel.className).toContain("w-[860px]");

    fireEvent.click(screen.getByTestId("panel-toggle-width"));
    expect(panel).toHaveAttribute("data-panel-width", "normal");
    expect(panel.className).toContain("w-[460px]");
  });

  it("abre EventDecisionModal desde la burbuja de evento pendiente y despacha la resolución al store", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "hud-5-2-evento");

    const snapshot = await state().exportSaveSnapshot();
    if (!snapshot) throw new Error("Sin snapshot");
    await act(async () => {
      await state().loadFromSave(
        {
          ...snapshot,
          world: {
            ...snapshot.world,
            pendingEvents: [PENDING_EVENT],
          },
        },
        { playerCountryId: "COL", seed: "hud-5-2-evento" },
      );
    });
    act(() => state().setAutoPauseOnEvent(false));

    const bubble = await screen.findByTestId(`alert-event-${PENDING_EVENT.instanceId}`);
    fireEvent.click(bubble);
    const modal = await screen.findByTestId("event-decision-modal");
    expect(modal).toBeInTheDocument();
    expect(screen.getByTestId("event-decision-backdrop")).toBeInTheDocument();

    fireEvent.click(within(modal).getByRole("button", { name: /Estímulo fiscal/ }));
    await waitFor(() => {
      expect(
        state().world!.pendingEvents.some((event) => event.instanceId === PENDING_EVENT.instanceId),
      ).toBe(false);
      expect(
        state().world!.resolvedEvents.some(
          (event) =>
            event.instanceId === PENDING_EVENT.instanceId && event.resolvedBy === "player",
        ),
      ).toBe(true);
    });
    expect(screen.queryByTestId("event-decision-modal")).not.toBeInTheDocument();
  });

  it("no recorta tooltips/menu en TopVitalBar, expone el desglose causal de Ciencia y ubica el banner tutorial fuera de la barra superior", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "hud-5-2-solapamientos");

    const row = screen.getByTestId("top-vital-bar").firstElementChild;
    expect(row?.className).not.toContain("overflow-hidden");
    expect(row?.className).toContain("overflow-visible");

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Ciencia" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de Ciencia" });
    expect(within(dialog).getAllByTestId(/^causal-driver-/).length).toBeGreaterThan(0);

    const bannerWrapper = screen.getByTestId("tutorial-banner-wrapper");
    expect(bannerWrapper.className).not.toContain("top-2");
    expect(bannerWrapper.className).toContain("bottom-16");
  });

  it("abre CityDrawer al clicar una región sin desmontar WorldMapGL", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "hud-5-2-ciudad");

    const map = screen.getByTestId("world-map-gl");
    fireEvent.click(screen.getByTestId("region-compact-col_bogota"));
    const cityDrawer = await screen.findByTestId("city-drawer");
    expect(cityDrawer).toHaveTextContent("Bogotá–Andina");
    expect(screen.getByTestId("world-map-gl")).toBe(map);
  });

  it("muestra el Saldo Fiscal anualizado en el desplegable causal sin colapsarlo a 0,0 MM US$", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "hud-fiscal-anualizado");

    await act(async () => {
      await state().advanceMonths(2);
    });

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Saldo Fiscal" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de Saldo Fiscal" });
    const deltaTotal = within(dialog).getByTestId("causal-delta-total").textContent ?? "";
    expect(deltaTotal.replace(/\u00a0/g, " ")).not.toBe("0,0 MM US$");
    expect(deltaTotal.replace(/\u00a0/g, " ")).not.toBe("-0,0 MM US$");
  });
});
