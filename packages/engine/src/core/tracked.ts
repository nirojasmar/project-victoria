import { assertFinite, clamp } from "./math";

/** A single explained contribution to a metric change. */
export interface Driver {
  id: string;
  label: string;
  delta: number;
}

/** A metric value together with the drivers that produced its change. */
export interface TrackedMetric {
  value: number;
  previous: number;
  drivers: Driver[];
}

export type ClampRange = readonly [min: number, max: number];

/** Deltas below this magnitude are treated as rounding noise. */
const DRIVER_EPSILON = 1e-7;

/**
 * Builds a tracked metric by applying every driver's delta to `previous`,
 * optionally clamping the result. Noise-sized drivers are dropped and the
 * rest are ordered by absolute impact, largest first.
 */
export function createTrackedMetric(
  previous: number,
  drivers: readonly Driver[],
  clampRange?: ClampRange,
): TrackedMetric {
  assertFinite(previous, "createTrackedMetric(previous)");

  let value = previous;
  for (const driver of drivers) {
    assertFinite(driver.delta, `createTrackedMetric(driver "${driver.id}")`);
    value += driver.delta;
  }

  const unclampedValue = value;
  if (clampRange) {
    assertFinite(clampRange[0], "createTrackedMetric(clampRange.min)");
    assertFinite(clampRange[1], "createTrackedMetric(clampRange.max)");
    value = clamp(value, clampRange[0], clampRange[1]);
  }

  const allDrivers =
    value === unclampedValue
      ? drivers
      : [
          ...drivers,
          { id: "range_cap", label: "Límite de rango", delta: value - unclampedValue },
        ];

  const meaningfulDrivers = allDrivers
    .filter((driver) => Math.abs(driver.delta) >= DRIVER_EPSILON)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return {
    value: assertFinite(value, "createTrackedMetric(value)"),
    previous,
    drivers: meaningfulDrivers,
  };
}
