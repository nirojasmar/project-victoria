import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import type { CountryId } from "@victoria/engine";
import { selectors, useGameStore } from "../../store/useGameStore";
import { createSaveGame, type SaveGame } from "../../persistence/saveSchema";
import { getCountryProfile } from "../../lib/countryCatalog";
import { formatDateLabel } from "../../lib/formatters";
import {
  SAVE_SLOTS,
  defaultSaveAdapter,
  downloadSaveFile,
  parseSaveFile,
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

  const [slots, setSlots] = useState<SaveSlotInfo[]>([]);
  const [autosave, setAutosave] = useState<SaveMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mountedRef = useRef(true);
  const activeRef = useRef(true);
  const requestIdRef = useRef(0);
  const refreshIdRef = useRef(0);

  const refresh = async () => {
    const requestId = ++refreshIdRef.current;
    try {
      const [nextSlots, nextAutosave] = await Promise.all([
        defaultSaveAdapter.listSlots(),
        defaultSaveAdapter.getAutosaveMeta(),
      ]);
      if (!mountedRef.current || refreshIdRef.current !== requestId) {
        return;
      }
      setSlots(nextSlots);
      setAutosave(nextAutosave);
    } catch {
      if (mountedRef.current && refreshIdRef.current === requestId) {
        setError("No se pudo leer el almacenamiento del navegador.");
      }
    } finally {
      if (mountedRef.current && refreshIdRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  // Abrir como diálogo modal nativo cuando el navegador lo soporta (con fallback
  // para jsdom) y devolver el foco al disparador al desmontar.
  useEffect(() => {
    mountedRef.current = true;
    activeRef.current = true;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog) {
      if (typeof dialog.showModal === "function" && !dialog.open) {
        dialog.showModal();
      } else if (!dialog.open) {
        dialog.setAttribute("open", "");
      }
      dialog.focus();
    }
    void refresh();
    return () => {
      mountedRef.current = false;
      activeRef.current = false;
      if (dialog?.open && typeof dialog.close === "function") {
        dialog.close();
      }
      if (previous?.isConnected) {
        previous.focus();
      }
    };
  }, []);

  const closeModal = () => {
    activeRef.current = false;
    onClose();
  };

  const isCurrentRequest = (requestId: number) =>
    activeRef.current && requestIdRef.current === requestId;

  // Trampa de foco y Escape para complementar `showModal()` en entornos sin top layer (p. ej. jsdom).
  const handleDialogKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex]"),
    ).filter((element) => !element.hasAttribute("disabled") && element.tabIndex >= 0);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!first || !last) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const active = document.activeElement;
    if (!dialog.contains(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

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
      if (!mountedRef.current) {
        return;
      }
      if (!snapshot) {
        setError("No se pudo obtener la partida para guardar.");
        return;
      }
      const save = createSaveGame(snapshot, {
        playerCountryId,
        seed,
        mode: snapshot.world.mode,
      });
      const result = await defaultSaveAdapter.saveSlot(slot, save);
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`Partida guardada en el espacio ${slot}.`);
      await refresh();
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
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
      if (!mountedRef.current || !activeRef.current) {
        return;
      }
      const storeError = useGameStore.getState().error;
      if (storeError) {
        setError(storeError);
        return;
      }
      closeModal();
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleLoad = async (slot: number) => {
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      const result = await defaultSaveAdapter.loadSlot(slot);
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await loadSave(result.value);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleAutosaveLoad = async () => {
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      const result = await defaultSaveAdapter.loadAutosave();
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await loadSave(result.value);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleDelete = async (slot: number) => {
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      const result = await defaultSaveAdapter.deleteSlot(slot);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPendingDelete(null);
      setMessage(`Partida eliminada del espacio ${slot}.`);
      await refresh();
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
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
      if (!mountedRef.current) {
        return;
      }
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
      if (!mountedRef.current) {
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`Partida exportada como ${result.value}.`);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    const requestId = ++requestIdRef.current;
    setMessage(null);
    setError(null);
    setBusy(true);
    try {
      let text: string;
      try {
        text = await file.text();
      } catch {
        if (isCurrentRequest(requestId)) {
          setError("No se pudo leer el archivo seleccionado.");
        }
        return;
      }
      if (!isCurrentRequest(requestId)) {
        return;
      }
      const parsed = parseSaveFile(text);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      await loadSave(parsed.value);
    } finally {
      if (isCurrentRequest(requestId)) {
        setBusy(false);
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      aria-modal="true"
      aria-label={mode === "save" ? "Guardar partida" : "Cargar partida"}
      onCancel={(event) => {
        event.preventDefault();
        closeModal();
      }}
      onKeyDown={handleDialogKeyDown}
      className="fixed inset-0 z-50 m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl backdrop:bg-slate-950/70"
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
            onClick={closeModal}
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
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSave(slot)}
                    disabled={busy || loading || !world || !playerCountryId}
                    className="rounded-lg bg-sky-600 px-3 py-1.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Guardar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLoad(slot)}
                    disabled={busy || loading || !meta}
                    className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Cargar
                  </button>
                  {meta && pendingDelete === slot ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleDelete(slot)}
                        disabled={busy || loading}
                        data-testid={`save-slot-confirm-delete-${slot}`}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Confirmar
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(null)}
                        disabled={busy || loading}
                        data-testid={`save-slot-cancel-delete-${slot}`}
                        className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : meta ? (
                    <button
                      type="button"
                      onClick={() => setPendingDelete(slot)}
                      disabled={busy || loading}
                      data-testid={`save-slot-delete-${slot}`}
                      className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Eliminar
                    </button>
                  ) : null}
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
              disabled={busy || loading || !autosave}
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
            tabIndex={-1}
            className="hidden"
            onChange={(event) => void handleFileChange(event)}
          />
        </section>

        <p className="mt-4 text-xs text-slate-500">
          {SAVE_SLOTS} espacios manuales · El autoguardado se actualiza cada 3 meses.
        </p>
    </dialog>
  );
}
