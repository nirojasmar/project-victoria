import { useState } from "react";
import {
  getDifficultyPreset,
  historyDate,
  type DifficultyLevel,
  type PolicyDecisions,
} from "@victoria/engine";
import { formatDateLabel, formatWeekProgress } from "../../lib/formatters";
import { getCountryProfile } from "../../lib/countryCatalog";
import { getCountryFlag } from "../../lib/icons";
import { MVP_GOAL_WEEKS, selectors, useGameStore } from "../../store/useGameStore";

export interface TopBarProps {
  /** Sustituye la descarga rápida por el modal de guardado de la Ola 5. */
  onOpenSaveModal?: () => void;
  onOpenGlossary?: () => void;
  onOpenTutorial?: () => void;
  /** Reinicia todos los micro-recorridos por pestaña (Ola 4). */
  onResetTutorials?: () => void;
}

const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  easy: "Fácil",
  standard: "Estándar",
  hard: "Realista",
};

/** Tooltip informativo derivado del preset; sin coeficientes duplicados en la UI. */
function describeDifficulty(difficulty: DifficultyLevel): string {
  const preset = getDifficultyPreset(difficulty);
  const premium =
    preset.riskPremiumDelta === 0
      ? "sin ajuste"
      : `${preset.riskPremiumDelta > 0 ? "+" : ""}${(preset.riskPremiumDelta * 100).toFixed(1)} pp`;
  return [
    preset.description,
    `Desgaste de aprobación: ×${preset.approvalDecayMultiplier.toFixed(2)}`,
    `Recuperación de aprobación: ×${preset.approvalRecoveryMultiplier.toFixed(2)}`,
    `Prima de riesgo: ${premium}`,
    `Severidad de shocks: ×${preset.shockSeverityMultiplier.toFixed(2)}`,
    `Ventana de crisis: ×${preset.crisisThresholdMultiplier.toFixed(2)}`,
  ].join("\n");
}

/** Número de cambios de política definidos en el borrador. */
function countStagedPolicies(policies: PolicyDecisions): number {
  return (
    Object.values(policies.taxRates ?? {}).filter((value) => value !== undefined).length +
    Object.values(policies.budgetPctGdp ?? {}).filter((value) => value !== undefined).length +
    (policies.centralBankRate === undefined ? 0 : 1) +
    (policies.avgTariffRate === undefined ? 0 : 1)
  );
}

const SPEEDS = [1, 2, 4] as const;

export function TopBar({
  onOpenSaveModal,
  onOpenGlossary,
  onOpenTutorial,
  onResetTutorials,
}: TopBarProps = {}) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const seed = useGameStore(selectors.seed);
  const mode = useGameStore(selectors.mode);
  const difficulty = useGameStore(selectors.difficulty);
  const stagedPolicies = useGameStore(selectors.stagedPolicies);
  const isSimulating = useGameStore(selectors.isSimulating);
  const isPlaying = useGameStore(selectors.isPlaying);
  const speed = useGameStore(selectors.speed);
  const error = useGameStore(selectors.error);
  const autosaveError = useGameStore(selectors.autosaveError);
  const mvpGoalReached = useGameStore(selectors.mvpGoalReached);
  const mvpGoalAcknowledged = useGameStore(selectors.mvpGoalAcknowledged);
  const autoPauseOnEvent = useGameStore(selectors.autoPauseOnEvent);

  const advanceMonths = useGameStore((state) => state.advanceMonths);
  const setPlaying = useGameStore((state) => state.setPlaying);
  const setSpeed = useGameStore((state) => state.setSpeed);
  const resetGame = useGameStore((state) => state.resetGame);
  const resetStagedPolicies = useGameStore((state) => state.resetStagedPolicies);
  const exportSaveSnapshot = useGameStore((state) => state.exportSaveSnapshot);
  const acknowledgeMvpGoal = useGameStore((state) => state.acknowledgeMvpGoal);
  const dismissAutosaveError = useGameStore((state) => state.dismissAutosaveError);

  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const profile = getCountryProfile(playerCountryId);
  const stagedCount = countStagedPolicies(stagedPolicies);
  const showMvpBanner = mvpGoalReached && !mvpGoalAcknowledged;
  const blockedByEvent =
    autoPauseOnEvent &&
    Array.isArray(world.pendingEvents) &&
    world.pendingEvents.some((event) => event.countryId === playerCountryId);
  const isTerminal =
    world.gameStatus?.status === "defeat" || world.gameStatus?.status === "milestone_reached";
  const advanceBlocked = blockedByEvent || isTerminal;
  const advanceDisabled = isSimulating || advanceBlocked;
  const advanceBlockedTitle = blockedByEvent
    ? "Resuelve el evento pendiente en el Buzón para avanzar"
    : isTerminal
      ? "La partida ha terminado"
      : undefined;
  const currentTick = world.tick;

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
      anchor.download = `victoria-${playerCountryId}-sem-${currentTick}.json`;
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
      className="border-b border-slate-800 bg-slate-900/80 backdrop-blur"
    >
      <div className="mx-auto flex max-w-[1400px] flex-col gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                País gobernado
              </p>
              <p className="flex items-baseline gap-2 text-lg font-semibold text-slate-50">
                <span aria-hidden="true">{getCountryFlag(playerCountryId)}</span>
                <span data-testid="topbar-country">{profile?.name ?? playerCountryId}</span>
                <span className="text-xs font-medium text-slate-400">
                  {playerCountryId} · {country.region}
                </span>
              </p>
            </div>
            <span
              data-testid="mode-badge"
              className="rounded-full border border-sky-700 bg-sky-950 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-sky-300"
            >
              {mode === "sandbox" ? "Sandbox" : "Historia 2022"}
            </span>
            <span
              data-testid="difficulty-badge"
              title={describeDifficulty(difficulty)}
              className="rounded-full border border-emerald-700 bg-emerald-950 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-emerald-300"
            >
              {DIFFICULTY_LABELS[difficulty]}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="text-right">
              <p data-testid="topbar-date" className="text-sm font-semibold text-slate-100">
                {formatDateLabel(historyDate(world.year, world.month, world.week))} ·{" "}
                {formatWeekProgress(world.tick, MVP_GOAL_WEEKS)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPlaying(!isPlaying)}
                disabled={!isPlaying && advanceBlocked}
                title={!isPlaying ? advanceBlockedTitle : undefined}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPlaying ? "Pausar" : "Reanudar"}
              </button>
              <button
                type="button"
                onClick={() => void advanceMonths(1)}
                disabled={advanceDisabled}
                title={advanceBlockedTitle}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                +1 Sem
              </button>
              <button
                type="button"
                onClick={() => void advanceMonths(4)}
                disabled={advanceDisabled}
                title={advanceBlockedTitle}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                +4 Sem
              </button>
            </div>
            <div className="flex items-center gap-1" role="group" aria-label="Velocidad de simulación">
              {SPEEDS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSpeed(value)}
                  aria-pressed={speed === value}
                  className={`rounded-lg px-2.5 py-1.5 text-sm font-semibold transition-colors ${
                    speed === value
                      ? "bg-sky-600 text-white"
                      : "border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  {value}x
                </button>
              ))}
            </div>
            <p aria-live="polite" className="text-xs text-slate-400">
              {isSimulating ? "Simulando…" : isPlaying ? `En marcha · ${speed}x` : "En pausa"}
            </p>
            <div className="flex items-center gap-2">
              {onOpenGlossary ? (
                <button
                  type="button"
                  onClick={onOpenGlossary}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700"
                >
                  Glosario
                </button>
              ) : null}
              {onOpenTutorial ? (
                <button
                  type="button"
                  onClick={onOpenTutorial}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700"
                >
                  Tutorial
                </button>
              ) : null}
              {onResetTutorials ? (
                <button
                  type="button"
                  onClick={onResetTutorials}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700"
                >
                  Reiniciar tutoriales
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleSave()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => resetGame()}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-sm font-medium text-slate-100 hover:bg-slate-700"
              >
                Menú
              </button>
            </div>
          </div>
        </div>

        {stagedCount > 0 ? (
          <div
            data-testid="staged-indicator"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-sm text-amber-200"
          >
            <span>
              <strong className="font-semibold">{stagedCount}</strong> cambio
              {stagedCount === 1 ? "" : "s"} de política en borrador
            </span>
            <button
              type="button"
              onClick={() => void advanceMonths(1)}
              disabled={advanceDisabled}
              title={advanceBlockedTitle}
              className="rounded-md border border-amber-600 bg-amber-900/60 px-2.5 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Aplicar en próxima semana
            </button>
            <button
              type="button"
              onClick={() => resetStagedPolicies()}
              className="rounded-md px-2 py-1 text-xs font-medium text-amber-300 underline decoration-amber-600 underline-offset-2 hover:text-amber-100"
            >
              Descartar
            </button>
          </div>
        ) : null}

        {showMvpBanner ? (
          <div
            data-testid="mvp-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-700/60 bg-emerald-950/40 px-3 py-2 text-sm text-emerald-200"
          >
            <span>
              Has completado las {MVP_GOAL_WEEKS} semanas del objetivo MVP. Puedes continuar en
              modo libre.
            </span>
            <button
              type="button"
              onClick={() => acknowledgeMvpGoal()}
              className="rounded-md border border-emerald-600 bg-emerald-900/60 px-2.5 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-800"
            >
              Continuar en modo libre
            </button>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            data-testid="topbar-error"
            className="rounded-lg border border-rose-700 bg-rose-950/50 px-3 py-2 text-sm text-rose-200"
          >
            {error}
          </div>
        ) : null}

        {autosaveError ? (
          <div
            role="alert"
            data-testid="topbar-autosave-error"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-700 bg-rose-950/50 px-3 py-2 text-sm text-rose-200"
          >
            <span>{autosaveError}</span>
            <button
              type="button"
              onClick={() => dismissAutosaveError()}
              className="rounded-md border border-rose-600 bg-rose-900/60 px-2.5 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-800"
            >
              Descartar aviso
            </button>
          </div>
        ) : null}

        {saveMessage ? (
          <p aria-live="polite" className="text-xs text-slate-400">
            {saveMessage}
          </p>
        ) : null}
      </div>
    </header>
  );
}
