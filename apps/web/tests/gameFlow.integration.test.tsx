import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxMessage, PendingInteractiveEvent } from "@victoria/engine";
import App from "../src/App";
import { createSaveGame, SaveGameSchema } from "../src/persistence/saveSchema";
import { loadFromSlot, saveToSlot } from "../src/persistence/storage";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

const KPI_LABELS = [
  "PIB",
  "Inflación",
  "Desempleo",
  "Déficit / Deuda-PIB",
  "Saldo Fiscal",
  "Seguridad",
  "Aprobación",
  "Estabilidad Social",
] as const;

function assertFinite(value: unknown, path = "world"): void {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`${path} no es finito: ${value}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertFinite(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      assertFinite(child, `${path}.${key}`);
    }
  }
}

async function advanceUi(button: string, expectedTick: number): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: button }));
  await waitFor(() => expect(state().world?.tick).toBe(expectedTick), { timeout: 10_000 });
}

async function startFromCountryScreen(
  seed: string,
  difficultyLabel = "Estándar",
): Promise<SimulationClient> {
  const client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  render(<App />);

  const cards = await screen.findAllByTestId("country-card");
  const colombia = cards.find((card) => card.getAttribute("data-country-id") === "COL");
  if (!colombia) {
    throw new Error("No se encontró la tarjeta de Colombia");
  }
  fireEvent.click(colombia);
  fireEvent.click(screen.getByRole("radio", { name: /^Sandbox Puro/ }));
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${difficultyLabel}`) }));
  fireEvent.change(screen.getByLabelText("Semilla reproducible"), { target: { value: seed } });
  fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));

  await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });
  await screen.findByTestId("topbar-country");
  return client;
}

async function startStoreGame(seed: string): Promise<SimulationClient> {
  const client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await act(async () => {
    await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed });
  });
  return client;
}

async function advanceStore(months: number): Promise<void> {
  await act(async () => {
    await state().advanceMonths(months);
  });
}

const PENDING_EVENT: PendingInteractiveEvent = {
  instanceId: "recession:COL:0",
  eventId: "recession",
  countryId: "COL",
  tick: 0,
  date: "2022-01-S1",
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
    date: "2022-01-S1",
    category: "event",
    sender: "economia",
    title: "Decisión industrial",
    body: "La industria pide una respuesta urgente.",
    severity: "warning",
    read: false,
    linkedEventId: PENDING_EVENT.instanceId,
  };
}

describe("flujo completo de juego", () => {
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
    vi.restoreAllMocks();
  });

  it("inicia una partida desde la pantalla de país y muestra los KPIs iniciales", async () => {
    client = await startFromCountryScreen("flujo-5-2");

    expect(state().playerCountryId).toBe("COL");
    expect(state().mode).toBe("sandbox");
    expect(state().seed).toBe("flujo-5-2");
    expect(screen.getByTestId("topbar-country")).toHaveTextContent("Colombia");
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Sandbox");
    expect(screen.getByTestId("topbar-date")).toHaveTextContent(
      "Ene 2022 · S1 · Semana 0/480",
    );
    for (const label of KPI_LABELS) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByText("Ene 2022 · sin comparativa")).toHaveLength(8);
  });

  it("selecciona dificultad, admite entrada numérica exacta y avanza una semana", async () => {
    client = await startFromCountryScreen("flujo-semanal-5-3", "Realista");

    expect(state().difficulty).toBe("hard");
    expect(state().world?.difficulty).toBe("hard");
    expect(screen.getByTestId("difficulty-badge")).toHaveTextContent("Realista");

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    await screen.findByTestId("economy-tab");
    const rateInput = screen.getByTestId("slider-central-bank-rate-input");
    fireEvent.change(rateInput, { target: { value: "12,5" } });
    fireEvent.blur(rateInput);
    expect(state().stagedPolicies.centralBankRate).toBeCloseTo(0.125, 10);

    await advanceUi("+1 Sem", 1);
    expect(screen.getByTestId("topbar-date")).toHaveTextContent("Semana 1/480");
    const world = state().world;
    if (!world) {
      throw new Error("La simulación no tiene WorldState tras avanzar");
    }
    expect(world.countries.COL?.economy.centralBankRate).toBeCloseTo(0.125, 10);
    expect(world.week).toBeGreaterThanOrEqual(1);
    expect(world.week).toBeLessThanOrEqual(4);
    assertFinite(world);
  });

  it("resuelve un evento interactivo desde el Buzón", async () => {
    client = await startFromCountryScreen("flujo-buzon-5-3");
    const snapshot = await state().exportSaveSnapshot();
    if (!snapshot) {
      throw new Error("No se pudo exportar el snapshot");
    }
    const world = {
      ...snapshot.world,
      pendingEvents: [PENDING_EVENT],
      inbox: [eventMessage(), ...snapshot.world.inbox],
    };
    await act(async () => {
      await state().loadFromSave(
        { ...snapshot, world },
        { playerCountryId: "COL", seed: "flujo-buzon-5-3" },
      );
    });

    fireEvent.click(screen.getByRole("tab", { name: /^Buzón/ }));
    await screen.findByLabelText("Buzón");
    fireEvent.click(screen.getByRole("button", { name: /Decisión industrial/ }));
    expect(screen.getByTestId("inbox-event-pending")).toHaveTextContent("más deuda");
    fireEvent.click(screen.getByRole("button", { name: /Estímulo fiscal/ }));

    await waitFor(
      () =>
        expect(
          state().world?.resolvedEvents.some(
            (event) => event.instanceId === PENDING_EVENT.instanceId,
          ),
        ).toBe(true),
      { timeout: 10_000 },
    );
    expect(state().world?.tick).toBe(1);
    expect(
      state().world?.pendingEvents.some(
        (event) => event.instanceId === PENDING_EVENT.instanceId,
      ),
    ).toBe(false);
    expect(
      state().world?.resolvedEvents.find(
        (event) => event.instanceId === PENDING_EVENT.instanceId,
      )?.optionId,
    ).toBe("stimulus");
    expect(screen.getByText("Este evento ya fue resuelto.")).toBeInTheDocument();
  }, 20_000);

  it("muestra el Journal con modificadores estructurales, objetivos y seguridad", async () => {
    client = await startFromCountryScreen("flujo-journal-5-3");

    fireEvent.click(screen.getByRole("tab", { name: "Journal" }));
    await screen.findByTestId("journal-tab");
    expect(screen.getByTestId("structural-modifier-col_internal_conflict")).toHaveTextContent(
      "Conflicto armado y control territorial",
    );
    expect(screen.getByTestId("journal-entry-col_pacification")).toHaveTextContent(
      "Pacificación y Control Territorial",
    );
    expect(screen.getByTestId("journal-weeks-col_pacification")).toHaveTextContent("0/24");
    expect(screen.getByTestId("security-panel")).toBeInTheDocument();
    expect(screen.getByTestId("security-index-value")).toHaveTextContent(/\d/);
    expect(screen.getByTestId("security-conflict-severity")).toHaveTextContent(/\d/);

    await advanceUi("+1 Sem", 1);
    expect(screen.getByTestId("journal-tab")).toBeInTheDocument();
    expect(screen.getByTestId("security-index-value")).toHaveTextContent(/\d/);
  });

  it("aplica decisiones de economía y presupuesto desde la UI y avanza dos meses", async () => {
    client = await startFromCountryScreen("flujo-decisiones-5-2");
    // Sin auto-pause: un evento pendiente deshabilitaría el segundo avance.
    act(() => state().setAutoPauseOnEvent(false));

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    await screen.findByTestId("economy-tab");
    fireEvent.change(screen.getByTestId("slider-central-bank-rate"), {
      target: { value: "20" },
    });
    expect(state().stagedPolicies.centralBankRate).toBeCloseTo(0.2, 10);

    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    await screen.findByTestId("budget-tab");
    fireEvent.change(screen.getByTestId("budget-slider-infrastructure"), {
      target: { value: "40" },
    });
    expect(state().stagedPolicies.budgetPctGdp?.infrastructure).toBeCloseTo(0.4, 10);

    await advanceUi("+4 Sem", 4);
    await advanceUi("+4 Sem", 8);

    const world = state().world;
    if (!world) {
      throw new Error("La simulación no tiene WorldState tras avanzar");
    }
    expect(world.countries.COL?.economy.centralBankRate).toBeCloseTo(0.2, 10);
    expect(world.countries.COL?.fiscal.budgetPctGdp.infrastructure).toBeCloseTo(0.4, 10);
    expect(screen.getByTestId("topbar-date")).toHaveTextContent(
      "Mar 2022 · S1 · Semana 8/480",
    );
    expect(screen.getAllByTestId("kpi-delta")).toHaveLength(8);

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Energía" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/Estado inicial de enero 2022/)).toBeNull();
    expect(within(dialog).getAllByTestId(/^causal-driver-/).length).toBeGreaterThan(0);
  });

  it("recorre las cinco pestañas y el feed mundial sin errores de consola", async () => {
    client = await startFromCountryScreen("flujo-pestanas-5-2");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    fireEvent.click(screen.getByRole("tab", { name: "Resumen" }));
    await screen.findByTestId("overview-alerts");
    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    await screen.findByTestId("economy-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    await screen.findByTestId("budget-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Comercio y Mundo" }));
    await screen.findByTestId("trade-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Gráficas" }));
    await screen.findByTestId("charts-tab");

    fireEvent.click(screen.getByRole("button", { name: "Feed mundial" }));
    await screen.findByTestId("world-feed-panel");

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it(
    "conserva el WorldState al guardar, recargar y continuar frente a una corrida continua",
    async () => {
      const seed = "continuidad-5-2";
      const decisions = {
        centralBankRate: 0.2,
        budgetPctGdp: { infrastructure: 0.4 },
      };

      client = await startStoreGame(seed);
      act(() => {
        // Sin auto-pause: un evento pendiente bloquearía la continuación tras cargar.
        state().setAutoPauseOnEvent(false);
        state().stagePolicyChange(decisions);
      });
      await advanceStore(12);
      const continuousWorld = state().world;
      if (!continuousWorld) {
        throw new Error("La corrida continua no produjo WorldState");
      }
      client.dispose();
      setSimulationClient(null);
      act(() => {
        state().resetGame();
      });

      client = await startStoreGame(seed);
      act(() => {
        state().setAutoPauseOnEvent(false);
        state().stagePolicyChange(decisions);
      });
      await advanceStore(6);

      const snapshot = await state().exportSaveSnapshot();
      if (!snapshot) {
        throw new Error("No se pudo exportar el snapshot");
      }
      const save = createSaveGame(
        snapshot,
        { playerCountryId: "COL", seed, mode: "sandbox" },
        "2026-01-01T00:00:00.000Z",
      );
      expect(SaveGameSchema.safeParse(save).success).toBe(true);
      expect(save.saveVersion).toBe("0.3.0");
      expect(save.world.difficulty).toBe("standard");
      expect(save.world.week).toBeGreaterThanOrEqual(1);
      expect(save.world.week).toBeLessThanOrEqual(4);
      expect(saveToSlot(1, save).ok).toBe(true);

      client.dispose();
      setSimulationClient(null);
      act(() => {
        state().resetGame();
      });
      expect(state().world).toBeNull();

      client = createSimulationClient({ inMemory: true });
      setSimulationClient(client);
      const stored = loadFromSlot(1);
      if (!stored.ok) {
        throw new Error(stored.error);
      }
      await act(async () => {
        await state().loadFromSave(stored.value, {
          playerCountryId: "COL",
          seed,
        });
      });
      // resetGame restauró el auto-pause; sin esto, un evento pendiente en el
      // tick 6 bloquearía la continuación y el mundo divergiría del continuo.
      act(() => state().setAutoPauseOnEvent(false));
      expect(state().world?.tick).toBe(6);

      await advanceStore(6);
      expect(state().world).toEqual(continuousWorld);
    },
    60_000,
  );

  it(
    "simula 120 meses en memoria con métricas finitas y en tiempo acotado",
    async () => {
      client = createSimulationClient({ inMemory: true });
      const initial = await client.initWorld({
        playerCountryId: "COL",
        mode: "sandbox",
        seed: "rendimiento-5-2",
      });
      expect(initial.world.tick).toBe(0);

      const startedAt = performance.now();
      const result = await client.stepMonths({
        count: 120,
        playerDecisions: { COL: {} },
      });
      const elapsed = performance.now() - startedAt;

      expect(result.world.tick).toBe(120);
      expect(result.history.ticks).toHaveLength(121);
      expect(Object.keys(result.world.countries).sort()).toEqual(
        [...result.world.countryOrder].sort(),
      );
      assertFinite(result.world);
      expect(elapsed).toBeLessThan(30_000);
    },
    120_000,
  );
});
