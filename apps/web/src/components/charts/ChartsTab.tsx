import { useMemo, useState } from "react";
import { ENGINE_CONFIG, type CountryId, type HistorySeries } from "@victoria/engine";
import type { EChartsOption, LineSeriesOption } from "echarts";
import { PLAYABLE_COUNTRY_PROFILES, getCountryProfile } from "../../lib/countryCatalog";
import {
  formatBillionsUsd,
  formatDateLabel,
  formatIndex,
  formatMetricValue,
  formatPercent,
  type MetricUnit,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { EChartBox } from "./EChartBox";

type IndicatorKey =
  | "gdp"
  | "inflation"
  | "unemployment"
  | "informality"
  | "debtToGdp"
  | "bondYield"
  | "approval"
  | "stability";

interface IndicatorDefinition {
  readonly label: string;
  readonly unit: MetricUnit;
}

const INDICATORS: Record<IndicatorKey, IndicatorDefinition> = {
  gdp: { label: "PIB", unit: "billionsUsd" },
  inflation: { label: "Inflación", unit: "percent" },
  unemployment: { label: "Desempleo", unit: "percent" },
  informality: { label: "Informalidad", unit: "percent" },
  debtToGdp: { label: "Deuda / PIB", unit: "percent" },
  bondYield: { label: "Bono 10a", unit: "percent" },
  approval: { label: "Aprobación", unit: "index" },
  stability: { label: "Estabilidad Social", unit: "index" },
};

const INDICATOR_KEYS: readonly IndicatorKey[] = [
  "gdp",
  "inflation",
  "unemployment",
  "informality",
  "debtToGdp",
  "bondYield",
  "approval",
  "stability",
];

interface TooltipItem {
  marker?: string;
  seriesName?: string;
  value?: unknown;
  axisValue?: string | number;
}

/** Tooltip de eje con las unidades reales de cada serie. */
function formatTooltip(params: unknown, units: Record<string, MetricUnit>): string {
  const items: TooltipItem[] = Array.isArray(params)
    ? (params as TooltipItem[])
    : [params as TooltipItem];
  const first = items[0];
  if (!first) return "";

  const lines = items.map((item) => {
    const unit = item.seriesName ? (units[item.seriesName] ?? "index") : "index";
    return `${item.marker ?? ""}${item.seriesName ?? ""}: ${formatMetricValue(
      Number(item.value),
      unit,
    )}`;
  });

  return [formatDateLabel(String(first.axisValue ?? "")), ...lines].join("<br/>");
}

/** Base compartida: fechas formateadas, tooltip con unidades y zoom interno. */
function baseOption(
  dates: readonly string[],
  units: Record<string, MetricUnit>,
): EChartsOption {
  return {
    animation: false,
    textStyle: { color: "#cbd5e1" },
    tooltip: {
      trigger: "axis",
      formatter: (params: unknown) => formatTooltip(params, units),
    },
    legend: { top: 0, textStyle: { color: "#cbd5e1" } },
    grid: { left: 12, right: 18, top: 40, bottom: 12, containLabel: true },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: [...dates],
      axisLabel: {
        formatter: (value: string | number) => formatDateLabel(String(value)),
        hideOverlap: true,
      },
    },
    // Sin `start`/`end`: reenviarlos en cada actualización reiniciaría el zoom del usuario.
    dataZoom: [{ type: "inside" }],
  };
}

function seriesValues(series: HistorySeries, key: IndicatorKey): readonly number[] {
  return series[key];
}

function countryName(id: CountryId): string {
  return getCountryProfile(id)?.name ?? id;
}

export function ChartsTab() {
  const world = useGameStore(selectors.world);
  const history = useGameStore(selectors.history);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const [indicatorKey, setIndicatorKey] = useState<IndicatorKey>("gdp");
  const [compareCountryId, setCompareCountryId] = useState<CountryId | "">("");
  const effectiveCompareId = compareCountryId === playerCountryId ? "" : compareCountryId;

  const macroOption = useMemo<EChartsOption>(() => {
    if (!history || !playerCountryId) return {};
    const primary = history.countries[playerCountryId];
    if (!primary) return {};

    const indicator = INDICATORS[indicatorKey];
    const primaryName = countryName(playerCountryId);
    const units: Record<string, MetricUnit> = { [primaryName]: indicator.unit };

    const series: LineSeriesOption[] = [
      {
        name: primaryName,
        type: "line",
        data: [...seriesValues(primary, indicatorKey)],
        showSymbol: true,
        symbolSize: 4,
        lineStyle: { width: 2 },
        itemStyle: { color: "#38bdf8" },
        emphasis: { focus: "series" },
      },
    ];

    if (effectiveCompareId) {
      const comparison: HistorySeries | undefined = history.countries[effectiveCompareId];
      if (comparison) {
        const comparisonName = countryName(effectiveCompareId);
        units[comparisonName] = indicator.unit;
        series.push({
          name: comparisonName,
          type: "line",
          data: [...seriesValues(comparison, indicatorKey)],
          showSymbol: true,
          symbolSize: 4,
          lineStyle: { width: 2 },
          itemStyle: { color: "#f59e0b" },
          emphasis: { focus: "series" },
        });
      }
    }

    return {
      ...baseOption(history.dates, units),
      yAxis: {
        type: "value",
        name: indicator.label,
        axisLabel: {
          formatter: (value: string | number) =>
            formatMetricValue(Number(value), indicator.unit),
        },
      },
      series,
    };
  }, [history, playerCountryId, indicatorKey, effectiveCompareId]);

  const infrastructureOption = useMemo<EChartsOption>(() => {
    if (!history || !playerCountryId) return {};
    const series = history.countries[playerCountryId];
    if (!series) return {};

    const threshold = ENGINE_CONFIG.infrastructure.bottleneckThreshold;
    const units: Record<string, MetricUnit> = {
      Energía: "index",
      Transporte: "index",
      Telecomunicaciones: "index",
    };
    const markLine = {
      silent: true,
      symbol: "none",
      lineStyle: { color: "#f59e0b", type: "dashed" as const },
      label: { formatter: `Cuello de botella (${threshold})`, color: "#fbbf24" },
      data: [{ yAxis: threshold }],
    };

    return {
      ...baseOption(history.dates, units),
      yAxis: {
        type: "value",
        min: 0,
        max: 100,
        axisLabel: {
          formatter: (value: string | number) => formatIndex(Number(value)),
        },
      },
      series: [
        {
          name: "Energía",
          type: "line",
          data: [...series.energyInfra],
          itemStyle: { color: "#38bdf8" },
          markLine,
        },
        {
          name: "Transporte",
          type: "line",
          data: [...series.transportInfra],
          itemStyle: { color: "#22c55e" },
        },
        {
          name: "Telecomunicaciones",
          type: "line",
          data: [...series.telecomInfra],
          itemStyle: { color: "#a78bfa" },
        },
      ],
    };
  }, [history, playerCountryId]);

  const globalOption = useMemo<EChartsOption>(() => {
    if (!history) return {};

    const units: Record<string, MetricUnit> = {
      "PIB mundial": "billionsUsd",
      "Índice de petróleo": "index",
      "Tasa libre de riesgo": "percent",
    };

    return {
      ...baseOption(history.dates, units),
      grid: { left: 12, right: 96, top: 40, bottom: 12, containLabel: true },
      yAxis: [
        {
          type: "value",
          name: "PIB (MM US$)",
          axisLabel: {
            formatter: (value: string | number) => formatBillionsUsd(Number(value)),
          },
        },
        {
          type: "value",
          name: "Tasa libre de riesgo",
          position: "right",
          splitLine: { show: false },
          axisLabel: {
            formatter: (value: string | number) => formatPercent(Number(value)),
          },
        },
        {
          type: "value",
          name: "Petróleo (base 100)",
          position: "right",
          offset: 64,
          splitLine: { show: false },
          axisLabel: {
            formatter: (value: string | number) => formatIndex(Number(value)),
          },
        },
      ],
      series: [
        {
          name: "PIB mundial",
          type: "line",
          yAxisIndex: 0,
          data: [...history.global.worldGdp],
          itemStyle: { color: "#38bdf8" },
        },
        {
          name: "Tasa libre de riesgo",
          type: "line",
          yAxisIndex: 1,
          data: [...history.global.riskFreeRate],
          itemStyle: { color: "#22c55e" },
        },
        {
          name: "Índice de petróleo",
          type: "line",
          yAxisIndex: 2,
          data: [...history.global.oilPriceIndex],
          itemStyle: { color: "#f59e0b" },
        },
      ],
    };
  }, [history]);

  if (!world || !history || !playerCountryId) {
    return null;
  }

  const indicator = INDICATORS[indicatorKey];
  const comparisonCountries = PLAYABLE_COUNTRY_PROFILES.filter(
    (profile) => profile.id !== playerCountryId,
  );

  return (
    <div data-testid="charts-tab" data-tour-id="charts-tab" className="space-y-4">
      <section data-tour-id="charts-controls" className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h1 className="text-lg font-semibold text-slate-100">Gráficas históricas</h1>
        <p className="mt-1 text-sm text-slate-400">
          Series columnares emitidas por el motor; las cifras y unidades no se recalculan en la
          interfaz.
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm text-slate-300">
            Indicador
            <select
              data-testid="chart-indicator"
              value={indicatorKey}
              onChange={(event) => setIndicatorKey(event.target.value as IndicatorKey)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            >
              {INDICATOR_KEYS.map((key) => (
                <option key={key} value={key}>
                  {INDICATORS[key].label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-sm text-slate-300">
            Comparar con
            <select
              data-testid="chart-compare-country"
              value={effectiveCompareId}
              onChange={(event) =>
                setCompareCountryId(event.target.value as CountryId | "")
              }
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            >
              <option value="">Sin comparación</option>
              {comparisonCountries.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section
        aria-label="Serie macro principal"
        data-tour-id="charts-macro"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          {indicator.label} — {countryName(playerCountryId)}
          {effectiveCompareId ? ` vs. ${countryName(effectiveCompareId)}` : ""}
        </h2>
        <EChartBox
          testId="chart-macro"
          ariaLabel={`Evolución de ${indicator.label}`}
          option={macroOption}
          className="mt-2 h-72 w-full"
        />
      </section>

      <section
        aria-label="Evolución de infraestructura"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          Infraestructura — umbral de cuello de botella{" "}
          {formatIndex(ENGINE_CONFIG.infrastructure.bottleneckThreshold)}
        </h2>
        <EChartBox
          testId="chart-infrastructure"
          ariaLabel="Evolución de energía, transporte y telecomunicaciones"
          option={infrastructureOption}
          className="mt-2 h-72 w-full"
        />
      </section>

      <section
        aria-label="Contexto global"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          Contexto global
        </h2>
        <EChartBox
          testId="chart-global"
          ariaLabel="Evolución del PIB mundial, precio del petróleo y tasa libre de riesgo"
          option={globalOption}
          className="mt-2 h-72 w-full"
        />
      </section>
    </div>
  );
}
