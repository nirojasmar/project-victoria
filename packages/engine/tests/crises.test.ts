import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import type { DifficultyLevel } from "../src/config/difficulty";
import { createInitialState } from "../src/core/initState";
import type { TrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import {
  CountryCrisesStateSchema,
  CrisisStateSchema,
  createInitialCrisesState,
} from "../src/schema/crises";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { stepCrises } from "../src/systems/crises";

const baseCountry = createInitialState(CountryProfileSchema.parse(COL)).country;

function withDebtMetrics(
  country: CountryRuntimeState,
  debtToGdpRatio: number,
  bondYield10y: number,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: { ...country.fiscal, debtToGdpRatio, bondYield10y },
  };
}

function withReserves(
  country: CountryRuntimeState,
  reservesBillionsUsd: number,
  importsBillionsUsd: number = country.trade.importsBillionsUsd,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: { ...country.fiscal, reservesBillionsUsd },
    trade: { ...country.trade, importsBillionsUsd },
  };
}

function withInflation(
  country: CountryRuntimeState,
  inflationRate: number,
): CountryRuntimeState {
  return { ...country, economy: { ...country.economy, inflationRate } };
}

function withPolitics(
  country: CountryRuntimeState,
  socialStability: number,
  governmentApproval: number,
): CountryRuntimeState {
  return {
    ...country,
    politics: { ...country.politics, socialStability, governmentApproval },
  };
}

function runCrisisWeeks(
  country: CountryRuntimeState,
  weeks: number,
  difficulty: DifficultyLevel = "standard",
) {
  let result = stepCrises(country, ENGINE_CONFIG, difficulty);
  for (let week = 1; week < weeks; week += 1) {
    result = stepCrises(result.country, ENGINE_CONFIG, difficulty);
  }
  return result;
}

function hasDriver(metric: TrackedMetric, id: string): boolean {
  return metric.drivers.some((driver) => driver.id === id);
}

describe("stepCrises", () => {
  it("mantiene las cuatro crisis inactivas y sin alertas en un país estable", () => {
    const result = stepCrises(baseCountry);

    expect(result.crises).toEqual(createInitialCrisesState());
    expect(result.alerts).toEqual([]);
    expect(result.activated).toEqual([]);
    expect(result.resolved).toEqual([]);
    expect(result.country.investmentClimate).toBe(baseCountry.investmentClimate);
    expect(result.country.politics.socialStability).toBe(
      baseCountry.politics.socialStability,
    );
    expect(result.metrics.investmentClimate.drivers).toEqual([]);
  });

  it("activa la crisis de deuda con 190% de deuda y bono alto en menos de un año", () => {
    const stressed = withDebtMetrics(baseCountry, 1.9, 0.19);
    const result = runCrisisWeeks(stressed, 4);

    expect(result.crises.debt.status).toBe("active");
    expect(result.crises.debt.severityWeeks).toBeGreaterThanOrEqual(4);
    expect(result.activated).toContain("debt");
    expect(result.alerts.some((alert) => alert.crisis === "debt")).toBe(true);
    expect(result.country.investmentClimate).toBeLessThan(
      stressed.investmentClimate,
    );
    expect(result.country.politics.socialStability).toBeLessThan(
      stressed.politics.socialStability,
    );
    expect(hasDriver(result.metrics.investmentClimate, "crisis_debt_investment")).toBe(
      true,
    );
    expect(hasDriver(result.metrics.socialStability, "crisis_debt_stability")).toBe(
      true,
    );
    expect(result.country.fiscal.bondYield10y).toBeGreaterThan(
      stressed.fiscal.bondYield10y,
    );
  });

  it("exige umbrales sostenidos: un punto por debajo no enciende la crisis", () => {
    const below = runCrisisWeeks(withDebtMetrics(baseCountry, 1.39, 0.139), 6);
    expect(below.crises.debt.status).toBe("inactive");
    expect(below.alerts).toEqual([]);

    const atThreshold = stepCrises(withDebtMetrics(baseCountry, 1.4, 0.14));
    expect(atThreshold.crises.debt.status).toBe("warning");
    expect(atThreshold.crises.debt.severityWeeks).toBe(1);
    expect(atThreshold.alerts[0]?.status).toBe("warning");
  });

  it("activa la crisis de reservas y deprecia el tipo de cambio", () => {
    const stressed = withReserves(baseCountry, 1, 76.01);
    expect(stressed.fiscal.reservesBillionsUsd).toBeLessThan(
      (stressed.trade.importsBillionsUsd / ENGINE_CONFIG.time.ticksPerYear) * 1.5,
    );

    const result = runCrisisWeeks(stressed, 4);

    expect(result.crises.reserves.status).toBe("active");
    expect(result.activated).toContain("reserves");
    expect(result.alerts.some((alert) => alert.crisis === "reserves")).toBe(true);
    expect(result.country.economy.exchangeRateIndex).toBeGreaterThan(
      stressed.economy.exchangeRateIndex,
    );
    expect(hasDriver(result.metrics.exchangeRateIndex, "crisis_reserves_exchange_rate")).toBe(
      true,
    );
  });

  it("activa la espiral hiperinflacionaria y erosiona aprobación y estabilidad", () => {
    const stressed = withInflation(baseCountry, 0.65);
    const result = runCrisisWeeks(stressed, 5);

    expect(result.crises.hyperinflation.status).toBe("active");
    expect(result.alerts.some((alert) => alert.crisis === "hyperinflation")).toBe(
      true,
    );
    expect(result.country.politics.governmentApproval).toBeLessThan(
      stressed.politics.governmentApproval,
    );
    expect(result.country.politics.socialStability).toBeLessThan(
      stressed.politics.socialStability,
    );
    expect(result.country.lastMonthlyGdpGrowth).toBeLessThan(0);
  });

  it("activa el estallido social con su contador persistente y parálisis productiva", () => {
    const stressed = withPolitics(baseCountry, 15, 15);
    const result = runCrisisWeeks(stressed, 5);

    expect(result.crises.social.status).toBe("active");
    expect(result.crises.social.severityWeeks).toBeGreaterThanOrEqual(4);
    expect(result.alerts.some((alert) => alert.crisis === "social")).toBe(true);
    expect(result.country.investmentClimate).toBeLessThan(
      stressed.investmentClimate,
    );
    expect(result.country.lastMonthlyGdpGrowth).toBeLessThan(0);
    expect(hasDriver(result.metrics.investmentClimate, "crisis_social_investment")).toBe(
      true,
    );
  });

  it("desescala y desactiva la crisis cuando las condiciones se recuperan", () => {
    let result = runCrisisWeeks(withDebtMetrics(baseCountry, 1.9, 0.19), 5);
    expect(result.crises.debt.status).toBe("active");

    const recovered = withDebtMetrics(result.country, 0.6, 0.09);
    result = stepCrises(recovered);
    expect(result.crises.debt.status).toBe("warning");
    expect(result.crises.debt.severityWeeks).toBe(4);

    for (let week = 0; week < 4; week += 1) {
      result = stepCrises(result.country);
    }

    expect(result.crises.debt.status).toBe("inactive");
    expect(result.crises.debt.severityWeeks).toBe(0);
    expect(result.resolved).toContain("debt");
    expect(result.alerts).toEqual([]);
  });

  it("es inmutable y determinista", () => {
    const input = withPolitics(withDebtMetrics(baseCountry, 1.9, 0.19), 15, 15);
    const snapshot = structuredClone(input);

    const first = stepCrises(input);
    const second = stepCrises(input);

    expect(input).toEqual(snapshot);
    expect(first).toEqual(second);
    expect(first.country).not.toBe(input);
    expect(first.country.fiscal).not.toBe(input.fiscal);
    expect(first.crises).not.toBe(input.crises);
  });

  it("protege la simulación frente a valores no finitos y divisores nulos", () => {
    expect(() => stepCrises(withDebtMetrics(baseCountry, Number.NaN, 0.1))).toThrow(
      RangeError,
    );
    expect(() => stepCrises(withInflation(baseCountry, Number.POSITIVE_INFINITY))).toThrow(
      RangeError,
    );

    const noImports = withReserves(baseCountry, 0, 0);
    const result = stepCrises(noImports);
    expect(result.crises.reserves.status).toBe("inactive");
  });

  it("modula umbrales y severidad por dificultad", () => {
    const borderline = withDebtMetrics(baseCountry, 1.45, 0.15);

    const easy = runCrisisWeeks(borderline, 5, "easy");
    const standard = runCrisisWeeks(borderline, 5, "standard");
    const hard = runCrisisWeeks(borderline, 5, "hard");

    expect(easy.crises.debt.status).toBe("inactive");
    expect(standard.crises.debt.status).toBe("warning");
    expect(hard.crises.debt.status).toBe("active");
    expect(hard.country.investmentClimate).toBeLessThan(
      standard.country.investmentClimate,
    );
    expect(easy.country.investmentClimate).toBe(borderline.investmentClimate);
  });

  it("valida el esquema estricto del estado de crisis", () => {
    expect(() =>
      CountryCrisesStateSchema.parse({
        ...createInitialCrisesState(),
        extra: { status: "active", severityWeeks: 1 },
      }),
    ).toThrow();
    expect(() =>
      CrisisStateSchema.parse({ status: "inactive", severityWeeks: -1 }),
    ).toThrow();
  });
});
