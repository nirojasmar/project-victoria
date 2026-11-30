import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { createInitialState } from "../src/core/initState";
import { createRng } from "../src/core/rng";
import { step } from "../src/core/step";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { MonthlyReport, SingleCountryWorldState } from "../src/schema/simulationState";

const colProfile = CountryProfileSchema.parse(COL);
const REPORT_KEYS: readonly (keyof MonthlyReport)[] = [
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
];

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
  it("avanza tick y calendario y devuelve un informe completo", () => {
    const initial = createInitialState(colProfile);
    const { state, report } = step(initial, {}, createRng("step-col"));

    expect(state.tick).toBe(initial.tick + 1);
    expect(state.year).toBe(2022);
    expect(state.month).toBe(2);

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

  it("pasa de diciembre a enero del año siguiente", () => {
    const initial = createInitialState(colProfile);
    const december: SingleCountryWorldState = { ...initial, tick: 11, year: 2023, month: 12 };

    const { state } = step(december, {}, createRng("rollover"));

    expect(state.tick).toBe(12);
    expect(state.month).toBe(1);
    expect(state.year).toBe(2024);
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
});
