import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InboxMessage, PendingInteractiveEvent } from "@victoria/engine";
import App from "../src/App";
import { skipAllTabTours } from "../src/lib/tourSteps";
import {
  createInitialTutorialProgress,
  type TutorialMissionId,
} from "../src/lib/tutorialScenario";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

const PENDING_EVENT: PendingInteractiveEvent = {
  instanceId: "recession:COL:0",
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
    {
      id: "austerity",
      label: "Ajuste fiscal",
      description: "Recortar el gasto público.",
      tradeoffSummary: "Menos deuda, caída de aprobación",
      effects: { fiscalBalanceBillionsUsd: 6, governmentApprovalDelta: -4 },
      temporaryModifiers: [],
    },
  ],
};

function eventMessage(): InboxMessage {
  return {
    id: "0:event:recession",
    tick: 0,
    date: "2000-01-S1",
    category: "event",
    sender: "economia",
    title: "Decisión industrial",
    body: "La industria pide una respuesta urgente.",
    severity: "warning",
    read: false,
    linkedEventId: PENDING_EVENT.instanceId,
  };
}

function missionStatus(id: TutorialMissionId): string | null {
  return screen.getByTestId(`tutorial-mission-${id}`).getAttribute("data-status");
}

async function startTutorialFromMenu(): Promise<SimulationClient> {
  const client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  render(<App />);
  fireEvent.click(await screen.findByTestId("start-tutorial-button"));
  await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });
  await screen.findByTestId("tutorial-banner");
  act(() => state().setAutoPauseOnEvent(false));
  return client;
}

async function advanceStore(months: number): Promise<void> {
  await act(async () => {
    await state().advanceMonths(months);
  });
}

async function openEconomyViaShortcut(): Promise<void> {
  fireEvent.click(screen.getByTestId("tutorial-shortcut-button"));
  await screen.findByTestId("economy-drawer");
}

async function confirmPolicyOption(optionTestId: string): Promise<void> {
  fireEvent.click(screen.getByTestId(optionTestId));
  await waitFor(() =>
    expect(screen.getByTestId("confirm-policy-change")).not.toBeDisabled(),
  );
  fireEvent.click(screen.getByTestId("confirm-policy-change"));
}

async function completeMission1(): Promise<void> {
  // Misión 1: abrir un desglose causal en la TopBar.
  fireEvent.click(screen.getByRole("button", { name: "Desglose causal de PIB" }));
  await waitFor(() => expect(missionStatus("causal-insight")).toBe("completed"));
  fireEvent.click(screen.getByRole("button", { name: "Desglose causal de PIB" }));
}

async function completeMission2(): Promise<void> {
  // Misión 2: abrir Comercio y avanzar 4 semanas con una postura más abierta.
  await openEconomyViaShortcut();
  await confirmPolicyOption("policy-option-tradeStance-free_trade");
  await waitFor(() =>
    expect(state().world?.discretePolicies?.COL?.tradeStance).toBe("free_trade"),
  );
  await advanceStore(4);
  await waitFor(() => expect(missionStatus("inflation-control")).toBe("completed"));
}

async function completeMission3(): Promise<void> {
  // Misión 3: subir impuestos y avanzar 4 semanas con mejor saldo fiscal.
  fireEvent.click(screen.getByRole("button", { name: "Cerrar Economía" }));
  await openEconomyViaShortcut();
  await confirmPolicyOption("policy-option-taxLevel-high");
  await waitFor(() => expect(state().world?.discretePolicies?.COL?.taxLevel).toBe("high"));
  await advanceStore(4);
  await waitFor(() => expect(missionStatus("fiscal-balance")).toBe("completed"));
}

/** Recorre las 5 misiones usando las condiciones reales del motor y los cajones de MapShell. */
async function completeTutorialMissions(): Promise<void> {
  await completeMission1();
  await completeMission2();
  await completeMission3();

  // Misión 4: más presupuesto de infraestructura y visita al cajón Journal.
  await confirmPolicyOption("policy-option-infrastructure-maintenance");
  await waitFor(() =>
    expect(state().world?.discretePolicies?.COL?.budgetLevels.infrastructure).toBe(
      "maintenance",
    ),
  );
  fireEvent.click(screen.getByTestId("drawer-button-journal"));
  await waitFor(() => expect(missionStatus("security-investment")).toBe("completed"));
  fireEvent.click(screen.getByRole("button", { name: "Cerrar Journal" }));

  // Misión 5: resolver un evento interactivo real desde el cajón del Buzón.
  const snapshot = await state().exportSaveSnapshot();
  if (!snapshot) {
    throw new Error("No se pudo exportar el snapshot de la partida tutorial");
  }
  await act(async () => {
    await state().loadFromSave(
      {
        ...snapshot,
        world: {
          ...snapshot.world,
          pendingEvents: [PENDING_EVENT],
          inbox: [eventMessage(), ...snapshot.world.inbox],
        },
      },
      { playerCountryId: "COL", seed: "tutorial-2022" },
    );
  });
  act(() => {
    const world = state().world;
    if (!world) {
      throw new Error("La partida tutorial no tiene WorldState");
    }
    useGameStore.setState({
      isTutorialMode: true,
      tutorialProgress: {
        ...createInitialTutorialProgress(world.tick),
        completedMissionIds: [
          "causal-insight",
          "inflation-control",
          "fiscal-balance",
          "security-investment",
        ],
      },
    });
  });
  fireEvent.click(screen.getByTestId("drawer-button-inbox"));
  await screen.findByTestId("inbox-drawer");
  fireEvent.click(await screen.findByRole("button", { name: /Decisión industrial/ }));
  fireEvent.click(await screen.findByTestId("inbox-open-event"));
  fireEvent.click(await screen.findByRole("button", { name: /Estímulo fiscal/ }));

  await waitFor(
    () => {
      expect(screen.getByTestId("tutorial-complete")).toBeInTheDocument();
      expect(screen.getByTestId("tutorial-progress")).toHaveTextContent("5 / 5");
    },
    { timeout: 10_000 },
  );
  expect(state().tutorialProgress.completedMissionIds).toHaveLength(5);
}

describe("modo Partida Tutorial", () => {
  let client: SimulationClient | null = null;

  beforeEach(() => {
    localStorage.clear();
    skipAllTabTours();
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

  it("inicia la partida tutorial con Colombia, dificultad fácil y semilla fija", async () => {
    client = await startTutorialFromMenu();

    expect(state().playerCountryId).toBe("COL");
    expect(state().difficulty).toBe("easy");
    expect(state().mode).toBe("sandbox");
    expect(state().seed).toBe("tutorial-2022");
    expect(state().isTutorialMode).toBe(true);
    expect(screen.getByTestId("tutorial-progress")).toHaveTextContent("0 / 5");
    expect(missionStatus("causal-insight")).toBe("active");
    expect(missionStatus("inflation-control")).toBe("pending");
    expect(screen.getByTestId("world-map-gl")).toBeInTheDocument();
  });

  it("recorre las 5 misiones encadenadas y permite continuar en partida libre", async () => {
    client = await startTutorialFromMenu();

    await completeTutorialMissions();

    expect(screen.getByTestId("tutorial-complete")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tutorial-continue-button"));

    expect(state().isTutorialMode).toBe(false);
    expect(state().screen).toBe("dashboard");
    expect(state().world?.tick).toBeGreaterThan(0);
    expect(screen.queryByTestId("tutorial-banner")).toBeNull();
    expect(screen.getByTestId("topbar-country")).toHaveTextContent("Colombia");
  }, 30_000);

  it("no hereda la visita al Journal de una misión anterior", async () => {
    client = await startTutorialFromMenu();

    // Visitar el Journal durante la Misión 1 deja la señal de UI encendida.
    fireEvent.click(screen.getByTestId("drawer-button-journal"));
    expect(state().tutorialProgress.signals["journal-visited"]).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar Journal" }));

    await completeMission1();
    await completeMission2();
    await completeMission3();

    // Al activarse la Misión 4 la visita obsoleta ya no cuenta.
    expect(state().tutorialProgress.signals["journal-visited"]).toBe(false);
    expect(missionStatus("security-investment")).toBe("active");

    // Invertir sin volver al Journal no basta para completarla.
    await confirmPolicyOption("policy-option-infrastructure-maintenance");
    await waitFor(() =>
      expect(state().world?.discretePolicies?.COL?.budgetLevels.infrastructure).toBe(
        "maintenance",
      ),
    );
    expect(missionStatus("security-investment")).toBe("active");

    // Entrar al Journal estando en la Misión 4 sí la completa.
    fireEvent.click(screen.getByTestId("drawer-button-journal"));
    await waitFor(() => expect(missionStatus("security-investment")).toBe("completed"));
  }, 30_000);

  it("los botones del tutorial abren la vista correspondiente", async () => {
    client = await startTutorialFromMenu();

    fireEvent.click(screen.getByTestId("drawer-button-charts"));
    await screen.findByTestId("charts-drawer");
    expect(screen.getByTestId("tutorial-shortcut-button")).toHaveTextContent("Ir a Resumen");
    fireEvent.click(screen.getByTestId("tutorial-shortcut-button"));
    expect(screen.queryByTestId("charts-drawer")).toBeNull();
    expect(state().activeTab).toBe("overview");

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de PIB" }));
    await waitFor(() => expect(missionStatus("causal-insight")).toBe("completed"));
    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de PIB" }));
    await waitFor(() => expect(missionStatus("inflation-control")).toBe("active"));
    expect(screen.getByTestId("tutorial-shortcut-button")).toHaveTextContent("Ir a Economía");

    fireEvent.click(screen.getByTestId("tutorial-shortcut-button"));
    expect(await screen.findByTestId("economy-drawer")).toBeInTheDocument();
    expect(state().activeTab).toBe("economy");
  }, 30_000);

  it("al completar el tutorial permite volver al menú principal", async () => {
    client = await startTutorialFromMenu();

    await completeTutorialMissions();
    fireEvent.click(screen.getByTestId("tutorial-menu-button"));

    expect(state().screen).toBe("select_country");
    expect(state().isTutorialMode).toBe(false);
    expect(screen.queryByTestId("tutorial-banner")).toBeNull();
    expect(await screen.findByTestId("start-tutorial-button")).toBeInTheDocument();
  }, 30_000);

  it("no muestra el banner durante una partida normal", async () => {
    client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    await act(async () => {
      await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed: "normal" });
    });
    render(<App />);

    await screen.findByTestId("topbar-country");
    expect(state().isTutorialMode).toBe(false);
    expect(screen.queryByTestId("tutorial-banner")).toBeNull();
  });
});
