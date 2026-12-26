import { afterEach, describe, expect, it } from "vitest";
import { createDefaultMinistersPool, createDefaultReformCatalog } from "@victoria/engine";
import {
  SimulationClientError,
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";
import type { SimulationRequest } from "../src/worker/protocol";

const SEED = "victoria-fase-3";
const PLAYER = "ARG";

let clients: SimulationClient[] = [];

function makeClient(): SimulationClient {
  const client = createSimulationClient({ inMemory: true });
  clients.push(client);
  return client;
}

afterEach(() => {
  for (const client of clients) {
    client.dispose();
  }
  clients = [];
});

async function expectError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

/** Worker falso: permite emitir eventos de error y observar el ciclo de vida. */
class FakeWorker {
  terminated = false;
  readonly requests: SimulationRequest[] = [];
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  postMessage(request: SimulationRequest): void {
    this.requests.push(request);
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

/** Falla al enviar la primera petición para probar la limpieza del pendiente. */
class ThrowingWorker extends FakeWorker {
  attempts = 0;

  override postMessage(request: SimulationRequest): void {
    this.attempts += 1;
    if (this.attempts === 1) {
      throw new Error("postMessage roto");
    }
    super.postMessage(request);
  }
}

describe("protocolo de simulación y cliente", () => {
  it("completa INIT_WORLD → STEP_MONTHS → GET_SAVE_SNAPSHOT → LOAD_SAVE", async () => {
    const client = makeClient();

    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    expect(initial.world.tick).toBe(0);
    expect(initial.world.mode).toBe("sandbox");
    expect(initial.history.ticks).toEqual([0]);
    expect(initial.lastReport).toBeNull();
    expect(initial.causalLog).toEqual([]);

    const stepped = await client.stepMonths({ count: 3 });
    expect(stepped.world.tick).toBe(3);
    expect(stepped.history.ticks).toEqual([0, 1, 2, 3]);
    expect(stepped.history.dates).toHaveLength(4);
    expect(stepped.causalLog).toHaveLength(3);
    expect(stepped.lastReport).toBe(stepped.causalLog.at(-1));

    const snapshot = await client.getSaveSnapshot();
    expect(snapshot.world).toEqual(stepped.world);
    expect(snapshot.history).toEqual(stepped.history);
    expect(snapshot.causalLog).toEqual(stepped.causalLog);
    expect(snapshot.rngState.S).toHaveLength(256);

    const loaded = await client.loadSave(snapshot);
    expect(loaded.world).toEqual(stepped.world);
    expect(loaded.history).toEqual(stepped.history);
    expect(loaded.lastReport).toEqual(stepped.lastReport);
    expect(loaded.causalLog).toEqual(stepped.causalLog);
  });

  it("reanuda con determinismo exacto desde un guardado", async () => {
    const reference = makeClient();
    await reference.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    await reference.stepMonths({ count: 14 });
    const referenceFinal = await reference.stepMonths({ count: 5 });

    const checkpoint = makeClient();
    await checkpoint.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    await checkpoint.stepMonths({ count: 14 });
    const snapshot = await checkpoint.getSaveSnapshot();

    const resumed = makeClient();
    await resumed.loadSave(snapshot);
    const resumedFinal = await resumed.stepMonths({ count: 5 });

    expect(resumedFinal.world).toEqual(referenceFinal.world);
    expect(resumedFinal.history).toEqual(referenceFinal.history);
    expect(resumedFinal.lastReport).toEqual(referenceFinal.lastReport);
    expect(resumedFinal.causalLog).toEqual(referenceFinal.causalLog);
  });

  it("conserva solo los últimos 12 informes en el causalLog", async () => {
    const client = makeClient();
    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });

    const state = await client.stepMonths({ count: 14 });

    expect(state.causalLog).toHaveLength(12);
    expect(state.causalLog.map((report) => report.tick)).toEqual([
      2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    ]);
    expect(state.lastReport?.tick).toBe(13);
  });

  it("aplica las decisiones del jugador y las registra en el informe", async () => {
    const client = makeClient();
    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });

    const state = await client.stepMonths({
      count: 1,
      playerDecisions: { [PLAYER]: { centralBankRate: 0.42 } },
    });

    expect(state.lastReport?.aiActions[PLAYER]).toEqual({
      applied: false,
      decisions: { centralBankRate: 0.42 },
      reasons: ["Decisión del jugador"],
    });
  });

  it("aplica el parche de política solo en el primer mes de un avance múltiple", async () => {
    const batched = makeClient();
    await batched.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const batchedState = await batched.stepMonths({
      count: 3,
      playerDecisions: { [PLAYER]: { budgetPctGdp: { infrastructure: 0.7 } } },
    });

    const sequential = makeClient();
    await sequential.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    await sequential.stepMonths({
      count: 1,
      playerDecisions: { [PLAYER]: { budgetPctGdp: { infrastructure: 0.7 } } },
    });
    await sequential.stepMonths({ count: 1, playerDecisions: { [PLAYER]: {} } });
    const sequentialState = await sequential.stepMonths({
      count: 1,
      playerDecisions: { [PLAYER]: {} },
    });

    expect(batchedState.world).toEqual(sequentialState.world);
    expect(batchedState.history).toEqual(sequentialState.history);
    expect(batchedState.causalLog).toEqual(sequentialState.causalLog);

    for (const report of batchedState.causalLog.slice(1)) {
      expect(report?.aiActions[PLAYER]).toEqual({
        applied: false,
        decisions: {},
        reasons: ["Decisión del jugador"],
      });
    }
  });

  it("usa la dificultad estándar por defecto y respeta la elegida", async () => {
    const defaultClient = makeClient();
    const initial = await defaultClient.initWorld({
      seed: SEED,
      mode: "sandbox",
      playerCountryId: PLAYER,
    });
    expect(initial.world.difficulty).toBe("standard");

    const hardClient = makeClient();
    const hard = await hardClient.initWorld({
      seed: SEED,
      mode: "sandbox",
      playerCountryId: PLAYER,
      difficulty: "hard",
    });
    expect(hard.world.difficulty).toBe("hard");
  });

  it("rechaza una dificultad desconocida", async () => {
    const client = makeClient();
    await expectError(
      client.initWorld({
        seed: SEED,
        mode: "sandbox",
        playerCountryId: PLAYER,
        difficulty: "imposible" as never,
      }),
      "INVALID_REQUEST",
    );
  });

  it("dispara eventos solo en modo histórico", async () => {
    const historical = makeClient();
    await historical.initWorld({
      seed: SEED,
      mode: "historical_2022",
      playerCountryId: PLAYER,
    });
    const baseSnapshot = await historical.getSaveSnapshot();
    await historical.loadSave({
      ...baseSnapshot,
      world: { ...baseSnapshot.world, year: 2022, month: 1, week: 1 },
    });
    const historicalState = await historical.stepMonths({ count: 5 });

    const sandbox = makeClient();
    await sandbox.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const sandboxBase = await sandbox.getSaveSnapshot();
    await sandbox.loadSave({
      ...sandboxBase,
      world: { ...sandboxBase.world, year: 2022, month: 1, week: 1 },
    });
    const sandboxState = await sandbox.stepMonths({ count: 5 });

    expect(historicalState.world.triggeredEvents.length).toBeGreaterThan(0);
    expect(historicalState.lastReport?.eventsTriggered.length).toBeGreaterThan(0);
    expect(sandboxState.world.triggeredEvents).toEqual([]);
    expect(sandboxState.lastReport?.eventsTriggered).toEqual([]);
  });

  it("devuelve errores controlados sin corromper el estado activo", async () => {
    const client = makeClient();

    await expectError(client.stepMonths({ count: 1 }), "NOT_INITIALIZED");
    await expectError(
      client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: "RDM" }),
      "INVALID_REQUEST",
    );

    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    await expectError(client.stepMonths({ count: 0 }), "INVALID_REQUEST");
    await expectError(client.stepMonths({ count: -2 }), "INVALID_REQUEST");

    const snapshot = await client.getSaveSnapshot();
    const invalidSave = { ...snapshot, rngState: { ...snapshot.rngState, S: [] } };
    await expectError(client.loadSave(invalidSave), "LOAD_FAILED");

    const recovered = await client.stepMonths({ count: 1 });
    expect(recovered.world.tick).toBe(1);
    expect(recovered.causalLog).toHaveLength(1);

    const reference = makeClient();
    await reference.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const referenceState = await reference.stepMonths({ count: 1 });
    expect(recovered.world).toEqual(referenceState.world);
    expect(recovered.history).toEqual(referenceState.history);
  });

  it("rechaza un guardado con historial por país incompleto", async () => {
    const client = makeClient();
    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    await client.stepMonths({ count: 1 });
    const before = await client.getSaveSnapshot();

    await expectError(
      client.loadSave({ ...before, history: { ...before.history, countries: {} } }),
      "LOAD_FAILED",
    );

    const after = await client.getSaveSnapshot();
    expect(after.world).toEqual(before.world);
    expect(after.history).toEqual(before.history);
    expect(after.causalLog).toEqual(before.causalLog);

    const recovered = await client.stepMonths({ count: 1 });
    expect(recovered.world.tick).toBe(2);
  });

  it("rechaza peticiones tras dispose", async () => {
    const client = makeClient();
    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    client.dispose();
    clients = clients.filter((candidate) => candidate !== client);

    await expect(client.stepMonths({ count: 1 })).rejects.toBeInstanceOf(SimulationClientError);
    await expect(client.getSaveSnapshot()).rejects.toMatchObject({ code: "DISPOSED" });
  });

  it("retira el cliente y rechaza de inmediato cuando el worker falla", async () => {
    const worker = new FakeWorker();
    const client = createSimulationClient({
      inMemory: false,
      workerFactory: () => worker as unknown as Worker,
    });
    clients.push(client);

    const pending = client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    expect(worker.requests).toHaveLength(1);

    worker.emit("error", { message: "worker caído" });

    await expect(pending).rejects.toMatchObject({
      code: "INTERNAL",
      message: "worker caído",
      fatal: true,
    });
    expect(worker.terminated).toBe(true);

    await expect(client.stepMonths({ count: 1 })).rejects.toMatchObject({
      code: "INTERNAL",
      fatal: true,
    });
    expect(worker.requests).toHaveLength(1);
  });

  it("elimina el pendiente si transport.send lanza de forma síncrona", async () => {
    const worker = new ThrowingWorker();
    const client = createSimulationClient({
      inMemory: false,
      workerFactory: () => worker as unknown as Worker,
    });
    clients.push(client);

    await expect(
      client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER }),
    ).rejects.toMatchObject({
      code: "INTERNAL",
      message: "postMessage roto",
      fatal: false,
    });

    const second = client.stepMonths({ count: 1 });
    // Si el pendiente de req_1 no se hubiera borrado, esta respuesta lo
    // consumiría y la segunda petición quedaría colgada.
    worker.emit("message", {
      data: { type: "STATE_UPDATED", requestId: "req_1", payload: {} },
    });

    await expect(second).rejects.toMatchObject({ code: "INTERNAL" });
    expect(worker.attempts).toBe(2);
  });

  it("aplica acciones de gabinete y legislativas mediante comandos dedicados", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const pool = createDefaultMinistersPool();
    const minister = pool.find((candidate) => candidate.ministry === "central_bank");
    if (!minister) throw new Error("Ministro de banco central ausente");
    if (!client.applyCabinetAction || !client.applyLegislativeAction) {
      throw new Error("El cliente debe soportar acciones de Fase 4");
    }

    const appointed = await client.applyCabinetAction({
      action: { type: "appoint_minister", ministry: "central_bank", ministerId: minister.id },
    });
    expect(appointed.world.cabinet?.[PLAYER]?.central_bank?.minister.id).toBe(minister.id);
    const delegated = await client.applyCabinetAction({
      action: { type: "set_delegated", ministry: "central_bank", delegated: true },
    });
    expect(delegated.world.cabinet?.[PLAYER]?.central_bank?.delegated).toBe(true);

    const parliament = initial.world.parliament?.[PLAYER];
    if (!parliament) throw new Error("Parlamento inicial ausente");
    const law = Object.values(createDefaultReformCatalog()).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("Ley alternativa ausente");
    const withBill = await client.applyLegislativeAction({
      action: { type: "propose_law", lawId: law.id },
    });
    expect(withBill.world.activeBill?.[PLAYER]?.lawId).toBe(law.id);
  });

  it("rechaza acciones malformadas sin mutar el mundo ni el estado del RNG", async () => {
    const client = makeClient();
    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    await client.stepMonths({ count: 1 });
    const before = await client.getSaveSnapshot();

    await expectError(
      client.stepMonths({
        count: 1,
        playerDecisions: { [PLAYER]: { cabinetActions: [null] } } as never,
      }),
      "INVALID_REQUEST",
    );
    await expectError(
      client.stepMonths({
        count: 1,
        playerDecisions: {
          [PLAYER]: { legislativeActions: [{ type: "offer_concession" }] },
        } as never,
      }),
      "INVALID_REQUEST",
    );

    const after = await client.getSaveSnapshot();
    expect(after.world).toEqual(before.world);
    expect(after.rngState).toEqual(before.rngState);
    const recovered = await client.stepMonths({ count: 1 });
    expect(recovered.world.tick).toBe(2);
  });

  it("reemplaza el temporizador al renovar una concesión", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const parliament = initial.world.parliament?.[PLAYER];
    if (!parliament || parliament.factions.length === 0) {
      throw new Error("Parlamento inicial ausente");
    }
    const law = Object.values(createDefaultReformCatalog()).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("Ley alternativa ausente");
    const factionId = parliament.factions[0]!.id;
    const modifierId = `concession:${factionId}`;
    if (!client.applyLegislativeAction) {
      throw new Error("El cliente debe soportar acciones de Fase 4");
    }
    await client.applyLegislativeAction({ action: { type: "propose_law", lawId: law.id } });
    const granted = await client.applyLegislativeAction({
      action: { type: "offer_concession", factionId },
    });
    const firstTimers = granted.world.activeTemporaryModifiers.filter(
      (modifier) => modifier.countryId === PLAYER && modifier.modifierId === modifierId,
    );
    expect(firstTimers).toHaveLength(1);
    expect(firstTimers[0]?.expiresTick).toBe(24);

    await client.stepMonths({ count: 1 });
    const snapshot = structuredClone(await client.getSaveSnapshot());
    const bill = snapshot.world.activeBill?.[PLAYER];
    if (!bill) throw new Error("Proyecto ausente tras avanzar un mes");
    bill.concessionsApplied = [];
    await client.loadSave(snapshot);

    const renewed = await client.applyLegislativeAction({
      action: { type: "offer_concession", factionId },
    });
    const timers = renewed.world.activeTemporaryModifiers.filter(
      (modifier) => modifier.countryId === PLAYER && modifier.modifierId === modifierId,
    );
    expect(timers).toHaveLength(1);
    expect(timers[0]?.expiresTick).toBe(25);
  });
});
