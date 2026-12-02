import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { ECharts, EChartsOption } from "echarts";

export interface EChartBoxProps {
  /** Opción completa de ECharts; se aplica con `notMerge` en cada cambio. */
  option: EChartsOption;
  /** Identificador estable para pruebas y accesibilidad. */
  testId: string;
  ariaLabel: string;
  className?: string;
}

/**
 * Envoltorio mínimo de ECharts: una sola instancia por montaje, opciones
 * actualizadas con `setOption` y liberación explícita al desmontar.
 */
export function EChartBox({
  option,
  testId,
  ariaLabel,
  className = "h-72 w-full",
}: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = echarts.init(container);
    chartRef.current = chart;

    // jsdom y otros entornos sin layout no implementan ResizeObserver.
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => chart.resize());
      observer.observe(container);
    }

    return () => {
      observer?.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(option, { notMerge: true });
  }, [option]);

  return (
    <div
      ref={containerRef}
      data-testid={testId}
      role="img"
      aria-label={ariaLabel}
      className={className}
    />
  );
}
