import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import MEX from "../../data/countries/MEX.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { INITIAL_GLOBAL_ENVIRONMENT, createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { stepEconomy } from "../src/systems/economy";
import { stepFiscal } from "../src/systems/fiscal";
import { stepInflation } from "../src/systems/inflation";
import { stepInfrastructure } from "../src/systems/infrastructure";
import { stepInvestmentClimate } from "../src/systems/investment";
import { stepPolitics } from "../src/systems/politics";
import { computeSecurityEquilibrium, stepSecurity } from "../src/systems/security";

const baseCountry = createInitialState(CountryProfileSchema.parse(COL)).country;
const CONFLICT_MODIFIER_ID = "structural_modifier:col_internal_conflict";

const NEUTRAL_POLITICS_INPUTS = { taxChangeDelta: 0, monthlyGdpPerCapitaGrowth: 0 };

function driverDelta(
  metric: { drivers: { id: string; delta: number }[] },
  id: string,
): number | undefined {
  return metric.drivers.find((driver) => driver.id === id)?.delta;
}

function withSecuritySpending(
  country: CountryRuntimeState,
  extra: { defense: number; adminAndJustice: number; education: number },
): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      budgetPctGdp: {
        ...country.fiscal.budgetPctGdp,
        defense: country.fiscal.budgetPctGdp.defense + extra.defense,
        adminAndJustice: country.fiscal.budgetPctGdp.adminAndJustice + extra.adminAndJustice,
        education: country.fiscal.budgetPctGdp.education + extra.education,
      },
    },
  };
}

function runSecurity(country: CountryRuntimeState, weeks: number) {
  let result = stepSecurity(country, ENGINE_CONFIG);
  for (let week = 1; week < weeks; week += 1) {
    result = stepSecurity(result.country, ENGINE_CONFIG);
  }
  return result;
}

function withoutModifiers(country: CountryRuntimeState): CountryRuntimeState {
  return { ...country, structuralModifiers: [] };
}

describe("stepSecurity", () => {
  it("el gasto sostenido en defensa, justicia y educación eleva el índice y se traza", () => {
    const lowStressBase = {
      ...baseCountry,
      economy: { ...baseCountry.economy, unemploymentRate: 0.1, inflationRate: 0.04 },
    };
    const baseline = runSecurity(lowStressBase, 24);
    const invested = runSecurity(
      withSecuritySpending(lowStressBase, {
        defense: 0.02,
        adminAndJustice: 0.02,
        education: 0.02,
      }),
      24,
    );

    expect(invested.country.security.securityIndex).toBeGreaterThan(
      lowStressBase.security.securityIndex,
    );
    expect(invested.country.security.securityIndex).toBeGreaterThan(
      baseline.country.security.securityIndex,
    );
    expect(driverDelta(invested.securityMetric, "security_spending") ?? 0).toBeGreaterThan(0);
    expect(invested.securityMetric.value).toBe(
      invested.country.security.securityIndex,
    );
  });

  it("en Colombia, +5 pp de defensa y +2 pp de justicia elevan el índice y reducen el conflicto", () => {
    const stabilizedMacro = {
      ...baseCountry,
      economy: { ...baseCountry.economy, unemploymentRate: 0.12, inflationRate: 0.04 },
    };
    const baseline = runSecurity(stabilizedMacro, 24);
    const policyCountry = withSecuritySpending(stabilizedMacro, {
      defense: 0.05,
      adminAndJustice: 0.02,
      education: 0,
    });
    const invested = runSecurity(policyCountry, 24);

    expect(invested.country.security.securityIndex).toBeGreaterThan(
      baseline.country.security.securityIndex + 5,
    );
    expect(invested.country.security.securityIndex).toBeGreaterThan(45);
    const firstTarget = stepSecurity(policyCountry, ENGINE_CONFIG).equilibriumTarget;
    expect(firstTarget).toBe(computeSecurityEquilibrium(policyCountry, ENGINE_CONFIG));
    expect(firstTarget).toBeGreaterThan(
      computeSecurityEquilibrium(stabilizedMacro, ENGINE_CONFIG),
    );
    expect(invested.country.security.internalConflictSeverity).toBeLessThan(
      stabilizedMacro.security.internalConflictSeverity,
    );
    expect(invested.country.security.internalConflictSeverity).toBeLessThan(
      baseline.country.security.internalConflictSeverity,
    );
  });

  it("expone el equilibrio y aplica rendimientos decrecientes sin saturación prematura", () => {
    const peaceful: CountryRuntimeState = {
      ...baseCountry,
      security: { ...baseCountry.security, internalConflictSeverity: 0 },
    };
    const equilibrium = computeSecurityEquilibrium(peaceful, ENGINE_CONFIG);
    const converged = runSecurity(peaceful, 400);

    expect(converged.securityMetric.value).toBeCloseTo(equilibrium, 6);
    expect(converged.equilibriumTarget).toBeCloseTo(equilibrium, 10);

    const equilibriumWith = (defense: number) =>
      computeSecurityEquilibrium(
        withSecuritySpending(peaceful, { defense, adminAndJustice: 0, education: 0 }),
        ENGINE_CONFIG,
      );
    const plus5 = equilibriumWith(0.05);
    const plus10 = equilibriumWith(0.1);
    const plus15 = equilibriumWith(0.15);
    const plus20 = equilibriumWith(0.2);

    expect(plus5).toBeGreaterThan(equilibrium);
    expect(plus10).toBeGreaterThan(plus5);
    expect(plus10 - plus5).toBeLessThan(plus5 - equilibrium);
    // El clamp anterior igualaba ambos escenarios al 20 % del PIB.
    expect(plus20).toBeGreaterThan(plus15);
    expect(plus15).toBeGreaterThan(plus10);
  });

  it("desempleo, informalidad, inflación y conflicto interno deterioran el índice", () => {
    const distressed: CountryRuntimeState = {
      ...baseCountry,
      economy: {
        ...baseCountry.economy,
        unemploymentRate: 0.4,
        informalityRate: 0.9,
        inflationRate: 0.5,
      },
      security: { ...baseCountry.security, internalConflictSeverity: 1 },
    };
    const baseline = runSecurity(baseCountry, 12);
    const result = runSecurity(distressed, 12);

    expect(result.country.security.securityIndex).toBeLessThan(
      baseline.country.security.securityIndex,
    );
    for (const id of ["unemployment", "informality", "inflation", "internal_conflict"]) {
      expect(driverDelta(result.securityMetric, id) ?? 0, id).toBeLessThan(0);
    }
  });

  it("no muta la entrada, es determinista y acota el índice con seguridad numérica", () => {
    const snapshot = JSON.parse(JSON.stringify(baseCountry)) as CountryRuntimeState;
    const first = stepSecurity(baseCountry, ENGINE_CONFIG);
    const second = stepSecurity(baseCountry, ENGINE_CONFIG);

    expect(baseCountry).toEqual(snapshot);
    expect(first.country).not.toBe(baseCountry);
    expect(first).toEqual(second);
    expect(first.country.security).not.toBe(baseCountry.security);

    const ceiling: CountryRuntimeState = {
      ...withSecuritySpending(baseCountry, {
        defense: 0.3,
        adminAndJustice: 0.3,
        education: 0.3,
      }),
      security: { securityIndex: 100, internalConflictSeverity: 0 },
      structuralModifiers: [],
    };
    const floor: CountryRuntimeState = {
      ...baseCountry,
      fiscal: {
        ...baseCountry.fiscal,
        budgetPctGdp: {
          ...baseCountry.fiscal.budgetPctGdp,
          defense: 0,
          adminAndJustice: 0,
          education: 0,
        },
      },
      economy: { ...baseCountry.economy, unemploymentRate: 1, informalityRate: 1, inflationRate: 3 },
      security: { securityIndex: 0, internalConflictSeverity: 1 },
    };

    expect(stepSecurity(ceiling, ENGINE_CONFIG).country.security.securityIndex).toBeLessThanOrEqual(
      ENGINE_CONFIG.security.maxIndex,
    );
    expect(stepSecurity(floor, ENGINE_CONFIG).country.security.securityIndex).toBeGreaterThanOrEqual(
      ENGINE_CONFIG.security.minIndex,
    );

    const broken: CountryRuntimeState = {
      ...baseCountry,
      security: { ...baseCountry.security, securityIndex: Number.NaN },
    };
    expect(() => stepSecurity(broken, ENGINE_CONFIG)).toThrow(RangeError);
  });

  it("reduce el conflicto con seguridad sostenida y no lo regala sin inversión", () => {
    const baseline = runSecurity(baseCountry, 192);
    expect(baseline.country.security.securityIndex).toBeLessThan(55);
    expect(baseline.country.security.internalConflictSeverity).toBeGreaterThanOrEqual(0.65);

    const plan: CountryRuntimeState = {
      ...withSecuritySpending(baseCountry, {
        defense: 0.02,
        adminAndJustice: 0.03,
        education: 0.02,
      }),
      economy: {
        ...baseCountry.economy,
        unemploymentRate: 0.09,
        informalityRate: 0.45,
        inflationRate: 0.03,
      },
      politics: { ...baseCountry.politics, socialStability: 62 },
    };
    const recovered = runSecurity(plan, 192);

    expect(recovered.country.security.securityIndex).toBeGreaterThanOrEqual(72);
    expect(recovered.country.security.internalConflictSeverity).toBeLessThan(0.65);
  });

  it("recrudece el conflicto si la seguridad cae bajo el umbral crítico", () => {
    const collapsing: CountryRuntimeState = {
      ...baseCountry,
      fiscal: {
        ...baseCountry.fiscal,
        budgetPctGdp: {
          ...baseCountry.fiscal.budgetPctGdp,
          defense: 0,
          adminAndJustice: 0,
          education: 0,
        },
      },
      economy: {
        ...baseCountry.economy,
        unemploymentRate: 1,
        informalityRate: 1,
        inflationRate: 3,
      },
      politics: { ...baseCountry.politics, socialStability: 0 },
      security: { securityIndex: 20, internalConflictSeverity: 0.5 },
      structuralModifiers: [],
    };
    const result = runSecurity(collapsing, 12);

    expect(result.country.security.securityIndex).toBeLessThan(35);
    expect(result.country.security.internalConflictSeverity).toBeGreaterThan(0.5);
  });

  it("mantiene el conflicto en 0 en países sin conflicto incluso bajo estrés", () => {
    const peaceful: CountryRuntimeState = {
      ...baseCountry,
      fiscal: {
        ...baseCountry.fiscal,
        budgetPctGdp: {
          ...baseCountry.fiscal.budgetPctGdp,
          defense: 0,
          adminAndJustice: 0,
          education: 0,
        },
      },
      economy: {
        ...baseCountry.economy,
        unemploymentRate: 0.4,
        informalityRate: 0.8,
        inflationRate: 0.5,
      },
      politics: { ...baseCountry.politics, socialStability: 10 },
      security: { securityIndex: 20, internalConflictSeverity: 0 },
      structuralModifiers: [],
    };
    const result = runSecurity(peaceful, 24);

    expect(result.country.security.securityIndex).toBeLessThan(35);
    expect(result.country.security.internalConflictSeverity).toBe(0);
  });

  it("MEX alcanza securityIndex >= 65 y conflicto <= 0.1 con política sostenida", () => {
    const mexCountry = createInitialState(CountryProfileSchema.parse(MEX)).country;
    const plan: CountryRuntimeState = {
      ...withSecuritySpending(mexCountry, {
        defense: 0.01,
        adminAndJustice: 0.02,
        education: 0.01,
      }),
      economy: {
        ...mexCountry.economy,
        inflationRate: 0.04,
        informalityRate: 0.48,
      },
      politics: { ...mexCountry.politics, socialStability: 55 },
    };
    const result = runSecurity(plan, 192);

    expect(result.country.security.securityIndex).toBeGreaterThanOrEqual(65);
    expect(result.country.security.internalConflictSeverity).toBeLessThanOrEqual(0.1);
  });
});

describe("modificadores estructurales", () => {
  const infraWith = stepInfrastructure(baseCountry, ENGINE_CONFIG);
  const infraWithout = stepInfrastructure(withoutModifiers(baseCountry), ENGINE_CONFIG);
  const investmentWith = stepInvestmentClimate(baseCountry, infraWith, ENGINE_CONFIG);
  const investmentWithout = stepInvestmentClimate(
    withoutModifiers(baseCountry),
    infraWithout,
    ENGINE_CONFIG,
  );
  const economyWith = stepEconomy(
    baseCountry,
    INITIAL_GLOBAL_ENVIRONMENT,
    infraWith,
    investmentWith.metric,
    ENGINE_CONFIG,
  );
  const economyWithout = stepEconomy(
    withoutModifiers(baseCountry),
    INITIAL_GLOBAL_ENVIRONMENT,
    infraWithout,
    investmentWithout.metric,
    ENGINE_CONFIG,
  );
  const politicsWith = stepPolitics(baseCountry, NEUTRAL_POLITICS_INPUTS, ENGINE_CONFIG);
  const politicsWithout = stepPolitics(
    withoutModifiers(baseCountry),
    NEUTRAL_POLITICS_INPUTS,
    ENGINE_CONFIG,
  );
  const fiscalWith = stepFiscal(
    baseCountry,
    INITIAL_GLOBAL_ENVIRONMENT,
    { tariffRevenueMonthly: 0 },
    ENGINE_CONFIG,
  );
  const fiscalWithout = stepFiscal(
    withoutModifiers(baseCountry),
    INITIAL_GLOBAL_ENVIRONMENT,
    { tariffRevenueMonthly: 0 },
    ENGINE_CONFIG,
  );
  const securityWith = stepSecurity(baseCountry, ENGINE_CONFIG);
  const securityWithout = stepSecurity(withoutModifiers(baseCountry), ENGINE_CONFIG);

  it("el conflicto de COL aparece como driver negativo en todos los sistemas afectados", () => {
    expect(driverDelta(investmentWith.metric, CONFLICT_MODIFIER_ID) ?? 0).toBeLessThan(0);
    expect(driverDelta(economyWith.gdpMetric, CONFLICT_MODIFIER_ID) ?? 0).toBeLessThan(0);
    expect(driverDelta(politicsWith.socialStability, CONFLICT_MODIFIER_ID) ?? 0).toBeLessThan(0);
    expect(driverDelta(fiscalWith.fiscalBalanceMetric, CONFLICT_MODIFIER_ID) ?? 0).toBeLessThan(0);
    expect(driverDelta(infraWith.metrics.transport, CONFLICT_MODIFIER_ID) ?? 0).toBeLessThan(0);
    expect(driverDelta(securityWith.securityMetric, CONFLICT_MODIFIER_ID) ?? 0).toBeLessThan(0);
  });

  it("al remover el modificador desaparecen sus drivers y las métricas mejoran", () => {
    for (const metric of [
      investmentWithout.metric,
      economyWithout.gdpMetric,
      politicsWithout.socialStability,
      fiscalWithout.fiscalBalanceMetric,
      infraWithout.metrics.transport,
      securityWithout.securityMetric,
    ]) {
      expect(driverDelta(metric, CONFLICT_MODIFIER_ID), metric.value.toString()).toBeUndefined();
    }

    expect(investmentWithout.metric.value).toBeGreaterThan(investmentWith.metric.value);
    expect(economyWithout.gdpMetric.value).toBeGreaterThan(economyWith.gdpMetric.value);
    expect(politicsWithout.socialStability.value).toBeGreaterThan(
      politicsWith.socialStability.value,
    );
    expect(fiscalWithout.fiscalBalanceMetric.value).toBeGreaterThan(
      fiscalWith.fiscalBalanceMetric.value,
    );
    expect(infraWithout.metrics.transport.value).toBeGreaterThan(
      infraWith.metrics.transport.value,
    );
    expect(securityWithout.securityMetric.value).toBeGreaterThan(
      securityWith.securityMetric.value,
    );
  });

  it("la inflación estructural de un modificador se traza y al removerla baja la inflación", () => {
    const baseArg = createInitialState(CountryProfileSchema.parse(ARG)).country;
    const argCountry: CountryRuntimeState = {
      ...baseArg,
      structuralModifiers: [
        {
          id: "arg_fx_controls",
          name: "Controles de cambio",
          description: "Presión inflacionaria estructural.",
          severity: 0.55,
          effects: { inflationAnnual: 0.03 },
          isRemovable: true,
        },
      ],
    };
    const inputs = {
      monthlyGdpGrowth: 0.005,
      energyBottleneck: 0.1,
      globalOilPriceIndex: 100,
      exchangeRateDelta: 0,
    };
    const modifierId = "structural_modifier:arg_fx_controls";

    const withModifier = stepInflation(argCountry, inputs, ENGINE_CONFIG);
    const without = stepInflation(withoutModifiers(argCountry), inputs, ENGINE_CONFIG);

    expect(driverDelta(withModifier.inflationMetric, modifierId) ?? 0).toBeGreaterThan(0);
    expect(driverDelta(without.inflationMetric, modifierId)).toBeUndefined();
    expect(without.inflationMetric.value).toBeLessThan(withModifier.inflationMetric.value);
  });
});

describe("integración de securityIndex", () => {
  it("el clima de inversión, el PIB y la estabilidad trazan el índice de seguridad", () => {
    const lowSecurity: CountryRuntimeState = {
      ...withoutModifiers(baseCountry),
      security: { securityIndex: 20, internalConflictSeverity: 0 },
    };
    const highSecurity: CountryRuntimeState = {
      ...withoutModifiers(baseCountry),
      security: { securityIndex: 100, internalConflictSeverity: 0 },
    };
    const infraLow = stepInfrastructure(lowSecurity, ENGINE_CONFIG);
    const infraHigh = stepInfrastructure(highSecurity, ENGINE_CONFIG);

    const investmentLow = stepInvestmentClimate(lowSecurity, infraLow, ENGINE_CONFIG);
    const investmentHigh = stepInvestmentClimate(highSecurity, infraHigh, ENGINE_CONFIG);
    expect(driverDelta(investmentLow.metric, "security_index") ?? 0).toBeLessThan(0);
    expect(driverDelta(investmentHigh.metric, "security_index") ?? 0).toBeGreaterThan(0);
    expect(investmentHigh.metric.value).toBeGreaterThan(investmentLow.metric.value);

    const economyLow = stepEconomy(
      lowSecurity,
      INITIAL_GLOBAL_ENVIRONMENT,
      infraLow,
      investmentLow.metric,
      ENGINE_CONFIG,
    );
    const economyHigh = stepEconomy(
      highSecurity,
      INITIAL_GLOBAL_ENVIRONMENT,
      infraHigh,
      investmentHigh.metric,
      ENGINE_CONFIG,
    );
    expect(driverDelta(economyLow.gdpMetric, "security_index") ?? 0).toBeLessThan(0);
    expect(driverDelta(economyHigh.gdpMetric, "security_index") ?? 0).toBeGreaterThan(0);
    expect(economyHigh.gdpMetric.value).toBeGreaterThan(economyLow.gdpMetric.value);

    const politicsLow = stepPolitics(lowSecurity, NEUTRAL_POLITICS_INPUTS, ENGINE_CONFIG);
    const politicsHigh = stepPolitics(highSecurity, NEUTRAL_POLITICS_INPUTS, ENGINE_CONFIG);
    expect(driverDelta(politicsLow.socialStability, "security_index") ?? 0).toBeLessThan(0);
    expect(driverDelta(politicsHigh.socialStability, "security_index") ?? 0).toBeGreaterThan(0);
    expect(politicsHigh.socialStability.value).toBeGreaterThan(
      politicsLow.socialStability.value,
    );
  });
});
