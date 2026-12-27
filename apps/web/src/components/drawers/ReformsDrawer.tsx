import { useState } from "react";
import {
  BUDGET_BLOCK_IDS,
  BUDGET_LEVELS,
  DEFAULT_ENACTED_LAWS,
  ENGINE_CONFIG,
  MACRO_REFORM_CATEGORIES,
  computeBribeScandalRiskIncrement,
  createDefaultMacroReformCatalog,
  projectMacroReformVote,
  type BudgetBlockId,
  type BudgetLevel,
  type MacroReformCategory,
  type MacroReformPhase,
} from "@victoria/engine";
import {
  formatDecimal,
  formatIndex,
  formatPercent,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

export interface ReformsDrawerProps {
  onClose?: () => void;
}

const MACRO_REFORM_CATALOG = createDefaultMacroReformCatalog();

const CATEGORY_LABELS: Record<MacroReformCategory, string> = {
  tax_structure: "Estructura Tributaria",
  labor_regime: "Régimen Laboral",
  monetary_institution: "Institución Monetaria",
  energy_doctrine: "Doctrina Energética",
  security_rule_of_law: "Seguridad y Estado de Derecho",
  market_framework: "Marco de Mercado",
};

const PHASE_LABELS: Record<MacroReformPhase, string> = {
  study: "Estudio",
  debate: "Debate",
  vote: "Votación",
};

const PHASE_ORDER: readonly MacroReformPhase[] = ["study", "debate", "vote"];

const BUDGET_BLOCK_LABELS: Record<BudgetBlockId, string> = {
  infrastructure: "Infraestructura y Energía",
  welfare: "Bienestar y Salud",
  educationScience: "Educación y Ciencia",
  securityJustice: "Seguridad y Justicia",
  defense: "Defensa",
};

const BUDGET_LEVEL_LABELS: Record<BudgetLevel, string> = {
  austerity: "Austeridad",
  maintenance: "Mantenimiento",
  expansion: "Expansión",
  national_priority: "Prioridad Nacional",
};

const PROMISE_STATUS_LABELS = {
  active: "Activa",
  fulfilled: "Cumplida",
  broken: "Incumplida",
} as const;

/** Cajón de Congreso y Reformas Macro de Capa 1. */
export function ReformsDrawer({ onClose }: ReformsDrawerProps) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const startReform = useGameStore((state) => state.startReform);
  const reformAction = useGameStore((state) => state.reformAction);
  const consolidateRegime = useGameStore((state) => state.consolidateRegime);
  const rollbackAutocraticMeasures = useGameStore((state) => state.rollbackAutocraticMeasures);
  const [submitting, setSubmitting] = useState(false);
  const [concessionPartyId, setConcessionPartyId] = useState("");
  const [concessionBlock, setConcessionBlock] = useState<BudgetBlockId>("infrastructure");
  const [concessionLevel, setConcessionLevel] = useState<BudgetLevel>("maintenance");

  const country = world && playerCountryId ? world.countries[playerCountryId] : undefined;
  if (!world || !playerCountryId || !country) {
    return (
      <aside data-testid="reforms-drawer" className="p-4 text-sm text-slate-400">
        No hay datos políticos disponibles.
      </aside>
    );
  }
  const politics = world.politicsV2?.[playerCountryId] ?? country.politicsV2;
  if (!politics) {
    return (
      <aside data-testid="reforms-drawer" className="p-4 text-sm text-slate-400">
        Este país no tiene política v2 inicializada.
      </aside>
    );
  }

  const activeReform = politics.activeReform;
  const activeLaw = activeReform ? MACRO_REFORM_CATALOG[activeReform.lawId] : undefined;
  const activePhaseIndex = activeReform ? PHASE_ORDER.indexOf(activeReform.phase) : -1;
  const enactedLaws = politics.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const parties = politics.parties ?? [];
  const effectivePartyId = parties.some((party) => party.id === concessionPartyId)
    ? concessionPartyId
    : (parties[0]?.id ?? "");

  const projection =
    activeReform && activeLaw
      ? projectMacroReformVote(country, politics, activeLaw, {
          cabinetV2: world.cabinetV2?.[playerCountryId] ?? country.cabinetV2,
        })
      : null;

  const bribeIncrement = computeBribeScandalRiskIncrement(country, ENGINE_CONFIG);
  const currentScandalRisk = activeReform?.scandalRisk ?? 0;
  const projectedScandalRisk = Math.min(1, currentScandalRisk + bribeIncrement);

  const drift = politics.autocraticDrift ?? 0;
  const thresholds = ENGINE_CONFIG.regimeAndCivilWar.thresholds;
  const canConsolidate =
    drift >= thresholds.consolidateAutocracy && politics.regimeType !== "autocracy";
  const showRollback = drift >= thresholds.civilWarTriggerDrift || politics.civilWarActive;

  const runAction = async (action: () => Promise<void>) => {
    setSubmitting(true);
    try {
      await action();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      data-testid="reforms-drawer"
      aria-label="Reformas y Congreso"
      className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-950 p-4 text-slate-100"
    >
      <header className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-violet-400">
            Cajón de Estado · Capa 1
          </p>
          <h2 className="text-lg font-bold text-slate-50">Congreso y Reformas Macro</h2>
          <p className="mt-1 text-xs text-slate-400">
            {politics.regimeType === "democracy"
              ? "Democracia"
              : politics.regimeType === "hybrid"
                ? "Régimen Híbrido"
                : "Autocracia"}{" "}
            · {parties.length} partidos · deriva autocrática {formatIndex(drift)} / 100
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            aria-label="Cerrar Reformas"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cerrar
          </button>
        ) : null}
      </header>

      <section
        data-testid="election-calendar"
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs"
      >
        <h3 className="text-sm font-semibold text-slate-100">Calendario electoral</h3>
        {politics.regimeType === "autocracy" ? (
          <p data-testid="election-countdown" className="mt-1 text-slate-400">
            Sin elecciones periódicas (Autocracia).
          </p>
        ) : (
          <p data-testid="election-countdown" className="mt-1 text-slate-300">
            Próximas elecciones dentro de{" "}
            <strong className="tabular-nums text-slate-100">{politics.weeksUntilElection}</strong>{" "}
            {politics.weeksUntilElection === 1 ? "semana" : "semanas"} (ciclo de{" "}
            {politics.electionIntervalWeeks} semanas).
          </p>
        )}
      </section>

      <section aria-label="Distribución de partidos" className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">
          Distribución de partidos
        </h3>
        <ul className="space-y-1.5">
          {parties.map((party) => (
            <li
              key={party.id}
              data-testid={`party-row-${party.id}`}
              className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-100">{party.name}</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                    party.inGovernment
                      ? "border-emerald-700/60 bg-emerald-950/40 text-emerald-300"
                      : "border-slate-700 bg-slate-800/70 text-slate-300"
                  }`}
                >
                  {party.inGovernment ? "Gobierno" : "Oposición"}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 text-slate-400">
                <span data-testid={`party-seats-${party.id}`}>
                  Escaños: <strong className="tabular-nums text-slate-200">{formatPercent(party.seatShare)}</strong>
                </span>
                <span data-testid={`party-affinity-${party.id}`}>
                  Afinidad: <strong className="tabular-nums text-slate-200">{formatIndex(party.affinity)}</strong> / 100
                </span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-violet-500"
                  style={{ width: `${Math.min(100, Math.max(0, party.seatShare * 100))}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Promesas de mandato" className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">
          Promesas de Mandato
        </h3>
        {politics.mandatePromises.length === 0 ? (
          <p className="text-xs text-slate-500">Sin promesas registradas.</p>
        ) : (
          <ul className="space-y-1.5">
            {politics.mandatePromises.map((promise) => (
              <li
                key={promise.id}
                data-testid={`mandate-promise-${promise.id}`}
                className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">{promise.title}</span>
                  <span
                    data-testid={`mandate-promise-status-${promise.id}`}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                      promise.status === "fulfilled"
                        ? "border-emerald-700/60 bg-emerald-950/40 text-emerald-300"
                        : promise.status === "broken"
                          ? "border-rose-700/60 bg-rose-950/40 text-rose-300"
                          : "border-sky-700/60 bg-sky-950/40 text-sky-300"
                    }`}
                  >
                    {PROMISE_STATUS_LABELS[promise.status]}
                  </span>
                </div>
                <p className="mt-0.5 text-slate-400">{promise.description}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Plazo: semana {promise.deadlineTick} (
                  {Math.max(0, promise.deadlineTick - world.tick)} sem restantes)
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        data-testid="autocratic-drift-meter"
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-100">
            Medidor de Deriva Autocrática
          </h3>
          <span data-testid="autocratic-drift-value" className="text-sm font-semibold tabular-nums text-slate-200">
            {formatIndex(drift)} / 100
          </span>
        </div>
        <div className="relative mt-2 h-3 overflow-visible rounded-full bg-slate-800">
          <div
            role="progressbar"
            aria-label="Deriva autocrática"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(drift)}
            data-testid="autocratic-drift-bar"
            className={`h-full rounded-full ${
              drift >= thresholds.consolidateAutocracy
                ? "bg-rose-500"
                : drift >= thresholds.civilWarTriggerDrift
                  ? "bg-amber-500"
                  : "bg-sky-500"
            }`}
            style={{ width: `${Math.min(100, Math.max(0, drift))}%` }}
          />
          <div
            data-testid="drift-threshold-marker"
            title={`Umbral de consolidación: ${thresholds.consolidateAutocracy}`}
            className="absolute -top-1 h-5 w-0.5 bg-rose-300"
            style={{ left: `${thresholds.consolidateAutocracy}%` }}
          />
        </div>
        <div className="mt-1 flex justify-between text-[10px] text-slate-500">
          <span>0 · Democracia</span>
          <span>Umbral {thresholds.consolidateAutocracy} · Consolidar</span>
          <span>100 · Autocracia</span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="consolidate-regime"
            disabled={!canConsolidate || submitting}
            onClick={() => void runAction(consolidateRegime)}
            className="rounded-lg border border-rose-700/70 bg-rose-950/40 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/50 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900 disabled:text-slate-600"
          >
            Consolidar transición de régimen
          </button>
          {showRollback ? (
            <button
              type="button"
              data-testid="rollback-autocratic-measures"
              disabled={submitting}
              onClick={() => void runAction(rollbackAutocraticMeasures)}
              className="rounded-lg border border-emerald-700/70 bg-emerald-950/40 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-50"
            >
              Retroceso institucional
            </button>
          ) : null}
        </div>
        {politics.civilWarActive ? (
          <p className="mt-2 text-xs font-semibold text-rose-300">
            ⚔️ Guerra Civil activa — el retroceso institucional contiene la crisis.
          </p>
        ) : null}
      </section>

      {activeReform && activeLaw ? (
        <section
          data-testid="active-reform"
          className="space-y-3 rounded-xl border border-amber-800/60 bg-amber-950/15 p-3"
        >
          <header className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                Reforma Macro en trámite
              </p>
              <h3 className="text-base font-semibold text-slate-100">{activeLaw.name}</h3>
              <p className="text-xs text-slate-400">{activeLaw.description}</p>
            </div>
            <span className="rounded-full border border-amber-700/60 bg-amber-950/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-200">
              {CATEGORY_LABELS[activeLaw.category]}
            </span>
          </header>

          <div>
            <ol data-testid="reform-phase-bar" className="grid grid-cols-3 gap-2">
              {PHASE_ORDER.map((phase, index) => {
                const isCurrent = phase === activeReform.phase;
                const isDone = index < activePhaseIndex;
                return (
                  <li
                    key={phase}
                    data-testid={`reform-phase-${phase}`}
                    aria-current={isCurrent ? "step" : undefined}
                    className={`rounded-lg border px-2 py-1.5 text-center text-xs ${
                      isCurrent
                        ? "border-amber-400 bg-amber-500/20 font-semibold text-amber-100"
                        : isDone
                          ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-300"
                          : "border-slate-800 bg-slate-900/60 text-slate-500"
                    }`}
                  >
                    {index + 1}. {PHASE_LABELS[phase]}
                  </li>
                );
              })}
            </ol>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                role="progressbar"
                aria-label="Progreso de fase de la reforma"
                aria-valuemin={0}
                aria-valuemax={activeReform.targetPhaseWeeks}
                aria-valuenow={Math.min(activeReform.weeksInPhase, activeReform.targetPhaseWeeks)}
                data-testid="reform-phase-progress"
                className="h-full rounded-full bg-amber-400"
                style={{
                  width: `${Math.min(
                    100,
                    Math.max(0, (activeReform.weeksInPhase / activeReform.targetPhaseWeeks) * 100),
                  )}%`,
                }}
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              Fase {PHASE_LABELS[activeReform.phase]}: semana {activeReform.weeksInPhase} /{" "}
              {activeReform.targetPhaseWeeks}. Concesiones: {activeReform.concessions.length} ·
              Sobornos: {activeReform.bribeCount}
            </p>
          </div>

          {projection ? (
            <div
              data-testid="reform-vote-projection"
              className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-100">Proyección de votos en vivo</span>
                <span
                  data-testid="reform-vote-pass"
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                    projection.passes
                      ? "border-emerald-700/60 bg-emerald-950/40 text-emerald-300"
                      : "border-rose-700/60 bg-rose-950/40 text-rose-300"
                  }`}
                >
                  {projection.passes ? "Aprueba" : "No alcanza"}
                </span>
              </div>
              <p data-testid="reform-vote-summary" className="mt-1 text-slate-300">
                A favor: <strong className="tabular-nums text-slate-100">{formatPercent(projection.votesInFavorShare)}</strong>{" "}
                · Umbral: {formatPercent(projection.thresholdShare)} (
                {projection.thresholdKind === "autocratic_cohesion"
                  ? "cohesión autocrática"
                  : projection.thresholdKind === "supermajority"
                    ? "mayoría calificada"
                    : "mayoría simple"}
                )
              </p>
              <ul className="mt-2 space-y-1">
                {projection.parties.map((party) => (
                  <li
                    key={party.partyId}
                    data-testid={`reform-vote-party-${party.partyId}`}
                    className="flex flex-wrap justify-between gap-2 text-slate-400"
                  >
                    <span>{party.partyName}</span>
                    <span className="tabular-nums text-slate-200">
                      apoyo {formatDecimal(party.supportPct)} % · aporte {formatPercent(party.votesInFavorShare)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {activeReform.phase === "debate" ? (
            <div className="space-y-3">
              <div
                data-testid="reform-concession"
                className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs"
              >
                <h4 className="text-sm font-semibold text-slate-100">Ofrecer Concesión</h4>
                <p className="mt-0.5 text-slate-400">
                  Compromiso temporal de gasto con un partido durante el debate.
                </p>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <select
                    aria-label="Partido para concesión"
                    data-testid="concession-party-select"
                    value={effectivePartyId}
                    onChange={(event) => setConcessionPartyId(event.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                  >
                    {parties.map((party) => (
                      <option key={party.id} value={party.id}>
                        {party.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Bloque presupuestario para concesión"
                    data-testid="concession-budget-block-select"
                    value={concessionBlock}
                    onChange={(event) => setConcessionBlock(event.target.value as BudgetBlockId)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                  >
                    {BUDGET_BLOCK_IDS.map((block) => (
                      <option key={block} value={block}>
                        {BUDGET_BLOCK_LABELS[block]}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Nivel mínimo para concesión"
                    data-testid="concession-budget-level-select"
                    value={concessionLevel}
                    onChange={(event) => setConcessionLevel(event.target.value as BudgetLevel)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                  >
                    {BUDGET_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {BUDGET_LEVEL_LABELS[level]}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  data-testid="offer-concession"
                  disabled={submitting || effectivePartyId === ""}
                  onClick={() =>
                    void runAction(() =>
                      reformAction({
                        type: "concession",
                        partyId: effectivePartyId,
                        budgetBlock: concessionBlock,
                        minBudgetLevel: concessionLevel,
                      }),
                    )
                  }
                  className="mt-2 rounded-lg border border-sky-600/60 bg-sky-600/20 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-600/30 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Ofrecer Concesión
                </button>
              </div>

              <div
                data-testid="reform-bribe"
                className="rounded-lg border border-rose-900/60 bg-rose-950/20 p-3 text-xs"
              >
                <h4 className="text-sm font-semibold text-rose-200">
                  Usar Fondos Reservados / Soborno
                </h4>
                <p data-testid="bribe-scandal-risk" className="mt-1 text-rose-200">
                  Riesgo de escándalo: actual{" "}
                  <strong className="tabular-nums">{formatPercent(currentScandalRisk)}</strong> →
                  proyectado{" "}
                  <strong className="tabular-nums">{formatPercent(projectedScandalRisk)}</strong> (+
                  {formatPercent(bribeIncrement)}). Un escándalo hunde la aprobación y la
                  estabilidad.
                </p>
                <p className="mt-1 text-slate-400">
                  Sobornos usados: {activeReform.bribeCount} /{" "}
                  {ENGINE_CONFIG.reforms.maxBribesPerReform}. Aumenta el apoyo al proyecto pero
                  eleva el riesgo de escándalo.
                </p>
                <button
                  type="button"
                  data-testid="use-reserved-funds"
                  disabled={
                    submitting ||
                    activeReform.bribeCount >= ENGINE_CONFIG.reforms.maxBribesPerReform
                  }
                  onClick={() => void runAction(() => reformAction({ type: "bribe" }))}
                  className="mt-2 rounded-lg border border-rose-700/70 bg-rose-950/50 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/60 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Usar Fondos Reservados / Soborno
                </button>
              </div>
            </div>
          ) : null}

          <button
            type="button"
            data-testid="withdraw-reform"
            disabled={submitting}
            onClick={() => void runAction(() => reformAction({ type: "withdraw" }))}
            className="rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700/60 disabled:opacity-40"
          >
            Retirar
          </button>
        </section>
      ) : null}

      <section aria-label="Catálogo de Reformas Macro" className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">Catálogo de Reformas Macro</h3>
          <p className="text-xs text-slate-400">
            {MACRO_REFORM_CATEGORIES.length} categorías · solo puede tramitarse una reforma a la
            vez.
          </p>
        </div>
        <div className="space-y-3">
          {MACRO_REFORM_CATEGORIES.map((category) => {
            const currentLaw = MACRO_REFORM_CATALOG[enactedLaws[category]];
            const laws = Object.values(MACRO_REFORM_CATALOG).filter(
              (law) => law.category === category,
            );
            return (
              <div
                key={category}
                data-testid={`reform-category-${category}`}
                className="rounded-xl border border-slate-800 bg-slate-900/70 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-violet-300">
                    {CATEGORY_LABELS[category]}
                  </h4>
                  <span
                    data-testid={`enacted-law-${category}`}
                    className="rounded-full border border-emerald-700/60 bg-emerald-950/30 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
                  >
                    Vigente: {currentLaw?.name ?? enactedLaws[category]}
                  </span>
                </div>
                <ul className="mt-2 space-y-2">
                  {laws.map((law) => {
                    const isEnacted = enactedLaws[category] === law.id;
                    const isInProgress = activeReform?.lawId === law.id;
                    const cannotStart = activeReform !== undefined || isEnacted || submitting;
                    return (
                      <li
                        key={law.id}
                        data-testid={`reform-law-${law.id}`}
                        className={`rounded-lg border p-2 text-xs ${
                          isEnacted
                            ? "border-emerald-800/60 bg-emerald-950/20"
                            : "border-slate-800 bg-slate-950/50"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-100">{law.name}</p>
                            <p className="mt-0.5 text-slate-400">{law.description}</p>
                            <p className="mt-1 text-[11px] text-slate-500">
                              Estudio {law.baseStudyWeeks} sem · Debate {law.baseDebateWeeks} sem ·
                              Deriva {law.autocraticDriftDelta > 0 ? "+" : ""}
                              {law.autocraticDriftDelta}
                              {law.requiresSupermajority ? " · Mayoría calificada" : ""}
                              {law.locksMonetaryStance ? " · Bloquea postura monetaria" : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            data-testid={`start-reform-${law.id}`}
                            disabled={cannotStart}
                            onClick={() => void runAction(() => startReform(law.id))}
                            className="rounded-lg border border-violet-600/60 bg-violet-600/20 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-600/30 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {isInProgress ? "En trámite" : isEnacted ? "Vigente" : "Iniciar reforma"}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </section>
    </aside>
  );
}
