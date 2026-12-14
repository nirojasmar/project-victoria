import { parseSaveFile, serializeSaveFile, type SaveGame } from "./saveSchema";
import {
  AUTOSAVE_KEY,
  EMPTY_ERROR,
  INVALID_SLOT_ERROR,
  QUOTA_ERROR,
  SAVE_ERROR,
  SAVE_KEY_PREFIX,
  SAVE_SLOTS,
  STORAGE_ERROR,
  isQuotaError,
  isValidSlot,
  saveMetaFromSave,
  slotKey,
  type SaveMeta,
  type SaveSlotInfo,
  type SaveStorageAdapter,
  type StorageResult,
} from "./storageAdapter";

export const SAVES_DB_NAME = "victoria_saves_db";
export const SAVES_DB_VERSION = 1;
export const SAVE_META_STORE = "save_meta";
export const SAVE_PAYLOAD_STORE = "save_payloads";

const AUTOSAVE_DB_KEY = "autosave";

export interface IndexedDbSaveAdapterOptions {
  /** Nombre de base de datos, útil para aislar pruebas. */
  dbName?: string;
  /** Factoría inyectable, útil para pruebas. */
  factory?: IDBFactory;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error(STORAGE_ERROR));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error(STORAGE_ERROR));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error(STORAGE_ERROR));
  });
}

/**
 * Guardados en IndexedDB: metadatos y payloads en stores separados para que
 * listar espacios no deserialice partidas completas.
 */
export class IndexedDbSaveAdapter implements SaveStorageAdapter {
  private readonly dbName: string;
  private readonly factory: IDBFactory | undefined;
  private dbPromise: Promise<IDBDatabase> | null = null;
  private migrationPromise: Promise<void> | null = null;

  constructor(options: IndexedDbSaveAdapterOptions = {}) {
    this.dbName = options.dbName ?? SAVES_DB_NAME;
    this.factory = options.factory;
  }

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) {
      return this.dbPromise;
    }
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const factory =
        this.factory ??
        (typeof indexedDB === "undefined" ? undefined : indexedDB);
      if (!factory) {
        reject(new Error(STORAGE_ERROR));
        return;
      }
      const request = factory.open(this.dbName, SAVES_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SAVE_META_STORE)) {
          db.createObjectStore(SAVE_META_STORE);
        }
        if (!db.objectStoreNames.contains(SAVE_PAYLOAD_STORE)) {
          db.createObjectStore(SAVE_PAYLOAD_STORE);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        let forgotten = false;
        const forget = () => {
          if (forgotten) {
            return;
          }
          forgotten = true;
          this.dbPromise = null;
          this.migrationPromise = null;
          db.close();
        };
        db.onversionchange = forget;
        db.onclose = forget;
        resolve(db);
      };
      request.onerror = () => reject(request.error ?? new Error(STORAGE_ERROR));
    });
    this.dbPromise = opening.catch((error: unknown) => {
      this.dbPromise = null;
      throw error;
    });
    return this.dbPromise;
  }

  private async database(): Promise<IDBDatabase> {
    const db = await this.open();
    await this.migrateLegacy(db);
    return db;
  }

  private migrateLegacy(db: IDBDatabase): Promise<void> {
    if (!this.migrationPromise) {
      this.migrationPromise = this.runLegacyMigration(db).catch((error) => {
        this.migrationPromise = null;
        throw error;
      });
    }
    return this.migrationPromise;
  }

  /**
   * Migra las claves antiguas de localStorage. Cada payload se escribe de forma
   * atómica antes de borrar su clave heredada, y solo si aún no existe en IDB.
   */
  private async runLegacyMigration(db: IDBDatabase): Promise<void> {
    if (typeof localStorage === "undefined") {
      return;
    }
    const legacyKeys = [
      AUTOSAVE_KEY,
      ...Array.from({ length: SAVE_SLOTS }, (_, index) => slotKey(index + 1)),
    ];
    let failed = false;
    for (const legacyKey of legacyKeys) {
      let raw: string | null;
      try {
        raw = localStorage.getItem(legacyKey);
      } catch {
        continue;
      }
      if (raw === null) {
        continue;
      }
      const parsed = parseSaveFile(raw);
      if (!parsed.ok) {
        continue;
      }
      const targetKey =
        legacyKey === AUTOSAVE_KEY
          ? AUTOSAVE_DB_KEY
          : legacyKey.slice(SAVE_KEY_PREFIX.length);
      try {
        await this.migrateLegacyRecord(db, targetKey, parsed.value);
        localStorage.removeItem(legacyKey);
      } catch {
        // Conserva la copia heredada si la escritura no se confirma.
        failed = true;
      }
    }
    if (failed) {
      // Permite reintentar en la próxima operación las claves que quedaron pendientes.
      this.migrationPromise = null;
    }
  }

  /**
   * Comprueba la existencia de la meta y escribe payload y meta en una única
   * transacción: otra pestaña no puede intercalar un guardado más nuevo.
   */
  private async migrateLegacyRecord(
    db: IDBDatabase,
    key: string,
    save: SaveGame,
  ): Promise<void> {
    const payload = serializeSaveFile(save);
    const transaction = db.transaction(
      [SAVE_META_STORE, SAVE_PAYLOAD_STORE],
      "readwrite",
    );
    const done = transactionDone(transaction);
    const metaStore = transaction.objectStore(SAVE_META_STORE);
    const payloadStore = transaction.objectStore(SAVE_PAYLOAD_STORE);
    const existing = metaStore.get(key);
    existing.onsuccess = () => {
      if (existing.result !== undefined) {
        return;
      }
      try {
        payloadStore.put(payload, key);
        metaStore.put(saveMetaFromSave(save), key);
      } catch {
        transaction.abort();
      }
    };
    await done;
  }

  private async readMetaRecord(
    db: IDBDatabase,
    key: string,
  ): Promise<SaveMeta | null> {
    const transaction = db.transaction(SAVE_META_STORE, "readonly");
    const meta = await requestResult<SaveMeta | undefined>(
      transaction.objectStore(SAVE_META_STORE).get(key),
    );
    return meta ?? null;
  }

  private async readMeta(key: string): Promise<SaveMeta | null> {
    const db = await this.database();
    return this.readMetaRecord(db, key);
  }

  private async writeRecord(
    db: IDBDatabase,
    key: string,
    save: SaveGame,
  ): Promise<void> {
    const payload = serializeSaveFile(save);
    const transaction = db.transaction(
      [SAVE_META_STORE, SAVE_PAYLOAD_STORE],
      "readwrite",
    );
    const done = transactionDone(transaction);
    transaction.objectStore(SAVE_PAYLOAD_STORE).put(payload, key);
    transaction.objectStore(SAVE_META_STORE).put(saveMetaFromSave(save), key);
    await done;
  }

  private async saveRecord(
    key: string,
    save: SaveGame,
  ): Promise<StorageResult<void>> {
    try {
      const db = await this.database();
      await this.writeRecord(db, key, save);
      return { ok: true, value: undefined };
    } catch (error) {
      return {
        ok: false,
        error: isQuotaError(error) ? QUOTA_ERROR : SAVE_ERROR,
      };
    }
  }

  private async loadRecord(key: string): Promise<StorageResult<SaveGame>> {
    try {
      const db = await this.database();
      const transaction = db.transaction(SAVE_PAYLOAD_STORE, "readonly");
      const raw = await requestResult<string | undefined>(
        transaction.objectStore(SAVE_PAYLOAD_STORE).get(key),
      );
      if (typeof raw !== "string") {
        return { ok: false, error: EMPTY_ERROR };
      }
      return parseSaveFile(raw);
    } catch {
      return { ok: false, error: STORAGE_ERROR };
    }
  }

  private async deleteRecord(key: string): Promise<StorageResult<void>> {
    try {
      const db = await this.database();
      const transaction = db.transaction(
        [SAVE_META_STORE, SAVE_PAYLOAD_STORE],
        "readwrite",
      );
      const done = transactionDone(transaction);
      transaction.objectStore(SAVE_PAYLOAD_STORE).delete(key);
      transaction.objectStore(SAVE_META_STORE).delete(key);
      await done;
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, error: STORAGE_ERROR };
    }
  }

  async listSlots(): Promise<SaveSlotInfo[]> {
    try {
      const db = await this.database();
      const transaction = db.transaction(SAVE_META_STORE, "readonly");
      const store = transaction.objectStore(SAVE_META_STORE);
      const requests = Array.from({ length: SAVE_SLOTS }, (_, index) =>
        requestResult<SaveMeta | undefined>(store.get(String(index + 1))),
      );
      const metas = await Promise.all(requests);
      return metas.map((meta, index) => ({
        slot: index + 1,
        meta: meta ?? null,
      }));
    } catch {
      return Array.from({ length: SAVE_SLOTS }, (_, index) => ({
        slot: index + 1,
        meta: null,
      }));
    }
  }

  async getAutosaveMeta(): Promise<SaveMeta | null> {
    try {
      return await this.readMeta(AUTOSAVE_DB_KEY);
    } catch {
      return null;
    }
  }

  async saveSlot(slot: number, save: SaveGame): Promise<StorageResult<void>> {
    if (!isValidSlot(slot)) {
      return { ok: false, error: INVALID_SLOT_ERROR };
    }
    return this.saveRecord(String(slot), save);
  }

  async loadSlot(slot: number): Promise<StorageResult<SaveGame>> {
    if (!isValidSlot(slot)) {
      return { ok: false, error: INVALID_SLOT_ERROR };
    }
    return this.loadRecord(String(slot));
  }

  async deleteSlot(slot: number): Promise<StorageResult<void>> {
    if (!isValidSlot(slot)) {
      return { ok: false, error: INVALID_SLOT_ERROR };
    }
    return this.deleteRecord(String(slot));
  }

  async saveAutosave(save: SaveGame): Promise<StorageResult<void>> {
    return this.saveRecord(AUTOSAVE_DB_KEY, save);
  }

  async loadAutosave(): Promise<StorageResult<SaveGame>> {
    return this.loadRecord(AUTOSAVE_DB_KEY);
  }

  async deleteAutosave(): Promise<StorageResult<void>> {
    return this.deleteRecord(AUTOSAVE_DB_KEY);
  }

  async estimateUsage(): Promise<number> {
    try {
      if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
        return 0;
      }
      const estimate = await navigator.storage.estimate();
      return estimate.usage ?? 0;
    } catch {
      return 0;
    }
  }
}
