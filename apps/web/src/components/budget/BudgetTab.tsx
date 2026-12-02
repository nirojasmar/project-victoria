import { POLICY_LIMITS, type CountryRuntimeState } from "@victoria/engine";
import {
  formatPercentPrecise,
  formatSignedPp,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { FiscalSummary } from "./FiscalSummary";
import { InfrastructurePanel } from "./InfrastructurePanel";

type BudgetKey = keyof CountryRuntimeState["fiscal"]["budgetPctGdp"];

const BUDGET_ITEMS: readonly { key: BudgetKey; label: string }[] = [
  { key: "infrastructure", label: "Infraestructura" },
  { key: "education", label: "Educación" },
  { key: "healthAndSocial", label: "Salud y protección social" },
  { key: "researchAndDev", label: "I+D" },
  { key: "defense", label: "Defensa" },
  { key: "adminAndJustice", label: "Administración y justicia" },
];

const TOTAL_MIN = POLICY_LIMITS.budgetTotalMin;
const TOTAL_MAX = POLICY_LIMITS.budgetTotalMax;

export function BudgetTab() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const stagedPolicies = useGameStore(selectors.stagedPolicies);
  const stagePolicyChange = useGameStore((state) => state.stagePolicyChange);
  const resetStagedSection = useGameStore((state) => state.resetStagedSection);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const baseBudget = country.fiscal.budgetPctGdp;
  const draft = stagedPolicies.budgetPctGdp ?? {};
  const hasDraft = Object.keys(draft).length > 0;

  const effectiveShare = (key: BudgetKey): number => draft[key] ?? baseBudget[key];
  const total = BUDGET_ITEMS.reduce((sum, { key }) => sum + effectiveShare(key), 0);
  const baseTotal = BUDGET_ITEMS.reduce((sum, { key }) => sum + baseBudget[key], 0);

  const status =
    total > TOTAL_MAX
      ? `El borrador supera el máximo de ${formatPercentPrecise(TOTAL_MAX)} del PIB; el motor lo escalará al aplicarlo.`
      : total < TOTAL_MIN
        ? `El borrador está por debajo del mínimo de ${formatPercentPrecise(TOTAL_MIN)} del PIB; el motor lo elevará al aplicarlo.`
        : "Dentro del rango permitido.";

  const stageShare = (key: BudgetKey, percentValue: number) => {
    const patch: Partial<CountryRuntimeState["fiscal"]["budgetPctGdp"]> = {};
    patch[key] = percentValue / 100;
    stagePolicyChange({ budgetPctGdp: patch });
  };

  return (
    <div data-testid="budget-tab" className="space-y-4">
      <section
        aria-label="Asignación presupuestaria"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Asignación presupuestaria (% del PIB)
          </h2>
          <button
            type="button"
            data-testid="budget-discard-draft"
            disabled={!hasDraft}
            onClick={() => resetStagedSection("budget")}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors enabled:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Descartar borrador
          </button>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {BUDGET_ITEMS.map(({ key, label }) => {
            const share = effectiveShare(key);
            const delta = share - baseBudget[key];
            return (
              <div key={key}>
                <div className="flex items-baseline justify-between gap-2">
                  <label
                    htmlFor={`budget-slider-${key}`}
                    className="text-sm font-medium text-slate-200"
                  >
                    {label}
                  </label>
                  <span className="text-sm font-semibold tabular-nums text-slate-100">
                    {formatPercentPrecise(share)}
                  </span>
                </div>
                <input
                  id={`budget-slider-${key}`}
                  data-testid={`budget-slider-${key}`}
                  type="range"
                  min={0}
                  max={TOTAL_MAX * 100}
                  step={0.01}
                  value={Math.round(share * 10_000) / 100}
                  onChange={(event) => stageShare(key, Number(event.target.value))}
                  className="mt-2 w-full accent-sky-500"
                />
                <p className="mt-1 text-xs text-slate-400">
                  Vigente {formatPercentPrecise(baseBudget[key])} ·{" "}
                  <span
                    data-testid={`budget-slider-${key}-delta`}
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
              </div>
            );
          })}
        </div>

        <div className="mt-5 border-t border-slate-800 pt-4">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-sm font-medium text-slate-200">Gasto total</span>
            <span className="flex items-baseline gap-2">
              <span
                data-testid="budget-total-variation"
                className="text-xs font-medium tabular-nums text-slate-400"
              >
                {formatSignedPp(total - baseTotal)} vs. presupuesto actual
              </span>
              <span
                data-testid="budget-total-value"
                className="text-sm font-semibold tabular-nums text-slate-100"
              >
                {formatPercentPrecise(total)}
              </span>
            </span>
          </div>
          <div
            data-testid="budget-total-bar"
            className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800"
          >
            <div
              className={`h-full rounded-full ${
                total > TOTAL_MAX ? "bg-rose-500" : total < TOTAL_MIN ? "bg-amber-500" : "bg-emerald-500"
              }`}
              style={{ width: `${Math.min(Math.max(total / TOTAL_MAX, 0), 1) * 100}%` }}
            />
          </div>
          <p
            data-testid="budget-total-status"
            className={`mt-2 text-xs ${
              total > TOTAL_MAX
                ? "text-rose-300"
                : total < TOTAL_MIN
                  ? "text-amber-300"
                  : "text-slate-400"
            }`}
          >
            {status}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Rango válido: {formatPercentPrecise(TOTAL_MIN)} – {formatPercentPrecise(TOTAL_MAX)} del
            PIB. Los cambios se aplican al motor al avanzar el mes.
          </p>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <FiscalSummary />
        <InfrastructurePanel />
      </div>
    </div>
  );
}
