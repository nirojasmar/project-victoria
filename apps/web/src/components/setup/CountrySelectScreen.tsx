import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import {
  CountryProfileSchema,
  type CountryId,
  type CountryProfile,
  type SimulationMode,
} from "@victoria/engine";
import { formatBillionsUsd, formatIndex, formatPercent } from "../../lib/formatters";
import { useGameStore } from "../../store/useGameStore";
import type { SimulationSavePayload } from "../../worker/protocol";

/** Claves conocidas de guardado local (Ola 5 las escribirá). */
const AUTOSAVE_KEY = "victoria_autosave";
const SAVE_KEY_PREFIX = "victoria_save_";

/** País sugerido por defecto; si no existe se usa el primero del catálogo. */
const PREFERRED_COUNTRY_ID = "COL";

type SortKey = "gdp" | "inflation" | "debt" | "name";

const SORT_OPTIONS: ReadonlyArray<{ value: SortKey; label: string }> = [
  { value: "gdp", label: "PIB (mayor a menor)" },
  { value: "inflation", label: "Inflación (mayor a menor)" },
  { value: "debt", label: "Deuda / PIB (mayor a menor)" },
  { value: "name", label: "Nombre (A–Z)" },
];

/** Perfiles validados una sola vez; el filtro `playable` descarta RDM. */
const PLAYABLE_PROFILES: readonly CountryProfile[] = Object.freeze(
  RAW_COUNTRY_PROFILES.map((raw) => CountryProfileSchema.parse(raw))
    .filter((profile) => profile.playable)
    .sort((a, b) => a.name.localeCompare(b.name, "es")),
);

const REGIONS: readonly string[] = Object.freeze([
  ...new Set(PLAYABLE_PROFILES.map((profile) => profile.region)),
]);

const DEFAULT_COUNTRY_ID: CountryId | null =
  PLAYABLE_PROFILES.find((profile) => profile.id === PREFERRED_COUNTRY_ID)?.id ??
  PLAYABLE_PROFILES[0]?.id ??
  null;

const populationFormatter = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });
const usdFormatter = new Intl.NumberFormat("es-ES", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

function formatPopulation(millions: number): string {
  return Number.isFinite(millions) ? `${populationFormatter.format(millions)} M` : "—";
}

function formatUsdPerCapita(usd: number): string {
  return Number.isFinite(usd) ? `${usdFormatter.format(usd)}` : "—";
}

function sortProfiles(profiles: readonly CountryProfile[], key: SortKey): CountryProfile[] {
  const sorted = [...profiles];
  switch (key) {
    case "gdp":
      return sorted.sort((a, b) => b.economy.gdpBillionsUsd - a.economy.gdpBillionsUsd);
    case "inflation":
      return sorted.sort((a, b) => b.economy.inflationRate - a.economy.inflationRate);
    case "debt":
      return sorted.sort((a, b) => b.fiscal.debtToGdpRatio - a.fiscal.debtToGdpRatio);
    case "name":
      return sorted.sort((a, b) => a.name.localeCompare(b.name, "es"));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Comprobación mínima; el worker valida el guardado completo en `loadSave`. */
function isSavePayloadShape(value: unknown): value is SimulationSavePayload {
  return isRecord(value) && isRecord(value.world);
}

function randomSeed(): string {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return String(values[0]);
}

interface LocalSave {
  key: string;
  payload: SimulationSavePayload;
}

function findLocalSave(): LocalSave | null {
  for (const key of Object.keys(localStorage)) {
    if (key !== AUTOSAVE_KEY && !key.startsWith(SAVE_KEY_PREFIX)) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? "");
      if (isSavePayloadShape(parsed)) {
        return { key, payload: parsed };
      }
    } catch {
      // Guardado corrupto: se ignora y se sigue buscando.
    }
  }
  return null;
}

export interface CountrySelectScreenProps {
  /** Sustituye el selector de archivo por el modal de carga de la Ola 5. */
  onOpenLoadModal?: () => void;
}

export function CountrySelectScreen({ onOpenLoadModal }: CountrySelectScreenProps = {}) {
  const startNewGame = useGameStore((state) => state.startNewGame);
  const loadFromSave = useGameStore((state) => state.loadFromSave);
  const isSimulating = useGameStore((state) => state.isSimulating);
  const storeError = useGameStore((state) => state.error);

  const [region, setRegion] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("gdp");
  const [selectedId, setSelectedId] = useState<CountryId | null>(DEFAULT_COUNTRY_ID);
  const [mode, setMode] = useState<SimulationMode>("sandbox");
  const [seed, setSeed] = useState("42");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [localSave, setLocalSave] = useState<LocalSave | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocalSave(findLocalSave());
  }, []);

  const visibleProfiles = useMemo(() => {
    const filtered = PLAYABLE_PROFILES.filter(
      (profile) => region === "all" || profile.region === region,
    );
    return sortProfiles(filtered, sortKey);
  }, [region, sortKey]);

  const selectedProfile =
    PLAYABLE_PROFILES.find((profile) => profile.id === selectedId) ?? null;

  async function importSave(text: string): Promise<void> {
    setLoadError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setLoadError("El archivo no es un guardado válido: el JSON está malformado.");
      return;
    }
    if (!isSavePayloadShape(parsed)) {
      setLoadError("El archivo no es un guardado válido: falta el mundo de la partida.");
      return;
    }
    if (!selectedId) {
      setLoadError("Selecciona un país antes de cargar una partida.");
      return;
    }
    try {
      await loadFromSave(parsed, { playerCountryId: selectedId, seed });
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "No se pudo cargar la partida guardada.",
      );
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      await importSave(await file.text());
    } finally {
      event.target.value = "";
    }
  }

  function handleLoadClick(): void {
    if (onOpenLoadModal) {
      onOpenLoadModal();
      return;
    }
    fileInputRef.current?.click();
  }

  function handleStart(): void {
    if (!selectedId || isSimulating || seed.trim() === "") {
      return;
    }
    void startNewGame({ playerCountryId: selectedId, mode, seed: seed.trim() });
  }

  const canStart = selectedId !== null && seed.trim() !== "" && !isSimulating;

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-6 lg:px-10">
      <header className="mx-auto mb-8 max-w-7xl">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-400">
          Project Victoria · Escenario 2022
        </p>
        <h1 className="mt-2 text-3xl font-bold text-slate-50 sm:text-4xl">
          Elige tu país y asume el gobierno
        </h1>
        <p className="mt-3 max-w-3xl text-sm text-slate-400">
          Doce economías jugables con datos macroeconómicos de 2021. Compara su punto de
          partida antes de firmar el decreto de investidura.
        </p>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-label="Catálogo de países" className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4 sm:flex-row sm:items-end">
            <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-400">
              Región
              <select
                id="region-filter"
                value={region}
                onChange={(event) => setRegion(event.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                <option value="all">Todas</option>
                {REGIONS.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-400">
              Ordenar por
              <select
                id="sort-order"
                value={sortKey}
                onChange={(event) => setSortKey(event.target.value as SortKey)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs text-slate-500 sm:pb-2">
              {visibleProfiles.length} de {PLAYABLE_PROFILES.length} países
            </p>
          </div>

          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleProfiles.map((profile) => {
              const selected = profile.id === selectedId;
              return (
                <li key={profile.id}>
                  <button
                    type="button"
                    data-testid="country-card"
                    data-country-id={profile.id}
                    aria-pressed={selected}
                    onClick={() => setSelectedId(profile.id)}
                    className={`h-full w-full rounded-xl border p-4 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                      selected
                        ? "border-sky-500 bg-sky-950/40 shadow-lg shadow-sky-950/40"
                        : "border-slate-800 bg-slate-900/60 hover:border-slate-600 hover:bg-slate-900"
                    }`}
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-base font-semibold text-slate-50">
                        {profile.name}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                        {profile.id}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs text-sky-300">{profile.region}</span>
                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                      <div>
                        <dt className="text-slate-500">PIB 2021</dt>
                        <dd className="font-medium text-slate-200">
                          {formatBillionsUsd(profile.economy.gdpBillionsUsd)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Inflación</dt>
                        <dd className="font-medium text-amber-300">
                          {formatPercent(profile.economy.inflationRate)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Desempleo</dt>
                        <dd className="font-medium text-slate-200">
                          {formatPercent(profile.economy.unemploymentRate)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Informalidad</dt>
                        <dd className="font-medium text-slate-200">
                          {formatPercent(profile.economy.informalityRate)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Deuda / PIB</dt>
                        <dd className="font-medium text-slate-200">
                          {formatPercent(profile.fiscal.debtToGdpRatio)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">S&amp;P</dt>
                        <dd className="font-semibold text-emerald-300">
                          {profile.fiscal.creditRating}
                        </dd>
                      </div>
                    </dl>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <aside
          data-testid="country-detail"
          className="h-fit space-y-5 rounded-xl border border-slate-800 bg-slate-900/70 p-5"
        >
          {selectedProfile ? (
            <>
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
                  País seleccionado
                </p>
                <h2 className="mt-1 text-2xl font-bold text-slate-50">{selectedProfile.name}</h2>
                <p className="text-sm text-slate-400">
                  {selectedProfile.region} · {selectedProfile.id} · base {selectedProfile.baselineYear}
                </p>
              </div>

              <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-sm leading-relaxed text-slate-300">
                {selectedProfile.politics.startingSituation}
              </p>

              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Calificación S&amp;P</dt>
                  <dd className="font-semibold text-emerald-300">
                    {selectedProfile.fiscal.creditRating}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Población</dt>
                  <dd className="font-medium text-slate-200">
                    {formatPopulation(selectedProfile.demographics.populationMillions)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">PIB per cápita PPP</dt>
                  <dd className="font-medium text-slate-200">
                    {formatUsdPerCapita(selectedProfile.economy.gdpPerCapitaPppUsd)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Aprobación inicial</dt>
                  <dd className="font-medium text-sky-300">
                    {formatIndex(selectedProfile.politics.governmentApproval)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Estabilidad social</dt>
                  <dd className="font-medium text-sky-300">
                    {formatIndex(selectedProfile.politics.socialStability)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Deuda / PIB</dt>
                  <dd className="font-medium text-slate-200">
                    {formatPercent(selectedProfile.fiscal.debtToGdpRatio)}
                  </dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="text-sm text-slate-400">No hay países jugables disponibles.</p>
          )}

          <div className="space-y-4 border-t border-slate-800 pt-5">
            <fieldset>
              <legend className="text-xs font-semibold uppercase tracking-widest text-slate-400">
                Modo de partida
              </legend>
              <div className="mt-2 space-y-2 text-sm">
                <label className="flex items-start gap-2">
                  <input
                    type="radio"
                    name="simulation-mode"
                    value="sandbox"
                    checked={mode === "sandbox"}
                    onChange={() => setMode("sandbox")}
                    className="mt-1 accent-sky-500"
                  />
                  <span>
                    <span className="font-medium text-slate-100">Sandbox Puro</span>
                    <span className="block text-xs text-slate-500">
                      Simulación libre, sin eventos históricos forzados.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input
                    type="radio"
                    name="simulation-mode"
                    value="historical_2022"
                    checked={mode === "historical_2022"}
                    onChange={() => setMode("historical_2022")}
                    className="mt-1 accent-sky-500"
                  />
                  <span>
                    <span className="font-medium text-slate-100">Historia Real 2022</span>
                    <span className="block text-xs text-slate-500">
                      Dispara los 8 shocks históricos de 2022 (energía, inflación, tipos…).
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            <div>
              <label
                htmlFor="seed-input"
                className="text-xs font-semibold uppercase tracking-widest text-slate-400"
              >
                Semilla reproducible
              </label>
              <div className="mt-2 flex gap-2">
                <input
                  id="seed-input"
                  type="text"
                  value={seed}
                  onChange={(event) => setSeed(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setSeed(randomSeed())}
                  className="rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800"
                >
                  Aleatoria
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={handleLoadClick}
                className="w-full rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800"
              >
                Cargar partida
              </button>
              <input
                ref={fileInputRef}
                data-testid="save-file-input"
                type="file"
                accept="application/json,.json"
                onChange={(event) => void handleFileChange(event)}
                className="hidden"
              />
              {localSave ? (
                <button
                  type="button"
                  onClick={() => void importSave(JSON.stringify(localSave.payload))}
                  className="w-full rounded-lg border border-emerald-800 px-3 py-2 text-sm font-medium text-emerald-300 hover:bg-emerald-950/40"
                >
                  Cargar guardado local
                </button>
              ) : null}
              {loadError ? (
                <p
                  role="alert"
                  data-testid="load-error"
                  className="rounded-lg border border-amber-800 bg-amber-950/40 p-2 text-xs text-amber-200"
                >
                  {loadError}
                </p>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleStart}
              disabled={!canStart}
              className="w-full rounded-lg bg-emerald-500 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
            >
              {isSimulating ? "Iniciando simulación…" : "Asumir Gobierno"}
            </button>

            {storeError ? (
              <p
                role="alert"
                className="rounded-lg border border-red-800 bg-red-950/40 p-2 text-xs text-red-200"
              >
                {storeError}
              </p>
            ) : null}
          </div>
        </aside>
      </div>
    </main>
  );
}
