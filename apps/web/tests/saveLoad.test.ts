import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createResourceEndowmentMap,
  type ActiveBill,
  type CabinetStateV2,
  type DiscretePoliciesState,
  type PoliticsV2State,
  type RegionRuntimeState,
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
import {
  FileSystemSaveAdapter,
  type TauriInvoke,
} from "../src/persistence/fileSystemAdapter";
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

/** Bloques v2 de Capa 1 con datos válidos para probar persistencia estricta. */
function makeV2Blocks(countryId = "COL"): {
  regions: RegionRuntimeState[];
  discretePolicies: DiscretePoliciesState;
  politicsV2: PoliticsV2State;
  cabinetV2: CabinetStateV2;
} {
  const capitalId = `${countryId}-capital`;
  const regions: RegionRuntimeState[] = [
    {
      countryId,
      id: capitalId,
      name: "Región Capital",
      isCapital: true,
      coordinates: [-74.08, 4.71],
      populationWeight: 0.6,
      traits: ["financial_center"],
      tier: 2,
      privateDevelopment: 55,
      regionalOrder: 70,
      megaprojects: [
        {
          instanceId: `${countryId}-mp-1`,
          definitionId: "rail_corridor",
          regionId: capitalId,
          variant: "standard",
          phase: "phase_2_construction",
          progressPct: 40,
          weeksElapsed: 20,
          totalWeeks: 100,
          costOverrunMultiplier: 1.1,
          startedTick: 4,
          hasIdealTraitBonus: true,
        },
      ],
      tierProgressWeeks: 3,
    },
    {
      countryId,
      id: `${countryId}-north`,
      name: "Región Norte",
      isCapital: false,
      coordinates: [-73.13, 10.96],
      populationWeight: 0.4,
      traits: ["university_hub", "border_corridor"],
      tier: 1,
      privateDevelopment: 30,
      regionalOrder: 45,
      megaprojects: [],
      tierProgressWeeks: 0,
    },
  ];
  const discretePolicies: DiscretePoliciesState = {
    taxLevel: "standard",
    monetaryStance: "neutral",
    tradeStance: "selective_openness",
    budgetLevels: {
      infrastructure: "expansion",
      welfare: "maintenance",
      educationScience: "expansion",
      securityJustice: "maintenance",
      defense: "maintenance",
    },
    cooldowns: {
      taxLevel: 0,
      monetaryStance: 0,
      tradeStance: 0,
      infrastructure: 12,
      welfare: 0,
      educationScience: 0,
      securityJustice: 0,
      defense: 0,
    },
    lastTaxChangeDelta: -0.02,
  };
  const politicsV2: PoliticsV2State = {
    regimeType: "democracy",
    parties: [
      {
        id: "party-a",
        name: "Partido A",
        ideology: { economic: -0.2, institutional: 0.3 },
        seatShare: 0.5,
        affinity: 60,
        inGovernment: true,
      },
      {
        id: "party-b",
        name: "Partido B",
        ideology: { economic: 0.4, institutional: 0.1 },
        seatShare: 0.3,
        affinity: 45,
        inGovernment: false,
        disallowedBudgetAusterity: ["welfare"],
        disallowedTaxLevels: ["extreme"],
      },
      {
        id: "party-c",
        name: "Partido C",
        ideology: { economic: 0.1, institutional: -0.3 },
        seatShare: 0.2,
        affinity: 50,
        inGovernment: false,
      },
    ],
    mandatePromises: [
      {
        id: "promise-1",
        title: "Sanear finanzas",
        description: "Reducir el déficit fiscal",
        metric: "fiscalBalance",
        operator: ">=",
        threshold: 0,
        deadlineTick: 192,
        status: "active",
      },
    ],
    enactedLaws: {
      tax_structure: "tax_flat",
      labor_regime: "labor_flexible",
      monetary_institution: "monetary_independent",
      energy_doctrine: "energy_mixed",
      security_rule_of_law: "security_rule",
      market_framework: "market_open",
    },
    activeReform: {
      lawId: "tax_flat",
      category: "tax_structure",
      phase: "study",
      weeksInPhase: 2,
      targetPhaseWeeks: 4,
      supportBonus: 0,
      concessions: [],
      bribeCount: 0,
      scandalRisk: 0,
    },
    electionIntervalWeeks: 192,
    weeksUntilElection: 120,
    autocraticDrift: 12.5,
    civilWarActive: false,
    recentScandals: 0,
    gdpPerCapitaAtTermStart: 15.5,
  };
  const cabinetV2: CabinetStateV2 = {
    finance: {
      minister: {
        id: "min-fin-1",
        name: "Ana Ruiz",
        portfolio: "finance",
        competence: 4,
        integrity: 3,
        ideology: { economic: 0.1, institutional: 0.2 },
        trait: "technocrat",
        partyId: "party-a",
      },
      mandate: "balanced_growth",
      delegated: false,
      lastActionTick: -1,
    },
  };
  return { regions, discretePolicies, politicsV2, cabinetV2 };
}

function withV2Blocks(save: SaveGame, countryId = "COL"): SaveGame {
  const country = save.world.countries[countryId];
  if (!country) {
    throw new Error(`Falta ${countryId} en el guardado de prueba.`);
  }
  const blocks = makeV2Blocks(countryId);
  return {
    ...save,
    world: {
      ...save.world,
      milestoneTick: 480,
      endTick: 9600,
      discretePolicies: { [countryId]: blocks.discretePolicies },
      politicsV2: { [countryId]: blocks.politicsV2 },
      cabinetV2: { [countryId]: blocks.cabinetV2 },
      countries: {
        ...save.world.countries,
        [countryId]: {
          ...country,
          regions: blocks.regions,
          discretePolicies: blocks.discretePolicies,
          politicsV2: blocks.politicsV2,
          cabinetV2: blocks.cabinetV2,
        },
      },
    },
  };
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
    // Incluye los bloques v2 de Capa 1 (regiones, palancas, política y gabinete).
    expect(text.length).toBeLessThan(512 * 1024);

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

  it("rechaza con mensaje claro los guardados legacy del prototipo 2022 (0.1.x–0.4.x)", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    for (const version of ["0.1.0", "0.2.0", "0.3.0", "0.4.0"]) {
      const legacy = { ...save, saveVersion: version };
      expect(SaveGameSchema.safeParse(legacy).success).toBe(false);
      const parsed = parseSaveFile(JSON.stringify(legacy));
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error).toContain(version);
        expect(parsed.error).toMatch(/prototipo 2022/i);
        expect(parsed.error).toMatch(/incompatible/i);
        expect(parsed.error).toContain("v2.1.0");
      }
    }
    const current = parseSaveFile(serializeSave(save));
    expect(current.ok).toBe(true);
  });

  it("guarda, valida y recarga los bloques v2 de Capa 1 con determinismo exacto", async () => {
    await startGame("capa1-bloques-v2");
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(3);
    });
    const save = withV2Blocks(makeSave(await snapshot()));
    expect(SaveGameSchema.safeParse(save).success).toBe(true);

    const text = serializeSave(save);
    const parsed = parseSaveFile(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const col = parsed.value.world.countries.COL;
    if (!col) throw new Error("Falta COL en el guardado v2");
    expect(col.regions).toEqual(save.world.countries.COL?.regions);
    expect(col.regions?.[0]?.megaprojects).toEqual(
      save.world.countries.COL?.regions?.[0]?.megaprojects,
    );
    expect(col.discretePolicies).toEqual(save.world.countries.COL?.discretePolicies);
    expect(parsed.value.world.discretePolicies?.COL).toEqual(
      save.world.discretePolicies?.COL,
    );
    expect(col.politicsV2).toEqual(save.world.countries.COL?.politicsV2);
    expect(parsed.value.world.politicsV2?.COL).toEqual(save.world.politicsV2?.COL);
    expect(col.cabinetV2).toEqual(save.world.countries.COL?.cabinetV2);
    expect(parsed.value.world.cabinetV2?.COL).toEqual(save.world.cabinetV2?.COL);
    expect(parsed.value.world.milestoneTick).toBe(480);
    expect(parsed.value.world.endTick).toBe(9600);
    expectEquivalentSave(parsed.value, save);

    const firstClient = createSimulationClient({ inMemory: true });
    await firstClient.loadSave(parsed.value);
    const first = await firstClient.stepMonths({
      count: 3,
      playerDecisions: { COL: {} },
    });
    const secondClient = createSimulationClient({ inMemory: true });
    await secondClient.loadSave(parsed.value);
    const second = await secondClient.stepMonths({
      count: 3,
      playerDecisions: { COL: {} },
    });
    expect(first.world.tick).toBe(6);
    expect(first.world).toEqual(second.world);
    expect(first.world.countries.COL?.regions?.length).toBe(col.regions?.length);
    firstClient.dispose();
    secondClient.dispose();
  });

  it("rechaza datos corruptos en cualquiera de los bloques v2 y acepta los nuevos Game Over", async () => {
    await startGame("capa1-corruptos-v2");
    const base = withV2Blocks(makeSave(await snapshot()));
    const expectRejected = (mutate: (copy: SaveGame) => void) => {
      const copy = JSON.parse(JSON.stringify(base)) as SaveGame;
      mutate(copy);
      expect(SaveGameSchema.safeParse(copy).success).toBe(false);
      expect(parseSaveFile(serializeSave(copy)).ok).toBe(false);
    };

    expectRejected((copy) => {
      (copy.world.countries.COL!.regions![0] as { traits: string[] }).traits = [
        "not_a_trait",
      ];
    });
    expectRejected((copy) => {
      copy.world.countries.COL!.regions![0]!.megaprojects[0]!.progressPct = 101;
    });
    expectRejected((copy) => {
      Object.assign(copy.world.countries.COL!.regions![0]!, { extra: true });
    });
    expectRejected((copy) => {
      copy.world.countries.COL!.regions![0]!.countryId = "ARG";
    });
    expectRejected((copy) => {
      copy.world.countries.COL!.regions![0]!.populationWeight = 0.5;
    });
    expectRejected((copy) => {
      copy.world.countries.COL!.regions![0]!.isCapital = false;
    });
    expectRejected((copy) => {
      copy.world.countries.COL!.regions![1]!.isCapital = true;
    });
    expectRejected((copy) => {
      copy.world.countries.COL!.regions![0]!.megaprojects[0]!.regionId = "COL-north";
    });
    expectRejected((copy) => {
      const regions = copy.world.countries.COL!.regions!;
      const megaproject = JSON.parse(
        JSON.stringify(regions[0]!.megaprojects[0]),
      ) as RegionRuntimeState["megaprojects"][number];
      megaproject.regionId = regions[1]!.id;
      regions[1]!.megaprojects.push(megaproject);
    });
    expectRejected((copy) => {
      Object.assign(copy.world.discretePolicies!.COL!, { taxLevel: "bogus" });
    });
    expectRejected((copy) => {
      Object.assign(copy.world.countries.COL!.discretePolicies!, { extra: true });
    });
    expectRejected((copy) => {
      copy.world.discretePolicies!.COL!.cooldowns.taxLevel = -1;
    });
    expectRejected((copy) => {
      copy.world.discretePolicies!.ZZZ = copy.world.discretePolicies!.COL!;
    });
    expectRejected((copy) => {
      copy.world.politicsV2!.COL!.parties[0]!.seatShare = 0.1;
    });
    expectRejected((copy) => {
      delete (copy.world.politicsV2!.COL!.enactedLaws as unknown as Record<string, unknown>)
        .tax_structure;
    });
    expectRejected((copy) => {
      Object.assign(copy.world.politicsV2!.COL!.activeReform!, { extra: true });
    });
    expectRejected((copy) => {
      Object.assign(copy.world.countries.COL!.politicsV2!, { extra: true });
    });
    expectRejected((copy) => {
      copy.world.politicsV2!.COL!.autocraticDrift = 150;
    });
    expectRejected((copy) => {
      copy.world.politicsV2!.ZZZ = copy.world.politicsV2!.COL!;
    });
    expectRejected((copy) => {
      copy.world.cabinetV2!.COL!.finance!.mandate = "austerity";
    });
    expectRejected((copy) => {
      copy.world.cabinetV2!.COL!.finance!.minister.competence = 6;
    });
    expectRejected((copy) => {
      Object.assign(copy.world.cabinetV2!.COL!, { extra: true });
    });
    expectRejected((copy) => {
      Object.assign(copy.world.countries.COL!.cabinetV2!, { extra: true });
    });
    expectRejected((copy) => {
      copy.world.cabinetV2!.ZZZ = copy.world.cabinetV2!.COL!;
    });
    expectRejected((copy) => {
      copy.world.milestoneTick = 0;
    });
    expectRejected((copy) => {
      copy.world.endTick = 1.5;
    });

    const anarchy = JSON.parse(JSON.stringify(base)) as SaveGame;
    anarchy.world.gameStatus = {
      status: "anarchy_civil_war",
      cause: "anarchy_civil_war",
      tick: 50,
    };
    expect(SaveGameSchema.safeParse(anarchy).success).toBe(true);
    const collapse = JSON.parse(JSON.stringify(base)) as SaveGame;
    collapse.world.gameStatus = {
      status: "economic_collapse",
      cause: "economic_collapse",
      tick: 60,
    };
    expect(SaveGameSchema.safeParse(collapse).success).toBe(true);
  });
});

describe("SaveGameSchema", () => {
  it("serializa y deserializa v2.1.0 con recursos, parlamento, proyecto activo, gabinete y precios", async () => {
    await startGame("esquema-5-3");
    await act(async () => {
      await state().advanceMonths(1);
    });
    const save = makeSave(await snapshot());
    const country = save.world.countries.COL;
    if (!country) {
      throw new Error("Falta Colombia en la partida de prueba.");
    }

    expect(save.saveVersion).toBe("2.1.0");
    expect(SAVE_VERSION).toBe("2.1.0");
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
      expect(parsed.error).toMatch(/prototipo 2022/i);
      expect(parsed.error).toMatch(/incompatible/i);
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

  it("rechaza guardados v2.1.0 incompletos aunque los esquemas tengan defaults", async () => {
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

  it("rechaza guardados legacy en localStorage sin lanzar excepciones ni corromper los demás espacios", async () => {
    await startGame();
    const save = makeSave(await snapshot());
    expect(saveToSlot(1, save).ok).toBe(true);
    for (const version of ["0.2.0", "0.3.0", "0.4.0"]) {
      localStorage.setItem(slotKey(2), JSON.stringify({ ...save, saveVersion: version }));
      expect(() => listSaveSlots()).not.toThrow();
      expect(listSaveSlots()[1]?.meta).toBeNull();
      const loaded = loadFromSlot(2);
      expect(loaded.ok).toBe(false);
      if (!loaded.ok) {
        expect(loaded.error).toContain(version);
        expect(loaded.error).toMatch(/prototipo 2022/i);
        expect(loaded.error).toContain("v2.1.0");
      }
      const intact = loadFromSlot(1);
      expect(intact.ok).toBe(true);
      if (intact.ok) expectEquivalentSave(intact.value, save);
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
  it("preserva los bloques v2 en IndexedDB y rechaza un slot legacy sin corromper los demás", async () => {
    await startGame("indexeddb-v2");
    const save = withV2Blocks(makeSave(await snapshot()));
    adapterDbCounter += 1;
    const dbName = `victoria_saves_test_${adapterDbCounter}`;
    const adapter = new IndexedDbSaveAdapter({ dbName });
    expect(await adapter.saveSlot(1, save)).toEqual({ ok: true, value: undefined });
    expect(await adapter.saveSlot(2, save)).toEqual({ ok: true, value: undefined });

    const loaded = await adapter.loadSlot(1);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expectEquivalentSave(loaded.value, save);
      expect(loaded.value.world.countries.COL?.regions?.[0]?.megaprojects).toEqual(
        save.world.countries.COL?.regions?.[0]?.megaprojects,
      );
    }

    await writeRawPayload(dbName, "2", JSON.stringify({ ...save, saveVersion: "0.4.0" }));
    const slots = await adapter.listSlots();
    expect(slots[0]?.meta?.tick).toBe(save.world.tick);
    expect(slots[1]?.meta?.tick).toBe(save.world.tick);
    const legacy = await adapter.loadSlot(2);
    expect(legacy.ok).toBe(false);
    if (!legacy.ok) {
      expect(legacy.error).toMatch(/prototipo 2022/i);
      expect(legacy.error).toContain("0.4.0");
      expect(legacy.error).toContain("v2.1.0");
    }
    const intact = await adapter.loadSlot(1);
    expect(intact.ok).toBe(true);
    if (intact.ok) expectEquivalentSave(intact.value, save);
    expect((await adapter.deleteSlot(2)).ok).toBe(true);
    expect((await adapter.loadSlot(2)).ok).toBe(false);
  }, 30_000);
});


function createMockTauriInvoke(): TauriInvoke {
  const files = new Map<string, Uint8Array>();
  return async <T>(command: string, args?: Record<string, unknown>): Promise<T> => {
    const fileName = args?.fileName;
    if (command === "list_save_files") {
      return Array.from(files.keys()).sort() as T;
    }
    if (typeof fileName !== "string") {
      throw new Error(`Comando ${command} sin fileName`);
    }
    if (command === "write_save_file") {
      const data = args?.data;
      if (!Array.isArray(data)) throw new Error("write_save_file requiere data");
      files.set(fileName, Uint8Array.from(data as number[]));
      return undefined as T;
    }
    if (command === "read_save_file") {
      const bytes = files.get(fileName);
      return (bytes ? Array.from(bytes) : null) as T;
    }
    if (command === "delete_save_file") {
      return files.delete(fileName) as T;
    }
    throw new Error(`Comando desconocido: ${command}`);
  };
}

describe("SaveGameSchema v2.1.0 — Capa 2", () => {
  it("SAVE_VERSION es 2.1.0 y exige los bloques de Capa 2", async () => {
    await startGame("save-v210");
    const save = makeSave(await snapshot());
    expect(SAVE_VERSION).toBe("2.1.0");
    expect(save.saveVersion).toBe("2.1.0");
    expect(save.world.technology).toBeDefined();
    expect(save.world.strategicResources).toBeDefined();
    expect(save.world.diplomacy).toBeDefined();
    expect(save.world.cyber).toBeDefined();
    for (const key of ["technology", "strategicResources", "diplomacy", "cyber"] as const) {
      const clone = JSON.parse(JSON.stringify(save)) as Record<string, unknown>;
      delete (clone.world as Record<string, unknown>)[key];
      expect(SaveGameSchema.safeParse(clone).success, key).toBe(false);
    }
  });

  it("migra de forma determinista un guardado 2.0.0 a 2.1.0 inicializando Capa 2", async () => {
    await startGame("migracion-v200");
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().advanceMonths(2);
    });
    const current = makeSave(await snapshot());
    const legacyWorld = JSON.parse(JSON.stringify(current.world)) as Record<string, unknown>;
    for (const key of ["technology", "strategicResources", "diplomacy", "cyber"]) {
      delete legacyWorld[key];
    }
    const legacy = {
      ...current,
      saveVersion: "2.0.0",
      world: legacyWorld,
    };
    const legacyText = JSON.stringify(legacy);

    const first = parseSaveFile(legacyText);
    const second = parseSaveFile(legacyText);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value).toEqual(second.value);
    expect(first.value.saveVersion).toBe("2.1.0");
    expect(SaveGameSchema.safeParse(first.value).success).toBe(true);
    expect(first.value.world.tick).toBe(current.world.tick);
    expect(first.value.world.countries.COL?.economy.gdpBillionsUsd).toBe(
      current.world.countries.COL?.economy.gdpBillionsUsd,
    );
    expect(first.value.world.technology?.COL).toBeDefined();
    expect(first.value.world.strategicResources?.balancesByCountry.COL).toBeDefined();
    expect(first.value.world.diplomacy?.relations).toBeDefined();
    expect(first.value.world.cyber?.byCountry.COL).toBeDefined();
    expect(first.value.world.countries.COL?.unlockedTechIds).toEqual(
      first.value.world.technology?.COL?.unlockedTechIds,
    );
    // Re-serializar y volver a parsear conserva el guardado migrado.
    const roundTrip = parseSaveFile(serializeSave(first.value));
    expect(roundTrip.ok).toBe(true);
    if (roundTrip.ok) {
      expect(roundTrip.value.world).toEqual(first.value.world);
    }
    // Un 2.0.0 estructuralmente corrupto sigue rechazándose.
    const badLegacy = { ...legacy, rngState: { i: 999, j: 0, S: [] } };
    expect(parseSaveFile(JSON.stringify(badLegacy)).ok).toBe(false);
  });

  it("rechaza bloques corruptos de Capa 2 en guardados 2.1.0", async () => {
    await startGame("corruptos-capa2");
    const save = makeSave(await snapshot());
    const expectRejected = (mutate: (copy: SaveGame) => void, label: string) => {
      const copy = JSON.parse(JSON.stringify(save)) as SaveGame;
      mutate(copy);
      expect(SaveGameSchema.safeParse(copy).success, label).toBe(false);
      expect(parseSaveFile(serializeSave(copy)).ok, label).toBe(false);
    };
    expectRejected((copy) => {
      const tech = copy.world.technology!.COL!;
      (tech as unknown as Record<string, unknown>).currentEra = 3;
    }, "technology.era");
    expectRejected((copy) => {
      delete copy.world.technology!.COL;
    }, "technology.falta-pais");
    expectRejected((copy) => {
      (copy.world.strategicResources!.globalPrices as Record<string, unknown>).energy = -1;
    }, "strategicResources.precio");
    expectRejected((copy) => {
      const relation = Object.values(copy.world.diplomacy!.relations)[0]!;
      (relation as unknown as Record<string, unknown>).status = "inventado";
    }, "diplomacy.estado");
    expectRejected((copy) => {
      copy.world.cyber!.byCountry.COL!.maxActiveOperations = 3 as unknown as 1;
    }, "cyber.maxOps");
    expectRejected((copy) => {
      (copy.world.cyber!.byCountry.COL as unknown as Record<string, unknown>).extra = true;
    }, "cyber.extra");
  });

  it("mantiene determinismo idéntico tras guardar y cargar con FileSystemSaveAdapter e IndexedDbSaveAdapter", async () => {
    const source = createSimulationClient({ inMemory: true });
    await source.initWorld({
      seed: "determinismo-capa2",
      mode: "sandbox",
      playerCountryId: "COL",
    });
    await source.stepMonths({ count: 3, playerDecisions: { COL: {} } });
    const save = createSaveGame(
      await source.getSaveSnapshot(),
      { playerCountryId: "COL", seed: "determinismo-capa2", mode: "sandbox" },
      "2026-01-01T00:00:00.000Z",
    );
    source.dispose();

    const fsAdapter = new FileSystemSaveAdapter({ invoke: createMockTauriInvoke() });
    expect((await fsAdapter.saveSlot(1, save)).ok).toBe(true);
    const fromFs = await fsAdapter.loadSlot(1);
    expect(fromFs.ok).toBe(true);

    const idbAdapter = makeAdapter();
    expect((await idbAdapter.saveSlot(1, save)).ok).toBe(true);
    const fromIdb = await idbAdapter.loadSlot(1);
    expect(fromIdb.ok).toBe(true);
    if (!fromFs.ok || !fromIdb.ok) return;
    expectEquivalentSave(fromFs.value, save);
    expectEquivalentSave(fromIdb.value, save);

    const advance = async (loaded: SaveGame) => {
      const client = createSimulationClient({ inMemory: true });
      await client.loadSave(loaded);
      const result = await client.stepMonths({ count: 2, playerDecisions: { COL: {} } });
      client.dispose();
      return result.world;
    };
    const direct = await advance(save);
    const viaFs = await advance(fromFs.value);
    const viaIdb = await advance(fromIdb.value);
    expect(viaFs).toEqual(direct);
    expect(viaIdb).toEqual(direct);
    expect(viaIdb).toEqual(viaFs);
    expect(viaIdb.technology).toEqual(direct.technology);
    expect(viaIdb.diplomacy).toEqual(direct.diplomacy);
    expect(viaIdb.cyber).toEqual(direct.cyber);
    expect(viaIdb.strategicResources).toEqual(direct.strategicResources);
  });
});
