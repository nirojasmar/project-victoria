import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import {
  stepInfrastructure,
  type InfrastructureId,
  type InfrastructureStepResult,
} from "../src/systems/infrastructure";
import { stepInvestmentClimate, computeInvestmentClimatePillars, computeInvestmentClimateTarget } from "../src/systems/investment";

const INFRASTRUCTURE_IDS: readonly InfrastructureId[] = ["energy", "transport", "telecom"];

const colProfile = CountryProfileSchema.parse(COL);
const usaProfile = CountryProfileSchema.parse(USA);
const baseCountry = createInitialState(colProfile).country;

/** Copia el país con otro gasto en infraestructura (% del PIB, anual). */
function withInfrastructureSpending(
  country: CountryRuntimeState,
  infrastructure: number,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      budgetPctGdp: { ...country.fiscal.budgetPctGdp, infrastructure },
    },
  };
}

/** Corre el paso de infraestructura durante `months` ticks. */
function runInfrastructure(
  country: CountryRuntimeState,
  months: number,
): InfrastructureStepResult {
  let result = stepInfrastructure(country, ENGINE_CONFIG);
  for (let month = 1; month < months; month += 1) {
    result = stepInfrastructure(result.country, ENGINE_CONFIG);
  }
  return result;
}

describe("stepInfrastructure", () => {
  it("con gasto en infraestructura en 0, los tres índices decaen cada mes", () => {
    const noSpending: CountryRuntimeState = {
      ...withInfrastructureSpending(baseCountry, 0),
      structuralModifiers: [],
    };
    let result = stepInfrastructure(noSpending, ENGINE_CONFIG);
    const firstValues = INFRASTRUCTURE_IDS.map((id) => result.metrics[id].value);

    for (const id of INFRASTRUCTURE_IDS) {
      const metric = result.metrics[id];
      expect(metric.value).toBeLessThan(metric.previous);
      expect(metric.drivers.map((driver) => driver.id)).toEqual(["depreciation"]);
    }

    result = stepInfrastructure(result.country, ENGINE_CONFIG);
    INFRASTRUCTURE_IDS.forEach((id, index) => {
      expect(result.metrics[id].value).toBeLessThan(firstValues[index] ?? Number.NEGATIVE_INFINITY);
    });
  });

  it("más gasto público deja la infraestructura en mejor nivel", () => {
    const idle = runInfrastructure(withInfrastructureSpending(baseCountry, 0), 36);
    const invested = runInfrastructure(withInfrastructureSpending(baseCountry, 0.06), 36);

    for (const id of INFRASTRUCTURE_IDS) {
      expect(invested.country.infrastructure[id]).toBeGreaterThan(
        idle.country.infrastructure[id],
      );
    }
  });

  it("refleja la inversión pública como driver positivo y la depreciación como negativa", () => {
    const { metrics } = runInfrastructure(withInfrastructureSpending(baseCountry, 0.06), 1);

    for (const id of INFRASTRUCTURE_IDS) {
      const drivers = metrics[id].drivers;
      const depreciation = drivers.find((driver) => driver.id === "depreciation");
      const investment = drivers.find((driver) => driver.id === "public_investment");

      expect(depreciation?.delta).toBeLessThan(0);
      expect(investment?.delta).toBeGreaterThan(0);
    }
  });

  it("mantiene los índices en [0, 100] con gasto extremo", () => {
    const result = runInfrastructure(withInfrastructureSpending(baseCountry, 0.85), 240);

    for (const id of INFRASTRUCTURE_IDS) {
      const value = result.country.infrastructure[id];
      expect(Number.isFinite(value), id).toBe(true);
      expect(value).toBeGreaterThanOrEqual(ENGINE_CONFIG.infrastructure.minIndex);
      expect(value).toBeLessThanOrEqual(ENGINE_CONFIG.infrastructure.maxIndex);
    }
  });

  it("no muta el país de entrada y es determinista", () => {
    const snapshot = JSON.parse(JSON.stringify(baseCountry)) as CountryRuntimeState;

    const first = stepInfrastructure(baseCountry, ENGINE_CONFIG);
    const second = stepInfrastructure(baseCountry, ENGINE_CONFIG);

    expect(baseCountry).toEqual(snapshot);
    expect(first.country).not.toBe(baseCountry);
    expect(first).toEqual(second);
    expect(first.metrics.energy.value).toBe(
      first.country.infrastructure.energy,
    );
  });

  it("marca cuello de botella sólo cuando el índice cae bajo el umbral", () => {
    const saturated: CountryRuntimeState = {
      ...baseCountry,
      infrastructure: { energy: 10, transport: 20, telecom: 90 },
    };
    const { bottlenecks } = stepInfrastructure(saturated, ENGINE_CONFIG);

    expect(bottlenecks.energy).toBeGreaterThan(0.5);
    expect(bottlenecks.logistics).toBeGreaterThan(0.5);

    const healthy: CountryRuntimeState = {
      ...baseCountry,
      infrastructure: { energy: 90, transport: 90, telecom: 90 },
    };
    expect(stepInfrastructure(healthy, ENGINE_CONFIG).bottlenecks).toEqual({
      energy: 0,
      logistics: 0,
    });
  });
});

describe("stepInvestmentClimate", () => {
  it("subir el impuesto corporativo reduce el clima de inversión y lo explica en drivers", () => {
    const infraResult = stepInfrastructure(baseCountry, ENGINE_CONFIG);
    const baseline = stepInvestmentClimate(baseCountry, infraResult, ENGINE_CONFIG);

    const highTax: CountryRuntimeState = {
      ...baseCountry,
      fiscal: {
        ...baseCountry.fiscal,
        taxRates: { ...baseCountry.fiscal.taxRates, corporate: 0.5 },
      },
    };
    const taxed = stepInvestmentClimate(highTax, infraResult, ENGINE_CONFIG);

    expect(taxed.metric.value).toBeLessThan(baseline.metric.value);

    const corporateDriver = taxed.metric.drivers.find((driver) => driver.id === "corporate_tax");
    expect(corporateDriver).toBeDefined();
    expect(corporateDriver?.delta ?? 0).toBeLessThan(0);
  });

  it("los drivers suman exactamente el cambio cuando no hay recorte", () => {
    const infraResult = stepInfrastructure(baseCountry, ENGINE_CONFIG);
    const { metric } = stepInvestmentClimate(baseCountry, infraResult, ENGINE_CONFIG);

    const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
    expect(metric.value).toBeGreaterThan(ENGINE_CONFIG.investmentClimate.minIndex);
    expect(metric.value).toBeLessThan(ENGINE_CONFIG.investmentClimate.maxIndex);
    expect(Math.abs(sum - (metric.value - metric.previous))).toBeLessThan(1e-9);
  });

  it("converge con inercia: cada mes mueve menos y nunca salta al objetivo", () => {
    let country = baseCountry;
    let previousChange = Number.POSITIVE_INFINITY;

    for (let month = 0; month < 24; month += 1) {
      const infraResult = stepInfrastructure(country, ENGINE_CONFIG);
      const { metric } = stepInvestmentClimate(country, infraResult, ENGINE_CONFIG);
      const change = Math.abs(metric.value - metric.previous);

      expect(change).toBeLessThanOrEqual(ENGINE_CONFIG.investmentClimate.monthlyInertia * 100);
      expect(change).toBeLessThan(previousChange + 1e-12);
      previousChange = change;
      country = { ...country, investmentClimate: metric.value };
    }

    expect(previousChange).toBeLessThan(1e-3);
    expect(country.investmentClimate).toBeGreaterThanOrEqual(ENGINE_CONFIG.investmentClimate.minIndex);
    expect(country.investmentClimate).toBeLessThanOrEqual(ENGINE_CONFIG.investmentClimate.maxIndex);
  });

  it("acota el clima de inversión a [0, 100] con perfiles extremos", () => {
    const extreme = (profile: CountryProfile, overrides: Partial<CountryRuntimeState>): CountryRuntimeState => ({
      ...createInitialState(profile).country,
      ...overrides,
    });

    const floorCountry = extreme(usaProfile, {
      investmentClimate: 0,
      infrastructure: { energy: 0, transport: 0, telecom: 0 },
      fiscal: {
        ...createInitialState(usaProfile).country.fiscal,
        creditRatingScore: ENGINE_CONFIG.fiscal.worstCreditRatingScore,
        bondYield10y: 3,
        taxRates: { income: 0.7, corporate: 1, consumption: 0.7 },
        budgetPctGdp: {
          infrastructure: 0,
          education: 0,
          healthAndSocial: 0,
          researchAndDev: 0,
          defense: 0,
          adminAndJustice: 0,
        },
      },
      politics: { ...createInitialState(usaProfile).country.politics, socialStability: 0 },
      security: { securityIndex: ENGINE_CONFIG.investmentClimate.neutralSecurityIndex, internalConflictSeverity: 0 },
      structuralModifiers: [],
    });
    const floorResult = stepInvestmentClimate(
      floorCountry,
      stepInfrastructure(floorCountry, ENGINE_CONFIG),
      ENGINE_CONFIG,
    );
    expect(floorResult.metric.value).toBe(ENGINE_CONFIG.investmentClimate.minIndex);

    const ceilingCountry = extreme(usaProfile, {
      investmentClimate: 100,
      infrastructure: { energy: 100, transport: 100, telecom: 100 },
      fiscal: {
        ...createInitialState(usaProfile).country.fiscal,
        creditRatingScore: ENGINE_CONFIG.fiscal.bestCreditRatingScore,
        bondYield10y: 0,
        taxRates: { income: 0, corporate: 0, consumption: 0 },
        budgetPctGdp: {
          infrastructure: 0.85,
          education: 0.5,
          healthAndSocial: 0,
          researchAndDev: 0.5,
          defense: 0,
          adminAndJustice: 0,
        },
      },
      politics: { ...createInitialState(usaProfile).country.politics, socialStability: 100 },
      security: { securityIndex: ENGINE_CONFIG.investmentClimate.neutralSecurityIndex, internalConflictSeverity: 0 },
      structuralModifiers: [],
    });
    const ceilingResult = stepInvestmentClimate(
      ceilingCountry,
      stepInfrastructure(ceilingCountry, ENGINE_CONFIG),
      ENGINE_CONFIG,
    );
    expect(ceilingResult.metric.value).toBe(ENGINE_CONFIG.investmentClimate.maxIndex);
  });

  it("no muta el país de entrada y es determinista", () => {
    const snapshot = JSON.parse(JSON.stringify(baseCountry)) as CountryRuntimeState;
    const infraResult = stepInfrastructure(baseCountry, ENGINE_CONFIG);

    const first = stepInvestmentClimate(baseCountry, infraResult, ENGINE_CONFIG);
    const second = stepInvestmentClimate(baseCountry, infraResult, ENGINE_CONFIG);

    expect(baseCountry).toEqual(snapshot);
    expect(first.country).not.toBe(baseCountry);
    expect(first).toEqual(second);
    expect(first.country.investmentClimate).toBe(first.metric.value);
  });
});

describe("computeInvestmentClimatePillars", () => {
  // El ajuste estructural (seguridad + modificadores) se prueba aparte; aquí se
  // aísla la suma ponderada de los cinco pilares.
  const neutralCountry: CountryRuntimeState = {
    ...baseCountry,
    security: {
      ...baseCountry.security,
      securityIndex: ENGINE_CONFIG.investmentClimate.neutralSecurityIndex,
    },
    structuralModifiers: [],
  };
  const pillars = computeInvestmentClimatePillars(neutralCountry);
  const infrastructureAverage =
    (baseCountry.infrastructure.energy +
      baseCountry.infrastructure.transport +
      baseCountry.infrastructure.telecom) /
    3;

  it("normaliza los cinco pilares al rango [0, 100]", () => {
    expect(Object.keys(pillars).sort()).toEqual(
      ["corporateTax", "countryRisk", "educationAndRd", "infrastructure", "socialStability"],
    );
    for (const value of Object.values(pillars)) {
      expect(value).toBeGreaterThanOrEqual(ENGINE_CONFIG.investmentClimate.minIndex);
      expect(value).toBeLessThanOrEqual(ENGINE_CONFIG.investmentClimate.maxIndex);
    }
  });

  it("su suma ponderada coincide con computeInvestmentClimateTarget", () => {
    const { weights } = ENGINE_CONFIG.investmentClimate;
    const weighted =
      weights.socialStability * pillars.socialStability +
      weights.infrastructure * pillars.infrastructure +
      weights.corporateTax * pillars.corporateTax +
      weights.countryRisk * pillars.countryRisk +
      weights.educationAndRd * pillars.educationAndRd;

    expect(
      computeInvestmentClimateTarget(neutralCountry, infrastructureAverage, ENGINE_CONFIG),
    ).toBeCloseTo(weighted, 10);
  });

  it("un impuesto corporativo más alto reduce el pilar y más educación/I+D lo aumenta", () => {
    const higherCorporateTax: CountryRuntimeState = {
      ...baseCountry,
      fiscal: {
        ...baseCountry.fiscal,
        taxRates: {
          ...baseCountry.fiscal.taxRates,
          corporate: baseCountry.fiscal.taxRates.corporate + 0.1,
        },
      },
    };
    const moreEducation: CountryRuntimeState = {
      ...baseCountry,
      fiscal: {
        ...baseCountry.fiscal,
        budgetPctGdp: {
          ...baseCountry.fiscal.budgetPctGdp,
          education: baseCountry.fiscal.budgetPctGdp.education + 0.05,
          researchAndDev: baseCountry.fiscal.budgetPctGdp.researchAndDev + 0.02,
        },
      },
    };

    expect(computeInvestmentClimatePillars(higherCorporateTax).corporateTax).toBeLessThan(
      pillars.corporateTax,
    );
    expect(computeInvestmentClimatePillars(moreEducation).educationAndRd).toBeGreaterThan(
      pillars.educationAndRd,
    );
  });

  it("no muta el país de entrada y es determinista", () => {
    const snapshot = JSON.parse(JSON.stringify(baseCountry)) as CountryRuntimeState;

    const first = computeInvestmentClimatePillars(baseCountry);
    const second = computeInvestmentClimatePillars(baseCountry);

    expect(baseCountry).toEqual(snapshot);
    expect(first).toEqual(second);
  });
});
