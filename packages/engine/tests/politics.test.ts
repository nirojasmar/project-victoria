import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { monthlyInertiaToWeekly } from "../src/core/math";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { stepPolitics, type PoliticsInputs } from "../src/systems/politics";

const colProfile = CountryProfileSchema.parse(COL);
const baseCountry = createInitialState(colProfile).country;

const NEUTRAL_INPUTS: PoliticsInputs = {
  taxChangeDelta: 0,
  monthlyGdpPerCapitaGrowth: 0,
};

/** País con índices y macro en su punto neutro para aislar cada driver. */
function neutralCountry(): CountryRuntimeState {
  return {
    ...baseCountry,
    economy: { ...baseCountry.economy, inflationRate: 0.03, unemploymentRate: 0.08 },
    politics: {
      ...baseCountry.politics,
      governmentApproval: 50,
      socialStability: 50,
    },
    security: {
      ...baseCountry.security,
      securityIndex: ENGINE_CONFIG.politics.stability.neutralSecurityIndex,
    },
    // Los efectos estructurales se prueban en securityAndModifiers.test.ts;
    // el país neutro aísla los drivers macro y fiscales de este archivo.
    structuralModifiers: [],
  };
}

function withApproval(country: CountryRuntimeState, approval: number): CountryRuntimeState {
  return {
    ...country,
    politics: { ...country.politics, governmentApproval: approval },
  };
}

function withMacro(
  country: CountryRuntimeState,
  inflationRate: number,
  unemploymentRate: number,
): CountryRuntimeState {
  return {
    ...country,
    economy: { ...country.economy, inflationRate, unemploymentRate },
  };
}

function withSpending(
  country: CountryRuntimeState,
  healthAndSocial: number,
  education: number,
  adminAndJustice = country.fiscal.budgetPctGdp.adminAndJustice,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      budgetPctGdp: {
        ...country.fiscal.budgetPctGdp,
        healthAndSocial,
        education,
        adminAndJustice,
      },
    },
  };
}

function runPolitics(
  country: CountryRuntimeState,
  inputs: PoliticsInputs,
  months: number,
) {
  let result = stepPolitics(country, inputs, ENGINE_CONFIG);
  for (let month = 1; month < months; month += 1) {
    result = stepPolitics(result.country, inputs, ENGINE_CONFIG);
  }
  return result;
}

function driverDelta(metric: { drivers: { id: string; delta: number }[] }, id: string) {
  return metric.drivers.find((driver) => driver.id === id)?.delta;
}

describe("stepPolitics — aprobación ciudadana", () => {
  it("una subida abrupta de impuestos resta aprobación de inmediato y lo explica", () => {
    const country = neutralCountry();

    const baseline = stepPolitics(
      country,
      { ...NEUTRAL_INPUTS, taxChangeDelta: 0 },
      ENGINE_CONFIG,
    );
    const shocked = stepPolitics(
      country,
      { ...NEUTRAL_INPUTS, taxChangeDelta: 0.2 },
      ENGINE_CONFIG,
    );

    expect(shocked.governmentApproval.value).toBeLessThan(
      baseline.governmentApproval.value,
    );
    expect(
      baseline.governmentApproval.value - shocked.governmentApproval.value,
    ).toBeCloseTo(0.5 * 0.2 * 100, 10);
    expect(driverDelta(shocked.governmentApproval, "tax_change")).toBeCloseTo(-10, 10);
    expect(driverDelta(baseline.governmentApproval, "tax_change")).toBeUndefined();
  });

  it("la inflación solo penaliza el exceso sobre el 3%", () => {
    const country = neutralCountry();
    const below = stepPolitics(
      withMacro(country, 0.02, 0.08),
      NEUTRAL_INPUTS,
      ENGINE_CONFIG,
    );
    const above = stepPolitics(
      withMacro(country, 0.1, 0.08),
      NEUTRAL_INPUTS,
      ENGINE_CONFIG,
    );

    expect(driverDelta(below.governmentApproval, "inflation_excess")).toBeUndefined();
    expect(driverDelta(above.governmentApproval, "inflation_excess")).toBeCloseTo(
      (-0.3 * 0.07 * 100) / 48,
      10,
    );
    expect(above.governmentApproval.value).toBeLessThan(
      below.governmentApproval.value,
    );
  });

  it("un desempleo por encima del nivel estructural resta aprobación", () => {
    const country = neutralCountry();
    const structural = stepPolitics(country, NEUTRAL_INPUTS, ENGINE_CONFIG);
    const high = stepPolitics(
      withMacro(country, 0.03, 0.2),
      NEUTRAL_INPUTS,
      ENGINE_CONFIG,
    );

    expect(driverDelta(structural.governmentApproval, "unemployment_gap")).toBeUndefined();
    expect(driverDelta(high.governmentApproval, "unemployment_gap")).toBeCloseTo(
      (-0.4 * 0.12 * 100) / 48,
      10,
    );
    expect(high.governmentApproval.value).toBeLessThan(
      structural.governmentApproval.value,
    );
  });

  it("el gasto en salud y educación mejora la aprobación", () => {
    const lowSpending = withSpending(neutralCountry(), 0.02, 0.01);
    const highSpending = withSpending(neutralCountry(), 0.1, 0.06);

    const low = stepPolitics(lowSpending, NEUTRAL_INPUTS, ENGINE_CONFIG);
    const high = stepPolitics(highSpending, NEUTRAL_INPUTS, ENGINE_CONFIG);

    expect(high.governmentApproval.value).toBeGreaterThan(
      low.governmentApproval.value,
    );
    expect(
      high.governmentApproval.value - low.governmentApproval.value,
    ).toBeCloseTo((0.2 * 0.13 * 100) / 48, 10);
  });

  it("los flujos anuales aportan un cuarentaiochoavo por semana, no la tasa anual completa", () => {
    const country = withSpending(neutralCountry(), 0.1, 0.05);
    const result = stepPolitics(
      withMacro(country, 0.15, 0.14),
      NEUTRAL_INPUTS,
      ENGINE_CONFIG,
    );

    expect(driverDelta(result.governmentApproval, "inflation_excess")).toBeCloseTo(
      (-0.3 * 0.12 * 100) / 48,
      10,
    );
    expect(driverDelta(result.governmentApproval, "unemployment_gap")).toBeCloseTo(
      (-0.4 * 0.06 * 100) / 48,
      10,
    );
    expect(driverDelta(result.governmentApproval, "social_spending")).toBeCloseTo(
      (0.2 * 0.15 * 100) / 48,
      10,
    );
  });

  it("el crecimiento del PIB per cápita suma aprobación", () => {
    const country = neutralCountry();
    const stagnant = stepPolitics(country, NEUTRAL_INPUTS, ENGINE_CONFIG);
    const growing = stepPolitics(
      country,
      { ...NEUTRAL_INPUTS, monthlyGdpPerCapitaGrowth: 0.005 },
      ENGINE_CONFIG,
    );

    expect(growing.governmentApproval.value).toBeGreaterThan(
      stagnant.governmentApproval.value,
    );
    expect(driverDelta(growing.governmentApproval, "gdp_per_capita_growth")).toBeCloseTo(
      0.5 * 0.5,
      10,
    );
  });

  it("usa los overrides de inflación y desempleo en vez de los del país", () => {
    const distressed = withMacro(withSpending(neutralCountry(), 0, 0), 0.3, 0.3);
    const result = stepPolitics(
      distressed,
      { ...NEUTRAL_INPUTS, inflationRate: 0.02, unemploymentRate: 0.08 },
      ENGINE_CONFIG,
    );

    expect(driverDelta(result.governmentApproval, "inflation_excess")).toBeUndefined();
    expect(driverDelta(result.governmentApproval, "unemployment_gap")).toBeUndefined();
    expect(result.governmentApproval.value).toBe(result.governmentApproval.previous);
  });
});

describe("stepPolitics — estabilidad social", () => {
  it("la estabilidad reacciona con mayor inercia que la aprobación", () => {
    const country = withApproval(withSpending(neutralCountry(), 0, 0), 32);
    const result = stepPolitics(
      country,
      { ...NEUTRAL_INPUTS, taxChangeDelta: 0.2 },
      ENGINE_CONFIG,
    );

    const approvalChange = Math.abs(
      result.governmentApproval.value - result.governmentApproval.previous,
    );
    const stabilityChange = Math.abs(
      result.socialStability.value - result.socialStability.previous,
    );

    expect(result.governmentApproval.value).toBeLessThan(30);
    expect(result.socialStability.value).toBeLessThan(50);
    expect(stabilityChange).toBeLessThan(approvalChange);
    // Solo se aplica (1 - inercia) de la presión del mes; el déficit de
    // aprobación pesa 0.5 y el gasto público estable (admin + salud, anual)
    // aporta en doceavos.
    const adminPctPoints = country.fiscal.budgetPctGdp.adminAndJustice * 100;
    const weeklyPressureShare =
      1 - monthlyInertiaToWeekly(ENGINE_CONFIG.politics.stability.monthlyInertia);
    expect(stabilityChange).toBeCloseTo(
      weeklyPressureShare * (0.5 * 8 - (1 * adminPctPoints) / 12),
      8,
    );
  });

  it("una aprobación baja deteriora la estabilidad", () => {
    const country = withApproval(withSpending(neutralCountry(), 0, 0), 20);
    const result = stepPolitics(country, NEUTRAL_INPUTS, ENGINE_CONFIG);
    const weeklyPressureShare =
      1 - monthlyInertiaToWeekly(ENGINE_CONFIG.politics.stability.monthlyInertia);

    expect(result.socialStability.value).toBeLessThan(
      result.socialStability.previous,
    );
    expect(driverDelta(result.socialStability, "approval_shortfall")).toBeCloseTo(
      -5 * weeklyPressureShare,
      10,
    );
  });

  it("inflación y desempleo extremos deterioran la estabilidad", () => {
    const country = withMacro(neutralCountry(), 0.2, 0.2);
    const result = stepPolitics(country, NEUTRAL_INPUTS, ENGINE_CONFIG);
    const weeklyPressureShare =
      1 - monthlyInertiaToWeekly(ENGINE_CONFIG.politics.stability.monthlyInertia);

    expect(result.socialStability.value).toBeLessThan(
      result.socialStability.previous,
    );
    expect(driverDelta(result.socialStability, "inflation_pressure")).toBeCloseTo(
      -1.5 * weeklyPressureShare,
      10,
    );
    expect(driverDelta(result.socialStability, "unemployment_pressure")).toBeCloseTo(
      -2 * weeklyPressureShare,
      10,
    );
    expect(
      driverDelta(result.socialStability, "admin_and_justice_spending"),
    ).toBeUndefined();
  });

  it("con macro estable, más gasto en administración y justicia recupera la estabilidad más rápido", () => {
    const low = withSpending(neutralCountry(), 0.1405, 0.049, 0.01);
    const high = withSpending(neutralCountry(), 0.1405, 0.049, 0.1);
    const lowResult = runPolitics(low, NEUTRAL_INPUTS, 48);
    const highResult = runPolitics(high, NEUTRAL_INPUTS, 48);
    const weeklyPressureShare =
      1 - monthlyInertiaToWeekly(ENGINE_CONFIG.politics.stability.monthlyInertia);

    expect(lowResult.socialStability.value).toBeGreaterThan(50);
    expect(highResult.socialStability.value).toBeGreaterThan(
      lowResult.socialStability.value,
    );
    const highDriver = driverDelta(
      highResult.socialStability,
      "admin_and_justice_spending",
    );
    expect(highDriver).toBeCloseTo(
      (weeklyPressureShare * 1 * 100 * (0.1 + 0.1405)) / 12,
      10,
    );
  });

  it("un país con aprobación 25 y estabilidad 40 recupera estabilidad en 24 meses (96 semanas) si la macro es estable y la aprobación supera 45", () => {
    const improved = withSpending(withMacro(neutralCountry(), 0.03, 0.08), 0.3, 0.1);
    const country: CountryRuntimeState = {
      ...withApproval(improved, 25),
      politics: { ...improved.politics, governmentApproval: 25, socialStability: 40 },
    };

    const result = runPolitics(
      country,
      { taxChangeDelta: 0, monthlyGdpPerCapitaGrowth: 0.005 / 4 },
      96,
    );

    expect(result.governmentApproval.value).toBeGreaterThan(45);
    expect(result.socialStability.value).toBeGreaterThan(45);
  });

  it("los drivers suman el cambio real de la métrica", () => {
    const country = withMacro(withApproval(neutralCountry(), 27), 0.2, 0.2);
    const result = stepPolitics(
      country,
      { ...NEUTRAL_INPUTS, monthlyGdpPerCapitaGrowth: -0.004 },
      ENGINE_CONFIG,
    );

    const metrics = [result.governmentApproval, result.socialStability];
    for (const metric of metrics) {
      const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
      expect(sum).toBeCloseTo(metric.value - metric.previous, 10);
    }
  });
});

describe("stepPolitics — seguridad numérica e inmutabilidad", () => {
  it("acota ambos índices a [0, 100] ante decisiones extremas", () => {
    const collapsed = runPolitics(
      neutralCountry(),
      {
        taxChangeDelta: 0.7,
        monthlyGdpPerCapitaGrowth: -0.05,
        inflationRate: 3,
        unemploymentRate: 0.8,
      },
      240,
    );
    expect(collapsed.country.politics.governmentApproval).toBe(0);
    expect(collapsed.country.politics.socialStability).toBe(0);

    const booming = withSpending(neutralCountry(), 0.3, 0.3, 0.2);
    const recovered = runPolitics(
      booming,
      {
        taxChangeDelta: -0.7,
        monthlyGdpPerCapitaGrowth: 0.05,
        inflationRate: -0.02,
        unemploymentRate: 0,
      },
      240,
    );
    expect(recovered.country.politics.governmentApproval).toBe(100);
    expect(recovered.country.politics.socialStability).toBeGreaterThan(50);

    for (const value of [
      recovered.country.politics.governmentApproval,
      recovered.country.politics.socialStability,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });

  it("no muta el país de entrada y es determinista", () => {
    const country = neutralCountry();
    const snapshot = JSON.parse(JSON.stringify(country)) as CountryRuntimeState;
    const inputs: PoliticsInputs = {
      taxChangeDelta: 0.05,
      monthlyGdpPerCapitaGrowth: 0.002,
    };

    const first = stepPolitics(country, inputs, ENGINE_CONFIG);
    const second = stepPolitics(country, inputs, ENGINE_CONFIG);

    expect(country).toEqual(snapshot);
    expect(first).toEqual(second);
    expect(first.country).not.toBe(country);
    expect(first.country.politics).not.toBe(country.politics);
    expect(first.country.politics.governmentApproval).toBe(
      first.governmentApproval.value,
    );
    expect(first.country.politics.socialStability).toBe(
      first.socialStability.value,
    );
  });

  it("rechaza entradas no finitas", () => {
    const country = neutralCountry();

    expect(() =>
      stepPolitics(
        country,
        { taxChangeDelta: Number.NaN, monthlyGdpPerCapitaGrowth: 0 },
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
    expect(() =>
      stepPolitics(
        country,
        { taxChangeDelta: 0, monthlyGdpPerCapitaGrowth: Number.POSITIVE_INFINITY },
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
    expect(() =>
      stepPolitics(
        country,
        { ...NEUTRAL_INPUTS, inflationRate: Number.NaN },
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
    expect(() =>
      stepPolitics(
        country,
        { ...NEUTRAL_INPUTS, unemploymentRate: Number.NEGATIVE_INFINITY },
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
  });
});
