import { POLICY_LIMITS, type CountryRuntimeState } from "@victoria/engine";
import {
  formatPercentPrecise,
  formatSignedPp,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { NumericSlider } from "../common/NumericSlider";
import { PolicyPreviewCard } from "../common/PolicyPreviewCard";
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

const SOCIAL_BUDGET_KEYS: readonly BudgetKey[] = [
  "infrastructure",
  "education",
  "healthAndSocial",
  "researchAndDev",
];
const SECURITY_BUDGET_KEYS: readonly BudgetKey[] = ["defense", "adminAndJustice"];

const BUDGET_TOOLTIPS: Record<BudgetKey, string> = {
  infrastructure:
    "Financia carreteras, energía y telecomunicaciones; eleva los índices de infraestructura y la productividad. Su efecto es decreciente y depende de la eficiencia del gasto; subir esta partida sin recortar otra aumenta el gasto total y la presión fiscal.",
  education:
    "Financia educación y formación; mejora el capital humano, la productividad y la estabilidad social a largo plazo. Compite por recursos con el resto de partidas y eleva el gasto total si no se compensa.",
  healthAndSocial:
    "Financia sanidad y protección social; mejora el bienestar, la aprobación social y la estabilidad. Aumenta el gasto público y puede presionar el déficit si no se compensa con otras partidas o ingresos.",
  researchAndDev:
    "Financia I+D e innovación; impulsa la productividad y el crecimiento de largo plazo. Sus resultados tardan en llegar y compite por fondos con infraestructura, sanidad o defensa.",
  defense:
    "Financia defensa y seguridad exterior; refuerza la seguridad y la posición geopolítica. Detrae recursos de partidas sociales o productivas y eleva el gasto total.",
  adminAndJustice:
    "Financia administración pública, justicia y seguridad interior; mejora la calidad institucional y la estabilidad social. Aumenta el gasto corriente y compite con el gasto de inversión.",
};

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
  const cabinet = world.cabinet?.[playerCountryId];
  const socialDelegated = cabinet?.infra_social?.delegated === true;
  const securityDelegated = cabinet?.security_defense?.delegated === true;
  const isAiManaged = (key: BudgetKey): boolean =>
    (socialDelegated && SOCIAL_BUDGET_KEYS.includes(key)) ||
    (securityDelegated && SECURITY_BUDGET_KEYS.includes(key));

  const effectiveShare = (key: BudgetKey): number => draft[key] ?? baseBudget[key];
  const total = BUDGET_ITEMS.reduce((sum, { key }) => sum + effectiveShare(key), 0);
  const baseTotal = BUDGET_ITEMS.reduce((sum, { key }) => sum + baseBudget[key], 0);

  const status =
    total > TOTAL_MAX
      ? `El borrador supera el máximo de ${formatPercentPrecise(TOTAL_MAX)} del PIB; el motor lo escalará al aplicarlo.`
      : total < TOTAL_MIN
        ? `El borrador está por debajo del mínimo de ${formatPercentPrecise(TOTAL_MIN)} del PIB; el motor lo elevará al aplicarlo.`
        : "Dentro del rango permitido.";

  const stageShare = (key: BudgetKey, share: number) => {
    const patch: Partial<CountryRuntimeState["fiscal"]["budgetPctGdp"]> = {};
    patch[key] = share;
    stagePolicyChange({ budgetPctGdp: patch });
  };

  return (
    <div data-testid="budget-tab" data-tour-id="budget-tab" className="space-y-4">
      <section
        aria-label="Asignación presupuestaria"
        data-tour-id="budget-sliders"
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
          {BUDGET_ITEMS.map(({ key, label }) => (
            <div key={key} className="space-y-1">
              <NumericSlider
                id={`budget-slider-${key}`}
                label={label}
                tooltip={BUDGET_TOOLTIPS[key]}
                value={effectiveShare(key)}
                currentValue={baseBudget[key]}
                min={0}
                max={TOTAL_MAX}
                step={0.0001}
                precision={2}
                testId={`budget-slider-${key}`}
                formatValue={formatPercentPrecise}
                onChange={(value) => stageShare(key, value)}
              />
              {isAiManaged(key) ? (
                <p
                  data-testid={`ai-managed-budget-${key}`}
                  className="text-[11px] font-medium text-sky-300"
                >
                  Gestionado por Ministro IA
                </p>
              ) : null}
            </div>
          ))}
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
            PIB. Los cambios se aplican al motor al avanzar la semana.
          </p>
        </div>
      </section>

      <div data-tour-id="budget-preview">
        <PolicyPreviewCard />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <FiscalSummary />
        <InfrastructurePanel />
      </div>
    </div>
  );
}
