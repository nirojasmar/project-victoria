import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import USA from "../../data/countries/USA.json";
import { createInitialState } from "../src/core/initState";
import { createRng } from "../src/core/rng";
import { runSimulation, type PolicyProvider } from "../src/core/runner";
import { step } from "../src/core/step";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { PolicyDecisions, SectorId } from "../src/schema/simulationState";

const colProfile = CountryProfileSchema.parse(COL);
const usaProfile = CountryProfileSchema.parse(USA);

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

const MAX_TAXES: PolicyDecisions = {
  taxRates: { income: 0.7, corporate: 0.7, consumption: 0.7 },
};

const ZERO_TAXES: PolicyDecisions = {
  taxRates: { income: 0, corporate: 0, consumption: 0 },
};

const MAX_SPENDING: PolicyDecisions = {
  budgetPctGdp: {
    infrastructure: 0.85,
    education: 0.85,
    healthAndSocial: 0.85,
    researchAndDev: 0.85,
    defense: 0.85,
    adminAndJustice: 0.85,
  },
};

/** Falla con la ruta exacta del primer número no finito encontrado. */
function assertAllFinite(value: unknown, path: string): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} = ${value}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertAllFinite(item, `${path}[${index}]`));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      assertAllFinite(item, `${path}.${key}`);
    }
  }
}

/** Corre `months` ticks con las mismas decisiones y valida estado e informe. */
function runWithDecisions(
  profile: CountryProfile,
  decisions: PolicyDecisions,
  months = 120,
) {
  const rng = createRng(`stress-${profile.id}`);
  let state = createInitialState(profile);

  for (let tick = 0; tick < months; tick += 1) {
    const result = step(state, decisions, rng);
    const label = `${profile.id}.tick${result.state.tick}`;
    assertAllFinite(result.state, `${label}.state`);
    assertAllFinite(result.report, `${label}.report`);
    state = result.state;
  }

  return state;
}

/** Comprueba las invariantes básicas de un estado final estresado. */
function expectSaneState(state: ReturnType<typeof createInitialState>): void {
  const { country } = state;

  expect(country.economy.gdpBillionsUsd).toBeGreaterThan(0);
  expect(country.demographics.populationMillions).toBeGreaterThan(0);
  expect(country.fiscal.debtBillionsUsd).toBeGreaterThanOrEqual(0);
  expect(country.fiscal.reservesBillionsUsd).toBeGreaterThanOrEqual(0);

  const shareSum = SECTOR_IDS.reduce(
    (sum, id) => sum + country.economy.sectors[id],
    0,
  );
  expect(Math.abs(shareSum - 1)).toBeLessThanOrEqual(1e-4);

  const indexed = [
    country.infrastructure.energy,
    country.infrastructure.transport,
    country.infrastructure.telecom,
    country.investmentClimate,
    country.politics.governmentApproval,
    country.politics.socialStability,
  ];
  for (const value of indexed) {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(100);
  }
}

function constantPolicy(decisions: PolicyDecisions): PolicyProvider {
  return () => decisions;
}

describe("estrés extremo a 120 meses", () => {
  const profiles: readonly CountryProfile[] = [colProfile, usaProfile];
  const scenarios: ReadonlyArray<{ name: string; decisions: PolicyDecisions }> = [
    { name: "impuestos al máximo (0.70)", decisions: MAX_TAXES },
    { name: "impuestos en 0", decisions: ZERO_TAXES },
    { name: "gasto público al máximo con déficit extremo", decisions: MAX_SPENDING },
    { name: "tasa de interés en 0%", decisions: { centralBankRate: 0 } },
    { name: "tasa de interés en 50%", decisions: { centralBankRate: 0.5 } },
  ];

  for (const profile of profiles) {
    for (const scenario of scenarios) {
      it(`${profile.id} sobrevive a ${scenario.name}`, () => {
        const finalState = runWithDecisions(profile, scenario.decisions);
        expect(finalState.tick).toBe(120);
        expectSaneState(finalState);
      });
    }
  }
});

describe("causalidad direccional", () => {
  it("subir la tasa del banco central 5 p.p. reduce la inflación a 24 meses", () => {
    const seed = "causality-rate";
    const unchanged = runSimulation(colProfile, { months: 24, seed });
    const tighter = runSimulation(colProfile, {
      months: 24,
      seed,
      policyProvider: constantPolicy({
        centralBankRate: colProfile.economy.centralBankRate + 0.05,
      }),
    });

    expect(tighter.finalState.country.economy.inflationRate).toBeLessThan(
      unchanged.finalState.country.economy.inflationRate,
    );
  });

  it("duplicar la inversión en infraestructura mejora los índices a 36 meses frente a 0", () => {
    const seed = "causality-infrastructure";
    const idle = runSimulation(colProfile, {
      months: 36,
      seed,
      policyProvider: constantPolicy({ budgetPctGdp: { infrastructure: 0 } }),
    });
    const invested = runSimulation(colProfile, {
      months: 36,
      seed,
      policyProvider: constantPolicy({
        budgetPctGdp: {
          infrastructure: colProfile.fiscal.budgetPctGdp.infrastructure * 2,
        },
      }),
    });

    for (const id of ["energy", "transport", "telecom"] as const) {
      expect(invested.finalState.country.infrastructure[id]).toBeGreaterThan(
        idle.finalState.country.infrastructure[id],
      );
    }
  });

  it("subir el impuesto corporativo de 0.20 a 0.50 castiga inversión y formalidad a 36 meses", () => {
    const seed = "causality-corporate-tax";
    const base = runSimulation(colProfile, {
      months: 36,
      seed,
      policyProvider: constantPolicy({ taxRates: { corporate: 0.2 } }),
    });
    const highTax = runSimulation(colProfile, {
      months: 36,
      seed,
      policyProvider: constantPolicy({ taxRates: { corporate: 0.5 } }),
    });

    expect(highTax.finalState.country.investmentClimate).toBeLessThan(
      base.finalState.country.investmentClimate,
    );
    expect(highTax.finalState.country.economy.informalityRate).toBeGreaterThan(
      base.finalState.country.economy.informalityRate,
    );
  });

  it("la disciplina fiscal reduce la deuda frente al gasto desbordado a 36 meses", () => {
    const seed = "causality-fiscal";
    const disciplineBudget = {
      infrastructure: colProfile.fiscal.budgetPctGdp.infrastructure * 0.8,
      education: colProfile.fiscal.budgetPctGdp.education * 0.8,
      healthAndSocial: colProfile.fiscal.budgetPctGdp.healthAndSocial * 0.8,
      researchAndDev: colProfile.fiscal.budgetPctGdp.researchAndDev * 0.8,
      defense: colProfile.fiscal.budgetPctGdp.defense * 0.8,
      adminAndJustice: colProfile.fiscal.budgetPctGdp.adminAndJustice * 0.8,
    };

    const disciplined = runSimulation(colProfile, {
      months: 36,
      seed,
      policyProvider: constantPolicy({ budgetPctGdp: disciplineBudget }),
    });
    const oversized = runSimulation(colProfile, {
      months: 36,
      seed,
      policyProvider: constantPolicy({
        budgetPctGdp: {
          infrastructure: 0.14,
          education: 0.14,
          healthAndSocial: 0.14,
          researchAndDev: 0.14,
          defense: 0.14,
          adminAndJustice: 0.14,
        },
      }),
    });

    expect(disciplined.finalState.country.fiscal.debtToGdpRatio).toBeLessThan(
      oversized.finalState.country.fiscal.debtToGdpRatio,
    );
  });
});
