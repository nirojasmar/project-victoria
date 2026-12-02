import { POLICY_LIMITS, type CountryRuntimeState, type PolicyDecisions } from "@victoria/engine";
import { formatPercent, formatSignedPp } from "../../lib/formatters";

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

export interface PolicySlidersProps {
  country: CountryRuntimeState;
  stagedPolicies: PolicyDecisions;
  onStage: (patch: PolicyDecisions) => void;
  onReset: () => void;
}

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

function SliderRow({
  id,
  label,
  description,
  value,
  currentValue,
  min,
  max,
  step,
  testId,
  onChange,
}: {
  id: string;
  label: string;
  description?: string;
  value: number;
  currentValue?: number;
  min: number;
  max: number;
  step: number;
  testId: string;
  onChange: (value: number) => void;
}) {
  const delta = currentValue === undefined ? null : value - currentValue;
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-slate-200">
          {label}
        </label>
        <span className="text-sm font-semibold tabular-nums text-slate-100">
          {formatPercent(value)}
        </span>
      </div>
      {description ? <p className="mt-0.5 text-xs text-slate-500">{description}</p> : null}
      <input
        id={id}
        type="range"
        min={min * 100}
        max={max * 100}
        step={step * 100}
        value={value * 100}
        onChange={(event) => onChange(Number(event.target.value) / 100)}
        aria-label={label}
        data-testid={testId}
        className="mt-3 w-full accent-sky-500"
      />
      {delta !== null ? (
        <p className="mt-1 text-xs text-slate-400">
          Vigente {formatPercent(currentValue ?? 0)} ·{" "}
          <span
            data-testid={`${testId}-delta`}
            className={
              Math.abs(delta) < 1e-9
                ? "text-slate-500"
                : delta > 0
                  ? "text-amber-300"
                  : "text-emerald-300"
            }
          >
            {formatSignedPp(delta)} vs vigente
          </span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Controles de política monetaria y fiscal. Sólo preparan el borrador del
 * jugador: el motor aplica los cambios al avanzar el mes.
 */
export function PolicySliders({
  country,
  stagedPolicies,
  onStage,
  onReset,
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
            El borrador no altera el mundo hasta que avanzas el mes.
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
        <SliderRow
          id="central-bank-rate"
          label="Tasa de interés del banco central"
          description="Tasa nominal anual fijada por la autoridad monetaria."
          value={draftRate}
          currentValue={currentRate}
          min={POLICY_LIMITS.centralBankRateMin}
          max={POLICY_LIMITS.centralBankRateMax}
          step={0.001}
          testId="slider-central-bank-rate"
          onChange={(value) => onStage({ centralBankRate: value })}
        />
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
              <SliderRow
                key={key}
                id={`tax-rate-${key}`}
                label={label}
                description={description}
                value={draftTax}
                currentValue={currentTax}
                min={POLICY_LIMITS.taxRateMin}
                max={POLICY_LIMITS.taxRateMax}
                step={0.001}
                testId={`slider-tax-${key}`}
                onChange={(value) => onStage(taxPatch(key, value))}
              />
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
          Hay cambios en borrador. Se aplicarán al avanzar el mes.
        </p>
      ) : null}
    </section>
  );
}
