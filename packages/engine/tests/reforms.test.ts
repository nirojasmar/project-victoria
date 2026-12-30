import { describe, expect, it } from "vitest";
import { RAW_MACRO_REFORMS } from "@victoria/data";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { createRng, type Rng } from "../src/core/rng";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import {
  CABINET_PORTFOLIO_IDS,
  CabinetStateV2Schema,
  VALID_MANDATES_BY_PORTFOLIO_V2,
  type CabinetStateV2,
} from "../src/schema/cabinet";
import { InboxMessageSchema } from "../src/schema/inbox";
import { MegaprojectInstanceSchema } from "../src/schema/regions";
import {
  DEFAULT_ENACTED_LAWS,
  MACRO_REFORM_CATEGORIES,
  MacroReformLawSchema,
  PoliticsV2StateSchema,
  type ActiveReform,
  type EnactedLaws,
  type MacroReformLaw,
  type Party,
  type PoliticsV2State,
  type RegimeType,
} from "../src/schema/reforms";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import {
  REFORM_SCANDAL_FLAG,
  bribeForReform,
  computeBribeScandalRiskIncrement,
  computeEnactedLawsSummary,
  createDefaultMacroReformCatalog,
  indexMacroReformCatalog,
  offerReformConcession,
  projectMacroReformVote,
  startMacroReform,
  stepMacroReform,
  withdrawMacroReform,
  type MacroReformCatalog,
  type MacroReformStepResult,
} from "../src/systems/reforms";

const colProfile = CountryProfileSchema.parse(COL);
const baseCountry = createInitialState(colProfile, ENGINE_CONFIG).country;
const catalog = createDefaultMacroReformCatalog();

function makeCountry(overrides: Partial<CountryRuntimeState> = {}): CountryRuntimeState {
  return {
    ...baseCountry,
    ...overrides,
    politics: { ...baseCountry.politics, ...(overrides.politics ?? {}) },
  };
}

function party(
  id: string,
  seatShare: number,
  ideology: { economic: number; institutional: number },
  affinity: number,
  inGovernment: boolean,
): Party {
  return { id, name: `Partido ${id}`, ideology, seatShare, affinity, inGovernment };
}

function threeParties(
  ideology: { economic: number; institutional: number },
  affinity: number,
): Party[] {
  return [
    party("p1", 0.4, ideology, affinity, false),
    party("p2", 0.35, ideology, affinity, false),
    party("p3", 0.25, ideology, affinity, false),
  ];
}

function makePolitics(
  regimeType: RegimeType,
  parties: Party[],
  overrides: Partial<PoliticsV2State> = {},
): PoliticsV2State {
  return PoliticsV2StateSchema.parse({
    regimeType,
    parties,
    enactedLaws: { ...DEFAULT_ENACTED_LAWS },
    weeksUntilElection: 100,
    ...overrides,
  });
}

function makeActiveReform(law: MacroReformLaw, overrides: Partial<ActiveReform> = {}): ActiveReform {
  return {
    lawId: law.id,
    category: law.category,
    phase: "debate",
    weeksInPhase: 0,
    targetPhaseWeeks: 8,
    supportBonus: 0,
    concessions: [],
    bribeCount: 0,
    scandalRisk: 0,
    ...overrides,
  };
}

function lawById(id: string): MacroReformLaw {
  const law = catalog[id];
  if (law === undefined) throw new Error(`Ley de prueba inexistente: ${id}`);
  return law;
}

function makeCabinet(integrity: number, ideology = { economic: 0, institutional: 0 }): CabinetStateV2 {
  const cabinet: Record<string, unknown> = {};
  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    cabinet[portfolio] = {
      minister: {
        id: `minister_${portfolio}`,
        name: `Ministro ${portfolio}`,
        portfolio,
        competence: 3,
        integrity,
        ideology,
        trait: "technocrat",
      },
      mandate: VALID_MANDATES_BY_PORTFOLIO_V2[portfolio][0],
      delegated: false,
      lastActionTick: -1,
    };
  }
  return CabinetStateV2Schema.parse(cabinet);
}

function withDigitalPlatform(
  country: CountryRuntimeState,
  phase: "phase_1_licensing" | "phase_2_construction" | "phase_3_commissioning" | "completed" = "completed",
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

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const key of Object.getOwnPropertyNames(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

interface RunResult {
  country: CountryRuntimeState;
  politicsV2: PoliticsV2State;
  results: MacroReformStepResult[];
  final: MacroReformStepResult;
}

function runReform(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  startTick: number,
  rng: Rng,
  options: Parameters<typeof stepMacroReform>[4] = {},
  maxSteps = 200,
): RunResult {
  let currentCountry = country;
  let currentPolitics = politicsV2;
  const results: MacroReformStepResult[] = [];
  for (let index = 0; index < maxSteps; index += 1) {
    const result = stepMacroReform(
      currentCountry,
      currentPolitics,
      startTick + index,
      rng,
      options,
    );
    results.push(result);
    currentCountry = result.country;
    currentPolitics = result.politicsV2;
    if (result.status === "promulgated" || result.status === "rejected") {
      return { country: currentCountry, politicsV2: currentPolitics, results, final: result };
    }
  }
  throw new Error("La reforma no terminó dentro del límite de pasos");
}

describe("reforms — catálogo", () => {
  it("valida las 21 leyes reales en 6 categorías con IDs únicos", () => {
    expect(Object.keys(catalog)).toHaveLength(21);
    const counts = new Map<string, number>();
    for (const law of Object.values(catalog)) {
      expect(MacroReformLawSchema.safeParse(law).success).toBe(true);
      counts.set(law.category, (counts.get(law.category) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual([...MACRO_REFORM_CATEGORIES].sort());
    expect(Object.fromEntries(counts)).toEqual({
      tax_structure: 4,
      labor_regime: 4,
      monetary_institution: 3,
      energy_doctrine: 4,
      security_rule_of_law: 3,
      market_framework: 3,
    });
    expect(RAW_MACRO_REFORMS).toHaveLength(21);
  });

  it("rechaza IDs duplicados y entradas inválidas", () => {
    expect(() => indexMacroReformCatalog([RAW_MACRO_REFORMS[0], RAW_MACRO_REFORMS[0]])).toThrow(
      RangeError,
    );
    expect(() => indexMacroReformCatalog([{ id: "x" }])).toThrow();
  });
});

describe("reforms — proyección de votos y umbrales", () => {
  const simpleLaw = MacroReformLawSchema.parse({
    id: "test_simple",
    category: "tax_structure",
    name: "Ley simple",
    description: "Ley de prueba sin supermayoría.",
    ideologyTarget: { economic: 0, institutional: 0 },
    effects: { stability: 1 },
    baseStudyWeeks: 4,
    baseDebateWeeks: 8,
  });
  const superLaw = MacroReformLawSchema.parse({
    id: "test_super",
    category: "monetary_institution",
    name: "Ley calificada",
    description: "Ley de prueba con supermayoría.",
    ideologyTarget: { economic: 0, institutional: 0 },
    effects: { stability: 1 },
    baseStudyWeeks: 4,
    baseDebateWeeks: 8,
    requiresSupermajority: true,
  });

  // Ideología a distancia 0.5 del objetivo => alineamiento 0; apoyo = 50 + afinidad.
  const neutralIdeology = { economic: 0.5, institutional: 0.5 };

  it("democracia: mayoría simple es > 50% estricto y falla exactamente en 50%", () => {
    const country = makeCountry({ politics: { ...baseCountry.politics, governmentApproval: 50 } });
    const atHalf = makePolitics("democracy", threeParties(neutralIdeology, 50));
    const projection = projectMacroReformVote(country, atHalf, simpleLaw);
    expect(projection.votesInFavorShare).toBeCloseTo(0.5, 6);
    expect(projection.thresholdShare).toBe(0.5);
    expect(projection.thresholdKind).toBe("simple_majority");
    expect(projection.passes).toBe(false);

    const aboveHalf = makePolitics("democracy", threeParties(neutralIdeology, 62.5));
    const passing = projectMacroReformVote(country, aboveHalf, simpleLaw);
    expect(passing.votesInFavorShare).toBeCloseTo(0.55, 6);
    expect(passing.passes).toBe(true);
    expect(passing.parties[0]!.seatShare).toBe(0.4);
    expect(passing.parties[0]!.supportPct).toBeCloseTo(55, 6);
    expect(passing.parties[0]!.votesInFavorShare).toBeCloseTo(0.22, 6);
  });

  it("democracia: supermayoría exige > 60%", () => {
    const country = makeCountry({ politics: { ...baseCountry.politics, governmentApproval: 50 } });
    const sixty = makePolitics("democracy", threeParties(neutralIdeology, 75));
    const atSixty = projectMacroReformVote(country, sixty, superLaw);
    expect(atSixty.votesInFavorShare).toBeCloseTo(0.6, 6);
    expect(atSixty.requiresSupermajority).toBe(true);
    expect(atSixty.thresholdKind).toBe("supermajority");
    expect(atSixty.thresholdShare).toBe(0.6);
    expect(atSixty.passes).toBe(false);

    const sixtyFive = makePolitics("democracy", threeParties(neutralIdeology, 87.5));
    const passing = projectMacroReformVote(country, sixtyFive, superLaw);
    expect(passing.votesInFavorShare).toBeCloseTo(0.65, 6);
    expect(passing.passes).toBe(true);

    // La misma ley en híbrido también exige supermayoría.
    const hybrid = makePolitics("hybrid", threeParties(neutralIdeology, 87.5));
    expect(projectMacroReformVote(country, hybrid, superLaw).passes).toBe(true);
  });

  it("autocracia: cohesión ponderada contra el umbral configurado (>= 0.45)", () => {
    const country = makeCountry({ politics: { ...baseCountry.politics, governmentApproval: 50 } });
    const cohesive = makePolitics("autocracy", threeParties(neutralIdeology, 50));
    const passes = projectMacroReformVote(country, cohesive, superLaw);
    expect(passes.thresholdKind).toBe("autocratic_cohesion");
    expect(passes.thresholdShare).toBe(ENGINE_CONFIG.reforms.autocraticCohesionThreshold);
    expect(passes.cohesionShare).toBeCloseTo(0.5, 6);
    expect(passes.passes).toBe(true);

    const weak = makePolitics("autocracy", threeParties(neutralIdeology, 25));
    const fails = projectMacroReformVote(country, weak, superLaw);
    expect(fails.votesInFavorShare).toBeCloseTo(0.4, 6);
    expect(fails.passes).toBe(false);
  });

  it("incluye drivers en español que explican exactamente supportPct y suma 1.0 de escaños", () => {
    const country = makeCountry({
      politics: { ...baseCountry.politics, governmentApproval: 55 },
      cabinetV2: makeCabinet(4, { economic: 0, institutional: 0 }),
    });
    const law = lawById("tax_progressive_direct");
    const parties = threeParties(law.ideologyTarget, 40);
    parties[0] = { ...parties[0]!, inGovernment: true };
    const politics = makePolitics("democracy", parties, {
      activeReform: makeActiveReform(law, {
        supportBonus: 0.05,
        concessions: [
          {
            partyId: "p1",
            description: "Concesión",
            voteBonus: 0.03,
            budgetBlock: "welfare",
            minBudgetLevel: "expansion",
            expiresTick: 20,
          },
        ],
      }),
    });
    const projection = projectMacroReformVote(country, politics, law);
    expect(projection.parties).toHaveLength(3);
    for (const p of projection.parties) {
      const driverSum = p.drivers.reduce((sum, driver) => sum + driver.delta, 0);
      expect(driverSum).toBeCloseTo(p.supportPct, 6);
      expect(p.supportPct).toBeGreaterThanOrEqual(0);
      expect(p.supportPct).toBeLessThanOrEqual(100);
      expect(p.drivers.length).toBeGreaterThan(0);
    }
    expect(projection.parties.reduce((sum, p) => sum + p.seatShare, 0)).toBeCloseTo(1, 6);
    const labels = projection.parties[0]!.drivers.map((driver) => driver.label).join(" | ");
    expect(labels).toContain("Alineamiento ideológico");
    expect(labels).toContain("Afinidad del partido");
    expect(labels).toContain("Pertenencia al gobierno");
    expect(labels).toContain("Aprobación del gobierno");
    expect(labels).toContain("Afinidad ideológica de ministros afines");
    expect(labels).toContain("Concesiones");
    // La concesión dirigida solo beneficia al partido destinatario.
    const p1 = projection.parties[0]!;
    const p2 = projection.parties[1]!;
    expect(p1.supportPct).toBeGreaterThan(p2.supportPct);
    expect(projection.votesInFavorShare).toBeGreaterThan(0.5);
  });
});

describe("reforms — acciones del jugador / IA", () => {
  it("máximo 1 reforma activa, valida ley desconocida y ley ya vigente", () => {
    const politics = makePolitics("democracy", threeParties({ economic: 0, institutional: 0 }, 50));
    const started = startMacroReform(politics, "tax_progressive_direct", 10);
    expect(started.applied).toBe(true);
    expect(started.activeReform?.phase).toBe("study");
    expect(started.activeReform?.weeksInPhase).toBe(0);
    expect(started.activeReform?.targetPhaseWeeks).toBeGreaterThanOrEqual(4);
    expect(started.activeReform?.targetPhaseWeeks).toBeLessThanOrEqual(8);
    expect(started.activeReform?.targetPhaseWeeks).toBe(lawById("tax_progressive_direct").baseStudyWeeks);

    const second = startMacroReform(started.politicsV2, "labor_flexible_market", 11);
    expect(second.applied).toBe(false);
    expect(second.reason).toBe("active_reform_exists");

    const unknown = startMacroReform(politics, "does_not_exist", 10);
    expect(unknown.applied).toBe(false);
    expect(unknown.reason).toBe("unknown_law");

    const alreadyEnacted = startMacroReform(politics, DEFAULT_ENACTED_LAWS.tax_structure, 10);
    expect(alreadyEnacted.applied).toBe(false);
    expect(alreadyEnacted.reason).toBe("law_already_enacted");
  });

  it("ajusta duración de estudio/debate por régimen (autocracia más rápida)", () => {
    const democracy = startMacroReform(
      makePolitics("democracy", threeParties({ economic: 0, institutional: 0 }, 50)),
      "security_state_of_exception",
      0,
    );
    const autocracy = startMacroReform(
      makePolitics("autocracy", threeParties({ economic: 0, institutional: 0 }, 50)),
      "security_state_of_exception",
      0,
    );
    expect(democracy.activeReform?.targetPhaseWeeks).toBe(6);
    expect(autocracy.activeReform?.targetPhaseWeeks).toBeLessThan(
      democracy.activeReform!.targetPhaseWeeks,
    );
  });

  it("concesiones solo en debate, sin duplicados, suben apoyo y afinidad", () => {
    const law = lawById("tax_progressive_direct");
    const base = makePolitics("democracy", threeParties(law.ideologyTarget, 50));
    const started = startMacroReform(base, law.id, 0);
    const tooEarly = offerReformConcession(
      started.politicsV2,
      "p2",
      "infrastructure",
      "expansion",
      1,
    );
    expect(tooEarly.applied).toBe(false);
    expect(tooEarly.reason).toBe("reform_not_in_debate");

    const inDebate = makePolitics("democracy", threeParties(law.ideologyTarget, 50), {
      activeReform: makeActiveReform(law, { phase: "debate", weeksInPhase: 1 }),
    });
    const offered = offerReformConcession(inDebate, "p2", "infrastructure", "expansion", 100);
    expect(offered.applied).toBe(true);
    expect(offered.concession?.partyId).toBe("p2");
    expect(offered.concession?.expiresTick).toBe(
      100 + ENGINE_CONFIG.reforms.concessionDurationWeeks,
    );
    expect(offered.activeReform?.supportBonus).toBe(0);
    expect(offered.activeReform?.concessions).toHaveLength(1);
    const updatedParty = offered.politicsV2.parties.find((p) => p.id === "p2")!;
    expect(updatedParty.affinity).toBeCloseTo(
      50 + ENGINE_CONFIG.reforms.concessionAffinityBonus,
      6,
    );

    const duplicate = offerReformConcession(offered.politicsV2, "p2", "infrastructure", "expansion", 101);
    expect(duplicate.applied).toBe(false);
    expect(duplicate.reason).toBe("concession_already_offered");

    const unknownParty = offerReformConcession(inDebate, "missing", "welfare", "expansion", 100);
    expect(unknownParty.applied).toBe(false);
    expect(unknownParty.reason).toBe("unknown_party");

    const noReform = offerReformConcession(base, "p2", "welfare", "expansion", 0);
    expect(noReform.applied).toBe(false);
    expect(noReform.reason).toBe("no_active_reform");

    const country = makeCountry({ politics: { ...baseCountry.politics, governmentApproval: 50 } });
    const before = projectMacroReformVote(country, inDebate, law);
    const after = projectMacroReformVote(country, offered.politicsV2, law);
    const p2Before = before.parties.find((p) => p.partyId === "p2")!;
    const p2After = after.parties.find((p) => p.partyId === "p2")!;
    expect(p2After.supportPct).toBeGreaterThan(p2Before.supportPct);
    expect(after.votesInFavorShare).toBeGreaterThan(before.votesInFavorShare);
    // La concesión no otorga bono de apoyo a partidos no destinatarios.
    for (const partyId of ["p1", "p3"]) {
      const partyBefore = before.parties.find((p) => p.partyId === partyId)!;
      const partyAfter = after.parties.find((p) => p.partyId === partyId)!;
      expect(partyAfter.supportPct).toBeCloseTo(partyBefore.supportPct, 6);
      expect(
        partyAfter.drivers.some((driver) => driver.id === "targeted_concessions"),
      ).toBe(false);
    }
  });

  it("sobornos: coste fiscal, tope de sobornos, riesgo con integridad y Estado Digital", () => {
    const law = lawById("tax_progressive_direct");
    const politics = makePolitics("democracy", threeParties(law.ideologyTarget, 50), {
      activeReform: makeActiveReform(law, { phase: "debate" }),
    });
    const country = makeCountry({ cabinetV2: makeCabinet(3) });
    const normal = bribeForReform(politics, country, 50);
    expect(normal.applied).toBe(true);
    expect(normal.activeReform?.bribeCount).toBe(1);
    expect(normal.activeReform?.supportBonus).toBeCloseTo(ENGINE_CONFIG.reforms.bribeSupportBonus, 6);
    expect(normal.activeReform?.scandalRisk).toBeCloseTo(
      ENGINE_CONFIG.reforms.bribeScandalRiskIncrement,
      6,
    );
    expect(normal.fiscalCostBillionsUsd).toBeCloseTo(
      Math.max(
        ENGINE_CONFIG.reforms.bribeMinCostBillionsUsd,
        country.economy.gdpBillionsUsd * ENGINE_CONFIG.reforms.bribeCostGdpShare,
      ),
      6,
    );
    expect(InboxMessageSchema.safeParse({
      id: "x",
      tick: 0,
      date: "d",
      category: "news",
      sender: "interior_seguridad",
      title: "t",
      body: "b",
      severity: "info",
      read: false,
    }).success).toBe(true);

    // Coste mínimo configurable para economías diminutas.
    const tiny = makeCountry({
      economy: { ...baseCountry.economy, gdpBillionsUsd: 1 },
    });
    const tinyBribe = bribeForReform(politics, tiny, 50);
    expect(tinyBribe.fiscalCostBillionsUsd).toBeCloseTo(
      ENGINE_CONFIG.reforms.bribeMinCostBillionsUsd,
      6,
    );

    // Solo en debate.
    const studyPolitics = makePolitics("democracy", threeParties(law.ideologyTarget, 50), {
      activeReform: makeActiveReform(law, { phase: "study" }),
    });
    expect(bribeForReform(studyPolitics, country, 50).applied).toBe(false);

    // Tope de sobornos por reforma.
    let current = politics;
    for (let i = 0; i < ENGINE_CONFIG.reforms.maxBribesPerReform; i += 1) {
      const bribe = bribeForReform(current, country, 50 + i);
      expect(bribe.applied).toBe(true);
      expect(bribe.activeReform?.bribeCount).toBe(i + 1);
      current = bribe.politicsV2;
    }
    const extra = bribeForReform(current, country, 60);
    expect(extra.applied).toBe(false);
    expect(extra.reason).toBe("max_bribes_reached");

    // Integridad y plataforma digital atenúan el riesgo.
    const lowIntegrity = computeBribeScandalRiskIncrement(makeCountry({ cabinetV2: makeCabinet(1) }));
    const neutralIntegrity = computeBribeScandalRiskIncrement(country);
    const highIntegrity = computeBribeScandalRiskIncrement(makeCountry({ cabinetV2: makeCabinet(5) }));
    expect(lowIntegrity).toBeGreaterThan(neutralIntegrity);
    expect(highIntegrity).toBeLessThan(neutralIntegrity);

    const withDigital = computeBribeScandalRiskIncrement(withDigitalPlatform(country));
    const explicitDigital = computeBribeScandalRiskIncrement(country, ENGINE_CONFIG, {
      hasDigitalStatePlatform: true,
    });
    expect(withDigital).toBeCloseTo(explicitDigital, 6);
    expect(withDigital).toBeLessThan(neutralIntegrity);

    // Solo cuenta la plataforma completada; fases previas no atenúan.
    for (const phase of ["phase_1_licensing", "phase_2_construction"] as const) {
      expect(computeBribeScandalRiskIncrement(withDigitalPlatform(country, phase))).toBeCloseTo(
        neutralIntegrity,
        6,
      );
    }

    // Efecto neto exacto: (1 - reducción), no su cuadrado.
    const reduction = ENGINE_CONFIG.reforms.digitalStatePlatformScandalRiskReduction;
    expect(withDigital).toBeCloseTo(neutralIntegrity * (1 - reduction), 6);

    const bribedWithDigital = bribeForReform(
      politics,
      withDigitalPlatform(country),
      50,
    );
    expect(bribedWithDigital.activeReform?.scandalRisk).toBeCloseTo(
      neutralIntegrity * (1 - reduction),
      6,
    );
  });

  it("retirar la reforma limpia activeReform y reporta penalización de aprobación", () => {
    const law = lawById("tax_progressive_direct");
    const politics = makePolitics("democracy", threeParties(law.ideologyTarget, 50), {
      activeReform: makeActiveReform(law, { phase: "debate" }),
    });
    const withdrawn = withdrawMacroReform(politics);
    expect(withdrawn.applied).toBe(true);
    expect(withdrawn.politicsV2.activeReform).toBeUndefined();
    expect(withdrawn.approvalPenalty).toBe(ENGINE_CONFIG.reforms.withdrawApprovalPenalty);

    const base = makePolitics("democracy", threeParties(law.ideologyTarget, 50));
    const none = withdrawMacroReform(base);
    expect(none.applied).toBe(false);
    expect(none.reason).toBe("no_active_reform");
  });
});

describe("reforms — avance semanal, fases y promulgación", () => {
  it("recorre study → debate → vote, promulga y aplica efectos inmediatamente (democracia)", () => {
    const law = lawById("tax_progressive_direct");
    const parties = threeParties(law.ideologyTarget, 80);
    const politics = makePolitics("democracy", parties);
    const started = startMacroReform(politics, law.id, 0);
    expect(started.applied).toBe(true);
    const country = makeCountry({
      politics: { ...baseCountry.politics, governmentApproval: 60, socialStability: 60 },
      structuralModifiers: [
        {
          id: `macro_reform:${DEFAULT_ENACTED_LAWS.tax_structure}`,
          name: "Anterior",
          description: "Ley anterior",
          severity: 1,
          effects: { stability: 0.5 },
          isRemovable: false,
        },
      ],
    });
    const rng = createRng("democracia-flow");
    const run = runReform(country, started.politicsV2, 1, rng);
    const final = run.final;
    expect(final.status).toBe("promulgated");
    expect(final.enactedLaw?.id).toBe(law.id);
    expect(final.politicsV2.enactedLaws.tax_structure).toBe(law.id);
    expect(final.politicsV2.activeReform).toBeUndefined();
    expect(final.activeReform).toBeUndefined();
    expect(final.autocraticDriftDelta).toBe(law.autocraticDriftDelta);
    expect(final.immediateEffects).toEqual(law.effects);
    expect(final.appliedEffectsMetric).toBeDefined();
    const sum = final.appliedEffectsMetric!.drivers.reduce((s, d) => s + d.delta, 0);
    expect(final.appliedEffectsMetric!.value).toBeCloseTo(sum, 6);
    expect(final.message).toBeDefined();
    expect(InboxMessageSchema.safeParse(final.message).success).toBe(true);

    // Modificador estructural reemplaza al anterior de la misma categoría.
    const macroModifiers = run.country.structuralModifiers.filter((m) => m.id.startsWith("macro_reform:"));
    expect(macroModifiers).toHaveLength(1);
    expect(macroModifiers[0]!.id).toBe(`macro_reform:${law.id}`);
    expect(macroModifiers[0]!.effects).toEqual(law.effects);

    // Duración: 6 sem estudio + 12 sem debate + 1 sem votación.
    const phases = run.results.map((r) => r.activeReform?.phase ?? r.status);
    const studyWeeks = phases.filter((p) => p === "study").length;
    const debateWeeks = phases.filter((p) => p === "debate").length;
    expect(studyWeeks).toBe(law.baseStudyWeeks - 1);
    expect(debateWeeks).toBe(law.baseDebateWeeks);
    expect(run.results).toHaveLength(law.baseStudyWeeks + law.baseDebateWeeks + 1);
    expect(run.results[law.baseStudyWeeks - 2]!.activeReform?.phase).toBe("study");
    const studyToDebate = run.results[law.baseStudyWeeks - 1]!;
    expect(studyToDebate.activeReform?.phase).toBe("debate");
    expect(studyToDebate.activeReform?.targetPhaseWeeks).toBe(law.baseDebateWeeks);
  });

  it("rechaza la reforma cuando no hay apoyo y aplica penalización de aprobación", () => {
    const law = lawById("tax_pro_corporate_investment");
    // Partidos ideológicamente opuestos y baja afinidad/aprobación.
    const parties = threeParties({ economic: -0.8, institutional: -0.8 }, 10);
    const politics = makePolitics("democracy", parties);
    const started = startMacroReform(politics, law.id, 0);
    const country = makeCountry({
      politics: { ...baseCountry.politics, governmentApproval: 50, socialStability: 60 },
    });
    const run = runReform(country, started.politicsV2, 1, createRng("rechazo"));
    const final = run.final;
    expect(final.status).toBe("rejected");
    expect(final.politicsV2.enactedLaws.tax_structure).toBe(DEFAULT_ENACTED_LAWS.tax_structure);
    expect(final.politicsV2.activeReform).toBeUndefined();
    expect(final.enactedLaw).toBeUndefined();
    expect(final.vote?.passes).toBe(false);
    expect(final.approvalMetric?.value).toBeCloseTo(
      50 - ENGINE_CONFIG.reforms.rejectionApprovalPenalty,
      6,
    );
    expect(final.country.politics.governmentApproval).toBeCloseTo(
      50 - ENGINE_CONFIG.reforms.rejectionApprovalPenalty,
      6,
    );
    expect(run.country.structuralModifiers.some((m) => m.id === `macro_reform:${law.id}`)).toBe(
      false,
    );
    expect(final.message).toBeDefined();
    expect(InboxMessageSchema.safeParse(final.message).success).toBe(true);
  });

  it("autocracia: vía rápida, cohesión y desgaste de estabilidad/aprobación al promulgar", () => {
    const law = lawById("security_state_of_exception");
    const parties = threeParties(law.ideologyTarget, 80);
    const democracyStarted = startMacroReform(makePolitics("democracy", parties), law.id, 0);
    const autocracyStarted = startMacroReform(makePolitics("autocracy", parties), law.id, 0);
    expect(autocracyStarted.activeReform!.targetPhaseWeeks).toBeLessThan(
      democracyStarted.activeReform!.targetPhaseWeeks,
    );

    const country = makeCountry({
      politics: { ...baseCountry.politics, governmentApproval: 80, socialStability: 80 },
    });
    const run = runReform(country, autocracyStarted.politicsV2, 1, createRng("autocracia"));
    const final = run.final;
    expect(final.status).toBe("promulgated");
    expect(final.vote?.thresholdKind).toBe("autocratic_cohesion");
    expect(final.enactedLaw?.id).toBe(law.id);
    expect(final.autocraticDriftDelta).toBe(law.autocraticDriftDelta);
    expect(final.politicsV2.autocraticDrift).toBeCloseTo(law.autocraticDriftDelta, 6);
    expect(final.country.politics.socialStability).toBeCloseTo(
      80 - ENGINE_CONFIG.reforms.autocraticDecreeStabilityPenalty,
      6,
    );
    expect(final.country.politics.governmentApproval).toBeCloseTo(
      80 - ENGINE_CONFIG.reforms.autocraticDecreeApprovalPenalty,
      6,
    );
    expect(final.stabilityMetric?.value).toBeCloseTo(
      80 - ENGINE_CONFIG.reforms.autocraticDecreeStabilityPenalty,
      6,
    );
    expect(final.approvalMetric?.value).toBeCloseTo(
      80 - ENGINE_CONFIG.reforms.autocraticDecreeApprovalPenalty,
      6,
    );
    // Debate autocrático más corto que el democrático.
    const autocracyDebateWeeks = run.results.filter(
      (r) => r.activeReform?.phase === "debate",
    ).length;
    expect(autocracyDebateWeeks).toBeLessThan(law.baseDebateWeeks);
  });

  it("escándalo determinista con SeededRng: disparo, penalizaciones y no disparo", () => {
    const law = lawById("tax_progressive_direct");
    const politics = makePolitics("democracy", threeParties(law.ideologyTarget, 60), {
      activeReform: makeActiveReform(law, {
        phase: "debate",
        weeksInPhase: 0,
        targetPhaseWeeks: 8,
        scandalRisk: 1,
      }),
    });
    const country = makeCountry({
      politics: { ...baseCountry.politics, governmentApproval: 70, socialStability: 70 },
    });

    const probability = ENGINE_CONFIG.reforms.scandalWeeklyProbabilityScale;
    let triggerSeed: string | undefined;
    let noTriggerSeed: string | undefined;
    for (let i = 0; i < 200; i += 1) {
      const probe = createRng(`scandal-${i}`);
      const roll = probe.next();
      if (roll < probability && triggerSeed === undefined) triggerSeed = `scandal-${i}`;
      if (roll >= probability && noTriggerSeed === undefined) noTriggerSeed = `scandal-${i}`;
    }
    expect(triggerSeed).toBeDefined();
    expect(noTriggerSeed).toBeDefined();

    const triggered = stepMacroReform(
      country,
      politics,
      10,
      createRng(triggerSeed!),
      { catalog },
    );
    expect(triggered.scandalTriggered).toBe(true);
    expect(triggered.scandal?.flag).toBe(REFORM_SCANDAL_FLAG);
    expect(InboxMessageSchema.safeParse(triggered.scandal?.message).success).toBe(true);
    expect(triggered.politicsV2.recentScandals).toBe(1);
    expect(triggered.country.politics.governmentApproval).toBeCloseTo(
      70 - ENGINE_CONFIG.reforms.scandalApprovalPenalty,
      6,
    );
    expect(triggered.country.politics.socialStability).toBeCloseTo(
      70 - ENGINE_CONFIG.reforms.scandalStabilityPenalty,
      6,
    );
    for (const p of triggered.politicsV2.parties) {
      expect(p.affinity).toBeCloseTo(
        60 - ENGINE_CONFIG.reforms.scandalPartyAffinityPenalty,
        6,
      );
    }
    expect(triggered.activeReform?.scandalRisk).toBe(ENGINE_CONFIG.reforms.scandalRiskAfterEruption);
    expect(triggered.activeReform?.weeksInPhase).toBe(1);
    expect(triggered.status).toBe("in_progress");

    const notTriggered = stepMacroReform(
      country,
      politics,
      10,
      createRng(noTriggerSeed!),
      { catalog },
    );
    expect(notTriggered.scandalTriggered).toBe(false);
    expect(notTriggered.scandal).toBeUndefined();
    expect(notTriggered.politicsV2.recentScandals).toBe(0);
    expect(notTriggered.country.politics.governmentApproval).toBe(70);
    expect(notTriggered.activeReform?.scandalRisk).toBe(1);

    // Con riesgo 0 no se consume el rng.
    let calls = 0;
    const countingRng: Rng = {
      next: () => {
        calls += 1;
        return 0;
      },
      range: (min, max) => min,
      getState: () => createRng("x").getState(),
    };
    const zeroRiskPolitics = makePolitics("democracy", threeParties(law.ideologyTarget, 60), {
      activeReform: makeActiveReform(law, { phase: "debate", scandalRisk: 0 }),
    });
    stepMacroReform(country, zeroRiskPolitics, 10, countingRng, { catalog });
    expect(calls).toBe(0);
  });

  it("la Plataforma de Estado Digital reduce el riesgo de escándalo una sola vez", () => {
    const law = lawById("tax_progressive_direct");
    const country = makeCountry({
      politics: { ...baseCountry.politics, governmentApproval: 70, socialStability: 70 },
      cabinetV2: makeCabinet(3),
    });
    const withoutPolitics = makePolitics("democracy", threeParties(law.ideologyTarget, 60), {
      activeReform: makeActiveReform(law, { phase: "debate" }),
    });
    const withDigitalPolitics = makePolitics("democracy", threeParties(law.ideologyTarget, 60), {
      activeReform: makeActiveReform(law, { phase: "debate" }),
    });

    const without = bribeForReform(withoutPolitics, country, 10);
    const mitigated = bribeForReform(withDigitalPolitics, withDigitalPlatform(country), 10);
    const baseRisk = without.activeReform?.scandalRisk ?? 0;
    const mitigatedRisk = mitigated.activeReform?.scandalRisk ?? 0;
    const reduction = ENGINE_CONFIG.reforms.digitalStatePlatformScandalRiskReduction;
    expect(baseRisk).toBeGreaterThan(0);
    expect(mitigatedRisk).toBeCloseTo(baseRisk * (1 - reduction), 6);

    const scale = ENGINE_CONFIG.reforms.scandalWeeklyProbabilityScale;
    const baseProbability = Math.min(1, baseRisk * scale);
    const mitigatedProbability = Math.min(1, mitigatedRisk * scale);
    let seed: string | undefined;
    for (let i = 0; i < 1000; i += 1) {
      const roll = createRng(`digital-${i}`).next();
      if (roll >= mitigatedProbability && roll < baseProbability) {
        seed = `digital-${i}`;
        break;
      }
    }
    expect(seed).toBeDefined();
    const withoutStep = stepMacroReform(
      country,
      without.politicsV2,
      10,
      createRng(seed!),
      { catalog },
    );
    const mitigatedStep = stepMacroReform(
      withDigitalPlatform(country),
      mitigated.politicsV2,
      10,
      createRng(seed!),
      { catalog },
    );
    expect(withoutStep.scandalTriggered).toBe(true);
    expect(mitigatedStep.scandalTriggered).toBe(false);
  });

  it("determinismo exacto entre dos corridas con la misma semilla", () => {
    const law = lawById("tax_progressive_direct");
    const politics = makePolitics("democracy", threeParties(law.ideologyTarget, 80));
    const started = startMacroReform(politics, law.id, 0);
    const country = makeCountry({
      politics: { ...baseCountry.politics, governmentApproval: 60 },
    });
    const first = runReform(country, started.politicsV2, 1, createRng("same-seed"));
    const second = runReform(country, started.politicsV2, 1, createRng("same-seed"));
    expect(second.final).toEqual(first.final);
    expect(second.country).toEqual(first.country);
    expect(second.politicsV2).toEqual(first.politicsV2);
    expect(second.results).toEqual(first.results);
  });

  it("pureza e inmutabilidad: no muta entradas congeladas en acciones ni en step", () => {
    const law = lawById("tax_progressive_direct");
    const basePolitics = deepFreeze(
      makePolitics("democracy", threeParties(law.ideologyTarget, 50)),
    );
    const pristineCountry = deepFreeze(
      makeCountry({ cabinetV2: makeCabinet(3), politics: { ...baseCountry.politics, governmentApproval: 60 } }),
    );
    const politicsSnapshot = clone(basePolitics);
    const countrySnapshot = clone(pristineCountry);

    const started = startMacroReform(basePolitics, law.id, 0);
    expect(started.applied).toBe(true);
    expect(basePolitics).toEqual(politicsSnapshot);
    expect(started.politicsV2).not.toBe(basePolitics);

    const debatePolitics = deepFreeze(
      makePolitics("democracy", threeParties(law.ideologyTarget, 50), {
        activeReform: makeActiveReform(law, {
          phase: "debate",
          targetPhaseWeeks: 8,
          scandalRisk: 1,
        }),
      }),
    );
    const debateSnapshot = clone(debatePolitics);

    const offered = offerReformConcession(debatePolitics, "p2", "welfare", "expansion", 10);
    expect(offered.applied).toBe(true);
    const bribed = bribeForReform(debatePolitics, pristineCountry, 10);
    expect(bribed.applied).toBe(true);
    const withdrawn = withdrawMacroReform(debatePolitics);
    expect(withdrawn.applied).toBe(true);
    expect(debatePolitics).toEqual(debateSnapshot);

    const stepResult = stepMacroReform(pristineCountry, debatePolitics, 10, createRng("pureza"), {
      catalog,
    });
    expect(debatePolitics).toEqual(debateSnapshot);
    expect(pristineCountry).toEqual(countrySnapshot);
    expect(stepResult.country).not.toBe(pristineCountry);
    expect(stepResult.politicsV2).not.toBe(debatePolitics);
    expect(stepResult.country.structuralModifiers).not.toBe(pristineCountry.structuralModifiers);
  });

  it("sin reforma activa devuelve idle sin consumir rng", () => {
    const politics = makePolitics("democracy", threeParties({ economic: 0, institutional: 0 }, 50));
    let calls = 0;
    const rng: Rng = {
      next: () => {
        calls += 1;
        return 0.5;
      },
      range: (min) => min,
      getState: () => createRng("idle").getState(),
    };
    const result = stepMacroReform(makeCountry(), politics, 0, rng);
    expect(result.status).toBe("idle");
    expect(result.scandalTriggered).toBe(false);
    expect(calls).toBe(0);
  });

  it("lanza error si la ley activa o su categoría no coinciden con el catálogo", () => {
    const law = lawById("tax_progressive_direct");
    const badCategory = makePolitics("democracy", threeParties(law.ideologyTarget, 50), {
      activeReform: makeActiveReform(law, { category: "labor_regime" }),
    });
    expect(() =>
      stepMacroReform(makeCountry(), badCategory, 1, createRng("err")),
    ).toThrow(RangeError);
    const unknownLaw = makePolitics("democracy", threeParties(law.ideologyTarget, 50), {
      activeReform: makeActiveReform(law, { lawId: "unknown_law" }),
    });
    expect(() =>
      stepMacroReform(makeCountry(), unknownLaw, 1, createRng("err")),
    ).toThrow(RangeError);
  });
});

describe("reforms — computeEnactedLawsSummary", () => {
  it("agrega las 6 leyes vigentes por defecto (efectos, flags y multiplicadores)", () => {
    const summary = computeEnactedLawsSummary(DEFAULT_ENACTED_LAWS);
    expect(summary.laws).toHaveLength(6);
    expect(summary.locksMonetaryStance).toBe(false);
    expect(summary.unlocksNuclearMegaprojects).toBe(false);
    expect(summary.privateDevSpeedMultiplier).toBe(1);
    expect(summary.megaprojectCostMultiplier).toBe(1);
    expect(summary.effects.investmentClimate).toBeCloseTo(2, 6);
    expect(summary.effects.gdpGrowthAnnual).toBeCloseTo(0.001, 6);
    expect(summary.effects.securityIndex).toBeCloseTo(1.5, 6);
    expect(summary.effects.stability).toBeCloseTo(3.6, 6);
    expect(summary.effects.taxCollection).toBeCloseTo(0.003, 6);
  });

  it("refleja leyes institucionales, nucleares y de mercado", () => {
    const enacted: EnactedLaws = {
      tax_structure: "tax_pro_corporate_investment",
      labor_regime: "labor_flexible_market",
      monetary_institution: "monetary_independent_cb",
      energy_doctrine: "energy_nuclear_enabled",
      security_rule_of_law: "security_rights_based",
      market_framework: "market_free_enterprise",
    };
    const summary = computeEnactedLawsSummary(enacted);
    expect(summary.locksMonetaryStance).toBe(true);
    expect(summary.unlocksNuclearMegaprojects).toBe(true);
    expect(summary.privateDevSpeedMultiplier).toBeCloseTo(1.25, 6);
    expect(summary.megaprojectCostMultiplier).toBeCloseTo(1.1, 6);
    const enactedLaws = Object.values(enacted).map((id) => catalog[id]!);
    const expectedInvestment = enactedLaws.reduce(
      (sum, law) => sum + (law.effects.investmentClimate ?? 0),
      0,
    );
    const expectedGrowth = enactedLaws.reduce(
      (sum, law) => sum + (law.effects.gdpGrowthAnnual ?? 0),
      0,
    );
    expect(summary.effects.investmentClimate).toBeCloseTo(expectedInvestment, 6);
    expect(summary.effects.gdpGrowthAnnual).toBeCloseTo(expectedGrowth, 6);
  });

  it("rechaza leyes vigentes desconocidas", () => {
    const enacted: EnactedLaws = { ...DEFAULT_ENACTED_LAWS, tax_structure: "nope" };
    expect(() => computeEnactedLawsSummary(enacted)).toThrow(RangeError);
    const emptyCatalog: MacroReformCatalog = Object.create(null);
    expect(() => computeEnactedLawsSummary(enacted, emptyCatalog)).toThrow(RangeError);
  });
});
