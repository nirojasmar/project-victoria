import {
  applyPolicies,
  computeSecurityEquilibrium,
  createDefaultUniqueMegaprojectCatalog,
  resolveJournalMetric,
  type CountryRuntimeState,
  type JournalCategory,
  type JournalConditionOperator,
  type JournalEntry,
  type JournalMetricKey,
  type StructuralModifier,
  type StructuralModifierEffects,
  type TrackedMetric,
} from "@victoria/engine";
import { CausalTooltip } from "../common/CausalTooltip";
import { MEGAPROJECT_PHASE_LABELS } from "../city/CityIllustration";
import {
  formatDecimal,
  formatIndex,
  formatMetricValue,
  formatPercent,
  formatPercentPrecise,
  type MetricUnit,
} from "../../lib/formatters";
import { structuralEffectLines } from "../../lib/structuralEffects";
import { selectors, useGameStore } from "../../store/useGameStore";

interface MetricMeta {
  label: string;
  unit: MetricUnit;
}

/** Etiqueta y unidad de cada métrica que un objetivo puede evaluar. */
const METRIC_META: Record<JournalMetricKey, MetricMeta> = {
  securityIndex: { label: "Seguridad", unit: "index" },
  internalConflictSeverity: { label: "Conflicto interno", unit: "percent" },
  transport: { label: "Transporte", unit: "index" },
  energy: { label: "Energía", unit: "index" },
  telecom: { label: "Telecomunicaciones", unit: "index" },
  infrastructureAverage: { label: "Infraestructura media", unit: "index" },
  inflationRate: { label: "Inflación", unit: "percent" },
  unemploymentRate: { label: "Desempleo", unit: "percent" },
  informalityRate: { label: "Informalidad", unit: "percent" },
  debtToGdpRatio: { label: "Deuda/PIB", unit: "percent" },
  socialStability: { label: "Estabilidad social", unit: "index" },
  governmentApproval: { label: "Aprobación", unit: "index" },
  investmentClimate: { label: "Clima de inversión", unit: "index" },
  gdpGrowthAnnual: { label: "Crecimiento anual", unit: "percent" },
  fiscalBalancePctGdp: { label: "Balance fiscal", unit: "percent" },
  reservesBillionsUsd: { label: "Reservas", unit: "billionsUsd" },
  bondYield10y: { label: "Bono a 10 años", unit: "percent" },
};

const OPERATOR_LABELS: Record<JournalConditionOperator, string> = {
  ">=": "≥",
  "<=": "≤",
  ">": ">",
  "<": "<",
};

const CATEGORY_LABELS: Record<JournalCategory, string> = {
  stability: "Estabilidad",
  economy: "Economía",
  security: "Seguridad",
  fiscal: "Fiscal",
  development: "Desarrollo",
};

const STATUS_LABELS: Record<JournalEntry["status"], string> = {
  active: "En curso",
  completed: "Completado",
  failed: "Fallido",
};

const UNIQUE_MEGAPROJECT_CATALOG = createDefaultUniqueMegaprojectCatalog();

function ModifierEffects({ effects }: { effects: StructuralModifierEffects }) {
  const lines = structuralEffectLines(effects);
  if (lines.length === 0) {
    return null;
  }

  return (
    <ul className="mt-2 space-y-1">
      {lines.map(({ key, label, value }) => (
        <li key={key} className="flex items-baseline justify-between gap-3 text-xs">
          <span className="text-slate-400">{label}</span>
          <span className="font-medium tabular-nums text-slate-200">{value}</span>
        </li>
      ))}
    </ul>
  );
}

function StructuralModifierCard({ modifier }: { modifier: StructuralModifier }) {
  return (
    <li
      data-testid={`structural-modifier-${modifier.id}`}
      className="rounded-lg border border-slate-800 bg-slate-950/40 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-100">{modifier.name}</h3>
        <span
          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
            modifier.isRemovable
              ? "border-amber-700/50 bg-amber-950/40 text-amber-300"
              : "border-slate-700 bg-slate-800/60 text-slate-300"
          }`}
        >
          {modifier.isRemovable ? "Se puede retirar" : "Permanente"}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-400">{modifier.description}</p>
      <div className="mt-3">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="text-slate-400">Severidad</span>
          <span
            data-testid={`structural-modifier-severity-${modifier.id}`}
            className="font-medium tabular-nums text-slate-200"
          >
            {formatPercent(modifier.severity)}
          </span>
        </div>
        <div
          role="meter"
          aria-label={`Severidad de ${modifier.name}`}
          aria-valuemin={0}
          aria-valuemax={1}
          aria-valuenow={modifier.severity}
          className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
        >
          <div
            className="h-full rounded-full bg-amber-500"
            style={{ width: `${Math.min(Math.max(modifier.severity, 0), 1) * 100}%` }}
          />
        </div>
      </div>
      <ModifierEffects effects={modifier.effects} />
    </li>
  );
}

function JournalEntryCard({
  entry,
  country,
  modifiers,
}: {
  entry: JournalEntry;
  country: CountryRuntimeState;
  modifiers: readonly StructuralModifier[];
}) {
  const progress = Math.min(Math.max(entry.progressPct, 0), 100);
  const removed = modifiers.find((modifier) => modifier.id === entry.removesModifierId);

  return (
    <li
      data-testid={`journal-entry-${entry.id}`}
      className="rounded-xl border border-slate-800 bg-slate-950/40 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">{entry.title}</h3>
          <p className="text-[11px] uppercase tracking-wider text-slate-500">
            {CATEGORY_LABELS[entry.category]}
          </p>
        </div>
        <span
          data-testid={`journal-status-${entry.id}`}
          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
            entry.status === "completed"
              ? "border-emerald-700/50 bg-emerald-950/40 text-emerald-300"
              : entry.status === "failed"
                ? "border-rose-700/50 bg-rose-950/40 text-rose-300"
                : "border-sky-700/50 bg-sky-950/40 text-sky-300"
          }`}
        >
          {STATUS_LABELS[entry.status]}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-400">{entry.description}</p>

      <div className="mt-3">
        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="text-slate-400">
            <span data-testid={`journal-weeks-${entry.id}`}>
              Semanas cumplidas: {entry.weeksMet}/{entry.requiredWeeks}
            </span>
          </span>
          <span className="font-medium tabular-nums text-slate-200">
            {Math.round(progress)} %
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={`Progreso de ${entry.title}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          data-testid={`journal-progress-${entry.id}`}
          className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-800"
        >
          <div
            className={`h-full rounded-full ${
              entry.status === "completed" ? "bg-emerald-500" : "bg-sky-500"
            }`}
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <ul className="mt-3 space-y-1 border-t border-slate-800 pt-2">
        {entry.targetConditions.map((condition, index) => {
          const meta = METRIC_META[condition.metric];
          const current = resolveJournalMetric(country, condition.metric);
          const label =
            condition.label ??
            `${meta.label} ${OPERATOR_LABELS[condition.operator]} ${formatMetricValue(
              condition.threshold,
              meta.unit,
            )}`;

          return (
            <li
              key={`${condition.metric}-${index}`}
              data-testid={`journal-condition-${entry.id}-${index}`}
              className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs"
            >
              <span className="text-slate-300">{label}</span>
              <span className="text-slate-400">
                Actual:{" "}
                <span
                  data-testid={`journal-condition-current-${entry.id}-${index}`}
                  className="font-medium tabular-nums text-slate-200"
                >
                  {formatMetricValue(current, meta.unit)}
                </span>
              </span>
            </li>
          );
        })}
      </ul>

      {entry.removesModifierId ? (
        <p data-testid={`journal-removes-${entry.id}`} className="mt-3 text-xs text-emerald-300">
          {removed
            ? `Retira el modificador: ${removed.name}`
            : "Retira un modificador estructural al completarse."}
        </p>
      ) : null}

      {entry.rewardModifier ? (
        <div
          data-testid={`journal-reward-${entry.id}`}
          className="mt-3 rounded-lg border border-emerald-800/40 bg-emerald-950/20 p-2"
        >
          <p className="text-xs font-medium text-emerald-200">
            Recompensa: {entry.rewardModifier.name}
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-100/70">
            {entry.rewardModifier.description}
          </p>
          <ModifierEffects effects={entry.rewardModifier.effects} />
        </div>
      ) : null}
    </li>
  );
}

function SecurityPanel({
  country,
  metric,
}: {
  country: CountryRuntimeState;
  metric: TrackedMetric | null;
}) {
  const value = metric?.value ?? country.security.securityIndex;
  const conflict = country.security.internalConflictSeverity;
  const stagedPolicies = useGameStore(selectors.stagedPolicies);

  const equilibriumTarget = computeSecurityEquilibrium(country);
  const stagedBudget = stagedPolicies.budgetPctGdp;
  const hasStagedBudget = stagedBudget !== undefined && Object.keys(stagedBudget).length > 0;
  const projectedTarget = hasStagedBudget
    ? computeSecurityEquilibrium(applyPolicies(country, stagedPolicies).country)
    : null;
  const showProjectedTarget =
    projectedTarget !== null && Math.abs(projectedTarget - equilibriumTarget) > 1e-4;
  const securitySpending =
    country.fiscal.budgetPctGdp.defense +
    country.fiscal.budgetPctGdp.adminAndJustice +
    country.fiscal.budgetPctGdp.education;

  return (
    <section
      data-testid="security-panel"
      aria-label="Índice de seguridad"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
        Índice de Seguridad
      </h2>

      <CausalTooltip label="Seguridad interior" metric={metric} unit="index">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm font-medium text-slate-200">Seguridad interior</span>
            <span
              data-testid="security-index-value"
              className="text-sm font-semibold tabular-nums text-slate-100"
            >
              {formatIndex(value)} / 100
            </span>
          </div>
          <div
            role="meter"
            aria-label="Índice de seguridad interior"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
            className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800"
          >
            <div
              className={`h-full rounded-full ${value < 50 ? "bg-amber-500" : "bg-sky-500"}`}
              style={{ width: `${Math.min(Math.max(value, 0), 100)}%` }}
            />
          </div>
        </div>
      </CausalTooltip>

      {conflict > 0 ? (
        <p data-testid="security-conflict-severity" className="mt-3 text-xs text-amber-300">
          Conflicto interno: {formatPercent(conflict)}
        </p>
      ) : null}

      <div
        data-testid="security-equilibrium"
        className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3"
      >
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Objetivo de equilibrio
        </h3>
        <p className="mt-1 text-sm text-slate-200">
          Nivel de largo plazo:{" "}
          <span
            data-testid="security-equilibrium-target"
            className="font-semibold tabular-nums text-slate-50"
          >
            {formatIndex(equilibriumTarget)} / 100
          </span>
        </p>
        {projectedTarget !== null && showProjectedTarget ? (
          <p className="text-xs text-slate-400">
            Con el borrador:{" "}
            <span
              data-testid="security-equilibrium-projected"
              className="font-semibold tabular-nums text-slate-200"
            >
              {formatIndex(projectedTarget)} / 100
            </span>
          </p>
        ) : null}
        <p data-testid="security-equilibrium-levers" className="mt-2 text-xs text-slate-400">
          Lo suben el gasto en Defensa, Justicia y Educación (
          {formatPercentPrecise(securitySpending)} del PIB) y la estabilidad social (
          {formatIndex(country.politics.socialStability)} / 100). Lo frenan el conflicto interno, la
          informalidad ({formatPercent(country.economy.informalityRate)}), el desempleo (
          {formatPercent(country.economy.unemploymentRate)}) y la inflación (
          {formatPercent(country.economy.inflationRate)}).
        </p>
      </div>

      <p className="mt-3 text-xs text-slate-500">
        Abre el desglose para ver los factores que movieron el índice esta semana.
      </p>
    </section>
  );
}

function UniqueMegaprojectsSection({ country }: { country: CountryRuntimeState }) {
  const regions = country.regions ?? [];
  const definitions = Object.values(UNIQUE_MEGAPROJECT_CATALOG)
    .filter((definition) => definition.countryId === country.id)
    .sort((a, b) => a.era - b.era || a.name.localeCompare(b.name));
  const instances = regions.flatMap((region) => region.megaprojects);

  return (
    <section
      data-testid="journal-unique-megaprojects"
      aria-label="Megaproyectos Únicos"
      className="@container space-y-3"
    >
      <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
        Megaproyectos Únicos
      </h2>
      {definitions.length === 0 ? (
        <p className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs text-slate-400">
          Este país no tiene Megaproyectos Únicos en el catálogo.
        </p>
      ) : (
        <ul className="grid gap-3 @[520px]:grid-cols-2">
          {definitions.map((definition) => {
            const instance = instances.find(
              (project) => project.definitionId === definition.id,
            );
            const entry = country.journalEntries.find(
              (candidate) => candidate.id === definition.journalEntryId,
            );
            const completed =
              instance?.phase === "completed" || (instance === undefined && entry?.status === "completed");
            const status = completed
              ? "Completada"
              : instance !== undefined
                ? "En curso"
                : "Disponible";
            const progress = completed ? 100 : Math.min(100, Math.max(0, instance?.progressPct ?? 0));
            const region = regions.find((candidate) => candidate.id === definition.regionId);
            const phaseLabel = instance
              ? MEGAPROJECT_PHASE_LABELS[instance.phase]
              : completed
                ? "Completada"
                : "Pendiente de iniciar";

            return (
              <li
                key={definition.id}
                data-testid={`unique-journal-${definition.id}`}
                className="rounded-xl border border-slate-800 bg-slate-950/40 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">{definition.name}</h3>
                    <p className="text-[11px] text-slate-500">
                      {region?.name ?? definition.regionId} · Era {definition.era === 1 ? "I" : "II"}
                    </p>
                  </div>
                  <span
                    data-testid={`unique-journal-status-${definition.id}`}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                      completed
                        ? "border-emerald-700/50 bg-emerald-950/40 text-emerald-300"
                        : instance !== undefined
                          ? "border-sky-700/50 bg-sky-950/40 text-sky-300"
                          : "border-slate-700 bg-slate-800/60 text-slate-300"
                    }`}
                  >
                    {status}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                  <span>Prestigio +{formatDecimal(definition.prestigeBonus ?? 0)}</span>
                  {definition.historicalPost2000 ? (
                    <span>Histórica</span>
                  ) : definition.era === 2 ? (
                    <span>Futurista · Era II</span>
                  ) : (
                    <span>Futurista · Era I</span>
                  )}
                </div>

                <p
                  data-testid={`unique-journal-phase-${definition.id}`}
                  className="mt-2 text-xs text-slate-300"
                >
                  {phaseLabel}
                </p>
                <div className="mt-1.5 flex items-center gap-2">
                  <div
                    role="progressbar"
                    aria-label={`Progreso de ${definition.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progress}
                    data-testid={`unique-journal-progress-${definition.id}`}
                    className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800"
                  >
                    <div
                      className={`h-full rounded-full ${completed ? "bg-emerald-500" : "bg-cyan-400"}`}
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <span className="text-xs tabular-nums text-slate-300">{formatIndex(progress)} %</span>
                </div>
                <a
                  href={`#${definition.journalEntryId}`}
                  className="mt-2 inline-block text-[11px] text-sky-300 underline decoration-sky-500/40 hover:text-sky-200"
                >
                  Entrada de Journal: {definition.journalEntryId}
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function JournalTab() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const causalLog = useGameStore(selectors.causalLog);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const lastReport = causalLog[causalLog.length - 1];
  const report = lastReport?.countries[playerCountryId] ?? null;
  const activeEntries = country.journalEntries.filter((entry) => entry.status === "active");
  const finishedEntries = country.journalEntries.filter((entry) => entry.status !== "active");

  return (
    <div data-testid="journal-tab" data-tour-id="journal-tab" className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <section
          data-testid="journal-modifiers"
          data-tour-id="journal-modifiers"
          aria-label="Modificadores estructurales activos"
          className="rounded-xl border border-slate-800 bg-slate-900 p-4"
        >
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
            Modificadores estructurales activos
          </h2>
          {country.structuralModifiers.length === 0 ? (
            <p data-testid="journal-no-modifiers" className="text-xs text-slate-400">
              No hay modificadores estructurales activos.
            </p>
          ) : (
            <ul className="space-y-3">
              {country.structuralModifiers.map((modifier) => (
                <StructuralModifierCard key={modifier.id} modifier={modifier} />
              ))}
            </ul>
          )}
        </section>

        <SecurityPanel country={country} metric={report?.securityIndex ?? null} />
      </div>

      <UniqueMegaprojectsSection country={country} />

      <section
        aria-label="Objetivos del Journal"
        data-tour-id="journal-objectives"
        className="space-y-3"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          Objetivos del Journal
        </h2>

        {country.journalEntries.length === 0 ? (
          <p
            data-testid="journal-no-entries"
            className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs text-slate-400"
          >
            Este país no tiene objetivos de Journal definidos.
          </p>
        ) : (
          <>
            {activeEntries.length > 0 ? (
              <ul className="space-y-3" aria-label="Objetivos en curso">
                {activeEntries.map((entry) => (
                  <JournalEntryCard
                    key={entry.id}
                    entry={entry}
                    country={country}
                    modifiers={country.structuralModifiers}
                  />
                ))}
              </ul>
            ) : null}

            {finishedEntries.length > 0 ? (
              <ul className="space-y-3" aria-label="Objetivos finalizados">
                {finishedEntries.map((entry) => (
                  <JournalEntryCard
                    key={entry.id}
                    entry={entry}
                    country={country}
                    modifiers={country.structuralModifiers}
                  />
                ))}
              </ul>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
