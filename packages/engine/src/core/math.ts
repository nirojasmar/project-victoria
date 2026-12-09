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
 * Converts an annual rate to its equivalent compounded weekly rate
 * (48 weeks per year): `(1 + r)^(1/48) - 1`.
 *
 * Rates at or below -100% cannot compound, so they are floored at -1.
 */
export function annualToWeeklyRate(annualRate: number): number {
  assertFinite(annualRate, "annualToWeeklyRate(rate)");
  const safeRate = Math.max(annualRate, -1);
  return Math.pow(1 + safeRate, 1 / 48) - 1;
}

/**
 * Rescales a monthly persistence/inertia factor `lambdaM` in `[0, 1]` to a
 * weekly persistence factor `lambdaW = lambdaM^(1/4)`, so that 4 weekly
 * steps retain `lambdaW^4 = lambdaM`.
 */
export function monthlyInertiaToWeekly(lambdaM: number): number {
  assertFinite(lambdaM, "monthlyInertiaToWeekly(lambdaM)");
  const safe = clamp(lambdaM, 0, 1);
  return Math.pow(safe, 1 / 4);
}

/**
 * Rescales a monthly smoothing/adjustment rate `alphaM` in `[0, 1]` to a
 * weekly adjustment rate `alphaW = 1 - (1 - alphaM)^(1/4)`, so that 4 weekly
 * steps close the same share of the gap as 1 monthly step.
 */
export function monthlySmoothingToWeekly(alphaM: number): number {
  assertFinite(alphaM, "monthlySmoothingToWeekly(alphaM)");
  const safe = clamp(alphaM, 0, 1);
  return 1 - monthlyInertiaToWeekly(1 - safe);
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
