import type {
  ActiveBill,
  ParliamentState,
  ReformCategoryId,
  ReformLaw,
  StructuralModifierEffects,
} from "@victoria/engine";
import { formatSignedMetricDelta, formatSignedPp } from "../../lib/formatters";

export const REFORM_CATEGORY_ORDER: readonly ReformCategoryId[] = [
  "education",
  "health",
  "labor",
  "tax_system",
  "trade_regime",
  "security_justice",
];

export const REFORM_CATEGORY_LABELS: Record<ReformCategoryId, string> = {
  education: "Educación",
  health: "Salud",
  labor: "Legislación Laboral",
  tax_system: "Sistema Tributario",
  trade_regime: "Régimen Comercial",
  security_justice: "Seguridad y Justicia",
};

const EFFECT_META: Record<
  keyof StructuralModifierEffects,
  { label: string; format: (delta: number) => string }
> = {
  investmentClimate: {
    label: "Clima de inversión",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
  gdpGrowthAnnual: { label: "Crecimiento anual", format: formatSignedPp },
  inflationAnnual: { label: "Inflación anual", format: formatSignedPp },
  securityIndex: {
    label: "Índice de seguridad",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
  taxCollection: { label: "Recaudación", format: formatSignedPp },
  stability: {
    label: "Estabilidad",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
  transport: {
    label: "Transporte",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
};

function effectLines(
  effects: StructuralModifierEffects,
): Array<{ key: keyof StructuralModifierEffects; label: string; value: string }> {
  return (Object.keys(effects) as Array<keyof StructuralModifierEffects>).flatMap((key) => {
    const delta = effects[key];
    if (delta === undefined) return [];
    const meta = EFFECT_META[key];
    return [{ key, label: meta.label, value: meta.format(delta) }];
  });
}

function ideologyLabel(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2).replace(".", ",")}`;
}

export interface ReformCatalogProps {
  parliament: ParliamentState;
  activeBill?: ActiveBill;
  catalog: Readonly<Record<string, ReformLaw>>;
  onPropose: (lawId: string) => void;
  disabled?: boolean;
}

export function ReformCatalog({
  parliament,
  activeBill,
  catalog,
  onPropose,
  disabled = false,
}: ReformCatalogProps) {
  const laws = Object.values(catalog);

  return (
    <section
      data-testid="congress-catalog"
      data-tour-id="congress-catalog"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">Catálogo de reformas</h2>
          <p className="text-sm text-slate-400">
            Seis áreas de política con tres alternativas cada una. Solo puede tramitarse un
            proyecto de ley a la vez.
          </p>
        </div>
        {activeBill !== undefined ? (
          <span className="rounded-full border border-amber-700/50 bg-amber-950/40 px-2.5 py-1 text-xs text-amber-300">
            Proyecto en tramitación
          </span>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {REFORM_CATEGORY_ORDER.map((category) => {
          const activeLawId = parliament.activeLaws[category];
          const categoryLaws = laws.filter((law) => law.category === category);
          return (
            <div
              key={category}
              data-testid={`reform-category-${category}`}
              className="rounded-lg border border-slate-800 bg-slate-950/40 p-3"
            >
              <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
                {REFORM_CATEGORY_LABELS[category]}
              </h3>

              <ul className="mt-3 space-y-3">
                {categoryLaws.map((law) => {
                  const isActive = activeLawId === law.id;
                  const isInProgress =
                    activeBill !== undefined &&
                    activeBill.lawId === law.id;
                  const cannotPropose = disabled || activeBill !== undefined || isActive;
                  return (
                    <li
                      key={law.id}
                      data-testid={`reform-law-${law.id}`}
                      className={`rounded-lg border p-3 ${
                        isActive
                          ? "border-emerald-700/60 bg-emerald-950/20"
                          : "border-slate-800 bg-slate-900/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-semibold text-slate-100">{law.name}</h4>
                          <p className="mt-0.5 text-xs text-slate-400">{law.description}</p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {isActive ? (
                            <span
                              data-testid={`active-law-${category}`}
                              className="rounded-full border border-emerald-700/60 bg-emerald-950/50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300"
                            >
                              Ley vigente
                            </span>
                          ) : null}
                          {isInProgress ? (
                            <span className="rounded-full border border-amber-700/60 bg-amber-950/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                              En tramitación
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                        {effectLines(law.effects).map((line) => (
                          <li
                            key={line.key}
                            className="flex items-baseline justify-between gap-2 text-xs"
                          >
                            <span className="text-slate-500">{line.label}</span>
                            <span className="font-medium tabular-nums text-slate-200">
                              {line.value}
                            </span>
                          </li>
                        ))}
                      </ul>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2">
                        <p className="text-[11px] text-slate-400">
                          Ideología objetivo: económica {ideologyLabel(law.ideologyTarget.economic)} ·
                          institucional {ideologyLabel(law.ideologyTarget.institutional)} ·{" "}
                          {law.baseWeeksPerStage} sem. por etapa
                        </p>
                        <button
                          type="button"
                          data-testid={`propose-law-${law.id}`}
                          disabled={cannotPropose}
                          onClick={() => onPropose(law.id)}
                          className="rounded-lg border border-sky-600/60 bg-sky-600/20 px-2.5 py-1 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-600/30 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          Presentar Proyecto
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
  );
}
