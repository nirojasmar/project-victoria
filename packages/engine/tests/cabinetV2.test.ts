import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import { MegaprojectInstanceSchema } from "../src/schema/regions";
import {
  CABINET_PORTFOLIO_IDS,
  CabinetStateV2Schema,
  CountryProfileSchema,
  DEFAULT_ENACTED_LAWS,
  ENGINE_CONFIG,
  InboxMessageSchema,
  VALID_MANDATES_BY_PORTFOLIO_V2,
  appointMinisterV2,
  computeCabinetV2Bonuses,
  createInitialCabinetV2FromPool,
  createInitialDiscretePolicies,
  createInitialState,
  createRng,
  dismissMinisterV2,
  reformIdeologySupportBonus,
  scandalRiskByPortfolio,
  setMinisterDelegationV2,
  setMinisterMandateV2,
  stepCabinetV2,
  type CabinetPortfolioId,
  type CabinetStateV2,
  type CountryProfile,
  type CountryRuntimeState,
  type EnactedLaws,
  type MinisterV2,
  type PoliticsV2State,
  type TrackedMetric,
} from "../src/index";

const colProfile: CountryProfile = CountryProfileSchema.parse(COL);
const rdmProfile: CountryProfile = CountryProfileSchema.parse(RDM);
const baseCountry = createInitialState(colProfile).country;
const colPool: readonly MinisterV2[] = colProfile.cabinetPool ?? [];

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function makeMinister(
  portfolio: CabinetPortfolioId,
  overrides: Partial<MinisterV2> = {},
): MinisterV2 {
  return {
    id: overrides.id ?? `min_${portfolio}_test`,
    name: overrides.name ?? `Ministro de ${portfolio}`,
    portfolio,
    competence: overrides.competence ?? 3,
    integrity: overrides.integrity ?? 5,
    ideology: overrides.ideology ?? { economic: 0, institutional: 0 },
    trait: overrides.trait ?? "technocrat",
    ...(overrides.partyId !== undefined ? { partyId: overrides.partyId } : {}),
  };
}

interface CabinetEntry {
  minister: MinisterV2;
  mandate?: string;
  delegated?: boolean;
  lastActionTick?: number;
}

function makeCabinet(
  entries: Partial<Record<CabinetPortfolioId, CabinetEntry>>,
): CabinetStateV2 {
  const raw: Record<string, CabinetEntry> = {};
  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const entry = entries[portfolio];
    if (!entry) continue;
    raw[portfolio] = {
      minister: entry.minister,
      mandate: entry.mandate ?? ENGINE_CONFIG.cabinetV2.defaultMandates[portfolio],
      delegated: entry.delegated ?? false,
      lastActionTick: entry.lastActionTick ?? -1,
    };
  }
  return CabinetStateV2Schema.parse(raw);
}

function makePoliticsV2(overrides: Partial<PoliticsV2State> = {}): PoliticsV2State {
  return {
    regimeType: colProfile.regimeType,
    parties: colProfile.parties ?? [],
    mandatePromises: [],
    enactedLaws: { ...DEFAULT_ENACTED_LAWS },
    electionIntervalWeeks:
      colProfile.electionIntervalWeeks > 0 ? colProfile.electionIntervalWeeks : 192,
    weeksUntilElection: 120,
    autocraticDrift: 0,
    civilWarActive: false,
    recentScandals: 0,
    ...overrides,
  };
}

function makeScenarioCountry(overrides: Partial<CountryRuntimeState> = {}): CountryRuntimeState {
  const country = clone(baseCountry);
  country.economy.inflationRate = 0.03;
  country.economy.unemploymentRate = 0.08;
  country.fiscal.debtToGdpRatio = 0.5;
  country.lastFiscalBalanceBillions = 0;
  country.lastTradeBalanceBillions = 0;
  country.politics.socialStability = 60;
  country.security.securityIndex = 65;
  country.security.internalConflictSeverity = 0;
  country.infrastructure = { energy: 60, transport: 60, telecom: 60 };
  return { ...country, ...overrides };
}

function withDigitalPlatformPhase(
  country: CountryRuntimeState,
  phase: "phase_1_licensing" | "phase_2_construction" | "phase_3_commissioning" | "completed",
): CountryRuntimeState {
  return {
    ...country,
    regions: [
      {
        id: "capital",
        countryId: country.id,
        name: "Capital",
        isCapital: true,
        coordinates: [-74, 4.6],
        populationWeight: 1,
        traits: ["financial_center"],
        tier: 3,
        privateDevelopment: 60,
        regionalOrder: 70,
        tierProgressWeeks: 0,
        megaprojects: [
          MegaprojectInstanceSchema.parse({
            instanceId: "digital-1",
            definitionId: "digital_state_platform",
            regionId: "capital",
            phase,
            progressPct: phase === "completed" ? 100 : 0,
            weeksElapsed: phase === "completed" ? 96 : 0,
            totalWeeks: 96,
            costOverrunMultiplier: 1,
            startedTick: 0,
            ...(phase === "completed" ? { completedTick: 96 } : {}),
            hasIdealTraitBonus: false,
          }),
        ],
      },
    ],
  };
}

function expectMetricIdentity(metric: TrackedMetric): void {
  expect(Number.isFinite(metric.value)).toBe(true);
  const driverSum = metric.drivers.reduce((sum, driver) => sum + driver.delta, 0);
  expect(metric.value - metric.previous).toBeCloseTo(driverSum, 8);
  for (const driver of metric.drivers) {
    expect(driver.id.length).toBeGreaterThan(0);
    expect(driver.label.length).toBeGreaterThan(0);
  }
}

function findSeedBelow(threshold: number, maxAttempts = 5000): number {
  for (let seed = 0; seed < maxAttempts; seed += 1) {
    if (createRng(seed).next() < threshold) return seed;
  }
  throw new Error(`No se encontró semilla con primer tirada < ${threshold}`);
}

describe("Tarea 3.4 — Gabinete v2: inicialización y gestión", () => {
  it("inicializa las 4 carteras desde el cabinetPool real y devuelve {} con pool vacío", () => {
    expect(CABINET_PORTFOLIO_IDS).toEqual([
      "finance",
      "infrastructure",
      "interior",
      "foreignTrade",
    ]);
    expect(colPool.length).toBeGreaterThanOrEqual(8);
    expect(CabinetStateV2Schema.safeParse(createInitialCabinetV2FromPool(colPool)).success).toBe(
      true,
    );

    const cabinet = createInitialCabinetV2FromPool(colPool);
    for (const portfolio of CABINET_PORTFOLIO_IDS) {
      const slot = cabinet[portfolio];
      expect(slot).toBeDefined();
      expect(slot?.minister.portfolio).toBe(portfolio);
      expect(slot?.mandate).toBe(ENGINE_CONFIG.cabinetV2.defaultMandates[portfolio]);
      expect(
        (VALID_MANDATES_BY_PORTFOLIO_V2[portfolio] as readonly string[]).includes(
          slot?.mandate ?? "",
        ),
      ).toBe(true);
      expect(slot?.delegated).toBe(false);
      expect(slot?.lastActionTick).toBe(-1);
    }

    expect(rdmProfile.cabinetPool ?? []).toHaveLength(0);
    expect(createInitialCabinetV2FromPool([])).toEqual({});
  });

  it("nombra, valida cartera/pool/mandato y rechaza acciones inválidas sin mutar", () => {
    const candidate = colPool.find((minister) => minister.portfolio === "finance");
    const wrongPortfolio = colPool.find((minister) => minister.portfolio === "infrastructure");
    if (!candidate || !wrongPortfolio) throw new Error("Pool de COL incompleto");

    const appointed = appointMinisterV2({}, "finance", candidate.id, colPool);
    expect(appointed.applied).toBe(true);
    expect(appointed.cabinet.finance?.minister.id).toBe(candidate.id);
    expect(appointed.cabinet.finance?.mandate).toBe(
      ENGINE_CONFIG.cabinetV2.defaultMandates.finance,
    );
    expect(appointed.cabinet.finance?.delegated).toBe(false);
    expect(appointed.cabinet.finance?.lastActionTick).toBe(-1);

    const snapshot = JSON.stringify(appointed.cabinet);
    const invalidPortfolio = appointMinisterV2(
      appointed.cabinet,
      "hacienda" as unknown as CabinetPortfolioId,
      candidate.id,
      colPool,
    );
    expect(invalidPortfolio.applied).toBe(false);
    expect(invalidPortfolio.reason).toMatch(/Cartera inválida/i);

    const missing = appointMinisterV2(appointed.cabinet, "finance", "no_existe", colPool);
    expect(missing.applied).toBe(false);
    expect(missing.reason).toMatch(/no encontrado/i);

    const wrong = appointMinisterV2(appointed.cabinet, "finance", wrongPortfolio.id, colPool);
    expect(wrong.applied).toBe(false);
    expect(wrong.reason).toMatch(/pertenece/i);

    const badMandate = appointMinisterV2(appointed.cabinet, "finance", candidate.id, colPool, {
      mandate: "iron_order",
    });
    expect(badMandate.applied).toBe(false);
    expect(badMandate.reason).toMatch(/Mandato inválido/i);

    const invalidPool = appointMinisterV2(
      appointed.cabinet,
      "finance",
      candidate.id,
      [{ id: "roto" }] as unknown as readonly MinisterV2[],
    );
    expect(invalidPool.applied).toBe(false);
    expect(invalidPool.reason).toMatch(/pool/i);
    expect(JSON.stringify(appointed.cabinet)).toBe(snapshot);
  });

  it("cambia mandato y activa/revoca delegación solo en carteras activas", () => {
    const candidate = colPool.find((minister) => minister.portfolio === "infrastructure");
    if (!candidate) throw new Error("Falta ministro de infraestructura en COL");
    const appointed = appointMinisterV2({}, "infrastructure", candidate.id, colPool);
    expect(appointed.applied).toBe(true);
    const initial = appointed.cabinet;

    const mandated = setMinisterMandateV2(initial, "infrastructure", "maintenance_focus");
    expect(mandated.applied).toBe(true);
    expect(mandated.cabinet.infrastructure?.mandate).toBe("maintenance_focus");
    expect(mandated.cabinet.infrastructure?.minister.id).toBe(candidate.id);

    const badMandate = setMinisterMandateV2(mandated.cabinet, "infrastructure", "fiscal_discipline");
    expect(badMandate.applied).toBe(false);
    expect(JSON.stringify(badMandate.cabinet)).toBe(JSON.stringify(mandated.cabinet));

    const vacantMandate = setMinisterMandateV2({}, "finance", "fiscal_discipline");
    expect(vacantMandate.applied).toBe(false);
    expect(vacantMandate.reason).toMatch(/vacante/i);

    const delegated = setMinisterDelegationV2(mandated.cabinet, "infrastructure", true);
    expect(delegated.applied).toBe(true);
    expect(delegated.cabinet.infrastructure?.delegated).toBe(true);
    expect(mandated.cabinet.infrastructure?.delegated).toBe(false);

    const revoked = setMinisterDelegationV2(delegated.cabinet, "infrastructure", false);
    expect(revoked.applied).toBe(true);
    expect(revoked.cabinet.infrastructure?.delegated).toBe(false);

    const vacantDelegation = setMinisterDelegationV2({}, "foreignTrade", true);
    expect(vacantDelegation.applied).toBe(false);
    const badDelegation = setMinisterDelegationV2(
      delegated.cabinet,
      "infrastructure",
      "si" as unknown as boolean,
    );
    expect(badDelegation.applied).toBe(false);
  });

  it("destituye al ministro, deja la cartera vacante y cobra afinidad partidaria y aprobación", () => {
    const ministerWithParty = colPool.find((minister) => minister.partyId !== undefined);
    if (!ministerWithParty) throw new Error("Falta ministro con partyId en COL");
    const portfolio = ministerWithParty.portfolio;
    let cabinet = makeCabinet({
      [portfolio]: {
        minister: ministerWithParty,
        delegated: true,
      },
    });
    const politics = makePoliticsV2();
    const before = JSON.stringify(cabinet);

    const dismissed = dismissMinisterV2(cabinet, portfolio, politics);
    expect(dismissed.applied).toBe(true);
    expect(dismissed.cabinet[portfolio]).toBeUndefined();
    expect(dismissed.removedMinister?.id).toBe(ministerWithParty.id);
    expect(dismissed.partyId).toBe(ministerWithParty.partyId);
    expect(dismissed.partyAffinityDelta).toBeLessThan(0);
    expect(dismissed.approvalDelta).toBeLessThan(0);
    expect(dismissed.approvalDelta).toBe(-ENGINE_CONFIG.cabinetV2.dismissal.approvalPenalty);
    expect(JSON.stringify(cabinet)).toBe(before);

    const again = dismissMinisterV2(dismissed.cabinet, portfolio, politics);
    expect(again.applied).toBe(false);
    expect(again.approvalDelta).toBe(0);
    expect(again.partyAffinityDelta).toBe(0);

    const invalidPortfolio = dismissMinisterV2(
      dismissed.cabinet,
      "hacienda" as unknown as CabinetPortfolioId,
    );
    expect(invalidPortfolio.applied).toBe(false);
  });
});

describe("Tarea 3.4 — Bonos, reformas y riesgo de escándalo", () => {
  const highCabinet = makeCabinet({
    finance: {
      minister: makeMinister("finance", {
        id: "high_fin",
        name: "Alta Hacienda",
        competence: 5,
        integrity: 5,
        trait: "technocrat",
        ideology: { economic: 0.5, institutional: 0.2 },
      }),
    },
    infrastructure: {
      minister: makeMinister("infrastructure", {
        id: "high_infra",
        name: "Alta Obra",
        competence: 5,
        integrity: 5,
        trait: "visionary",
      }),
    },
    interior: {
      minister: makeMinister("interior", {
        id: "high_int",
        name: "Alta Seguridad",
        competence: 5,
        integrity: 5,
        trait: "hawk",
        ideology: { economic: 0, institutional: 0.5 },
      }),
    },
    foreignTrade: {
      minister: makeMinister("foreignTrade", {
        id: "high_trade",
        name: "Alto Comercio",
        competence: 5,
        integrity: 5,
        trait: "technocrat",
        ideology: { economic: 0.5, institutional: 0 },
      }),
    },
  });

  const lowCabinet = makeCabinet({
    finance: {
      minister: makeMinister("finance", {
        id: "low_fin",
        name: "Baja Hacienda",
        competence: 1,
        integrity: 1,
        trait: "hidden_corrupt",
        ideology: { economic: -0.5, institutional: -0.2 },
      }),
    },
    infrastructure: {
      minister: makeMinister("infrastructure", {
        id: "low_infra",
        name: "Baja Obra",
        competence: 1,
        integrity: 1,
        trait: "hidden_corrupt",
      }),
    },
    interior: {
      minister: makeMinister("interior", {
        id: "low_int",
        name: "Baja Seguridad",
        competence: 1,
        integrity: 1,
        trait: "hidden_corrupt",
        ideology: { economic: 0, institutional: -0.5 },
      }),
    },
    foreignTrade: {
      minister: makeMinister("foreignTrade", {
        id: "low_trade",
        name: "Bajo Comercio",
        competence: 1,
        integrity: 1,
        trait: "hidden_corrupt",
        ideology: { economic: -0.5, institutional: 0 },
      }),
    },
  });

  it("calcula bonos por competencia, integridad, ideología y rasgos con drivers en español", () => {
    const high = computeCabinetV2Bonuses(highCabinet);
    const low = computeCabinetV2Bonuses(lowCabinet);

    expect(high.taxEfficiencyDelta.value).toBeGreaterThan(0);
    expect(low.taxEfficiencyDelta.value).toBeLessThan(0);
    expect(high.investmentClimateDelta.value).toBeGreaterThan(low.investmentClimateDelta.value);
    expect(high.megaprojectSpeedMultiplier.value).toBeGreaterThan(low.megaprojectSpeedMultiplier.value);
    expect(high.megaprojectSpeedMultiplier.value).toBeGreaterThan(1);
    expect(high.megaprojectSpeedMultiplier.value).toBeLessThanOrEqual(1.15);
    expect(low.megaprojectSpeedMultiplier.value).toBeGreaterThanOrEqual(0.9);
    expect(high.regionalOrderEquilibriumDelta.value).toBeGreaterThan(
      low.regionalOrderEquilibriumDelta.value,
    );
    expect(high.securityBonus.value).toBeGreaterThan(low.securityBonus.value);
    expect(high.exportCompetitivenessDelta.value).toBeGreaterThan(
      low.exportCompetitivenessDelta.value,
    );

    const metrics: TrackedMetric[] = [
      high.taxEfficiencyDelta,
      high.investmentClimateDelta,
      high.megaprojectSpeedMultiplier,
      high.regionalOrderEquilibriumDelta,
      high.securityBonus,
      high.exportCompetitivenessDelta,
      low.taxEfficiencyDelta,
      low.megaprojectSpeedMultiplier,
    ];
    for (const metric of metrics) {
      expectMetricIdentity(metric);
      expect(metric.drivers.length).toBeGreaterThan(0);
      for (const driver of metric.drivers) {
        expect(driver.label).not.toMatch(/undefined/i);
        expect(driver.label).toMatch(/Competencia|Integridad|Rasgo|Ideología|Límite/);
      }
    }

    const empty = computeCabinetV2Bonuses({});
    expect(empty.taxEfficiencyDelta.value).toBe(0);
    expect(empty.investmentClimateDelta.value).toBe(0);
    expect(empty.megaprojectSpeedMultiplier.value).toBe(1);
    expect(empty.regionalOrderEquilibriumDelta.value).toBe(0);
    expect(empty.securityBonus.value).toBe(0);
    expect(empty.exportCompetitivenessDelta.value).toBe(0);
    expect(empty.scandalRiskByPortfolio).toEqual({
      finance: 0,
      infrastructure: 0,
      interior: 0,
      foreignTrade: 0,
    });
  });

  it("potencia megaproyectos con visionary y orden/seguridad con hawk", () => {
    const stats = { competence: 3, integrity: 4, ideology: { economic: 0, institutional: 0 } };
    const visionary = computeCabinetV2Bonuses(
      makeCabinet({
        infrastructure: {
          minister: makeMinister("infrastructure", { ...stats, trait: "visionary" }),
        },
      }),
    );
    const populist = computeCabinetV2Bonuses(
      makeCabinet({
        infrastructure: {
          minister: makeMinister("infrastructure", { ...stats, trait: "populist" }),
        },
      }),
    );
    expect(visionary.megaprojectSpeedMultiplier.value).toBeGreaterThan(
      populist.megaprojectSpeedMultiplier.value,
    );

    const hawk = computeCabinetV2Bonuses(
      makeCabinet({
        interior: { minister: makeMinister("interior", { ...stats, trait: "hawk" }) },
      }),
    );
    const technocrat = computeCabinetV2Bonuses(
      makeCabinet({
        interior: { minister: makeMinister("interior", { ...stats, trait: "technocrat" }) },
      }),
    );
    expect(hawk.securityBonus.value).toBeGreaterThan(technocrat.securityBonus.value);
    expect(hawk.regionalOrderEquilibriumDelta.value).toBeGreaterThan(
      technocrat.regionalOrderEquilibriumDelta.value,
    );
  });

  it("calcula el bono legislativo por cercanía ideológica y rasgos reformer/populist", () => {
    const target = { economic: 0.8, institutional: 0.5 };
    const alignedReformer = makeCabinet({
      finance: {
        minister: makeMinister("finance", {
          id: "aligned_reformer",
          ideology: target,
          trait: "reformer",
        }),
      },
      interior: {
        minister: makeMinister("interior", { id: "aligned", ideology: target, trait: "technocrat" }),
      },
    });
    const alignedTechnocrat = makeCabinet({
      finance: {
        minister: makeMinister("finance", {
          id: "aligned_reformer",
          ideology: target,
          trait: "technocrat",
        }),
      },
      interior: {
        minister: makeMinister("interior", { id: "aligned", ideology: target, trait: "technocrat" }),
      },
    });
    const opposedPopulist = makeCabinet({
      finance: {
        minister: makeMinister("finance", {
          id: "opposed",
          ideology: { economic: -0.8, institutional: -0.5 },
          trait: "populist",
        }),
      },
    });

    const reformerBonus = reformIdeologySupportBonus(alignedReformer, target);
    const technocratBonus = reformIdeologySupportBonus(alignedTechnocrat, target);
    const opposedBonus = reformIdeologySupportBonus(opposedPopulist, target);

    expect(reformerBonus.value).toBeGreaterThan(0);
    expect(reformerBonus.value).toBeGreaterThan(technocratBonus.value);
    expect(opposedBonus.value).toBeLessThan(0);
    expectMetricIdentity(reformerBonus);
    expectMetricIdentity(technocratBonus);
    expectMetricIdentity(opposedBonus);
    expect(reformerBonus.drivers.some((driver) => driver.label.includes("Afinidad ideológica"))).toBe(
      true,
    );
    expect(reformerBonus.drivers.some((driver) => driver.label.includes("reformista"))).toBe(true);
    expect(opposedBonus.drivers.some((driver) => driver.label.includes("populista"))).toBe(true);

    const empty = reformIdeologySupportBonus({}, target);
    expect(empty.value).toBe(0);
    expect(empty.drivers).toEqual([]);
  });

  it("calcula riesgo de escándalo semanal: nulo con integridad alta y atenuado por plataforma digital", () => {
    const safeCabinet = makeCabinet({
      finance: { minister: makeMinister("finance", { integrity: 4 }) },
      infrastructure: { minister: makeMinister("infrastructure", { integrity: 5 }) },
      interior: { minister: makeMinister("interior", { integrity: 5, trait: "technocrat" }) },
      foreignTrade: { minister: makeMinister("foreignTrade", { integrity: 5, trait: "reformer" }) },
    });
    expect(scandalRiskByPortfolio(safeCabinet)).toEqual({
      finance: 0,
      infrastructure: 0,
      interior: 0,
      foreignTrade: 0,
    });

    const riskyCabinet = makeCabinet({
      finance: { minister: makeMinister("finance", { integrity: 2, trait: "technocrat" }) },
      infrastructure: { minister: makeMinister("infrastructure", { integrity: 1, trait: "technocrat" }) },
      interior: { minister: makeMinister("interior", { integrity: 5, trait: "hidden_corrupt" }) },
      foreignTrade: { minister: makeMinister("foreignTrade", { integrity: 3, trait: "technocrat" }) },
    });
    const risks = scandalRiskByPortfolio(riskyCabinet);
    expect(risks.finance).toBeGreaterThan(0);
    expect(risks.infrastructure).toBeGreaterThan(risks.finance);
    expect(risks.interior).toBeGreaterThan(0);
    expect(risks.foreignTrade).toBeGreaterThan(0);

    const mitigated = scandalRiskByPortfolio(riskyCabinet, { hasDigitalStatePlatform: true });
    for (const portfolio of CABINET_PORTFOLIO_IDS) {
      expect(mitigated[portfolio]).toBeCloseTo(
        risks[portfolio] * ENGINE_CONFIG.cabinetV2.scandal.digitalPlatformMitigationMultiplier,
        10,
      );
    }
    const viaBonuses = computeCabinetV2Bonuses(riskyCabinet, { hasDigitalStatePlatform: true });
    expect(viaBonuses.scandalRiskByPortfolio).toEqual(mitigated);
  });

  it("stepCabinetV2 autodetecta la plataforma digital completada y no atenúa en construcción", () => {
    const cabinet = makeCabinet({
      finance: { minister: makeMinister("finance", { integrity: 1 }) },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2();
    const baseRisk = scandalRiskByPortfolio(cabinet).finance;
    const mitigatedRisk = scandalRiskByPortfolio(cabinet, {
      hasDigitalStatePlatform: true,
    }).finance;
    expect(baseRisk).toBeGreaterThan(mitigatedRisk);

    let seed = -1;
    for (let candidate = 0; candidate < 5000; candidate += 1) {
      const roll = createRng(candidate).next();
      if (roll >= mitigatedRisk && roll < baseRisk) {
        seed = candidate;
        break;
      }
    }
    expect(seed).toBeGreaterThanOrEqual(0);

    const completedCountry = withDigitalPlatformPhase(makeScenarioCountry(), "completed");
    const completed = stepCabinetV2(
      completedCountry,
      cabinet,
      discrete,
      politics,
      0,
      createRng(seed),
    );
    expect(completed.scandalsTriggered).toHaveLength(0);

    const constructionCountry = withDigitalPlatformPhase(
      makeScenarioCountry(),
      "phase_2_construction",
    );
    const construction = stepCabinetV2(
      constructionCountry,
      cabinet,
      discrete,
      politics,
      0,
      createRng(seed),
    );
    expect(construction.scandalsTriggered).toHaveLength(1);
  });
});

describe("Tarea 3.4 — Delegación automática trimestral y memorandos", () => {
  it("financia solo sus palancas, emite memorando en español y es pura/determinista", () => {
    const country = makeScenarioCountry({
      lastFiscalBalanceBillions: -(0.05 * baseCountry.economy.gdpBillionsUsd) / 48,
      economy: { ...baseCountry.economy, inflationRate: 0.08, unemploymentRate: 0.08 },
    });
    const cabinet = makeCabinet({
      finance: {
        minister: makeMinister("finance", { id: "fin_1", name: "Elena Finanzas" }),
        mandate: "fiscal_discipline",
        delegated: true,
      },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2();
    const countryBefore = clone(country);
    const cabinetBefore = clone(cabinet);
    const discreteBefore = clone(discrete);
    const politicsBefore = clone(politics);

    const first = stepCabinetV2(country, cabinet, discrete, politics, 0, createRng("fin-seed"));
    expect(first.actions).toHaveLength(1);
    expect(first.actions[0]?.portfolio).toBe("finance");
    expect(first.actions[0]?.appliedLevers).toContain("taxLevel");
    expect(first.actions[0]?.appliedLevers).toContain("monetaryStance");
    expect(first.discretePolicies.taxLevel).toBe("high");
    expect(first.discretePolicies.monetaryStance).toBe("restrictive");
    expect(first.discretePolicies.budgetLevels).toEqual(discrete.budgetLevels);
    expect(first.discretePolicies.tradeStance).toBe(discrete.tradeStance);
    expect(first.cabinet.finance?.lastActionTick).toBe(0);
    expect(first.messages).toHaveLength(1);

    const memo = first.messages[0];
    expect(memo).toBeDefined();
    if (!memo) throw new Error("Falta memorando");
    expect(InboxMessageSchema.safeParse(memo).success).toBe(true);
    expect(memo.category).toBe("cabinet");
    expect(memo.tick).toBe(0);
    expect(memo.date).toBe("2000-01-S1");
    expect(memo.title).toContain("Hacienda y Economía");
    expect(memo.body).toMatch(/carga tributaria/i);
    expect(memo.body).toMatch(/postura monetaria/i);
    expect(memo.body).toMatch(/Disciplina fiscal/);
    expect(inboxBodyIsSpanish(memo.body)).toBe(true);

    expect(JSON.stringify(country)).toBe(JSON.stringify(countryBefore));
    expect(JSON.stringify(cabinet)).toBe(JSON.stringify(cabinetBefore));
    expect(JSON.stringify(discrete)).toBe(JSON.stringify(discreteBefore));
    expect(JSON.stringify(politics)).toBe(JSON.stringify(politicsBefore));

    const second = stepCabinetV2(
      clone(country),
      clone(cabinet),
      clone(discrete),
      clone(politics),
      0,
      createRng("fin-seed"),
    );
    expect(second).toEqual(first);
  });

  it("respeta el bloqueo del Banco Central independiente y lo registra", () => {
    const country = makeScenarioCountry({
      lastFiscalBalanceBillions: -(0.05 * baseCountry.economy.gdpBillionsUsd) / 48,
      economy: { ...baseCountry.economy, inflationRate: 0.08, unemploymentRate: 0.08 },
    });
    const independentLaws: EnactedLaws = {
      ...DEFAULT_ENACTED_LAWS,
      monetary_institution: "monetary_independent_cb",
    };
    const cabinet = makeCabinet({
      finance: {
        minister: makeMinister("finance", { id: "fin_1", name: "Elena Finanzas" }),
        mandate: "fiscal_discipline",
        delegated: true,
      },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2({ enactedLaws: independentLaws });

    const result = stepCabinetV2(country, cabinet, discrete, politics, 0, createRng("cb-seed"));
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]?.appliedLevers).toEqual(["taxLevel"]);
    expect(result.actions[0]?.blockedLevers).toEqual([
      { lever: "monetaryStance", reason: "independent_central_bank" },
    ]);
    expect(result.discretePolicies.taxLevel).toBe("high");
    expect(result.discretePolicies.monetaryStance).toBe("neutral");
    expect(result.blockedLevers).toEqual([
      { portfolio: "finance", lever: "monetaryStance", reason: "independent_central_bank" },
    ]);
    expect(result.messages[0]?.body).toMatch(/Banco Central es independiente/i);
  });

  it("actúa cada 12 semanas y respeta el cooldown de 24 semanas sin memorando si no hay cambio", () => {
    const country = makeScenarioCountry();
    const cabinet = makeCabinet({
      interior: {
        minister: makeMinister("interior", { id: "int_1", name: "Marta Interior" }),
        mandate: "iron_order",
        delegated: true,
      },
    });
    const laws = { ...DEFAULT_ENACTED_LAWS };
    const politics = makePoliticsV2({ enactedLaws: laws });
    const baseDiscrete = createInitialDiscretePolicies();

    const tick0 = stepCabinetV2(country, cabinet, baseDiscrete, politics, 0, createRng("int"));
    expect(tick0.actions).toHaveLength(1);
    expect(tick0.actions[0]?.portfolio).toBe("interior");
    expect(tick0.discretePolicies.budgetLevels.securityJustice).toBe("expansion");
    expect(tick0.discretePolicies.budgetLevels.defense).toBe("expansion");
    expect(tick0.discretePolicies.budgetLevels.welfare).toBe("austerity");
    expect(tick0.discretePolicies.budgetLevels.infrastructure).toBe("maintenance");
    expect(tick0.discretePolicies.budgetLevels.educationScience).toBe("maintenance");
    expect(tick0.discretePolicies.taxLevel).toBe("standard");
    expect(tick0.discretePolicies.monetaryStance).toBe("neutral");
    expect(tick0.discretePolicies.tradeStance).toBe("selective_openness");
    expect(tick0.cabinet.interior?.lastActionTick).toBe(0);

    const tick6 = stepCabinetV2(
      country,
      tick0.cabinet,
      tick0.discretePolicies,
      politics,
      6,
      createRng("int"),
    );
    expect(tick6.actions).toHaveLength(0);
    expect(tick6.messages).toHaveLength(0);
    expect(tick6.cabinet.interior?.lastActionTick).toBe(0);
    expect(tick6.discretePolicies).toEqual(tick0.discretePolicies);

    const tick12 = stepCabinetV2(
      country,
      tick0.cabinet,
      tick0.discretePolicies,
      politics,
      12,
      createRng("int"),
    );
    expect(tick12.actions).toHaveLength(0);
    expect(tick12.messages).toHaveLength(0);
    expect(tick12.cabinet.interior?.lastActionTick).toBe(0);
    expect(tick12.discretePolicies).toEqual(tick0.discretePolicies);
    expect(tick12.blockedLevers.length).toBeGreaterThan(0);
    expect(tick12.blockedLevers.every((item) => item.reason === "cooldown_active")).toBe(true);

    const tick24 = stepCabinetV2(
      country,
      tick12.cabinet,
      tick12.discretePolicies,
      politics,
      24,
      createRng("int"),
    );
    expect(tick24.actions).toHaveLength(1);
    expect(tick24.discretePolicies.budgetLevels.defense).toBe("national_priority");
    expect(tick24.discretePolicies.budgetLevels.securityJustice).toBe("national_priority");
    expect(tick24.cabinet.interior?.lastActionTick).toBe(24);
    expect(tick24.messages).toHaveLength(1);
    expect(tick24.messages[0]?.id).toBe("cabinetV2:COL:24:interior");
    expect(InboxMessageSchema.safeParse(tick24.messages[0]).success).toBe(true);
    expect(tick24.messages[0]?.body).toMatch(/Mano dura/);
    expect(tick24.messages[0]?.body).toMatch(/prioridad nacional/);
  });

  it("cada cartera delegada toca únicamente sus palancas discretas", () => {
    const politics = makePoliticsV2();
    const baseDiscrete = createInitialDiscretePolicies();

    const infrastructureCountry = makeScenarioCountry();
    const infrastructure = stepCabinetV2(
      infrastructureCountry,
      makeCabinet({
        infrastructure: {
          minister: makeMinister("infrastructure", { id: "infra_1", name: "Iván Obras" }),
          mandate: "megaproject_push",
          delegated: true,
        },
      }),
      baseDiscrete,
      politics,
      0,
      createRng("infra"),
    );
    expect(infrastructure.actions[0]?.portfolio).toBe("infrastructure");
    expect(infrastructure.discretePolicies.budgetLevels.infrastructure).toBe("expansion");
    expect(infrastructure.discretePolicies.budgetLevels.educationScience).toBe("expansion");
    expect(infrastructure.discretePolicies.budgetLevels.welfare).toBe("maintenance");
    expect(infrastructure.discretePolicies.budgetLevels.securityJustice).toBe("maintenance");
    expect(infrastructure.discretePolicies.budgetLevels.defense).toBe("maintenance");
    expect(infrastructure.discretePolicies.taxLevel).toBe(baseDiscrete.taxLevel);
    expect(infrastructure.discretePolicies.monetaryStance).toBe(baseDiscrete.monetaryStance);
    expect(infrastructure.discretePolicies.tradeStance).toBe(baseDiscrete.tradeStance);

    const interiorCountry = makeScenarioCountry({
      security: { securityIndex: 50, internalConflictSeverity: 0.2 },
      politics: { ...baseCountry.politics, socialStability: 40 },
    });
    const interior = stepCabinetV2(
      interiorCountry,
      makeCabinet({
        interior: {
          minister: makeMinister("interior", { id: "int_1", name: "Marta Interior" }),
          mandate: "pacification",
          delegated: true,
        },
      }),
      baseDiscrete,
      politics,
      0,
      createRng("pac"),
    );
    expect(interior.actions[0]?.portfolio).toBe("interior");
    expect(interior.discretePolicies.budgetLevels.welfare).toBe("expansion");
    expect(interior.discretePolicies.budgetLevels.securityJustice).toBe("expansion");
    expect(interior.discretePolicies.budgetLevels.defense).toBe("maintenance");
    expect(interior.discretePolicies.budgetLevels.infrastructure).toBe("maintenance");
    expect(interior.discretePolicies.budgetLevels.educationScience).toBe("maintenance");
    expect(interior.discretePolicies.taxLevel).toBe(baseDiscrete.taxLevel);
    expect(interior.discretePolicies.monetaryStance).toBe(baseDiscrete.monetaryStance);
    expect(interior.discretePolicies.tradeStance).toBe(baseDiscrete.tradeStance);

    const tradeCountry = makeScenarioCountry();
    const trade = stepCabinetV2(
      tradeCountry,
      makeCabinet({
        foreignTrade: {
          minister: makeMinister("foreignTrade", { id: "trade_1", name: "Tania Comercio" }),
          mandate: "industrial_protection",
          delegated: true,
        },
      }),
      baseDiscrete,
      politics,
      0,
      createRng("trade"),
    );
    expect(trade.actions[0]?.portfolio).toBe("foreignTrade");
    expect(trade.discretePolicies.tradeStance).toBe("protectionism");
    expect(trade.discretePolicies.taxLevel).toBe(baseDiscrete.taxLevel);
    expect(trade.discretePolicies.monetaryStance).toBe(baseDiscrete.monetaryStance);
    expect(trade.discretePolicies.budgetLevels).toEqual(baseDiscrete.budgetLevels);
  });

  it("no actúa si la cartera no está delegada", () => {
    const country = makeScenarioCountry();
    const cabinet = makeCabinet({
      finance: {
        minister: makeMinister("finance", { id: "fin_1", name: "Elena Finanzas" }),
        mandate: "fiscal_discipline",
        delegated: false,
      },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2();
    const result = stepCabinetV2(country, cabinet, discrete, politics, 0, createRng("off"));
    expect(result.actions).toEqual([]);
    expect(result.messages).toEqual([]);
    expect(result.discretePolicies).toEqual(discrete);
    expect(result.cabinet).toEqual(cabinet);
    expect(result.scandalsTriggered).toEqual([]);
  });

  it("actúa antes del trimestre ante una emergencia aguda", () => {
    const normalCountry = makeScenarioCountry({
      lastFiscalBalanceBillions: -(0.05 * baseCountry.economy.gdpBillionsUsd) / 48,
      economy: { ...baseCountry.economy, inflationRate: 0.04, unemploymentRate: 0.08 },
    });
    const cabinet = makeCabinet({
      finance: {
        minister: makeMinister("finance", { id: "fin_1", name: "Elena Finanzas" }),
        mandate: "fiscal_discipline",
        delegated: true,
      },
    });
    const politics = makePoliticsV2();
    const baseDiscrete = createInitialDiscretePolicies();

    const tick0 = stepCabinetV2(
      normalCountry,
      cabinet,
      baseDiscrete,
      politics,
      0,
      createRng("emerg"),
    );
    expect(tick0.actions).toHaveLength(1);
    expect(tick0.actions[0]?.appliedLevers).toEqual(["taxLevel"]);
    expect(tick0.actions[0]?.emergency).toBe(false);
    expect(tick0.discretePolicies.taxLevel).toBe("high");
    expect(tick0.discretePolicies.monetaryStance).toBe("neutral");

    const crisisCountry = makeScenarioCountry({
      lastFiscalBalanceBillions: normalCountry.lastFiscalBalanceBillions,
      economy: { ...baseCountry.economy, inflationRate: 0.2, unemploymentRate: 0.08 },
    });
    const tick4 = stepCabinetV2(
      crisisCountry,
      tick0.cabinet,
      tick0.discretePolicies,
      politics,
      4,
      createRng("emerg"),
    );
    expect(tick4.actions).toHaveLength(1);
    expect(tick4.actions[0]?.emergency).toBe(true);
    expect(tick4.actions[0]?.appliedLevers).toEqual(["monetaryStance"]);
    expect(tick4.discretePolicies.monetaryStance).toBe("restrictive");
    expect(tick4.cabinet.finance?.lastActionTick).toBe(4);
    expect(tick4.messages[0]?.severity).toBe("warning");
    expect(tick4.blockedLevers).toContainEqual({
      portfolio: "finance",
      lever: "taxLevel",
      reason: "cooldown_active",
    });
  });
});

describe("Tarea 3.4 — Escándalos deterministas", () => {
  it("no dispara escándalos con integridad alta y sin corrupción oculta", () => {
    const country = makeScenarioCountry();
    const cabinet = makeCabinet({
      finance: { minister: makeMinister("finance", { id: "safe_fin", integrity: 5 }) },
      infrastructure: {
        minister: makeMinister("infrastructure", { id: "safe_infra", integrity: 4 }),
      },
      interior: { minister: makeMinister("interior", { id: "safe_int", integrity: 5 }) },
      foreignTrade: {
        minister: makeMinister("foreignTrade", { id: "safe_trade", integrity: 4, trait: "reformer" }),
      },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2();
    const rng = createRng(42);
    const result = stepCabinetV2(country, cabinet, discrete, politics, 0, rng);
    expect(result.scandalsTriggered).toEqual([]);
    expect(result.messages).toEqual([]);
    expect(result.approvalDelta).toBe(0);
    expect(result.stabilityDelta).toBe(0);
    const rngBefore = createRng(42);
    for (let index = 0; index < CABINET_PORTFOLIO_IDS.length; index += 1) rngBefore.next();
    expect(rng.getState()).toEqual(rngBefore.getState());
  });

  it("dispara escándalo con rasgo hidden_corrupt y emite memorando válido", () => {
    const country = makeScenarioCountry();
    const partyId = colProfile.parties?.[0]?.id ?? "partido_liberal";
    const minister = makeMinister("finance", {
      id: "corrupt_fin",
      name: "Carlos Oculto",
      integrity: 5,
      trait: "hidden_corrupt",
      partyId,
    });
    const cabinet = makeCabinet({
      finance: { minister, delegated: false },
      interior: {
        minister: makeMinister("interior", { id: "safe_int", integrity: 5 }),
      },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2();
    const before = clone(cabinet);

    const seed = findSeedBelow(ENGINE_CONFIG.cabinetV2.scandal.hiddenCorruptWeeklyRisk);
    const result = stepCabinetV2(country, cabinet, discrete, politics, 0, createRng(seed));
    expect(result.scandalsTriggered).toHaveLength(1);
    const scandal = result.scandalsTriggered[0];
    expect(scandal).toBeDefined();
    if (!scandal) throw new Error("Falta escándalo");
    expect(scandal.portfolio).toBe("finance");
    expect(scandal.ministerId).toBe("corrupt_fin");
    expect(scandal.ministerName).toBe("Carlos Oculto");
    expect(scandal.trait).toBe("hidden_corrupt");
    expect(scandal.approvalPenalty).toBe(ENGINE_CONFIG.cabinetV2.scandal.approvalPenalty);
    expect(scandal.stabilityPenalty).toBe(ENGINE_CONFIG.cabinetV2.scandal.stabilityPenalty);
    expect(scandal.partyAffinityPenalty).toBe(ENGINE_CONFIG.cabinetV2.scandal.partyAffinityPenalty);
    expect(scandal.roll).toBeLessThan(scandal.risk);

    expect(InboxMessageSchema.safeParse(scandal.memo).success).toBe(true);
    expect(scandal.memo.category).toBe("cabinet");
    expect(scandal.memo.severity).toBe("critical");
    expect(scandal.memo.title).toMatch(/Escándalo en Hacienda y Economía/i);
    expect(scandal.memo.body).toMatch(/corrupción/i);
    expect(scandal.memo.body).toMatch(/integridad 5\/5/);
    expect(result.messages).toContainEqual(scandal.memo);
    expect(result.approvalDelta).toBe(-ENGINE_CONFIG.cabinetV2.scandal.approvalPenalty);
    expect(result.stabilityDelta).toBe(-ENGINE_CONFIG.cabinetV2.scandal.stabilityPenalty);
    expect(result.partyAffinityDeltas).toContainEqual({
      partyId,
      delta: -ENGINE_CONFIG.cabinetV2.scandal.partyAffinityPenalty,
    });
    expect(JSON.stringify(cabinet)).toBe(JSON.stringify(before));

    const again = stepCabinetV2(
      clone(country),
      clone(cabinet),
      clone(discrete),
      clone(politics),
      0,
      createRng(seed),
    );
    expect(again).toEqual(result);
  });

  it("dispara escándalo con baja integridad sin rasgo hidden_corrupt", () => {
    const country = makeScenarioCountry();
    const cabinet = makeCabinet({
      interior: {
        minister: makeMinister("interior", {
          id: "low_int",
          name: "Baja Integridad",
          integrity: 1,
          trait: "technocrat",
        }),
      },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2();
    const seed = findSeedBelow(0.06);
    const result = stepCabinetV2(country, cabinet, discrete, politics, 0, createRng(seed));
    expect(result.scandalsTriggered).toHaveLength(1);
    expect(result.scandalsTriggered[0]?.portfolio).toBe("interior");
    expect(result.scandalsTriggered[0]?.trait).toBe("technocrat");
    expect(result.scandalsTriggered[0]?.partyAffinityPenalty).toBe(0);
    expect(result.scandalsTriggered[0]?.memo.body).toMatch(/integridad 1\/5/);
  });

  it("no dispara escándalo si la tirada supera el riesgo y es reproducible por semilla", () => {
    const country = makeScenarioCountry();
    const cabinet = makeCabinet({
      finance: {
        minister: makeMinister("finance", {
          id: "corrupt_fin",
          integrity: 1,
          trait: "hidden_corrupt",
        }),
      },
    });
    const discrete = createInitialDiscretePolicies();
    const politics = makePoliticsV2();
    const risk = scandalRiskByPortfolio(cabinet).finance;
    let safeSeed = 0;
    while (createRng(safeSeed).next() < risk) safeSeed += 1;
    const result = stepCabinetV2(country, cabinet, discrete, politics, 0, createRng(safeSeed));
    expect(result.scandalsTriggered).toEqual([]);
    expect(result.messages).toEqual([]);
  });
});

function inboxBodyIsSpanish(body: string): boolean {
  return /El ministro|ejecutó el mandato|Motivo/i.test(body);
}
