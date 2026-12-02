import { useMemo, useState } from "react";
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_basic,
  tableFeatures,
  useTable,
  type Header,
} from "@tanstack/react-table";
import type { CountryId } from "@victoria/engine";
import { PLAYABLE_COUNTRY_PROFILES, PLAYABLE_REGIONS } from "../../lib/countryCatalog";
import {
  formatBillionsUsd,
  formatIndex,
  formatPercent,
  formatUsdPerCapita,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

interface RankingRow {
  id: CountryId;
  name: string;
  region: string;
  gdp: number;
  gdpPerCapitaPpp: number;
  inflation: number;
  unemployment: number;
  debtToGdp: number;
  bondYield10y: number;
  exchangeRateIndex: number;
  approval: number;
}

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

const helper = createColumnHelper<typeof features, RankingRow>();

const columns = helper.columns([
  helper.accessor("name", {
    header: "País",
    enableSorting: false,
  }),
  helper.accessor("gdp", {
    header: "PIB",
    sortFn: sortFn_basic,
    cell: (info) => formatBillionsUsd(info.getValue()),
  }),
  helper.accessor("gdpPerCapitaPpp", {
    header: "PIB per cápita PPP",
    sortFn: sortFn_basic,
    cell: (info) => formatUsdPerCapita(info.getValue()),
  }),
  helper.accessor("inflation", {
    header: "Inflación",
    sortFn: sortFn_basic,
    cell: (info) => formatPercent(info.getValue()),
  }),
  helper.accessor("unemployment", {
    header: "Desempleo",
    sortFn: sortFn_basic,
    cell: (info) => formatPercent(info.getValue()),
  }),
  helper.accessor("debtToGdp", {
    header: "Deuda/PIB",
    sortFn: sortFn_basic,
    cell: (info) => formatPercent(info.getValue()),
  }),
  helper.accessor("bondYield10y", {
    header: "Bono 10a",
    sortFn: sortFn_basic,
    cell: (info) => formatPercent(info.getValue()),
  }),
  helper.accessor("exchangeRateIndex", {
    header: "Tipo de cambio",
    sortFn: sortFn_basic,
    cell: (info) => formatIndex(info.getValue()),
  }),
  helper.accessor("approval", {
    header: "Aprobación",
    sortFn: sortFn_basic,
    cell: (info) => formatIndex(info.getValue()),
  }),
]);

/** Encabezado ordenable con indicador de dirección. */
function SortableHeader({ header }: { header: Header<typeof features, RankingRow> }) {
  const sorted = header.column.getIsSorted();
  const label =
    typeof header.column.columnDef.header === "string"
      ? header.column.columnDef.header
      : header.column.id;

  return (
    <button
      type="button"
      onClick={header.column.getToggleSortingHandler()}
      aria-label={`Ordenar por ${label}`}
      className="flex w-full items-center justify-end gap-1 text-left font-semibold text-slate-300 hover:text-slate-100"
    >
      <span>{label}</span>
      <span aria-hidden className="text-[10px] text-slate-500">
        {sorted === "asc" ? "▲" : sorted === "desc" ? "▼" : "↕"}
      </span>
    </button>
  );
}

export function WorldRankingTable() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const [region, setRegion] = useState<string>("all");

  const rows = useMemo<RankingRow[]>(() => {
    if (!world) return [];

    return PLAYABLE_COUNTRY_PROFILES.flatMap((profile) => {
      const country = world.countries[profile.id];
      if (!country) return [];

      return [
        {
          id: profile.id,
          name: profile.name,
          region: profile.region,
          gdp: country.economy.gdpBillionsUsd,
          gdpPerCapitaPpp: country.economy.gdpPerCapitaPppUsd,
          inflation: country.economy.inflationRate,
          unemployment: country.economy.unemploymentRate,
          debtToGdp: country.fiscal.debtToGdpRatio,
          bondYield10y: country.fiscal.bondYield10y,
          exchangeRateIndex: country.economy.exchangeRateIndex,
          approval: country.politics.governmentApproval,
        },
      ];
    });
  }, [world]);

  const filteredRows = useMemo(
    () => (region === "all" ? rows : rows.filter((row) => row.region === region)),
    [region, rows],
  );

  const table = useTable({ features, columns, data: filteredRows });

  return (
    <section
      data-testid="world-ranking"
      aria-label="Ranking mundial de países jugables"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
            Ranking mundial
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {region === "all"
              ? `${rows.length} países jugables`
              : `${filteredRows.length} de ${rows.length} países jugables`}{" "}
            · ordena por cualquier columna numérica
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-400">
          Región
          <select
            data-testid="ranking-region-filter"
            value={region}
            onChange={(event) => setRegion(event.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
          >
            <option value="all">Todas</option>
            {PLAYABLE_REGIONS.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] border-collapse text-right text-sm">
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id} className="border-b border-slate-800">
                {group.headers.map((header) => (
                  <th
                    key={header.id}
                    aria-sort={
                      header.column.getCanSort()
                        ? header.column.getIsSorted() === "asc"
                          ? "ascending"
                          : header.column.getIsSorted() === "desc"
                            ? "descending"
                            : "none"
                        : undefined
                    }
                    className={`px-2 py-2 ${header.column.id === "name" ? "text-left" : "text-right"}`}
                  >
                    {header.isPlaceholder ? null : header.column.getCanSort() ? (
                      <SortableHeader header={header} />
                    ) : (
                      <span className="font-semibold text-slate-300">
                        {typeof header.column.columnDef.header === "string"
                          ? header.column.columnDef.header
                          : header.column.id}
                      </span>
                    )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                data-testid={`ranking-row-${row.original.id}`}
                data-region={row.original.region}
                className={
                  row.original.id === playerCountryId
                    ? "border-b border-sky-800/60 bg-sky-950/40"
                    : "border-b border-slate-800/60"
                }
              >
                {row.getAllCells().map((cell) => (
                  <td
                    key={cell.id}
                    className={`px-2 py-2 tabular-nums text-slate-200 ${
                      cell.column.id === "name" ? "text-left" : "text-right"
                    }`}
                  >
                    <table.FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
