import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_PRESETS,
  type CountryId,
  type CountryProfile,
  type DifficultyLevel,
  type RegimeType,
  type SimulationMode,
  type StructuralModifier,
} from "@victoria/engine";
import {
  PLAYABLE_COUNTRY_PROFILES,
  PLAYABLE_REGIONS,
} from "../../lib/countryCatalog";
import { getCountryFlag } from "../../lib/icons";
import {
  formatBillionsUsd,
  formatIndex,
  formatPercent,
  formatPopulationMillions,
  formatSignedMetricDelta,
  formatSignedPp,
  formatUsdPerCapita,
} from "../../lib/formatters";
import { useGameStore } from "../../store/useGameStore";
import {
  AUTOSAVE_KEY,
  SAVE_KEY_PREFIX,
  parseSaveFile,
} from "../../persistence/storage";
import type { SimulationSavePayload } from "../../worker/protocol";

type SortKey = "gdp" | "inflation" | "debt" | "name";

const SORT_OPTIONS: ReadonlyArray<{ value: SortKey; label: string }> = [
  { value: "gdp", label: "PIB (mayor a menor)" },
  { value: "inflation", label: "Inflación (mayor a menor)" },
  { value: "debt", label: "Deuda / PIB (mayor a menor)" },
  { value: "name", label: "Nombre (A–Z)" },
];

const DEFAULT_COUNTRY_ID: CountryId | null =
  sortProfiles(PLAYABLE_COUNTRY_PROFILES, "gdp")[0]?.id ?? null;

/** Etiquetas de la UI: `hard` se presenta como "Realista". */
const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  easy: "Fácil",
  standard: "Estándar",
  hard: "Realista",
};

const DIFFICULTY_ORDER: readonly DifficultyLevel[] = ["easy", "standard", "hard"];

const REGIME_LABELS: Record<RegimeType, string> = {
  democracy: "Democracia",
  hybrid: "Híbrido",
  autocracy: "Autocracia",
};

const STRUCTURAL_EFFECT_LABELS: Record<keyof StructuralModifier["effects"], string> = {
  investmentClimate: "Clima de inversión",
  gdpGrowthAnnual: "Crecimiento anual",
  inflationAnnual: "Inflación",
  securityIndex: "Seguridad",
  taxCollection: "Recaudación",
  stability: "Estabilidad",
  transport: "Transporte",
};

const INDEX_EFFECTS: ReadonlySet<keyof StructuralModifier["effects"]> = new Set([
  "investmentClimate",
  "securityIndex",
  "stability",
  "transport",
]);

/** Resume `effects` con las mismas unidades que muestra el resto de la UI. */
function describeStructuralEffects(
  modifier: StructuralModifier,
): ReadonlyArray<{ label: string; value: string }> {
  return (Object.keys(STRUCTURAL_EFFECT_LABELS) as Array<keyof StructuralModifier["effects"]>)
    .flatMap((key) => {
      const value = modifier.effects[key];
      if (value === undefined || value === 0) {
        return [];
      }
      const formatted = INDEX_EFFECTS.has(key)
        ? formatSignedMetricDelta(value, "index")
        : formatSignedPp(value);
      return [{ label: STRUCTURAL_EFFECT_LABELS[key], value: formatted }];
    });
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
  data: unknown;
}

function findLocalSave(): LocalSave | null {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key !== AUTOSAVE_KEY && !key.startsWith(SAVE_KEY_PREFIX)) {
        continue;
      }
      const parsed = parseSaveFile(localStorage.getItem(key) ?? "");
      if (parsed.ok) {
        return { key, data: parsed.value };
      }
    }
  } catch {
    // localStorage bloqueado (SecurityError): no hay guardado local disponible.
  }
  return null;
}

export interface CountrySelectScreenProps {
  /** Sustituye el selector de archivo por el modal de carga de la Ola 5. */
  onOpenLoadModal?: () => void;
}

export function CountrySelectScreen({ onOpenLoadModal }: CountrySelectScreenProps = {}) {
  const startNewGame = useGameStore((state) => state.startNewGame);
  const startTutorialGame = useGameStore((state) => state.startTutorialGame);
  const loadFromSave = useGameStore((state) => state.loadFromSave);
  const isSimulating = useGameStore((state) => state.isSimulating);
  const storeError = useGameStore((state) => state.error);

  const [region, setRegion] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("gdp");
  const [selectedId, setSelectedId] = useState<CountryId | null>(DEFAULT_COUNTRY_ID);
  const [mode, setMode] = useState<SimulationMode>("sandbox");
  const [difficulty, setDifficulty] = useState<DifficultyLevel>(DEFAULT_DIFFICULTY);
  const [seed, setSeed] = useState("42");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [localSave, setLocalSave] = useState<LocalSave | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocalSave(findLocalSave());
  }, []);

  const visibleProfiles = useMemo(() => {
    const filtered = PLAYABLE_COUNTRY_PROFILES.filter(
      (profile) => region === "all" || profile.region === region,
    );
    return sortProfiles(filtered, sortKey);
  }, [region, sortKey]);

  const selectedProfile =
    PLAYABLE_COUNTRY_PROFILES.find((profile) => profile.id === selectedId) ?? null;

  async function loadParsedSave(parsed: unknown): Promise<void> {
    setLoadError(null);
    if (!isRecord(parsed) || !isSavePayloadShape(parsed)) {
      setLoadError("El archivo no es un guardado válido: falta el mundo de la partida.");
      return;
    }
    // Los guardados nuevos incluyen país y semilla; los antiguos caen al formulario.
    const savedCountryId =
      typeof parsed.playerCountryId === "string" && parsed.playerCountryId.trim() !== ""
        ? (parsed.playerCountryId as CountryId)
        : null;
    const savedSeed =
      typeof parsed.seed === "string" && parsed.seed.trim() !== ""
        ? parsed.seed
        : typeof parsed.seed === "number"
          ? String(parsed.seed)
          : null;
    const countryId = savedCountryId ?? selectedId;
    if (!countryId) {
      setLoadError("Selecciona un país antes de cargar una partida.");
      return;
    }
    try {
      await loadFromSave(parsed, { playerCountryId: countryId, seed: savedSeed ?? seed });
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "No se pudo cargar la partida guardada.",
      );
    }
  }

  async function importSave(text: string): Promise<void> {
    setLoadError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setLoadError("El archivo no es un guardado válido: el JSON está malformado.");
      return;
    }
    await loadParsedSave(parsed);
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
    void startNewGame({ playerCountryId: selectedId, mode, difficulty, seed: seed.trim() });
  }

  const canStart = selectedId !== null && seed.trim() !== "" && !isSimulating;

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100 sm:px-6 lg:px-10">
      <header className="mx-auto mb-8 max-w-7xl">
        <p className="text-xs font-semibold uppercase tracking-[0.3em] text-sky-400">
          NeoWorld · Escenario Año 2000
        </p>
        <h1 className="mt-2 text-3xl font-bold text-slate-50 sm:text-4xl">
          Elige tu país y asume el gobierno en el año 2000
        </h1>
        <p className="mt-3 max-w-3xl text-sm text-slate-400">
          {PLAYABLE_COUNTRY_PROFILES.length} países jugables con base 1999 y horizonte 2000–2200.
          Compara su régimen inicial, regiones clave y arco icónico antes de asumir el gobierno.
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
                {PLAYABLE_REGIONS.map((name) => (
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
              {visibleProfiles.length} de {PLAYABLE_COUNTRY_PROFILES.length} países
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
                      <span className="flex items-baseline gap-2 text-base font-semibold text-slate-50">
                        <span aria-hidden="true">{getCountryFlag(profile.id)}</span>
                        {profile.name}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">
                        {profile.id}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-xs text-sky-300">{profile.region}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        data-testid="country-regime-badge"
                        className="rounded-full border border-slate-600 bg-slate-950/70 px-2 py-0.5 font-semibold text-slate-200"
                      >
                        {REGIME_LABELS[profile.regimeType ?? "democracy"]}
                      </span>
                      <span className="text-slate-400">
                        {profile.regions?.length ?? 0} regiones clave
                      </span>
                    </span>
                    <span
                      data-testid="country-regions"
                      className="mt-1 block text-[11px] leading-snug text-slate-400"
                    >
                      {(profile.regions ?? []).map((region) => region.name).join(" · ") || "Sin regiones"}
                    </span>
                    <span
                      data-testid="country-iconic-arc"
                      className="mt-1 block text-[11px] font-medium text-violet-300"
                    >
                      Arco: {profile.iconicArc?.title ?? "—"}
                    </span>
                    {profile.structuralModifiers.length > 0 ? (
                      <span
                        data-testid="structural-badge"
                        className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-950/60 px-2 py-0.5 text-[11px] text-amber-300"
                        title={profile.structuralModifiers.map((modifier) => modifier.name).join(" · ")}
                      >
                        <span aria-hidden="true">⚠</span>
                        {profile.structuralModifiers[0]?.name}
                        {profile.structuralModifiers.length > 1
                          ? ` +${profile.structuralModifiers.length - 1}`
                          : ""}
                      </span>
                    ) : null}
                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                      <div>
                        <dt className="text-slate-500">PIB 1999</dt>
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
                <h2 className="mt-1 text-2xl font-bold text-slate-50">
                  <span aria-hidden="true">{getCountryFlag(selectedProfile.id)}</span>{" "}
                  {selectedProfile.name}
                </h2>
                <p className="text-sm text-slate-400">
                  {selectedProfile.region} · {selectedProfile.id} · base {selectedProfile.baselineYear}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span
                    data-testid="detail-regime-badge"
                    className="rounded-full border border-slate-600 bg-slate-950/70 px-2 py-0.5 font-semibold text-slate-200"
                  >
                    Régimen inicial: {REGIME_LABELS[selectedProfile.regimeType ?? "democracy"]}
                  </span>
                  <span data-testid="detail-regions" className="text-slate-400">
                    {selectedProfile.regions?.length ?? 0} regiones clave
                  </span>
                </div>
                <ul
                  data-testid="detail-regions-list"
                  className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-300"
                >
                  {(selectedProfile.regions ?? []).map((region) => (
                    <li
                      key={region.id}
                      className="rounded-full border border-slate-700 bg-slate-950/60 px-2 py-0.5"
                    >
                      {region.name}
                      {region.isCapital ? " (capital)" : ""}
                    </li>
                  ))}
                </ul>
              </div>

              {selectedProfile.iconicArc ? (
                <section
                  data-testid="detail-iconic-arc"
                  className="rounded-lg border border-violet-800/60 bg-violet-950/20 p-3"
                >
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-violet-300">
                    Arco icónico
                  </h3>
                  <p className="mt-1 text-sm font-semibold text-slate-100">
                    {selectedProfile.iconicArc.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">
                    {selectedProfile.iconicArc.summary}
                  </p>
                </section>
              ) : null}

              <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-sm leading-relaxed text-slate-300">
                {selectedProfile.politics.startingSituation}
              </p>

              {selectedProfile.structuralModifiers.length > 0 ? (
                <section aria-label="Modificadores estructurales iniciales" className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-amber-400">
                    Modificadores estructurales
                  </h3>
                  {selectedProfile.structuralModifiers.map((modifier) => (
                    <article
                      key={modifier.id}
                      data-testid="structural-modifier"
                      className="rounded-lg border border-amber-900/60 bg-amber-950/20 p-3"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <h4 className="text-sm font-semibold text-amber-200">{modifier.name}</h4>
                        <span className="text-[11px] text-amber-400">
                          Severidad {Math.round(modifier.severity * 100)}%
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-300">{modifier.description}</p>
                      <dl className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
                        {describeStructuralEffects(modifier).map((effect) => (
                          <div key={effect.label} className="flex gap-1">
                            <dt>{effect.label}:</dt>
                            <dd className="font-medium text-amber-300">{effect.value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="mt-2 text-[11px] text-slate-500">
                        {modifier.isRemovable
                          ? "Removible mediante reformas y objetivos del Journal."
                          : "Permanente durante toda la partida."}
                      </p>
                    </article>
                  ))}
                </section>
              ) : null}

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
                    {formatPopulationMillions(selectedProfile.demographics.populationMillions)}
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
                Dificultad
              </legend>
              <div className="mt-2 space-y-2 text-sm">
                {DIFFICULTY_ORDER.map((level) => {
                  const preset = DIFFICULTY_PRESETS[level];
                  return (
                    <label key={level} className="flex items-start gap-2">
                      <input
                        type="radio"
                        name="difficulty-level"
                        value={level}
                        checked={difficulty === level}
                        onChange={() => setDifficulty(level)}
                        className="mt-1 accent-sky-500"
                      />
                      <span>
                        <span className="font-medium text-slate-100">{DIFFICULTY_LABELS[level]}</span>
                        <span className="block text-xs text-slate-500">{preset.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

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
                    <span className="font-medium text-slate-100">Historia Guiada 2000</span>
                    <span className="block text-xs text-slate-500">
                      Activa los eventos y cadenas históricas de la era 2000–2200.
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
              {localSave && !onOpenLoadModal ? (
                <button
                  type="button"
                  onClick={() => void loadParsedSave(localSave.data)}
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
              data-testid="start-tutorial-button"
              onClick={() => void startTutorialGame()}
              disabled={isSimulating}
              className="w-full rounded-lg border border-sky-600 bg-sky-950/50 px-4 py-3 text-left transition hover:bg-sky-900/60 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="block text-sm font-bold text-sky-200">
                Iniciar Partida Tutorial
              </span>
              <span className="mt-0.5 block text-xs text-sky-300/80">
                ~16 semanas guiadas con Colombia en dificultad Fácil
              </span>
            </button>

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
