import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { SaveLoadModal } from "../src/components/modals/SaveLoadModal";
import {
  SAVE_VERSION,
  SaveGameSchema,
  createSaveGame,
  type SaveGame,
} from "../src/persistence/saveSchema";
import {
  AUTOSAVE_KEY,
  listAutosave,
  listSaveSlots,
  loadAutosave,
  loadFromSlot,
  parseSaveFile,
  saveAutosave,
  saveToSlot,
  serializeSave,
  slotKey,
} from "../src/persistence/storage";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient } from "../src/worker/simulationClient";
import type { SimulationSavePayload } from "../src/worker/protocol";

const state = () => useGameStore.getState();

async function startGame(seed = "determinismo-5-1"): Promise<void> {
  setSimulationClient(createSimulationClient({ inMemory: true }));
  await act(async () => {
    await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed });
  });
}

async function snapshot(): Promise<SimulationSavePayload> {
  const payload = await state().exportSaveSnapshot();
  if (!payload) {
    throw new Error("No se pudo exportar la partida de prueba.");
  }
  return payload;
}

function makeSave(payload: SimulationSavePayload): SaveGame {
  return createSaveGame(
    payload,
    {
      playerCountryId: "COL",
      seed: "determinismo-5-1",
      mode: payload.world.mode,
    },
    "2026-01-01T00:00:00.000Z",
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  act(() => {
    state().resetGame();
  });
  setSimulationClient(null);
  localStorage.clear();
});

describe("determinismo de guardado y carga", () => {
  it("conserva la semana en curso al serializar y reanudar la partida", async () => {
    await startGame("semanal-5-3");
    await act(async () => {
      await state().advanceMonths(1);
    });
    const saved = await snapshot();
    expect(saved.world.tick).toBe(1);
    const week = saved.world.week;
    expect([1, 2, 3, 4]).toContain(week);

    const parsed = parseSaveFile(serializeSave(makeSave(saved)));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.world.week).toBe(week);
    }

    const client = createSimulationClient({ inMemory: true });
    const loaded = await client.loadSave(saved);
    expect(loaded.world.tick).toBe(1);
    expect(loaded.world.week).toBe(week);
    client.dispose();
  });

  it("continúa desde el mes 24 y coincide con una corrida continua de 36 meses", async () => {
    await startGame();
    // Sin auto-pause: un evento pendiente bloquearía el avance continuo de 12 meses.
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(24);
    });
    expect(state().world?.tick).toBe(24);
    const saved = await snapshot();

    await act(async () => {
      await state().advanceMonths(12);
    });
    const continuousWorld = state().world;
    expect(continuousWorld?.tick).toBe(36);

    const cleanClient = createSimulationClient({ inMemory: true });
    const loaded = await cleanClient.loadSave(saved);
    expect(loaded.world.tick).toBe(24);

    const resumed = await cleanClient.stepMonths({
      count: 12,
      playerDecisions: { COL: {} },
    });
    expect(resumed.world.tick).toBe(36);
    expect(resumed.world).toEqual(continuousWorld);
    cleanClient.dispose();
  });
});

describe("SaveGameSchema", () => {
  it("serializa y deserializa v0.2.0 con dificultad, semana, seguridad, journal, crisis, eventos, buzón y gameStatus", async () => {
    await startGame("esquema-5-3");
    await act(async () => {
      await state().advanceMonths(1);
    });
    const save = makeSave(await snapshot());
    const country = save.world.countries.COL;
    if (!country) {
      throw new Error("Falta Colombia en la partida de prueba.");
    }

    expect(save.saveVersion).toBe("0.2.0");
    expect(SAVE_VERSION).toBe("0.2.0");
    expect(save.world.week).toBeGreaterThanOrEqual(1);
    expect(save.world.week).toBeLessThanOrEqual(4);
    expect(save.world.difficulty).toBe("standard");
    expect(country.security.securityIndex).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(country.structuralModifiers)).toBe(true);
    expect(country.structuralModifiers.length).toBeGreaterThan(0);
    expect(Array.isArray(country.journalEntries)).toBe(true);
    expect(country.journalEntries.length).toBeGreaterThan(0);
    expect(country.crises.debt.status).toBe("inactive");
    expect(Array.isArray(save.world.pendingEvents)).toBe(true);
    expect(Array.isArray(save.world.inbox)).toBe(true);
    expect(save.world.gameStatus.status).toBe("playing");

    const parsed = parseSaveFile(serializeSave(save));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toEqual(save);
    }
  });

  it("rechaza con un mensaje claro los guardados v0.1.0 y valida cada campo nuevo", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    const legacy = { ...save, saveVersion: "0.1.0" };

    expect(SaveGameSchema.safeParse(legacy).success).toBe(false);
    const parsed = parseSaveFile(JSON.stringify(legacy));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toMatch(/0\.1\.0/);
      expect(parsed.error).toMatch(/no son compatibles/i);
    }

    expect(SaveGameSchema.safeParse({ ...save, world: { ...save.world, week: 5 } }).success).toBe(
      false,
    );
    expect(
      SaveGameSchema.safeParse({ ...save, world: { ...save.world, difficulty: "imposible" } })
        .success,
    ).toBe(false);
    expect(
      SaveGameSchema.safeParse({
        ...save,
        world: {
          ...save.world,
          countries: {
            ...save.world.countries,
            COL: { ...save.world.countries.COL!, security: { securityIndex: 200 } },
          },
        },
      }).success,
    ).toBe(false);
    expect(
      SaveGameSchema.safeParse({
        ...save,
        world: {
          ...save.world,
          countries: {
            ...save.world.countries,
            COL: { ...save.world.countries.COL!, crises: {} },
          },
        },
      }).success,
    ).toBe(false);
    expect(
      SaveGameSchema.safeParse({
        ...save,
        world: {
          ...save.world,
          countries: {
            ...save.world.countries,
            COL: { ...save.world.countries.COL!, structuralModifiers: "no" },
          },
        },
      }).success,
    ).toBe(false);
    expect(
      SaveGameSchema.safeParse({
        ...save,
        world: {
          ...save.world,
          countries: {
            ...save.world.countries,
            COL: { ...save.world.countries.COL!, journalEntries: {} },
          },
        },
      }).success,
    ).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, world: { ...save.world, pendingEvents: {} } }).success).toBe(
      false,
    );
    expect(SaveGameSchema.safeParse({ ...save, world: { ...save.world, inbox: {} } }).success).toBe(
      false,
    );
    expect(SaveGameSchema.safeParse({ ...save, world: { ...save.world, gameStatus: {} } }).success).toBe(
      false,
    );
  });

  it("acepta un guardado válido y rechaza versiones, campos y estructuras inválidas", async () => {
    await startGame();
    const save = makeSave(await snapshot());

    expect(SaveGameSchema.safeParse(save).success).toBe(true);
    expect(save.saveVersion).toBe(SAVE_VERSION);

    expect(SaveGameSchema.safeParse({ ...save, saveVersion: "9.9.9" }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, savedAt: "" }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, playerCountryId: "" }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, mode: "otro" }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, world: {} }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, history: {} }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, causalLog: "no" }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, rngState: { i: 0, j: 0, S: [] } }).success).toBe(false);
    expect(SaveGameSchema.safeParse({ saveVersion: SAVE_VERSION }).success).toBe(false);

    expect(
      SaveGameSchema.safeParse({
        ...save,
        history: { ...save.history, ticks: save.history.ticks.slice(0, -1) },
      }).success,
    ).toBe(false);
  });

  it("rechaza NaN e Infinity en el histórico y países no jugables", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    const series = save.history.countries.COL!;
    const withGdp = (value: number): SaveGame => ({
      ...save,
      history: {
        ...save.history,
        countries: {
          ...save.history.countries,
          COL: { ...series, gdp: [value, ...series.gdp.slice(1)] },
        },
      },
    });

    expect(SaveGameSchema.safeParse(withGdp(Number.NaN)).success).toBe(false);
    expect(SaveGameSchema.safeParse(withGdp(Number.POSITIVE_INFINITY)).success).toBe(false);
    expect(SaveGameSchema.safeParse({ ...save, playerCountryId: "RDM" }).success).toBe(false);
  });
});

describe("almacenamiento local", () => {
  it("guarda y carga espacios manuales con metadatos y autoguardado", async () => {
    await startGame();
    await act(async () => {
      await state().advanceMonths(3);
    });
    const save = makeSave(await snapshot());

    expect(saveToSlot(2, save).ok).toBe(true);
    const slots = listSaveSlots();
    expect(slots).toHaveLength(3);
    expect(slots[0]?.meta).toBeNull();
    expect(slots[1]?.meta).toMatchObject({
      tick: 3,
      mode: "sandbox",
      playerCountryId: "COL",
      savedAt: save.savedAt,
    });

    const loaded = loadFromSlot(2);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.value).toEqual(save);
    }

    expect(listAutosave()).toBeNull();
    expect(saveAutosave(save).ok).toBe(true);
    expect(listAutosave()?.tick).toBe(3);
    const auto = loadAutosave();
    expect(auto.ok).toBe(true);
    if (auto.ok) {
      expect(auto.value.world.tick).toBe(3);
    }
  });

  it("captura QuotaExceededError sin lanzar excepciones", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("lleno", "QuotaExceededError");
    });

    const result = saveToSlot(1, save);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/lleno/);
    }
  });

  it("serializa, exporta y parsea archivos JSON; rechaza JSON malformado o incompatible", async () => {
    await startGame();
    const save = makeSave(await snapshot());

    const text = serializeSave(save);
    const parsed = parseSaveFile(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value).toEqual(save);
    }

    const malformed = parseSaveFile("{ esto no es json");
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) {
      expect(malformed.error).toMatch(/malformado/);
    }

    const incompatible = parseSaveFile(JSON.stringify({ ...save, saveVersion: "0.0.1" }));
    expect(incompatible.ok).toBe(false);
    if (!incompatible.ok) {
      expect(incompatible.error).toMatch(/versión/i);
    }

    const corrupt = parseSaveFile(JSON.stringify({ ...save, world: { tick: 3 } }));
    expect(corrupt.ok).toBe(false);

    const before = state().world;
    expect(parseSaveFile("{").ok).toBe(false);
    expect(state().world).toBe(before);
    expect(state().screen).toBe("dashboard");
  });
});

describe("validación de guardados corruptos", () => {
  it("rechaza world.global vacío o no finito en el archivo y en el cliente", async () => {
    await startGame();
    const valid = makeSave(await snapshot());
    const baseGlobal = valid.world.global;
    const corruptGlobals: Record<string, unknown>[] = [
      {},
      { ...baseGlobal, worldGdpBillionsUsd: Number.NaN },
      { ...baseGlobal, globalOilPriceIndex: Number.POSITIVE_INFINITY },
    ];

    const client = createSimulationClient({ inMemory: true });
    await client.initWorld({ playerCountryId: "COL", mode: "sandbox", seed: "determinismo-5-1" });
    await client.stepMonths({ count: 3 });

    for (const global of corruptGlobals) {
      const corrupt = { ...valid, world: { ...valid.world, global } } as unknown as SaveGame;
      expect(SaveGameSchema.safeParse(corrupt).success).toBe(false);
      expect(parseSaveFile(JSON.stringify(corrupt)).ok).toBe(false);

      await expect(
        client.loadSave(corrupt as unknown as SimulationSavePayload),
      ).rejects.toMatchObject({ code: "LOAD_FAILED" });
      // La sesión activa no se reemplaza cuando el guardado es inválido.
      expect((await client.getSaveSnapshot()).world.tick).toBe(3);
    }
    client.dispose();
  });

  it("rechaza un causalLog incompleto y acepta informes genuinos del motor", async () => {
    await startGame();
    await act(async () => {
      await state().advanceMonths(3);
    });
    const valid = makeSave(await snapshot());
    expect(valid.causalLog).toHaveLength(3);
    expect(SaveGameSchema.safeParse(valid).success).toBe(true);
    expect(parseSaveFile(JSON.stringify(valid)).ok).toBe(true);

    const corrupt = { ...valid, causalLog: [{ tick: 0 }] } as unknown as SaveGame;
    expect(SaveGameSchema.safeParse(corrupt).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(corrupt)).ok).toBe(false);

    const client = createSimulationClient({ inMemory: true });
    await client.initWorld({ playerCountryId: "COL", mode: "sandbox", seed: "determinismo-5-1" });
    await client.stepMonths({ count: 5 });

    await expect(
      client.loadSave(corrupt as unknown as SimulationSavePayload),
    ).rejects.toMatchObject({ code: "LOAD_FAILED" });
    expect((await client.getSaveSnapshot()).world.tick).toBe(5);

    // Un guardado genuino pasa por ambos límites y restaura el último informe.
    const loaded = await client.loadSave(valid as unknown as SimulationSavePayload);
    expect(loaded.world.tick).toBe(3);
    expect(loaded.lastReport?.tick).toBe(2);
    client.dispose();
  });

  it("rechaza un world v0.1.0 sin los campos obligatorios de v0.2.0", async () => {
    await startGame();
    const valid = makeSave(await snapshot());
    const { week: _week, gameStatus: _gameStatus, ...worldSinV2 } = valid.world;
    const country = valid.world.countries.COL;
    if (!country) {
      throw new Error("País COL ausente en el guardado de prueba.");
    }
    const {
      security: _security,
      crises: _crises,
      structuralModifiers: _modifiers,
      journalEntries: _journal,
      ...countrySinV2
    } = country;
    const corrupt = {
      ...valid,
      world: {
        ...worldSinV2,
        countries: { ...valid.world.countries, COL: countrySinV2 },
      },
    } as unknown as SaveGame;

    const client = createSimulationClient({ inMemory: true });
    await client.initWorld({ playerCountryId: "COL", mode: "sandbox", seed: "determinismo-5-1" });
    await client.stepMonths({ count: 3 });

    await expect(
      client.loadSave(corrupt as unknown as SimulationSavePayload),
    ).rejects.toMatchObject({ code: "LOAD_FAILED" });
    expect((await client.getSaveSnapshot()).world.tick).toBe(3);
    client.dispose();
  });
});

describe("SaveLoadModal", () => {
  it("guarda en un espacio y lo vuelve a cargar", async () => {
    await startGame();
    // Sin auto-pause: un evento pendiente bloquearía el avance hasta el mes 6.
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(3);
    });
    const onClose = vi.fn();
    render(createElement(SaveLoadModal, { mode: "save", onClose }));

    fireEvent.click(
      screen.getAllByRole("button", { name: "Guardar" })[0]!,
    );
    await waitFor(() => {
      expect(localStorage.getItem(slotKey(1))).not.toBeNull();
    });

    await act(async () => {
      await state().advanceMonths(3);
    });
    expect(state().world?.tick).toBe(6);

    fireEvent.click(screen.getAllByRole("button", { name: "Cargar" })[0]!);
    await waitFor(() => {
      expect(state().world?.tick).toBe(3);
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("muestra un error controlado al importar JSON malformado sin cambiar la partida", async () => {
    await startGame();
    await act(async () => {
      await state().advanceMonths(3);
    });
    const onClose = vi.fn();
    render(createElement(SaveLoadModal, { mode: "load", onClose }));

    const input = screen.getByTestId("save-load-file-input");
    const file = new File(["{ roto"], "partida.json", { type: "application/json" });
    fireEvent.change(input, { target: { files: [file] } });

    await screen.findByText(/JSON está malformado/);
    expect(state().world?.tick).toBe(3);
    expect(state().screen).toBe("dashboard");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("el autoguardado de App se escribe al cerrar el trimestre", async () => {
    await startGame();
    render(createElement(App));

    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(localStorage.getItem(AUTOSAVE_KEY)).not.toBeNull();
    });
    expect(listAutosave()?.tick).toBe(3);
  });

  it("autoguarda al cruzar un trimestre con avances de 1 y 3 meses", async () => {
    await startGame();
    // Sin auto-pause: un evento pendiente bloquearía el avance de 3 meses.
    act(() => state().setAutoPauseOnEvent(false));
    render(createElement(App));

    await act(async () => {
      await state().advanceMonths(1);
    });
    expect(listAutosave()).toBeNull();

    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(listAutosave()?.tick).toBe(4);
    });
  });

  it("cargar una partida en un mes mayor no sobrescribe el autoguardado", async () => {
    await startGame();
    render(createElement(App));
    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(() => {
      expect(localStorage.getItem(AUTOSAVE_KEY)).not.toBeNull();
    });
    const previous = localStorage.getItem(AUTOSAVE_KEY);

    const other = createSimulationClient({ inMemory: true });
    await other.initWorld({ playerCountryId: "COL", mode: "sandbox", seed: "determinismo-5-1" });
    await other.stepMonths({ count: 24, playerDecisions: { COL: {} } });
    const save24 = makeSave(await other.getSaveSnapshot());
    other.dispose();

    await act(async () => {
      await state().loadFromSave(save24, {
        playerCountryId: "COL",
        seed: "determinismo-5-1",
      });
    });
    expect(state().world?.tick).toBe(24);
    expect(localStorage.getItem(AUTOSAVE_KEY)).toBe(previous);
  });
});
