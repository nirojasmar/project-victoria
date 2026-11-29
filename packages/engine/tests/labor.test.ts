import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { stepLabor, type LaborStepResult } from "../src/systems/labor";

const colProfile = CountryProfileSchema.parse(COL);
const baseCountry = createInitialState(colProfile).country;

/** Copia el país con otras tasas de impuestos directos. */
function withDirectTaxes(
  country: CountryRuntimeState,
  income: number,
  corporate: number,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      taxRates: { ...country.fiscal.taxRates, income, corporate },
    },
  };
}

/** Copia el país con otro gasto en educación y administración/justicia. */
function withInstitutionalSpending(
  country: CountryRuntimeState,
  education: number,
  adminAndJustice: number,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      budgetPctGdp: { ...country.fiscal.budgetPctGdp, education, adminAndJustice },
    },
  };
}

/** Corre el paso laboral durante `months` ticks con el mismo crecimiento. */
function runLabor(
  country: CountryRuntimeState,
  monthlyGdpGrowth: number,
  months: number,
): LaborStepResult {
  let result = stepLabor(country, monthlyGdpGrowth, ENGINE_CONFIG);
  for (let month = 1; month < months; month += 1) {
    result = stepLabor(result.country, monthlyGdpGrowth, ENGINE_CONFIG);
  }
  return result;
}

describe("stepLabor — desempleo", () => {
  it("una recesión sostenida sube el desempleo cada mes y lo explica en drivers", () => {
    let country = baseCountry;
    const initial = country.economy.unemploymentRate;

    for (let month = 0; month < 12; month += 1) {
      const { country: next, unemploymentMetric } = stepLabor(
        country,
        -0.01,
        ENGINE_CONFIG,
      );

      expect(unemploymentMetric.value).toBeGreaterThan(unemploymentMetric.previous);
      const okun = unemploymentMetric.drivers.find((driver) => driver.id === "okun_gap");
      expect(okun?.delta).toBeGreaterThan(0);
      country = next;
    }

    expect(country.economy.unemploymentRate).toBeGreaterThan(initial);
  });

  it("un crecimiento fuerte reduce el desempleo", () => {
    const initial = baseCountry.economy.unemploymentRate;
    const result = runLabor(baseCountry, 0.01, 12);

    expect(result.country.economy.unemploymentRate).toBeLessThan(initial);
    const okun = result.unemploymentMetric.drivers.find((driver) => driver.id === "okun_gap");
    expect(okun?.delta).toBeLessThan(0);
  });

  it("acota el desempleo a [unemploymentMin, unemploymentMax]", () => {
    const { unemploymentMin, unemploymentMax } = ENGINE_CONFIG.labor;

    const collapsed = runLabor(baseCountry, -0.05, 240);
    expect(collapsed.country.economy.unemploymentRate).toBe(unemploymentMax);

    const booming = runLabor(baseCountry, 0.05, 240);
    expect(booming.country.economy.unemploymentRate).toBe(unemploymentMin);
  });
});

describe("stepLabor — informalidad", () => {
  it("impuestos directos excesivos suben la informalidad de forma gradual y explicada", () => {
    const zeroSpending = withInstitutionalSpending(baseCountry, 0, 0);
    const lowTaxes = withDirectTaxes(zeroSpending, 0.05, 0.15);
    const highTaxes = withDirectTaxes(zeroSpending, 0.35, 0.45);

    let country = highTaxes;
    for (let month = 0; month < 12; month += 1) {
      const { country: next, informalityMetric } = stepLabor(country, 0, ENGINE_CONFIG);
      const change = informalityMetric.value - informalityMetric.previous;

      expect(change).toBeGreaterThan(0);
      expect(change).toBeLessThan(0.02); // gradual: menos de 2 puntos por mes
      const taxDriver = informalityMetric.drivers.find(
        (driver) => driver.id === "direct_tax_burden",
      );
      expect(taxDriver?.delta).toBeCloseTo(change, 12);
      country = next;
    }

    const low = runLabor(lowTaxes, 0, 12);
    expect(low.informalityMetric.drivers).toHaveLength(0);
    expect(low.informalityMetric.value).toBe(low.informalityMetric.previous);

    const high = runLabor(highTaxes, 0, 12);
    expect(high.informalityMetric.value).toBeGreaterThan(low.informalityMetric.value);
    expect(high.informalityMetric.value).toBeGreaterThan(highTaxes.economy.informalityRate);
  });

  it("el gasto institucional reduce la informalidad", () => {
    const neutralTaxes = withDirectTaxes(baseCountry, 0.15, 0.15);
    const funded = withInstitutionalSpending(neutralTaxes, 0.08, 0.1);
    const unfunded = withInstitutionalSpending(neutralTaxes, 0, 0);

    const fundedResult = runLabor(funded, 0, 12);
    const driver = fundedResult.informalityMetric.drivers.find(
      (entry) => entry.id === "institutional_spending",
    );

    expect(driver?.delta).toBeLessThan(0);
    expect(fundedResult.informalityMetric.value).toBeLessThan(
      fundedResult.informalityMetric.previous,
    );
    expect(fundedResult.informalityMetric.value).toBeLessThan(
      runLabor(unfunded, 0, 12).informalityMetric.value,
    );
  });

  it("el crecimiento económico formal reduce la informalidad", () => {
    const neutralTaxes = withDirectTaxes(withInstitutionalSpending(baseCountry, 0, 0), 0.15, 0.15);

    const stagnant = runLabor(neutralTaxes, 0, 12);
    const growing = runLabor(neutralTaxes, 0.01, 12);

    expect(stagnant.informalityMetric.value).toBe(stagnant.informalityMetric.previous);
    expect(growing.informalityMetric.value).toBeLessThan(stagnant.informalityMetric.value);
    const growthDriver = growing.informalityMetric.drivers.find(
      (entry) => entry.id === "formal_growth",
    );
    expect(growthDriver?.delta).toBeLessThan(0);
  });

  it("acota la informalidad a [informalityMin, informalityMax]", () => {
    const { informalityMin, informalityMax } = ENGINE_CONFIG.labor;

    const heavilyTaxed = withDirectTaxes(withInstitutionalSpending(baseCountry, 0, 0), 0.7, 0.7);
    const ceiling = runLabor(heavilyTaxed, 0, 240);
    expect(ceiling.country.economy.informalityRate).toBe(informalityMax);

    const formalizing = withInstitutionalSpending(
      withDirectTaxes(baseCountry, 0, 0),
      0.5,
      0.35,
    );
    const floor = runLabor(formalizing, 0.05, 480);
    expect(floor.country.economy.informalityRate).toBe(informalityMin);
  });
});

describe("stepLabor — propiedades del motor", () => {
  it("no muta el país de entrada y es determinista", () => {
    const snapshot = JSON.parse(JSON.stringify(baseCountry)) as CountryRuntimeState;

    const first = stepLabor(baseCountry, 0.003, ENGINE_CONFIG);
    const second = stepLabor(baseCountry, 0.003, ENGINE_CONFIG);

    expect(baseCountry).toEqual(snapshot);
    expect(first.country).not.toBe(baseCountry);
    expect(first.country.economy).not.toBe(baseCountry.economy);
    expect(first).toEqual(second);
    expect(first.country.economy.unemploymentRate).toBe(first.unemploymentMetric.value);
    expect(first.country.economy.informalityRate).toBe(first.informalityMetric.value);
  });

  it("los drivers suman exactamente el cambio de cada métrica sin recorte", () => {
    const { unemploymentMetric, informalityMetric } = stepLabor(
      baseCountry,
      0.003,
      ENGINE_CONFIG,
    );

    for (const metric of [unemploymentMetric, informalityMetric]) {
      const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
      expect(Math.abs(sum - (metric.value - metric.previous))).toBeLessThan(1e-12);
    }
  });
});
