import type { SimulationMode } from "@victoria/engine";
import { SaveGameSchema, SAVE_VERSION, type SaveGame } from "./saveSchema";

export const AUTOSAVE_KEY = "victoria_autosave";
export const SAVE_KEY_PREFIX = "victoria_save_";
export const SAVE_SLOTS = 3;

export type StorageResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export interface SaveMeta {
  tick: number;
  date: string;
  mode: SimulationMode;
  playerCountryId: string;
  savedAt: string;
}

export interface SaveSlotInfo {
  slot: number;
  meta: SaveMeta | null;
}

const STORAGE_ERROR = "No se pudo acceder al almacenamiento del navegador.";
const QUOTA_ERROR =
  "No se pudo guardar: el almacenamiento del navegador está lleno. Libera espacio e inténtalo de nuevo.";
const SAVE_ERROR = "No se pudo guardar la partida en el almacenamiento del navegador.";
const EMPTY_ERROR = "No hay ninguna partida guardada en este espacio.";
const CORRUPT_ERROR = "El guardado está dañado o es incompatible con esta versión.";

export function shouldAutosave(tick: number, previousTick = tick - 1): boolean {
  if (previousTick < 0 || tick <= previousTick) {
    return false;
  }
  return Math.floor(tick / 3) > Math.floor(previousTick / 3);
}

export function slotKey(slot: number): string {
  return `${SAVE_KEY_PREFIX}${slot}`;
}

function getStorage(): StorageResult<Storage> {
  try {
    if (typeof localStorage === "undefined") {
      return { ok: false, error: STORAGE_ERROR };
    }
    return { ok: true, value: localStorage };
  } catch {
    return { ok: false, error: STORAGE_ERROR };
  }
}

function isQuotaError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "QuotaExceededError" ||
    candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

function writeSave(key: string, save: SaveGame): StorageResult<void> {
  const storage = getStorage();
  if (!storage.ok) {
    return storage;
  }
  try {
    storage.value.setItem(key, JSON.stringify(save));
    return { ok: true, value: undefined };
  } catch (error) {
    return { ok: false, error: isQuotaError(error) ? QUOTA_ERROR : SAVE_ERROR };
  }
}

function readSave(key: string): StorageResult<SaveGame> {
  const storage = getStorage();
  if (!storage.ok) {
    return storage;
  }
  let raw: string | null;
  try {
    raw = storage.value.getItem(key);
  } catch {
    return { ok: false, error: STORAGE_ERROR };
  }
  if (raw === null) {
    return { ok: false, error: EMPTY_ERROR };
  }
  const parsed = parseSaveFile(raw);
  if (!parsed.ok) {
    return { ok: false, error: CORRUPT_ERROR };
  }
  return parsed;
}

function saveMeta(save: SaveGame): SaveMeta {
  return {
    tick: save.world.tick,
    date: save.history.dates.at(-1) ?? "",
    mode: save.world.mode,
    playerCountryId: save.playerCountryId,
    savedAt: save.savedAt,
  };
}

function readMeta(key: string): SaveMeta | null {
  const result = readSave(key);
  return result.ok ? saveMeta(result.value) : null;
}

export function saveToSlot(slot: number, save: SaveGame): StorageResult<void> {
  if (!Number.isInteger(slot) || slot < 1 || slot > SAVE_SLOTS) {
    return { ok: false, error: "El espacio de guardado no es válido." };
  }
  return writeSave(slotKey(slot), save);
}

export function loadFromSlot(slot: number): StorageResult<SaveGame> {
  if (!Number.isInteger(slot) || slot < 1 || slot > SAVE_SLOTS) {
    return { ok: false, error: "El espacio de guardado no es válido." };
  }
  return readSave(slotKey(slot));
}

export function saveAutosave(save: SaveGame): StorageResult<void> {
  return writeSave(AUTOSAVE_KEY, save);
}

export function loadAutosave(): StorageResult<SaveGame> {
  return readSave(AUTOSAVE_KEY);
}

export function listSaveSlots(): SaveSlotInfo[] {
  return Array.from({ length: SAVE_SLOTS }, (_, index) => {
    const slot = index + 1;
    return { slot, meta: readMeta(slotKey(slot)) };
  });
}

export function listAutosave(): SaveMeta | null {
  return readMeta(AUTOSAVE_KEY);
}

/** Parsea y valida JSON de archivo sin tocar la partida en curso. */
export function parseSaveFile(text: string): StorageResult<SaveGame> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "El archivo no es un guardado válido: el JSON está malformado.",
    };
  }
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "saveVersion" in parsed &&
    (parsed as { saveVersion?: unknown }).saveVersion !== SAVE_VERSION
  ) {
    return {
      ok: false,
      error: `El guardado usa la versión ${String(
        (parsed as { saveVersion?: unknown }).saveVersion,
      )}; esta app requiere ${SAVE_VERSION}. Los guardados de versiones anteriores, como v0.1.0, no son compatibles.`,
    };
  }
  const result = SaveGameSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      error: "El archivo no es un guardado válido o está dañado.",
    };
  }
  return { ok: true, value: result.data };
}

export function serializeSave(save: SaveGame): string {
  return JSON.stringify(save, null, 2);
}

/** Descarga el guardado como `.json`. */
export function downloadSaveFile(save: SaveGame): StorageResult<string> {
  try {
    const filename = `victoria-${save.playerCountryId}-mes-${save.world.tick}.json`;
    const blob = new Blob([serializeSave(save)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
    return { ok: true, value: filename };
  } catch {
    return { ok: false, error: "No se pudo descargar el archivo de guardado." };
  }
}
