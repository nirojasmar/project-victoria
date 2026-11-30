/**
 * Pure numeric helpers shared by the simulation engine.
 * Rates are decimals (0.05 = 5%) and time is measured in monthly ticks.
 */

/** Constrains `value` to the `[min, max]` range. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Converts an annual rate to its equivalent compounded monthly rate:
 * `(1 + r)^(1/12) - 1`.
 *
 * Rates at or below -100% cannot compound, so they are floored at -1
 * (a complete annual loss).
 */
export function annualToMonthlyRate(annualRate: number): number {
  assertFinite(annualRate, "annualToMonthlyRate(rate)");
  const safeRate = Math.max(annualRate, -1);
  return Math.pow(1 + safeRate, 1 / 12) - 1;
}

/**
 * Guards a numeric result against `NaN` and `Infinity`. Returns the value so
 * it can be used inline; throws a `RangeError` naming the offending label.
 */
export function assertFinite(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number, received ${value}`);
  }
  return value;
}

/** Rounds `value` to `decimals` places (0-15), avoiding float noise. */
export function roundTo(value: number, decimals: number): number {
  assertFinite(value, "roundTo(value)");
  const factor = 10 ** clamp(Math.trunc(decimals), 0, 15);
  return Math.round(value * factor) / factor;
}
