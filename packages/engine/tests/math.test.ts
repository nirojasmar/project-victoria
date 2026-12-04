import { describe, expect, it } from "vitest";
import {
  annualToMonthlyRate,
  annualToWeeklyRate,
  assertFinite,
  clamp,
  monthlyInertiaToWeekly,
  monthlySmoothingToWeekly,
  roundTo,
} from "../src/core/math";
import { createTrackedMetric, type Driver } from "../src/core/tracked";
import { ENGINE_CONFIG } from "../src/config/constants";

describe("clamp", () => {
  it("keeps values inside the range and clamps both borders", () => {
    expect(clamp(50, 0, 100)).toBe(50);
    expect(clamp(-10, 0, 100)).toBe(0);
    expect(clamp(120, 0, 100)).toBe(100);
  });
});

describe("annualToMonthlyRate", () => {
  it("compounds back to the annual rate over twelve months", () => {
    const monthly = annualToMonthlyRate(0.06);
    expect(Math.pow(1 + monthly, 12) - 1).toBeCloseTo(0.06, 12);
  });

  it("returns 0 for a 0% annual rate and handles negative rates", () => {
    expect(annualToMonthlyRate(0)).toBe(0);
    expect(annualToMonthlyRate(-0.12)).toBeLessThan(0);
  });

  it("floors rates at -100% instead of producing NaN", () => {
    expect(Number.isFinite(annualToMonthlyRate(-1.5))).toBe(true);
    expect(annualToMonthlyRate(-1)).toBe(-1);
  });
});

describe("annualToWeeklyRate", () => {
  it("compounds back to the annual rate over 48 weeks", () => {
    const weekly = annualToWeeklyRate(0.06);
    expect(Math.pow(1 + weekly, 48) - 1).toBeCloseTo(0.06, 12);
  });

  it("returns 0 for a 0% annual rate and handles negative rates", () => {
    expect(annualToWeeklyRate(0)).toBe(0);
    expect(annualToWeeklyRate(-0.12)).toBeLessThan(0);
    expect(Math.pow(1 + annualToWeeklyRate(-0.12), 48) - 1).toBeCloseTo(-0.12, 12);
  });

  it("floors rates at -100% instead of producing NaN", () => {
    expect(Number.isFinite(annualToWeeklyRate(-1.5))).toBe(true);
    expect(annualToWeeklyRate(-1)).toBe(-1);
  });
});

describe("monthlyInertiaToWeekly & monthlySmoothingToWeekly", () => {
  it("raises weekly inertia to the 4th power to match monthly inertia", () => {
    const weekly = monthlyInertiaToWeekly(0.9);
    expect(Math.pow(weekly, 4)).toBeCloseTo(0.9, 12);
  });

  it("clamps inertia to [0, 1] and rejects non-finite inputs", () => {
    expect(monthlyInertiaToWeekly(-0.5)).toBe(0);
    expect(monthlyInertiaToWeekly(1.5)).toBe(1);
    expect(() => monthlyInertiaToWeekly(Number.NaN)).toThrow(/monthlyInertiaToWeekly/);
  });

  it("applies 4 weekly smoothing steps to match 1 monthly smoothing step", () => {
    const alphaM = 0.25;
    const alphaW = monthlySmoothingToWeekly(alphaM);
    let value = 0;
    const target = 100;
    for (let week = 0; week < 4; week += 1) {
      value += alphaW * (target - value);
    }
    expect(value).toBeCloseTo(25, 10);
  });
});

describe("assertFinite", () => {
  it("returns finite values unchanged", () => {
    expect(assertFinite(-3.5, "value")).toBe(-3.5);
  });

  it("throws on NaN and Infinity naming the label", () => {
    expect(() => assertFinite(Number.NaN, "gdp")).toThrow(/gdp/);
    expect(() => assertFinite(Number.POSITIVE_INFINITY, "debt")).toThrow(/debt/);
  });
});

describe("roundTo", () => {
  it("rounds to the requested number of decimals", () => {
    expect(roundTo(1.23456, 2)).toBeCloseTo(1.23, 10);
    expect(roundTo(-1.235, 2)).toBe(-1.24);
    expect(roundTo(12.6, 0)).toBe(13);
  });

  it("stays finite for extreme decimal counts", () => {
    expect(Number.isFinite(roundTo(1.5, 1000))).toBe(true);
    expect(roundTo(1.5, -3)).toBe(2);
  });
});

describe("createTrackedMetric", () => {
  const drivers: Driver[] = [
    { id: "small", label: "Small", delta: 0.5 },
    { id: "noise", label: "Noise", delta: 1e-8 },
    { id: "big_negative", label: "Big negative", delta: -3 },
    { id: "edge", label: "Edge", delta: 1e-7 },
  ];

  it("adds every driver to the previous value", () => {
    const metric = createTrackedMetric(10, drivers);
    expect(metric.value).toBeCloseTo(7.5000001, 6);
    expect(metric.previous).toBe(10);
  });

  it("drops noise drivers and orders the rest by absolute impact", () => {
    const metric = createTrackedMetric(10, drivers);
    expect(metric.drivers.map((driver) => driver.id)).toEqual([
      "big_negative",
      "small",
      "edge",
    ]);
  });

  it("clamps the resulting value and records the correction as a driver", () => {
    const metric = createTrackedMetric(50, [{ id: "boom", label: "Boom", delta: 200 }], [0, 100]);
    expect(metric.value).toBe(100);
    expect(metric.drivers).toHaveLength(2);
    const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
    expect(sum).toBeCloseTo(metric.value - metric.previous, 12);
    expect(metric.drivers.find((driver) => driver.id === "range_cap")?.delta).toBe(-150);
  });

  it("does not mutate the input drivers array", () => {
    const input: Driver[] = [
      { id: "a", label: "A", delta: 1 },
      { id: "b", label: "B", delta: -5 },
    ];
    const snapshot = input.map((driver) => ({ ...driver }));
    createTrackedMetric(0, input);
    expect(input).toEqual(snapshot);
  });

  it("rejects non-finite inputs instead of returning NaN", () => {
    expect(() => createTrackedMetric(Number.NaN, [])).toThrow();
    expect(() =>
      createTrackedMetric(1, [{ id: "broken", label: "Broken", delta: Number.POSITIVE_INFINITY }]),
    ).toThrow(/broken/);
  });
});

describe("ENGINE_CONFIG", () => {
  it("contains no NaN or Infinity", () => {
    const numbers: Array<[string, number]> = [];
    const walk = (value: unknown, path: string): void => {
      if (typeof value === "number") {
        numbers.push([path, value]);
      } else if (typeof value === "object" && value !== null) {
        for (const [key, child] of Object.entries(value)) {
          walk(child, `${path}.${key}`);
        }
      }
    };
    walk(ENGINE_CONFIG, "ENGINE_CONFIG");

    expect(numbers.length).toBeGreaterThan(0);
    for (const [path, value] of numbers) {
      expect(Number.isFinite(value), path).toBe(true);
    }
  });

  it("keeps every weight family summing to 1", () => {
    const sum = (weights: Record<string, number>): number =>
      Object.values(weights).reduce((total, weight) => total + weight, 0);

    expect(sum(ENGINE_CONFIG.investmentClimate.weights)).toBeCloseTo(1, 10);
    for (const sector of Object.values(ENGINE_CONFIG.economy.sectors)) {
      expect(sum(sector.infrastructureWeights)).toBeCloseTo(1, 10);
    }
  });
});
