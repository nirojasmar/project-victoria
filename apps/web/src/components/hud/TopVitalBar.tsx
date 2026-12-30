import { useState, type ReactNode } from "react";
import {
  DEFAULT_END_TICK,
  annualizeFiscalBalanceMetric,
  computeProjectBudgetSummary,
  computeWeeklySciencePoints,
  historyDate,
  type CountryProfile,
  type DifficultyLevel,
  type RegimeType,
  type TrackedMetric,
} from "@victoria/engine";
import {
  formatBillionsUsd,
  formatDateLabel,
  formatDecimal,
  formatIndex,
  formatPercent,
  type MetricUnit,
} from "../../lib/formatters";
import { getCountryProfile } from "../../lib/countryCatalog";
import { selectors, useGameStore, type SimulationSpeed } from "../../store/useGameStore";
import { CausalTooltip, deltaToneClass } from "../common/CausalTooltip";
import {
  FiscalIcon,
  GdpIcon,
  InflationIcon,
  StabilityIcon,
  OrderIcon,
  ScienceIcon,
  PlayIcon,
  PauseIcon,
  StepIcon,
  SaveIcon,
  GlossaryIcon,
  MenuIcon,
  TrendUpIcon,
  TrendDownIcon,
} from "../icons/GameIcons";

export interface TopVitalBarProps {
  onOpenSaveModal?: () => void;
  onOpenGlossary?: () => void;
  onStartTour?: () => void;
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

interface VitalItem {
  key: string;
  label: string;
  value: number;
  display: string;
  secondary?: string;
  metric: TrackedMetric | undefined;
  trendDelta?: number;
  unit: MetricUnit;
  invert: boolean;
  icon: ReactNode;
  format?: (value: number) => string;
}

function regimeOf(profile: CountryProfile | null, countryRegime: RegimeType | undefined): RegimeType {
  return countryRegime ?? profile?.regimeType ?? "democracy";
}

function trendTone(delta: number, hasMetric: boolean, invert: boolean): string {
  if (!hasMetric) return "text-slate-500";
  return deltaToneClass(delta, invert);
}

export function TopVitalBar({ onOpenSaveModal, onOpenGlossary, onStartTour }: TopVitalBarProps = {}) {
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  if (!world || !playerCountryId) return null;
  const country = world.countries[playerCountryId];
  if (!country) return null;

  const profile = getCountryProfile(playerCountryId);
  const politics = world.politicsV2?.[playerCountryId] ?? country.politicsV2;
  const regime = regimeOf(profile, politics?.regimeType);
  const report = causalLog[causalLog.length - 1]?.countries[playerCountryId] ?? null;
  const previousReport = causalLog[causalLog.length - 2]?.countries[playerCountryId] ?? null;
  const annualFiscalMetric = report?.fiscalBalance
    ? annualizeFiscalBalanceMetric(report.fiscalBalance)
    : undefined;
  const fiscalTrendDelta =
    report?.fiscalBalance && previousReport?.fiscalBalance
      ? report.fiscalBalance.value - previousReport.fiscalBalance.value
      : annualFiscalMetric
        ? annualFiscalMetric.value - annualFiscalMetric.previous
        : 0;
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
  const budget = computeProjectBudgetSummary(country, world);
  const tech = world.technology?.[playerCountryId];
  const science = computeWeeklySciencePoints(country, { unlockedTechIds: tech?.unlockedTechIds });
  const sciencePoints = science.sciencePointsPerWeek;
  const era = tech?.currentEra ?? 1;

  const vitals: readonly VitalItem[] = [
    {
      key: "fiscal",
      label: "Saldo Fiscal",
      value: budget.netAnnualFiscalBalanceBillions,
      display: formatBillionsUsd(budget.netAnnualFiscalBalanceBillions),
      secondary: `Obras ${formatBillionsUsd(budget.activeConstructionAnnualCostBillions)}`,
      metric: annualFiscalMetric,
      trendDelta: fiscalTrendDelta,
      unit: "billionsUsd",
      invert: false,
      icon: <FiscalIcon size={13} />,
    },
    {
      key: "gdp",
      label: "PIB",
      value: country.economy.gdpBillionsUsd,
      display: formatBillionsUsd(country.economy.gdpBillionsUsd),
      metric: report?.gdp,
      unit: "billionsUsd",
      invert: false,
      icon: <GdpIcon size={13} />,
    },
    {
      key: "inflation",
      label: "Inflación",
      value: country.economy.inflationRate,
      display: formatPercent(country.economy.inflationRate),
      metric: report?.inflationRate,
      unit: "percent",
      invert: true,
      icon: <InflationIcon size={13} />,
    },
    {
      key: "stability",
      label: "Estabilidad",
      value: country.politics.socialStability,
      display: formatIndex(country.politics.socialStability),
      metric: report?.socialStability,
      unit: "index",
      invert: false,
      icon: <StabilityIcon size={13} />,
    },
    {
      key: "order",
      label: "Orden",
      value: country.security.securityIndex,
      display: formatIndex(country.security.securityIndex),
      metric: report?.securityIndex,
      unit: "index",
      invert: false,
      icon: <OrderIcon size={13} />,
    },
    {
      key: "science",
      label: "Ciencia",
      value: sciencePoints,
      display: `${formatDecimal(sciencePoints)} pts/sem`,
      secondary: `Era ${era}`,
      metric: science.metric,
      unit: "index",
      invert: false,
      icon: <ScienceIcon size={13} />,
    },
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
      data-testid="top-vital-bar"
      data-tour-id="top-bar"
      className="pointer-events-auto relative z-30 border-b border-slate-800/90 bg-slate-950/92 backdrop-blur"
    >
      <div className="flex h-12 items-center gap-2 overflow-visible px-2.5 sm:px-3">
        <div className="flex min-w-0 shrink-0 items-center gap-1.5">
          <span data-testid="topbar-country" className="truncate text-xs font-semibold text-slate-50">
            {profile?.name ?? playerCountryId}
          </span>
          <span
            data-testid="regime-badge"
            className={`hidden rounded-full border px-1.5 py-0.5 text-[9px] font-semibold uppercase xl:inline ${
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
            title={`Dificultad: ${DIFFICULTY_LABELS[difficulty]}`}
            className="hidden rounded-full border border-sky-800 bg-sky-950 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-sky-300 xl:inline"
          >
            {DIFFICULTY_LABELS[difficulty]}
          </span>
        </div>

        <div
          role="group"
          aria-label="Signos vitales del país"
          className="flex min-w-0 flex-1 items-stretch justify-between gap-0.5"
        >
          {vitals.map((vital, index) => {
            const delta =
              vital.trendDelta !== undefined
                ? vital.trendDelta
                : vital.metric
                  ? vital.metric.value - vital.metric.previous
                  : 0;
            const showUp = delta > 1e-7;
            const showDown = delta < -1e-7;
            return (
              <CausalTooltip
                key={vital.key}
                label={vital.label}
                metric={vital.metric}
                unit={vital.unit}
                invertColor={vital.invert}
                align={index >= 4 ? "right" : "left"}
                onOpen={handleTooltipOpen}
              >
                <span
                  data-testid={`vital-${vital.key}`}
                  data-vital-key={vital.key}
                  className="flex min-w-0 flex-1 flex-col justify-center px-1.5 py-0.5 text-left"
                >
                  <span className="flex items-center gap-1 text-[9px] font-medium uppercase tracking-wide text-slate-400">
                    <span className="text-slate-500">{vital.icon}</span>
                    <span className="truncate">{vital.label}</span>
                  </span>
                  <span data-testid={`kpi-${vital.key}`} className="flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold tabular-nums leading-4 text-slate-50">
                    <span className="truncate">{vital.display}</span>
                    <span data-testid={`kpi-delta-${vital.key}`} className={`inline-flex shrink-0 ${trendTone(delta, vital.metric !== undefined, vital.invert)}`}>
                      {showUp ? (
                        <TrendUpIcon size={11} />
                      ) : showDown ? (
                        <TrendDownIcon size={11} />
                      ) : (
                        <span aria-hidden="true" className="text-[10px]">→</span>
                      )}
                    </span>
                  </span>
                  {vital.secondary ? (
                    <span className="block truncate text-[8px] leading-3 text-slate-500">
                      {vital.secondary}
                    </span>
                  ) : null}
                </span>
              </CausalTooltip>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <div className="text-right leading-tight">
            <p
              data-testid="topbar-date"
              title={formatDateLabel(dateKey)}
              className="whitespace-nowrap text-[11px] font-semibold tabular-nums text-slate-100"
            >
              {dateKey}
            </p>
            <p className="whitespace-nowrap text-[8px] text-slate-500">
              S{world.tick} / {world.endTick ?? DEFAULT_END_TICK}
            </p>
          </div>
          <button
            type="button"
            data-testid="topbar-play-toggle"
            aria-label={isPlaying ? "Pausa" : "Reanudar"}
            onClick={() => setPlaying(!isPlaying)}
            disabled={!isPlaying && advanceBlocked}
            title={!isPlaying ? advanceBlockedTitle : undefined}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPlaying ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
            <span className="sr-only">{isPlaying ? "Pausa" : "Reanudar"}</span>
          </button>
          <button
            type="button"
            data-testid="topbar-step"
            aria-label="+1 sem"
            title={advanceBlockedTitle ?? "+1 semana"}
            onClick={() => void advanceMonths(1)}
            disabled={advanceDisabled}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <StepIcon size={13} />
          </button>
          <div role="group" aria-label="Velocidad del reloj" className="flex items-center gap-0.5">
            {SPEEDS.map((value) => (
              <button
                key={value}
                type="button"
                data-testid={`speed-${value}x`}
                aria-pressed={speed === value}
                onClick={() => setSpeed(value)}
                className={`h-6 w-6 rounded text-[9px] font-semibold transition-colors ${
                  speed === value
                    ? "bg-sky-600 text-white"
                    : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                }`}
              >
                {value}x
              </button>
            ))}
          </div>
          <span data-testid="clock-status" aria-live="polite" className="hidden text-[9px] text-slate-400 2xl:inline">
            {isSimulating ? "Simulando…" : isPlaying ? `En marcha · ${speed}x` : "En pausa"}
          </span>
          <button
            type="button"
            data-testid="topbar-save"
            aria-label="Guardar"
            title="Guardar partida"
            onClick={() => void handleSave()}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
          >
            <SaveIcon size={13} />
          </button>
          <button
            type="button"
            aria-label="Glosario"
            title="Glosario"
            onClick={() => onOpenGlossary?.()}
            className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
          >
            <GlossaryIcon size={13} />
          </button>
          <div className="relative">
            <button
              type="button"
              data-testid="hud-menu-button"
              aria-label="Menú"
              aria-expanded={menuOpen}
              title="Menú"
              onClick={() => setMenuOpen((open) => !open)}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
            >
              <MenuIcon size={13} />
            </button>
            {menuOpen ? (
              <div className="absolute right-0 top-8 z-50 w-52 space-y-1.5 rounded-xl border border-slate-700 bg-slate-900 p-2.5 text-xs shadow-2xl">
                <label className="flex items-center gap-2 text-slate-200">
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
                  Auto-pausa ante eventos
                </label>
                {onStartTour ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onStartTour();
                    }}
                    className="w-full rounded-md border border-slate-700 px-2 py-1.5 text-left text-slate-200 hover:bg-slate-800"
                  >
                    Recorrido guiado
                  </button>
                ) : null}
                <button
                  type="button"
                  data-testid="topbar-new-game"
                  onClick={() => {
                    setMenuOpen(false);
                    resetGame();
                  }}
                  className="w-full rounded-md border border-rose-800/70 bg-rose-950/40 px-2 py-1.5 text-left text-rose-200 hover:bg-rose-900/50"
                >
                  Nueva partida
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {error || autosaveError || saveMessage ? (
        <div className="pointer-events-auto flex items-center gap-3 border-t border-slate-800 bg-slate-950 px-3 py-1 text-[10px]">
          {error ? (
            <span data-testid="topbar-error" className="text-rose-300">
              {error}
            </span>
          ) : null}
          {autosaveError ? (
            <span data-testid="topbar-autosave-error" className="text-amber-300">
              {autosaveError}
            </span>
          ) : null}
          {saveMessage ? (
            <span data-testid="topbar-save-message" className="text-slate-400">
              {saveMessage}
            </span>
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

