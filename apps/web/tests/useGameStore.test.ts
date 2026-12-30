import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RngState, WorldHistorySeries, WorldMonthlyReport, WorldState } from "@victoria/engine";
import { useSimulationClock } from "../src/hooks/useSimulationClock";
import {
  MVP_GOAL_WEEKS,
  setSimulationClient,
  useGameStore,
} from "../src/store/useGameStore";
import { createSimulationClient, SimulationClientError, type SimulationClient } from "../src/worker/simulationClient";
import type {
  SimulationRequest,
  SimulationSavePayload,
  SimulationStatePayload,
  StepMonthsPayload,
} from "../src/worker/protocol";

const state = () => useGameStore.getState();

const NEW_GAME = { playerCountryId: "COL", mode: "sandbox", seed: "prueba" } as const;

function syntheticState(
  tick: number,
  status?: WorldState["gameStatus"]["status"],
): SimulationStatePayload {
  return {
    world: {
      tick,
      mode: "sandbox",
      ...(status ? { gameStatus: { status } } : {}),
    } as WorldState,
    history: {} as WorldHistorySeries,
    lastReport: null,
    causalLog: [] as WorldMonthlyReport[],
  };
}

interface RecordingClient extends SimulationClient {
  readonly stepCalls: StepMonthsPayload[];
}

/** Cliente sintético determinista: solo incrementa el tick. */
function createSyntheticClient(
  startTick = 0,
  status?: WorldState["gameStatus"]["status"],
): RecordingClient {
  let tick = startTick;
  const stepCalls: StepMonthsPayload[] = [];
  return {
    stepCalls,
    initWorld: async () => {
      tick = startTick;
      return syntheticState(tick);
    },
    stepMonths: async (payload) => {
      stepCalls.push(payload);
      tick += payload.count;
      return syntheticState(tick, status);
    },
    loadSave: async (payload) => {
      tick = payload.world.tick;
      return {
        world: payload.world,
        history: payload.history,
        lastReport: null,
        causalLog: payload.causalLog,
      };
    },
    getSaveSnapshot: async (): Promise<SimulationSavePayload> => ({
      world: syntheticState(tick).world,
      history: {} as WorldHistorySeries,
      causalLog: [],
      rngState: {} as RngState,
    }),
    dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
  };
}

/** Envuelve un cliente real para observar exactamente qué se le envía. */
function createRecordingClient(inner: SimulationClient): RecordingClient {
  const stepCalls: StepMonthsPayload[] = [];
  return {
    stepCalls,
    initWorld: (payload) => inner.initWorld(payload),
    stepMonths: (payload) => {
      stepCalls.push(payload);
      return inner.stepMonths(payload);
    },
    loadSave: (payload) => inner.loadSave(payload),
    getSaveSnapshot: () => inner.getSaveSnapshot(),
    dispose: () => inner.dispose(),
    markInboxRead: (payload) => inner.markInboxRead(payload),
    continueGame: () => inner.continueGame(),
  };
}

function createFailingClient(): SimulationClient {
  return {
    initWorld: async () => syntheticState(0),
    stepMonths: async () => {
      throw new Error("fallo simulado");
    },
    loadSave: async () => syntheticState(0),
    getSaveSnapshot: async () => {
      throw new Error("fallo simulado");
    },
    dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
  };
}

function createInitFailingClient(): SimulationClient {
  return {
    initWorld: async () => {
      throw new Error("init fallido");
    },
    stepMonths: async () => syntheticState(0),
    loadSave: async () => syntheticState(0),
    getSaveSnapshot: async () => {
      throw new Error("init fallido");
    },
    dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
  };
}

function savePayloadWithCountries(
  countries: Record<string, { playable: boolean }>,
): SimulationSavePayload {
  return {
    world: { tick: 12, mode: "sandbox", countries } as unknown as WorldState,
    history: {} as WorldHistorySeries,
    causalLog: [],
    rngState: {} as RngState,
  };
}

function disposeClients(clients: SimulationClient[]): void {
  for (const client of clients) {
    client.dispose();
  }
}

/**
 * Worker falso para el cliente creado por el propio store: el primero muere,
 * los siguientes responden para comprobar que se recrea el cliente.
 */
class RecreatedWorker {
  static instances: RecreatedWorker[] = [];
  terminated = false;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor() {
    RecreatedWorker.instances.push(this);
  }

  postMessage(request: SimulationRequest): void {
    const index = RecreatedWorker.instances.indexOf(this);
    queueMicrotask(() => {
      if (index === 0) {
        this.emit("error", { message: "worker caído" });
        return;
      }
      this.emit("message", {
        data: { type: "STATE_UPDATED", requestId: request.requestId, payload: syntheticState(0) },
      });
    });
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const listeners = this.listeners.get(type) ?? new Set<(event: unknown) => void>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

beforeEach(() => {
  state().resetGame();
  setSimulationClient(null);
});

afterEach(() => {
  cleanup();
  state().resetGame();
  setSimulationClient(null);
});

describe("stagePolicyChange", () => {
  it("fusiona parches parciales de tasas y presupuesto sin mutar el mundo", async () => {
    setSimulationClient(createSyntheticClient());
    await state().startNewGame(NEW_GAME);

    const worldBefore = state().world;
    const serializedBefore = JSON.stringify(worldBefore);

    state().stagePolicyChange({ taxRates: { income: 0.31 } });
    state().stagePolicyChange({
      taxRates: { corporate: 0.27 },
      budgetPctGdp: { healthAndSocial: 0.09 },
      centralBankRate: 0.08,
    });

    expect(state().stagedPolicies).toEqual({
      taxRates: { income: 0.31, corporate: 0.27 },
      budgetPctGdp: { healthAndSocial: 0.09 },
      centralBankRate: 0.08,
    });
    expect(state().world).toBe(worldBefore);
    expect(JSON.stringify(state().world)).toBe(serializedBefore);
  });

  it("descarta el borrador con resetStagedPolicies", () => {
    state().stagePolicyChange({ avgTariffRate: 0.2 });
    state().resetStagedPolicies();
    expect(state().stagedPolicies).toEqual({});
  });

  it("resetStagedSection('economy') sólo elimina los campos de Economía", () => {
    state().stagePolicyChange({
      centralBankRate: 0.08,
      taxRates: { income: 0.31 },
      budgetPctGdp: { healthAndSocial: 0.09 },
      avgTariffRate: 0.2,
    });

    state().resetStagedSection("economy");

    expect(state().stagedPolicies).toEqual({
      budgetPctGdp: { healthAndSocial: 0.09 },
      avgTariffRate: 0.2,
    });
  });

  it("resetStagedSection('budget') sólo elimina el presupuesto", () => {
    state().stagePolicyChange({
      centralBankRate: 0.08,
      taxRates: { income: 0.31 },
      budgetPctGdp: { healthAndSocial: 0.09 },
      avgTariffRate: 0.2,
    });

    state().resetStagedSection("budget");

    expect(state().stagedPolicies).toEqual({
      centralBankRate: 0.08,
      taxRates: { income: 0.31 },
      avgTariffRate: 0.2,
    });
  });

  it("resetStagedSection('trade') sólo elimina el arancel medio sin tocar Recursos", () => {
    state().stagePolicyChange({
      centralBankRate: 0.08,
      taxRates: { income: 0.31 },
      budgetPctGdp: { healthAndSocial: 0.09 },
      avgTariffRate: 0.2,
    });
    state().stageResourcePolicy("energy", { subsidyPctGdp: 0.05 });

    state().resetStagedSection("trade");

    expect(state().stagedPolicies).toEqual({
      centralBankRate: 0.08,
      taxRates: { income: 0.31 },
      budgetPctGdp: { healthAndSocial: 0.09 },
      resourcePolicies: { energy: { subsidyPctGdp: 0.05 } },
    });
  });

  it("resetStagedSection('resources') sólo elimina resourcePolicies", () => {
    state().stagePolicyChange({ avgTariffRate: 0.2 });
    state().stageResourcePolicy("energy", { subsidyPctGdp: 0.05 });

    state().resetStagedSection("resources");

    expect(state().stagedPolicies).toEqual({ avgTariffRate: 0.2 });
  });

  it("resetStagedSection deja {} exacto cuando no queda ningún campo", () => {
    state().stagePolicyChange({ centralBankRate: 0.08, taxRates: { income: 0.31 } });
    state().resetStagedSection("economy");
    expect(state().stagedPolicies).toEqual({});

    state().stagePolicyChange({ budgetPctGdp: { infrastructure: 0.2 } });
    state().resetStagedSection("budget");
    expect(state().stagedPolicies).toEqual({});
  });
});

describe("acciones de Congreso y Gabinete", () => {
  it("limpian el error previo al completar con éxito una acción legislativa o de gabinete", async () => {
    setSimulationClient(createSimulationClient({ inMemory: true }));
    await state().startNewGame(NEW_GAME);

    useGameStore.setState({ error: "fallo previo" });
    await state().applyLegislativeAction({
      type: "propose_law",
      lawId: "edu_public_universal",
    });
    expect(state().error).toBeNull();
    expect(state().world?.activeBill?.COL?.lawId).toBe("edu_public_universal");

    useGameStore.setState({ error: "fallo previo" });
    await state().applyCabinetAction({
      type: "appoint_minister",
      ministry: "finance",
      ministerId: "min_fin_3",
    });
    expect(state().error).toBeNull();
    expect(state().world?.cabinet?.COL?.finance?.minister.id).toBe("min_fin_3");
  });
});

describe("advanceMonths", () => {
  it("envía las políticas preparadas y limpia el borrador al aplicar el mes", async () => {
    const client = createRecordingClient(createSimulationClient({ inMemory: true }));
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);

    state().stagePolicyChange({ centralBankRate: 0.1, taxRates: { income: 0.3 } });
    await state().advanceMonths(1);

    expect(client.stepCalls).toEqual([
      {
        count: 1,
        playerDecisions: {
          COL: { centralBankRate: 0.1, taxRates: { income: 0.3 } },
        },
      },
    ]);
    expect(state().stagedPolicies).toEqual({});
    expect(state().isSimulating).toBe(false);
    expect(state().world?.tick).toBe(1);
  });

  it("conserva el estado y desbloquea isSimulating si el motor falla", async () => {
    setSimulationClient(createFailingClient());
    await state().startNewGame(NEW_GAME);
    state().setPlaying(true);
    state().stagePolicyChange({ avgTariffRate: 0.2 });

    const worldBefore = state().world;
    await state().advanceMonths(1);

    expect(state().error).toContain("fallo simulado");
    expect(state().isSimulating).toBe(false);
    expect(state().isPlaying).toBe(false);
    expect(state().stagedPolicies).toEqual({ avgTariffRate: 0.2 });
    expect(state().world).toBe(worldBefore);
  });

  it("ignora avances solapados mientras isSimulating está activo", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);
    state().setPlaying(true);

    const first = state().advanceMonths(1);
    await state().advanceMonths(1);
    await first;

    expect(client.stepCalls).toHaveLength(1);
    expect(state().isSimulating).toBe(false);
  });

  it("bloquea avance y reanudación cuando la partida está en derrota", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);
    useGameStore.setState({
      world: { ...state().world, gameStatus: { status: "defeat" } } as WorldState,
    });

    state().setPlaying(true);
    await state().advanceMonths(1);

    expect(state().isPlaying).toBe(false);
    expect(client.stepCalls).toHaveLength(0);
  });

  it("bloquea +1/+4 semanas mientras hay un evento pendiente del jugador", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);
    state().setAutoPauseOnEvent(true);
    useGameStore.setState({
      world: {
        ...state().world,
        pendingEvents: [{ countryId: "COL", instanceId: "corruption_scandal:COL:0" }],
      } as unknown as WorldState,
    });

    useGameStore.setState({ isPlaying: true });
    await state().advanceMonths(1);
    await state().advanceMonths(4);

    expect(client.stepCalls).toHaveLength(0);
    expect(state().world?.tick).toBe(0);
    expect(state().isPlaying).toBe(false);
  });

  it("permite avanzar con evento pendiente si autoPauseOnEvent está desactivado", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);
    state().setAutoPauseOnEvent(false);
    useGameStore.setState({
      world: {
        ...state().world,
        pendingEvents: [{ countryId: "COL", instanceId: "corruption_scandal:COL:0" }],
      } as unknown as WorldState,
    });

    await state().advanceMonths(1);

    expect(client.stepCalls).toHaveLength(1);
    expect(state().world?.tick).toBe(1);
  });

  it("permite avanzar cuando el evento pendiente es de otro país", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);
    state().setAutoPauseOnEvent(true);
    useGameStore.setState({
      world: {
        ...state().world,
        pendingEvents: [{ countryId: "USA", instanceId: "corruption_scandal:USA:0" }],
      } as unknown as WorldState,
    });

    await state().advanceMonths(1);

    expect(client.stepCalls).toHaveLength(1);
    expect(state().world?.tick).toBe(1);
  });

  it("resolveInboxEvent avanza aunque haya un evento pendiente del jugador", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);
    state().setAutoPauseOnEvent(true);
    useGameStore.setState({
      world: {
        ...state().world,
        pendingEvents: [{ countryId: "COL", instanceId: "corruption_scandal:COL:0" }],
      } as unknown as WorldState,
    });

    await state().resolveInboxEvent("corruption_scandal:COL:0", "a");

    expect(client.stepCalls).toHaveLength(1);
    expect(client.stepCalls[0]).toMatchObject({
      count: 1,
      eventChoices: { "corruption_scandal:COL:0": "a" },
    });
    expect(state().world?.tick).toBe(1);
  });

  it.each(["defeat", "milestone_reached"] as const)(
    "detiene el reloj cuando el motor devuelve %s",
    async (status) => {
      setSimulationClient(createSyntheticClient(0, status));
      await state().startNewGame(NEW_GAME);
      state().setPlaying(true);

      await state().advanceMonths(1);

      expect(state().isPlaying).toBe(false);
      expect(state().world?.gameStatus?.status).toBe(status);
      state().setPlaying(true);
      expect(state().isPlaying).toBe(false);
    },
  );

  it("conserva las ediciones hechas durante el avance y limpia sólo lo enviado", async () => {
    let resolveStep: (payload: SimulationStatePayload) => void = () => undefined;
    setSimulationClient({
      initWorld: async () => syntheticState(0),
      stepMonths: () =>
        new Promise((resolve) => {
          resolveStep = resolve;
        }),
      loadSave: async () => syntheticState(0),
      getSaveSnapshot: async () => ({
        world: syntheticState(0).world,
        history: {} as WorldHistorySeries,
        causalLog: [],
        rngState: {} as RngState,
      }),
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    await state().startNewGame(NEW_GAME);
    state().stagePolicyChange({
      budgetPctGdp: { healthAndSocial: 0.1, infrastructure: 0.2 },
    });
    const pending = state().advanceMonths(1);

    state().stagePolicyChange({
      budgetPctGdp: { healthAndSocial: 0.12 },
      centralBankRate: 0.05,
    });
    resolveStep(syntheticState(1));
    await pending;

    expect(state().stagedPolicies).toEqual({
      budgetPctGdp: { healthAndSocial: 0.12 },
      centralBankRate: 0.05,
    });
  });

  it("preserva el borrador completo si el avance falla", async () => {
    let rejectStep: (error: unknown) => void = () => undefined;
    setSimulationClient({
      initWorld: async () => syntheticState(0),
      stepMonths: () =>
        new Promise((_resolve, reject) => {
          rejectStep = reject;
        }),
      loadSave: async () => syntheticState(0),
      getSaveSnapshot: async () => ({
        world: syntheticState(0).world,
        history: {} as WorldHistorySeries,
        causalLog: [],
        rngState: {} as RngState,
      }),
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    await state().startNewGame(NEW_GAME);
    state().stagePolicyChange({
      budgetPctGdp: { healthAndSocial: 0.1, infrastructure: 0.2 },
    });
    const pending = state().advanceMonths(1);

    state().stagePolicyChange({ budgetPctGdp: { healthAndSocial: 0.12 } });
    rejectStep(new Error("avance fallido"));
    await pending;

    expect(state().stagedPolicies).toEqual({
      budgetPctGdp: { healthAndSocial: 0.12, infrastructure: 0.2 },
    });
    expect(state().error).toContain("avance fallido");
  });
});

describe("continuidad de partida", () => {
  it("mantiene el mismo mundo al exportar, cargar y continuar", async () => {
    const clients: SimulationClient[] = [];
    const inject = (client: SimulationClient): void => {
      clients.push(client);
      setSimulationClient(client);
    };

    inject(createSimulationClient({ inMemory: true }));
    await state().startNewGame(NEW_GAME);
    await state().advanceMonths(6);
    const worldSix = state().world;
    const historySix = state().history;
    const causalSix = state().causalLog;

    inject(createSimulationClient({ inMemory: true }));
    await state().startNewGame(NEW_GAME);
    // Sin auto-pause: un evento pendiente en el tick 3 bloquearía el avance de continuidad.
    state().setAutoPauseOnEvent(false);
    await state().advanceMonths(3);
    const snapshot = await state().exportSaveSnapshot();
    expect(snapshot).not.toBeNull();
    if (!snapshot) {
      throw new Error("No se pudo exportar el guardado de prueba");
    }

    inject(createSimulationClient({ inMemory: true }));
    await state().loadFromSave(snapshot, { playerCountryId: NEW_GAME.playerCountryId });
    expect(state().world).toEqual(snapshot.world);
    expect(await state().exportSaveSnapshot()).toEqual(snapshot);

    await state().advanceMonths(3);
    expect(state().world).toEqual(worldSix);
    expect(state().history).toEqual(historySix);
    expect(state().causalLog).toEqual(causalSix);

    disposeClients(clients);
  });

  it("propaga la dificultad elegida y la restaura desde el guardado", async () => {
    const clients: SimulationClient[] = [];
    const inject = (client: SimulationClient): void => {
      clients.push(client);
      setSimulationClient(client);
    };

    inject(createSimulationClient({ inMemory: true }));
    await state().startNewGame({ ...NEW_GAME, difficulty: "hard" });
    expect(state().difficulty).toBe("hard");
    expect(state().world?.difficulty).toBe("hard");

    const snapshot = await state().exportSaveSnapshot();
    if (!snapshot) {
      throw new Error("No se pudo exportar el guardado de prueba");
    }

    inject(createSimulationClient({ inMemory: true }));
    await state().loadFromSave(snapshot, { playerCountryId: NEW_GAME.playerCountryId });
    expect(state().difficulty).toBe("hard");

    disposeClients(clients);
  });

  it("usa dificultad estándar cuando la partida no la especifica", async () => {
    setSimulationClient(createSyntheticClient());
    await state().startNewGame(NEW_GAME);
    expect(state().difficulty).toBe("standard");
  });
});

describe("robustez de sesión", () => {
  it("conserva la partida activa si startNewGame falla al inicializar", async () => {
    setSimulationClient(createSyntheticClient());
    await state().startNewGame(NEW_GAME);
    await state().advanceMonths(2);
    state().stagePolicyChange({ avgTariffRate: 0.2 });

    const worldBefore = state().world;
    const playerBefore = state().playerCountryId;
    const modeBefore = state().mode;
    const seedBefore = state().seed;
    const stagedBefore = state().stagedPolicies;

    setSimulationClient(createInitFailingClient());
    await state().startNewGame({ playerCountryId: "MEX", mode: "historical_2022", seed: "otra" });

    expect(state().world).toBe(worldBefore);
    expect(state().playerCountryId).toBe(playerBefore);
    expect(state().mode).toBe(modeBefore);
    expect(state().seed).toBe(seedBefore);
    expect(state().stagedPolicies).toBe(stagedBefore);
    expect(state().isSimulating).toBe(false);
    expect(state().error).toContain("init fallido");
  });

  it("recrea el cliente propio tras un fallo fatal y reintenta", async () => {
    const globals = globalThis as { Worker?: unknown };
    const original = globals.Worker;
    RecreatedWorker.instances = [];
    globals.Worker = RecreatedWorker;
    try {
      await state().startNewGame(NEW_GAME);
      expect(state().error).toContain("worker caído");
      expect(state().world).toBeNull();

      await state().startNewGame(NEW_GAME);
      expect(state().world?.tick).toBe(0);
      expect(state().error).toBeNull();
      expect(RecreatedWorker.instances).toHaveLength(2);
      expect(RecreatedWorker.instances[0]?.terminated).toBe(true);
      expect(RecreatedWorker.instances[1]?.terminated).toBe(false);
    } finally {
      if (original === undefined) {
        delete globals.Worker;
      } else {
        globals.Worker = original;
      }
    }
  });

  it("no libera un cliente inyectado aunque falle de forma fatal", async () => {
    let attempts = 0;
    const dispose = vi.fn();
    setSimulationClient({
      initWorld: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new SimulationClientError("INTERNAL", "worker caído", true);
        }
        return syntheticState(0);
      },
      stepMonths: async () => syntheticState(0),
      loadSave: async () => syntheticState(0),
      getSaveSnapshot: async () => ({
        world: syntheticState(0).world,
        history: {} as WorldHistorySeries,
        causalLog: [],
        rngState: {} as RngState,
      }),
      dispose,
      markInboxRead: async () => syntheticState(0),
      continueGame: async () => syntheticState(0),
    });

    await state().startNewGame(NEW_GAME);
    expect(state().error).toContain("worker caído");
    expect(dispose).not.toHaveBeenCalled();

    await state().startNewGame(NEW_GAME);
    expect(state().world).not.toBeNull();
    expect(dispose).not.toHaveBeenCalled();
  });

  it("ignora errores de exportación si la sesión cambió mientras estaba en curso", async () => {
    let rejectSnapshot: (error: unknown) => void = () => undefined;
    setSimulationClient({
      initWorld: async () => syntheticState(0),
      stepMonths: async () => syntheticState(0),
      loadSave: async () => syntheticState(0),
      getSaveSnapshot: () =>
        new Promise((_resolve, reject) => {
          rejectSnapshot = reject;
        }),
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    await state().startNewGame(NEW_GAME);
    const pending = state().exportSaveSnapshot();
    state().resetGame();
    rejectSnapshot(new Error("snapshot falló"));

    await expect(pending).resolves.toBeNull();
    expect(state().error).toBeNull();
    expect(state().screen).toBe("select_country");
  });

  it("un startNewGame fallido no descarta el avance ya comprometido", async () => {
    let resolveStep: (payload: SimulationStatePayload) => void = () => undefined;
    const synthetic = createSyntheticClient();
    setSimulationClient({
      initWorld: synthetic.initWorld,
      stepMonths: () =>
        new Promise((resolve) => {
          resolveStep = resolve;
        }),
      loadSave: synthetic.loadSave,
      getSaveSnapshot: synthetic.getSaveSnapshot,
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    await state().startNewGame(NEW_GAME);
    const pending = state().advanceMonths(1);

    setSimulationClient(createInitFailingClient());
    await state().startNewGame({
      playerCountryId: "MEX",
      mode: "historical_2022",
      seed: "otra",
    });

    resolveStep(syntheticState(1));
    await pending;

    expect(state().world?.tick).toBe(1);
    expect(state().error).toContain("init fallido");
    expect(state().isSimulating).toBe(false);
  });

  it("un startNewGame exitoso reemplaza la partida y descarta el avance en vuelo", async () => {
    let resolveStep: (payload: SimulationStatePayload) => void = () => undefined;
    const synthetic = createSyntheticClient();
    setSimulationClient({
      initWorld: synthetic.initWorld,
      stepMonths: () =>
        new Promise((resolve) => {
          resolveStep = resolve;
        }),
      loadSave: synthetic.loadSave,
      getSaveSnapshot: synthetic.getSaveSnapshot,
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    await state().startNewGame(NEW_GAME);
    const pending = state().advanceMonths(1);

    const replacement = createSyntheticClient(5);
    setSimulationClient(replacement);
    await state().startNewGame({
      playerCountryId: "MEX",
      mode: "sandbox",
      seed: "nueva",
    });
    expect(state().world?.tick).toBe(5);

    resolveStep(syntheticState(1));
    await pending;

    expect(state().world?.tick).toBe(5);
    expect(state().playerCountryId).toBe("MEX");
  });

  it("en dos startNewGame concurrentes prevalece la petición más reciente", async () => {
    let resolveFirst: (payload: SimulationStatePayload) => void = () => undefined;
    let resolveSecond: (payload: SimulationStatePayload) => void = () => undefined;
    let call = 0;
    setSimulationClient({
      initWorld: () =>
        new Promise((resolve) => {
          call += 1;
          if (call === 1) {
            resolveFirst = resolve;
          } else {
            resolveSecond = resolve;
          }
        }),
      stepMonths: async () => syntheticState(0),
      loadSave: async () => syntheticState(0),
      getSaveSnapshot: async () => ({
        world: syntheticState(0).world,
        history: {} as WorldHistorySeries,
        causalLog: [],
        rngState: {} as RngState,
      }),
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    const first = state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed: 1 });
    const second = state().startNewGame({ playerCountryId: "MEX", mode: "sandbox", seed: 2 });

    resolveFirst(syntheticState(1));
    await first;
    expect(state().playerCountryId).toBeNull();

    resolveSecond(syntheticState(2));
    await second;
    expect(state().playerCountryId).toBe("MEX");
    expect(state().world?.tick).toBe(2);
  });

  it("descarta una respuesta tardía de advanceMonths tras resetGame", async () => {
    const synthetic = createSyntheticClient();
    let resolvePending: (payload: SimulationStatePayload) => void = () => undefined;
    setSimulationClient({
      initWorld: synthetic.initWorld,
      stepMonths: () =>
        new Promise((resolve) => {
          resolvePending = resolve;
        }),
      loadSave: synthetic.loadSave,
      getSaveSnapshot: synthetic.getSaveSnapshot,
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    await state().startNewGame(NEW_GAME);
    const pending = state().advanceMonths(1);
    expect(state().isSimulating).toBe(true);

    state().resetGame();
    expect(state().screen).toBe("select_country");
    expect(state().world).toBeNull();

    resolvePending(syntheticState(1));
    await pending;

    expect(state().screen).toBe("select_country");
    expect(state().world).toBeNull();
    expect(state().isSimulating).toBe(false);
  });

  it.each(["RDM", "XXX"])(
    "rechaza loadFromSave con un país no jugable o inexistente (%s)",
    async (countryId) => {
      const loadSave = vi.fn(async () => syntheticState(0));
      setSimulationClient({
        initWorld: async () => syntheticState(0),
        stepMonths: async () => syntheticState(0),
        loadSave,
        getSaveSnapshot: async () => savePayloadWithCountries({ COL: { playable: true } }),
        dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
      });

      await state().loadFromSave(savePayloadWithCountries({ COL: { playable: true } }), {
        playerCountryId: countryId,
      });

      expect(state().error).toContain(countryId);
      expect(state().world).toBeNull();
      expect(state().screen).toBe("select_country");
      expect(loadSave).not.toHaveBeenCalled();
    },
  );

  it("acknowledgeMvpGoal permite seguir avanzando sin volver a pausar", async () => {
    const client = createSyntheticClient(MVP_GOAL_WEEKS - 1);
    setSimulationClient(client);
    await state().startNewGame(NEW_GAME);
    await state().advanceMonths(1);

    expect(state().world?.tick).toBe(MVP_GOAL_WEEKS);
    expect(state().mvpGoalReached).toBe(true);
    expect(state().mvpGoalAcknowledged).toBe(false);
    expect(state().isPlaying).toBe(false);

    state().acknowledgeMvpGoal();
    expect(state().mvpGoalAcknowledged).toBe(true);

    state().setPlaying(true);
    expect(state().isPlaying).toBe(true);

    await state().advanceMonths(1);
    expect(state().world?.tick).toBe(MVP_GOAL_WEEKS + 1);
    expect(state().mvpGoalReached).toBe(true);
    expect(state().isPlaying).toBe(true);
  });
});

describe("useSimulationClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [1, 1450],
    [2, 670],
    [3, 330],
    [4, 165],
    [5, 85],
  ] as const)("avanza al ritmo de %ix (%ims)", async (speed, interval) => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    state().setSpeed(speed);
    state().setPlaying(true);

    const { unmount } = renderHook(() => useSimulationClock());
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(interval);
      });
    }

    expect(client.stepCalls).toHaveLength(3);
    unmount();
  });

  it("no solapa avances mientras isSimulating está activo", async () => {
    const synthetic = createSyntheticClient();
    const stepCalls: StepMonthsPayload[] = [];
    let resolvePending: ((payload: SimulationStatePayload) => void) | null = null;
    let gated = true;
    let tick = 0;
    setSimulationClient({
      initWorld: synthetic.initWorld,
      stepMonths: (payload) => {
        stepCalls.push(payload);
        if (gated) {
          gated = false;
          return new Promise((resolve) => {
            resolvePending = resolve;
          });
        }
        tick += payload.count;
        return Promise.resolve(syntheticState(tick));
      },
      loadSave: synthetic.loadSave,
      getSaveSnapshot: synthetic.getSaveSnapshot,
      dispose: () => undefined,
    markInboxRead: async () => syntheticState(0),
    continueGame: async () => syntheticState(0),
    });

    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    state().setPlaying(true);
    const { unmount } = renderHook(() => useSimulationClock());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1450);
    });
    expect(stepCalls).toHaveLength(1);
    expect(state().isSimulating).toBe(true);

    expect(resolvePending).not.toBeNull();
    await act(async () => {
      tick = 1;
      resolvePending?.(syntheticState(tick));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(stepCalls).toHaveLength(1);
    expect(state().world?.tick).toBe(1);

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1450);
      });
    }
    expect(stepCalls.length).toBeGreaterThan(1);
    expect(state().world?.tick).toBeGreaterThan(1);
    unmount();
  });

  it("pausa al alcanzar la semana 480 y permite continuar en modo libre", async () => {
    const client = createSyntheticClient(MVP_GOAL_WEEKS - 1);
    setSimulationClient(client);
    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    expect(state().world?.tick).toBe(MVP_GOAL_WEEKS - 1);
    state().setPlaying(true);

    const { unmount } = renderHook(() => useSimulationClock());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1450);
    });

    expect(state().world?.tick).toBe(MVP_GOAL_WEEKS);
    expect(state().isPlaying).toBe(false);
    expect(state().mvpGoalReached).toBe(true);
    expect(state().mvpGoalAcknowledged).toBe(false);

    const callsAtPause = client.stepCalls.length;
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1450);
      });
    }
    expect(client.stepCalls).toHaveLength(callsAtPause);

    act(() => {
      state().setPlaying(true);
    });
    expect(state().mvpGoalAcknowledged).toBe(true);

    for (let i = 0; i < 2; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1450);
      });
    }
    expect(state().world?.tick).toBe(MVP_GOAL_WEEKS + 2);
    expect(state().isPlaying).toBe(true);
    expect(state().mvpGoalReached).toBe(true);
    unmount();
  });
});
