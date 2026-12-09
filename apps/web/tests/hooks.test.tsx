import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RngState, WorldHistorySeries, WorldMonthlyReport, WorldState } from "@victoria/engine";
import { useAutosave } from "../src/hooks/useAutosave";
import { useSimulationClock } from "../src/hooks/useSimulationClock";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import type { SimulationClient } from "../src/worker/simulationClient";
import type {
  SimulationSavePayload,
  SimulationStatePayload,
  StepMonthsPayload,
} from "../src/worker/protocol";

const state = () => useGameStore.getState();

const NEW_GAME = { playerCountryId: "COL", mode: "sandbox", seed: "prueba" } as const;

function syntheticState(tick: number): SimulationStatePayload {
  return {
    world: { tick, mode: "sandbox" } as WorldState,
    history: {} as WorldHistorySeries,
    lastReport: null,
    causalLog: [] as WorldMonthlyReport[],
  };
}

function createSyntheticClient(): SimulationClient & { stepCalls: StepMonthsPayload[] } {
  let tick = 0;
  const stepCalls: StepMonthsPayload[] = [];
  return {
    stepCalls,
    initWorld: async () => syntheticState(tick),
    stepMonths: async (payload) => {
      stepCalls.push(payload);
      tick += payload.count;
      return syntheticState(tick);
    },
    loadSave: async (payload) => ({
      world: payload.world,
      history: payload.history,
      lastReport: null,
      causalLog: payload.causalLog,
    }),
    getSaveSnapshot: async (): Promise<SimulationSavePayload> => ({
      world: syntheticState(tick).world,
      history: {} as WorldHistorySeries,
      causalLog: [],
      rngState: { i: 0, j: 0, S: [] } as unknown as RngState,
    }),
    dispose: () => undefined,
    markInboxRead: async () => syntheticState(tick),
    continueGame: async () => syntheticState(tick),
  };
}

beforeEach(() => {
  state().resetGame();
  setSimulationClient(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  state().resetGame();
  setSimulationClient(null);
});

describe("useSimulationClock", () => {
  it("no avanza si la partida se pausa antes de que corra el intervalo", async () => {
    const intervalSpy = vi.spyOn(globalThis, "setInterval");
    const client = createSyntheticClient();
    setSimulationClient(client);
    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    act(() => {
      state().setPlaying(true);
    });

    const { unmount } = renderHook(() => useSimulationClock());
    const callback = intervalSpy.mock.calls[0]?.[0];
    if (!callback) {
      throw new Error("useSimulationClock no programó el intervalo");
    }

    act(() => {
      state().setPlaying(false);
    });
    await act(async () => {
      (callback as () => void)();
      await Promise.resolve();
    });

    expect(client.stepCalls).toHaveLength(0);
    unmount();
  });
});

describe("useAutosave", () => {
  it("muestra un aviso si el almacenamiento rechaza el autoguardado", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("lleno", "QuotaExceededError");
    });
    const client = createSyntheticClient();
    setSimulationClient(client);

    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    renderHook(() => useAutosave());

    await act(async () => {
      await state().advanceMonths(3);
    });

    await waitFor(() => {
      expect(state().error).toContain("almacenamiento del navegador está lleno");
    });
  });
});
