import { FileSystemSaveAdapter } from "./fileSystemAdapter";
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
export {
  AUTOSAVE_FILE_NAME,
  FileSystemSaveAdapter,
  INDEX_FILE_NAME,
  compressSaveText,
  decompressSaveBytes,
  saveSlotFileName,
  type FileSystemSaveAdapterOptions,
  type TauriInvoke,
} from "./fileSystemAdapter";

/** True dentro del runtime de Tauri v2 (WebView con `__TAURI_INTERNALS__`). */
export function isTauriEnvironment(): boolean {
  const scope = globalThis as {
    __TAURI_INTERNALS__?: unknown;
    window?: { __TAURI_INTERNALS__?: unknown };
  };
  return Boolean(scope.__TAURI_INTERNALS__ || scope.window?.__TAURI_INTERNALS__);
}

/**
 * Adapter por defecto: disco atómico en Tauri, IndexedDB en navegador y
 * localStorage como fallback sin IndexedDB.
 */
export function createDefaultSaveAdapter(): SaveStorageAdapter {
  if (isTauriEnvironment()) {
    return new FileSystemSaveAdapter();
  }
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
