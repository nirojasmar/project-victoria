import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { createTrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { DiscretePoliciesState } from "../src/schema/discretePolicies";
import { InboxMessageSchema } from "../src/schema/inbox";
import {
  DEFAULT_ENACTED_LAWS,
  PartiesListSchema,
  PoliticsV2StateSchema,
  type EnactedLaws,
  type MandatePromise,
  type Party,
  type PoliticsV2State,
} from "../src/schema/reforms";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import {
  createInitialDiscretePolicies,
  createInitialPoliticsV2,
  evaluateGovernmentIdeologyModifiers,
  evaluateMandatePromises,
  isMandatePromiseConditionMet,
  readPromiseMetric,
  runDemocraticElection,
  stepPoliticsV2,
} from "../src/index";

const colProfile: CountryProfile = CountryProfileSchema.parse(COL);
const argProfile: CountryProfile = CountryProfileSchema.parse(ARG);
const rdmProfile: CountryProfile = CountryProfileSchema.parse(RDM);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function baseCountry(profile: CountryProfile = colProfile): CountryRuntimeState {
  return createInitialState(profile).country;
}

function basePolicies(profile: CountryProfile = colProfile): DiscretePoliciesState {
  return createInitialDiscretePolicies(profile);
}

function basePolitics(profile: CountryProfile = colProfile): PoliticsV2State {
  const country = baseCountry(profile);
  return createInitialPoliticsV2(profile, country);
}

function promisesById(promises: readonly MandatePromise[], id: string): MandatePromise {
  const found = promises.find((promise) => promise.id === id);
  if (found === undefined) throw new Error(`Promesa "${id}" ausente`);
  return found;
}

function makePromise(overrides: Partial<MandatePromise>): MandatePromise {
  return {
    id: "p1",
    title: "Promesa de prueba",
    description: "Descripción de prueba",
    deadlineTick: 192,
    status: "active",
    ...overrides,
  };
}

function makeParties(overrides?: Partial<Party>[]): Party[] {
  const base: Party[] = [
    {
      id: "left",
      name: "Izquierda Social",
      ideology: { economic: -0.6, institutional: -0.2 },
      seatShare: 0.55,
      affinity: 60,
      inGovernment: true,
      disallowedBudgetAusterity: ["welfare"],
    },
    {
      id: "center",
      name: "Centro Renovador",
      ideology: { economic: 0.05, institutional: 0 },
      seatShare: 0.25,
      affinity: 50,
      inGovernment: false,
    },
    {
      id: "right",
      name: "Derecha Liberal",
      ideology: { economic: 0.7, institutional: 0.3 },
      seatShare: 0.2,
      affinity: 45,
      inGovernment: false,
      disallowedTaxLevels: ["extreme"],
    },
  ];
  return base.map((party, index) => ({
    ...party,
    ideology: { ...party.ideology },
    ...(overrides?.[index] ?? {}),
  }));
}

function politicsWith(parties: Party[], overrides: Partial<PoliticsV2State> = {}): PoliticsV2State {
  return PoliticsV2StateSchema.parse({
    regimeType: "democracy",
    parties,
    enactedLaws: DEFAULT_ENACTED_LAWS,
    weeksUntilElection: 192,
    electionIntervalWeeks: 192,
    ...overrides,
  });
}

describe("politicsV2: inicialización", () => {
  it("crea estado inicial desde el perfil sin mutarlo y con 2–3 promesas", () => {
    const profileBefore = clone(colProfile);
    const country = baseCountry();
    const countryBefore = clone(country);
    const politics = createInitialPoliticsV2(colProfile, country);

    expect(PoliticsV2StateSchema.safeParse(politics).success).toBe(true);
    expect(politics.regimeType).toBe("democracy");
    expect(politics.electionIntervalWeeks).toBe(192);
    expect(politics.weeksUntilElection).toBe(192);
    expect(politics.gdpPerCapitaAtTermStart).toBe(country.economy.gdpPerCapitaPppUsd);
    expect(politics.enactedLaws).toEqual(colProfile.initialEnactedLaws ?? DEFAULT_ENACTED_LAWS);
    expect(politics.mandatePromises.length).toBeGreaterThanOrEqual(2);
    expect(politics.mandatePromises.length).toBeLessThanOrEqual(3);
    for (const promise of politics.mandatePromises) {
      expect(promise.status).toBe("active");
      expect(promise.deadlineTick).toBe(192);
    }
    expect(politics.parties).toEqual(colProfile.parties);
    expect(politics.parties[0]).not.toBe(colProfile.parties?.[0]);
    expect(colProfile).toEqual(profileBefore);
    expect(country).toEqual(countryBefore);
  });

  it("maneja perfiles sin partidos (RDM) sin lanzar error", () => {
    const politics = createInitialPoliticsV2(rdmProfile, baseCountry(rdmProfile));
    expect(politics.parties).toEqual([]);
    expect(politics.mandatePromises).toEqual([]);
    expect(politics.regimeType).toBe("hybrid");
    expect(PoliticsV2StateSchema.safeParse(politics).success).toBe(true);
    expect(politics.gdpPerCapitaAtTermStart).toBe(rdmProfile.economy.gdpPerCapitaPppUsd);
  });

  it("usa DEFAULT_ENACTED_LAWS si el perfil no declara leyes iniciales", () => {
    const profile = CountryProfileSchema.parse({
      ...COL,
      initialEnactedLaws: undefined,
    });
    const politics = createInitialPoliticsV2(profile);
    expect(politics.enactedLaws).toEqual(DEFAULT_ENACTED_LAWS);
  });
});

describe("politicsV2: lectura de métricas y promesas", () => {
  it("lee métricas conocidas de forma segura y devuelve undefined si faltan", () => {
    const country = baseCountry();
    expect(readPromiseMetric(country, "economy.inflationRate")).toBe(country.economy.inflationRate);
    expect(readPromiseMetric(country, "economy.unemploymentRate")).toBe(country.economy.unemploymentRate);
    expect(readPromiseMetric(country, "economy.gdpPerCapitaPppUsd")).toBe(
      country.economy.gdpPerCapitaPppUsd,
    );
    expect(readPromiseMetric(country, "politics.socialStability")).toBe(
      country.politics.socialStability,
    );
    expect(readPromiseMetric(country, "security.securityIndex")).toBe(
      country.security.securityIndex,
    );
    expect(readPromiseMetric(country, "fiscal.debtToGdpRatio")).toBe(
      country.fiscal.debtToGdpRatio,
    );
    expect(readPromiseMetric(country, "investmentClimate")).toBe(country.investmentClimate);
    expect(readPromiseMetric(country, "regions.averageRegionalOrder")).toBeUndefined();
    expect(readPromiseMetric(country, "metrica.desconocida")).toBeUndefined();
  });

  it("evalúa requiredLawId, requiredBudgetBlock, operadores y desconocidos", () => {
    const country = baseCountry();
    const policies = basePolicies();
    const laws: EnactedLaws = {
      ...DEFAULT_ENACTED_LAWS,
      tax_structure: "tax_pro_corporate_investment",
    };

    const lawPromise = makePromise({ requiredLawId: "tax_pro_corporate_investment" });
    expect(isMandatePromiseConditionMet(lawPromise, country, laws, policies)).toBe(true);
    expect(
      isMandatePromiseConditionMet(
        makePromise({ requiredLawId: "tax_progressive_direct" }),
        country,
        laws,
        policies,
      ),
    ).toBe(false);

    const welfareExpansion = {
      ...policies,
      budgetLevels: { ...policies.budgetLevels, welfare: "expansion" as const },
    };
    const budgetPromise = makePromise({
      requiredBudgetBlock: "welfare",
      requiredBudgetMinLevel: "expansion",
    });
    expect(isMandatePromiseConditionMet(budgetPromise, country, laws, welfareExpansion)).toBe(true);
    expect(isMandatePromiseConditionMet(budgetPromise, country, laws, policies)).toBe(false);

    const inflation = country.economy.inflationRate;
    for (const [operator, threshold, expected] of [
      [">=", inflation, true],
      ["<=", inflation, true],
      [">", inflation, false],
      ["<", inflation, false],
    ] as const) {
      const promise = makePromise({ metric: "economy.inflationRate", operator, threshold });
      expect(isMandatePromiseConditionMet(promise, country, laws, policies)).toBe(expected);
    }
    expect(
      isMandatePromiseConditionMet(
        makePromise({ metric: "metrica.desconocida", operator: ">=", threshold: 0 }),
        country,
        laws,
        policies,
      ),
    ).toBe(false);
  });

  it("cumple una promesa antes del plazo, otorga bono único y actualiza afinidad", () => {
    const country = baseCountry();
    const policies = basePolicies();
    const promise = makePromise({
      id: "cumplida",
      requiredBudgetBlock: "welfare",
      requiredBudgetMinLevel: "maintenance",
    });
    const result = evaluateMandatePromises(country, [promise], DEFAULT_ENACTED_LAWS, policies, 10);
    expect(result.promises[0]?.status).toBe("fulfilled");
    expect(result.newlyFulfilledIds).toEqual(["cumplida"]);
    expect(result.approvalDelta).toBe(ENGINE_CONFIG.politicsV2.promises.fulfilledApprovalBonus);
    expect(result.stabilityDelta).toBe(ENGINE_CONFIG.politicsV2.promises.fulfilledStabilityBonus);
    expect(result.affinityDelta).toBe(ENGINE_CONFIG.politicsV2.promises.fulfilledAffinityBonus);

    const repeat = evaluateMandatePromises(
      country,
      result.promises,
      DEFAULT_ENACTED_LAWS,
      policies,
      11,
    );
    expect(repeat.promises[0]?.status).toBe("fulfilled");
    expect(repeat.newlyFulfilledIds).toEqual([]);
    expect(repeat.approvalDelta).toBe(0);
  });

  it("penaliza levemente a mitad de mandato y quiebra la promesa en el plazo", () => {
    const country = baseCountry();
    const policies = basePolicies();
    const promise = makePromise({ id: "incumplida", deadlineTick: 192 });
    const unmet = {
      ...promise,
      metric: "economy.inflationRate",
      operator: "<=" as const,
      threshold: -1,
    };

    const before = evaluateMandatePromises(country, [unmet], DEFAULT_ENACTED_LAWS, policies, 95);
    expect(before.approvalDelta).toBe(0);
    expect(before.promises[0]?.status).toBe("active");

    const midterm = evaluateMandatePromises(country, [unmet], DEFAULT_ENACTED_LAWS, policies, 96);
    expect(midterm.approvalDelta).toBe(-ENGINE_CONFIG.politicsV2.promises.midtermApprovalPenalty);
    expect(midterm.stabilityDelta).toBe(-ENGINE_CONFIG.politicsV2.promises.midtermStabilityPenalty);
    expect(midterm.promises[0]?.status).toBe("active");

    const again = evaluateMandatePromises(country, [unmet], DEFAULT_ENACTED_LAWS, policies, 97);
    expect(again.approvalDelta).toBe(0);

    const expired = evaluateMandatePromises(country, [unmet], DEFAULT_ENACTED_LAWS, policies, 192);
    expect(expired.promises[0]?.status).toBe("broken");
    expect(expired.newlyBrokenIds).toEqual(["incumplida"]);
    expect(expired.approvalDelta).toBe(-ENGINE_CONFIG.politicsV2.promises.brokenApprovalPenalty);
    expect(expired.affinityDelta).toBe(-ENGINE_CONFIG.politicsV2.promises.brokenAffinityPenalty);
  });
});

describe("politicsV2: restricciones y modificadores ideológicos", () => {
  it("penaliza a un gobierno socialdemócrata con Bienestar en austeridad", () => {
    const parties = makeParties([
      { id: "left", inGovernment: true, disallowedBudgetAusterity: ["welfare"] },
      { id: "center", inGovernment: false },
      { id: "right", inGovernment: false },
    ]);
    const politics = politicsWith(parties);
    const policies: DiscretePoliciesState = {
      ...basePolicies(),
      budgetLevels: { ...basePolicies().budgetLevels, welfare: "austerity" },
    };
    const result = evaluateGovernmentIdeologyModifiers(politics, policies);
    expect(result.governingPartyIds).toEqual(["left"]);
    expect(result.weightedIdeology.economic).toBeCloseTo(-0.6, 5);
    expect(result.violations.some((v) => v.kind === "budget_austerity")).toBe(true);
    expect(result.violations.some((v) => v.id.includes("welfare"))).toBe(true);
    const weeklyApproval = -ENGINE_CONFIG.politicsV2.ideology.violationApprovalPenaltyAnnual / 48;
    expect(result.approvalDelta).toBeCloseTo(weeklyApproval, 10);
    expect(result.stabilityDelta).toBeCloseTo(
      -ENGINE_CONFIG.politicsV2.ideology.violationStabilityPenaltyAnnual / 48,
      10,
    );
    const leftAffinity = result.affinityDeltas.find((entry) => entry.partyId === "left");
    expect(leftAffinity?.delta).toBeCloseTo(
      -ENGINE_CONFIG.politicsV2.ideology.violationAffinityPenaltyAnnual / 48,
      10,
    );
  });

  it("penaliza a un gobierno liberal con carga tributaria extrema aunque no declare lista explícita", () => {
    const parties = makeParties([
      { id: "left", inGovernment: false },
      { id: "center", inGovernment: false },
      { id: "right", inGovernment: true, ideology: { economic: 0.7, institutional: 0.3 }, seatShare: 0.6 },
      { id: "left", inGovernment: false },
      { id: "center", inGovernment: false, seatShare: 0.2 },
    ]);
    // Ajustamos una coalición liberal con 3 partidos para mantener suma 1.0.
    const liberalParties: Party[] = [
      { ...parties[2]!, seatShare: 0.55, disallowedTaxLevels: undefined },
      { ...parties[0]!, seatShare: 0.3, inGovernment: false },
      { ...parties[1]!, seatShare: 0.15, inGovernment: false },
    ];
    const politics = politicsWith(liberalParties);
    const policies: DiscretePoliciesState = { ...basePolicies(), taxLevel: "extreme" };
    const result = evaluateGovernmentIdeologyModifiers(politics, policies);
    expect(result.weightedIdeology.economic).toBeCloseTo(0.7, 5);
    expect(result.violations.some((v) => v.kind === "ideology")).toBe(true);
    expect(result.violations.some((v) => v.id.includes("extreme"))).toBe(true);
    expect(result.approvalDelta).toBeLessThan(0);
  });

  it("penaliza restricciones explícitas de partidos y otorga bonos de alineación", () => {
    const parties = makeParties();
    const politics = politicsWith(parties);
    const policies: DiscretePoliciesState = {
      ...basePolicies(),
      taxLevel: "extreme",
      budgetLevels: { ...basePolicies().budgetLevels, welfare: "austerity" },
    };
    const penalties = evaluateGovernmentIdeologyModifiers(politics, policies);
    expect(penalties.violations.length).toBeGreaterThan(0);
    expect(penalties.alignment.active).toBe(false);

    const alignedPolicies: DiscretePoliciesState = {
      ...basePolicies(),
      budgetLevels: { ...basePolicies().budgetLevels, welfare: "expansion" },
    };
    const aligned = evaluateGovernmentIdeologyModifiers(politics, alignedPolicies);
    expect(aligned.violations).toEqual([]);
    expect(aligned.alignment.active).toBe(true);
    expect(aligned.alignment.label).toContain("socialdemócrata");
    expect(aligned.approvalDelta).toBeCloseTo(
      ENGINE_CONFIG.politicsV2.ideology.alignmentApprovalBonusAnnual / 48,
      10,
    );
    expect(aligned.affinityDeltas.find((entry) => entry.partyId === "left")?.delta).toBeCloseTo(
      ENGINE_CONFIG.politicsV2.ideology.alignmentAffinityBonusAnnual / 48,
      10,
    );
  });
});

describe("politicsV2: paso semanal, pureza y determinismo", () => {
  it("es puro, inmutable y determinista", () => {
    const country = baseCountry();
    const politics = basePolitics();
    const policies = basePolicies();
    const countryBefore = clone(country);
    const politicsBefore = clone(politics);
    const policiesBefore = clone(policies);

    const first = stepPoliticsV2(country, politics, policies, 10);
    const second = stepPoliticsV2(country, politics, policies, 10);

    expect(first).toEqual(second);
    expect(country).toEqual(countryBefore);
    expect(politics).toEqual(politicsBefore);
    expect(policies).toEqual(policiesBefore);
    expect(first.country).not.toBe(country);
    expect(first.politicsV2).not.toBe(politics);
    expect(first.country.politicsV2).toEqual(first.politicsV2);
  });

  it("explica exactamente approval/stability con sus drivers y suma deltas", () => {
    const parties = makeParties();
    const politics = politicsWith(parties, {
      mandatePromises: [
        makePromise({
          id: "welfare_ok",
          requiredBudgetBlock: "welfare",
          requiredBudgetMinLevel: "maintenance",
          deadlineTick: 192,
        }),
      ],
    });
    const policies: DiscretePoliciesState = {
      ...basePolicies(),
      budgetLevels: { ...basePolicies().budgetLevels, welfare: "austerity" },
    };
    const country = baseCountry();
    const result = stepPoliticsV2(country, politics, policies, 20);

    const approvalDriverSum = result.approval.drivers.reduce((sum, driver) => sum + driver.delta, 0);
    expect(result.approval.previous + approvalDriverSum).toBeCloseTo(result.approval.value, 10);
    expect(result.approval.value - result.approval.previous).toBeCloseTo(
      result.ideologyEvaluation.approvalDelta + result.mandateEvaluation.approvalDelta,
      10,
    );
    const stabilityDriverSum = result.stability.drivers.reduce((sum, driver) => sum + driver.delta, 0);
    expect(result.stability.previous + stabilityDriverSum).toBeCloseTo(result.stability.value, 10);
    expect(result.country.politics.governmentApproval).toBe(result.approval.value);
    expect(result.country.politics.socialStability).toBe(result.stability.value);
    const freshMetric = createTrackedMetric(result.approval.previous, result.approval.drivers);
    expect(freshMetric.value).toBeCloseTo(result.approval.value, 10);
  });

  it("cumplir una promesa sube aprobación, estabilidad y afinidad del partido gobernante", () => {
    const parties = makeParties();
    const politics = politicsWith(parties, {
      mandatePromises: [
        makePromise({
          id: "ok",
          requiredBudgetBlock: "welfare",
          requiredBudgetMinLevel: "maintenance",
        }),
      ],
    });
    const country = baseCountry();
    const result = stepPoliticsV2(country, politics, basePolicies(), 5);
    expect(result.mandateEvaluation.promises[0]?.status).toBe("fulfilled");
    expect(result.approval.value).toBeGreaterThan(country.politics.governmentApproval);
    expect(result.stability.value).toBeGreaterThan(country.politics.socialStability);
    const leftDelta = result.partyAffinityDeltas.find((entry) => entry.partyId === "left");
    expect(leftDelta?.delta).toBeGreaterThan(0);
    const rightDelta = result.partyAffinityDeltas.find((entry) => entry.partyId === "right");
    expect(rightDelta?.delta).toBe(0);
  });

  it("no celebra elecciones en autocracia e híbridos y mantiene el calendario", () => {
    for (const regime of ["autocracy", "hybrid"] as const) {
      const parties = makeParties();
      const politics = politicsWith(parties, { regimeType: regime });
      let country = baseCountry();
      let state = politics;
      let electionCount = 0;
      for (let tick = 0; tick < 260; tick += 1) {
        const result = stepPoliticsV2(country, state, basePolicies(), tick);
        country = result.country;
        state = result.politicsV2;
        if (result.electionOccurred) electionCount += 1;
      }
      expect(electionCount).toBe(0);
      expect(state.weeksUntilElection).toBe(192);
      expect(state.regimeType).toBe(regime);
      expect(PoliticsV2StateSchema.safeParse(state).success).toBe(true);
    }
  });
});

describe("politicsV2: ciclo electoral democrático", () => {
  it("celebra elecciones exactamente a las 192 semanas con conservación exacta de escaños", () => {
    let country = baseCountry();
    let politics = basePolitics();
    let electionTick = -1;
    let summary: ReturnType<typeof stepPoliticsV2>["electionSummary"];
    let result: ReturnType<typeof stepPoliticsV2> | undefined;

    for (let tick = 0; tick < 192; tick += 1) {
      result = stepPoliticsV2(country, politics, basePolicies(), tick);
      country = result.country;
      politics = result.politicsV2;
      if (result.electionOccurred) {
        expect(electionTick).toBe(-1);
        electionTick = tick;
        summary = result.electionSummary;
      }
    }

    expect(electionTick).toBe(191);
    expect(summary).toBeDefined();
    expect(summary?.postElectionTransition).toBe(true);
    expect(summary?.coalitionPartyIds.length).toBeGreaterThanOrEqual(1);
    expect(summary?.coalitionPartyIds).toContain(summary?.winnerPartyId);
    expect(summary?.mandatePromises.length).toBeGreaterThanOrEqual(2);
    expect(summary?.mandatePromises.length).toBeLessThanOrEqual(3);
    for (const promise of summary?.mandatePromises ?? []) {
      expect(promise.status).toBe("active");
      expect(promise.deadlineTick).toBe(electionTick + 192);
    }
    expect(InboxMessageSchema.safeParse(summary?.inboxMessage).success).toBe(true);

    const parties = politics.parties;
    expect(PartiesListSchema.safeParse(parties).success).toBe(true);
    const seatSum = parties.reduce((sum, party) => sum + party.seatShare, 0);
    expect(Math.abs(seatSum - 1)).toBeLessThan(1e-6);
    for (const party of parties) {
      expect(party.seatShare).toBeGreaterThanOrEqual(ENGINE_CONFIG.politicsV2.minSeatShare - 1e-9);
      expect(party.seatShare).toBeLessThanOrEqual(ENGINE_CONFIG.politicsV2.maxSeatShare + 1e-9);
    }
    expect(politics.weeksUntilElection).toBe(192);
    expect(politics.recentScandals).toBe(0);
    expect(politics.gdpPerCapitaAtTermStart).toBe(country.economy.gdpPerCapitaPppUsd);
    expect(politics.mandatePromises).toEqual(summary?.mandatePromises);

    const coalitionShare = parties
      .filter((party) => party.inGovernment)
      .reduce((sum, party) => sum + party.seatShare, 0);
    expect(coalitionShare).toBeGreaterThan(ENGINE_CONFIG.politicsV2.majorityThreshold - 1e-9);
    const leader = [...parties].sort((a, b) => b.seatShare - a.seatShare)[0];
    expect(leader?.inGovernment).toBe(true);

    for (const partyResult of summary?.partyResults ?? []) {
      expect(partyResult.seatDelta).toBeCloseTo(
        partyResult.newSeatShare - partyResult.previousSeatShare,
        10,
      );
    }
    expect(result?.country.id).toBe("COL");
    expect(result?.country.playable).toBe(true);
  });

  it("un mal desempeño cambia la coalición gobernante sin perder el control del país", () => {
    const parties = makeParties([
      { id: "left", inGovernment: true, seatShare: 0.45, affinity: 40 },
      { id: "center", inGovernment: false, seatShare: 0.35, affinity: 55 },
      { id: "right", inGovernment: false, seatShare: 0.2, affinity: 70 },
    ]);
    const politics = politicsWith(parties, {
      gdpPerCapitaAtTermStart: 6200 * 1.5,
      recentScandals: 3,
      mandatePromises: [
        makePromise({ id: "b1", status: "broken" }),
        makePromise({ id: "b2", status: "broken" }),
      ],
    });
    const country = baseCountry();
    country.politics.governmentApproval = 12;
    country.politics.socialStability = 20;
    country.economy.inflationRate = 0.35;
    country.economy.unemploymentRate = 0.28;
    country.economy.gdpPerCapitaPppUsd = 6200 * 0.85;
    country.security.securityIndex = 30;

    const election = runDemocraticElection(country, politics, basePolicies(), 191);
    expect(election.electionSummary).toBeDefined();
    expect(election.electionSummary?.performance).toBeLessThan(0);
    expect(election.electionSummary?.winnerPartyId).not.toBe("left");
    expect(election.electionSummary?.governmentChanged).toBe(true);
    expect(election.politicsV2.parties.find((party) => party.id === "left")?.inGovernment).toBe(
      false,
    );
    const newLeader = [...election.politicsV2.parties].sort(
      (a, b) => b.seatShare - a.seatShare,
    )[0];
    expect(newLeader?.id).toBe(election.electionSummary?.winnerPartyId);
    expect(election.politicsV2.regimeType).toBe("democracy");
    const seatSum = election.politicsV2.parties.reduce((sum, party) => sum + party.seatShare, 0);
    expect(Math.abs(seatSum - 1)).toBeLessThan(1e-6);
    // El jugador conserva el país: no hay estado de derrota ni cambio de ID.
    expect(election.politicsV2.weeksUntilElection).toBe(192);
  });

  it("un buen desempeño refuerza al gobierno y la coalición sigue superando 0.5", () => {
    const parties = makeParties([
      { id: "left", inGovernment: true, seatShare: 0.4, affinity: 65 },
      { id: "center", inGovernment: false, seatShare: 0.33, affinity: 55 },
      { id: "right", inGovernment: false, seatShare: 0.27, affinity: 40 },
    ]);
    const politics = politicsWith(parties, {
      gdpPerCapitaAtTermStart: 5000,
      mandatePromises: [
        makePromise({ id: "f1", status: "fulfilled" }),
        makePromise({ id: "f2", status: "fulfilled" }),
      ],
    });
    const country = baseCountry();
    country.politics.governmentApproval = 75;
    country.economy.inflationRate = 0.02;
    country.economy.unemploymentRate = 0.05;
    country.economy.gdpPerCapitaPppUsd = 6000;
    country.security.securityIndex = 78;

    const election = runDemocraticElection(country, politics, basePolicies(), 191);
    const summary = election.electionSummary;
    expect(summary?.winnerPartyId).toBe("left");
    expect(summary?.performance).toBeGreaterThan(0);
    expect(summary?.governmentChanged).toBe(false);
    const left = election.politicsV2.parties.find((party) => party.id === "left");
    expect(left?.seatShare).toBeGreaterThan(0.4);
    const coalitionShare = election.politicsV2.parties
      .filter((party) => party.inGovernment)
      .reduce((sum, party) => sum + party.seatShare, 0);
    expect(coalitionShare).toBeGreaterThan(0.5);
  });

  it("coalición con partido ideológicamente más cercano si el líder no tiene mayoría", () => {
    const parties = makeParties([
      { id: "leader", name: "Líder", ideology: { economic: 0.1, institutional: 0.1 }, seatShare: 0.35, affinity: 50, inGovernment: true },
      { id: "far", name: "Lejano", ideology: { economic: -0.9, institutional: -0.8 }, seatShare: 0.31, affinity: 50, inGovernment: false },
      { id: "near", name: "Cercano", ideology: { economic: 0.2, institutional: 0.15 }, seatShare: 0.34, affinity: 50, inGovernment: false },
    ]);
    const politics = politicsWith(parties);
    const country = baseCountry();
    country.politics.governmentApproval = 75;
    country.politics.socialStability = 65;
    country.economy.inflationRate = 0.02;
    country.economy.unemploymentRate = 0.05;
    country.economy.gdpPerCapitaPppUsd = politics.gdpPerCapitaAtTermStart ?? 6543.9;
    country.security.securityIndex = 75;
    const election = runDemocraticElection(country, politics, basePolicies(), 191);
    const summary = election.electionSummary;
    expect(summary?.winnerPartyId).toBe("leader");
    expect(summary?.coalitionPartyIds).toEqual(["leader", "near"]);
  });

  it("normaliza cualquier resultado a 1.0 y respeta cotas en 25 escenarios", () => {
    let seed = 1;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let scenario = 0; scenario < 25; scenario += 1) {
      const raw = [next(), next(), next(), next()].map((value) => 0.05 + value);
      const total = raw.reduce((sum, value) => sum + value, 0);
      const shares = raw.map((value) => value / total);
      const parties: Party[] = shares.map((seatShare, index) => ({
        id: `p${index}`,
        name: `Partido ${index}`,
        ideology: { economic: -1 + (2 * index) / (shares.length - 1), institutional: 0 },
        seatShare,
        affinity: 40 + next() * 20,
        inGovernment: index === 0,
      }));
      const politics = politicsWith(parties, {
        weeksUntilElection: 0,
        regimeType: "democracy",
      });
      const country = baseCountry();
      country.politics.governmentApproval = Math.round(next() * 100);
      country.economy.inflationRate = next() * 0.35;
      country.economy.unemploymentRate = next() * 0.25;
      country.economy.gdpPerCapitaPppUsd =
        (country.economy.gdpPerCapitaPppUsd ?? 1000) * (0.8 + next() * 0.5);
      country.security.securityIndex = next() * 100;
      const election = runDemocraticElection(country, politics, basePolicies(), 191);
      const nextParties = election.politicsV2.parties;
      expect(PartiesListSchema.safeParse(nextParties).success).toBe(true);
      const sum = nextParties.reduce((acc, party) => acc + party.seatShare, 0);
      expect(Math.abs(sum - 1)).toBeLessThan(1e-6);
      for (const party of nextParties) {
        expect(party.seatShare).toBeGreaterThanOrEqual(ENGINE_CONFIG.politicsV2.minSeatShare - 1e-9);
        expect(party.seatShare).toBeLessThanOrEqual(ENGINE_CONFIG.politicsV2.maxSeatShare + 1e-9);
      }
    }
  });

  it("maneja una democracia sin partidos sin lanzar error", () => {
    const politics = politicsWith([], { weeksUntilElection: 1 });
    const country = baseCountry();
    const result = stepPoliticsV2(country, politics, basePolicies(), 0);
    expect(result.electionOccurred).toBe(false);
    expect(result.politicsV2.parties).toEqual([]);
    expect(result.politicsV2.weeksUntilElection).toBe(192);
    expect(PoliticsV2StateSchema.safeParse(result.politicsV2).success).toBe(true);
  });
});
