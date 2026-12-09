import { useEffect, useMemo, useRef, useState } from "react";
import {
  GLOSSARY_CATEGORY_LABELS,
  filterGlossaryTerms,
  type GlossaryCategory,
} from "../../lib/glossaryData";

export interface GlossaryModalProps {
  open: boolean;
  onClose: () => void;
}

const CATEGORY_OPTIONS: ReadonlyArray<{ value: GlossaryCategory | "all"; label: string }> = [
  { value: "all", label: "Todas las categorías" },
  ...(Object.entries(GLOSSARY_CATEGORY_LABELS) as Array<[GlossaryCategory, string]>).map(([value, label]) => ({
    value,
    label,
  })),
];

/** Modal de consulta del glosario con búsqueda en tiempo real. */
export function GlossaryModal({ open, onClose }: GlossaryModalProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<GlossaryCategory | "all">("all");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery("");
    setCategory("all");
    searchRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const results = useMemo(() => filterGlossaryTerms(query, category), [query, category]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/70 p-4 pt-10"
      data-testid="glossary-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="glossary-title"
        className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="glossary-title" className="text-xl font-semibold">
              Glosario
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Definiciones de las métricas y mecánicas del simulador.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-600 px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
            aria-label="Cerrar glosario"
          >
            Cerrar
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar por término, categoría o palabra clave…"
            aria-label="Buscar en el glosario"
            className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500"
          />
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value as GlossaryCategory | "all")}
            aria-label="Filtrar por categoría"
            className="rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
          >
            {CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-4 flex-1 overflow-y-auto pr-1">
          {results.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400" data-testid="glossary-empty">
              No hay definiciones que coincidan con tu búsqueda.
            </p>
          ) : (
            <ul className="space-y-3">
              {results.map((entry) => (
                <li key={entry.id} className="rounded-lg border border-slate-700 bg-slate-800/60 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-semibold text-slate-100">{entry.term}</h3>
                    <span className="rounded-full bg-slate-700 px-2 py-0.5 text-xs text-slate-300">
                      {GLOSSARY_CATEGORY_LABELS[entry.category]}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-300">{entry.summary}</p>
                  <p className="mt-1 text-sm text-slate-400">{entry.details}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
