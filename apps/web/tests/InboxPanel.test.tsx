import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CountryProfileSchema,
  DEFAULT_DIFFICULTY,
  createInitialWorldState,
  type InboxMessage,
  type PendingInteractiveEvent,
  type ResolvedInteractiveEvent,
  type RngState,
  type WorldHistorySeries,
  type WorldState,
} from "@victoria/engine";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import { InboxPanel } from "../src/components/inbox/InboxPanel";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import type { SimulationClient } from "../src/worker/simulationClient";
import type {
  SimulationSavePayload,
  SimulationStatePayload,
  StepMonthsPayload,
} from "../src/worker/protocol";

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
      effects: { fiscalBalanceBillionsUsd: -8 },
      temporaryModifiers: [],
    },
  ],
};

const UNCERTAIN_PENDING_EVENT: PendingInteractiveEvent = {
  ...PENDING_EVENT,
  instanceId: "uncertain:COL:2",
  eventId: "uncertain",
  tick: 2,
  title: "Decisión incierta",
  description: "El resultado es incierto.",
  options: [
    {
      id: "bet",
      label: "Tomar la apuesta",
      description: "Depende de la reacción pública.",
      tradeoffSummary: "50% de éxito",
      effects: { fiscalBalanceBillionsUsd: 42 },
      temporaryModifiers: [],
      riskLabel: "risky",
      outcomes: [
        {
          id: "win",
          weight: 50,
          narrativeResult: "SECRETO_GANAR",
          effects: { governmentApprovalDelta: 9 },
        },
        {
          id: "lose",
          weight: 50,
          narrativeResult: "SECRETO_PERDER",
          effects: { governmentApprovalDelta: -9 },
        },
      ],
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

function makeResolved(
  overrides: Partial<ResolvedInteractiveEvent> = {},
): ResolvedInteractiveEvent {
  return {
    instanceId: "reform:COL:1",
    eventId: "reform",
    countryId: "COL",
    optionId: "negotiate",
    optionLabel: "Abrir negociación",
    outcomeId: "good",
    narrativeResult: "La reforma fue aprobada tras una larga negociación.",
    resolvedBy: "player",
    tick: 1,
    date: "2022-01-S2",
    ...overrides,
  };
}

function worldWith(
  messages: readonly InboxMessage[],
  pending: readonly PendingInteractiveEvent[] = [],
  resolved: readonly ResolvedInteractiveEvent[] = [],
): WorldState {
  return {
    ...baseWorld(),
    inbox: messages,
    pendingEvents: pending,
    resolvedEvents: resolved,
  };
}

function createInboxClient(initialWorld: WorldState): SimulationClient & {
  readonly stepCalls: StepMonthsPayload[];
} {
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
      world = {
        ...world,
        tick: world.tick + payload.count,
        pendingEvents: world.pendingEvents.filter(
          (event) => choices[event.instanceId] === undefined,
        ),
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
    continueGame: async () => statePayload(),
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
  useGameStore.getState().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  useGameStore.getState().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

describe("InboxPanel — buzón con container queries", () => {
  it("usa @container y grid responsivo por container query, sin breakpoints de viewport", () => {
    mountWorld(worldWith([makeMessage({})]));

    render(<InboxPanel />);

    const panel = screen.getByTestId("inbox-panel");
    expect(panel).toHaveClass("@container");

    const grid = panel.querySelector('[data-tour-id="inbox-messages"]');
    expect(grid).not.toBeNull();
    expect(grid?.className).toContain("@[620px]:grid-cols-[260px_1fr]");
    expect(panel.className).not.toContain("lg:grid-cols");
    expect(grid?.className).not.toContain("lg:grid-cols");
  });

  it("filtra por categoría, marca leído y muestra memorandos e historial de resueltos", async () => {
    const memo = makeMessage({
      id: "2:minister:one",
      tick: 2,
      category: "minister",
      sender: "economia",
      title: "Memorando del Ministerio de Economía",
      body: "La inflación semanal se mantiene estable.",
    });
    const crisis = makeMessage({
      id: "1:crisis:one",
      tick: 1,
      category: "crisis",
      title: "Alerta de deuda",
      body: "La deuda crece.",
    });
    const world = worldWith([memo, crisis], [], [
      makeResolved(),
      makeResolved({
        instanceId: "foreign:USA:1",
        countryId: "USA",
        narrativeResult: "No debe mostrarse porque es de otro país.",
      }),
    ]);
    mountWorld(world);

    render(<InboxPanel />);

    expect(screen.getByText("2 mensajes · 2 sin leer")).toBeInTheDocument();
    expect(screen.getByText("La inflación semanal se mantiene estable.")).toBeInTheDocument();
    expect(
      screen.getByText("La reforma fue aprobada tras una larga negociación."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("No debe mostrarse porque es de otro país."),
    ).not.toBeInTheDocument();

    expect(screen.getByRole("button", { name: "Noticias" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Diario" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exterior" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gabinete" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Crisis" }));
    expect(screen.getByRole("button", { name: /Alerta de deuda/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Memorando del Ministerio de Economía/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Alerta de deuda/ }));
    await waitFor(() =>
      expect(
        useGameStore.getState().world?.inbox.find((message) => message.id === crisis.id)?.read,
      ).toBe(true),
    );
    expect(screen.getByText("2 mensajes · 1 sin leer")).toBeInTheDocument();
  });

  it("abre el evento pendiente en el modal centrado y no filtra spoilers numéricos", () => {
    const message = makeMessage({
      id: "2:event:uncertain",
      tick: 2,
      category: "event",
      title: "Decisión incierta",
      body: "Hay una decisión pendiente.",
      linkedEventId: UNCERTAIN_PENDING_EVENT.instanceId,
    });
    mountWorld(worldWith([message], [UNCERTAIN_PENDING_EVENT]));
    const onOpenEventModal = vi.fn();

    render(<InboxPanel onOpenEventModal={onOpenEventModal} />);

    const openButton = screen.getByTestId("inbox-open-event");
    expect(openButton).toHaveTextContent("Abrir decisión");
    expect(screen.getByTestId("inbox-event-pending").textContent).not.toContain("50");
    expect(screen.getByTestId("inbox-event-pending").textContent).not.toContain("%");
    expect(screen.getByTestId("inbox-event-pending").textContent).not.toContain("42");
    expect(screen.getByTestId("inbox-event-pending").textContent).not.toContain("SECRETO");

    fireEvent.click(openButton);
    expect(onOpenEventModal).toHaveBeenCalledWith(UNCERTAIN_PENDING_EVENT);
  });

  it("permite resolver de forma autónoma sin spoilers cuando no hay callback de modal", async () => {
    const message = makeMessage({
      id: "2:event:uncertain",
      tick: 2,
      category: "event",
      title: "Decisión incierta",
      body: "Hay una decisión pendiente.",
      linkedEventId: UNCERTAIN_PENDING_EVENT.instanceId,
    });
    const world = worldWith([message], [UNCERTAIN_PENDING_EVENT]);
    const client = createInboxClient(world);
    mountWorld(world, client);

    render(<InboxPanel />);

    const pending = screen.getByTestId("inbox-event-pending");
    expect(pending).toHaveTextContent("Apuesta arriesgada");
    expect(pending.textContent).not.toContain("50");
    expect(pending.textContent).not.toContain("%");
    expect(pending.textContent).not.toContain("SECRETO");

    fireEvent.click(screen.getByRole("button", { name: /Tomar la apuesta/ }));
    await waitFor(() => expect(client.stepCalls).toHaveLength(1));
    expect(client.stepCalls[0]?.eventChoices).toEqual({
      [UNCERTAIN_PENDING_EVENT.instanceId]: "bet",
    });
  });
});
