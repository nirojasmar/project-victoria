import type {
  CountryRuntimeState,
  SectorGdpBillions,
  SectorId,
} from "@victoria/engine";
import {
  formatBillionsUsd,
  formatPercent,
  formatSignedPercent,
} from "../../lib/formatters";

const SECTOR_LABELS: Record<SectorId, string> = {
  agriculture: "Agricultura",
  oilAndMining: "Petróleo y minería",
  industry: "Industria",
  services: "Servicios",
  technology: "Tecnología",
};

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

export interface SectorBreakdownProps {
  /** PIB absoluto del mes en curso, en miles de millones USD. */
  sectorGdp: SectorGdpBillions;
  /** Participación de cada sector en el PIB (suma 1). */
  shares: CountryRuntimeState["economy"]["sectors"];
  /** Serie histórica del PIB sectorial; en el tick 0 sólo hay un punto. */
  sectorGdpHistory?: Record<SectorId, number[]>;
}

/** Variación mensual del sector a partir de los dos últimos puntos del historial. */
function recentGrowth(
  current: number,
  history: number[] | undefined,
): number | null {
  if (!Number.isFinite(current) || !history || history.length < 2) return null;
  const previous = history[history.length - 2];
  if (previous === undefined || !Number.isFinite(previous) || previous <= 0) return null;
  return current / previous - 1;
}

export function SectorBreakdown({
  sectorGdp,
  shares,
  sectorGdpHistory,
}: SectorBreakdownProps) {
  return (
    <section
      aria-labelledby="sector-breakdown-title"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2
        id="sector-breakdown-title"
        className="text-sm font-semibold uppercase tracking-wider text-slate-300"
      >
        Desglose sectorial
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Producción y participación de los cinco sectores del motor.
      </p>

      <table className="mt-3 w-full table-fixed border-collapse text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500">
            <th scope="col" className="w-2/5 pb-2 font-semibold">
              Sector
            </th>
            <th scope="col" className="pb-2 text-right font-semibold">
              PIB
            </th>
            <th scope="col" className="pb-2 text-right font-semibold">
              Peso
            </th>
            <th scope="col" className="pb-2 text-right font-semibold">
              Var. mensual
            </th>
          </tr>
        </thead>
        <tbody>
          {SECTOR_IDS.map((id) => {
            const growth = recentGrowth(sectorGdp[id], sectorGdpHistory?.[id]);
            return (
              <tr
                key={id}
                data-testid={`sector-row-${id}`}
                className="border-t border-slate-800/80"
              >
                <th scope="row" className="py-2 pr-3 text-left font-medium text-slate-200">
                  {SECTOR_LABELS[id]}
                </th>
                <td className="py-2 text-right tabular-nums text-slate-100">
                  {formatBillionsUsd(sectorGdp[id])}
                </td>
                <td className="py-2 text-right tabular-nums text-slate-300">
                  {formatPercent(shares[id])}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {growth === null ? (
                    <span className="text-xs text-slate-500">Estado inicial · sin comparativa</span>
                  ) : (
                    <span
                      data-testid={`sector-growth-${id}`}
                      className={growth >= 0 ? "text-emerald-300" : "text-rose-300"}
                    >
                      {formatSignedPercent(growth)}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
