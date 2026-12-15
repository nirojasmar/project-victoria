import { useMemo } from "react";
import {
  RESOURCE_IDS,
  createDefaultResourcePolicy,
  previewPolicyImpact,
  type CountryRuntimeState,
  type PolicyDecisions,
  type PreviewDirection,
  type PreviewMagnitude,
  type PreviewMetric,
  type ResourcePolicyMap,
} from "@victoria/engine";
import { formatPercent, formatSignedMetricDelta } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

const TAX_KEYS = ["income", "corporate", "consumption"] as const;
const BUDGET_KEYS = [
  "infrastructure",
  "education",
  "healthAndSocial",
  "researchAndDev",
  "defense",
  "adminAndJustice",
] as const;
const EPSILON = 1e-9;

const METRIC_LABELS: Record<PreviewMetric, string> = {
  investmentClimate: "Clima de inversión",
  informalityRate: "Informalidad",
  inflationRate: "Inflación",
  infrastructure: "Infraestructura",
  securityIndex: "Seguridad interior",
  tradeBalance: "Balanza comercial",
  resourceProduction: "Producción de recursos",
  resourceTrade: "Comercio de recursos",
};

const MAGNITUDE_LABELS: Record<PreviewMagnitude, string> = {
  none: "sin efecto",
  low: "bajo",
  medium: "medio",
  high: "alto",
};

const DIRECTION_GLYPH: Record<PreviewDirection, string> = {
  up: "↑",
  down: "↓",
  neutral: "→",
};

function differs(staged: number | undefined, current: number): boolean {
  return staged !== undefined && Math.abs(staged - current) > EPSILON;
}

/** Un cambio pendiente existe sólo si algún valor difiere del vigente. */
function hasPendingPolicyChanges(
  country: CountryRuntimeState,
  staged: PolicyDecisions,
  baseResourcePolicies?: ResourcePolicyMap,
): boolean {
  const hasResourceChange = RESOURCE_IDS.some((id) => {
    const patch = staged.resourcePolicies?.[id];
    if (!patch) return false;
    const base = baseResourcePolicies?.[id] ?? createDefaultResourcePolicy();
    return (
      differs(patch.subsidyPctGdp, base.subsidyPctGdp) ||
      differs(patch.tariffRate, base.tariffRate) ||
      (patch.regulatoryStance !== undefined &&
        patch.regulatoryStance !== base.regulatoryStance)
    );
  });
  return (
    TAX_KEYS.some((key) => differs(staged.taxRates?.[key], country.fiscal.taxRates[key])) ||
    BUDGET_KEYS.some((key) =>
      differs(staged.budgetPctGdp?.[key], country.fiscal.budgetPctGdp[key]),
    ) ||
    differs(staged.centralBankRate, country.economy.centralBankRate) ||
    differs(staged.avgTariffRate, country.trade.avgTariffRate) ||
    hasResourceChange
  );
}

/** Verde si el movimiento favorece al país; las tasas bajan, los índices suben. */
function directionClass(metric: PreviewMetric, direction: PreviewDirection): string {
  if (direction === "neutral") return "text-slate-400";
  const favorable: PreviewDirection =
    metric === "informalityRate" || metric === "inflationRate" ? "down" : "up";
  return direction === favorable ? "text-emerald-400" : "text-amber-400";
}

interface MetricCardProps {
  label: string;
  value: string;
  hint?: string;
  testId: string;
}

function PreviewStat({ label, value, hint, testId }: MetricCardProps) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </span>
      <span
        data-testid={testId}
        className="mt-1 block text-lg font-semibold tabular-nums text-slate-50"
      >
        {value}
      </span>
      {hint ? <span className="mt-0.5 block text-xs text-slate-500">{hint}</span> : null}
    </div>
  );
}

export function PolicyPreviewCard() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const stagedPolicies = useGameStore(selectors.stagedPolicies);

  const country = world && playerCountryId ? world.countries[playerCountryId] : undefined;
  const pending =
    country !== undefined &&
    hasPendingPolicyChanges(
      country,
      stagedPolicies,
      world?.resources?.[playerCountryId ?? ""]?.policies,
    );

  const preview = useMemo(() => {
    if (!world || !playerCountryId || !pending) return null;
    return previewPolicyImpact(world, playerCountryId, stagedPolicies);
  }, [world, playerCountryId, pending, stagedPolicies]);

  if (!preview) return null;

  const { fiscalDeltaAnnualBillions: fiscal, realInterestRate } = preview;

  return (
    <section
      data-testid="policy-preview-card"
      className="rounded-xl border border-sky-900/60 bg-slate-900 p-4"
    >
      <header>
        <h2 className="text-sm font-semibold text-sky-200">Si aplicas estos cambios:</h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Previsión inmediata con los sistemas del motor, sin avanzar la simulación.
        </p>
      </header>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <PreviewStat
          label="Ingresos públicos (anual)"
          value={formatSignedMetricDelta(fiscal.revenue, "billionsUsd")}
          testId="policy-preview-fiscal-revenue"
        />
        <PreviewStat
          label="Gastos públicos (anual)"
          value={formatSignedMetricDelta(fiscal.spending, "billionsUsd")}
          testId="policy-preview-fiscal-spending"
        />
        <PreviewStat
          label="Saldo fiscal (anual)"
          value={formatSignedMetricDelta(fiscal.balance, "billionsUsd")}
          hint="Variación estimada del saldo"
          testId="policy-preview-fiscal-balance"
        />
        <PreviewStat
          label="Aprobación inmediata"
          value={formatSignedMetricDelta(preview.immediateApprovalDelta, "index")}
          testId="policy-preview-approval"
        />
        <PreviewStat
          label="Tasa de interés real"
          value={formatPercent(realInterestRate.value)}
          hint="Tasa del banco central menos inflación"
          testId="policy-preview-real-rate"
        />
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 sm:col-span-2 lg:col-span-3">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Postura monetaria
          </span>
          <span
            data-testid="policy-preview-monetary-posture"
            className="mt-1 block text-sm text-slate-200"
          >
            {realInterestRate.label}
          </span>
        </div>
      </div>

      {preview.warnings.length > 0 ? (
        <div
          data-testid="policy-preview-warnings"
          role="alert"
          className="mt-3 rounded-lg border border-amber-700/60 bg-amber-950/40 p-3"
        >
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
            Advertencias
          </h3>
          <ul className="mt-1 space-y-1">
            {preview.warnings.map((warning) => (
              <li
                key={warning}
                data-testid="policy-preview-warning"
                className="text-xs text-amber-200"
              >
                {warning}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        Efectos direccionales
      </h3>
      <ul data-testid="policy-preview-effects" className="mt-2 space-y-1.5">
        {preview.directionalEffects.map((effect) => (
          <li
            key={effect.metric}
            data-testid={`policy-preview-effect-${effect.metric}`}
            className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2"
          >
            <span
              aria-hidden="true"
              className={`mt-0.5 text-base font-semibold ${directionClass(
                effect.metric,
                effect.direction,
              )}`}
            >
              {DIRECTION_GLYPH[effect.direction]}
            </span>
            <div>
              <p className="text-sm text-slate-200">
                {METRIC_LABELS[effect.metric]}{" "}
                <span className="text-xs text-slate-400">
                  · impacto {MAGNITUDE_LABELS[effect.magnitude]}
                </span>
              </p>
              <p className="text-xs text-slate-500">{effect.summary}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
