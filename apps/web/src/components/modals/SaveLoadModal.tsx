import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { CountryId } from "@victoria/engine";
import { selectors, useGameStore } from "../../store/useGameStore";
import { createSaveGame, type SaveGame } from "../../persistence/saveSchema";
import { getCountryProfile } from "../../lib/countryCatalog";
import { formatDateLabel } from "../../lib/formatters";
import {
  SAVE_SLOTS,
  downloadSaveFile,
  listAutosave,
  listSaveSlots,
  loadAutosave,
  loadFromSlot,
  parseSaveFile,
  saveToSlot,
  type SaveMeta,
  type SaveSlotInfo,
} from "../../persistence/storage";

export type SaveLoadModalMode = "save" | "load";

interface SaveLoadModalProps {
  mode: SaveLoadModalMode;
  onClose: () => void;
}

const MODE_LABEL: Record<SaveMeta["mode"], string> = {
  sandbox: "Sandbox",
  historical_2022: "Historia 2022",
};

function formatSavedAt(savedAt: string): string {
  const date = new Date(savedAt);
  return Number.isNaN(date.getTime()) ? savedAt : date.toLocaleString("es-ES");
}

function metaLabel(meta: SaveMeta): string {
  const countryName = getCountryProfile(meta.playerCountryId as CountryId)?.name ?? meta.playerCountryId;
  return `${countryName} · ${formatDateLabel(meta.date)} · Mes ${meta.tick} · ${MODE_LABEL[meta.mode]} · ${formatSavedAt(meta.savedAt)}`;
}

export function SaveLoadModal({ mode, onClose }: SaveLoadModalProps) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const seed = useGameStore(selectors.seed);
  const loadFromSave = useGameStore((state) => state.loadFromSave);
  const exportSaveSnapshot = useGameStore((state) => state.exportSaveSnapshot);

  const [slots, setSlots] = useState<SaveSlotInfo[]>(() => listSaveSlots());
  const [autosave, setAutosave] = useState<SaveMeta | null>(() => listAutosave());
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = () => {
    setSlots(listSaveSlots());
    setAutosave(listAutosave());
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleSave = async (slot: number) => {
    setMessage(null);
    setError(null);
    if (!playerCountryId) {
      setError("Inicia una partida antes de guardar.");
      return;
    }
    setBusy(true);
    try {
      const snapshot = await exportSaveSnapshot();
      if (!snapshot) {
        setError("No se pudo obtener la partida para guardar.");
        return;
      }
      const save = createSaveGame(snapshot, {
        playerCountryId,
        seed,
        mode: snapshot.world.mode,
      });
      const result = saveToSlot(slot, save);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`Partida guardada en el espacio ${slot}.`);
      refresh();
    } finally {
      setBusy(false);
    }
  };

  const loadSave = async (save: SaveGame) => {
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      await loadFromSave(save, {
        playerCountryId: save.playerCountryId,
        seed: save.seed,
      });
      const storeError = useGameStore.getState().error;
      if (storeError) {
        setError(storeError);
        return;
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleLoad = async (slot: number) => {
    const result = loadFromSlot(slot);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await loadSave(result.value);
  };

  const handleAutosaveLoad = async () => {
    const result = loadAutosave();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    await loadSave(result.value);
  };

  const handleExport = async () => {
    setMessage(null);
    setError(null);
    if (!playerCountryId) {
      setError("Inicia una partida antes de exportar.");
      return;
    }
    setBusy(true);
    try {
      const snapshot = await exportSaveSnapshot();
      if (!snapshot) {
        setError("No se pudo obtener la partida para exportar.");
        return;
      }
      const save = createSaveGame(snapshot, {
        playerCountryId,
        seed,
        mode: snapshot.world.mode,
      });
      const result = downloadSaveFile(save);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`Partida exportada como ${result.value}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    setMessage(null);
    setError(null);
    let text: string;
    try {
      text = await file.text();
    } catch {
      setError("No se pudo leer el archivo seleccionado.");
      return;
    }
    const parsed = parseSaveFile(text);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    await loadSave(parsed.value);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === "save" ? "Guardar partida" : "Cargar partida"}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">
              {mode === "save" ? "Guardar partida" : "Cargar partida"}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Tres espacios manuales, autoguardado trimestral o un archivo JSON.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-lg border border-slate-600 px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
          >
            Cerrar
          </button>
        </div>

        {error ? (
          <p role="alert" data-testid="save-load-error" className="mt-4 rounded-lg bg-red-950/60 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        ) : null}
        {message ? (
          <p role="status" data-testid="save-load-message" className="mt-4 rounded-lg bg-emerald-950/60 px-3 py-2 text-sm text-emerald-200">
            {message}
          </p>
        ) : null}

        <section className="mt-5">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-400">
            Espacios manuales
          </h3>
          <ul className="mt-2 space-y-2">
            {slots.map(({ slot, meta }) => (
              <li
                key={slot}
                data-testid={`save-slot-${slot}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium">Espacio {slot}</p>
                  <p className="text-xs text-slate-400">
                    {meta ? metaLabel(meta) : "Vacío"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSave(slot)}
                    disabled={busy || !world || !playerCountryId}
                    className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLoad(slot)}
                    disabled={busy || !meta}
                    className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Cargar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-5">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-400">
            Autoguardado
          </h3>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-3">
            <p className="text-xs text-slate-400">
              {autosave ? metaLabel(autosave) : "Todavía no hay autoguardado."}
            </p>
            <button
              type="button"
              onClick={() => void handleAutosaveLoad()}
              disabled={busy || !autosave}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Cargar autoguardado
            </button>
          </div>
        </section>

        <section className="mt-5 flex flex-wrap gap-2 border-t border-slate-700 pt-4">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={busy || !world || !playerCountryId}
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Exportar .json
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy}
            className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Importar .json
          </button>
          <input
            ref={fileInputRef}
            data-testid="save-load-file-input"
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => void handleFileChange(event)}
          />
        </section>

        <p className="mt-4 text-xs text-slate-500">
          {SAVE_SLOTS} espacios manuales · El autoguardado se actualiza cada 3 meses.
        </p>
      </div>
    </div>
  );
}
