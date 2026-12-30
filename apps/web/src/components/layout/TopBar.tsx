import { useState } from "react";
import {
  DEFAULT_END_TICK,
  historyDate,
  type CountryProfile,
  type DifficultyLevel,
  type RegimeType,
  type TrackedMetric,
} from "@victoria/engine";
import { formatDateLabel, formatMetricDelta, formatMetricValue } from "../../lib/formatters";
import { getCountryProfile } from "../../lib/countryCatalog";
import { getCountryFlag } from "../../lib/icons";
import { MVP_GOAL_WEEKS, selectors, useGameStore, type SimulationSpeed } from "../../store/useGameStore";
import { CausalTooltip, deltaToneClass } from "../common/CausalTooltip";

export interface TopBarProps {
  onOpenSaveModal?: () => void;
  onOpenGlossary?: () => void;
  onOpenInbox?: () => void;
  onOpenJournal?: () => void;
}

const SPEEDS: readonly SimulationSpeed[] = [1, 2, 3, 4, 5];

const REGIME_LABELS: Record<RegimeType, string> = {
  democracy: "Democracia",
  hybrid: "Híbrido",
  autocracy: "Autocracia",
};

const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  easy: "Fácil",
  standard: "Estándar",
  hard: "Realista",
};

interface KpiItem {
  key: string;
  label: string;
  value: number;
  metric: TrackedMetric | undefined;
  unit: "billionsUsd" | "percent" | "index";
  invert: boolean;
}

function topbarRegime(profile: CountryProfile | null, countryRegime: RegimeType | undefined): RegimeType {
  return countryRegime ?? profile?.regimeType ?? "democracy";
}

export function TopBar({
  onOpenSaveModal,
  onOpenGlossary,
  onOpenInbox,
  onOpenJournal,
}: TopBarProps = {}) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const seed = useGameStore(selectors.seed);
  const difficulty = useGameStore(selectors.difficulty);
  const isSimulating = useGameStore(selectors.isSimulating);
  const isPlaying = useGameStore(selectors.isPlaying);
  const speed = useGameStore(selectors.speed);
  const error = useGameStore(selectors.error);
  const autosaveError = useGameStore(selectors.autosaveError);
  const autoPauseOnEvent = useGameStore(selectors.autoPauseOnEvent);
  const causalLog = useGameStore(selectors.causalLog);

  const advanceMonths = useGameStore((state) => state.advanceMonths);
  const setPlaying = useGameStore((state) => state.setPlaying);
  const setSpeed = useGameStore((state) => state.setSpeed);
  const setAutoPauseOnEvent = useGameStore((state) => state.setAutoPauseOnEvent);
  const resetGame = useGameStore((state) => state.resetGame);
  const exportSaveSnapshot = useGameStore((state) => state.exportSaveSnapshot);
  const recordTutorialSignal = useGameStore((state) => state.recordTutorialSignal);

  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const profile = getCountryProfile(playerCountryId);
  const politics = world.politicsV2?.[playerCountryId] ?? country.politicsV2;
  const regime = topbarRegime(profile, politics?.regimeType);
  const report = causalLog[causalLog.length - 1]?.countries[playerCountryId] ?? null;
  const unreadCount = (world.inbox ?? []).filter((message) => !message.read).length;
  const status = world.gameStatus?.status ?? "playing";
  const isTerminal = status !== "playing";
  const blockedByEvent =
    autoPauseOnEvent &&
    Array.isArray(world.pendingEvents) &&
    world.pendingEvents.some((event) => event.countryId === playerCountryId);
  const advanceBlocked = blockedByEvent || isTerminal;
  const advanceDisabled = isSimulating || advanceBlocked;
  const advanceBlockedTitle = blockedByEvent
    ? "Resuelve el evento pendiente en el Buzón para avanzar"
    : isTerminal
      ? "La partida ha terminado"
      : undefined;
  const dateKey = historyDate(world.year, world.month, world.week);
  const currentTick = world.tick;

  const kpis: readonly KpiItem[] = [
    { key: "gdp", label: "PIB", value: country.economy.gdpBillionsUsd, metric: report?.gdp, unit: "billionsUsd", invert: false },
    { key: "inflation", label: "Inflación", value: country.economy.inflationRate, metric: report?.inflationRate, unit: "percent", invert: true },
    { key: "unemployment", label: "Desempleo", value: country.economy.unemploymentRate, metric: report?.unemploymentRate, unit: "percent", invert: true },
    { key: "debt", label: "Deuda / PIB", value: country.fiscal.debtToGdpRatio, metric: report?.debtToGdpRatio, unit: "percent", invert: true },
    { key: "security", label: "Seguridad", value: country.security.securityIndex, metric: report?.securityIndex, unit: "index", invert: false },
    { key: "approval", label: "Aprobación", value: country.politics.governmentApproval, metric: report?.governmentApproval, unit: "index", invert: false },
    { key: "stability", label: "Estabilidad", value: country.politics.socialStability, metric: report?.socialStability, unit: "index", invert: false },
  ];

  const handleTooltipOpen = () => recordTutorialSignal("causal-tooltip-opened");

  async function handleSave(): Promise<void> {
    if (onOpenSaveModal) {
      onOpenSaveModal();
      return;
    }
    setSaveMessage(null);
    const payload = await exportSaveSnapshot();
    if (!payload) {
      setSaveMessage("No se pudo generar el guardado");
      return;
    }
    let url: string | null = null;
    try {
      const blob = new Blob([JSON.stringify({ playerCountryId, seed, ...payload })], {
        type: "application/json",
      });
      url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `neoworld-${playerCountryId}-sem-${currentTick}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setSaveMessage("Guardado descargado");
    } catch {
      setSaveMessage("No se pudo descargar el guardado");
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }

  return (
    <header
      data-tour-id="top-bar"
      className="border-b border-slate-800 bg-slate-900/95 backdrop-blur"
    >
      <div className="mx-auto flex max-w-[1600px] flex-col gap-2 px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                País gobernado
              </p>
              <p className="flex items-baseline gap-2 text-base font-semibold text-slate-50">
                <span aria-hidden="true">{getCountryFlag(playerCountryId)}</span>
                <span data-testid="topbar-country">{profile?.name ?? playerCountryId}</span>
                <span className="text-xs font-medium text-slate-400">
                  {playerCountryId} · {profile?.region ?? country.region}
                </span>
              </p>
            </div>
            <span
              data-testid="regime-badge"
              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${
                regime === "democracy"
                  ? "border-emerald-700 bg-emerald-950 text-emerald-300"
                  : regime === "hybrid"
                    ? "border-amber-700 bg-amber-950 text-amber-300"
                    : "border-rose-700 bg-rose-950 text-rose-300"
              }`}
            >
              {REGIME_LABELS[regime]}
            </span>
            <span
              data-testid="difficulty-badge"
              title={`Dificultad del motor: ${DIFFICULTY_LABELS[difficulty]}`}
              className="rounded-full border border-sky-800 bg-sky-950 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-sky-300"
            >
              {DIFFICULTY_LABELS[difficulty]}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="text-right">
              <p
                data-testid="topbar-date"
                title={formatDateLabel(dateKey)}
                className="text-sm font-semibold tabular-nums text-slate-100"
              >
                {dateKey}
              </p>
              <p className="text-[10px] text-slate-400">
                Semana {world.tick} / {world.endTick ?? DEFAULT_END_TICK} · hito {MVP_GOAL_WEEKS}
              </p>
            </div>
            <button
              type="button"
              data-testid="topbar-play-toggle"
              onClick={() => setPlaying(!isPlaying)}
              disabled={!isPlaying && advanceBlocked}
              title={!isPlaying ? advanceBlockedTitle : undefined}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPlaying ? "Pausa" : "Reanudar"}
            </button>
            <button
              type="button"
              data-testid="topbar-step"
              onClick={() => void advanceMonths(1)}
              disabled={advanceDisabled}
              title={advanceBlockedTitle}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              +1 sem
            </button>
            <div role="group" aria-label="Velocidad del reloj" className="flex items-center gap-1">
              {SPEEDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  data-testid={`speed-${value}x`}
                  aria-pressed={speed === value}
                  onClick={() => setSpeed(value)}
                  className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors ${
                    speed === value
                      ? "bg-sky-600 text-white"
                      : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {value}x
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <input
                type="checkbox"
                role="switch"
                aria-label="Auto-pausa ante eventos"
                data-testid="auto-pause-toggle"
                aria-checked={autoPauseOnEvent}
                checked={autoPauseOnEvent}
                onChange={(event) => setAutoPauseOnEvent(event.target.checked)}
                className="h-3.5 w-3.5 accent-sky-500"
              />
              Auto-pausa
            </label>
            <span data-testid="clock-status" aria-live="polite" className="text-[11px] text-slate-400">
              {isSimulating ? "Simulando…" : isPlaying ? `En marcha · ${speed}x` : "En pausa"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="topbar-inbox"
              onClick={onOpenInbox}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              Buzón
              {unreadCount > 0 ? (
                <span
                  data-testid="topbar-unread-count"
                  className="ml-1.5 rounded-full bg-sky-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
                >
                  {unreadCount}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              data-testid="topbar-journal"
              onClick={onOpenJournal}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              Journal
            </button>
            <button
              type="button"
              data-testid="topbar-save"
              onClick={() => void handleSave()}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              Guardar
            </button>
            {onOpenGlossary ? (
              <button
                type="button"
                onClick={onOpenGlossary}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
              >
                Glosario
              </button>
            ) : null}
            <button
              type="button"
              data-testid="topbar-new-game"
              onClick={resetGame}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              Nueva partida
            </button>
          </div>
        </div>

        <div
          data-testid="topbar-kpis"
          aria-label="Indicadores clave"
          className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 xl:grid-cols-7"
        >
          {kpis.map((item) => (
            <CausalTooltip
              key={item.key}
              label={item.label}
              metric={item.metric}
              unit={item.unit}
              invertColor={item.invert}
              onOpen={handleTooltipOpen}
              align={item.key === "approval" || item.key === "stability" ? "right" : "left"}
            >
              <div
                data-testid={`kpi-${item.key}`}
                className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1 text-left"
              >
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {item.label}
                </span>
                <span className="block text-sm font-semibold tabular-nums text-slate-100">
                  {formatMetricValue(item.value, item.unit)}
                </span>
                {item.metric ? (
                  <span
                    data-testid={`kpi-delta-${item.key}`}
                    className={`block text-[10px] tabular-nums ${deltaToneClass(
                      item.metric.value - item.metric.previous,
                      item.invert,
                    )}`}
                  >
                    {formatMetricDelta(item.metric, item.unit)}
                  </span>
                ) : (
                  <span className="block text-[10px] text-slate-500">Sin cierre semanal</span>
                )}
              </div>
            </CausalTooltip>
          ))}
        </div>

        {error ? (
          <p
            role="alert"
            data-testid="topbar-error"
            className="rounded-lg border border-rose-800 bg-rose-950/40 px-3 py-1.5 text-xs text-rose-200"
          >
            {error}
          </p>
        ) : null}
        {autosaveError ? (
          <p
            role="alert"
            data-testid="topbar-autosave-error"
            className="rounded-lg border border-amber-800 bg-amber-950/40 px-3 py-1.5 text-xs text-amber-200"
          >
            Autoguardado fallido: {autosaveError}
          </p>
        ) : null}
        {saveMessage ? (
          <p
            data-testid="topbar-save-message"
            className="rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-300"
          >
            {saveMessage}
          </p>
        ) : null}
      </div>
    </header>
  );
}
