import type { TrackedMetric } from "@victoria/engine";

/** Unidades de las métricas del motor, tal como las publica `TrackedMetric`. */
export type MetricUnit = "billionsUsd" | "percent" | "index";

/** Marcador único para valores ausentes o no finitos. */
const DASH = "—";

const decimalFormatter = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const signedDecimalFormatter = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

const percentFormatter = new Intl.NumberFormat("es-ES", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const precisePercentFormatter = new Intl.NumberFormat("es-ES", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// Dos decimales para que variaciones mensuales pequeñas (+0,25 %) no se
// redondeen a cero como haría el formato porcentual de un decimal.
const signedPercentFormatter = new Intl.NumberFormat("es-ES", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

const genericDecimalFormatter = new Intl.NumberFormat("es-ES", {
  maximumFractionDigits: 1,
});

const populationFormatter = new Intl.NumberFormat("es-ES", {
  maximumFractionDigits: 1,
});

const usdFormatter = new Intl.NumberFormat("es-ES", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

/** Dinero del motor en miles de millones USD (`billions`). */
export function formatBillionsUsd(billions: number): string {
  if (!Number.isFinite(billions)) return DASH;
  return `${decimalFormatter.format(billions)} MM US$`;
}

/** Tasa en decimal (0.05 = 5 %). */
export function formatPercent(rate: number): string {
  if (!Number.isFinite(rate)) return DASH;
  return percentFormatter.format(rate);
}

/** Tasa en decimal con dos decimales (0,12 %), para partidas presupuestarias pequeñas. */
export function formatPercentPrecise(rate: number): string {
  if (!Number.isFinite(rate)) return DASH;
  return precisePercentFormatter.format(rate);
}

/** Variación de una tasa en decimal, expresada en puntos porcentuales (+0,5 pp). */
export function formatSignedPp(delta: number): string {
  if (!Number.isFinite(delta)) return DASH;
  return `${signedDecimalFormatter.format(delta * 100)} pp`;
}

/**
 * Crecimiento porcentual con signo (0.0025 = "+0,25 %"), no puntos
 * porcentuales. Dos decimales distinguen las variaciones mensuales pequeñas.
 */
export function formatSignedPercent(rate: number): string {
  if (!Number.isFinite(rate)) return DASH;
  return signedPercentFormatter.format(rate);
}

/** Índice acotado a `[0, 100]`, sin sufijo. */
export function formatIndex(index: number): string {
  if (!Number.isFinite(index)) return DASH;
  return decimalFormatter.format(index);
}

/**
 * Fecha del motor `"2022-01"` como `"Ene 2022"`, o `"2022-01-S1"` como
 * `"Ene 2022 · S1"`.
 */
export function formatDateLabel(date: string): string {
  const match = /^(\d{4})-(\d{2})(?:-S([1-4]))?$/.exec(date);
  if (!match) return DASH;

  const year = match[1];
  const monthIndex = Number(match[2]);
  const week = match[3];
  const name = MONTHS[monthIndex - 1];
  if (!year || !name) return DASH;

  return week ? `${name} ${year} · S${week}` : `${name} ${year}`;
}

/** Progreso del objetivo en semanas, p. ej. `Semana 0/480`. */
export function formatWeekProgress(tick: number, totalWeeks: number): string {
  if (!Number.isFinite(tick) || !Number.isFinite(totalWeeks)) return DASH;
  return `Semana ${tick}/${totalWeeks}`;
}

/** Población en millones (`51,5 M`). */
export function formatPopulationMillions(millions: number): string {
  if (!Number.isFinite(millions)) return DASH;
  return `${populationFormatter.format(millions)} M`;
}

/** PIB per cápita en USD con separador de miles español (`16.800 US$`). */
export function formatUsdPerCapita(usd: number): string {
  if (!Number.isFinite(usd)) return DASH;
  return usdFormatter.format(usd);
}

/** Decimal genérico con un máximo de un decimal (p. ej. meses de reservas). */
export function formatDecimal(value: number): string {
  if (!Number.isFinite(value)) return DASH;
  return genericDecimalFormatter.format(value);
}

/** Valor absoluto de una métrica formateado según su unidad. */
export function formatMetricValue(value: number, unit: MetricUnit): string {
  switch (unit) {
    case "billionsUsd":
      return formatBillionsUsd(value);
    case "percent":
      return formatPercent(value);
    case "index":
      return formatIndex(value);
  }
}

/**
 * Delta arbitrario de una métrica formateado según su unidad, con signo.
 * Las tasas llegan en decimal, por lo que su delta se muestra en puntos porcentuales.
 */
export function formatSignedMetricDelta(delta: number, unit: MetricUnit): string {
  if (!Number.isFinite(delta)) return DASH;

  switch (unit) {
    case "billionsUsd":
      return `${signedDecimalFormatter.format(delta)} MM US$`;
    case "percent":
      return `${signedDecimalFormatter.format(delta * 100)} pp`;
    case "index":
      return `${signedDecimalFormatter.format(delta)} pts`;
  }
}

/**
 * Variación del último tick de una métrica trazable, formateada según su unidad.
 * Las tasas llegan en decimal, por lo que su delta se muestra en puntos porcentuales.
 */
export function formatMetricDelta(metric: TrackedMetric, unit: MetricUnit): string {
  return formatSignedMetricDelta(metric.value - metric.previous, unit);
}
