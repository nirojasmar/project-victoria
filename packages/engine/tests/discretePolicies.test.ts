import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  BUDGET_BLOCK_IDS,
  BUDGET_LEVELS,
  DISCRETE_POLICY_LEVER_IDS,
  MONETARY_STANCES,
  TAX_LEVELS,
  TRADE_STANCES,
  type BudgetLevels,
  type DiscretePoliciesState,
  type DiscretePolicyPatch,
} from "../src/schema/discretePolicies";
import type { EnactedLaws, Party } from "../src/schema/reforms";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import {
  ENGINE_CONFIG,
  POLICY_LIMITS,
  applyDiscretePolicyPatch,
  computeIndependentCbStance,
  createInitialDiscretePolicies,
  resolveBudgetPctGdp,
  resolveEffectivePolicies,
  resolveMonetaryStance,
  resolveTaxRates,
  resolveTradeStance,
  type EngineConfig,
} from "../src/index";

const colProfile: CountryProfile = CountryProfileSchema.parse(COL);
const argProfile: CountryProfile = CountryProfileSchema.parse(ARG);
const baseCountry = createInitialState(colProfile).country;
const baseState = createInitialDiscretePolicies(colProfile);

const openEnactedLaws: EnactedLaws = {
  tax_structure: "tax_mixed_balanced",
  labor_regime: "labor_standard_protection",
  monetary_institution: "monetary_balanced_mandate",
  energy_doctrine: "energy_fossil_priority",
  security_rule_of_law: "security_rights_based",
  market_framework: "market_free_enterprise",
};

const independentEnactedLaws: EnactedLaws = {
  ...openEnactedLaws,
  monetary_institution: "monetary_independent_cb",
};

const testParties: Party[] = [
  {
    id: "left_party",
    name: "Partido de Izquierda",
    ideology: { economic: -0.6, institutional: -0.1 },
    seatShare: 0.55,
    affinity: 60,
    inGovernment: true,
    disallowedBudgetAusterity: ["welfare"],
    disallowedTaxLevels: ["minimal"],
  },
  {
    id: "right_party",
    name: "Partido de Derecha",
    ideology: { economic: 0.6, institutional: 0.1 },
    seatShare: 0.45,
    affinity: 50,
    inGovernment: false,
  },
];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function countryWithMacro(inflationRate: number, unemploymentRate: number): CountryRuntimeState {
  const country = clone(baseCountry);
  country.economy.inflationRate = inflationRate;
  country.economy.unemploymentRate = unemploymentRate;
  return country;
}

function allBudgetCombinations(): BudgetLevels[] {
  const combos: BudgetLevels[] = [];
  for (const infrastructure of BUDGET_LEVELS) {
    for (const welfare of BUDGET_LEVELS) {
      for (const educationScience of BUDGET_LEVELS) {
        for (const securityJustice of BUDGET_LEVELS) {
          for (const defense of BUDGET_LEVELS) {
            combos.push({ infrastructure, welfare, educationScience, securityJustice, defense });
          }
        }
      }
    }
  }
  return combos;
}

function sumRates(rates: { income: number; corporate: number; consumption: number }): number {
  return rates.income + rates.corporate + rates.consumption;
}

describe("discretePolicies: estado inicial y configuración", () => {
  it("crea estado por defecto y copia el perfil sin mutarlo", () => {
    const defaultState = createInitialDiscretePolicies();
    expect(TAX_LEVELS).toContain(defaultState.taxLevel);
    expect(MONETARY_STANCES).toContain(defaultState.monetaryStance);
    expect(TRADE_STANCES).toContain(defaultState.tradeStance);
    expect(Object.values(defaultState.budgetLevels)).toEqual(["maintenance", "maintenance", "maintenance", "maintenance", "maintenance"]);
    expect(Object.values(defaultState.cooldowns)).toEqual(DISCRETE_POLICY_LEVER_IDS.map(() => 0));
    expect(defaultState.lastTaxChangeDelta).toBe(0);

    const profileBefore = clone(argProfile);
    const fromProfile = createInitialDiscretePolicies(argProfile);
    expect(fromProfile.taxLevel).toBe("standard");
    expect(fromProfile.monetaryStance).toBe("restrictive");
    expect(fromProfile.tradeStance).toBe("selective_openness");
    expect(fromProfile.budgetLevels.infrastructure).toBe("austerity");
    expect(fromProfile.budgetLevels.defense).toBe("austerity");
    expect(fromProfile.lastTaxChangeDelta).toBe(0);
    expect(argProfile).toEqual(profileBefore);
  });
});

describe("discretePolicies: impuestos y leyes tributarias", () => {
  it("resuelve todas las combinaciones nivel x ley dentro de POLICY_LIMITS", () => {
    const laws = Object.keys(ENGINE_CONFIG.discretePolicies.taxStructureMixes);
    for (const taxLevel of TAX_LEVELS) {
      for (const lawId of laws) {
        const rates = resolveTaxRates(taxLevel, lawId);
        for (const rate of [rates.income, rates.corporate, rates.consumption]) {
          expect(Number.isFinite(rate)).toBe(true);
          expect(rate).toBeGreaterThanOrEqual(POLICY_LIMITS.taxRateMin);
          expect(rate).toBeLessThanOrEqual(POLICY_LIMITS.taxRateMax);
        }
      }
    }
  });

  it("diferencia leyes progresivas, regresivas y pro-corporativas", () => {
    const progressive = resolveTaxRates("standard", "tax_progressive_direct");
    const regressive = resolveTaxRates("standard", "tax_indirect_regressive");
    const balanced = resolveTaxRates("standard", "tax_mixed_balanced");
    const proCorporate = resolveTaxRates("standard", "tax_pro_corporate_investment");

    expect(progressive.income).toBeGreaterThan(regressive.income);
    expect(regressive.consumption).toBeGreaterThan(progressive.consumption);
    expect(proCorporate.corporate).toBeLessThan(balanced.corporate);
    expect(proCorporate.corporate).toBeLessThan(progressive.corporate);
    expect(progressive.income).toBeCloseTo(0.52 * 0.5, 12);
    expect(regressive.consumption).toBeCloseTo(0.52 * 0.55, 12);
  });

  it("mantiene tasas acotadas y usa estructura balanceada como fallback", () => {
    const extreme = resolveTaxRates("extreme", "tax_indirect_regressive");
    expect(extreme.consumption).toBeLessThanOrEqual(POLICY_LIMITS.taxRateMax);
    expect(extreme.income).toBeGreaterThanOrEqual(0);

    const unknown = resolveTaxRates("high", "ley_inexistente");
    const balanced = resolveTaxRates("high", "tax_mixed_balanced");
    expect(unknown).toEqual(balanced);
    expect(unknown).not.toBe(balanced);
  });
});

describe("discretePolicies: postura monetaria", () => {
  it("traduce la postura discreta a tasa nominal acotada cuando no hay banca independiente", () => {
    const country = countryWithMacro(0.04, 0.07);
    const spreads = ENGINE_CONFIG.discretePolicies.monetaryRealSpreads;

    for (const stance of MONETARY_STANCES) {
      const state: DiscretePoliciesState = { ...clone(baseState), monetaryStance: stance };
      const resolved = resolveMonetaryStance(country, state, openEnactedLaws);
      expect(resolved.isLockedByIndependentCb).toBe(false);
      expect(resolved.effectiveStance).toBe(stance);
      expect(resolved.realTargetSpread).toBeCloseTo(spreads[stance], 12);
      expect(resolved.centralBankRate).toBeCloseTo(0.04 + spreads[stance], 12);
    }

    const neutralState: DiscretePoliciesState = { ...clone(baseState), monetaryStance: "neutral" };
    expect(resolveMonetaryStance(countryWithMacro(2, 0.07), neutralState, openEnactedLaws).centralBankRate).toBe(
      POLICY_LIMITS.centralBankRateMax,
    );
    expect(resolveMonetaryStance(countryWithMacro(-0.5, 0.07), neutralState, openEnactedLaws).centralBankRate).toBe(
      POLICY_LIMITS.centralBankRateMin,
    );
  });

  it("aplica regla de Taylor discreta con banca central independiente", () => {
    expect(computeIndependentCbStance(countryWithMacro(0.3, 0.05))).toBe("anti_inflation_shock");
    expect(computeIndependentCbStance(countryWithMacro(0.1, 0.05))).toBe("restrictive");
    expect(computeIndependentCbStance(countryWithMacro(-0.01, 0.05))).toBe("aggressive_stimulus");
    expect(computeIndependentCbStance(countryWithMacro(0.03, 0.25))).toBe("aggressive_stimulus");
    expect(computeIndependentCbStance(countryWithMacro(0.03, 0.15))).toBe("expansive");
    expect(computeIndependentCbStance(countryWithMacro(0.03, 0.07))).toBe("neutral");

    const country = countryWithMacro(0.1, 0.07);
    const manualState: DiscretePoliciesState = { ...clone(baseState), monetaryStance: "expansive" };
    const resolved = resolveMonetaryStance(country, manualState, independentEnactedLaws);
    expect(resolved.isLockedByIndependentCb).toBe(true);
    expect(resolved.effectiveStance).toBe("restrictive");
    expect(resolved.centralBankRate).toBeCloseTo(0.1 + 0.025, 12);
  });

  it("bloquea el cambio manual de postura monetaria bajo banca independiente", () => {
    const country = countryWithMacro(0.1, 0.07);
    const state: DiscretePoliciesState = { ...clone(baseState), monetaryStance: "expansive" };
    const result = applyDiscretePolicyPatch(
      country,
      state,
      independentEnactedLaws,
      { monetaryStance: "neutral" },
      { tick: 20, parties: testParties },
    );

    expect(result.appliedLevers).toEqual([]);
    expect(result.blockedLevers).toEqual([
      { lever: "monetaryStance", reason: "independent_central_bank" },
    ]);
    expect(result.state.monetaryStance).toBe("expansive");
    expect(result.state.cooldowns.monetaryStance).toBe(0);
    expect(result.resolved.effectiveMonetaryStance).toBe("restrictive");
    expect(result.resolved.isMonetaryLocked).toBe(true);
  });
});

describe("discretePolicies: comercio y presupuesto", () => {
  it("resuelve posturas comerciales con arancel y modificadores finitos", () => {
    const free = resolveTradeStance("free_trade");
    const selective = resolveTradeStance("selective_openness");
    const protectionism = resolveTradeStance("protectionism");
    const autarky = resolveTradeStance("autarky");

    expect(free.avgTariffRate).toBeCloseTo(0.015, 12);
    expect(free.diplomaticFrictionDelta).toBeLessThan(0);
    expect(free.competitivenessDelta).toBeGreaterThan(0);
    expect(selective.avgTariffRate).toBeCloseTo(0.05, 12);
    expect(protectionism.avgTariffRate).toBeGreaterThan(selective.avgTariffRate);
    expect(autarky.avgTariffRate).toBeGreaterThan(protectionism.avgTariffRate);
    expect(autarky.diplomaticFrictionDelta).toBeGreaterThan(0);
    for (const resolved of [free, selective, protectionism, autarky]) {
      expect(resolved.avgTariffRate).toBeGreaterThanOrEqual(POLICY_LIMITS.tariffRateMin);
      expect(resolved.avgTariffRate).toBeLessThanOrEqual(POLICY_LIMITS.tariffRateMax);
      expect(Number.isFinite(resolved.competitivenessDelta)).toBe(true);
      expect(Number.isFinite(resolved.diplomaticFrictionDelta)).toBe(true);
    }
  });

  it("suma los 5 bloques sin NaN y respeta budgetTotalMax en todas las combinaciones", () => {
    const combos = allBudgetCombinations();
    expect(combos).toHaveLength(BUDGET_LEVELS.length ** BUDGET_BLOCK_IDS.length);

    for (const budgetLevels of combos) {
      const resolved = resolveBudgetPctGdp(budgetLevels);
      expect(resolved.wasRescaled).toBe(false);
      expect(Number.isFinite(resolved.totalPctGdp)).toBe(true);
      expect(resolved.totalPctGdp).toBeGreaterThanOrEqual(POLICY_LIMITS.budgetTotalMin - 1e-12);
      expect(resolved.totalPctGdp).toBeLessThanOrEqual(POLICY_LIMITS.budgetTotalMax + 1e-12);
      const values = Object.values(resolved.budgetPctGdp);
      expect(values.every((value) => Number.isFinite(value) && value >= 0)).toBe(true);
      expect(values.reduce((sum, value) => sum + value, 0)).toBeCloseTo(resolved.totalPctGdp, 12);
    }

    const allPriority = resolveBudgetPctGdp({
      infrastructure: "national_priority",
      welfare: "national_priority",
      educationScience: "national_priority",
      securityJustice: "national_priority",
      defense: "national_priority",
    });
    expect(allPriority.wasRescaled).toBe(false);
    expect(allPriority.totalPctGdp).toBeLessThanOrEqual(POLICY_LIMITS.budgetTotalMax);
    expect(allPriority.totalPctGdp).toBeGreaterThan(POLICY_LIMITS.budgetTotalMin);
  });

  it("reescala presupuestos desproporcionados por encima del máximo", () => {
    const oversized = {
      ...ENGINE_CONFIG,
      discretePolicies: {
        ...ENGINE_CONFIG.discretePolicies,
        budgetBlockShares: {
          ...ENGINE_CONFIG.discretePolicies.budgetBlockShares,
          defense: {
            ...ENGINE_CONFIG.discretePolicies.budgetBlockShares.defense,
            national_priority: { defense: 5 },
          },
        },
      },
    } as unknown as EngineConfig;
    const resolved = resolveBudgetPctGdp(
      {
        infrastructure: "national_priority",
        welfare: "national_priority",
        educationScience: "national_priority",
        securityJustice: "national_priority",
        defense: "national_priority",
      },
      oversized,
    );
    expect(resolved.wasRescaled).toBe(true);
    expect(resolved.totalPctGdp).toBeCloseTo(POLICY_LIMITS.budgetTotalMax, 12);
    expect(Object.values(resolved.budgetPctGdp).every(Number.isFinite)).toBe(true);
  });

  it("deriva capacidad de megaproyectos del nivel de infraestructura", () => {
    const expected: Record<string, number> = {
      austerity: 0,
      maintenance: 1,
      expansion: 2,
      national_priority: 3,
    };
    for (const level of BUDGET_LEVELS) {
      const state: DiscretePoliciesState = {
        ...clone(baseState),
        budgetLevels: { ...baseState.budgetLevels, infrastructure: level },
      };
      const resolved = resolveEffectivePolicies(baseCountry, state, openEnactedLaws);
      expect(resolved.megaprojectCapacityFromInfra).toBe(expected[level]);
      expect(Number.isFinite(resolved.megaprojectCapacityFromInfra)).toBe(true);
    }
  });
});

describe("discretePolicies: resolución efectiva y patch", () => {
  it("resuelve políticas completas con metadatos coherentes", () => {
    const state: DiscretePoliciesState = {
      ...clone(baseState),
      taxLevel: "high",
      tradeStance: "protectionism",
      budgetLevels: { ...baseState.budgetLevels, infrastructure: "expansion" },
    };
    const resolved = resolveEffectivePolicies(baseCountry, state, openEnactedLaws);
    expect(resolved.taxRates).toEqual(
      resolveTaxRates(state.taxLevel, openEnactedLaws.tax_structure),
    );
    expect(resolved.avgTariffRate).toBeCloseTo(0.14, 12);
    expect(resolved.tradeCompetitivenessDelta).toBeCloseTo(-0.05, 12);
    expect(resolved.tradeFrictionDelta).toBeCloseTo(0.08, 12);
    expect(resolved.megaprojectCapacityFromInfra).toBe(2);
    expect(resolved.effectiveMonetaryStance).toBe(state.monetaryStance);
    expect(resolved.isMonetaryLocked).toBe(false);
    expect(resolved.budgetPctGdp).toEqual(resolveBudgetPctGdp(state.budgetLevels).budgetPctGdp);
    expect(Number.isFinite(resolved.centralBankRate)).toBe(true);
  });

  it("aplica cambio tributario con delta real, cooldown de 24 semanas y reacciones partidarias", () => {
    const country = clone(baseCountry);
    const state: DiscretePoliciesState = { ...clone(baseState), taxLevel: "standard" };
    const enacted: EnactedLaws = { ...openEnactedLaws, tax_structure: "tax_progressive_direct" };
    const countryBefore = clone(country);
    const stateBefore = clone(state);
    const enactedBefore = clone(enacted);
    const partiesBefore = clone(testParties);

    const result = applyDiscretePolicyPatch(
      country,
      state,
      enacted,
      { taxLevel: "high" },
      { tick: 10, parties: testParties },
    );

    const expectedBefore = resolveTaxRates("standard", enacted.tax_structure);
    const expectedAfter = resolveTaxRates("high", enacted.tax_structure);
    const expectedDelta = sumRates(expectedAfter) - sumRates(expectedBefore);

    expect(result.appliedLevers).toEqual(["taxLevel"]);
    expect(result.blockedLevers).toEqual([]);
    expect(result.state.taxLevel).toBe("high");
    expect(result.state.lastTaxChangeDelta).toBeCloseTo(expectedDelta, 12);
    expect(result.taxChangeDelta).toBeCloseTo(expectedDelta, 12);
    expect(result.resolved.taxRates).toEqual(expectedAfter);
    expect(result.state.cooldowns.taxLevel).toBe(10 + ENGINE_CONFIG.discretePolicies.cooldownWeeks);
    expect(result.state.cooldowns.tradeStance).toBe(0);
    expect(result.approvalImmediateDelta).toBeCloseTo(-1, 12);

    const left = result.partyAffinityDeltas.find((entry) => entry.partyId === "left_party");
    const right = result.partyAffinityDeltas.find((entry) => entry.partyId === "right_party");
    expect(left?.delta).toBeCloseTo(1.5, 12);
    expect(right?.delta).toBeCloseTo(-1.5, 12);

    expect(country).toEqual(countryBefore);
    expect(state).toEqual(stateBefore);
    expect(enacted).toEqual(enactedBefore);
    expect(testParties).toEqual(partiesBefore);
  });

  it("bloquea dentro de las 24 semanas y permite al expirar o con bypass de crisis/post-elección", () => {
    const country = clone(baseCountry);
    const startState = createInitialDiscretePolicies();
    const initial = applyDiscretePolicyPatch(
      country,
      startState,
      openEnactedLaws,
      { tradeStance: "protectionism" },
      { tick: 100, parties: testParties },
    );
    const expiry = initial.state.cooldowns.tradeStance;
    expect(expiry).toBe(100 + 24);

    const early = applyDiscretePolicyPatch(
      country,
      initial.state,
      openEnactedLaws,
      { tradeStance: "autarky" },
      { tick: expiry - 1, parties: testParties },
    );
    expect(early.appliedLevers).toEqual([]);
    expect(early.blockedLevers).toEqual([{ lever: "tradeStance", reason: "cooldown_active" }]);
    expect(early.state.tradeStance).toBe("protectionism");
    expect(early.state.cooldowns.tradeStance).toBe(expiry);

    const atExpiry = applyDiscretePolicyPatch(
      country,
      early.state,
      openEnactedLaws,
      { tradeStance: "autarky" },
      { tick: expiry, parties: testParties },
    );
    expect(atExpiry.appliedLevers).toEqual(["tradeStance"]);
    expect(atExpiry.blockedLevers).toEqual([]);
    expect(atExpiry.state.tradeStance).toBe("autarky");
    expect(atExpiry.state.cooldowns.tradeStance).toBe(expiry + 24);

    const crisisCountry = clone(country);
    crisisCountry.crises.debt.status = "active";
    const crisisBypass = applyDiscretePolicyPatch(
      crisisCountry,
      initial.state,
      openEnactedLaws,
      { tradeStance: "free_trade" },
      { tick: 101, parties: testParties },
    );
    expect(crisisBypass.appliedLevers).toEqual(["tradeStance"]);
    expect(crisisBypass.state.tradeStance).toBe("free_trade");

    const warningCountry = clone(country);
    warningCountry.crises.debt.status = "warning";
    const warningBlocked = applyDiscretePolicyPatch(
      warningCountry,
      initial.state,
      openEnactedLaws,
      { tradeStance: "free_trade" },
      { tick: 101, parties: testParties },
    );
    expect(warningBlocked.blockedLevers).toEqual([
      { lever: "tradeStance", reason: "cooldown_active" },
    ]);

    const electionBypass = applyDiscretePolicyPatch(
      country,
      initial.state,
      openEnactedLaws,
      { tradeStance: "free_trade" },
      { tick: 101, parties: testParties, postElectionTransition: true },
    );
    expect(electionBypass.appliedLevers).toEqual(["tradeStance"]);
    expect(electionBypass.state.tradeStance).toBe("free_trade");
  });

  it("penaliza afinidad y aprobación por violar restricciones partidarias", () => {
    const country = clone(baseCountry);

    const taxViolation = applyDiscretePolicyPatch(
      country,
      baseState,
      openEnactedLaws,
      { taxLevel: "minimal" },
      { tick: 1, parties: testParties },
    );
    const leftTax = taxViolation.partyAffinityDeltas.find((entry) => entry.partyId === "left_party");
    const rightTax = taxViolation.partyAffinityDeltas.find((entry) => entry.partyId === "right_party");
    expect(leftTax?.delta).toBeCloseTo(-15, 12);
    expect(rightTax?.delta).toBeCloseTo(0.6, 12);
    expect(taxViolation.approvalImmediateDelta).toBeCloseTo(1.5 - 2, 12);

    const austerityViolation = applyDiscretePolicyPatch(
      country,
      baseState,
      openEnactedLaws,
      { budgetLevels: { welfare: "austerity" } },
      { tick: 1, parties: testParties },
    );
    const leftAusterity = austerityViolation.partyAffinityDeltas.find(
      (entry) => entry.partyId === "left_party",
    );
    const rightAusterity = austerityViolation.partyAffinityDeltas.find(
      (entry) => entry.partyId === "right_party",
    );
    expect(leftAusterity?.delta).toBeCloseTo(-15, 12);
    expect(rightAusterity?.delta).toBeCloseTo(0.6, 12);
    expect(austerityViolation.approvalImmediateDelta).toBeCloseTo(-1.5 - 2, 12);
    expect(austerityViolation.appliedLevers).toEqual(["welfare"]);
    expect(austerityViolation.state.budgetLevels.welfare).toBe("austerity");
  });

  it("ignora cambios al mismo valor y permite apply en otros limpiamente", () => {
    const country = clone(baseCountry);
    const result = applyDiscretePolicyPatch(
      country,
      baseState,
      openEnactedLaws,
      { taxLevel: baseState.taxLevel, budgetLevels: { welfare: "expansion" } },
      { tick: 5, parties: testParties },
    );
    expect(result.appliedLevers).toEqual(["welfare"]);
    expect(result.state.cooldowns.taxLevel).toBe(0);
    expect(result.state.cooldowns.welfare).toBe(5 + 24);
    expect(result.taxChangeDelta).toBe(0);
  });

  it("aplica patch en lote bloqueando sólo la palanca en cooldown", () => {
    const country = clone(baseCountry);
    const first = applyDiscretePolicyPatch(
      country,
      createInitialDiscretePolicies(),
      openEnactedLaws,
      { taxLevel: "high" },
      { tick: 50, parties: testParties },
    );
    const second = applyDiscretePolicyPatch(
      country,
      first.state,
      openEnactedLaws,
      { taxLevel: "low", tradeStance: "protectionism" },
      { tick: 51, parties: testParties },
    );
    expect(second.appliedLevers).toEqual(["tradeStance"]);
    expect(second.blockedLevers).toEqual([{ lever: "taxLevel", reason: "cooldown_active" }]);
    expect(second.state.taxLevel).toBe("high");
    expect(second.state.tradeStance).toBe("protectionism");
    expect(second.resolved.avgTariffRate).toBeCloseTo(0.14, 12);
  });
});

describe("discretePolicies: pureza y determinismo", () => {
  it("no muta entradas ni depende de estado global", () => {
    const country = countryWithMacro(0.09, 0.13);
    const state: DiscretePoliciesState = {
      ...clone(baseState),
      taxLevel: "low",
      tradeStance: "selective_openness",
    };
    const enacted: EnactedLaws = { ...independentEnactedLaws, tax_structure: "tax_progressive_direct" };
    const patch: DiscretePolicyPatch = {
      taxLevel: "standard",
      monetaryStance: "expansive",
      tradeStance: "protectionism",
      budgetLevels: { infrastructure: "expansion", welfare: "expansion" },
    };
    const options = { tick: 77, parties: clone(testParties) };

    const snapshot = {
      country: clone(country),
      state: clone(state),
      enacted: clone(enacted),
      patch: clone(patch),
      options: clone(options),
      config: clone(ENGINE_CONFIG),
      parties: clone(testParties),
    };

    const resultA = applyDiscretePolicyPatch(country, state, enacted, patch, options);
    const resultB = applyDiscretePolicyPatch(country, state, enacted, patch, options);

    expect(resultA).toEqual(resultB);
    expect(country).toEqual(snapshot.country);
    expect(state).toEqual(snapshot.state);
    expect(enacted).toEqual(snapshot.enacted);
    expect(patch).toEqual(snapshot.patch);
    expect(options).toEqual(snapshot.options);
    expect(ENGINE_CONFIG).toEqual(snapshot.config);
    expect(testParties).toEqual(snapshot.parties);

    // Determinismo también en funciones de resolución puras.
    expect(resolveEffectivePolicies(country, state, enacted)).toEqual(
      resolveEffectivePolicies(country, state, enacted),
    );
    expect(resolveEffectivePolicies(country, state, enacted)).not.toBe(
      resolveEffectivePolicies(country, state, enacted),
    );
    expect(computeIndependentCbStance(country)).toBe(computeIndependentCbStance(country));
    expect(resolveBudgetPctGdp(state.budgetLevels)).toEqual(resolveBudgetPctGdp(state.budgetLevels));
  });
});
