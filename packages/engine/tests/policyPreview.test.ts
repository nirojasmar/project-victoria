import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type {
  DiscretePoliciesState,
  DiscretePolicyPatch,
} from "../src/schema/discretePolicies";
import { RAW_MACRO_REFORMS } from "@victoria/data";
import { MacroReformLawSchema, type EnactedLaws, type Party, type PoliticsV2State } from "../src/schema/reforms";
import type { PolicyDecisions } from "../src/schema/simulationState";
import type { WorldState } from "../src/schema/worldState";
import { computeSecurityEquilibrium } from "../src/systems/security";
import {
  createInitialDiscretePolicies,
  resolveEffectivePolicies,
  resolveTaxRates,
} from "../src/systems/discretePolicies";
import { previewDiscretePolicyImpact } from "../src/index";

const PROFILES: CountryProfile[] = [ARG, BRA, COL, RDM, USA].map((raw) =>
  CountryProfileSchema.parse(raw),
);
const colProfile = PROFILES[2]!;
const colLaws = colProfile.initialEnactedLaws as EnactedLaws;

const openEnactedLaws: EnactedLaws = {
  tax_structure: "tax_mixed_balanced",
  labor_regime: "labor_standard_protection",
  monetary_institution: "monetary_dual_mandate",
  energy_doctrine: "energy_fossil_priority",
  security_rule_of_law: "security_rights_based",
  market_framework: "market_free_enterprise",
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

function deterministicConfig(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

function makeWorld(): WorldState {
  return createInitialWorldState(PROFILES, {
    mode: "historical_2022",
    difficulty: "standard",
    playerCountryId: "COL",
  });
}

function politicsStub(parties: readonly Party[], enactedLaws: EnactedLaws): PoliticsV2State {
  return {
    regimeType: "democratic",
    parties,
    mandatePromises: [],
    enactedLaws,
    weeksUntilElection: 96,
  } as unknown as PoliticsV2State;
}

function withPolicyState(
  world: WorldState,
  options: {
    state?: DiscretePoliciesState;
    enactedLaws?: EnactedLaws;
    parties?: readonly Party[];
  } = {},
): WorldState {
  const state = options.state ?? createInitialDiscretePolicies(colProfile);
  const enactedLaws = options.enactedLaws ?? colLaws;
  const parties = options.parties ?? testParties;
  world.discretePolicies = { COL: state };
  world.politicsV2 = { COL: politicsStub(parties, enactedLaws) };
  const col = world.countries.COL;
  if (col !== undefined) {
    col.structuralModifiers = col.structuralModifiers.filter(
      (modifier) => !modifier.id.startsWith("macro_reform:"),
    );
  }
  return world;
}

function decisionsFromResolved(resolved: ReturnType<typeof resolveEffectivePolicies>): PolicyDecisions {
  return {
    taxRates: resolved.taxRates,
    centralBankRate: resolved.centralBankRate,
    budgetPctGdp: resolved.budgetPctGdp,
    avgTariffRate: resolved.avgTariffRate,
  };
}

function expectAllFinite(value: unknown, path = "result"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} no es finito (${value})`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => expectAllFinite(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      expectAllFinite(entry, `${path}.${key}`);
    }
  }
}

describe("previewDiscretePolicyImpact", () => {
  it("no muta el mundo ni el paquete propuesto", () => {
    const world = withPolicyState(makeWorld());
    const patch: DiscretePolicyPatch = {
      taxLevel: "high",
      tradeStance: "free_trade",
      budgetLevels: { infrastructure: "expansion", welfare: "austerity" },
    };
    const worldSnapshot = clone(world);
    const patchSnapshot = clone(patch);

    previewDiscretePolicyImpact(world, "COL", patch, deterministicConfig(), "tax_pro_corporate_investment");

    expect(world).toEqual(worldSnapshot);
    expect(patch).toEqual(patchSnapshot);
  });

  it("sin cambios no reporta impactos, bloqueos ni advertencias", () => {
    const preview = previewDiscretePolicyImpact(withPolicyState(makeWorld()), "COL", {});

    expect(preview.fiscalBalanceBillionsUsd).toBe(0);
    expect(preview.realInterestRate.current).toBe(preview.realInterestRate.projected);
    expect(preview.realInterestRate.delta).toBe(0);
    expect(preview.inflationDirection).toBe("neutral");
    expect(preview.inflationAnnualDelta).toBe(0);
    expect(preview.investmentClimateDelta).toBe(0);
    expect(preview.approvalImmediateDelta).toBe(0);
    expect(preview.securityEquilibriumDelta).toBe(0);
    expect(preview.megaprojectCapacityDelta).toBe(0);
    expect(preview.partyAffinityDeltas).toHaveLength(testParties.length);
    for (const entry of preview.partyAffinityDeltas) {
      expect(entry.delta, entry.partyId).toBe(0);
    }
    expect(preview.blockedLevers).toEqual([]);
    expect(preview.warnings).toEqual([]);
  });

  it("coincide en signo y magnitud con un tick real de stepWorld usando las políticas resueltas", () => {
    const world = withPolicyState(makeWorld());
    const config = deterministicConfig();
    const patch: DiscretePolicyPatch = {
      budgetLevels: { infrastructure: "expansion", securityJustice: "national_priority" },
    };
    const preview = previewDiscretePolicyImpact(world, "COL", patch, config);
    const current = world.countries.COL!;
    const baseResolved = resolveEffectivePolicies(
      current,
      world.discretePolicies!.COL!,
      colLaws,
      config,
    );
    const baseTick = stepWorld(
      world,
      { COL: decisionsFromResolved(baseResolved) },
      createRng("policy-preview-parity"),
      { config },
    ).world;
    const scenarioTick = stepWorld(
      world,
      { COL: decisionsFromResolved(preview.effectivePolicies) },
      createRng("policy-preview-parity"),
      { config },
    ).world;
    const base = baseTick.countries.COL!;
    const scenario = scenarioTick.countries.COL!;
    const ticksPerYear = config.time.ticksPerYear;

    const realFiscalAnnual =
      (scenario.lastFiscalBalanceBillions - base.lastFiscalBalanceBillions) * ticksPerYear;
    expect(preview.fiscalBalanceBillionsUsd).toBeLessThan(0);
    expect(realFiscalAnnual).toBeLessThan(0);
    expect(
      Math.abs(preview.fiscalBalanceBillionsUsd - realFiscalAnnual) / Math.abs(realFiscalAnnual),
    ).toBeLessThan(0.01);

    const oneTickInflationDelta =
      scenario.economy.inflationRate - base.economy.inflationRate;
    expect(preview.inflationDirection).toBe(oneTickInflationDelta < 0 ? "down" : "up");
    expect(Math.sign(preview.inflationAnnualDelta)).toBe(Math.sign(oneTickInflationDelta));

    const realInvestmentDelta = scenario.investmentClimate - base.investmentClimate;
    expect(preview.investmentClimateDelta).toBeCloseTo(realInvestmentDelta, 10);

    const realCurrent = base.economy.centralBankRate - base.economy.inflationRate;
    const realProjected = scenario.economy.centralBankRate - scenario.economy.inflationRate;
    expect(preview.realInterestRate.current).toBeCloseTo(realCurrent, 5);
    expect(preview.realInterestRate.projected).toBeCloseTo(realProjected, 5);
    expect(preview.realInterestRate.delta).toBeCloseTo(realProjected - realCurrent, 5);

    const realSecurityDelta =
      computeSecurityEquilibrium(scenario, config) - computeSecurityEquilibrium(base, config);
    expect(preview.securityEquilibriumDelta).toBeGreaterThan(0);
    expect(preview.securityEquilibriumDelta).toBeCloseTo(realSecurityDelta, 1);

    expect(preview.megaprojectCapacityDelta).toBe(2);
    expect(preview.effectivePolicies.megaprojectCapacityFromInfra).toBe(2);
  });

  it("anualiza la inflación con la convergencia de stepInflation y coincide con 48 ticks reales", () => {
    const world = withPolicyState(makeWorld());
    const config = deterministicConfig();
    const lawId = "monetary_executive_subordinated";
    const law = MacroReformLawSchema.parse(
      RAW_MACRO_REFORMS.find((item) => item.id === lawId),
    );
    const preview = previewDiscretePolicyImpact(world, "COL", {}, config, lawId);
    const current = world.countries.COL!;
    const baseDecisions = decisionsFromResolved(
      resolveEffectivePolicies(current, world.discretePolicies!.COL!, colLaws, config),
    );
    const projectedDecisions = decisionsFromResolved(preview.effectivePolicies);

    expect(preview.inflationAnnualDelta).toBeGreaterThan(0);

    const reformWorld = clone(world);
    const reformCountry = reformWorld.countries.COL!;
    reformCountry.structuralModifiers = [
      ...reformCountry.structuralModifiers,
      {
        id: `macro_reform:${law.id}`,
        name: law.name,
        description: law.description,
        severity: 1,
        effects: { ...law.effects },
        isRemovable: false,
      },
    ];

    const runTicks = (start: WorldState, decisions: PolicyDecisions): WorldState => {
      let state = start;
      for (let index = 0; index < config.time.ticksPerYear; index += 1) {
        state = stepWorld(state, { COL: decisions }, createRng(`year-${index}`), { config }).world;
      }
      return state;
    };
    const baseAfterYear = runTicks(world, baseDecisions).countries.COL!;
    const projectedAfterYear = runTicks(reformWorld, projectedDecisions).countries.COL!;
    const realAnnualDelta =
      projectedAfterYear.economy.inflationRate - baseAfterYear.economy.inflationRate;

    expect(realAnnualDelta).toBeGreaterThan(0);
    expect(
      Math.abs(preview.inflationAnnualDelta - realAnnualDelta) / Math.abs(realAnnualDelta),
    ).toBeLessThan(0.01);
  });

  it("bloquea la postura monetaria con banco central independiente y lo advierte", () => {
    const state = createInitialDiscretePolicies(colProfile);
    const world = withPolicyState(makeWorld(), {
      state,
      enactedLaws: { ...colLaws, monetary_institution: "monetary_independent_cb" },
    });
    const baseResolved = resolveEffectivePolicies(world.countries.COL!, state, {
      ...colLaws,
      monetary_institution: "monetary_independent_cb",
    });

    const preview = previewDiscretePolicyImpact(world, "COL", {
      monetaryStance: "aggressive_stimulus",
    });

    expect(preview.blockedLevers).toEqual([
      { lever: "monetaryStance", reason: "independent_central_bank" },
    ]);
    expect(preview.warnings.join(" ")).toContain("Banco Central independiente");
    expect(preview.warnings.join(" ")).toContain("postura monetaria");
    expect(preview.effectivePolicies).toEqual(baseResolved);
    expect(preview.approvalImmediateDelta).toBe(0);
  });

  it("bloquea una palanca en enfriamiento e informa la semana de liberación", () => {
    const world = makeWorld();
    const state = createInitialDiscretePolicies(colProfile);
    const cooldownUntil = world.tick + 5;
    state.cooldowns.tradeStance = cooldownUntil;
    withPolicyState(world, { state, enactedLaws: openEnactedLaws });
    const baseResolved = resolveEffectivePolicies(world.countries.COL!, state, openEnactedLaws);

    const preview = previewDiscretePolicyImpact(world, "COL", { tradeStance: "free_trade" });

    expect(preview.blockedLevers).toEqual([{ lever: "tradeStance", reason: "cooldown_active" }]);
    expect(preview.warnings.join(" ")).toContain("enfriamiento");
    expect(preview.warnings.join(" ")).toContain(`semana ${cooldownUntil}`);
    expect(preview.effectivePolicies.avgTariffRate).toBeCloseTo(
      baseResolved.avgTariffRate,
      10,
    );
  });

  it("calcula afinidades partidarias con reacción ideológica y penalización por restricciones", () => {
    const world = withPolicyState(makeWorld(), { enactedLaws: openEnactedLaws });
    const preview = previewDiscretePolicyImpact(world, "COL", {
      budgetLevels: { welfare: "austerity" },
    });

    const left = preview.partyAffinityDeltas.find((entry) => entry.partyId === "left_party");
    const right = preview.partyAffinityDeltas.find((entry) => entry.partyId === "right_party");
    expect(left?.partyName).toBe("Partido de Izquierda");
    expect(right?.partyName).toBe("Partido de Derecha");
    expect(left?.delta).toBeCloseTo(-15, 10);
    expect(right?.delta).toBeCloseTo(0.6, 10);
    expect(preview.approvalImmediateDelta).toBeCloseTo(-3.5, 10);
    expect(preview.warnings.join(" ")).toContain("Partido de Izquierda");
    expect(preview.warnings.join(" ")).toContain("bienestar");
    expect(preview.warnings.join(" ")).not.toContain("Partido de Derecha");

    const taxPreview = previewDiscretePolicyImpact(world, "COL", { taxLevel: "minimal" });
    const leftTax = taxPreview.partyAffinityDeltas.find((entry) => entry.partyId === "left_party");
    expect(leftTax?.delta).toBeLessThan(0);
    expect(taxPreview.warnings.join(" ")).toContain("nivel tributario");
  });

  it("prevé reformas macro y combina el bloqueo institucional con el paquete discreto", () => {
    const state = createInitialDiscretePolicies(colProfile);
    const world = withPolicyState(makeWorld(), {
      state,
      enactedLaws: openEnactedLaws,
    });
    const preview = previewDiscretePolicyImpact(
      world,
      "COL",
      { monetaryStance: "expansive" },
      deterministicConfig(),
      "monetary_independent_cb",
    );

    expect(preview.blockedLevers).toEqual([
      { lever: "monetaryStance", reason: "independent_central_bank" },
    ]);
    expect(preview.warnings.join(" ")).toContain("Banco Central independiente");
    expect(preview.inflationDirection).toBe("down");
    expect(preview.inflationAnnualDelta).toBeLessThan(0);
    expect(preview.investmentClimateDelta).toBeGreaterThan(0);

    const taxWorld = withPolicyState(makeWorld(), {
      state,
      enactedLaws: openEnactedLaws,
    });
    const taxConfig = deterministicConfig();
    const taxPreview = previewDiscretePolicyImpact(
      taxWorld,
      "COL",
      { taxLevel: "high" },
      taxConfig,
      "tax_pro_corporate_investment",
    );
    expect(taxPreview.effectivePolicies.taxRates).toEqual(
      resolveTaxRates("high", "tax_pro_corporate_investment", taxConfig),
    );
    expect(taxPreview.investmentClimateDelta).toBeGreaterThan(0);
    expect(taxPreview.fiscalBalanceBillionsUsd).toBeGreaterThan(0);
    expect(taxPreview.warnings).toEqual([]);
  });

  it("deriva un estado base determinista cuando faltan datos discretos sin mutar el mundo", () => {
    const world = makeWorld();
    delete world.discretePolicies;
    delete world.politicsV2;
    for (const country of Object.values(world.countries)) {
      delete country.discretePolicies;
      delete country.politicsV2;
    }
    const snapshot = clone(world);
    const config = deterministicConfig();
    const preview = previewDiscretePolicyImpact(world, "COL", {
      budgetLevels: { infrastructure: "expansion" },
    });

    expect(world).toEqual(snapshot);
    expect(world.discretePolicies).toBeUndefined();
    expect(world.politicsV2).toBeUndefined();
    const expectedState = createInitialDiscretePolicies();
    expectedState.budgetLevels.infrastructure = "expansion";
    expect(preview.effectivePolicies).toEqual(
      resolveEffectivePolicies(world.countries.COL!, expectedState, openEnactedLaws, ENGINE_CONFIG),
    );
    expect(preview.megaprojectCapacityDelta).toBe(1);
    expect(preview).toEqual(previewDiscretePolicyImpact(snapshot, "COL", {
      budgetLevels: { infrastructure: "expansion" },
    }, config));
  });

  it("es determinista, devuelve solo valores finitos y rechaza país o ley desconocidos", () => {
    const world = withPolicyState(makeWorld(), { enactedLaws: openEnactedLaws });
    const config = deterministicConfig();
    const patch: DiscretePolicyPatch = {
      taxLevel: "high",
      monetaryStance: "restrictive",
      tradeStance: "selective_openness",
      budgetLevels: { infrastructure: "national_priority", welfare: "expansion", defense: "austerity" },
    };

    const first = previewDiscretePolicyImpact(world, "COL", patch, config);
    const second = previewDiscretePolicyImpact(world, "COL", patch, config);

    expect(first).toEqual(second);
    expectAllFinite(first);
    expect(() =>
      previewDiscretePolicyImpact(world, "COL", {}, config, "ley_inexistente"),
    ).toThrow(RangeError);
    expect(() => previewDiscretePolicyImpact(world, "ZZZ" as never, {}, config)).toThrow(
      RangeError,
    );
  });
});
