import { POLICY_LIMITS, type CountryRuntimeState, type PolicyDecisions } from "@victoria/engine";
import { formatPercent, formatSignedPp } from "../../lib/formatters";
import { NumericSlider } from "../common/NumericSlider";

type TaxKey = "income" | "corporate" | "consumption";

const TAX_SLIDERS: readonly { key: TaxKey; label: string; description: string }[] = [
  { key: "income", label: "Impuesto a la renta", description: "Tipo marginal sobre personas" },
  { key: "corporate", label: "Impuesto corporativo", description: "Tipo sobre beneficios" },
  {
    key: "consumption",
    label: "Impuesto al consumo",
    description: "Impuesto sobre el consumo (IVA)",
  },
];

const CENTRAL_BANK_TOOLTIP =
  "Subir la tasa nominal eleva la tasa real (nominal − inflación), frena la inflación y atrae capital extranjero. Sin embargo, encarece el crédito y reduce el crecimiento de los sectores productivos. Bajarla estimula la actividad, pero puede acelerar los precios.";

const TAX_TOOLTIPS: Record<TaxKey, string> = {
  income:
    "Grava la renta de las personas. Aumenta la recaudación y la redistribución, pero reduce la renta disponible y el consumo; junto al impuesto corporativo, eleva la informalidad laboral.",
  corporate:
    "Grava los beneficios empresariales. Aumenta la recaudación, pero deteriora el clima de inversión y eleva la informalidad, lo que frena la inversión y el crecimiento.",
  consumption:
    "Grava el consumo (IVA). Recauda sobre todo el PIB y es difícil de evadir, pero reduce el consumo de los hogares y es regresivo: pesa más en las rentas bajas.",
};

export interface PolicySlidersProps {
  country: CountryRuntimeState;
  stagedPolicies: PolicyDecisions;
  onStage: (patch: PolicyDecisions) => void;
  onReset: () => void;
  /** Palancas gestionadas actualmente por un ministro IA delegado. */
  aiManaged?: {
    centralBankRate?: boolean;
    income?: boolean;
    corporate?: boolean;
    consumption?: boolean;
  };
}

const AI_MANAGED_LABEL = "Gestionado por Ministro IA";

function taxPatch(key: TaxKey, value: number): PolicyDecisions {
  switch (key) {
    case "income":
      return { taxRates: { income: value } };
    case "corporate":
      return { taxRates: { corporate: value } };
    case "consumption":
      return { taxRates: { consumption: value } };
  }
}

function posture(realRate: number): { label: string; className: string } {
  if (Math.abs(realRate) < 1e-9) {
    return { label: "Neutral", className: "border-slate-600 bg-slate-800 text-slate-200" };
  }
  if (realRate > 0) {
    return { label: "Restrictiva", className: "border-amber-700 bg-amber-950/50 text-amber-200" };
  }
  return { label: "Expansiva", className: "border-sky-700 bg-sky-950/50 text-sky-200" };
}

function RealRateBadge({
  realRate,
  draft,
}: {
  realRate: number;
  draft?: boolean;
}) {
  const current = posture(realRate);
  return (
    <div
      data-testid={draft ? "real-rate-draft" : "real-rate-current"}
      className="flex flex-wrap items-center gap-2 text-xs"
    >
      <span className="text-slate-400">
        {draft ? "Tasa real del borrador" : "Tasa real vigente"}:
      </span>
      <span className="font-medium tabular-nums text-slate-100">{formatPercent(realRate)}</span>
      <span
        data-testid={draft ? "monetary-posture-draft" : "monetary-posture-current"}
        className={`rounded-full border px-2 py-0.5 font-semibold ${current.className}`}
      >
        {current.label}
      </span>
    </div>
  );
}

/**
 * Controles de política monetaria y fiscal. Sólo preparan el borrador del
 * jugador: el motor aplica los cambios al avanzar la semana.
 */
export function PolicySliders({
  country,
  stagedPolicies,
  onStage,
  onReset,
  aiManaged = {},
}: PolicySlidersProps) {
  const currentRate = country.economy.centralBankRate;
  const draftRate = stagedPolicies.centralBankRate ?? currentRate;
  const inflation = country.economy.inflationRate;
  const hasStagedChanges =
    stagedPolicies.centralBankRate !== undefined ||
    Object.keys(stagedPolicies.taxRates ?? {}).length > 0;
  // Misma suma que `applyPolicies`: variación agregada de la carga tributaria.
  const taxChangeDelta = TAX_SLIDERS.reduce(
    (sum, { key }) =>
      sum +
      (stagedPolicies.taxRates?.[key] ?? country.fiscal.taxRates[key]) -
      country.fiscal.taxRates[key],
    0,
  );

  return (
    <section
      aria-labelledby="policy-sliders-title"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="policy-sliders-title"
            className="text-sm font-semibold uppercase tracking-wider text-slate-300"
          >
            Política monetaria e impuestos
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            El borrador no altera el mundo hasta que avanzas la semana.
          </p>
        </div>
        <button
          type="button"
          onClick={onReset}
          disabled={!hasStagedChanges}
          data-testid="reset-policies"
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Descartar cambios
        </button>
      </div>

      <div className="mt-4 space-y-3">
        <div className="space-y-1">
          <NumericSlider
            id="central-bank-rate"
            label="Tasa de interés del banco central"
            description="Tasa nominal anual fijada por la autoridad monetaria."
            tooltip={CENTRAL_BANK_TOOLTIP}
            value={draftRate}
            currentValue={currentRate}
            min={POLICY_LIMITS.centralBankRateMin}
            max={POLICY_LIMITS.centralBankRateMax}
            step={0.001}
            testId="slider-central-bank-rate"
            onChange={(value) => onStage({ centralBankRate: value })}
          />
          {aiManaged.centralBankRate ? (
            <p
              data-testid="ai-managed-central-bank-rate"
              className="text-[11px] font-medium text-sky-300"
            >
              {AI_MANAGED_LABEL}
            </p>
          ) : null}
        </div>
        <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <RealRateBadge realRate={currentRate - inflation} />
          <RealRateBadge realRate={draftRate - inflation} draft />
          <p className="text-xs text-slate-500">
            Tasa real = tasa nominal − inflación ({formatPercent(inflation)}). Una tasa real
            positiva frena la demanda; una negativa la estimula.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          {TAX_SLIDERS.map(({ key, label, description }) => {
            const currentTax = country.fiscal.taxRates[key];
            const draftTax = stagedPolicies.taxRates?.[key] ?? currentTax;
            return (
              <div key={key} className="space-y-1">
                <NumericSlider
                  id={`tax-rate-${key}`}
                  label={label}
                  description={description}
                  tooltip={TAX_TOOLTIPS[key]}
                  value={draftTax}
                  currentValue={currentTax}
                  min={POLICY_LIMITS.taxRateMin}
                  max={POLICY_LIMITS.taxRateMax}
                  step={0.001}
                  testId={`slider-tax-${key}`}
                  onChange={(value) => onStage(taxPatch(key, value))}
                />
                {aiManaged[key] ? (
                  <p
                    data-testid={`ai-managed-tax-${key}`}
                    className="text-[11px] font-medium text-sky-300"
                  >
                    {AI_MANAGED_LABEL}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>

        <p
          data-testid="tax-change-delta"
          className={`text-xs ${
            Math.abs(taxChangeDelta) < 1e-9
              ? "text-slate-400"
              : taxChangeDelta > 0
                ? "text-amber-300"
                : "text-emerald-300"
          }`}
        >
          Variación de carga tributaria total (taxChangeDelta):{" "}
          {formatSignedPp(taxChangeDelta)}
        </p>
      </div>

      {hasStagedChanges ? (
        <p
          data-testid="staged-policy-badge"
          className="mt-3 rounded-lg border border-sky-800 bg-sky-950/40 px-3 py-2 text-xs text-sky-200"
        >
          Hay cambios en borrador. Se aplicarán al avanzar la semana.
        </p>
      ) : null}
    </section>
  );
}
