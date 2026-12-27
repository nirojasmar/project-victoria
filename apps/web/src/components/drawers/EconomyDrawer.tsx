import { useState } from "react";
import {
  BUDGET_BLOCK_IDS,
  BUDGET_LEVELS,
  DEFAULT_ENACTED_LAWS,
  ENGINE_CONFIG,
  MONETARY_STANCES,
  TAX_LEVELS,
  TRADE_STANCES,
  createInitialDiscretePolicies,
  getActiveCrisisCountdowns,
  previewDiscretePolicyImpact,
  type BudgetBlockId,
  type BudgetLevel,
  type DiscretePoliciesState,
  type DiscretePolicyLeverId,
  type DiscretePolicyPatch,
  type MonetaryStance,
  type TaxLevel,
  type TradeStance,
} from "@victoria/engine";
import {
  formatPercent,
  formatSignedMetricDelta,
  formatSignedPp,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

export interface EconomyDrawerProps {
  onClose?: () => void;
}

const TAX_LABELS: Record<TaxLevel, string> = {
  minimal: "Mínima",
  low: "Baja",
  standard: "Estándar",
  high: "Alta",
  extreme: "Extrema",
};

const MONETARY_LABELS: Record<MonetaryStance, string> = {
  aggressive_stimulus: "Estímulo Agresivo",
  expansive: "Expansiva",
  neutral: "Neutral",
  restrictive: "Restrictiva",
  anti_inflation_shock: "Choque Anti-Inflación",
};

const TRADE_LABELS: Record<TradeStance, string> = {
  free_trade: "Libre Comercio",
  selective_openness: "Apertura Selectiva",
  protectionism: "Proteccionismo",
  autarky: "Autarquía",
};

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

const LEVER_LABELS: Record<DiscretePolicyLeverId, string> = {
  taxLevel: "Carga Tributaria",
  monetaryStance: "Postura Monetaria",
  tradeStance: "Postura Comercial",
  infrastructure: "Infraestructura y Energía",
  welfare: "Bienestar y Salud",
  educationScience: "Educación y Ciencia",
  securityJustice: "Seguridad y Justicia",
  defense: "Defensa",
};

const BLOCK_REASON_LABELS: Record<string, string> = {
  independent_central_bank: "Bloqueado por Banco Central Independiente",
  cooldown_active: "Enfriamiento activo",
};

const MONETARY_LOCK_LAW_ID = "monetary_independent_cb";

function hasPatchChanges(patch: DiscretePolicyPatch): boolean {
  return (
    patch.taxLevel !== undefined ||
    patch.monetaryStance !== undefined ||
    patch.tradeStance !== undefined ||
    Object.values(patch.budgetLevels ?? {}).some((value) => value !== undefined)
  );
}

function withoutLever(
  patch: DiscretePolicyPatch,
  lever: DiscretePolicyLeverId,
): DiscretePolicyPatch {
  if (lever === "taxLevel" || lever === "monetaryStance" || lever === "tradeStance") {
    const next: DiscretePolicyPatch = { ...patch };
    delete next[lever];
    return next;
  }
  const budgetLevels = { ...(patch.budgetLevels ?? {}) };
  delete budgetLevels[lever];
  const next: DiscretePolicyPatch = { ...patch };
  if (Object.keys(budgetLevels).length > 0) {
    next.budgetLevels = budgetLevels;
  } else {
    delete next.budgetLevels;
  }
  return next;
}

function optionPatch(
  discrete: DiscretePoliciesState,
  lever: DiscretePolicyLeverId,
  value: string,
): DiscretePolicyPatch | null {
  if (lever === "taxLevel") {
    return discrete.taxLevel === value ? null : { taxLevel: value as TaxLevel };
  }
  if (lever === "monetaryStance") {
    return discrete.monetaryStance === value ? null : { monetaryStance: value as MonetaryStance };
  }
  if (lever === "tradeStance") {
    return discrete.tradeStance === value ? null : { tradeStance: value as TradeStance };
  }
  const block = lever as BudgetBlockId;
  return discrete.budgetLevels[block] === value
    ? null
    : { budgetLevels: { [block]: value as BudgetLevel } };
}

function withLeverOption(
  selected: DiscretePolicyPatch,
  lever: DiscretePolicyLeverId,
  option: DiscretePolicyPatch | null,
): DiscretePolicyPatch {
  const base = withoutLever(selected, lever);
  if (option === null) {
    return base;
  }
  if (option.budgetLevels) {
    return {
      ...base,
      budgetLevels: { ...(base.budgetLevels ?? {}), ...option.budgetLevels },
    };
  }
  return { ...base, ...option };
}

function currentOptionValue(
  discrete: DiscretePoliciesState,
  lever: DiscretePolicyLeverId,
): string {
  switch (lever) {
    case "taxLevel":
      return discrete.taxLevel;
    case "monetaryStance":
      return discrete.monetaryStance;
    case "tradeStance":
      return discrete.tradeStance;
    default:
      return discrete.budgetLevels[lever];
  }
}

function stagedOptionValue(
  selected: DiscretePolicyPatch,
  lever: DiscretePolicyLeverId,
): string | undefined {
  switch (lever) {
    case "taxLevel":
      return selected.taxLevel;
    case "monetaryStance":
      return selected.monetaryStance;
    case "tradeStance":
      return selected.tradeStance;
    default:
      return selected.budgetLevels?.[lever];
  }
}

interface LeverGroupProps {
  lever: DiscretePolicyLeverId;
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  discrete: DiscretePoliciesState;
  stagedValue?: string;
  tick: number;
  activeCrisis: boolean;
  locked?: boolean;
  onSelect: (lever: DiscretePolicyLeverId, option: DiscretePolicyPatch | null) => void;
  onHover: (lever: DiscretePolicyLeverId, option: DiscretePolicyPatch | null) => void;
}

function LeverGroup({
  lever,
  label,
  options,
  discrete,
  stagedValue,
  tick,
  activeCrisis,
  locked = false,
  onSelect,
  onHover,
}: LeverGroupProps) {
  const current = currentOptionValue(discrete, lever);
  const remaining = Math.max(0, (discrete.cooldowns?.[lever] ?? 0) - tick);
  return (
    <section
      data-testid={`lever-${lever}`}
      aria-label={label}
      className={`rounded-xl border border-slate-800 bg-slate-900/70 p-3 ${
        locked ? "opacity-90" : ""
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-100">{label}</h3>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            data-testid={`cooldown-${lever}`}
            className={`rounded-full border px-2 py-0.5 tabular-nums ${
              remaining > 0
                ? "border-amber-700/60 bg-amber-950/40 text-amber-200"
                : "border-slate-700 bg-slate-950/60 text-slate-400"
            }`}
          >
            {remaining > 0
              ? `Enfriamiento: ${remaining}/${ENGINE_CONFIG.discretePolicies.cooldownWeeks} sem`
              : "Sin enfriamiento"}
          </span>
          {remaining > 0 && activeCrisis ? (
            <span
              data-testid={`cooldown-bypass-${lever}`}
              className="rounded-full border border-rose-700/60 bg-rose-950/40 px-2 py-0.5 text-rose-200"
            >
              Crisis activa: cooldown omitido
            </span>
          ) : null}
          {locked ? (
            <span
              data-testid="monetary-lock"
              className="rounded-full border border-slate-600 bg-slate-950 px-2 py-0.5 font-semibold text-slate-300"
            >
              🔒 Banco Central Independiente (solo lectura)
            </span>
          ) : null}
        </div>
      </div>
      <div
        role="radiogroup"
        aria-label={label}
        aria-disabled={locked || undefined}
        className="mt-2 flex flex-wrap gap-1.5"
      >
        {options.map((option) => {
          const checked = current === option.value;
          const staged = stagedValue === option.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={locked}
              data-testid={`policy-option-${lever}-${option.value}`}
              data-staged={staged ? "true" : undefined}
              onClick={() => {
                if (locked) return;
                onSelect(lever, optionPatch(discrete, lever, option.value));
              }}
              onMouseEnter={() => onHover(lever, optionPatch(discrete, lever, option.value))}
              onMouseLeave={() => onHover(lever, null)}
              onFocus={() => onHover(lever, optionPatch(discrete, lever, option.value))}
              onBlur={() => onHover(lever, null)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                checked
                  ? "border-sky-500 bg-sky-600/30 text-sky-100"
                  : staged
                    ? "border-amber-400 bg-amber-500/20 text-amber-100"
                    : "border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500 hover:text-slate-100"
              } disabled:cursor-not-allowed disabled:opacity-50`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {locked ? (
        <p className="mt-1.5 text-[11px] text-slate-400">
          La ley vigente <strong>Banco Central Independiente</strong> bloquea el control manual de la
          postura monetaria; la tasa la fija la regla de Taylor del motor.
        </p>
      ) : null}
    </section>
  );
}

/** Cajón de Economía Discreta: cero sliders continuos y previsión causal del motor. */
export function EconomyDrawer({ onClose }: EconomyDrawerProps) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const difficulty = useGameStore(selectors.difficulty);
  const applyDiscretePolicy = useGameStore((state) => state.applyDiscretePolicy);
  const [selected, setSelected] = useState<DiscretePolicyPatch>({});
  const [hovered, setHovered] = useState<{
    lever: DiscretePolicyLeverId;
    option: DiscretePolicyPatch | null;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const country = world && playerCountryId ? world.countries[playerCountryId] : undefined;
  if (!world || !playerCountryId || !country) {
    return (
      <aside data-testid="economy-drawer" className="p-4 text-sm text-slate-400">
        No hay datos económicos disponibles.
      </aside>
    );
  }

  const discrete =
    world.discretePolicies?.[playerCountryId] ??
    country.discretePolicies ??
    createInitialDiscretePolicies();
  const politics = world.politicsV2?.[playerCountryId] ?? country.politicsV2;
  const enactedLaws = politics?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const cbLocked = enactedLaws.monetary_institution === MONETARY_LOCK_LAW_ID;
  const activeCrisis = getActiveCrisisCountdowns(country.crises, ENGINE_CONFIG, difficulty).some(
    (entry) => entry.status === "active",
  );

  const effectivePatch = hovered
    ? withLeverOption(selected, hovered.lever, hovered.option)
    : selected;
  const hasPreview = hasPatchChanges(effectivePatch);
  let preview = null;
  if (hasPreview) {
    try {
      preview = previewDiscretePolicyImpact(world, playerCountryId, effectivePatch, ENGINE_CONFIG);
    } catch {
      preview = null;
    }
  }
  const hasSelected = hasPatchChanges(selected);
  let selectedPreview = null;
  if (hasSelected) {
    try {
      selectedPreview = previewDiscretePolicyImpact(
        world,
        playerCountryId,
        selected,
        ENGINE_CONFIG,
      );
    } catch {
      selectedPreview = null;
    }
  }
  const blockedCount = preview?.blockedLevers.length ?? 0;
  const canConfirm =
    selectedPreview !== null && selectedPreview.blockedLevers.length === 0 && !submitting;

  const handleSelect = (lever: DiscretePolicyLeverId, option: DiscretePolicyPatch | null) => {
    setSelected((current) => withLeverOption(current, lever, option));
  };

  const handleHover = (lever: DiscretePolicyLeverId, option: DiscretePolicyPatch | null) => {
    setHovered((current) => {
      if (option === null) {
        return current && current.lever === lever ? null : current;
      }
      return { lever, option };
    });
  };

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setSubmitting(true);
    try {
      await applyDiscretePolicy(selected);
      if (useGameStore.getState().error === null) {
        setSelected({});
        setHovered(null);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const inflationDirectionLabel =
    preview?.inflationDirection === "up"
      ? "Al alza"
      : preview?.inflationDirection === "down"
        ? "A la baja"
        : "Neutral";

  return (
    <aside
      data-testid="economy-drawer"
      aria-label="Economía Discreta"
      className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-950 p-4 text-slate-100"
    >
      <header className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-sky-400">
            Cajón de Estado · Capa 1
          </p>
          <h2 className="text-lg font-bold text-slate-50">Economía Discreta</h2>
          <p className="mt-1 text-xs text-slate-400">
            Palancas segmentadas sin sliders continuos. Cada cambio tiene enfriamiento de{" "}
            {ENGINE_CONFIG.discretePolicies.cooldownWeeks} semanas (omitido durante crisis activa).
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            aria-label="Cerrar Economía"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cerrar
          </button>
        ) : null}
      </header>

      <LeverGroup
        lever="taxLevel"
        label="Carga Tributaria"
        options={TAX_LEVELS.map((value) => ({ value, label: TAX_LABELS[value] }))}
        discrete={discrete}
        stagedValue={stagedOptionValue(selected, "taxLevel")}
        tick={world.tick}
        activeCrisis={activeCrisis}
        onSelect={handleSelect}
        onHover={handleHover}
      />
      <LeverGroup
        lever="monetaryStance"
        label="Postura Monetaria"
        options={MONETARY_STANCES.map((value) => ({ value, label: MONETARY_LABELS[value] }))}
        discrete={discrete}
        stagedValue={stagedOptionValue(selected, "monetaryStance")}
        tick={world.tick}
        activeCrisis={activeCrisis}
        locked={cbLocked}
        onSelect={handleSelect}
        onHover={handleHover}
      />
      <LeverGroup
        lever="tradeStance"
        label="Postura Comercial"
        options={TRADE_STANCES.map((value) => ({ value, label: TRADE_LABELS[value] }))}
        discrete={discrete}
        stagedValue={stagedOptionValue(selected, "tradeStance")}
        tick={world.tick}
        activeCrisis={activeCrisis}
        onSelect={handleSelect}
        onHover={handleHover}
      />

      <section aria-label="Bloques presupuestarios" className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">
          Bloques Presupuestarios (5 × 4 niveles)
        </h3>
        {BUDGET_BLOCK_IDS.map((block) => (
          <LeverGroup
            key={block}
            lever={block}
            label={BUDGET_BLOCK_LABELS[block]}
            options={BUDGET_LEVELS.map((value) => ({ value, label: BUDGET_LEVEL_LABELS[value] }))}
            discrete={discrete}
            stagedValue={stagedOptionValue(selected, block)}
            tick={world.tick}
            activeCrisis={activeCrisis}
            onSelect={handleSelect}
            onHover={handleHover}
          />
        ))}
      </section>

      <section
        data-testid="economy-preview"
        aria-live="polite"
        className="rounded-xl border border-sky-900/70 bg-sky-950/20 p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-sky-100">Previsión Causal en Vivo</h3>
          <span className="text-[11px] text-sky-300/80">Motor `previewDiscretePolicyImpact`</span>
        </div>
        {!preview ? (
          <p className="mt-2 text-xs text-slate-400">
            Selecciona o pasa el cursor sobre una opción discreta para previsualizar su impacto
            causal antes de confirmar.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <dt className="text-slate-400">Saldo fiscal anualizado</dt>
                <dd data-testid="preview-fiscal-balance" className="font-semibold tabular-nums text-slate-100">
                  {formatSignedMetricDelta(preview.fiscalBalanceBillionsUsd, "billionsUsd")} / año
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <dt className="text-slate-400">Tasa real proyectada</dt>
                <dd data-testid="preview-real-rate" className="font-semibold tabular-nums text-slate-100">
                  {formatPercent(preview.realInterestRate.projected)}{" "}
                  ({formatSignedPp(preview.realInterestRate.delta)})
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <dt className="text-slate-400">Dirección de inflación</dt>
                <dd data-testid="preview-inflation-direction" className="font-semibold text-slate-100">
                  {inflationDirectionLabel} ({formatSignedPp(preview.inflationAnnualDelta)})
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <dt className="text-slate-400">Clima de inversión</dt>
                <dd data-testid="preview-investment-climate" className="font-semibold tabular-nums text-slate-100">
                  {formatSignedMetricDelta(preview.investmentClimateDelta, "index")}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <dt className="text-slate-400">Aprobación inmediata</dt>
                <dd data-testid="preview-approval" className="font-semibold tabular-nums text-slate-100">
                  {formatSignedMetricDelta(preview.approvalImmediateDelta, "index")}
                </dd>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <dt className="text-slate-400">Capacidad de megaproyectos</dt>
                <dd data-testid="preview-megaproject-capacity" className="font-semibold tabular-nums text-slate-100">
                  {formatSignedMetricDelta(preview.megaprojectCapacityDelta, "index")}
                </dd>
              </div>
            </dl>

            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Afinidades de partidos
              </p>
              {preview.partyAffinityDeltas.length === 0 ? (
                <p className="text-xs text-slate-500">Sin cambios de afinidad partidaria.</p>
              ) : (
                <ul data-testid="preview-affinities" className="mt-1 flex flex-wrap gap-1.5 text-xs">
                  {preview.partyAffinityDeltas.map((entry) => (
                    <li
                      key={entry.partyId}
                      data-testid={`preview-affinity-${entry.partyId}`}
                      className="rounded-full border border-slate-700 bg-slate-950/60 px-2 py-0.5"
                    >
                      {entry.partyName}: {formatSignedMetricDelta(entry.delta, "index")}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {blockedCount > 0 ? (
              <ul
                data-testid="preview-blocked"
                className="space-y-1 rounded-lg border border-rose-800/60 bg-rose-950/30 p-2 text-xs text-rose-200"
              >
                {preview.blockedLevers.map((entry) => (
                  <li key={`${entry.lever}:${entry.reason}`}>
                    Bloqueado {LEVER_LABELS[entry.lever]}: {BLOCK_REASON_LABELS[entry.reason] ?? entry.reason}
                  </li>
                ))}
              </ul>
            ) : null}

            {preview.warnings.length > 0 ? (
              <ul
                data-testid="preview-warnings"
                className="space-y-1 rounded-lg border border-amber-800/60 bg-amber-950/30 p-2 text-xs text-amber-200"
              >
                {preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </div>
        )}

        <button
          type="button"
          data-testid="confirm-policy-change"
          disabled={!canConfirm}
          onClick={() => void handleConfirm()}
          className="mt-3 w-full rounded-lg bg-sky-600 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
        >
          {submitting ? "Aplicando…" : "Confirmar cambio"}
        </button>
      </section>
    </aside>
  );
}
