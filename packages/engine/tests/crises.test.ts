import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import type { DifficultyLevel } from "../src/config/difficulty";
import { createInitialState } from "../src/core/initState";
import { createInitialWorldState } from "../src/core/initWorldState";
import { annualToWeeklyRate } from "../src/core/math";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import type { TrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import {
  CountryCrisesStateSchema,
  CrisisStateSchema,
  createInitialCrisesState,
} from "../src/schema/crises";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import type { WorldState } from "../src/schema/worldState";
import { getCrisisDefeatWindow, stepCrises } from "../src/systems/crises";
import { stepFiscal } from "../src/systems/fiscal";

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

function withFiscalBalance(
  country: CountryRuntimeState,
  balanceBillionsUsd: number,
): CountryRuntimeState {
  return { ...country, lastFiscalBalanceBillions: balanceBillionsUsd };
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
    const result = runCrisisWeeks(stressed, 3);

    expect(result.crises.debt.status).toBe("active");
    expect(result.crises.debt.severityWeeks).toBeGreaterThanOrEqual(3);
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

  it("no acumula semanas activas durante una advertencia prolongada", () => {
    const warned = runCrisisWeeks(withDebtMetrics(baseCountry, 1.4, 0.14), 40);
    expect(warned.crises.debt.status).toBe("warning");
    expect(warned.crises.debt.severityWeeks).toBe(
      ENGINE_CONFIG.crises.activePersistenceWeeks - 1,
    );

    const activated = stepCrises(withDebtMetrics(warned.country, 1.9, 0.19));
    expect(activated.crises.debt.status).toBe("active");
    expect(activated.crises.debt.severityWeeks).toBe(
      ENGINE_CONFIG.crises.activePersistenceWeeks,
    );

    const cooledToWarning = stepCrises(withDebtMetrics(activated.country, 1.45, 0.15));
    expect(cooledToWarning.crises.debt.status).toBe("warning");
    expect(cooledToWarning.crises.debt.severityWeeks).toBe(
      ENGINE_CONFIG.crises.activePersistenceWeeks - 1,
    );
  });

  it("mide la cobertura de reservas en meses reales de importaciones", () => {
    const monthlyImports = 10;
    const imports = monthlyImports * ENGINE_CONFIG.time.monthsPerYear;

    const critical = stepCrises(withReserves(baseCountry, monthlyImports, imports));
    expect(critical.crises.reserves.status).toBe("warning");

    const safe = stepCrises(withReserves(baseCountry, monthlyImports * 4, imports));
    expect(safe.crises.reserves.status).toBe("inactive");
  });

  it("activa la crisis de reservas y deprecia el tipo de cambio", () => {
    const stressed = withReserves(baseCountry, 10, 120);
    expect(stressed.fiscal.reservesBillionsUsd).toBeLessThan(
      (stressed.trade.importsBillionsUsd / ENGINE_CONFIG.time.monthsPerYear) * 1.5,
    );

    const result = runCrisisWeeks(stressed, 3);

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
    expect(result.country.economy.gdpBillionsUsd).toBeLessThan(
      stressed.economy.gdpBillionsUsd,
    );
    expect(
      result.metrics.monthlyGdpGrowth.value - result.metrics.monthlyGdpGrowth.previous,
    ).toBeCloseTo(
      annualToWeeklyRate(ENGINE_CONFIG.crises.hyperinflation.effects.gdpGrowthAnnual.active) *
        (1 + result.metrics.monthlyGdpGrowth.previous),
      9,
    );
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
    expect(
      result.metrics.monthlyGdpGrowth.value - result.metrics.monthlyGdpGrowth.previous,
    ).toBeCloseTo(
      annualToWeeklyRate(ENGINE_CONFIG.crises.social.effects.gdpGrowthAnnual.active) *
        (1 + result.metrics.monthlyGdpGrowth.previous),
      9,
    );

    const sectorSum = Object.values(result.country.sectorGdpBillions).reduce(
      (sum, value) => sum + value,
      0,
    );
    expect(result.country.economy.gdpBillionsUsd).toBeLessThan(
      stressed.economy.gdpBillionsUsd,
    );
    expect(sectorSum).toBeCloseTo(result.country.economy.gdpBillionsUsd, 9);
    expect(result.metrics.gdp.value).toBeCloseTo(
      result.country.economy.gdpBillionsUsd,
      9,
    );
    expect(hasDriver(result.metrics.gdp, "crisis_social_growth")).toBe(true);
    const gdpDriverDelta = result.metrics.gdp.drivers.reduce(
      (sum, driver) => sum + driver.delta,
      0,
    );
    expect(gdpDriverDelta).toBeCloseTo(
      result.metrics.gdp.value - result.metrics.gdp.previous,
      6,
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

  it("expone una ventana de derrota de 16 semanas en standard", () => {
    const window = getCrisisDefeatWindow(ENGINE_CONFIG, "standard");
    expect(window.activationWeeks).toBe(3);
    expect(window.totalWeeks).toBe(16);
    expect(window.totalWeeks).toBeLessThanOrEqual(20);
  });

  it("activa la crisis de deuda con deuda 150% y bono 10%", () => {
    const stressed = withDebtMetrics(baseCountry, 1.5, 0.1);
    const result = runCrisisWeeks(stressed, 3);

    expect(result.crises.debt.status).toBe("active");
    expect(result.activated).toContain("debt");
  });

  it("activa la crisis de deuda con deuda 150% y déficit anualizado del 8%", () => {
    const gdp = baseCountry.economy.gdpBillionsUsd;
    const bondYield = 0;
    const balance = -(0.08 * gdp) / ENGINE_CONFIG.time.ticksPerYear;
    const stressed = withFiscalBalance(
      withDebtMetrics(baseCountry, 1.5, bondYield),
      balance,
    );
    const result = runCrisisWeeks(stressed, 3);

    expect(result.crises.debt.status).toBe("active");
    expect(result.activated).toContain("debt");
  });

  it("usa el interés fiscal exacto en el borde de déficit primario del 8,02%", () => {
    const { global } = createInitialWorldState(
      [CountryProfileSchema.parse(COL), CountryProfileSchema.parse(ARG)],
      {
        playerCountryId: "COL",
        difficulty: "standard",
      },
    );
    const activeWeeks = getCrisisDefeatWindow(ENGINE_CONFIG, "standard").activationWeeks;
    const edgeCountry: CountryRuntimeState = {
      ...baseCountry,
      economy: { ...baseCountry.economy, gdpBillionsUsd: 100, inflationRate: 0.03 },
      sectorGdpBillions: { ...baseCountry.sectorGdpBillions, oilAndMining: 0 },
      fiscal: {
        ...baseCountry.fiscal,
        debtBillionsUsd: 160,
        debtToGdpRatio: 1.6,
        bondYield10y: 0.025,
        otherRevenuePctGdp: 0,
        taxRates: { income: 0, corporate: 0, consumption: 0 },
        budgetPctGdp: {
          infrastructure: 0.0802,
          education: 0,
          healthAndSocial: 0,
          researchAndDev: 0,
          defense: 0,
          adminAndJustice: 0,
        },
      },
      structuralModifiers: [],
      crises: {
        ...baseCountry.crises,
        debt: { status: "warning", severityWeeks: activeWeeks - 1 },
      },
    };
    const fiscal = stepFiscal(
      edgeCountry,
      { ...global, globalRiskFreeRate: 0.015 },
      { tariffRevenueMonthly: 0 },
      ENGINE_CONFIG,
    );

    expect(fiscal.interestServiceBillions).toBeCloseTo((160 * 0.025) / 48, 12);
    const fallback = stepCrises(fiscal.country, ENGINE_CONFIG, "standard");
    expect(fallback.crises.debt.status).toBe("warning");

    const result = stepCrises(fiscal.country, ENGINE_CONFIG, "standard", {
      interestServiceBillions: fiscal.interestServiceBillions,
    });
    expect(result.crises.debt.status).toBe("active");
    expect(result.activated).toContain("debt");
  });

  it("declara derrota por estallido social en 20 semanas o menos en standard", () => {
    const profiles = [
      CountryProfileSchema.parse(COL),
      CountryProfileSchema.parse(ARG),
    ];
    let world: WorldState = createInitialWorldState(profiles, {
      playerCountryId: "COL",
      difficulty: "standard",
    });
    const col = world.countries.COL;
    if (!col) throw new Error("COL ausente");
    world = {
      ...world,
      countries: {
        ...world.countries,
        COL: {
          ...col,
          politics: {
            ...col.politics,
            governmentApproval: 0,
            socialStability: 0,
          },
        },
      },
    };
    const decisions = {
      COL: {
        taxRates: { income: 0.7, corporate: 0.7, consumption: 0.7 },
        budgetPctGdp: {
          infrastructure: 0,
          education: 0,
          healthAndSocial: 0,
          researchAndDev: 0,
          defense: 0,
          adminAndJustice: 0,
        },
      },
    };

    let weeks = 0;
    while (world.gameStatus.status === "playing" && weeks < 20) {
      world = stepWorld(world, decisions, createRng(`defeat-social-${weeks}`)).world;
      weeks += 1;
    }

    expect(world.gameStatus.status).toBe("defeat");
    expect(world.gameStatus.crisisType).toBe("social");
    expect(weeks).toBeLessThanOrEqual(20);
  });

  it("aplica la reestructuración de deuda soberana al cumplir umbral y duración", () => {
    const restructuring = ENGINE_CONFIG.crises.debt.restructuring;
    const ratio = restructuring.debtToGdpThreshold + 0.2;
    const gdp = baseCountry.economy.gdpBillionsUsd;
    const debt = gdp * ratio;
    const stressed: CountryRuntimeState = {
      ...withDebtMetrics(baseCountry, ratio, 0.15),
      fiscal: {
        ...baseCountry.fiscal,
        debtBillionsUsd: debt,
        debtToGdpRatio: ratio,
        bondYield10y: 0.15,
      },
      crises: {
        ...baseCountry.crises,
        debt: {
          status: "active",
          severityWeeks: restructuring.minActiveWeeks - 1,
        },
      },
    };
    const snapshot = structuredClone(stressed);
    const result = stepCrises(stressed);

    expect(stressed).toEqual(snapshot);
    expect(result.crises.debt.status).toBe("active");
    expect(result.country.fiscal.debtBillionsUsd).toBeCloseTo(
      debt * (1 - restructuring.principalHaircutShare),
      9,
    );
    expect(result.country.fiscal.debtToGdpRatio).toBeLessThan(ratio);
    expect(hasDriver(result.metrics.governmentApproval, "crisis_debt_restructuring_approval")).toBe(
      true,
    );
    expect(hasDriver(result.metrics.bondYield10y, "crisis_debt_restructuring_relief")).toBe(true);
    expect(hasDriver(result.metrics.debtToGdpRatio, "debt_restructuring_haircut")).toBe(true);
    const ratioMetric = result.metrics.debtToGdpRatio;
    const driverSum = ratioMetric.drivers.reduce((sum, driver) => sum + driver.delta, 0);
    expect(driverSum).toBeCloseTo(ratioMetric.value - ratioMetric.previous, 6);
    expect(ratioMetric.value).toBeCloseTo(result.country.fiscal.debtToGdpRatio, 9);

    const offCycle: CountryRuntimeState = {
      ...stressed,
      crises: { ...stressed.crises, debt: { status: "active", severityWeeks: 10 } },
    };
    const noHaircut = stepCrises(offCycle);
    expect(hasDriver(noHaircut.metrics.debtToGdpRatio, "debt_restructuring_haircut")).toBe(false);
    expect(noHaircut.country.fiscal.debtToGdpRatio).toBeCloseTo(ratio, 9);

    const belowThreshold: CountryRuntimeState = {
      ...stressed,
      fiscal: { ...stressed.fiscal, debtBillionsUsd: gdp * 1.5, debtToGdpRatio: 1.5 },
    };
    const noRestructure = stepCrises(belowThreshold);
    expect(hasDriver(noRestructure.metrics.debtToGdpRatio, "debt_restructuring_haircut")).toBe(
      false,
    );
    expect(noRestructure.country.fiscal.debtToGdpRatio).toBeCloseTo(1.5, 9);
  });

  it("impulsa aprobación y estabilidad mientras el plan de estabilización de la IA está activo", () => {
    const withPlan = stepCrises(baseCountry, ENGINE_CONFIG, "standard", {
      stabilizationPlanActive: true,
    });
    const withoutPlan = stepCrises(baseCountry);

    expect(hasDriver(withPlan.metrics.governmentApproval, "ai_stabilization_approval")).toBe(true);
    expect(hasDriver(withPlan.metrics.socialStability, "ai_stabilization_stability")).toBe(true);
    expect(withPlan.country.politics.governmentApproval).toBeGreaterThan(
      withoutPlan.country.politics.governmentApproval,
    );
    expect(withPlan.country.politics.socialStability).toBeGreaterThan(
      withoutPlan.country.politics.socialStability,
    );
    expect(hasDriver(withoutPlan.metrics.governmentApproval, "ai_stabilization_approval")).toBe(
      false,
    );
  });
});
