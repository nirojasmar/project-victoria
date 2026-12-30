import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { parseSaveFile, serializeSaveFile, type SaveGame } from "./saveSchema";
import {
  EMPTY_ERROR,
  INVALID_SLOT_ERROR,
  SAVE_ERROR,
  SAVE_SLOTS,
  STORAGE_ERROR,
  isValidSlot,
  saveMetaFromSave,
  type SaveMeta,
  type SaveSlotInfo,
  type SaveStorageAdapter,
  type StorageResult,
} from "./storageAdapter";

export const INDEX_FILE_NAME = "index.json";
export const AUTOSAVE_FILE_NAME = "autosave.neoworld.json.gz";
export const SAVE_FILE_SUFFIX = ".neoworld.json.gz";
export const SAVE_INDEX_VERSION = 1;

export type TauriInvoke = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export interface FileSystemSaveAdapterOptions {
  /** Invocador de comandos Tauri inyectable para pruebas. */
  invoke?: TauriInvoke;
}

interface SaveIndex {
  version: typeof SAVE_INDEX_VERSION;
  slots: Record<string, SaveMeta>;
  autosave: SaveMeta | null;
}

export function saveSlotFileName(slot: number): string {
  return `slot_${slot}${SAVE_FILE_SUFFIX}`;
}

function emptyIndex(): SaveIndex {
  return { version: SAVE_INDEX_VERSION, slots: {}, autosave: null };
}

function isSaveMeta(value: unknown): value is SaveMeta {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const meta = value as Record<string, unknown>;
  return (
    typeof meta.tick === "number" &&
    Number.isFinite(meta.tick) &&
    typeof meta.date === "string" &&
    (meta.mode === "sandbox" || meta.mode === "historical_2022") &&
    typeof meta.playerCountryId === "string" &&
    typeof meta.savedAt === "string"
  );
}

function parseIndex(raw: string): SaveIndex {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyIndex();
  }
  if (typeof parsed !== "object" || parsed === null) {
    return emptyIndex();
  }
  const candidate = parsed as Record<string, unknown>;
  if (candidate.version !== SAVE_INDEX_VERSION) {
    return emptyIndex();
  }
  const slots: Record<string, SaveMeta> = {};
  if (typeof candidate.slots === "object" && candidate.slots !== null) {
    for (const [key, value] of Object.entries(
      candidate.slots as Record<string, unknown>,
    )) {
      if (isSaveMeta(value)) {
        slots[key] = value;
      }
    }
  }
  return {
    version: SAVE_INDEX_VERSION,
    slots,
    autosave: isSaveMeta(candidate.autosave) ? candidate.autosave : null,
  };
}

const GZIP_HEADER = [0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff];
const GZIP_STORED_MAX = 0xffff;

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Gzip válido con bloques `stored` (sin DEFLATE) para entornos sin CompressionStream. */
function gzipStored(bytes: Uint8Array): Uint8Array {
  const blockCount = Math.max(1, Math.ceil(bytes.length / GZIP_STORED_MAX));
  const out = new Uint8Array(10 + bytes.length + blockCount * 5 + 8);
  out.set(GZIP_HEADER, 0);
  let offset = 10;
  let sourceOffset = 0;
  for (let block = 0; block < blockCount; block += 1) {
    const length = Math.min(GZIP_STORED_MAX, bytes.length - sourceOffset);
    out[offset] = block === blockCount - 1 ? 0x01 : 0x00;
    out[offset + 1] = length & 0xff;
    out[offset + 2] = (length >>> 8) & 0xff;
    out[offset + 3] = ~length & 0xff;
    out[offset + 4] = (~length >>> 8) & 0xff;
    out.set(bytes.subarray(sourceOffset, sourceOffset + length), offset + 5);
    offset += 5 + length;
    sourceOffset += length;
  }
  const view = new DataView(out.buffer);
  view.setUint32(offset, crc32(bytes), true);
  view.setUint32(offset + 4, bytes.length >>> 0, true);
  return out;
}

/** Descomprime un gzip `stored` cuando no existe DecompressionStream. */
function gunzipStored(bytes: Uint8Array): Uint8Array {
  const headerOk =
    bytes.length >= 18 &&
    GZIP_HEADER.every((value, index) => bytes[index] === value);
  if (!headerOk) {
    throw new Error("Gzip inválido");
  }
  const chunks: Uint8Array[] = [];
  let offset = 10;
  let finished = false;
  while (!finished) {
    const header = bytes[offset];
    if (header === undefined) {
      throw new Error("Gzip truncado");
    }
    offset += 1;
    finished = (header & 0x01) === 0x01;
    if ((header & 0x06) !== 0) {
      throw new Error("Compresión DEFLATE no soportada sin DecompressionStream");
    }
    const length = (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
    const paddedOffset = offset + 4;
    if (paddedOffset + length > bytes.length) {
      throw new Error("Gzip truncado");
    }
    chunks.push(bytes.subarray(paddedOffset, paddedOffset + length));
    offset = paddedOffset + length;
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}

async function runStream(
  stream: CompressionStream | DecompressionStream,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  const input = new Uint8Array(bytes);
  const writer = stream.writable.getWriter();
  let writeError: unknown;
  const writing = (async () => {
    try {
      await writer.write(input);
      await writer.close();
    } catch (error) {
      writeError = error;
    }
  })();
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
  }
  await writing;
  if (writeError !== undefined) {
    throw writeError;
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    result.set(chunk, cursor);
    cursor += chunk.length;
  }
  return result;
}

export async function compressSaveText(text: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream === "undefined") {
    return gzipStored(bytes);
  }
  return runStream(new CompressionStream("gzip"), bytes);
}

export async function decompressSaveBytes(
  bytes: Uint8Array,
): Promise<string> {
  if (typeof DecompressionStream === "undefined") {
    return new TextDecoder().decode(gunzipStored(bytes));
  }
  const decompressed = await runStream(new DecompressionStream("gzip"), bytes);
  return new TextDecoder().decode(decompressed);
}

/**
 * Guardados en disco nativo vía comandos Tauri: `index.json` con metadatos y
 * payloads gzip por slot. Las escrituras se delegan a comandos atómicos
 * (`.tmp` → rename) y validados en Rust para evitar path traversal.
 */
export class FileSystemSaveAdapter implements SaveStorageAdapter {
  private readonly invoke: TauriInvoke;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: FileSystemSaveAdapterOptions = {}) {
    this.invoke =
      options.invoke ??
      ((command, args) => tauriInvoke(command, args));
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async readIndex(): Promise<SaveIndex> {
    const raw = await this.invoke<number[] | null>("read_save_file", {
      fileName: INDEX_FILE_NAME,
    });
    if (raw === null || raw === undefined) {
      return emptyIndex();
    }
    return parseIndex(new TextDecoder().decode(Uint8Array.from(raw)));
  }

  private async writeIndex(index: SaveIndex): Promise<void> {
    const bytes = new TextEncoder().encode(JSON.stringify(index));
    await this.invoke("write_save_file", {
      fileName: INDEX_FILE_NAME,
      data: Array.from(bytes),
    });
  }

  private async writeRecord(
    fileKey: string,
    fileName: string,
    save: SaveGame,
  ): Promise<StorageResult<void>> {
    try {
      const index = await this.readIndex();
      const bytes = await compressSaveText(serializeSaveFile(save));
      await this.invoke("write_save_file", {
        fileName,
        data: Array.from(bytes),
      });
      const meta = saveMetaFromSave(save);
      if (fileKey === AUTOSAVE_FILE_NAME) {
        index.autosave = meta;
      } else {
        index.slots[fileKey] = meta;
      }
      await this.writeIndex(index);
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, error: SAVE_ERROR };
    }
  }

  private async loadRecord(fileName: string): Promise<StorageResult<SaveGame>> {
    try {
      const raw = await this.invoke<number[] | null>("read_save_file", {
        fileName,
      });
      if (raw === null || raw === undefined || raw.length === 0) {
        return { ok: false, error: EMPTY_ERROR };
      }
      const text = await decompressSaveBytes(Uint8Array.from(raw));
      return parseSaveFile(text);
    } catch {
      return { ok: false, error: STORAGE_ERROR };
    }
  }

  private async deleteRecord(
    fileKey: string,
    fileName: string,
  ): Promise<StorageResult<void>> {
    try {
      const index = await this.readIndex();
      let changed = false;
      if (fileKey === AUTOSAVE_FILE_NAME) {
        if (index.autosave !== null) {
          index.autosave = null;
          changed = true;
        }
      } else if (fileKey in index.slots) {
        delete index.slots[fileKey];
        changed = true;
      }
      if (changed) {
        await this.writeIndex(index);
      }
      await this.invoke<boolean>("delete_save_file", { fileName });
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, error: STORAGE_ERROR };
    }
  }

  async listSlots(): Promise<SaveSlotInfo[]> {
    try {
      const index = await this.readIndex();
      return Array.from({ length: SAVE_SLOTS }, (_, position) => ({
        slot: position + 1,
        meta: index.slots[String(position + 1)] ?? null,
      }));
    } catch {
      return Array.from({ length: SAVE_SLOTS }, (_, position) => ({
        slot: position + 1,
        meta: null,
      }));
    }
  }

  async getAutosaveMeta(): Promise<SaveMeta | null> {
    try {
      return (await this.readIndex()).autosave;
    } catch {
      return null;
    }
  }

  async saveSlot(slot: number, save: SaveGame): Promise<StorageResult<void>> {
    if (!isValidSlot(slot)) {
      return { ok: false, error: INVALID_SLOT_ERROR };
    }
    const key = String(slot);
    return this.runExclusive(() =>
      this.writeRecord(key, saveSlotFileName(slot), save),
    );
  }

  async loadSlot(slot: number): Promise<StorageResult<SaveGame>> {
    if (!isValidSlot(slot)) {
      return { ok: false, error: INVALID_SLOT_ERROR };
    }
    return this.loadRecord(saveSlotFileName(slot));
  }

  async deleteSlot(slot: number): Promise<StorageResult<void>> {
    if (!isValidSlot(slot)) {
      return { ok: false, error: INVALID_SLOT_ERROR };
    }
    const key = String(slot);
    return this.runExclusive(() =>
      this.deleteRecord(key, saveSlotFileName(slot)),
    );
  }

  async saveAutosave(save: SaveGame): Promise<StorageResult<void>> {
    return this.runExclusive(() =>
      this.writeRecord(AUTOSAVE_FILE_NAME, AUTOSAVE_FILE_NAME, save),
    );
  }

  async loadAutosave(): Promise<StorageResult<SaveGame>> {
    return this.loadRecord(AUTOSAVE_FILE_NAME);
  }

  async deleteAutosave(): Promise<StorageResult<void>> {
    return this.runExclusive(() =>
      this.deleteRecord(AUTOSAVE_FILE_NAME, AUTOSAVE_FILE_NAME),
    );
  }
}
