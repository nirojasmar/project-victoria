import type { TrackedMetric } from "@victoria/engine";
import { CausalTooltip } from "../common/CausalTooltip";
import {
  formatBillionsUsd,
  formatPercent,
  formatSignedMetricDelta,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

/** Ids reales de los drivers de `fiscalBalance` en `packages/engine/src/systems/fiscal.ts`. */
const REVENUE_DRIVER_IDS = [
  "income_tax",
  "corporate_tax",
  "consumption_tax",
  "extractive_revenue",
  "other_revenue",
  "tariff_revenue",
] as const;

const EXPENSE_DRIVER_IDS = ["public_spending", "interest_service"] as const;

/**
 * Ids conocidos en orden preferido más cualquier driver adicional del motor,
 * clasificado por signo, para que ingresos + gastos cubran todo el saldo.
 */
function orderedDriverIds(
  metric: TrackedMetric,
  ids: readonly string[],
  sign: "revenue" | "expense",
): string[] {
  const known = new Set<string>([...REVENUE_DRIVER_IDS, ...EXPENSE_DRIVER_IDS]);
  const extras = metric.drivers
    .filter(
      (driver) =>
        !known.has(driver.id) &&
        (sign === "revenue" ? driver.delta >= 0 : driver.delta < 0),
    )
    .map((driver) => driver.id);
  return [...ids, ...extras];
}

function driverRows(metric: TrackedMetric, ids: readonly string[]) {
  return ids.map((id) => {
    const driver = metric.drivers.find((item) => item.id === id);
    if (!driver) return null;

    return (
      <li
        key={id}
        data-testid={`fiscal-driver-${id}`}
        className="flex items-baseline justify-between gap-3"
      >
        <span className="text-slate-300">{driver.label}</span>
        <span
          className={`shrink-0 font-medium tabular-nums ${
            driver.delta < 0 ? "text-rose-300" : "text-emerald-300"
          }`}
        >
          {formatSignedMetricDelta(driver.delta, "billionsUsd")}
        </span>
      </li>
    );
  });
}

function driversTotal(metric: TrackedMetric, ids: readonly string[]): number {
  return ids.reduce((sum, id) => {
    const driver = metric.drivers.find((item) => item.id === id);
    return driver ? sum + driver.delta : sum;
  }, 0);
}

export function FiscalSummary() {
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
  const fiscalBalance = report?.fiscalBalance ?? null;
  const revenueIds = fiscalBalance
    ? orderedDriverIds(fiscalBalance, REVENUE_DRIVER_IDS, "revenue")
    : REVENUE_DRIVER_IDS;
  const expenseIds = fiscalBalance
    ? orderedDriverIds(fiscalBalance, EXPENSE_DRIVER_IDS, "expense")
    : EXPENSE_DRIVER_IDS;

  return (
    <div data-testid="fiscal-summary" className="space-y-4">
      <section
        aria-label="Desglose fiscal del último mes"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
          Resumen fiscal
        </h2>

        {fiscalBalance === null ? (
          <p data-testid="fiscal-initial-state" className="text-sm text-slate-400">
            Sin cierre mensual aún. Avanza un mes para ver el desglose de ingresos y gastos del
            motor.
          </p>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Ingresos
              </p>
              <ul className="space-y-1 text-xs">{driverRows(fiscalBalance, revenueIds)}</ul>
              <p className="mt-2 flex justify-between border-t border-slate-800 pt-2 text-xs">
                <span className="text-slate-400">Total de ingresos</span>
                <span className="font-medium tabular-nums text-emerald-300">
                  {formatSignedMetricDelta(
                    driversTotal(fiscalBalance, revenueIds),
                    "billionsUsd",
                  )}
                </span>
              </p>
            </div>

            <div>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Gastos
              </p>
              <ul className="space-y-1 text-xs">{driverRows(fiscalBalance, expenseIds)}</ul>
              <p className="mt-2 flex justify-between border-t border-slate-800 pt-2 text-xs">
                <span className="text-slate-400">Total de gastos</span>
                <span className="font-medium tabular-nums text-rose-300">
                  {formatSignedMetricDelta(
                    driversTotal(fiscalBalance, expenseIds),
                    "billionsUsd",
                  )}
                </span>
              </p>
            </div>

            <p className="flex justify-between border-t border-slate-800 pt-2 text-sm">
              <span className="text-slate-300">Balance del mes</span>
              <span
                data-testid="fiscal-balance"
                className={`font-semibold tabular-nums ${
                  fiscalBalance.value >= 0 ? "text-emerald-300" : "text-rose-300"
                }`}
              >
                {formatSignedMetricDelta(fiscalBalance.value, "billionsUsd")}
              </span>
            </p>
          </div>
        )}
      </section>

      <section
        aria-label="Deuda y calificación"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
          Deuda y calificación
        </h2>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-slate-500">Deuda total</dt>
            <dd className="font-medium tabular-nums text-slate-100">
              {formatBillionsUsd(country.fiscal.debtBillionsUsd)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Reservas</dt>
            <dd className="font-medium tabular-nums text-slate-100">
              {formatBillionsUsd(country.fiscal.reservesBillionsUsd)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Calificación crediticia</dt>
            <dd className="font-medium text-slate-100">{country.fiscal.creditRating}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Deuda / PIB</dt>
            <dd>
              <CausalTooltip
                label="Deuda / PIB"
                metric={report?.debtToGdpRatio}
                unit="percent"
                invertColor
                align="right"
              >
                <span className="font-medium tabular-nums text-slate-100">
                  {formatPercent(country.fiscal.debtToGdpRatio)}
                </span>
              </CausalTooltip>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Bono a 10 años</dt>
            <dd>
              <CausalTooltip
                label="Bono a 10 años"
                metric={report?.bondYield10y}
                unit="percent"
                invertColor
              >
                <span className="font-medium tabular-nums text-slate-100">
                  {formatPercent(country.fiscal.bondYield10y)}
                </span>
              </CausalTooltip>
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}
