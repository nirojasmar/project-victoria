import {
  computeProjectBudgetSummary,
  type CountryRuntimeState,
  type WorldState,
} from "@victoria/engine";
import { formatBillionsUsd } from "../../lib/formatters";

export interface ProjectBudgetBadgeProps {
  country: CountryRuntimeState;
  world: WorldState;
}

/** Desglose anual de obras sobre el saldo fiscal; todo sale de `@victoria/engine`. */
export function ProjectBudgetBadge({ country, world }: ProjectBudgetBadgeProps) {
  const summary = computeProjectBudgetSummary(country, world);
  const items = [
    {
      key: "base",
      label: "Saldo base anual",
      value: formatBillionsUsd(summary.baseAnnualFiscalBalanceBillions),
    },
    {
      key: "active",
      label: "Obras activas (anual)",
      value: formatBillionsUsd(summary.activeConstructionAnnualCostBillions),
    },
    {
      key: "maintenance",
      label: "Mantenimiento (anual)",
      value: formatBillionsUsd(summary.completedMaintenanceAnnualCostBillions),
    },
    {
      key: "net",
      label: "Saldo neto real",
      value: formatBillionsUsd(summary.netAnnualFiscalBalanceBillions),
    },
    {
      key: "headroom",
      label: "Margen libre",
      value: formatBillionsUsd(summary.freeFiscalHeadroomBillions),
    },
    {
      key: "slots",
      label: "Cupo de obras",
      value: `${summary.activeSlotsUsed}/${summary.maxConcurrentSlots}`,
    },
  ] as const;

  return (
    <section
      data-testid="project-budget-badge"
      aria-label="Presupuesto de obras"
      className="@container rounded-xl border border-slate-700 bg-slate-950/70 p-3"
    >
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        Presupuesto de obras
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 @[380px]:grid-cols-3">
        {items.map((item) => (
          <div key={item.key} className="min-w-0">
            <dt className="truncate text-[10px] text-slate-500">{item.label}</dt>
            <dd
              data-testid={`project-budget-${item.key}`}
              className="truncate text-xs font-semibold tabular-nums text-slate-100"
            >
              {item.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
