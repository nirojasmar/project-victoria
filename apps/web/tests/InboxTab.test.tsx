import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CountryProfileSchema,
  DEFAULT_DIFFICULTY,
  createInitialWorldState,
  type InboxMessage,
  type PendingInteractiveEvent,
  type RngState,
  type WorldHistorySeries,
  type WorldState,
} from "@victoria/engine";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import { DashboardShell } from "../src/components/layout/DashboardShell";
import { InboxTab } from "../src/components/inbox/InboxTab";
import { GameOverModal } from "../src/components/modals/GameOverModal";
import { ONBOARDING_STORAGE_KEY } from "../src/components/modals/OnboardingTour";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import type { SimulationClient } from "../src/worker/simulationClient";
import type {
  SimulationSavePayload,
  SimulationStatePayload,
  StepMonthsPayload,
} from "../src/worker/protocol";

const state = () => useGameStore.getState();

const PROFILES = RAW_COUNTRY_PROFILES.map((profile) => CountryProfileSchema.parse(profile));

function baseWorld(): WorldState {
  return createInitialWorldState(PROFILES, {
    mode: "sandbox",
    playerCountryId: "COL",
    difficulty: DEFAULT_DIFFICULTY,
  });
}

const PENDING_EVENT: PendingInteractiveEvent = {
  instanceId: "recession:COL:1",
  eventId: "recession",
  countryId: "COL",
  tick: 1,
  date: "2022-01-S2",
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

const CHAIN_PENDING_EVENT: PendingInteractiveEvent = {
  instanceId: "tax_reform_negotiation:COL:2",
  eventId: "tax_reform_negotiation",
  countryId: "COL",
  tick: 2,
  date: "2022-02-S1",
  title: "Negociación de la reforma tributaria",
  description: "La mesa tripartita discute la amplitud de la reforma.",
  category: "economy",
  chainId: "tax_reform",
  chainStep: 2,
  options: [
    {
      id: "comprehensive_reform",
      label: "Reforma integral",
      description: "Se amplía la base y se gravan las rentas altas.",
      tradeoffSummary: "Mayor recaudación, con fuerte resistencia política",
      effects: { governmentApprovalDelta: -3 },
      temporaryModifiers: [],
      nextEventId: "tax_reform_outcome",
      chainDelayWeeks: 5,
    },
    {
      id: "gradual_reform",
      label: "Reforma gradual",
      description: "Se aplican incentivos a la formalización.",
      tradeoffSummary: "Mejora la recaudación con resultados lentos",
      effects: { governmentApprovalDelta: 1 },
      temporaryModifiers: [],
      grantsModifier: {
        id: "tax_formalization_boost",
        name: "Formalización y recaudación",
        description: "Incorpora contribuyentes y refuerza la base tributaria.",
        severity: 0.6,
        effects: { taxCollection: 0.008, stability: 4 },
        isRemovable: true,
      },
    },
  ],
};

const CHAIN_START_EVENT: PendingInteractiveEvent = {
  ...CHAIN_PENDING_EVENT,
  instanceId: "tax_reform_proposal:COL:1",
  eventId: "tax_reform_proposal",
  tick: 1,
  date: "2022-01-S2",
  title: "Presión por una gran reforma tributaria",
  description: "El déficit empuja a replantear el sistema tributario.",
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
      chainDelayWeeks: 3,
    },
    {
      id: "postpone_reform",
      label: "Aplazar la reforma",
      description: "Se mantiene el sistema vigente y se recorta el gasto.",
      tradeoffSummary: "Evita el conflicto inmediato y perpetúa el déficit",
      effects: { socialStabilityDelta: 2 },
      temporaryModifiers: [],
    },
  ],
};

function makeMessage(overrides: Partial<InboxMessage>): InboxMessage {
  return {
    id: "1:news:test",
    tick: 1,
    date: "2022-01-S2",
    category: "news",
    sender: "prensa_internacional",
    title: "Mensaje de prueba",
    body: "Cuerpo del mensaje.",
    severity: "info",
    read: false,
    ...overrides,
  };
}

function worldWith(messages: readonly InboxMessage[], pending: readonly PendingInteractiveEvent[] = []) {
  return {
    ...baseWorld(),
    inbox: messages,
    pendingEvents: pending,
  };
}

interface InboxClient extends SimulationClient {
  readonly stepCalls: StepMonthsPayload[];
}

/** Cliente de prueba que reproduce la resolución de eventos sobre un mundo mutable. */
function createInboxClient(initialWorld: WorldState): InboxClient {
  let world = initialWorld;
  const stepCalls: StepMonthsPayload[] = [];
  const statePayload = (): SimulationStatePayload => ({
    world,
    history: {} as WorldHistorySeries,
    lastReport: null,
    causalLog: [],
  });

  return {
    stepCalls,
    initWorld: async () => statePayload(),
    stepMonths: async (payload) => {
      stepCalls.push(payload);
      const choices = payload.eventChoices ?? {};
      const resolved = world.pendingEvents
        .filter((event) => choices[event.instanceId] !== undefined)
        .map((event) => {
          const optionId = choices[event.instanceId] as string;
          const option = event.options.find((candidate) => candidate.id === optionId);
          return {
            instanceId: event.instanceId,
            eventId: event.eventId,
            countryId: event.countryId,
            optionId,
            optionLabel: option?.label ?? optionId,
            resolvedBy: "player" as const,
            tick: world.tick + (payload.count ?? 0),
            date: event.date,
          };
        });
      world = {
        ...world,
        tick: world.tick + payload.count,
        pendingEvents: world.pendingEvents.filter(
          (event) => choices[event.instanceId] === undefined,
        ),
        resolvedEvents: [...world.resolvedEvents, ...resolved],
      };
      return statePayload();
    },
    loadSave: async () => statePayload(),
    getSaveSnapshot: async (): Promise<SimulationSavePayload> => ({
      world,
      history: {} as WorldHistorySeries,
      causalLog: [],
      rngState: {} as RngState,
    }),
    markInboxRead: async ({ messageId }) => {
      world = {
        ...world,
        inbox: world.inbox.map((message) =>
          message.id === messageId ? { ...message, read: true } : message,
        ),
      };
      return statePayload();
    },
    continueGame: async () => {
      world = { ...world, gameStatus: { status: "playing" } };
      return statePayload();
    },
    dispose: () => undefined,
  };
}

function mountWorld(world: WorldState, client: SimulationClient = createInboxClient(world)): void {
  setSimulationClient(client);
  useGameStore.setState({
    screen: "dashboard",
    playerCountryId: "COL",
    world,
    history: null,
    causalLog: [],
    activeTab: "inbox",
  });
}

beforeEach(() => {
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
  localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
});

afterEach(() => {
  cleanup();
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

describe("InboxTab — lectura, filtros y eventos", () => {
  it("muestra el contador de no leídos y marca el mensaje al seleccionarlo", async () => {
    const eventMessage = makeMessage({
      id: "1:event:recession",
      category: "event",
      sender: "economia",
      title: "Decisión industrial",
      linkedEventId: PENDING_EVENT.instanceId,
    });
    const newsMessage = makeMessage({ id: "1:news:one", title: "Noticia exterior" });
    const world = worldWith([eventMessage, newsMessage], [PENDING_EVENT]);
    mountWorld(world);

    render(<InboxTab />);

    expect(screen.getByText("2 mensajes · 2 sin leer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Noticia exterior/ }));

    await waitFor(() =>
      expect(state().world?.inbox.find((message) => message.id === newsMessage.id)?.read).toBe(true),
    );
    expect(screen.getByText("2 mensajes · 1 sin leer")).toBeInTheDocument();
  });

  it("filtra los mensajes por categoría", () => {
    const world = worldWith([
      makeMessage({ id: "1:news:one", title: "Noticia exterior" }),
      makeMessage({ id: "1:crisis:one", category: "crisis", title: "Alerta de deuda" }),
    ]);
    mountWorld(world);

    render(<InboxTab />);
    fireEvent.click(screen.getByRole("button", { name: "Crisis" }));

    expect(screen.getByRole("button", { name: /Alerta de deuda/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Noticia exterior/ })).not.toBeInTheDocument();
  });

  it("selecciona un mensaje visible al cambiar de filtro", async () => {
    const world = worldWith([
      makeMessage({ id: "1:news:one", title: "Noticia exterior" }),
      makeMessage({ id: "1:crisis:one", category: "crisis", title: "Alerta de deuda" }),
    ]);
    mountWorld(world);

    render(<InboxTab />);
    expect(
      screen.getByRole("article", { name: "Mensaje: Noticia exterior" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Crisis" }));

    await waitFor(() =>
      expect(
        screen.getByRole("article", { name: "Mensaje: Alerta de deuda" }),
      ).toBeInTheDocument(),
    );
  });

  it("resuelve un evento pendiente enviando la elección al cliente del motor", async () => {
    const message = makeMessage({
      id: "1:event:recession",
      category: "event",
      title: "Decisión industrial",
      linkedEventId: PENDING_EVENT.instanceId,
    });
    const client = createInboxClient(worldWith([message], [PENDING_EVENT]));
    mountWorld(worldWith([message], [PENDING_EVENT]), client);

    render(<InboxTab />);
    fireEvent.click(screen.getByRole("button", { name: /Decisión industrial/ }));
    expect(screen.getByTestId("inbox-event-pending")).toHaveTextContent("más deuda");

    fireEvent.click(screen.getByRole("button", { name: /Estímulo fiscal/ }));

    await waitFor(() => expect(state().world?.pendingEvents).toHaveLength(0));
    expect(client.stepCalls[0]?.eventChoices).toEqual({
      [PENDING_EVENT.instanceId]: "stimulus",
    });
    expect(state().world?.resolvedEvents[0]?.optionId).toBe("stimulus");
    await waitFor(() => expect(screen.queryByTestId("inbox-event-pending")).not.toBeInTheDocument());
    expect(screen.getByText("Este evento ya fue resuelto.")).toBeInTheDocument();
  });

  it("pausa el reloj mientras hay un evento pendiente y respeta el toggle", async () => {
    const message = makeMessage({
      id: "1:event:recession",
      category: "event",
      title: "Decisión industrial",
      linkedEventId: PENDING_EVENT.instanceId,
    });
    const world = worldWith([message], [PENDING_EVENT]);
    mountWorld(world);
    useGameStore.setState({ isPlaying: true });

    render(<InboxTab />);
    await waitFor(() => expect(state().isPlaying).toBe(false));

    fireEvent.click(screen.getByRole("checkbox"));
    act(() => useGameStore.setState({ isPlaying: true }));
    expect(state().isPlaying).toBe(true);
  });

  it("pausa el reloj al avanzar con un evento pendiente", async () => {
    const message = makeMessage({
      id: "1:event:recession",
      category: "event",
      title: "Decisión industrial",
      linkedEventId: PENDING_EVENT.instanceId,
    });
    const world = worldWith([message], [PENDING_EVENT]);
    mountWorld(world);
    useGameStore.setState({ isPlaying: true });

    await act(async () => {
      await state().advanceMonths(1);
    });

    expect(state().isPlaying).toBe(false);
    act(() => state().setPlaying(true));
    expect(state().isPlaying).toBe(false);
  });

  it("muestra el contador de no leídos en la pestaña del dashboard", () => {
    const world = worldWith([makeMessage({ id: "1:news:one" }), makeMessage({ id: "1:news:two", read: true })]);
    mountWorld(world);

    render(<DashboardShell />);
    expect(screen.getByTestId("inbox-unread-count")).toHaveTextContent("1");
  });
});

describe("InboxTab — cadenas de eventos", () => {
  it("muestra el badge del paso y los indicadores de continuación y modificador", () => {
    const message = makeMessage({
      id: "2:event:tax_reform",
      tick: 2,
      category: "event",
      sender: "hacienda",
      title: CHAIN_PENDING_EVENT.title,
      linkedEventId: CHAIN_PENDING_EVENT.instanceId,
    });
    mountWorld(worldWith([message], [CHAIN_PENDING_EVENT]));

    render(<InboxTab />);

    expect(screen.getByTestId("inbox-chain-badge")).toHaveTextContent(
      "Cadena de eventos — Paso 2",
    );
    expect(screen.getAllByText("Cadena de eventos — Paso 2")).toHaveLength(2);
    expect(screen.getByText("Continúa cadena (+5 sem.)")).toBeInTheDocument();
    expect(
      screen.getByText("Otorga modificador: Formalización y recaudación"),
    ).toBeInTheDocument();
  });

  it("marca las opciones que inician una cadena", () => {
    const message = makeMessage({
      id: "1:event:tax_reform",
      category: "event",
      sender: "hacienda",
      title: CHAIN_START_EVENT.title,
      linkedEventId: CHAIN_START_EVENT.instanceId,
    });
    mountWorld(worldWith([message], [CHAIN_START_EVENT]));

    render(<InboxTab />);

    expect(screen.getByTestId("inbox-chain-badge")).toHaveTextContent(
      "Cadena de eventos — Paso 1",
    );
    expect(screen.getByText("Inicia cadena")).toBeInTheDocument();
  });
});

describe("GameOverModal — derrota e hito", () => {
  it("muestra la causa exacta de la derrota y permite iniciar otra partida", () => {
    const world = {
      ...baseWorld(),
      gameStatus: {
        status: "defeat" as const,
        reason: "La deuda pública superó el límite sostenible.",
        crisisType: "debt" as const,
        tick: 321,
      },
    };
    mountWorld(world);

    render(<GameOverModal />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("La deuda pública superó el límite sostenible.");
    expect(dialog).toHaveTextContent("Deuda");
    expect(dialog).toHaveTextContent("321/480");

    fireEvent.click(screen.getByRole("button", { name: "Nueva partida" }));
    expect(state().screen).toBe("select_country");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("resume el hito de 10 años y continúa en sandbox", async () => {
    const world = {
      ...baseWorld(),
      tick: 480,
      gameStatus: { status: "milestone_reached" as const, tick: 480 },
    };
    const client = createInboxClient(world);
    mountWorld(world, client);

    render(<GameOverModal />);
    expect(screen.getByRole("dialog")).toHaveTextContent("completó 10 años");

    fireEvent.click(screen.getByRole("button", { name: "Seguir en modo sandbox" }));

    await waitFor(() => expect(state().world?.gameStatus.status).toBe("playing"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
