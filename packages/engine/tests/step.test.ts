import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { createInitialState } from "../src/core/initState";
import { createRng } from "../src/core/rng";
import { step } from "../src/core/step";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { MonthlyReport, SingleCountryWorldState } from "../src/schema/simulationState";
import type { TrackedMetric } from "../src/core/tracked";

const colProfile = CountryProfileSchema.parse(COL);
const REPORT_KEYS = [
  "gdp",
  "inflationRate",
  "unemploymentRate",
  "informalityRate",
  "debtToGdpRatio",
  "investmentClimate",
  "governmentApproval",
  "socialStability",
  "fiscalBalance",
  "infrastructure",
  "tradeBalance",
  "exchangeRateIndex",
  "bondYield10y",
] as const satisfies readonly Exclude<keyof MonthlyReport, "infrastructureBreakdown">[];

function expectDriversExplain(metric: TrackedMetric, label: string): void {
  expect(Number.isFinite(metric.value), `${label}.value`).toBe(true);
  expect(Number.isFinite(metric.previous), `${label}.previous`).toBe(true);
  const driverSum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
  expect(Math.abs(driverSum - (metric.value - metric.previous)), `${label}.drivers`).toBeLessThan(
    1e-6,
  );
}

function sectorTotal(state: SingleCountryWorldState): number {
  const sectors = state.country.sectorGdpBillions;
  return (
    sectors.agriculture +
    sectors.oilAndMining +
    sectors.industry +
    sectors.services +
    sectors.technology
  );
}

describe("step", () => {
  it("avanza tick y calendario semanal y devuelve un informe completo", () => {
    const initial = createInitialState(colProfile);
    const { state, report } = step(initial, {}, createRng("step-col"));

    expect(state.tick).toBe(initial.tick + 1);
    expect(state.year).toBe(2022);
    expect(state.month).toBe(1);
    expect(state.week).toBe(2);

    for (const key of REPORT_KEYS) {
      const metric = report[key];
      expect(Number.isFinite(metric.value), `${key}.value`).toBe(true);
      expect(Number.isFinite(metric.previous), `${key}.previous`).toBe(true);
      for (const driver of metric.drivers) {
        expect(driver.label.length, `${key}.driver.label`).toBeGreaterThan(0);
        expect(Number.isFinite(driver.delta), `${key}.driver.delta`).toBe(true);
      }
    }

    expect(report.gdp.drivers.length).toBeGreaterThan(0);
    expect(report.infrastructure.drivers.length).toBeGreaterThan(0);
  });

  it("expone métricas trazables adicionales que explican su cambio", () => {
    const initial = createInitialState(colProfile);
    const { state, report } = step(initial, {}, createRng("step-traceable"));

    expectDriversExplain(report.tradeBalance, "tradeBalance");
    expectDriversExplain(report.exchangeRateIndex, "exchangeRateIndex");
    expectDriversExplain(report.bondYield10y, "bondYield10y");

    for (const id of ["energy", "transport", "telecom"] as const) {
      const metric = report.infrastructureBreakdown[id];
      expectDriversExplain(metric, `infrastructureBreakdown.${id}`);
      expect(metric.value).toBeCloseTo(state.country.infrastructure[id], 9);
      expect(metric.value).toBeGreaterThanOrEqual(0);
      expect(metric.value).toBeLessThanOrEqual(100);
    }

    expect(report.tradeBalance.value).toBeCloseTo(
      state.country.lastTradeBalanceBillions,
      9,
    );
    expect(report.exchangeRateIndex.value).toBeCloseTo(
      state.country.economy.exchangeRateIndex,
      9,
    );
    expect(report.bondYield10y.value).toBeCloseTo(state.country.fiscal.bondYield10y, 9);
  });

  it("no muta el estado de entrada", () => {
    const initial = createInitialState(colProfile);
    const snapshot = JSON.parse(JSON.stringify(initial)) as SingleCountryWorldState;

    step(initial, { centralBankRate: 0.07 }, createRng("immutability"));

    expect(initial).toEqual(snapshot);
  });

  it("clona el estado global en lugar de reutilizarlo por referencia", () => {
    const initial = createInitialState(colProfile);
    const { state } = step(initial, {}, createRng("global-clone"));

    expect(state.global).not.toBe(initial.global);
    expect(state.global).toEqual(initial.global);
  });

  it("mantiene acotado el índice agregado de infraestructura al saturar", () => {
    const initial = createInitialState(colProfile);
    const saturated: SingleCountryWorldState = {
      ...initial,
      country: {
        ...initial.country,
        infrastructure: { energy: 100, transport: 100, telecom: 100 },
        fiscal: {
          ...initial.country.fiscal,
          budgetPctGdp: { ...initial.country.fiscal.budgetPctGdp, infrastructure: 0.2 },
        },
      },
    };

    const { report } = step(saturated, {}, createRng("infra-saturated"));

    expect(report.infrastructure.value).toBeGreaterThanOrEqual(0);
    expect(report.infrastructure.value).toBeLessThanOrEqual(100);
  });

  it("es determinista para la misma semilla y decisiones", () => {
    const decisions = { avgTariffRate: 0.12, centralBankRate: 0.06 };

    const first = step(createInitialState(colProfile), decisions, createRng("determinism"));
    const second = step(createInitialState(colProfile), decisions, createRng("determinism"));

    expect(first).toEqual(second);
  });

  it("pasa de la semana 4 de diciembre a la semana 1 de enero del año siguiente", () => {
    const initial = createInitialState(colProfile);
    const decemberWeek4: SingleCountryWorldState = {
      ...initial,
      tick: 47,
      year: 2023,
      month: 12,
      week: 4,
    };

    const { state } = step(decemberWeek4, {}, createRng("rollover"));

    expect(state.tick).toBe(48);
    expect(state.week).toBe(1);
    expect(state.month).toBe(1);
    expect(state.year).toBe(2024);
  });

  it("avanza exactamente 1 año en 48 ticks semanales (1->2->3->4->1)", () => {
    let state = createInitialState(colProfile);
    const rng = createRng("one-year");
    const weeksSeen: number[] = [state.week];

    for (let i = 0; i < 48; i += 1) {
      state = step(state, {}, rng).state;
      weeksSeen.push(state.week);
    }

    expect(weeksSeen.slice(0, 5)).toEqual([1, 2, 3, 4, 1]);
    expect(state.tick).toBe(48);
    expect(state.year).toBe(2023);
    expect(state.month).toBe(1);
    expect(state.week).toBe(1);
  });

  it("mantiene invariantes numéricos: PIB sectorial, participaciones e índices", () => {
    const { state, report } = step(createInitialState(colProfile), {}, createRng("invariants"));
    const country = state.country;

    expect(country.economy.gdpBillionsUsd).toBeCloseTo(sectorTotal(state), 9);
    const shareTotal =
      country.economy.sectors.agriculture +
      country.economy.sectors.oilAndMining +
      country.economy.sectors.industry +
      country.economy.sectors.services +
      country.economy.sectors.technology;
    expect(shareTotal).toBeCloseTo(1, 9);

    for (const id of ["energy", "transport", "telecom"] as const) {
      expect(country.infrastructure[id]).toBeGreaterThanOrEqual(0);
      expect(country.infrastructure[id]).toBeLessThanOrEqual(100);
    }

    const infrastructureAverage =
      (country.infrastructure.energy +
        country.infrastructure.transport +
        country.infrastructure.telecom) /
      3;
    expect(report.infrastructure.value).toBeCloseTo(infrastructureAverage, 6);
  });

  it.each([0, 5, 1.5, Number.NaN])(
    "rechaza con RangeError un valor inválido de week (%s)",
    (invalidWeek) => {
      const initial = createInitialState(colProfile);
      const invalidState = {
        ...initial,
        week: invalidWeek as SingleCountryWorldState["week"],
      };

      expect(() => step(invalidState, {}, createRng("invalid-week"))).toThrow(RangeError);
    },
  );
});
