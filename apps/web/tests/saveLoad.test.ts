import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyActiveLawModifiers,
  createDefaultReformCatalog,
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createResourceEndowmentMap,
  type ActiveBill,
} from "@victoria/engine";
import { getCountryProfile } from "../src/lib/countryCatalog";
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
  createDefaultSaveAdapter,
  defaultSaveAdapter,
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
import { IndexedDbSaveAdapter } from "../src/persistence/indexedDbAdapter";
import { LocalStorageAdapter } from "../src/persistence/storageAdapter";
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

function expectEquivalentSave(actual: SaveGame, expected: SaveGame): void {
  expect(actual.world).toEqual(expected.world);
  expect(actual.rngState).toEqual(expected.rngState);
  expect(serializeSave(actual)).toBe(serializeSave(expected));
}

async function clearDefaultSaves(): Promise<void> {
  await defaultSaveAdapter.deleteAutosave();
  for (let slot = 1; slot <= 3; slot += 1) {
    await defaultSaveAdapter.deleteSlot(slot);
  }
}

beforeEach(async () => {
  localStorage.clear();
  await clearDefaultSaves();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  act(() => {
    state().resetGame();
  });
  setSimulationClient(null);
  localStorage.clear();
  await clearDefaultSaves();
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

  it("comprime el guardado de la semana 120 por debajo de 350 KB sin perder world ni rngState", async () => {
    await startGame();
    act(() => state().setAutoPauseOnEvent(false));
    for (let month = 0; month < 10; month += 1) {
      await act(async () => {
        await state().advanceMonths(12);
      });
    }
    const save = makeSave(await snapshot());
    expect(save.world.tick).toBe(120);

    const text = serializeSave(save);
    expect(text.length).toBeLessThan(350 * 1024);

    const parsed = parseSaveFile(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.world).toEqual(save.world);
    expect(parsed.value.rngState).toEqual(save.rngState);
    // Conserva los 12 resúmenes recientes y solo detalla los 4 últimos meses.
    expect(parsed.value.causalLog).toHaveLength(12);
    expect(parsed.value.causalLog[0]?.tick).toBe(108);
    expect(parsed.value.causalLog[0]?.countries).toEqual({});
    // Las series por país se reconstruyen desde los ticks/dates globales.
    for (const series of Object.values(parsed.value.history.countries)) {
      expect(series.ticks).toEqual(parsed.value.history.ticks);
      expect(series.dates).toEqual(parsed.value.history.dates);
    }
    // La recarga es determinista y sin pérdida: volver a serializar produce el mismo texto.
    const reserialized = serializeSave(parsed.value);
    expect(reserialized).toBe(text);
    const reparsed = parseSaveFile(reserialized);
    expect(reparsed.ok).toBe(true);
    if (reparsed.ok) {
      expect(reparsed.value.world).toEqual(save.world);
      expect(reparsed.value.rngState).toEqual(save.rngState);
    }
  });

  it("compacta modificadores de ley y conserva otros modificadores estructurales al recargar", async () => {
    await startGame("compactacion-modificadores");
    const save = makeSave(await snapshot());
    const col = save.world.countries.COL;
    if (!col) throw new Error("Falta COL en el guardado de prueba");
    const customModifier = {
      id: "custom-test-modifier",
      name: "Impulso persistente",
      description: "Modificador no derivado del catálogo de reformas",
      severity: 0.5,
      effects: { investmentClimate: 1 },
      isRemovable: true,
    };
    const modified: SaveGame = {
      ...save,
      world: {
        ...save.world,
        countries: {
          ...save.world.countries,
          COL: {
            ...col,
            structuralModifiers: [customModifier, ...col.structuralModifiers],
          },
        },
      },
    };

    const text = serializeSave(modified);
    const raw = JSON.parse(text) as {
      world: {
        countries: Record<string, { structuralModifiers: Array<{ id: string }> }>;
      };
    };
    const serializedCol = raw.world.countries.COL;
    if (!serializedCol) throw new Error("Falta COL serializado");
    expect(serializedCol.structuralModifiers.some((mod) => mod.id.startsWith("law:"))).toBe(false);

    const parsed = parseSaveFile(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.world).toEqual(modified.world);
    expect(parsed.value.world.countries.COL?.structuralModifiers).toContainEqual(customModifier);
    expect(serializeSave(parsed.value)).toBe(text);
  });

  it("al cargar un guardado compacto cada país recibe sus propias series de ticks y fechas", async () => {
    await startGame();
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(6);
    });

    const parsed = parseSaveFile(serializeSave(makeSave(await snapshot())));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    const client = createSimulationClient({ inMemory: true });
    await client.loadSave(parsed.value);
    const resumed = await client.stepMonths({
      count: 3,
      playerDecisions: { COL: {} },
    });

    // Sin el clonado, las series de cada país comparten el array global y
    // `appendWorldHistoryPoint` inserta ticks duplicados al avanzar.
    expect(resumed.history.ticks.length).toBe(resumed.world.tick + 1);
    expect(resumed.history.dates.length).toBe(resumed.world.tick + 1);
    const seriesList = Object.values(resumed.history.countries);
    expect(seriesList.length).toBeGreaterThan(0);
    for (const series of seriesList) {
      expect(series.ticks).not.toBe(resumed.history.ticks);
      expect(series.dates).not.toBe(resumed.history.dates);
      expect(series.ticks.length).toBe(resumed.world.tick + 1);
      expect(series.dates.length).toBe(resumed.world.tick + 1);
    }
    for (let i = 0; i < seriesList.length; i += 1) {
      for (let j = i + 1; j < seriesList.length; j += 1) {
        expect(seriesList[i]?.ticks).not.toBe(seriesList[j]?.ticks);
        expect(seriesList[i]?.dates).not.toBe(seriesList[j]?.dates);
      }
    }

    const savedAgain = makeSave(await client.getSaveSnapshot());
    expect(parseSaveFile(serializeSave(savedAgain)).ok).toBe(true);
    client.dispose();
  });

  it("importa un archivo v0.2.0 y continúa con el mismo determinismo", async () => {
    await startGame();
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(24);
    });
    const legacySave = makeSave(await snapshot());
    const {
      eventFlags: _eventFlags,
      scheduledChainEvents: _scheduledChainEvents,
      resources: _resources,
      parliament: _parliament,
      activeBill: _activeBill,
      cabinet: _cabinet,
      global: legacyGlobal,
      ...legacyWorldBase
    } = legacySave.world;
    expect(_eventFlags).toBeDefined();
    expect(_scheduledChainEvents).toBeDefined();
    expect(_resources).toBeDefined();
    expect(_parliament).toBeDefined();
    expect(_activeBill).toBeDefined();
    expect(_cabinet).toBeDefined();
    const { resourcePrices: _resourcePrices, ...legacyGlobalBase } = legacyGlobal;
    expect(_resourcePrices).toBeDefined();
    const legacyText = JSON.stringify({
      ...legacySave,
      saveVersion: "0.2.0",
      world: { ...legacyWorldBase, global: legacyGlobalBase },
    });

    const parsed = parseSaveFile(legacyText);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.saveVersion).toBe(SAVE_VERSION);
    // La migración rellena el estado de cadenas y los bloques de Fase 4.
    expect(parsed.value.world.eventFlags.COL).toEqual([]);
    expect(parsed.value.world.scheduledChainEvents).toEqual([]);
    expect(parsed.value.world.resources!.COL?.policies).toEqual(createDefaultResourcePolicyMap());
    expect(parsed.value.world.resources!.COL?.endowments).toEqual(
      createResourceEndowmentMap(getCountryProfile("COL")?.initialResourceEndowments),
    );
    expect(parsed.value.world.resources!.COL?.endowments).not.toBe(
      getCountryProfile("COL")?.initialResourceEndowments,
    );
    expect(parsed.value.world.parliament!.COL?.regimeType).toBe("democracy");
    expect(parsed.value.world.activeBill).toEqual({});
    expect(parsed.value.world.cabinet!.COL).toEqual({});
    expect(parsed.value.world.global.resourcePrices).toEqual(createDefaultResourcePriceMap());
    expect(parsed.value.history.countries.COL?.ticks).toEqual(parsed.value.history.ticks);

    // Un guardado legacy no contiene el historial de recursos; la continuación
    // debe ser determinista desde el estado migrado, no idéntica a una partida
    // nueva que ya evolucionó sus recursos durante 24 ticks.
    const client = createSimulationClient({ inMemory: true });
    const loaded = await client.loadSave(parsed.value);
    expect(loaded.world.tick).toBe(24);
    const resumed = await client.stepMonths({
      count: 12,
      playerDecisions: { COL: {} },
    });
    expect(resumed.world.tick).toBe(36);
    const secondClient = createSimulationClient({ inMemory: true });
    await secondClient.loadSave(parsed.value);
    const resumedAgain = await secondClient.stepMonths({
      count: 12,
      playerDecisions: { COL: {} },
    });
    expect(resumed.world).toEqual(resumedAgain.world);
    client.dispose();
    secondClient.dispose();
  });

  it("importa un archivo compacto v0.3.0, hidrata Fase 4 y continúa con el mismo determinismo", async () => {
    await startGame("migracion-0-3-0");
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(12);
    });
    const current = makeSave(await snapshot());
    const legacyRaw = JSON.parse(serializeSave(current)) as Record<string, unknown>;
    legacyRaw.saveVersion = "0.3.0";
    const legacyWorld = legacyRaw.world as Record<string, unknown>;
    delete legacyWorld.resources;
    delete legacyWorld.parliament;
    delete legacyWorld.activeBill;
    delete legacyWorld.cabinet;
    delete (legacyWorld.global as Record<string, unknown>).resourcePrices;

    const parsed = parseSaveFile(JSON.stringify(legacyRaw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.saveVersion).toBe(SAVE_VERSION);
    expect(parsed.value.world.tick).toBe(12);
    expect(parsed.value.world.global.resourcePrices).toEqual(createDefaultResourcePriceMap());
    const migratedResources = parsed.value.world.resources!;
    const migratedParliament = parsed.value.world.parliament!;
    const migratedCabinet = parsed.value.world.cabinet!;
    const migratedActiveBill = parsed.value.world.activeBill!;
    for (const countryId of parsed.value.world.countryOrder) {
      expect(migratedResources[countryId]?.policies).toEqual(
        createDefaultResourcePolicyMap(),
      );
      expect(migratedResources[countryId]?.endowments).toEqual(
        createResourceEndowmentMap(getCountryProfile(countryId)?.initialResourceEndowments),
      );
      expect(migratedParliament[countryId]).toBeDefined();
      expect(migratedCabinet[countryId]).toEqual({});
    }
    const colProfile = getCountryProfile("COL");
    const migratedColEndowments = migratedResources.COL?.endowments;
    if (!colProfile || !migratedColEndowments) throw new Error("Faltan dotaciones de COL");
    const profileEnergy = colProfile.initialResourceEndowments.energy;
    const migratedEnergy = migratedColEndowments.energy;
    migratedColEndowments.energy = (migratedEnergy ?? 0) + 7;
    expect(colProfile.initialResourceEndowments.energy).toBe(profileEnergy);
    expect(migratedColEndowments).not.toBe(migratedResources.RDM?.endowments);
    migratedColEndowments.energy = migratedEnergy ?? 0;
    const colParliament = migratedParliament.COL;
    expect(colParliament?.regimeType).toBe("democracy");
    expect(colParliament?.hasUpperChamber).toBe(true);
    expect(colParliament?.electionIntervalWeeks).toBe(192);
    expect(colParliament?.weeksUntilElection).toBe(192);
    expect(colParliament?.factions).toHaveLength(4);
    expect(colParliament?.activeLaws.education).toBe("edu_mixed");
    const reformCatalog = createDefaultReformCatalog();
    for (const countryId of parsed.value.world.countryOrder) {
      const activeLaws = migratedParliament[countryId]?.activeLaws ?? {};
      const modifiers = parsed.value.world.countries[countryId]?.structuralModifiers ?? [];
      for (const [category, lawId] of Object.entries(activeLaws)) {
        const law = reformCatalog[lawId];
        if (!law) throw new Error(`Ley desconocida en migración: ${lawId}`);
        expect(modifiers.find((modifier) => modifier.id === `law:${category}`)).toEqual({
          id: `law:${category}`,
          name: law.name,
          description: law.description,
          severity: 1,
          effects: law.effects,
          isRemovable: false,
        });
      }
    }
    // Sin proyecto activo no se crea la clave del país (nunca null).
    expect(migratedActiveBill).toEqual({});
    expect("COL" in migratedActiveBill).toBe(false);
    // El guardado compacto recupera las series por país al migrar.
    expect(parsed.value.history.countries.COL?.ticks).toEqual(parsed.value.history.ticks);

    // La continuación desde el guardado migrado es determinista entre cargas.
    const client = createSimulationClient({ inMemory: true });
    const loaded = await client.loadSave(parsed.value);
    expect(loaded.world.tick).toBe(12);
    const resumed = await client.stepMonths({
      count: 6,
      playerDecisions: { COL: {} },
    });
    expect(resumed.world.tick).toBe(18);
    const secondClient = createSimulationClient({ inMemory: true });
    await secondClient.loadSave(parsed.value);
    const resumedAgain = await secondClient.stepMonths({
      count: 6,
      playerDecisions: { COL: {} },
    });
    expect(resumed.world).toEqual(resumedAgain.world);
    client.dispose();
    secondClient.dispose();
  });

  it("hidrata law:<category> al migrar un legacy que no trae modificadores de ley", async () => {
    await startGame("migracion-leyes-0-2-0");
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(1);
    });
    const current = makeSave(await snapshot());
    const legacyRaw = JSON.parse(serializeSave(current)) as Record<string, unknown>;
    legacyRaw.saveVersion = "0.2.0";
    const legacyWorld = legacyRaw.world as Record<string, unknown>;
    delete legacyWorld.eventFlags;
    delete legacyWorld.scheduledChainEvents;
    delete legacyWorld.resources;
    delete legacyWorld.parliament;
    delete legacyWorld.activeBill;
    delete legacyWorld.cabinet;
    delete (legacyWorld.global as Record<string, unknown>).resourcePrices;
    const countries = legacyWorld.countries as Record<
      string,
      { structuralModifiers: Array<{ id: string }> }
    >;
    const customModifier = {
      id: "legacy-custom-modifier",
      name: "Lastre legado",
      description: "Modificador no derivado de leyes",
      severity: 0.25,
      effects: { transport: 2 },
      isRemovable: false,
    };
    for (const country of Object.values(countries)) {
      country.structuralModifiers = country.structuralModifiers.filter(
        (modifier) => !modifier.id.startsWith("law:"),
      );
    }
    const legacyCol = countries.COL;
    if (!legacyCol) throw new Error("Falta COL en el mundo legacy");
    legacyCol.structuralModifiers.push(customModifier);

    const parsed = parseSaveFile(JSON.stringify(legacyRaw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const catalog = createDefaultReformCatalog();
    const colParliament = parsed.value.world.parliament?.COL;
    const migratedCol = parsed.value.world.countries.COL;
    if (!colParliament || !migratedCol) throw new Error("Falta COL migrado");
    const expectedCol = applyActiveLawModifiers(
      legacyCol as unknown as Parameters<typeof applyActiveLawModifiers>[0],
      colParliament.activeLaws,
      catalog,
    );
    expect(migratedCol.structuralModifiers).toEqual(expectedCol.structuralModifiers);
    expect(migratedCol.structuralModifiers).toContainEqual(customModifier);
    expect(colParliament.activeLaws.education).toBe("edu_mixed");
    for (const countryId of parsed.value.world.countryOrder) {
      const activeLaws = parsed.value.world.parliament?.[countryId]?.activeLaws ?? {};
      const modifiers = parsed.value.world.countries[countryId]?.structuralModifiers ?? [];
      for (const category of Object.keys(activeLaws)) {
        expect(modifiers.some((modifier) => modifier.id === `law:${category}`)).toBe(true);
      }
    }
  });
});

describe("SaveGameSchema", () => {
  it("serializa y deserializa v0.4.0 con recursos, parlamento, proyecto activo, gabinete y precios", async () => {
    await startGame("esquema-5-3");
    await act(async () => {
      await state().advanceMonths(1);
    });
    const save = makeSave(await snapshot());
    const country = save.world.countries.COL;
    if (!country) {
      throw new Error("Falta Colombia en la partida de prueba.");
    }

    expect(save.saveVersion).toBe("0.4.0");
    expect(SAVE_VERSION).toBe("0.4.0");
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
    expect(save.world.resources!.COL?.policies).toEqual(createDefaultResourcePolicyMap());
    expect(save.world.parliament!.COL?.regimeType).toBe("democracy");
    expect(save.world.parliament!.COL?.hasUpperChamber).toBe(true);
    expect(save.world.parliament!.COL?.activeLaws.education).toBe("edu_mixed");
    expect(save.world.activeBill).toEqual({});
    expect(save.world.cabinet!.COL).toEqual({});
    const resourcePrices = save.world.global.resourcePrices;
    expect(resourcePrices).toBeDefined();
    expect(Object.keys(resourcePrices!).sort()).toEqual(
      Object.keys(createDefaultResourcePriceMap()).sort(),
    );
    for (const price of Object.values(resourcePrices!)) {
      expect(price).toBeGreaterThanOrEqual(40);
      expect(price).toBeLessThanOrEqual(250);
    }

    const parsed = parseSaveFile(serializeSave(save));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expectEquivalentSave(parsed.value, save);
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

  it("rechaza eventos programados para un país desconocido y acepta uno existente", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    const scheduled = {
      eventId: "chain-test",
      countryId: "COL",
      triggerTick: 0,
      chainId: "chain-1",
    };

    const valid = {
      ...save,
      world: { ...save.world, scheduledChainEvents: [scheduled] },
    };
    expect(SaveGameSchema.safeParse(valid).success).toBe(true);

    const withCountry = (countryId: string) => ({
      ...save,
      world: {
        ...save.world,
        scheduledChainEvents: [{ ...scheduled, countryId }],
      },
    });
    const unknown = withCountry("ZZZ");
    expect(SaveGameSchema.safeParse(unknown).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(unknown)).ok).toBe(false);
    expect(SaveGameSchema.safeParse(withCountry("COL")).success).toBe(true);

    const unknownFlags = {
      ...save,
      world: { ...save.world, eventFlags: { ...save.world.eventFlags, ZZZ: [] } },
    };
    expect(SaveGameSchema.safeParse(unknownFlags).success).toBe(false);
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

  it("rechaza guardados 0.4.0 incompletos aunque los esquemas tengan defaults", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    const clone = () => JSON.parse(JSON.stringify(save)) as SaveGame;
    const bill: ActiveBill = {
      lawId: "edu_mixed",
      category: "education",
      stage: "study",
      weeksInStage: 0,
      supportBonus: 0,
      concessionsApplied: [],
      bribeCount: 0,
      scandalRisk: 0,
    };

    const missingPrice = clone();
    const prices = missingPrice.world.global.resourcePrices as Record<string, unknown>;
    delete prices.food;
    expect(SaveGameSchema.safeParse(missingPrice).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingPrice)).ok).toBe(false);

    const missingPolicy = clone();
    const policies = missingPolicy.world.resources!.COL!.policies as unknown as Record<
      string,
      unknown
    >;
    delete policies.food;
    expect(SaveGameSchema.safeParse(missingPolicy).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingPolicy)).ok).toBe(false);

    const missingTariff = clone();
    const foodPolicy = missingTariff.world.resources!.COL!.policies.food as unknown as Record<
      string,
      unknown
    >;
    delete foodPolicy.tariffRate;
    expect(SaveGameSchema.safeParse(missingTariff).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingTariff)).ok).toBe(false);

    const missingEndowments = clone();
    delete (missingEndowments.world.resources!.COL as unknown as Record<string, unknown>)
      .endowments;
    expect(SaveGameSchema.safeParse(missingEndowments).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingEndowments)).ok).toBe(false);

    const missingFactions = clone();
    delete (missingFactions.world.parliament!.COL as unknown as Record<string, unknown>).factions;
    expect(SaveGameSchema.safeParse(missingFactions).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingFactions)).ok).toBe(false);

    const missingActiveLaws = clone();
    delete (missingActiveLaws.world.parliament!.COL as unknown as Record<string, unknown>)
      .activeLaws;
    expect(SaveGameSchema.safeParse(missingActiveLaws).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingActiveLaws)).ok).toBe(false);

    const missingWeeksInStage = clone();
    missingWeeksInStage.world.activeBill = { COL: bill };
    const activeBill = missingWeeksInStage.world.activeBill!;
    delete (activeBill.COL as unknown as Record<string, unknown>).weeksInStage;
    expect(SaveGameSchema.safeParse(missingWeeksInStage).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingWeeksInStage)).ok).toBe(false);

    const missingDelegated = clone();
    missingDelegated.world.cabinet = {
      COL: {
        finance: {
          minister: {
            id: "min_fin_1",
            name: "Ana Ruiz",
            ministry: "finance",
            competence: 80,
            integrity: 65,
            ideology: { economic: 0.1, institutional: 0.2 },
          },
          mandate: "stability",
          lastActionTick: -1,
        },
      },
    } as unknown as SaveGame["world"]["cabinet"];
    expect(SaveGameSchema.safeParse(missingDelegated).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(missingDelegated)).ok).toBe(false);
  });

  it("valida los bloques de Fase 4 y rechaza proyectos nulos o datos inválidos", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    const resources = save.world.resources;
    const cabinet = save.world.cabinet;
    const prices = save.world.global.resourcePrices;
    if (!resources?.COL || !cabinet?.COL || !prices) {
      throw new Error("Faltan bloques de Fase 4 en el guardado de prueba.");
    }
    expect(save.world.activeBill).toEqual({});
    expect("COL" in save.world.activeBill!).toBe(false);

    const bill = {
      lawId: "edu_mixed",
      category: "education",
      stage: "study",
      weeksInStage: 0,
      supportBonus: 0,
      concessionsApplied: [],
      bribeCount: 0,
      scandalRisk: 0,
    };
    expect(
      SaveGameSchema.safeParse({
        ...save,
        world: { ...save.world, activeBill: { COL: bill } },
      }).success,
    ).toBe(true);

    const invalidWorlds: Record<string, unknown>[] = [
      { ...save.world, resources: undefined },
      { ...save.world, parliament: undefined },
      { ...save.world, activeBill: undefined },
      { ...save.world, cabinet: undefined },
      { ...save.world, activeBill: { COL: null } },
      { ...save.world, activeBill: { ZZZ: bill } },
      {
        ...save.world,
        global: { ...save.world.global, resourcePrices: { ...prices, food: 0 } },
      },
      {
        ...save.world,
        global: { ...save.world.global, resourcePrices: { ...prices, extra: 100 } },
      },
      {
        ...save.world,
        resources: {
          ...resources,
          COL: { policies: { ...resources.COL.policies, food: { regulatoryStance: "invalid" } } },
        },
      },
      {
        ...save.world,
        parliament: { ...save.world.parliament, COL: { regimeType: "democracy" } },
      },
      {
        ...save.world,
        cabinet: { ...cabinet, COL: { finance: "invalid" } },
      },
      {
        ...save.world,
        resources: { ...resources, ZZZ: resources.COL },
      },
      {
        ...save.world,
        cabinet: { ...cabinet, ZZZ: {} },
      },
    ];
    for (const world of invalidWorlds) {
      expect(SaveGameSchema.safeParse({ ...save, world }).success).toBe(false);
    }
    expect(
      parseSaveFile(
        JSON.stringify({
          ...save,
          world: { ...save.world, activeBill: { COL: null } },
        }),
      ).ok,
    ).toBe(false);
  });

  it("rechaza proyectos con ley desconocida, categoría incoherente o cámara alta en país unicameral", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    const bill: ActiveBill = {
      lawId: "edu_mixed",
      category: "education",
      stage: "study",
      weeksInStage: 0,
      supportBonus: 0,
      concessionsApplied: [],
      bribeCount: 0,
      scandalRisk: 0,
    };
    const withBill = (countryId: string, patch: Partial<ActiveBill>) => ({
      ...save,
      world: {
        ...save.world,
        activeBill: { [countryId]: { ...bill, ...patch } },
      },
    });

    expect(SaveGameSchema.safeParse(withBill("COL", {})).success).toBe(true);
    expect(SaveGameSchema.safeParse(withBill("COL", { stage: "upper_chamber" })).success).toBe(
      true,
    );

    const unknownLaw = withBill("COL", { lawId: "ley_inexistente" });
    expect(SaveGameSchema.safeParse(unknownLaw).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(unknownLaw)).ok).toBe(false);

    const mismatchedCategory = withBill("COL", { lawId: "edu_mixed", category: "health" });
    expect(SaveGameSchema.safeParse(mismatchedCategory).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(mismatchedCategory)).ok).toBe(false);

    expect(save.world.parliament?.RDM?.hasUpperChamber).toBe(false);
    const upperInUnicameral = withBill("RDM", { stage: "upper_chamber" });
    expect(SaveGameSchema.safeParse(upperInUnicameral).success).toBe(false);
    expect(parseSaveFile(JSON.stringify(upperInUnicameral)).ok).toBe(false);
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
      expectEquivalentSave(loaded.value, save);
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
      expectEquivalentSave(parsed.value, save);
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
      {
        ...baseGlobal,
        resourcePrices: { ...baseGlobal.resourcePrices, food: Number.NaN },
      },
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

    const saveButton = (await screen.findAllByRole("button", { name: "Guardar" }))[0]!;
    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    });
    fireEvent.click(saveButton);
    await waitFor(async () => {
      expect((await defaultSaveAdapter.listSlots())[0]?.meta).not.toBeNull();
    });

    await act(async () => {
      await state().advanceMonths(3);
    });
    expect(state().world?.tick).toBe(6);

    const loadButton = (await screen.findAllByRole("button", { name: "Cargar" }))[0]!;
    await waitFor(() => {
      expect(loadButton).not.toBeDisabled();
    });
    fireEvent.click(loadButton);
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
    await waitFor(async () => {
      expect((await defaultSaveAdapter.getAutosaveMeta())?.tick).toBe(3);
    });
  });

  it("autoguarda al cruzar un trimestre con avances de 1 y 3 meses", async () => {
    await startGame();
    // Sin auto-pause: un evento pendiente bloquearía el avance de 3 meses.
    act(() => state().setAutoPauseOnEvent(false));
    render(createElement(App));

    await act(async () => {
      await state().advanceMonths(1);
    });
    expect(await defaultSaveAdapter.getAutosaveMeta()).toBeNull();

    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(async () => {
      expect((await defaultSaveAdapter.getAutosaveMeta())?.tick).toBe(4);
    });
  });

  it("cargar una partida en un mes mayor no sobrescribe el autoguardado", async () => {
    await startGame();
    render(createElement(App));
    await act(async () => {
      await state().advanceMonths(3);
    });
    await waitFor(async () => {
      expect(await defaultSaveAdapter.getAutosaveMeta()).not.toBeNull();
    });
    const previous = await defaultSaveAdapter.getAutosaveMeta();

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
    expect(await defaultSaveAdapter.getAutosaveMeta()).toEqual(previous);
  });
});

let adapterDbCounter = 0;

function makeAdapter(): IndexedDbSaveAdapter {
  adapterDbCounter += 1;
  return new IndexedDbSaveAdapter({
    dbName: `victoria_saves_test_${adapterDbCounter}`,
  });
}

/** Añade entradas de journal con descripciones grandes para superar 2 MB. */
function padSave(save: SaveGame): SaveGame {
  const country = save.world.countries.COL;
  const template = country?.journalEntries[0];
  if (!country || !template) {
    throw new Error("Falta Colombia con journal en la partida de prueba.");
  }
  const filler = "x".repeat(60_000);
  const extra = Array.from({ length: 40 }, (_, index) => ({
    ...template,
    id: `padding-${index}`,
    title: `Relleno ${index}`,
    description: `${filler} ${index}`,
  }));
  return {
    ...save,
    world: {
      ...save.world,
      countries: {
        ...save.world.countries,
        COL: {
          ...country,
          journalEntries: [...country.journalEntries, ...extra],
        },
      },
    },
  };
}

/** Escribe un payload crudo en IndexedDB para simular datos dañados. */
function writeRawPayload(
  dbName: string,
  key: string,
  raw: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("save_meta")) {
        db.createObjectStore("save_meta");
      }
      if (!db.objectStoreNames.contains("save_payloads")) {
        db.createObjectStore("save_payloads");
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("save_payloads", "readwrite");
      transaction.objectStore("save_payloads").put(raw, key);
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onerror = () => {
        db.close();
        reject(transaction.error);
      };
    };
  });
}

describe("IndexedDbSaveAdapter", () => {
  it(
    "guarda, sobrescribe, carga y elimina 3 espacios y autosave con payloads >2 MB",
    async () => {
      await startGame("indexeddb-5-3");
      const large = padSave(makeSave(await snapshot()));
      expect(JSON.stringify(large).length).toBeGreaterThan(2_000_000);
      const adapter = makeAdapter();

      for (const slot of [1, 2, 3]) {
        const result = await adapter.saveSlot(slot, large);
        expect(result).toEqual({ ok: true, value: undefined });
      }
      expect((await adapter.saveAutosave(large)).ok).toBe(true);

      const slots = await adapter.listSlots();
      expect(slots).toHaveLength(3);
      for (const slot of slots) {
        expect(slot.meta).toMatchObject({
          tick: large.world.tick,
          playerCountryId: "COL",
          savedAt: large.savedAt,
        });
      }
      expect((await adapter.getAutosaveMeta())?.tick).toBe(large.world.tick);

      const overwritten: SaveGame = {
        ...large,
        savedAt: "2026-02-02T00:00:00.000Z",
      };
      expect((await adapter.saveSlot(2, overwritten)).ok).toBe(true);
      expect((await adapter.listSlots())[1]?.meta?.savedAt).toBe(
        overwritten.savedAt,
      );
      const loaded = await adapter.loadSlot(2);
      expect(loaded.ok).toBe(true);
      if (loaded.ok) {
        expectEquivalentSave(loaded.value, overwritten);
      }

      for (const slot of [1, 2, 3]) {
        expect((await adapter.deleteSlot(slot)).ok).toBe(true);
      }
      expect((await adapter.listSlots()).every((slot) => slot.meta === null)).toBe(
        true,
      );
      expect((await adapter.loadSlot(1)).ok).toBe(false);

      expect((await adapter.deleteAutosave()).ok).toBe(true);
      expect(await adapter.getAutosaveMeta()).toBeNull();
      expect((await adapter.loadAutosave()).ok).toBe(false);
    },
    30_000,
  );

  it(
    "se recupera tras un fallo de apertura y al cerrar por onversionchange",
    async () => {
      await startGame();
      const save = makeSave(await snapshot());
      adapterDbCounter += 1;
      const dbName = `victoria_saves_test_${adapterDbCounter}`;
      let failNext = true;
      const base = indexedDB;
      const factory: IDBFactory = {
        cmp: (first, second) => base.cmp(first, second),
        databases: () => base.databases(),
        deleteDatabase: (name) => base.deleteDatabase(name),
        open: (name, version) => {
          if (failNext) {
            failNext = false;
            const request = {
              error: new Error("fallo simulado de apertura"),
              onupgradeneeded: null as (() => void) | null,
              onsuccess: null as (() => void) | null,
              onerror: null as (() => void) | null,
            };
            queueMicrotask(() => request.onerror?.());
            return request as unknown as IDBOpenDBRequest;
          }
          return base.open(name, version);
        },
      };

      const adapter = new IndexedDbSaveAdapter({ dbName, factory });
      // Antes del arreglo, `dbPromise` quedaba cacheado rechazado para siempre.
      expect((await adapter.saveSlot(1, save)).ok).toBe(false);
      expect((await adapter.saveSlot(1, save)).ok).toBe(true);
      expect((await adapter.loadSlot(1)).ok).toBe(true);

      // Otra conexión borra la base: onversionchange cierra y libera dbPromise.
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(dbName);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      });
      expect((await adapter.saveSlot(1, save)).ok).toBe(true);
    },
    30_000,
  );

  it(
    "lista espacios leyendo solo save_meta, sin deserializar save_payloads",
    async () => {
      await startGame();
      const save = padSave(makeSave(await snapshot()));
      adapterDbCounter += 1;
      const dbName = `victoria_saves_test_${adapterDbCounter}`;
      const adapter = new IndexedDbSaveAdapter({ dbName });
      expect((await adapter.saveSlot(1, save)).ok).toBe(true);

      // Meta intacta con payload corrupto: listar no debe tocar payloads.
      await writeRawPayload(dbName, "1", "esto no es json");
      const slots = await adapter.listSlots();
      expect(slots[0]?.meta?.tick).toBe(save.world.tick);

      // Payload válido sin meta no debe generar una entrada visible.
      await writeRawPayload(dbName, "2", JSON.stringify(save));
      expect((await adapter.listSlots())[1]?.meta).toBeNull();
    },
    30_000,
  );

  it(
    "migra guardados heredados de localStorage y limpia las claves tras confirmar",
    async () => {
      await startGame();
      const save = padSave(makeSave(await snapshot()));
      const smallSave = makeSave(await snapshot());
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(smallSave));
      localStorage.setItem(slotKey(1), JSON.stringify(save));
      localStorage.setItem(slotKey(3), JSON.stringify(smallSave));
      const adapter = makeAdapter();

      const slots = await adapter.listSlots();
      expect(slots[0]?.meta).not.toBeNull();
      expect(slots[2]?.meta).not.toBeNull();

      expect(localStorage.getItem(AUTOSAVE_KEY)).toBeNull();
      expect(localStorage.getItem(slotKey(1))).toBeNull();
      expect(localStorage.getItem(slotKey(3))).toBeNull();

      const loaded = await adapter.loadSlot(1);
      expect(loaded.ok).toBe(true);
      if (loaded.ok) {
        expectEquivalentSave(loaded.value, save);
      }
      expect((await adapter.getAutosaveMeta())?.tick).toBe(save.world.tick);
    },
    30_000,
  );

  it("la migración heredada no sobrescribe un espacio ya existente en IndexedDB", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    adapterDbCounter += 1;
    const dbName = `victoria_saves_test_${adapterDbCounter}`;
    const writer = new IndexedDbSaveAdapter({ dbName });
    expect((await writer.saveSlot(1, save)).ok).toBe(true);

    const older: SaveGame = { ...save, savedAt: "2025-01-01T00:00:00.000Z" };
    localStorage.setItem(slotKey(1), JSON.stringify(older));

    const adapter = new IndexedDbSaveAdapter({ dbName });
    const slots = await adapter.listSlots();
    expect(slots[0]?.meta?.savedAt).toBe(save.savedAt);
    expect(localStorage.getItem(slotKey(1))).toBeNull();
  }, 30_000);

  it("reintenta migrar las claves heredadas tras un fallo de escritura", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    localStorage.setItem(slotKey(1), JSON.stringify(save));
    const adapter = makeAdapter();
    const originalPut = IDBObjectStore.prototype.put;
    const putSpy = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(function (
        this: IDBObjectStore,
        value: unknown,
        key?: IDBValidKey,
      ) {
        if (this.name === "save_payloads") {
          throw new DOMException("lleno", "QuotaExceededError");
        }
        return originalPut.call(this, value, key);
      });

    const failed = await adapter.listSlots();
    expect(failed[0]?.meta).toBeNull();
    expect(localStorage.getItem(slotKey(1))).not.toBeNull();

    putSpy.mockRestore();
    const migrated = await adapter.listSlots();
    expect(migrated[0]?.meta?.tick).toBe(save.world.tick);
    expect(localStorage.getItem(slotKey(1))).toBeNull();
    expect((await adapter.loadSlot(1)).ok).toBe(true);
  }, 30_000);

  it("conserva las entradas heredadas inválidas sin bloquear la migración", async () => {
    localStorage.setItem(slotKey(2), "{ roto");
    const adapter = makeAdapter();

    await adapter.listSlots();

    expect(localStorage.getItem(slotKey(2))).toBe("{ roto");
  });

  it("un fallo de cuota no corrompe el guardado anterior", async () => {
    await startGame();
    const first = padSave(makeSave(await snapshot()));
    const second: SaveGame = {
      ...first,
      savedAt: "2026-03-03T00:00:00.000Z",
    };
    const adapter = makeAdapter();
    expect((await adapter.saveSlot(1, first)).ok).toBe(true);

    const originalPut = IDBObjectStore.prototype.put;
    const putSpy = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(function (
        this: IDBObjectStore,
        value: unknown,
        key?: IDBValidKey,
      ) {
        if (this.name === "save_payloads") {
          throw new DOMException("lleno", "QuotaExceededError");
        }
        return originalPut.call(this, value, key);
      });

    const failed = await adapter.saveSlot(1, second);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error).toMatch(/lleno/);
    }

    putSpy.mockRestore();
    const loaded = await adapter.loadSlot(1);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expectEquivalentSave(loaded.value, first);
    }
  }, 30_000);

  it("usa LocalStorageAdapter como fallback cuando IndexedDB no está disponible", () => {
    expect(createDefaultSaveAdapter()).toBeInstanceOf(IndexedDbSaveAdapter);

    const globalWithIdb = globalThis as { indexedDB?: IDBFactory };
    const original = globalWithIdb.indexedDB;
    Object.defineProperty(globalThis, "indexedDB", {
      value: undefined,
      configurable: true,
    });
    try {
      expect(createDefaultSaveAdapter()).toBeInstanceOf(LocalStorageAdapter);
    } finally {
      Object.defineProperty(globalThis, "indexedDB", {
        value: original,
        configurable: true,
      });
    }
  });
});
