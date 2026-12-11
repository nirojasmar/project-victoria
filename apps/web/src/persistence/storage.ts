import { IndexedDbSaveAdapter } from "./indexedDbAdapter";
import {
  LocalStorageAdapter,
  type SaveStorageAdapter,
  type StorageResult,
} from "./storageAdapter";
import type { SaveGame } from "./saveSchema";
import { serializeSaveFile } from "./saveSchema";

export {
  AUTOSAVE_KEY,
  EMPTY_ERROR,
  INVALID_SLOT_ERROR,
  QUOTA_ERROR,
  SAVE_ERROR,
  SAVE_KEY_PREFIX,
  SAVE_SLOTS,
  STORAGE_ERROR,
  deleteAutosave,
  deleteSlot,
  isQuotaError,
  isValidSlot,
  listAutosave,
  listSaveSlots,
  loadAutosave,
  loadFromSlot,
  saveAutosave,
  saveMetaFromSave,
  saveToSlot,
  shouldAutosave,
  slotKey,
  LocalStorageAdapter,
} from "./storageAdapter";
export type {
  SaveMeta,
  SaveSlotInfo,
  SaveStorageAdapter,
  StorageResult,
} from "./storageAdapter";
export { parseSaveFile } from "./saveSchema";

/**
 * Adapter por defecto: IndexedDB cuando está disponible y localStorage como
 * fallback seguro.
 */
export function createDefaultSaveAdapter(): SaveStorageAdapter {
  if (typeof indexedDB === "undefined") {
    return new LocalStorageAdapter();
  }
  return new IndexedDbSaveAdapter();
}

export const defaultSaveAdapter: SaveStorageAdapter = createDefaultSaveAdapter();

export function serializeSave(save: SaveGame): string {
  return serializeSaveFile(save);
}

/** Descarga el guardado como `.json`. */
export function downloadSaveFile(save: SaveGame): StorageResult<string> {
  try {
    const filename = `victoria-${save.playerCountryId}-sem-${save.world.tick}.json`;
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
