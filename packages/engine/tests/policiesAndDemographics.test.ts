import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { annualToMonthlyRate } from "../src/core/math";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { stepDemographics } from "../src/systems/demographics";
import { applyPolicies, POLICY_LIMITS } from "../src/systems/policies";

const colProfile = CountryProfileSchema.parse(COL);
const baseCountry = createInitialState(colProfile).country;

/** Copia profunda para comprobar que la función no muta su entrada. */
function snapshot(country: CountryRuntimeState): CountryRuntimeState {
  return JSON.parse(JSON.stringify(country)) as CountryRuntimeState;
}

function budgetTotal(country: CountryRuntimeState): number {
  return Object.values(country.fiscal.budgetPctGdp).reduce((sum, value) => sum + value, 0);
}

describe("applyPolicies", () => {
  it("aplica un cambio parcial de impuestos y reporta su delta", () => {
    const income = baseCountry.fiscal.taxRates.income;
    const { country, taxChangeDelta } = applyPolicies(baseCountry, {
      taxRates: { income: income + 0.05 },
    });

    expect(country.fiscal.taxRates.income).toBeCloseTo(income + 0.05, 12);
    expect(country.fiscal.taxRates.corporate).toBe(baseCountry.fiscal.taxRates.corporate);
    expect(taxChangeDelta).toBeCloseTo(0.05, 12);
  });

  it("reporta delta negativo al bajar impuestos", () => {
    const income = baseCountry.fiscal.taxRates.income;
    const { taxChangeDelta } = applyPolicies(baseCountry, {
      taxRates: { income: income - 0.03, consumption: 0.05 },
    });
    expect(taxChangeDelta).toBeLessThan(0);
  });

  it("acota impuestos, tasa de interés y aranceles fuera de rango sin lanzar", () => {
    const { country } = applyPolicies(baseCountry, {
      taxRates: { income: 5, corporate: -3, consumption: 0.2 },
      centralBankRate: -9,
      avgTariffRate: 4,
    });

    expect(country.fiscal.taxRates.income).toBe(POLICY_LIMITS.taxRateMax);
    expect(country.fiscal.taxRates.corporate).toBe(POLICY_LIMITS.taxRateMin);
    expect(country.economy.centralBankRate).toBe(POLICY_LIMITS.centralBankRateMin);
    expect(country.trade.avgTariffRate).toBe(POLICY_LIMITS.tariffRateMax);
  });

  it("mantiene la suma de partidas de gasto en [0.05, 0.85]", () => {
    const overspent = applyPolicies(baseCountry, {
      budgetPctGdp: { infrastructure: 0.85, defense: 0.85 },
    }).country;
    expect(budgetTotal(overspent)).toBeCloseTo(POLICY_LIMITS.budgetTotalMax, 12);

    const zeroed = applyPolicies(baseCountry, {
      budgetPctGdp: Object.fromEntries(
        Object.keys(baseCountry.fiscal.budgetPctGdp).map((key) => [key, 0]),
      ),
    }).country;
    expect(budgetTotal(zeroed)).toBeCloseTo(POLICY_LIMITS.budgetTotalMin, 12);
    expect(Object.values(zeroed.fiscal.budgetPctGdp).every((value) => value >= 0)).toBe(true);
  });

  it("escala partidas con suma positiva minúscula sin desbordar", () => {
    const tiny = Object.fromEntries(
      Object.keys(baseCountry.fiscal.budgetPctGdp).map((key) => [key, Number.MIN_VALUE]),
    );
    const { country } = applyPolicies(baseCountry, { budgetPctGdp: tiny });

    expect(Object.values(country.fiscal.budgetPctGdp).every(Number.isFinite)).toBe(true);
    expect(budgetTotal(country)).toBeCloseTo(POLICY_LIMITS.budgetTotalMin, 12);
  });

  it("sin decisiones devuelve un país equivalente y delta 0", () => {
    const { country, taxChangeDelta } = applyPolicies(baseCountry);
    expect(country).toEqual(baseCountry);
    expect(taxChangeDelta).toBe(0);
  });

  it("no muta el país de entrada", () => {
    const before = snapshot(baseCountry);
    const { country } = applyPolicies(baseCountry, {
      taxRates: { income: 0.6 },
      budgetPctGdp: { infrastructure: 0.4 },
      centralBankRate: 1.2,
      avgTariffRate: 0.5,
    });

    expect(baseCountry).toEqual(before);
    expect(country.fiscal).not.toBe(baseCountry.fiscal);
    expect(country.fiscal.budgetPctGdp).not.toBe(baseCountry.fiscal.budgetPctGdp);
    expect(country.economy).not.toBe(baseCountry.economy);
    expect(country.trade).not.toBe(baseCountry.trade);
  });

  it("es determinista con las mismas decisiones", () => {
    const decisions = { taxRates: { corporate: 0.35 }, centralBankRate: 0.4 } as const;
    expect(applyPolicies(baseCountry, decisions)).toEqual(applyPolicies(baseCountry, decisions));
  });
});

describe("stepDemographics", () => {
  const profile = colProfile;

  it("crece con la tasa mensual equivalente de la tasa anual", () => {
    const before = baseCountry.demographics.populationMillions;
    const expected = before * (1 + annualToMonthlyRate(profile.demographics.populationGrowthRate));
    const after = stepDemographics(baseCountry);
    expect(after.demographics.populationMillions).toBeCloseTo(expected, 12);
  });

  it("doce meses reproducen el crecimiento anual compuesto", () => {
    let country = baseCountry;
    for (let month = 0; month < 12; month += 1) country = stepDemographics(country);

    const expected =
      baseCountry.demographics.populationMillions * (1 + profile.demographics.populationGrowthRate);
    expect(country.demographics.populationMillions).toBeCloseTo(expected, 9);
  });

  it("decrece con crecimiento negativo y no muta la entrada", () => {
    const shrinking: CountryRuntimeState = {
      ...baseCountry,
      demographics: { ...baseCountry.demographics, populationGrowthRate: -0.02 },
    };
    const before = snapshot(shrinking);
    const after = stepDemographics(shrinking);

    expect(after.demographics.populationMillions).toBeLessThan(
      shrinking.demographics.populationMillions,
    );
    expect(shrinking).toEqual(before);
    expect(after).not.toBe(shrinking);
    expect(after.demographics).not.toBe(shrinking.demographics);
  });

  it("nunca produce población no finita, incluso con tasas extremas", () => {
    const extreme: CountryRuntimeState = {
      ...baseCountry,
      demographics: { ...baseCountry.demographics, populationGrowthRate: -5 },
    };
    expect(Number.isFinite(stepDemographics(extreme).demographics.populationMillions)).toBe(true);
  });
});
