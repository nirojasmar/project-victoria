import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import {
  AUTOSAVE_FILE_NAME,
  FileSystemSaveAdapter,
  INDEX_FILE_NAME,
  compressSaveText,
  decompressSaveBytes,
  saveSlotFileName,
  type TauriInvoke,
} from "../src/persistence/fileSystemAdapter";
import { createSaveGame, type SaveGame } from "../src/persistence/saveSchema";
import {
  createDefaultSaveAdapter,
  isTauriEnvironment,
  serializeSave,
} from "../src/persistence/storage";
import { IndexedDbSaveAdapter } from "../src/persistence/indexedDbAdapter";
import { createSimulationClient } from "../src/worker/simulationClient";

interface MockFileSystem {
  files: Map<string, Uint8Array>;
  reads: string[];
  writes: string[];
  deletes: string[];
  invoke: TauriInvoke;
  failWritesTo(fileName: string | null): void;
  readJson(fileName: string): Promise<unknown>;
}

function createMockTauriFs(): MockFileSystem {
  const files = new Map<string, Uint8Array>();
  const reads: string[] = [];
  const writes: string[] = [];
  const deletes: string[] = [];
  let failingFile: string | null = null;

  const invoke: TauriInvoke = async <T>(
    command: string,
    args?: Record<string, unknown>,
  ): Promise<T> => {
    const fileName = args?.fileName;
    if (command === "list_save_files") {
      return Array.from(files.keys()).sort() as T;
    }
    if (typeof fileName !== "string") {
      throw new Error(`Comando ${command} sin fileName`);
    }
    if (command === "write_save_file") {
      if (failingFile === fileName) {
        throw new Error(`Fallo simulado al escribir ${fileName}`);
      }
      const data = args?.data;
      if (!Array.isArray(data)) {
        throw new Error("write_save_file requiere data");
      }
      writes.push(fileName);
      // Simula el rename atómico: el archivo sólo cambia si la escritura completa.
      files.set(fileName, Uint8Array.from(data as number[]));
      return undefined as T;
    }
    if (command === "read_save_file") {
      reads.push(fileName);
      const bytes = files.get(fileName);
      return (bytes ? Array.from(bytes) : null) as T;
    }
    if (command === "delete_save_file") {
      deletes.push(fileName);
      return files.delete(fileName) as T;
    }
    throw new Error(`Comando desconocido: ${command}`);
  };

  return {
    files,
    reads,
    writes,
    deletes,
    invoke,
    failWritesTo(fileName) {
      failingFile = fileName;
    },
    async readJson(fileName) {
      const bytes = files.get(fileName);
      if (!bytes) throw new Error(`No existe ${fileName}`);
      return JSON.parse(new TextDecoder().decode(bytes));
    },
  };
}

async function makeSave(tickSeed: string, savedAt: string): Promise<SaveGame> {
  const client = createSimulationClient({ inMemory: true });
  await client.initWorld({
    playerCountryId: "COL",
    mode: "sandbox",
    seed: tickSeed,
  });
  const snapshot = await client.getSaveSnapshot();
  const save = createSaveGame(
    snapshot,
    { playerCountryId: "COL", seed: tickSeed, mode: "sandbox" },
    savedAt,
  );
  client.dispose();
  return save;
}

async function makeSaves(): Promise<{
  first: SaveGame;
  second: SaveGame;
}> {
  const [first, second] = await Promise.all([
    makeSave("fs-adapter-1", "2026-01-01T00:00:00.000Z"),
    (async () => {
      const client = createSimulationClient({ inMemory: true });
      await client.initWorld({
        playerCountryId: "COL",
        mode: "sandbox",
        seed: "fs-adapter-2",
      });
      await client.stepMonths({ count: 2, playerDecisions: { COL: {} } });
      const snapshot = await client.getSaveSnapshot();
      const save = createSaveGame(
        snapshot,
        { playerCountryId: "COL", seed: "fs-adapter-2", mode: "sandbox" },
        "2026-01-02T00:00:00.000Z",
      );
      client.dispose();
      return save;
    })(),
  ]);
  if (!first || !second) {
    throw new Error("No se pudieron crear guardados de prueba");
  }
  return { first, second };
}

const originalTauri = (globalThis as { __TAURI_INTERNALS__?: unknown })
  .__TAURI_INTERNALS__;

afterEach(() => {
  if (originalTauri === undefined) {
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  } else {
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ =
      originalTauri;
  }
});

describe("FileSystemSaveAdapter", () => {
  it("guarda en disco gzip + index.json y recarga con determinismo exacto", async () => {
    const mock = createMockTauriFs();
    const adapter = new FileSystemSaveAdapter({ invoke: mock.invoke });
    const save = await makeSave("fs-roundtrip", "2026-01-01T00:00:00.000Z");

    const result = await adapter.saveSlot(1, save);
    expect(result).toEqual({ ok: true, value: undefined });
    expect(Array.from(mock.files.keys()).sort()).toEqual(
      [INDEX_FILE_NAME, saveSlotFileName(1)].sort(),
    );

    const payloadBytes = mock.files.get(saveSlotFileName(1));
    expect(payloadBytes?.[0]).toBe(0x1f);
    expect(payloadBytes?.[1]).toBe(0x8b);
    const decompressed = await decompressSaveBytes(payloadBytes!);
    expect(decompressed).toBe(serializeSave(save));

    const index = (await mock.readJson(INDEX_FILE_NAME)) as {
      version: number;
      slots: Record<string, { tick: number; savedAt: string }>;
      autosave: unknown;
    };
    expect(index.version).toBe(1);
    expect(index.slots["1"]).toMatchObject({
      tick: save.world.tick,
      playerCountryId: "COL",
      savedAt: save.savedAt,
    });
    expect(index.autosave).toBeNull();

    const loaded = await adapter.loadSlot(1);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.value.world).toEqual(save.world);
      expect(serializeSave(loaded.value)).toBe(serializeSave(save));
    }
  });

  it("sobrescribe un slot conservando un único archivo y actualizando metadatos", async () => {
    const mock = createMockTauriFs();
    const adapter = new FileSystemSaveAdapter({ invoke: mock.invoke });
    const { first, second } = await makeSaves();

    expect((await adapter.saveSlot(2, first)).ok).toBe(true);
    expect((await adapter.saveSlot(2, second)).ok).toBe(true);
    expect(mock.writes.filter((name) => name === saveSlotFileName(2))).toHaveLength(2);
    expect(
      Array.from(mock.files.keys()).filter((name) => name.startsWith("slot_")),
    ).toEqual([saveSlotFileName(2)]);

    const loaded = await adapter.loadSlot(2);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.value.world.tick).toBe(second.world.tick);
      expect(loaded.value.savedAt).toBe("2026-01-02T00:00:00.000Z");
    }
    const slots = await adapter.listSlots();
    expect(slots).toHaveLength(3);
    expect(slots[0]?.meta).toBeNull();
    expect(slots[1]?.meta).toMatchObject({
      tick: second.world.tick,
      savedAt: "2026-01-02T00:00:00.000Z",
    });
    expect(slots[2]?.meta).toBeNull();
  });

  it("lista metadatos desde index.json sin leer los payloads gzip", async () => {
    const mock = createMockTauriFs();
    const adapter = new FileSystemSaveAdapter({ invoke: mock.invoke });
    const { first, second } = await makeSaves();
    await adapter.saveSlot(1, first);
    await adapter.saveSlot(3, second);
    await adapter.saveAutosave(first);
    mock.reads.length = 0;

    const slots = await adapter.listSlots();
    const autosaveMeta = await adapter.getAutosaveMeta();

    expect(mock.reads).toEqual([INDEX_FILE_NAME, INDEX_FILE_NAME]);
    expect(slots.map((slot) => slot.meta?.tick ?? null)).toEqual([
      first.world.tick,
      null,
      second.world.tick,
    ]);
    expect(autosaveMeta?.tick).toBe(first.world.tick);
  });

  it("elimina slots y autosave de index.json y del disco", async () => {
    const mock = createMockTauriFs();
    const adapter = new FileSystemSaveAdapter({ invoke: mock.invoke });
    const { first, second } = await makeSaves();
    await adapter.saveSlot(1, first);
    await adapter.saveSlot(2, second);
    await adapter.saveAutosave(second);

    expect(await adapter.deleteSlot(1)).toEqual({ ok: true, value: undefined });
    expect(mock.deletes).toContain(saveSlotFileName(1));
    expect(mock.files.has(saveSlotFileName(1))).toBe(false);
    const afterDelete = await adapter.listSlots();
    expect(afterDelete[0]?.meta).toBeNull();
    expect(afterDelete[1]?.meta?.tick).toBe(second.world.tick);

    expect(await adapter.deleteAutosave()).toEqual({ ok: true, value: undefined });
    expect(mock.deletes).toContain(AUTOSAVE_FILE_NAME);
    expect(await adapter.getAutosaveMeta()).toBeNull();
    expect(await adapter.loadAutosave()).toEqual({
      ok: false,
      error: "No hay ninguna partida guardada en este espacio.",
    });
  });

  it("guarda, carga y sobrescribe el autoguardado en autosave.neoworld.json.gz", async () => {
    const mock = createMockTauriFs();
    const adapter = new FileSystemSaveAdapter({ invoke: mock.invoke });
    const { first, second } = await makeSaves();

    expect((await adapter.saveAutosave(first)).ok).toBe(true);
    expect(mock.files.has(AUTOSAVE_FILE_NAME)).toBe(true);
    expect((await adapter.getAutosaveMeta())?.savedAt).toBe(first.savedAt);

    expect((await adapter.saveAutosave(second)).ok).toBe(true);
    expect((await adapter.getAutosaveMeta())?.savedAt).toBe(second.savedAt);
    const loaded = await adapter.loadAutosave();
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.value.world.tick).toBe(second.world.tick);
    }
  });

  it("mantiene atomicidad: escribe payload antes de index.json y no corrompe el índice si falla", async () => {
    const mock = createMockTauriFs();
    const adapter = new FileSystemSaveAdapter({ invoke: mock.invoke });
    const { first, second } = await makeSaves();
    await adapter.saveSlot(1, first);
    mock.writes.length = 0;

    const beforeIndex = mock.files.get(INDEX_FILE_NAME)!.slice();
    mock.failWritesTo(INDEX_FILE_NAME);
    const failed = await adapter.saveSlot(1, second);
    expect(failed).toEqual({
      ok: false,
      error: "No se pudo guardar la partida en el almacenamiento del navegador.",
    });
    expect(mock.writes).toEqual([saveSlotFileName(1)]);
    expect(mock.files.get(INDEX_FILE_NAME)).toEqual(beforeIndex);

    const slotsAfterFailure = await adapter.listSlots();
    expect(slotsAfterFailure[0]?.meta?.savedAt).toBe(first.savedAt);

    // Un fallo escribiendo el payload no llega a tocar index.json.
    mock.failWritesTo(saveSlotFileName(2));
    mock.writes.length = 0;
    const failedPayload = await adapter.saveSlot(2, second);
    expect(failedPayload.ok).toBe(false);
    expect(mock.writes).toEqual([]);
    expect(mock.files.has(saveSlotFileName(2))).toBe(false);
    expect(mock.files.get(INDEX_FILE_NAME)).toEqual(beforeIndex);
  });

  it("rechaza slots inválidos y entradas corruptas sin lanzar excepciones", async () => {
    const mock = createMockTauriFs();
    const adapter = new FileSystemSaveAdapter({ invoke: mock.invoke });
    const save = await makeSave("fs-invalid", "2026-01-01T00:00:00.000Z");

    expect(await adapter.saveSlot(0, save)).toEqual({
      ok: false,
      error: "El espacio de guardado no es válido.",
    });
    expect(await adapter.loadSlot(4)).toEqual({
      ok: false,
      error: "El espacio de guardado no es válido.",
    });
    expect(await adapter.deleteSlot(-1)).toEqual({
      ok: false,
      error: "El espacio de guardado no es válido.",
    });

    mock.files.set(
      INDEX_FILE_NAME,
      new TextEncoder().encode("{ roto"),
    );
    expect(await adapter.listSlots()).toEqual([
      { slot: 1, meta: null },
      { slot: 2, meta: null },
      { slot: 3, meta: null },
    ]);

    mock.files.set(
      saveSlotFileName(1),
      new TextEncoder().encode("no es gzip"),
    );
    const loaded = await adapter.loadSlot(1);
    expect(loaded.ok).toBe(false);
  });

  it("comprime y descomprime gzip compatible en entorno jsdom", async () => {
    const text = JSON.stringify({ hola: "NeoWorld", repetido: "x".repeat(2000) });
    const compressed = await compressSaveText(text);
    expect(compressed[0]).toBe(0x1f);
    expect(compressed[1]).toBe(0x8b);
    expect(await decompressSaveBytes(compressed)).toBe(text);
  });
});

describe("detección de entorno en storage.ts", () => {
  it("usa FileSystemSaveAdapter cuando existe __TAURI_INTERNALS__", () => {
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: async () => null,
    };
    expect(isTauriEnvironment()).toBe(true);
    expect(createDefaultSaveAdapter()).toBeInstanceOf(FileSystemSaveAdapter);
  });

  it("usa IndexedDbSaveAdapter en navegador sin runtime Tauri", () => {
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    expect(isTauriEnvironment()).toBe(false);
    expect(createDefaultSaveAdapter()).toBeInstanceOf(IndexedDbSaveAdapter);
  });
});
