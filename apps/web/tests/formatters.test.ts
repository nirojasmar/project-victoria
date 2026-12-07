import { describe, expect, it } from "vitest";
import type { TrackedMetric } from "@victoria/engine";
import {
  formatBillionsUsd,
  formatDateLabel,
  formatDecimal,
  formatIndex,
  formatMetricDelta,
  formatMetricValue,
  formatPercent,
  formatPercentPrecise,
  formatPopulationMillions,
  formatSignedMetricDelta,
  formatSignedPercent,
  formatSignedPp,
  formatWeekProgress,
  formatUsdPerCapita,
} from "../src/lib/formatters";

/** Los separadores de Intl pueden ser NBSP según la versión de ICU. */
const normalize = (value: string): string => value.replace(/\u00a0/g, " ");

const metric = (value: number, previous: number): TrackedMetric => ({
  value,
  previous,
  drivers: [
    { id: "base", label: "Base", delta: 1 },
    { id: "noise", label: "Ruido", delta: -0.5 },
    { id: "rest", label: "Resto", delta: value - previous - 0.5 },
  ],
});

describe("formatBillionsUsd", () => {
  it("formatea miles de millones USD con separadores españoles", () => {
    expect(normalize(formatBillionsUsd(23725.7))).toBe("23.725,7 MM US$");
    expect(normalize(formatBillionsUsd(486.6))).toBe("486,6 MM US$");
  });

  it("cubre cero, negativos y billones/trillones", () => {
    expect(normalize(formatBillionsUsd(0))).toBe("0,0 MM US$");
    expect(normalize(formatBillionsUsd(-12.34))).toBe("-12,3 MM US$");
    expect(normalize(formatBillionsUsd(1000))).toBe("1000,0 MM US$");
    expect(normalize(formatBillionsUsd(1_000_000))).toBe("1.000.000,0 MM US$");
  });

  it("devuelve el marcador para valores no finitos", () => {
    expect(formatBillionsUsd(Number.NaN)).toBe("—");
    expect(formatBillionsUsd(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatBillionsUsd(Number.NEGATIVE_INFINITY)).toBe("—");
  });
});

describe("formatPopulationMillions", () => {
  it("formatea millones de habitantes con un decimal", () => {
    expect(normalize(formatPopulationMillions(51.5))).toBe("51,5 M");
    expect(normalize(formatPopulationMillions(214))).toBe("214 M");
  });

  it("devuelve el marcador para valores no finitos", () => {
    expect(formatPopulationMillions(Number.NaN)).toBe("—");
    expect(formatPopulationMillions(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatUsdPerCapita", () => {
  it("formatea USD con separador de miles español", () => {
    expect(normalize(formatUsdPerCapita(16800))).toBe("16.800 US$");
    expect(normalize(formatUsdPerCapita(0))).toBe("0 US$");
  });

  it("devuelve el marcador para valores no finitos", () => {
    expect(formatUsdPerCapita(Number.NaN)).toBe("—");
    expect(formatUsdPerCapita(Number.NEGATIVE_INFINITY)).toBe("—");
  });
});

describe("formatDecimal", () => {
  it("formatea decimales con un máximo de un decimal", () => {
    expect(normalize(formatDecimal(2.5))).toBe("2,5");
    expect(normalize(formatDecimal(3))).toBe("3");
  });

  it("devuelve el marcador para valores no finitos", () => {
    expect(formatDecimal(Number.NaN)).toBe("—");
    expect(formatDecimal(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatPercent", () => {
  it("convierte decimales a porcentaje", () => {
    expect(normalize(formatPercent(0.05))).toBe("5,0 %");
    expect(normalize(formatPercent(0.287))).toBe("28,7 %");
    expect(normalize(formatPercent(1))).toBe("100,0 %");
  });

  it("cubre cero y negativos", () => {
    expect(normalize(formatPercent(0))).toBe("0,0 %");
    expect(normalize(formatPercent(-0.025))).toBe("-2,5 %");
  });

  it("devuelve el marcador para valores no finitos", () => {
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatPercent(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatPercentPrecise", () => {
  it("convierte decimales a porcentaje con dos decimales", () => {
    expect(normalize(formatPercentPrecise(0.015))).toBe("1,50 %");
    expect(normalize(formatPercentPrecise(0.0012))).toBe("0,12 %");
    expect(normalize(formatPercentPrecise(1))).toBe("100,00 %");
  });

  it("cubre cero y protege no finitos", () => {
    expect(normalize(formatPercentPrecise(0))).toBe("0,00 %");
    expect(formatPercentPrecise(Number.NaN)).toBe("—");
    expect(formatPercentPrecise(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatSignedPercent", () => {
  it("muestra el signo con dos decimales para variaciones mensuales pequeñas", () => {
    expect(normalize(formatSignedPercent(0.0025))).toBe("+0,25 %");
    expect(normalize(formatSignedPercent(-0.0125))).toBe("-1,25 %");
  });

  it("no añade signo al cero y protege no finitos", () => {
    expect(normalize(formatSignedPercent(0))).toBe("0,00 %");
    expect(formatSignedPercent(Number.NaN)).toBe("—");
    expect(formatSignedPercent(Number.NEGATIVE_INFINITY)).toBe("—");
  });
});

describe("formatSignedPp", () => {
  it("muestra el signo en puntos porcentuales", () => {
    expect(normalize(formatSignedPp(0.002))).toBe("+0,2 pp");
    expect(normalize(formatSignedPp(0.05))).toBe("+5,0 pp");
    expect(normalize(formatSignedPp(-0.025))).toBe("-2,5 pp");
  });

  it("no añade signo al cero y protege no finitos", () => {
    expect(normalize(formatSignedPp(0))).toBe("0,0 pp");
    expect(formatSignedPp(Number.NaN)).toBe("—");
  });
});

describe("formatIndex", () => {
  it("formatea índices sin sufijo", () => {
    expect(normalize(formatIndex(0))).toBe("0,0");
    expect(normalize(formatIndex(47.5))).toBe("47,5");
    expect(normalize(formatIndex(100))).toBe("100,0");
  });

  it("admite negativos y protege no finitos", () => {
    expect(normalize(formatIndex(-3))).toBe("-3,0");
    expect(formatIndex(Number.NaN)).toBe("—");
  });
});

describe("formatDateLabel", () => {
  it("traduce el mes y la semana del motor a español", () => {
    expect(formatDateLabel("2022-01")).toBe("Ene 2022");
    expect(formatDateLabel("2022-12")).toBe("Dic 2022");
    expect(formatDateLabel("2032-06")).toBe("Jun 2032");
    expect(formatDateLabel("2022-01-S1")).toBe("Ene 2022 · S1");
    expect(formatDateLabel("2022-01-S4")).toBe("Ene 2022 · S4");
  });

  it("rechaza formatos y meses fuera de rango", () => {
    expect(formatDateLabel("2022-13")).toBe("—");
    expect(formatDateLabel("2022-00")).toBe("—");
    expect(formatDateLabel("2022-1")).toBe("—");
    expect(formatDateLabel("01-2022")).toBe("—");
    expect(formatDateLabel("")).toBe("—");
    expect(formatDateLabel("Enero 2022")).toBe("—");
    expect(formatDateLabel("2022-01-S5")).toBe("—");
  });
});

describe("formatWeekProgress", () => {
  it("muestra el progreso semanal del objetivo", () => {
    expect(formatWeekProgress(0, 480)).toBe("Semana 0/480");
    expect(formatWeekProgress(8, 480)).toBe("Semana 8/480");
  });

  it("protege valores no finitos", () => {
    expect(formatWeekProgress(Number.NaN, 480)).toBe("—");
    expect(formatWeekProgress(1, Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatMetricValue", () => {
  it("delega en el formateador de cada unidad", () => {
    expect(normalize(formatMetricValue(1234.5, "billionsUsd"))).toBe("1234,5 MM US$");
    expect(normalize(formatMetricValue(0.123, "percent"))).toBe("12,3 %");
    expect(normalize(formatMetricValue(47.5, "index"))).toBe("47,5");
  });
});

describe("formatSignedMetricDelta", () => {
  it("formatea cualquier delta individual según su unidad", () => {
    expect(normalize(formatSignedMetricDelta(3.25, "billionsUsd"))).toBe("+3,3 MM US$");
    expect(normalize(formatSignedMetricDelta(-0.012, "percent"))).toBe("-1,2 pp");
    expect(normalize(formatSignedMetricDelta(2.5, "index"))).toBe("+2,5 pts");
  });

  it("protege deltas no finitos", () => {
    expect(formatSignedMetricDelta(Number.NaN, "index")).toBe("—");
  });
});

describe("formatMetricDelta", () => {
  it("formatea el delta en miles de millones USD", () => {
    expect(normalize(formatMetricDelta(metric(102.5, 100), "billionsUsd"))).toBe(
      "+2,5 MM US$",
    );
    expect(normalize(formatMetricDelta(metric(97.5, 100), "billionsUsd"))).toBe(
      "-2,5 MM US$",
    );
  });

  it("expresa deltas de tasas en puntos porcentuales", () => {
    expect(normalize(formatMetricDelta(metric(0.055, 0.05), "percent"))).toBe("+0,5 pp");
    expect(normalize(formatMetricDelta(metric(0.04, 0.05), "percent"))).toBe("-1,0 pp");
    expect(normalize(formatMetricDelta(metric(0.05, 0.05), "percent"))).toBe("0,0 pp");
  });

  it("formatea deltas de índices en puntos", () => {
    expect(normalize(formatMetricDelta(metric(54, 50), "index"))).toBe("+4,0 pts");
    expect(normalize(formatMetricDelta(metric(46, 50), "index"))).toBe("-4,0 pts");
  });

  it("usa value - previous y no la suma de drivers", () => {
    // value - previous = 5, pero los drivers suman 12 (p. ej. un clamp).
    const tracked: TrackedMetric = {
      value: 100,
      previous: 95,
      drivers: [
        { id: "base", label: "Base", delta: 8 },
        { id: "clamp", label: "Recorte", delta: 4 },
      ],
    };
    const driversTotal = tracked.drivers.reduce((sum, driver) => sum + driver.delta, 0);
    expect(driversTotal).toBe(12);
    expect(normalize(formatMetricDelta(tracked, "index"))).toBe("+5,0 pts");
  });

  it("protege métricas no finitas", () => {
    expect(formatMetricDelta(metric(Number.NaN, 100), "billionsUsd")).toBe("—");
    expect(formatMetricDelta(metric(Number.POSITIVE_INFINITY, 100), "index")).toBe("—");
  });
});
