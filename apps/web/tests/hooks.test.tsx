import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RngState, WorldHistorySeries, WorldMonthlyReport, WorldState } from "@victoria/engine";
import { useAutosave } from "../src/hooks/useAutosave";
import { SIMULATION_INTERVAL_MS, useSimulationClock } from "../src/hooks/useSimulationClock";
import { AUTOSAVE_KEY, defaultSaveAdapter } from "../src/persistence/storage";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import type { SimulationClient } from "../src/worker/simulationClient";
import type {
  SimulationSavePayload,
  SimulationStatePayload,
  StepMonthsPayload,
} from "../src/worker/protocol";

const state = () => useGameStore.getState();

const NEW_GAME = { playerCountryId: "COL", mode: "sandbox", seed: "prueba" } as const;

function syntheticHistory(tick: number): WorldHistorySeries {
  const series = {
    gdp: [],
    inflation: [],
    unemployment: [],
    informality: [],
    debtToGdp: [],
    bondYield: [],
    energyInfra: [],
    transportInfra: [],
    telecomInfra: [],
    investmentClimate: [],
    approval: [],
    stability: [],
    sectorGdp: {
      agriculture: [],
      oilAndMining: [],
      industry: [],
      services: [],
      technology: [],
    },
  };
  const ticks = [tick];
  const dates = ["2022-01-S1"];
  return {
    ticks,
    dates,
    global: {
      worldGdp: [],
      worldInflation: [],
      worldTrade: [],
      oilPriceIndex: [],
      riskFreeRate: [],
    },
    countries: { COL: { ticks, dates, ...series } },
  };
}

function syntheticState(tick: number): SimulationStatePayload {
  return {
    world: { tick, mode: "sandbox" } as WorldState,
    history: syntheticHistory(tick),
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
      history: syntheticHistory(tick),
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
  it("calibra las velocidades 1x–5x del reloj", () => {
    expect(SIMULATION_INTERVAL_MS).toEqual({ 1: 1450, 2: 670, 3: 330, 4: 165, 5: 85 });
  });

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
      expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");
    });
  });

  it("no repite el aviso mientras los autoguardados sigan fallando", async () => {
    const failStorage = () =>
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("lleno", "QuotaExceededError");
      });
    let spy = failStorage();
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
      expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");
    });

    // El usuario descarta el aviso: un fallo nuevo no debe volver a mostrarlo.
    act(() => {
      state().dismissAutosaveError();
    });
    await act(async () => {
      await state().advanceMonths(1);
      await state().advanceMonths(2);
      await Promise.resolve();
    });
    expect(state().autosaveError).toBeNull();

    // Un guardado correcto limpia el estado de fallo: el siguiente error sí avisa.
    spy.mockRestore();
    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(localStorage.getItem(AUTOSAVE_KEY)).not.toBeNull();
    });

    spy = failStorage();
    await act(async () => {
      await state().advanceMonths(4);
    });
    await waitFor(() => {
      expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");
    });
    spy.mockRestore();
  });

  it("mantiene visible el aviso de autoguardado tras avanzar ticks hasta descartarlo o guardar con éxito", async () => {
    let spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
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
      expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");
    });

    // `advanceMonths` limpia `error`, pero el aviso de autoguardado debe persistir.
    await act(async () => {
      await state().advanceMonths(1);
    });
    expect(state().error).toBeNull();
    expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");

    await act(async () => {
      await state().advanceMonths(2);
    });
    expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");

    act(() => {
      state().dismissAutosaveError();
    });
    expect(state().autosaveError).toBeNull();

    // Un autoguardado exitoso también limpia el aviso y rearma el aviso siguiente.
    spy.mockRestore();
    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(localStorage.getItem(AUTOSAVE_KEY)).not.toBeNull();
    });
    expect(state().autosaveError).toBeNull();

    spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("lleno", "QuotaExceededError");
    });
    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");
    });
    spy.mockRestore();
  });

  it("reinicia la supresión de fallos al iniciar una nueva partida", async () => {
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
      expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");
    });

    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    expect(state().autosaveError).toBeNull();

    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(state().autosaveError).toContain("almacenamiento del navegador está lleno");
    });
  });

  it("procesa un autoguardado fallido que termina después del siguiente avance", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    renderHook(() => useAutosave());

    let resolveSave!: (result: Awaited<ReturnType<typeof defaultSaveAdapter.saveAutosave>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof defaultSaveAdapter.saveAutosave>>>(
      (resolve) => {
        resolveSave = resolve;
      },
    );
    const saveSpy = vi.spyOn(defaultSaveAdapter, "saveAutosave").mockReturnValueOnce(pending);

    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      await state().advanceMonths(1);
      resolveSave({ ok: false, error: "fallo diferido" });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(state().autosaveError).toBe("fallo diferido");
    });
  });

  it("procesa un autoguardado exitoso que termina después del siguiente avance", async () => {
    const client = createSyntheticClient();
    setSimulationClient(client);
    await act(async () => {
      await state().startNewGame(NEW_GAME);
    });
    renderHook(() => useAutosave());

    const saveSpy = vi
      .spyOn(defaultSaveAdapter, "saveAutosave")
      .mockResolvedValueOnce({ ok: false, error: "fallo inicial" });
    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(state().autosaveError).toBe("fallo inicial");
    });

    let resolveSave!: (result: Awaited<ReturnType<typeof defaultSaveAdapter.saveAutosave>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof defaultSaveAdapter.saveAutosave>>>(
      (resolve) => {
        resolveSave = resolve;
      },
    );
    saveSpy.mockReturnValueOnce(pending);
    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      await state().advanceMonths(1);
      resolveSave({ ok: true, value: undefined });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(state().autosaveError).toBeNull();
    });

    // El éxito también rearma `failedRef`: el siguiente fallo vuelve a avisar.
    saveSpy.mockResolvedValueOnce({ ok: false, error: "fallo posterior" });
    await act(async () => {
      await state().advanceMonths(2);
    });
    await waitFor(() => {
      expect(state().autosaveError).toBe("fallo posterior");
    });
  });
});
