import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import type { TrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import { createInitialCrisesState } from "../src/schema/crises";
import {
  DEFAULT_ENACTED_LAWS,
  PoliticsV2StateSchema,
  type EnactedLaws,
  type Party,
  type PoliticsV2State,
} from "../src/schema/reforms";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { GameOverStateSchema } from "../src/schema/worldState";
import {
  evaluateAcuteCrisisDefeat,
  getActiveCrisisCountdowns,
  getCrisisDefeatWindow,
} from "../src/systems/crises";
import {
  consolidateAutocracy,
  getRegimeModifiers,
  restoreDemocracy,
  stepRegimeAndCivilWar,
} from "../src/systems/regimeAndCivilWar";

const profile = CountryProfileSchema.parse(COL);
const baseCountry = createInitialState(profile).country;
const baseParties: Party[] = profile.parties ?? [];
const thresholds = ENGINE_CONFIG.regimeAndCivilWar.thresholds;

function calmParties(): Party[] {
  return [
    {
      id: "p1",
      name: "Partido Centro A",
      ideology: { economic: -0.05, institutional: 0.05 },
      seatShare: 0.4,
      affinity: 75,
      inGovernment: true,
    },
    {
      id: "p2",
      name: "Partido Centro B",
      ideology: { economic: 0.05, institutional: -0.05 },
      seatShare: 0.35,
      affinity: 70,
      inGovernment: false,
    },
    {
      id: "p3",
      name: "Partido Centro C",
      ideology: { economic: 0, institutional: 0 },
      seatShare: 0.25,
      affinity: 65,
      inGovernment: false,
    },
  ];
}

function polarizedParties(): Party[] {
  return [
    {
      id: "p1",
      name: "Gobierno",
      ideology: { economic: 0, institutional: 0 },
      seatShare: 0.2,
      affinity: 80,
      inGovernment: true,
    },
    {
      id: "p2",
      name: "Extremo A",
      ideology: { economic: -1, institutional: -1 },
      seatShare: 0.4,
      affinity: 0,
      inGovernment: false,
    },
    {
      id: "p3",
      name: "Extremo B",
      ideology: { economic: 1, institutional: 1 },
      seatShare: 0.4,
      affinity: 0,
      inGovernment: false,
    },
  ];
}

function makePolitics(
  overrides: Partial<PoliticsV2State> = {},
  laws: Partial<EnactedLaws> = {},
): PoliticsV2State {
  return PoliticsV2StateSchema.parse({
    regimeType: "democracy",
    parties: calmParties(),
    enactedLaws: { ...DEFAULT_ENACTED_LAWS, ...laws },
    weeksUntilElection: 100,
    autocraticDrift: 0,
    ...overrides,
  });
}

function withState(
  country: CountryRuntimeState,
  values: { stability?: number; security?: number } = {},
): CountryRuntimeState {
  return {
    ...country,
    politics: {
      ...country.politics,
      ...(values.stability === undefined ? {} : { socialStability: values.stability }),
    },
    security: {
      ...country.security,
      ...(values.security === undefined ? {} : { securityIndex: values.security }),
    },
  };
}

function expectDriverSum(metric: TrackedMetric): void {
  const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
  expect(sum).toBeCloseTo(metric.value - metric.previous, 9);
}

const authoritarianLaws: Partial<EnactedLaws> = {
  security_rule_of_law: "security_state_of_exception",
  monetary_institution: "monetary_executive_subordinated",
  market_framework: "market_state_capitalism",
};

const counterweightLaws: Partial<EnactedLaws> = {
  security_rule_of_law: "security_rights_based",
  monetary_institution: "monetary_independent_cb",
  market_framework: "market_free_enterprise",
};

describe("getRegimeModifiers", () => {
  it("calibra el trade-off democracia ↔ híbrido ↔ autocracia", () => {
    const democracy = getRegimeModifiers("democracy");
    const hybrid = getRegimeModifiers("hybrid");
    const autocracy = getRegimeModifiers("autocracy");

    expect(democracy.privateDevMultiplier).toBeGreaterThan(1);
    expect(hybrid.privateDevMultiplier).toBeCloseTo(0.96, 2);
    expect(autocracy.privateDevMultiplier).toBeLessThan(hybrid.privateDevMultiplier);
    expect(democracy.corruptionDelta).toBeLessThan(0);
    expect(hybrid.corruptionDelta).toBeGreaterThan(0);
    expect(autocracy.corruptionDelta).toBeGreaterThan(hybrid.corruptionDelta);
    expect(autocracy.reformSpeedMultiplier).toBeGreaterThan(democracy.reformSpeedMultiplier);
    expect(democracy.legislativeSpeedMultiplier).toBe(1);
  });

  it("aplica fricción externa ante leyes autoritarias o deriva alta", () => {
    const clean = getRegimeModifiers("democracy", {
      enactedLaws: DEFAULT_ENACTED_LAWS,
      autocraticDrift: 0,
    });
    const withAbuse = getRegimeModifiers("autocracy", {
      enactedLaws: { ...DEFAULT_ENACTED_LAWS, ...authoritarianLaws },
      autocraticDrift: 60,
    });
    expect(clean.externalFrictionPenalty).toBe(0);
    expect(withAbuse.externalFrictionPenalty).toBeGreaterThan(0);

    const autocracyClean = getRegimeModifiers("autocracy", {
      enactedLaws: DEFAULT_ENACTED_LAWS,
      autocraticDrift: 0,
    });
    expect(withAbuse.externalFrictionPenalty).toBeGreaterThan(
      autocracyClean.externalFrictionPenalty,
    );
  });
});

describe("stepRegimeAndCivilWar — deriva y transición", () => {
  it("sube la deriva al promulgar y mantener leyes concentradoras con drivers trazables", () => {
    const politics = makePolitics({ autocraticDrift: 20 }, authoritarianLaws);
    const country = withState(baseCountry, { stability: 70, security: 70 });

    const first = stepRegimeAndCivilWar(country, politics, 1, {
      enactedLawDelta: 30,
    });
    expect(first.autocraticDrift.previous).toBe(20);
    expect(first.autocraticDrift.value).toBeGreaterThan(50);
    expectDriverSum(first.autocraticDrift);
    expect(
      first.autocraticDrift.drivers.some((driver) => driver.id === "law_promulgation"),
    ).toBe(true);

    const second = stepRegimeAndCivilWar(first.country, first.politicsV2, 2);
    expect(second.autocraticDrift.value).toBeGreaterThan(first.autocraticDrift.value);
    expect(
      second.autocraticDrift.drivers.some(
        (driver) => driver.id === "authoritarian_laws_pressure",
      ),
    ).toBe(true);
    expectDriverSum(second.autocraticDrift);
    expect(second.country.politicsV2?.autocraticDrift).toBe(second.politicsV2.autocraticDrift);
  });

  it("baja la deriva con leyes garantistas y contrapesos", () => {
    const politics = makePolitics({ autocraticDrift: 50 }, counterweightLaws);
    const result = stepRegimeAndCivilWar(withState(baseCountry, { stability: 70 }), politics, 1);
    expect(result.autocraticDrift.value).toBeLessThan(50);
    expect(
      result.autocraticDrift.drivers.some(
        (driver) => driver.id === "counterweight_laws_pressure",
      ),
    ).toBe(true);
    expectDriverSum(result.autocraticDrift);
  });

  it("transiciona de democracia a híbrido y autocracia al cruzar 80 con estabilidad alta", () => {
    const politics = makePolitics({ autocraticDrift: 79.5 }, authoritarianLaws);
    const country = withState(baseCountry, { stability: 75, security: 75 });

    const crossed = stepRegimeAndCivilWar(country, politics, 1);
    expect(crossed.autocraticDrift.value).toBeGreaterThanOrEqual(
      thresholds.consolidateAutocracy,
    );
    expect(crossed.canConsolidateAutocracy).toBe(true);
    expect(crossed.regimeType).toBe("democracy");
    expect(crossed.civilWarActive).toBe(false);

    const toHybrid = consolidateAutocracy(crossed.country, crossed.politicsV2, 2);
    expect(toHybrid.consolidationBlocked).toBe(false);
    expect(toHybrid.regimeType).toBe("hybrid");
    expect(toHybrid.regimeTransitioned).toBe(true);
    expect(toHybrid.civilWarActive).toBe(false);

    const toAutocracy = consolidateAutocracy(toHybrid.country, toHybrid.politicsV2, 3);
    expect(toAutocracy.regimeType).toBe("autocracy");
    expect(toAutocracy.regimeModifiers.regimeType).toBe("autocracy");
    expect(toAutocracy.civilWarActive).toBe(false);
  });

  it("tras consolidar híbrido a autocracia, canConsolidateAutocracy es false", () => {
    const politics = makePolitics(
      { regimeType: "hybrid", autocraticDrift: 79.5 },
      authoritarianLaws,
    );
    const result = stepRegimeAndCivilWar(
      withState(baseCountry, { stability: 75, security: 75 }),
      politics,
      1,
      { consolidateRegimeTransition: true },
    );
    expect(result.regimeType).toBe("autocracy");
    expect(result.regimeTransitioned).toBe(true);
    expect(result.canConsolidateAutocracy).toBe(false);
  });

  it("bloquea la consolidación explícita por debajo de 80 y consolida automáticamente en deriva sostenida", () => {
    const low = makePolitics({ autocraticDrift: 40 }, authoritarianLaws);
    const blocked = consolidateAutocracy(
      withState(baseCountry, { stability: 75, security: 75 }),
      low,
      1,
    );
    expect(blocked.consolidationBlocked).toBe(true);
    expect(blocked.regimeType).toBe("democracy");

    const extreme = makePolitics({ autocraticDrift: 89.5 }, authoritarianLaws);
    const auto = stepRegimeAndCivilWar(
      withState(baseCountry, { stability: 75, security: 75 }),
      extreme,
      1,
    );
    expect(auto.regimeType).toBe("hybrid");
    expect(auto.autoConsolidated).toBe(true);
  });

  it("desescala por debajo del umbral de retorno al caer la deriva", () => {
    const politics = makePolitics(
      { regimeType: "autocracy", autocraticDrift: 30.2 },
      counterweightLaws,
    );
    const result = stepRegimeAndCivilWar(
      withState(baseCountry, { stability: 75, security: 75 }),
      politics,
      1,
    );
    expect(result.autocraticDrift.value).toBeLessThan(thresholds.restoreDemocracy);
    expect(result.regimeType).toBe("hybrid");
    expect(result.regimeTransitioned).toBe(true);
  });
});

describe("stepRegimeAndCivilWar — Guerra Civil y derrota", () => {
  it("estalla la Guerra Civil con deriva alta y estabilidad estrictamente menor a 30 durante la transición", () => {
    const politics = makePolitics({ autocraticDrift: 79.5 }, authoritarianLaws);
    const country = withState(baseCountry, { stability: 29.9, security: 60 });
    const result = consolidateAutocracy(country, politics, 5);

    expect(result.civilWarStarted).toBe(true);
    expect(result.civilWarActive).toBe(true);
    expect(result.civilWarCountdownWeeks).toBe(
      ENGINE_CONFIG.regimeAndCivilWar.civilWar.initialCountdownWeeks,
    );
    expect(result.civilWarCountdownWeeks).toBe(16);
    expect(result.defeatState).toBeUndefined();
    expect(result.country.politicsV2?.civilWarActive).toBe(true);

    const stable = stepRegimeAndCivilWar(
      withState(baseCountry, { stability: 30, security: 60 }),
      politics,
      5,
      { consolidateRegimeTransition: true },
    );
    expect(stable.civilWarStarted).toBe(false);
  });

  it("estalla la Guerra Civil con polarización crítica y baja estabilidad", () => {
    const politics = makePolitics(
      { autocraticDrift: 79.5, parties: polarizedParties() },
      authoritarianLaws,
    );
    const country = withState(baseCountry, { stability: 40, security: 60 });
    const result = stepRegimeAndCivilWar(country, politics, 1);

    expect(result.polarization).toBeGreaterThanOrEqual(thresholds.civilWarPolarization);
    expect(result.civilWarStarted).toBe(true);
    expect(result.civilWarCountdownWeeks).toBe(16);
  });

  it("contiene la Guerra Civil al recuperar estabilidad y seguridad o con retroceso institucional", () => {
    const politics = makePolitics({ autocraticDrift: 79.5 }, authoritarianLaws);
    const outbreak = consolidateAutocracy(
      withState(baseCountry, { stability: 25, security: 40 }),
      politics,
      1,
    );
    expect(outbreak.civilWarActive).toBe(true);

    const recovered = withState(outbreak.country, { stability: 60, security: 70 });
    const contained = stepRegimeAndCivilWar(recovered, outbreak.politicsV2, 2);
    expect(contained.civilWarContained).toBe(true);
    expect(contained.civilWarActive).toBe(false);
    expect(contained.civilWarCountdownWeeks).toBeUndefined();
    expect(contained.politicsV2.civilWarCountdownWeeks).toBeUndefined();
    expect(contained.metrics.socialStability.drivers).toEqual([]);

    const outbreakAgain = consolidateAutocracy(
      withState(baseCountry, { stability: 25, security: 40 }),
      politics,
      10,
    );
    const rolledBack = restoreDemocracy(
      outbreakAgain.country,
      outbreakAgain.politicsV2,
      11,
    );
    expect(rolledBack.civilWarContained).toBe(true);
    expect(rolledBack.civilWarActive).toBe(false);
    expect(rolledBack.autocraticDrift.value).toBeLessThan(outbreakAgain.politicsV2.autocraticDrift);
    expect(rolledBack.regimeType).toBe("democracy");
  });

  it("aplica efectos semanales severos y acotados con drivers trazables", () => {
    const politics = makePolitics({ autocraticDrift: 79.5 }, authoritarianLaws);
    const outbreak = consolidateAutocracy(
      withState(baseCountry, { stability: 25, security: 40 }),
      politics,
      1,
    );
    const next = stepRegimeAndCivilWar(outbreak.country, outbreak.politicsV2, 2);

    expect(next.civilWarActive).toBe(true);
    expect(next.country.politics.socialStability).toBeLessThan(
      outbreak.country.politics.socialStability,
    );
    expect(next.country.security.securityIndex).toBeLessThan(
      outbreak.country.security.securityIndex,
    );
    expect(next.country.investmentClimate).toBeLessThan(outbreak.country.investmentClimate);
    expect(next.country.lastMonthlyGdpGrowth).toBeLessThan(
      outbreak.country.lastMonthlyGdpGrowth,
    );
    expectDriverSum(next.metrics.socialStability);
    expectDriverSum(next.metrics.investmentClimate);
    expectDriverSum(next.metrics.securityIndex);
    expectDriverSum(next.metrics.monthlyGdpGrowth);
    expectDriverSum(next.metrics.gdp);
    expect(next.metrics.monthlyGdpGrowth.value).toBeGreaterThanOrEqual(
      ENGINE_CONFIG.economy.minMonthlyGrowth,
    );
    expect(next.politicsV2.civilWarCountdownWeeks).toBe(15);
  });

  it("declara derrota anarchy_civil_war verificable a las 16 semanas", () => {
    const politics = makePolitics({ autocraticDrift: 79.5 }, authoritarianLaws);
    let result = consolidateAutocracy(
      withState(baseCountry, { stability: 25, security: 40 }),
      politics,
      0,
    );
    expect(result.civilWarActive).toBe(true);
    expect(result.civilWarCountdownWeeks).toBe(16);

    for (let week = 1; week <= 15; week += 1) {
      result = stepRegimeAndCivilWar(result.country, result.politicsV2, week);
      expect(result.defeatState).toBeUndefined();
      expect(result.civilWarCountdownWeeks).toBe(16 - week);
    }

    result = stepRegimeAndCivilWar(result.country, result.politicsV2, 16);
    expect(result.civilWarCountdownWeeks).toBe(0);
    expect(result.defeatState).toBeDefined();
    const parsed = GameOverStateSchema.parse(result.defeatState);
    expect(parsed.status).toBe("anarchy_civil_war");
    expect(parsed.cause).toBe("anarchy_civil_war");
    expect(parsed.crisisType).toBe("social");
    expect(parsed.tick).toBe(16);
    expect(parsed.reason).toContain("Guerra Civil");
  });

  it("es inmutable y determinista", () => {
    const country = withState(baseCountry, { stability: 25, security: 40 });
    const politics = makePolitics({ autocraticDrift: 79.5 }, authoritarianLaws);
    const countrySnapshot = structuredClone(country);
    const politicsSnapshot = structuredClone(politics);

    const first = stepRegimeAndCivilWar(country, politics, 3, {
      enactedLawDelta: 5,
    });
    const second = stepRegimeAndCivilWar(country, politics, 3, {
      enactedLawDelta: 5,
    });

    expect(country).toEqual(countrySnapshot);
    expect(politics).toEqual(politicsSnapshot);
    expect(first).toEqual(second);
    expect(first.country).not.toBe(country);
    expect(first.politicsV2).not.toBe(politics);
    expect(first.country.politics).not.toBe(country.politics);
    expect(first.country.security).not.toBe(country.security);
  });
});

describe("temporizadores visibles y derrota de crisis agudas", () => {
  it("expone cuentas regresivas coherentes para crisis en aviso y activas", () => {
    const crises = {
      ...createInitialCrisesState(),
      debt: { status: "warning" as const, severityWeeks: 1 },
      reserves: { status: "inactive" as const, severityWeeks: 0 },
      hyperinflation: { status: "inactive" as const, severityWeeks: 0 },
      social: { status: "active" as const, severityWeeks: 5 },
    };
    const countdowns = getActiveCrisisCountdowns(crises, ENGINE_CONFIG, "standard");
    expect(countdowns.map((entry) => entry.crisis)).toEqual(["debt", "social"]);
    expect(countdowns[0]).toMatchObject({
      label: "Crisis de deuda soberana",
      status: "warning",
      severityWeeks: 1,
      weeksRemaining: 15,
      totalDefeatWeeks: 16,
      defeatCause: "economic_collapse",
    });
    expect(countdowns[1]).toMatchObject({
      status: "active",
      weeksRemaining: 11,
      totalDefeatWeeks: 16,
      defeatCause: "anarchy_civil_war",
    });

    const hardWindow = getCrisisDefeatWindow(ENGINE_CONFIG, "hard");
    expect(hardWindow.totalWeeks).toBeGreaterThanOrEqual(12);
    expect(hardWindow.totalWeeks).toBeLessThanOrEqual(16);
  });

  it("declara economic_collapse y anarchy_civil_war en la ventana exacta", () => {
    const window = getCrisisDefeatWindow(ENGINE_CONFIG, "standard");
    const atWindow = {
      ...createInitialCrisesState(),
      debt: { status: "active" as const, severityWeeks: window.totalWeeks },
    };
    const economic = evaluateAcuteCrisisDefeat(atWindow, 77);
    expect(economic).toBeDefined();
    const parsedEconomic = GameOverStateSchema.parse(economic);
    expect(parsedEconomic.status).toBe("economic_collapse");
    expect(parsedEconomic.cause).toBe("economic_collapse");
    expect(parsedEconomic.crisisType).toBe("debt");
    expect(parsedEconomic.tick).toBe(77);

    const early = {
      ...atWindow,
      debt: { status: "active" as const, severityWeeks: window.totalWeeks - 1 },
    };
    expect(evaluateAcuteCrisisDefeat(early, 76)).toBeUndefined();

    const social = {
      ...createInitialCrisesState(),
      social: { status: "active" as const, severityWeeks: window.totalWeeks },
    };
    const anarchy = evaluateAcuteCrisisDefeat(social, 88);
    expect(anarchy?.status).toBe("anarchy_civil_war");
    expect(anarchy?.cause).toBe("anarchy_civil_war");
    expect(anarchy?.crisisType).toBe("social");

    const hardTotal = getCrisisDefeatWindow(ENGINE_CONFIG, "hard").totalWeeks;
    const hardCrisis = {
      ...createInitialCrisesState(),
      hyperinflation: { status: "active" as const, severityWeeks: hardTotal },
    };
    const hardDefeat = evaluateAcuteCrisisDefeat(hardCrisis, 10, ENGINE_CONFIG, "hard");
    expect(hardDefeat?.cause).toBe("economic_collapse");
    expect(hardDefeat?.crisisType).toBe("hyperinflation");
  });
});
