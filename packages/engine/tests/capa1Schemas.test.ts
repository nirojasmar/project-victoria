import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import {
  ActiveReformSchema,
  CabinetSlotV2Schema,
  CabinetStateV2Schema,
  CountryProfileSchema,
  DEFAULT_END_TICK,
  DEFAULT_END_YEAR,
  DiscretePoliciesStateSchema,
  DiscretePolicyPatchSchema,
  EnactedLawsSchema,
  GameOverStateSchema,
  GameStatusSchema,
  MacroReformLawSchema,
  MandatePromiseSchema,
  MegaprojectDefinitionSchema,
  MegaprojectInstanceSchema,
  MinisterV2Schema,
  PartiesListSchema,
  PartySchema,
  PoliticsV2StateSchema,
  RegionProfileSchema,
  RegionRuntimeStateSchema,
  RegionsProfileListSchema,
  RegionsRuntimeListSchema,
  VALID_MANDATES_BY_PORTFOLIO_V2,
} from "../src/index";

type Num = Record<string, unknown>;

const makeRegion = (overrides: Num = {}): Num => ({
  id: "r1",
  name: "Región Uno",
  isCapital: true,
  coordinates: [-74.1, 4.6],
  populationWeight: 0.5,
  traits: ["financial_center"],
  tier: 2,
  privateDevelopment: 40,
  regionalOrder: 60,
  ...overrides,
});

const makeParties = (): Num[] => [
  {
    id: "p1",
    name: "Partido A",
    ideology: { economic: 0.2, institutional: 0.1 },
    seatShare: 0.5,
    affinity: 70,
    inGovernment: true,
  },
  {
    id: "p2",
    name: "Partido B",
    ideology: { economic: -0.3, institutional: 0.2 },
    seatShare: 0.3,
    affinity: 45,
    inGovernment: false,
  },
  {
    id: "p3",
    name: "Partido C",
    ideology: { economic: 0.4, institutional: -0.5 },
    seatShare: 0.2,
    affinity: 30,
    inGovernment: false,
  },
];

const validDiscretePolicies = {
  taxLevel: "standard",
  monetaryStance: "neutral",
  tradeStance: "selective_openness",
  budgetLevels: {
    infrastructure: "maintenance",
    welfare: "maintenance",
    educationScience: "expansion",
    securityJustice: "maintenance",
    defense: "austerity",
  },
};

const validMinister = {
  id: "m_fin",
  name: "Ana Ruiz",
  portfolio: "finance",
  competence: 4,
  integrity: 3,
  ideology: { economic: 0.1, institutional: 0.2 },
  trait: "technocrat",
};

const validCabinet = {
  finance: { minister: validMinister, mandate: "fiscal_discipline" },
};

const validMegaproject = {
  id: "rail_corridor",
  name: "Corredor Ferroviario",
  description: "Conecta regiones por tren.",
  idealTraits: ["agricultural_belt", "conflict_zone"],
  baseDurationWeeks: 96,
  baseCostBillionsUsd: 12.5,
  costPctGdpMultiplier: 0.02,
  annualMaintenancePctGdp: 0.001,
  allowMultiplePerRegion: false,
  maxPerCountry: 3,
  effects: { transport: 6, regionalOrder: 4 },
  completionApprovalBonus: 5,
};

const validMegaprojectInstance = {
  instanceId: "inst_1",
  definitionId: "rail_corridor",
  regionId: "r1",
  phase: "phase_2_construction",
  progressPct: 40,
  weeksElapsed: 30,
  totalWeeks: 96,
  costOverrunMultiplier: 1.05,
  startedTick: 10,
  hasIdealTraitBonus: true,
};

const validEnactedLaws = {
  tax_structure: "progressive",
  labor_regime: "standard_protection",
  monetary_institution: "independent_central_bank",
  energy_doctrine: "mixed_transition",
  security_rule_of_law: "integral_security",
  market_framework: "mixed_economy",
};

const validActiveReform = {
  lawId: "progressive_tax",
  category: "tax_structure",
  phase: "debate",
  weeksInPhase: 2,
  targetPhaseWeeks: 8,
};

const validPoliticsV2 = {
  regimeType: "democracy",
  parties: makeParties(),
  enactedLaws: validEnactedLaws,
  weeksUntilElection: 120,
};

const validMacroReformLaw = {
  id: "progressive_tax",
  category: "tax_structure",
  name: "Tributación Progresiva",
  description: "Sube la carga a rentas altas.",
  ideologyTarget: { economic: -0.5, institutional: 0.2 },
  effects: { taxCollection: 0.02, stability: 1 },
  baseStudyWeeks: 4,
  baseDebateWeeks: 8,
};

describe("Capa 1 — regiones", () => {
  it("acepta regiones válidas con defaults y rechaza claves extra", () => {
    const parsed = RegionProfileSchema.parse(makeRegion());
    expect(parsed.megaprojects).toEqual([]);
    expect(RegionProfileSchema.safeParse(makeRegion({ extra: true })).success).toBe(false);
    expect(
      RegionProfileSchema.safeParse(
        makeRegion({
          traits: ["deep_water_port", "energy_basin"],
          tier: 5,
        }),
      ).success,
    ).toBe(true);
  });

  it("rechaza traits fuera de rango, duplicados, tier y coordenadas inválidas", () => {
    expect(RegionProfileSchema.safeParse(makeRegion({ traits: [] })).success).toBe(false);
    expect(
      RegionProfileSchema.safeParse(makeRegion({ traits: ["university_hub", "university_hub"] }))
        .success,
    ).toBe(false);
    expect(RegionProfileSchema.safeParse(makeRegion({ traits: ["unknown"] })).success).toBe(false);
    expect(RegionProfileSchema.safeParse(makeRegion({ tier: 6 })).success).toBe(false);
    expect(RegionProfileSchema.safeParse(makeRegion({ tier: 0 })).success).toBe(false);
    expect(RegionProfileSchema.safeParse(makeRegion({ tier: 1.5 })).success).toBe(false);
    expect(RegionProfileSchema.safeParse(makeRegion({ coordinates: [181, 0] })).success).toBe(
      false,
    );
    expect(RegionProfileSchema.safeParse(makeRegion({ coordinates: [0, -91] })).success).toBe(
      false,
    );
  });

  it("valida capital única, IDs únicos, suma de populationWeight y tolerancia 1e-4", () => {
    const validList = [
      makeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
      makeRegion({ id: "r2", isCapital: false, populationWeight: 0.3 }),
      makeRegion({ id: "r3", isCapital: false, populationWeight: 0.2 }),
    ];
    expect(RegionsProfileListSchema.safeParse(validList).success).toBe(true);

    const withinTolerance = [
      makeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
      makeRegion({ id: "r2", isCapital: false, populationWeight: 0.49999 }),
    ];
    expect(RegionsProfileListSchema.safeParse(withinTolerance).success).toBe(true);

    const badSum = [
      makeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
      makeRegion({ id: "r2", isCapital: false, populationWeight: 0.4 }),
    ];
    expect(RegionsProfileListSchema.safeParse(badSum).success).toBe(false);

    expect(
      RegionsProfileListSchema.safeParse([
        makeRegion({ id: "r1", isCapital: false, populationWeight: 1 }),
      ]).success,
    ).toBe(false);
    expect(
      RegionsProfileListSchema.safeParse([
        makeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
        makeRegion({ id: "r2", isCapital: true, populationWeight: 0.5 }),
      ]).success,
    ).toBe(false);
    expect(
      RegionsProfileListSchema.safeParse([
        makeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
        makeRegion({ id: "r1", isCapital: false, populationWeight: 0.5 }),
      ]).success,
    ).toBe(false);
    expect(RegionsProfileListSchema.safeParse([]).success).toBe(true);
  });

  it("valida RegionRuntimeState y rechaza claves extra", () => {
    const runtime = {
      ...makeRegion(),
      countryId: "ARG",
    };
    const parsed = RegionRuntimeStateSchema.parse(runtime);
    expect(parsed.tierProgressWeeks).toBe(0);
    expect(parsed.megaprojects).toEqual([]);
    expect(RegionRuntimeStateSchema.safeParse({ ...runtime, extra: 1 }).success).toBe(false);
  });

  it("valida instancias de megaproyecto y sus límites", () => {
    const parsed = MegaprojectInstanceSchema.parse(validMegaprojectInstance);
    expect(parsed.variant).toBe("standard");
    expect(MegaprojectInstanceSchema.safeParse({ ...validMegaprojectInstance, progressPct: 101 }).success).toBe(false);
    expect(MegaprojectInstanceSchema.safeParse({ ...validMegaprojectInstance, costOverrunMultiplier: 0 }).success).toBe(false);
    expect(MegaprojectInstanceSchema.safeParse({ ...validMegaprojectInstance, extra: true }).success).toBe(false);
  });

  it("RegionsRuntimeListSchema exige pesos, capital única y megaproyectos coherentes", () => {
    const runtimeRegion = (overrides: Num = {}): Num => ({
      ...makeRegion(overrides),
      countryId: "ARG",
      ...overrides,
    });
    const baseRegions = [
      runtimeRegion({
        id: "r1",
        isCapital: true,
        populationWeight: 0.6,
        megaprojects: [validMegaprojectInstance],
      }),
      runtimeRegion({ id: "r2", isCapital: false, populationWeight: 0.4 }),
    ];
    expect(RegionsRuntimeListSchema.safeParse(baseRegions).success).toBe(true);
    expect(RegionsRuntimeListSchema.safeParse([]).success).toBe(true);

    const badSum = [
      runtimeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
      runtimeRegion({ id: "r2", isCapital: false, populationWeight: 0.4 }),
    ];
    expect(RegionsRuntimeListSchema.safeParse(badSum).success).toBe(false);

    const noCapital = [
      runtimeRegion({ id: "r1", isCapital: false, populationWeight: 0.5 }),
      runtimeRegion({ id: "r2", isCapital: false, populationWeight: 0.5 }),
    ];
    expect(RegionsRuntimeListSchema.safeParse(noCapital).success).toBe(false);

    const twoCapitals = [
      runtimeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
      runtimeRegion({ id: "r2", isCapital: true, populationWeight: 0.5 }),
    ];
    expect(RegionsRuntimeListSchema.safeParse(twoCapitals).success).toBe(false);

    const wrongRegion = [
      runtimeRegion({
        id: "r1",
        isCapital: true,
        populationWeight: 0.6,
        megaprojects: [{ ...validMegaprojectInstance, regionId: "r2" }],
      }),
      runtimeRegion({ id: "r2", isCapital: false, populationWeight: 0.4 }),
    ];
    expect(RegionsRuntimeListSchema.safeParse(wrongRegion).success).toBe(false);

    const duplicateInstance = [
      runtimeRegion({
        id: "r1",
        isCapital: true,
        populationWeight: 0.6,
        megaprojects: [validMegaprojectInstance],
      }),
      runtimeRegion({
        id: "r2",
        isCapital: false,
        populationWeight: 0.4,
        megaprojects: [{ ...validMegaprojectInstance, regionId: "r2" }],
      }),
    ];
    expect(RegionsRuntimeListSchema.safeParse(duplicateInstance).success).toBe(false);
  });
});

describe("Capa 1 — megaproyectos", () => {
  it("acepta una definición válida con defaults y rechaza claves extra", () => {
    const parsed = MegaprojectDefinitionSchema.parse(validMegaproject);
    expect(parsed.id).toBe("rail_corridor");
    expect(
      MegaprojectDefinitionSchema.parse({
        ...validMegaproject,
        id: "strategic_power_plant",
        variant: "nuclear",
        requiredBudgetMinLevel: "expansion",
      }).variant,
    ).toBe("nuclear");
    expect(
      MegaprojectDefinitionSchema.safeParse({ ...validMegaproject, extra: true }).success,
    ).toBe(false);
    expect(
      MegaprojectDefinitionSchema.safeParse({ ...validMegaproject, id: "unknown" }).success,
    ).toBe(false);
    expect(
      MegaprojectDefinitionSchema.safeParse({ ...validMegaproject, baseDurationWeeks: 0 }).success,
    ).toBe(false);
  });
});

describe("Capa 1 — políticas discretas", () => {
  it("acepta estado y patch válidos con defaults", () => {
    const parsed = DiscretePoliciesStateSchema.parse(validDiscretePolicies);
    expect(parsed.lastTaxChangeDelta).toBe(0);
    expect(parsed.cooldowns.taxLevel).toBe(0);
    expect(DiscretePolicyPatchSchema.parse({ taxLevel: "high" }).taxLevel).toBe("high");
    expect(
      DiscretePoliciesStateSchema.safeParse({
        ...validDiscretePolicies,
        extra: true,
      }).success,
    ).toBe(false);
  });

  it("rechaza niveles inválidos y cooldowns negativos", () => {
    expect(
      DiscretePoliciesStateSchema.safeParse({ ...validDiscretePolicies, taxLevel: "max" }).success,
    ).toBe(false);
    expect(
      DiscretePoliciesStateSchema.safeParse({
        ...validDiscretePolicies,
        budgetLevels: {
          ...validDiscretePolicies.budgetLevels,
          defense: "massive",
        },
      }).success,
    ).toBe(false);
    expect(
      DiscretePoliciesStateSchema.safeParse({
        ...validDiscretePolicies,
        cooldowns: { taxLevel: -1 },
      }).success,
    ).toBe(false);
  });
});

describe("Capa 1 — partidos y reformas", () => {
  it("valida 3..5 partidos, suma de seatShare y tolerancia 1e-4", () => {
    expect(PartiesListSchema.safeParse(makeParties()).success).toBe(true);

    const withinTolerance = makeParties();
    withinTolerance[2] = { ...withinTolerance[2], seatShare: 0.20005 };
    expect(PartiesListSchema.safeParse(withinTolerance).success).toBe(true);

    const badSum = makeParties();
    badSum[2] = { ...badSum[2], seatShare: 0.15 };
    expect(PartiesListSchema.safeParse(badSum).success).toBe(false);

    expect(PartiesListSchema.safeParse(makeParties().slice(0, 2)).success).toBe(false);
    expect(
      PartiesListSchema.safeParse([
        ...makeParties(),
        { ...makeParties()[0], id: "p4", seatShare: 0 },
        { ...makeParties()[0], id: "p5", seatShare: 0 },
        { ...makeParties()[0], id: "p6", seatShare: 0 },
      ]).success,
    ).toBe(false);
    const duplicated = makeParties();
    duplicated[1] = { ...duplicated[1], id: "p1" };
    expect(PartiesListSchema.safeParse(duplicated).success).toBe(false);
    expect(PartySchema.safeParse({ ...makeParties()[0], extra: 1 }).success).toBe(false);
  });

  it("acepta leyes macro, leyes vigentes, reforma activa y promesas; rechaza extra", () => {
    const law = MacroReformLawSchema.parse(validMacroReformLaw);
    expect(law.requiresSupermajority).toBe(false);
    expect(law.privateDevSpeedMultiplier).toBe(1);
    expect(
      MacroReformLawSchema.safeParse({ ...validMacroReformLaw, extra: true }).success,
    ).toBe(false);
    expect(EnactedLawsSchema.safeParse(validEnactedLaws).success).toBe(true);
    expect(
      EnactedLawsSchema.safeParse({ ...validEnactedLaws, extra: true }).success,
    ).toBe(false);
    expect(EnactedLawsSchema.safeParse({ ...validEnactedLaws, tax_structure: "" }).success).toBe(
      false,
    );

    const reform = ActiveReformSchema.parse(validActiveReform);
    expect(reform.concessions).toEqual([]);
    expect(reform.bribeCount).toBe(0);
    expect(reform.scandalRisk).toBe(0);
    expect(
      ActiveReformSchema.safeParse({ ...validActiveReform, phase: "vote" }).success,
    ).toBe(true);
    expect(
      ActiveReformSchema.safeParse({ ...validActiveReform, phase: "invalid" }).success,
    ).toBe(false);
    expect(
      ActiveReformSchema.safeParse({ ...validActiveReform, scandalRisk: 1.2 }).success,
    ).toBe(false);
    expect(ActiveReformSchema.safeParse({ ...validActiveReform, extra: 1 }).success).toBe(false);

    const promise = MandatePromiseSchema.parse({
      id: "mp1",
      title: "Bajar inflación",
      description: "Inflación bajo 5%.",
      metric: "inflationRate",
      operator: "<=",
      threshold: 0.05,
      deadlineTick: 192,
    });
    expect(promise.status).toBe("active");
    expect(MandatePromiseSchema.safeParse({ ...promise, extra: 1 }).success).toBe(false);
  });

  it("valida PoliticsV2State con defaults y rechaza rangos inválidos", () => {
    const parsed = PoliticsV2StateSchema.parse(validPoliticsV2);
    expect(parsed.electionIntervalWeeks).toBe(192);
    expect(parsed.autocraticDrift).toBe(0);
    expect(parsed.civilWarActive).toBe(false);
    expect(parsed.recentScandals).toBe(0);
    expect(parsed.mandatePromises).toEqual([]);
    expect(
      PoliticsV2StateSchema.safeParse({ ...validPoliticsV2, autocraticDrift: 101 }).success,
    ).toBe(false);
    expect(
      PoliticsV2StateSchema.safeParse({ ...validPoliticsV2, civilWarCountdownWeeks: -1 }).success,
    ).toBe(false);
    expect(
      PoliticsV2StateSchema.safeParse({ ...validPoliticsV2, extra: true }).success,
    ).toBe(false);
  });
});

describe("Capa 1 — gabinete v2", () => {
  it("acepta ministro y gabinete válidos con defaults", () => {
    expect(MinisterV2Schema.parse(validMinister).competence).toBe(4);
    const slot = CabinetSlotV2Schema.parse(validCabinet.finance);
    expect(slot.delegated).toBe(false);
    expect(slot.lastActionTick).toBe(-1);
    const cabinet = CabinetStateV2Schema.parse(validCabinet);
    expect(cabinet.finance?.mandate).toBe("fiscal_discipline");
    expect(Object.keys(VALID_MANDATES_BY_PORTFOLIO_V2)).toEqual([
      "finance",
      "infrastructure",
      "interior",
      "foreignTrade",
    ]);
    expect(
      CabinetStateV2Schema.safeParse({
        ...validCabinet,
        interior: {
          minister: { ...validMinister, id: "m_int", portfolio: "interior" },
          mandate: "pacification",
        },
        foreignTrade: {
          minister: { ...validMinister, id: "m_ext", portfolio: "foreignTrade" },
          mandate: "free_trade_openness",
        },
        infrastructure: {
          minister: { ...validMinister, id: "m_inf", portfolio: "infrastructure" },
          mandate: "megaproject_push",
        },
      }).success,
    ).toBe(true);
  });

  it("rechaza competencia/integridad fuera de 1..5 o decimales", () => {
    for (const bad of [0, 6, 2.5]) {
      expect(MinisterV2Schema.safeParse({ ...validMinister, competence: bad }).success).toBe(false);
      expect(MinisterV2Schema.safeParse({ ...validMinister, integrity: bad }).success).toBe(false);
    }
    expect(MinisterV2Schema.safeParse({ ...validMinister, trait: "unknown" }).success).toBe(false);
    expect(MinisterV2Schema.safeParse({ ...validMinister, extra: 1 }).success).toBe(false);
  });

  it("rechaza desajuste de cartera/mandato y clave de gabinete", () => {
    expect(
      CabinetSlotV2Schema.safeParse({
        minister: validMinister,
        mandate: "pacification",
      }).success,
    ).toBe(false);
    expect(
      CabinetSlotV2Schema.safeParse({
        minister: validMinister,
        mandate: "fiscal_discipline",
        extra: 1,
      }).success,
    ).toBe(false);
    expect(
      CabinetStateV2Schema.safeParse({
        interior: { minister: validMinister, mandate: "fiscal_discipline" },
      }).success,
    ).toBe(false);
    expect(CabinetStateV2Schema.safeParse({ ...validCabinet, extra: 1 }).success).toBe(false);
  });
});

describe("Capa 1 — CountryProfile v2", () => {
  const baseProfile = CountryProfileSchema.parse(ARG);

  it("acepta campos v2 opcionales y rechaza nulos/extra", () => {
    const regions = [
      makeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
      makeRegion({ id: "r2", isCapital: false, populationWeight: 0.3 }),
      makeRegion({ id: "r3", isCapital: false, populationWeight: 0.2 }),
    ];
    const parsed = CountryProfileSchema.parse({
      ...ARG,
      regions,
      parties: makeParties(),
      cabinetPool: [validMinister],
      initialDiscretePolicies: validDiscretePolicies,
      initialEnactedLaws: validEnactedLaws,
      iconicArc: { title: "Arco", summary: "Resumen" },
    });
    expect(parsed.regions).toHaveLength(3);
    expect(CountryProfileSchema.safeParse({ ...ARG, extra: 1 }).success).toBe(false);
    expect(baseProfile.id).toBe("ARG");
  });

  it("exige 3..6 regiones en país jugable y 0 regiones en no jugable", () => {
    const twoRegions = [
      makeRegion({ id: "r1", isCapital: true, populationWeight: 0.5 }),
      makeRegion({ id: "r2", isCapital: false, populationWeight: 0.5 }),
    ];
    expect(CountryProfileSchema.safeParse({ ...ARG, regions: twoRegions }).success).toBe(false);

    const nonPlayable = { ...ARG, playable: false };
    expect(CountryProfileSchema.safeParse({ ...nonPlayable, regions: [] }).success).toBe(true);
    expect(
      CountryProfileSchema.safeParse({ ...nonPlayable, regions: twoRegions }).success,
    ).toBe(false);
  });

  it("rechaza cabinetPool con IDs de ministro duplicados", () => {
    expect(
      CountryProfileSchema.safeParse({
        ...ARG,
        cabinetPool: [validMinister, { ...validMinister, name: "Otro" }],
      }).success,
    ).toBe(false);
  });
});

describe("Capa 1 — GameOver y horizonte 2200", () => {
  it("expone constantes de fin de era y acepta nuevas causas", () => {
    expect(DEFAULT_END_YEAR).toBe(2200);
    expect(DEFAULT_END_TICK).toBe(9600);
    for (const status of [
      "anarchy_civil_war",
      "economic_collapse",
      "milestone_reached",
      "defeat",
      "playing",
    ] as const) {
      expect(GameStatusSchema.parse(status)).toBe(status);
    }
    expect(GameOverStateSchema.parse({ status: "anarchy_civil_war" }).endTick).toBe(9600);
    const parsed = GameOverStateSchema.parse({
      status: "milestone_reached",
      cause: "milestone_reached",
      milestoneTick: 960,
      endTick: 9600,
      tick: 960,
    });
    expect(parsed.milestoneTick).toBe(960);
    expect(parsed.cause).toBe("milestone_reached");
    expect(
      GameOverStateSchema.safeParse({ status: "economic_collapse", cause: "economic_collapse" })
        .success,
    ).toBe(true);
  });

  it("rechaza causas inválidas y claves extra", () => {
    expect(
      GameOverStateSchema.safeParse({ status: "milestone_reached", cause: "unknown" }).success,
    ).toBe(false);
    expect(
      GameOverStateSchema.safeParse({ status: "milestone_reached", extra: true }).success,
    ).toBe(false);
  });
});
