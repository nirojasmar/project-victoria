import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EChartsOption } from "echarts";
import * as echarts from "echarts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChartsTab } from "../src/components/charts/ChartsTab";
import { PLAYABLE_COUNTRY_PROFILES, getCountryProfile } from "../src/lib/countryCatalog";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import {
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";

interface MockChart {
  setOption: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

interface SeriesLike {
  name?: string;
  data?: unknown;
  markLine?: { data?: Array<{ yAxis?: number }> };
}

const state = () => useGameStore.getState();
let client: SimulationClient | null = null;

function chartInstances(): MockChart[] {
  return (echarts as unknown as { __instances: MockChart[] }).__instances;
}

function lastOption(index: number): EChartsOption {
  const chart = chartInstances()[index];
  if (!chart) throw new Error(`No existe la gráfica ${index}`);
  const call = chart.setOption.mock.calls.at(-1);
  if (!call) throw new Error(`La gráfica ${index} no recibió opciones`);
  return call[0] as EChartsOption;
}

function xAxisData(option: EChartsOption): string[] {
  const axis = option.xAxis as { data?: string[] } | undefined;
  return axis?.data ?? [];
}

function optionSeries(option: EChartsOption): SeriesLike[] {
  return (option.series ?? []) as unknown as SeriesLike[];
}

async function renderCharts(): Promise<ReturnType<typeof render>> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed: "graficas-4-2" });
  return render(<ChartsTab />);
}

beforeEach(() => {
  state().resetGame();
  setSimulationClient(null);
  chartInstances().splice(0);
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  client?.dispose();
  client = null;
  state().resetGame();
  setSimulationClient(null);
  chartInstances().splice(0);
});

describe("ChartsTab — series históricas con ECharts", () => {
  it("renderiza tick 0 con una sola fecha y las tres gráficas", async () => {
    await renderCharts();

    expect(screen.getByTestId("charts-tab")).toBeInTheDocument();
    expect(screen.getByTestId("chart-macro")).toBeInTheDocument();
    expect(screen.getByTestId("chart-infrastructure")).toBeInTheDocument();
    expect(screen.getByTestId("chart-global")).toBeInTheDocument();
    expect(chartInstances()).toHaveLength(3);

    const history = state().history;
    const player = history?.countries.COL;
    if (!history || !player) throw new Error("El historial de COL no se inicializó");

    expect(xAxisData(lastOption(0))).toEqual(["2022-01-S1"]);
    expect(optionSeries(lastOption(0))[0]?.data).toEqual([...player.gdp]);
    expect(optionSeries(lastOption(0))[0]?.data).toHaveLength(1);
  });

  it("actualiza las series al avanzar meses sin reinicializar ECharts", async () => {
    await renderCharts();

    await act(async () => {
      await state().advanceMonths(3);
    });

    const history = state().history;
    const player = history?.countries.COL;
    if (!history || !player) throw new Error("El historial de COL no se actualizó");

    expect(xAxisData(lastOption(0))).toEqual([
      "2022-01-S1",
      "2022-01-S2",
      "2022-01-S3",
      "2022-01-S4",
    ]);
    expect(optionSeries(lastOption(0))[0]?.data).toHaveLength(4);
    expect(optionSeries(lastOption(1))[0]?.data).toEqual([...player.energyInfra]);
    expect(optionSeries(lastOption(2))[0]?.data).toEqual([...history.global.worldGdp]);

    // Las instancias se reutilizan: solo se envió una nueva `option`.
    expect(chartInstances()).toHaveLength(3);
    expect(echarts.init).toHaveBeenCalledTimes(3);
  });

  it("conserva zoom y leyenda al actualizar y elimina la serie de comparación retirada", async () => {
    await renderCharts();

    const macroChart = chartInstances()[0];
    if (!macroChart) throw new Error("No existe la gráfica macro");
    const lastCall = macroChart.setOption.mock.calls.at(-1);
    expect(lastCall?.[1]).toEqual({ notMerge: false, replaceMerge: ["series"] });

    const dataZoom = lastOption(0).dataZoom as Array<Record<string, unknown>>;
    expect(dataZoom[0]).not.toHaveProperty("start");
    expect(dataZoom[0]).not.toHaveProperty("end");

    const comparison = PLAYABLE_COUNTRY_PROFILES.find((profile) => profile.id !== "COL");
    if (!comparison) throw new Error("No hay otro país jugable de prueba");
    fireEvent.change(screen.getByTestId("chart-compare-country"), {
      target: { value: comparison.id },
    });
    expect(optionSeries(lastOption(0))).toHaveLength(2);

    fireEvent.change(screen.getByTestId("chart-compare-country"), { target: { value: "" } });
    expect(optionSeries(lastOption(0))).toHaveLength(1);
  });

  it("cambia el indicador macro y respeta sus datos reales", async () => {
    await renderCharts();

    fireEvent.change(screen.getByTestId("chart-indicator"), {
      target: { value: "inflation" },
    });

    const player = state().history?.countries.COL;
    if (!player) throw new Error("El historial de COL no se inicializó");

    expect(optionSeries(lastOption(0))[0]?.data).toEqual([...player.inflation]);
  });

  it("compara contra otro país jugable sin hardcodear el catálogo", async () => {
    await renderCharts();

    const comparison = PLAYABLE_COUNTRY_PROFILES.find((profile) => profile.id !== "COL");
    if (!comparison) throw new Error("No hay otro país jugable de prueba");

    fireEvent.change(screen.getByTestId("chart-compare-country"), {
      target: { value: comparison.id },
    });

    const series = optionSeries(lastOption(0));
    const comparisonHistory = state().history?.countries[comparison.id];
    if (!comparisonHistory) throw new Error("El país de comparación no tiene historial");

    expect(series).toHaveLength(2);
    expect(series[1]?.name).toBe(getCountryProfile(comparison.id)?.name);
    expect(series[1]?.data).toEqual([...comparisonHistory.gdp]);
  });

  it("muestra infraestructura con el umbral 50 y el contexto global completo", async () => {
    await renderCharts();

    const infrastructure = optionSeries(lastOption(1));
    expect(infrastructure.map((series) => series.name)).toEqual([
      "Energía",
      "Transporte",
      "Telecomunicaciones",
    ]);
    expect(infrastructure[0]?.markLine?.data?.[0]?.yAxis).toBe(50);

    const globalSeries = optionSeries(lastOption(2));
    expect(globalSeries.map((series) => series.name)).toEqual([
      "PIB mundial",
      "Tasa libre de riesgo",
      "Índice de petróleo",
    ]);
    for (const series of globalSeries) {
      expect(series.data).toHaveLength(1);
    }

    const globalAxes = lastOption(2).yAxis as Array<{
      position?: string;
      splitLine?: { show?: boolean };
    }>;
    expect(globalAxes[1]?.position).toBe("right");
    expect(globalAxes[1]?.splitLine?.show).toBe(false);
    expect(globalAxes[2]?.position).toBe("right");
    expect(globalAxes[2]?.splitLine?.show).toBe(false);
  });

  it("no duplica la serie del jugador cuando la comparación coincide con el país actual", async () => {
    await renderCharts();

    const comparison = PLAYABLE_COUNTRY_PROFILES.find((profile) => profile.id !== "COL");
    if (!comparison) throw new Error("No hay otro país jugable de prueba");

    fireEvent.change(screen.getByTestId("chart-compare-country"), {
      target: { value: comparison.id },
    });
    expect(optionSeries(lastOption(0))).toHaveLength(2);

    await act(async () => {
      await state().startNewGame({
        playerCountryId: comparison.id,
        mode: "sandbox",
        seed: "graficas-4-2-autocomparacion",
      });
    });

    expect(screen.getByTestId("chart-compare-country")).toHaveValue("");
    expect(optionSeries(lastOption(0))).toHaveLength(1);
  });

  it("libera cada instancia de ECharts con dispose al desmontar", async () => {
    const view = await renderCharts();

    view.unmount();

    for (const chart of chartInstances()) {
      expect(chart.dispose).toHaveBeenCalledTimes(1);
    }
  });

  it("redimensiona las gráficas al observar tamaño y desconecta el observer al desmontar", async () => {
    const callbacks: ResizeObserverCallback[] = [];
    const disconnect = vi.fn();
    const original = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        callbacks.push(callback);
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = disconnect;
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      const view = await renderCharts();
      expect(callbacks).toHaveLength(3);

      for (const callback of callbacks) {
        callback([], {} as ResizeObserver);
      }
      for (const chart of chartInstances()) {
        expect(chart.resize).toHaveBeenCalledTimes(1);
      }

      view.unmount();
      expect(disconnect).toHaveBeenCalledTimes(3);
    } finally {
      globalThis.ResizeObserver = original;
    }
  });
});
