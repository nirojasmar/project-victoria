import type { SimulationMode } from "@victoria/engine";
import { parseSaveFile, serializeSaveFile, type SaveGame } from "./saveSchema";

export const AUTOSAVE_KEY = "victoria_autosave";
export const SAVE_KEY_PREFIX = "victoria_save_";
export const SAVE_SLOTS = 3;

export const INVALID_SLOT_ERROR = "El espacio de guardado no es válido.";
export const STORAGE_ERROR = "No se pudo acceder al almacenamiento del navegador.";
export const QUOTA_ERROR =
  "No se pudo guardar: el almacenamiento del navegador está lleno. Libera espacio e inténtalo de nuevo.";
export const SAVE_ERROR = "No se pudo guardar la partida en el almacenamiento del navegador.";
export const EMPTY_ERROR = "No hay ninguna partida guardada en este espacio.";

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

/** Contrato de persistencia de partidas. Todas las operaciones son asíncronas. */
export interface SaveStorageAdapter {
  listSlots(): Promise<SaveSlotInfo[]>;
  getAutosaveMeta(): Promise<SaveMeta | null>;
  saveSlot(slot: number, save: SaveGame): Promise<StorageResult<void>>;
  loadSlot(slot: number): Promise<StorageResult<SaveGame>>;
  deleteSlot(slot: number): Promise<StorageResult<void>>;
  saveAutosave(save: SaveGame): Promise<StorageResult<void>>;
  loadAutosave(): Promise<StorageResult<SaveGame>>;
  deleteAutosave(): Promise<StorageResult<void>>;
  estimateUsage?(): Promise<number>;
}

export function shouldAutosave(tick: number, previousTick = tick - 1): boolean {
  if (previousTick < 0 || tick <= previousTick) {
    return false;
  }
  return Math.floor(tick / 3) > Math.floor(previousTick / 3);
}

export function slotKey(slot: number): string {
  return `${SAVE_KEY_PREFIX}${slot}`;
}

export function isValidSlot(slot: number): boolean {
  return Number.isInteger(slot) && slot >= 1 && slot <= SAVE_SLOTS;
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

export function isQuotaError(error: unknown): boolean {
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
    storage.value.setItem(key, serializeSaveFile(save));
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
  return parseSaveFile(raw);
}

function removeKey(key: string): StorageResult<void> {
  const storage = getStorage();
  if (!storage.ok) {
    return storage;
  }
  try {
    storage.value.removeItem(key);
    return { ok: true, value: undefined };
  } catch {
    return { ok: false, error: STORAGE_ERROR };
  }
}

export function saveMetaFromSave(save: SaveGame): SaveMeta {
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
  return result.ok ? saveMetaFromSave(result.value) : null;
}

export function saveToSlot(slot: number, save: SaveGame): StorageResult<void> {
  if (!isValidSlot(slot)) {
    return { ok: false, error: INVALID_SLOT_ERROR };
  }
  return writeSave(slotKey(slot), save);
}

export function loadFromSlot(slot: number): StorageResult<SaveGame> {
  if (!isValidSlot(slot)) {
    return { ok: false, error: INVALID_SLOT_ERROR };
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

export function deleteSlot(slot: number): StorageResult<void> {
  if (!isValidSlot(slot)) {
    return { ok: false, error: INVALID_SLOT_ERROR };
  }
  return removeKey(slotKey(slot));
}

export function deleteAutosave(): StorageResult<void> {
  return removeKey(AUTOSAVE_KEY);
}

/** Fallback síncrono para navegadores sin IndexedDB. */
export class LocalStorageAdapter implements SaveStorageAdapter {
  async listSlots(): Promise<SaveSlotInfo[]> {
    return listSaveSlots();
  }

  async getAutosaveMeta(): Promise<SaveMeta | null> {
    return listAutosave();
  }

  async saveSlot(slot: number, save: SaveGame): Promise<StorageResult<void>> {
    return saveToSlot(slot, save);
  }

  async loadSlot(slot: number): Promise<StorageResult<SaveGame>> {
    return loadFromSlot(slot);
  }

  async deleteSlot(slot: number): Promise<StorageResult<void>> {
    return deleteSlot(slot);
  }

  async saveAutosave(save: SaveGame): Promise<StorageResult<void>> {
    return saveAutosave(save);
  }

  async loadAutosave(): Promise<StorageResult<SaveGame>> {
    return loadAutosave();
  }

  async deleteAutosave(): Promise<StorageResult<void>> {
    return deleteAutosave();
  }
}
