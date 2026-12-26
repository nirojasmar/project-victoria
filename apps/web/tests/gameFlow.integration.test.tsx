import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxMessage, PendingInteractiveEvent } from "@victoria/engine";
import App from "../src/App";
import { createSaveGame, SaveGameSchema, SAVE_VERSION } from "../src/persistence/saveSchema";
import { defaultSaveAdapter, loadFromSlot, saveToSlot } from "../src/persistence/storage";
import { skipAllTabTours } from "../src/lib/tourSteps";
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

const CHAIN_PROPOSAL: PendingInteractiveEvent = {
  instanceId: "tax_reform_proposal:COL:0",
  eventId: "tax_reform_proposal",
  countryId: "COL",
  tick: 0,
  date: "2022-01-S1",
  title: "Presión por una gran reforma tributaria",
  description: "El déficit empuja a replantear el sistema tributario.",
  category: "economy",
  chainId: "tax_reform",
  chainStep: 1,
  options: [
    {
      id: "negotiate_reform",
      label: "Abrir una negociación tributaria",
      description: "Se convoca a empresarios, sindicatos y oposición.",
      tradeoffSummary: "Reduce el riesgo político y retrasa la recaudación",
      effects: { governmentApprovalDelta: -2 },
      temporaryModifiers: [],
      nextEventId: "tax_reform_negotiation",
      chainDelayWeeks: 8,
      setsFlags: ["tax_reform_active"],
    },
    {
      id: "postpone_reform",
      label: "Aplazar la reforma",
      description: "Se mantiene el sistema vigente y se recorta el gasto.",
      tradeoffSummary: "Evita el conflicto inmediato y perpetúa el déficit",
      effects: { socialStabilityDelta: 2 },
      temporaryModifiers: [],
      setsFlags: ["tax_reform_done"],
    },
  ],
};

/** Mensaje del Buzón vinculado al primer paso de la cadena tributaria. */
function chainMessage(): InboxMessage {
  return {
    id: "0:event:tax_reform",
    tick: 0,
    date: "2022-01-S1",
    category: "event",
    sender: "hacienda",
    title: CHAIN_PROPOSAL.title,
    body: "Hay una decisión pendiente en el Buzón.",
    severity: "warning",
    read: false,
    linkedEventId: CHAIN_PROPOSAL.instanceId,
  };
}

/** Avanza semanas hasta que el motor dispare el paso de cadena indicado. */
async function advanceUntilPending(eventId: string, maxWeeks = 14): Promise<void> {
  for (let week = 0; week < maxWeeks; week += 1) {
    if (state().world?.pendingEvents.some((event) => event.eventId === eventId)) {
      return;
    }
    await advanceStore(1);
  }
  throw new Error(`El evento ${eventId} no se disparó en ${maxWeeks} semanas`);
}

/** Abre el Buzón y selecciona el mensaje indicado. */
async function openInboxMessage(name: RegExp): Promise<void> {
  fireEvent.click(screen.getByRole("tab", { name: /^Buzón/ }));
  await screen.findByLabelText("Buzón");
  fireEvent.click(await screen.findByRole("button", { name }));
}

/** Estado de una misión del tutorial. */
function missionStatus(id: string): string | null {
  return screen.getByTestId(`tutorial-mission-${id}`).getAttribute("data-status");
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
      "Ene 2000 · S1 · Semana 0/480",
    );
    for (const label of KPI_LABELS) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByText("Ene 2000 · sin comparativa")).toHaveLength(8);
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
    expect(screen.getByTestId("journal-weeks-col_pacification")).toHaveTextContent("0/48");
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
      "Mar 2000 · S1 · Semana 8/480",
    );
    expect(screen.getAllByTestId("kpi-delta")).toHaveLength(8);

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Energía" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/Estado inicial de enero 2000/)).toBeNull();
    expect(within(dialog).getAllByTestId(/^causal-driver-/).length).toBeGreaterThan(0);
  });

  it("recorre todas las pestañas, incluidas Recursos, Congreso y Gabinete, sin errores de consola", async () => {
    client = await startFromCountryScreen("flujo-pestanas-5-2");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    fireEvent.click(screen.getByRole("tab", { name: "Resumen" }));
    await screen.findByTestId("overview-alerts");
    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    await screen.findByTestId("economy-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    await screen.findByTestId("budget-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Recursos" }));
    await screen.findByTestId("resources-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Congreso" }));
    await screen.findByTestId("congress-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Comercio y Mundo" }));
    await screen.findByTestId("trade-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Gráficas" }));
    await screen.findByTestId("charts-tab");
    fireEvent.click(screen.getByRole("tab", { name: "Gabinete" }));
    await screen.findByTestId("cabinet-tab");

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
      expect(save.saveVersion).toBe("2.0.0");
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

  it("previsualiza políticas en vivo desde Economía y Presupuesto sin avanzar el mundo", async () => {
    client = await startFromCountryScreen("flujo-preview-3-6");
    expect(state().world?.tick).toBe(0);
    expect(screen.queryByTestId("policy-preview-card")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    await screen.findByTestId("economy-tab");
    fireEvent.change(screen.getByTestId("slider-tax-corporate"), { target: { value: "45" } });

    expect(await screen.findByTestId("policy-preview-card")).toBeInTheDocument();
    expect(state().stagedPolicies.taxRates?.corporate).toBeCloseTo(0.45, 5);
    expect(state().world?.tick).toBe(0);

    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    await screen.findByTestId("budget-tab");
    fireEvent.change(screen.getByTestId("budget-slider-infrastructure"), {
      target: { value: "45" },
    });

    const card = await screen.findByTestId("policy-preview-card");
    expect(within(card).getAllByTestId(/^policy-preview-effect-/)).toHaveLength(6);
    expect(state().stagedPolicies.budgetPctGdp?.infrastructure).toBeCloseTo(0.45, 5);
    expect(state().world?.tick).toBe(0);
  });

  it("mantiene el banner de crisis visible al cambiar de pestaña", async () => {
    client = await startFromCountryScreen("flujo-crisis-3-6");

    act(() => {
      const world = state().world;
      if (!world) throw new Error("mundo ausente");
      const col = world.countries.COL;
      if (!col) throw new Error("COL ausente");
      useGameStore.setState({
        world: {
          ...world,
          countries: {
            ...world.countries,
            COL: {
              ...col,
              crises: { ...col.crises, social: { status: "active", severityWeeks: 8 } },
            },
          },
        },
      });
    });

    const banner = screen.getByTestId("crisis-banner");
    expect(banner).toHaveClass("bg-rose-950/60");
    expect(screen.getByTestId("crisis-banner-social")).toHaveTextContent(
      "Semana 8/16 antes de destitución",
    );

    for (const tabName of ["Economía", "Buzón", "Journal"]) {
      fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${tabName}`) }));
      expect(screen.getByTestId("crisis-banner")).toBeInTheDocument();
      expect(screen.getByTestId("crisis-banner-social")).toHaveTextContent(
        "Semana 8/16 antes de destitución",
      );
    }
  });

  it(
    "resuelve una cadena de eventos completa y otorga el modificador estructural",
    async () => {
      client = await startFromCountryScreen("flujo-cadena-3-6");
      const snapshot = await state().exportSaveSnapshot();
      if (!snapshot) throw new Error("No se pudo exportar el snapshot");

      await act(async () => {
        await state().loadFromSave(
          {
            ...snapshot,
            world: {
              ...snapshot.world,
              pendingEvents: [CHAIN_PROPOSAL],
              inbox: [chainMessage(), ...snapshot.world.inbox],
            },
          },
          { playerCountryId: "COL", seed: "flujo-cadena-3-6" },
        );
      });
      act(() => state().setAutoPauseOnEvent(false));

      await openInboxMessage(/Presión por una gran reforma tributaria/);
      expect(screen.getByTestId("inbox-chain-badge")).toHaveTextContent(
        "Cadena de eventos — Paso 1",
      );
      expect(screen.getByText("Inicia cadena")).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: /Abrir una negociación tributaria/ }),
      );
      await waitFor(() =>
        expect(
          state().world?.resolvedEvents.some(
            (event) => event.eventId === "tax_reform_proposal",
          ),
        ).toBe(true),
      );

      const scheduled = state().world?.scheduledChainEvents.find(
        (item) => item.eventId === "tax_reform_negotiation",
      );
      expect(scheduled?.chainId).toBe("tax_reform");
      expect(scheduled?.triggerTick).toBeGreaterThan(state().world?.tick ?? 0);

      await advanceUntilPending("tax_reform_negotiation");
      await openInboxMessage(/Negociación de la reforma tributaria/);
      expect(screen.getByTestId("inbox-chain-badge")).toHaveTextContent(
        "Cadena de eventos — Paso 2",
      );
      expect(screen.getAllByText(/Continúa cadena/).length).toBeGreaterThan(0);

      fireEvent.click(screen.getByRole("button", { name: /Reforma consensuada y gradual/ }));
      await waitFor(() =>
        expect(
          state().world?.resolvedEvents.some(
            (event) => event.eventId === "tax_reform_negotiation",
          ),
        ).toBe(true),
      );

      await advanceUntilPending("tax_reform_consensus_outcome");
      await openInboxMessage(/Cierre consensuado de la reforma/);
      expect(screen.getByTestId("inbox-chain-badge")).toHaveTextContent(
        "Cadena de eventos — Paso 3",
      );
      expect(screen.getByText("Otorga modificador: Formalización y recaudación")).toBeInTheDocument();

      fireEvent.click(
        screen.getByRole("button", { name: /Implementación gradual con incentivos/ }),
      );
      await waitFor(() =>
        expect(
          state().world?.countries.COL?.structuralModifiers.some(
            (modifier) => modifier.id === "tax_formalization_boost",
          ),
        ).toBe(true),
      );

      const world = state().world;
      expect(world?.eventFlags.COL).toContain("tax_reform_done");
      expect(world?.eventFlags.COL).not.toContain("tax_reform_active");
      expect(
        world?.scheduledChainEvents.filter((item) => item.countryId === "COL"),
      ).toHaveLength(0);
    },
    30_000,
  );

  it(
    "guarda, sobrescribe y elimina un espacio en IndexedDB desde el modal",
    async () => {
      client = await startFromCountryScreen("flujo-guardado-3-6");
      act(() => state().setAutoPauseOnEvent(false));
      await defaultSaveAdapter.deleteSlot(1);

      fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
      const dialog = await screen.findByRole("dialog", { name: "Guardar partida" });
      const slot = await within(dialog).findByTestId("save-slot-1");
      fireEvent.click(within(slot).getByRole("button", { name: "Guardar" }));

      await waitFor(() =>
        expect(within(dialog).getByTestId("save-load-message")).toHaveTextContent(
          "Partida guardada en el espacio 1.",
        ),
      );
      const firstSave = await defaultSaveAdapter.loadSlot(1);
      expect(firstSave.ok).toBe(true);
      if (!firstSave.ok) throw new Error("El guardado en IndexedDB falló");
      expect(firstSave.value.world.tick).toBe(0);
      expect((await defaultSaveAdapter.listSlots())[0]?.meta).not.toBeNull();

      fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      await advanceUi("+4 Sem", 4);
      fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
      const overwriteDialog = await screen.findByRole("dialog", { name: "Guardar partida" });
      const overwriteSlot = await within(overwriteDialog).findByTestId("save-slot-1");
      fireEvent.click(within(overwriteSlot).getByRole("button", { name: "Guardar" }));

      await waitFor(async () => {
        const loaded = await defaultSaveAdapter.loadSlot(1);
        expect(loaded.ok && loaded.value.world.tick).toBe(4);
      });
      await waitFor(() =>
        expect(within(overwriteDialog).getByTestId("save-load-message")).toHaveTextContent(
          "Partida guardada en el espacio 1.",
        ),
      );
      const overwritten = await defaultSaveAdapter.loadSlot(1);
      expect(overwritten.ok).toBe(true);
      if (!overwritten.ok) throw new Error("El guardado sobrescrito no se pudo leer");
      expect(overwritten.value.world.tick).toBe(state().world?.tick);

      fireEvent.click(within(overwriteSlot).getByRole("button", { name: "Eliminar" }));
      fireEvent.click(within(overwriteSlot).getByRole("button", { name: "Confirmar" }));

      await waitFor(() => expect(within(overwriteSlot).getByText("Vacío")).toBeInTheDocument());
      expect(
        within(overwriteDialog).getByTestId("save-load-message").textContent,
      ).toBe("Partida eliminada del espacio 1.");
      expect((await defaultSaveAdapter.listSlots())[0]?.meta).toBeNull();
    },
    30_000,
  );

  it(
    "inicia la Partida Tutorial con misiones y micro-recorridos sin conflicto",
    async () => {
      client = createSimulationClient({ inMemory: true });
      setSimulationClient(client);
      render(<App />);

      fireEvent.click(await screen.findByTestId("start-tutorial-button"));
      await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });

      expect(state().playerCountryId).toBe("COL");
      expect(state().difficulty).toBe("easy");
      expect(state().mode).toBe("sandbox");
      expect(state().seed).toBe("tutorial-2022");
      expect(state().isTutorialMode).toBe(true);

      const banner = await screen.findByTestId("tutorial-banner");
      expect(banner).toBeInTheDocument();
      expect(screen.getByTestId("tutorial-progress")).toHaveTextContent("0 / 5");
      expect(missionStatus("causal-insight")).toBe("active");
      expect(missionStatus("inflation-control")).toBe("pending");
      expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 1 de 3");

      fireEvent.click(screen.getByRole("button", { name: "Desglose causal de PIB" }));
      fireEvent.keyDown(document, { key: "Escape" });
      await waitFor(() => expect(missionStatus("causal-insight")).toBe("completed"));
      expect(screen.getByTestId("tutorial-progress")).toHaveTextContent("1 / 5");
      expect(screen.getByTestId("tutorial-banner")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
      expect(await screen.findByTestId("economy-tab")).toBeInTheDocument();
      expect(screen.getByTestId("tutorial-banner")).toBeInTheDocument();
      expect(screen.getByTestId("spotlight-tour")).toBeInTheDocument();
    },
    30_000,
  );

  it(
    "flujo integral Capa 1: recursos, reforma, ministro IA, guardado v2.0.0 y determinismo tras recarga",
    async () => {
      const seed = "flujo-integral-v0-3";
      await defaultSaveAdapter.deleteSlot(1);
      skipAllTabTours();
      client = await startFromCountryScreen(seed);
      act(() => state().setAutoPauseOnEvent(false));

      // 1. Recursos: subsidio + postura de fomento + arancel en borrador y avance.
      fireEvent.click(screen.getByRole("tab", { name: "Recursos" }));
      await screen.findByTestId("resources-tab");
      const productionBefore = state().world!.resources!.COL!.states.food.production;

      fireEvent.change(screen.getByTestId("resource-subsidy-food"), {
        target: { value: "10" },
      });
      fireEvent.change(screen.getByTestId("resource-stance-food"), {
        target: { value: "promote" },
      });
      fireEvent.change(screen.getByTestId("resource-tariff-food"), {
        target: { value: "5" },
      });
      expect(state().stagedPolicies.resourcePolicies?.food?.subsidyPctGdp).toBeCloseTo(
        0.1,
        5,
      );
      expect(state().stagedPolicies.resourcePolicies?.food?.regulatoryStance).toBe(
        "promote",
      );
      expect(state().stagedPolicies.resourcePolicies?.food?.tariffRate).toBeCloseTo(0.05, 5);

      await advanceUi("+4 Sem", 4);
      expect(state().stagedPolicies).toEqual({});
      const resourcesAfter = state().world!.resources!.COL!;
      expect(resourcesAfter.policies.food.subsidyPctGdp).toBeCloseTo(0.1, 5);
      expect(resourcesAfter.policies.food.regulatoryStance).toBe("promote");
      expect(resourcesAfter.policies.food.tariffRate).toBeCloseTo(0.05, 5);
      expect(resourcesAfter.states.food.production).toBeGreaterThan(productionBefore);
      expect(screen.getByTestId("resource-production-food")).toHaveTextContent(/\d/);

      // 2. Congreso: presentar reforma, negociar con las facciones y promulgar.
      fireEvent.click(screen.getByRole("tab", { name: "Congreso" }));
      await screen.findByTestId("congress-tab");
      fireEvent.click(screen.getByTestId("propose-law-edu_public_universal"));
      await waitFor(() =>
        expect(state().world?.activeBill?.COL?.lawId).toBe("edu_public_universal"),
      );
      const factions = state().world!.parliament!.COL!.factions;
      for (const faction of factions) {
        const select = screen.getByTestId("concession-faction-select");
        fireEvent.change(select, { target: { value: faction.id } });
        fireEvent.click(screen.getByRole("button", { name: "Ofrecer Concesión" }));
        await waitFor(() =>
          expect(state().world?.activeBill?.COL?.concessionsApplied).toContain(faction.id),
        );
      }

      let expectedTick = state().world!.tick;
      let guard = 0;
      while (state().world?.activeBill?.COL !== undefined && guard < 15) {
        expectedTick += 4;
        await advanceUi("+4 Sem", expectedTick);
        guard += 1;
      }
      expect(state().world?.activeBill?.COL).toBeUndefined();
      expect(state().world?.parliament?.COL?.activeLaws.education).toBe(
        "edu_public_universal",
      );
      await waitFor(() =>
        expect(
          within(screen.getByTestId("reform-law-edu_public_universal")).getByText(
            "Ley vigente",
          ),
        ).toBeInTheDocument(),
      );

      // 3. Gabinete: nombrar ministro, delegar a IA, avanzar 4 semanas y ver
      // acción real y memorando en el Buzón.
      fireEvent.click(screen.getByRole("tab", { name: "Gabinete" }));
      await screen.findByTestId("cabinet-tab");
      fireEvent.change(screen.getByTestId("cabinet-minister-select-central_bank"), {
        target: { value: "min_cb_1" },
      });
      await waitFor(() =>
        expect(state().world?.cabinet?.COL?.central_bank?.minister.id).toBe("min_cb_1"),
      );
      fireEvent.change(screen.getByTestId("cabinet-mandate-central_bank"), {
        target: { value: "anti_inflation" },
      });
      await waitFor(() =>
        expect(state().world?.cabinet?.COL?.central_bank?.mandate).toBe("anti_inflation"),
      );
      fireEvent.click(screen.getByTestId("cabinet-delegate-central_bank"));
      await waitFor(() =>
        expect(state().world?.cabinet?.COL?.central_bank?.delegated).toBe(true),
      );

      const rateBefore = state().world!.countries.COL!.economy.centralBankRate;
      expectedTick = state().world!.tick + 4;
      await advanceUi("+4 Sem", expectedTick);
      expect(state().world?.cabinet?.COL?.central_bank?.lastActionTick).toBeGreaterThanOrEqual(0);
      expect(state().world?.countries.COL?.economy.centralBankRate).not.toBe(rateBefore);
      const cabinetMemo = (state().world?.inbox ?? []).find(
        (message) =>
          message.category === "minister" &&
          message.sender === "David Chen" &&
          message.title.includes("Estabilidad de precios — Banco Central"),
      );
      expect(cabinetMemo).toBeDefined();
      expect(cabinetMemo?.body).toContain("tasa de política monetaria");

      fireEvent.click(screen.getByRole("tab", { name: /^Buzón/ }));
      await screen.findByRole("region", { name: "Buzón" });
      fireEvent.click(screen.getByRole("button", { name: "Ministerios" }));
      await waitFor(() =>
        expect(
          screen.getAllByText(/Estabilidad de precios — Banco Central/).length,
        ).toBeGreaterThan(0),
      );

      // 4. Guardar en IndexedDB v2.0.0, continuar como referencia, recargar y
      // verificar determinismo exacto.
      fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
      const dialog = await screen.findByRole("dialog", { name: "Guardar partida" });
      const slot = await within(dialog).findByTestId("save-slot-1");
      fireEvent.click(within(slot).getByRole("button", { name: "Guardar" }));
      await waitFor(() =>
        expect(within(dialog).getByTestId("save-load-message")).toHaveTextContent(
          "Partida guardada en el espacio 1.",
        ),
      );
      const stored = await defaultSaveAdapter.loadSlot(1);
      expect(stored.ok).toBe(true);
      if (!stored.ok) throw new Error("El guardado v2.0.0 no se pudo leer");
      expect(stored.value.saveVersion).toBe("2.0.0");
      expect(SAVE_VERSION).toBe("2.0.0");
      expect(SaveGameSchema.safeParse(stored.value).success).toBe(true);
      fireEvent.click(within(dialog).getByRole("button", { name: "Cerrar" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

      const savedTick = state().world!.tick;
      await advanceStore(8);
      const continuousWorld = state().world;
      if (!continuousWorld) throw new Error("La rama continua no produjo WorldState");
      expect(continuousWorld.tick).toBe(savedTick + 8);

      client.dispose();
      setSimulationClient(null);
      act(() => {
        state().resetGame();
      });
      expect(state().world).toBeNull();

      client = createSimulationClient({ inMemory: true });
      setSimulationClient(client);
      await act(async () => {
        await state().loadFromSave(stored.value, {
          playerCountryId: "COL",
          seed,
        });
      });
      act(() => state().setAutoPauseOnEvent(false));
      expect(state().world?.tick).toBe(savedTick);
      await advanceStore(8);

      const reloadedWorld = state().world;
      if (!reloadedWorld) throw new Error("La rama recargada no produjo WorldState");
      expect(reloadedWorld.tick).toBe(savedTick + 8);
      expect(reloadedWorld.resources).toEqual(continuousWorld.resources);
      expect(reloadedWorld.parliament).toEqual(continuousWorld.parliament);
      expect(reloadedWorld.cabinet).toEqual(continuousWorld.cabinet);
      expect(reloadedWorld.global.resourcePrices).toEqual(
        continuousWorld.global.resourcePrices,
      );
      expect(reloadedWorld.countries.COL?.economy).toEqual(
        continuousWorld.countries.COL?.economy,
      );
      expect(reloadedWorld).toEqual(continuousWorld);
      assertFinite(reloadedWorld);
      await defaultSaveAdapter.deleteSlot(1);
    },
    120_000,
  );
});
