import { describe, expect, it } from "vitest";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import { createInitialWorldState } from "../src/core/initWorldState";
import {
  CabinetStateSchema,
  MinisterMandateSchema,
  MinisterSchema,
} from "../src/schema/cabinet";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import {
  ActiveBillSchema,
  IdeologyVectorSchema,
  PoliticalFactionSchema,
  PoliticalFactionsSchema,
  ReformLawSchema,
  ReformLawSelectionSchema,
} from "../src/schema/politicsLaws";
import {
  CountryResourcesStateSchema,
  RESOURCE_IDS,
  ResourceCatalogSchema,
  ResourceEndowmentMapSchema,
  ResourceEndowmentsSchema,
  ResourcePolicyMapSchema,
  ResourcePolicySchema,
  ResourcePriceMapSchema,
  createResourceEndowmentMap,
} from "../src/schema/resources";

const validFaction = {
  id: "f1",
  name: "Partido Alfa",
  ideology: { economic: 0.2, institutional: -0.3 },
  lowerSeatsShare: 0.6,
  upperSeatsShare: 0.5,
  loyalty: 70,
  inCoalition: true,
};

const validMinister = {
  id: "min_fin_1",
  name: "Ana Ruiz",
  ministry: "finance",
  competence: 80,
  integrity: 65,
  ideology: { economic: 0.1, institutional: 0.2 },
};

describe("Fase 4 — esquemas de recursos", () => {
  it("acepta una entrada de catálogo primaria y una avanzada con receta", () => {
    const primary = ResourceCatalogSchema.parse({
      type: "primary",
      parentSector: "agriculture",
      inputs: {},
      basePriceIndex: 100,
    });
    expect(primary.basePriceIndex).toBe(100);

    const advanced = ResourceCatalogSchema.parse({
      type: "advanced",
      parentSector: "industry",
      inputs: { minerals: 1.5, energy: 0.5 },
      basePriceIndex: 100,
    });
    expect(advanced.inputs).toEqual({ minerals: 1.5, energy: 0.5 });
  });

  it("rechaza catálogo con tipo inválido, insumo desconocido o basePriceIndex distinto de 100", () => {
    expect(
      ResourceCatalogSchema.safeParse({
        type: "service",
        parentSector: "industry",
        inputs: {},
        basePriceIndex: 100,
      }).success,
    ).toBe(false);
    expect(
      ResourceCatalogSchema.safeParse({
        type: "advanced",
        parentSector: "industry",
        inputs: { unobtainium: 1 },
        basePriceIndex: 100,
      }).success,
    ).toBe(false);
    expect(
      ResourceCatalogSchema.safeParse({
        type: "primary",
        parentSector: "industry",
        inputs: {},
        basePriceIndex: 99,
      }).success,
    ).toBe(false);
  });

  it("valida ResourcePolicy y rechaza subsidio/arancel fuera de rango o postura inválida", () => {
    const policy = ResourcePolicySchema.parse({});
    expect(policy).toEqual({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 });

    expect(ResourcePolicySchema.safeParse({ regulatoryStance: "promote" }).success).toBe(true);
    expect(ResourcePolicySchema.safeParse({ subsidyPctGdp: 1.1 }).success).toBe(false);
    expect(ResourcePolicySchema.safeParse({ subsidyPctGdp: Number.NaN }).success).toBe(false);
    expect(ResourcePolicySchema.safeParse({ tariffRate: -0.01 }).success).toBe(false);
    expect(ResourcePolicySchema.safeParse({ regulatoryStance: "ban" }).success).toBe(false);
  });

  it("rellena la política neutral de los 8 recursos y los precios base 100", () => {
    const policies = ResourcePolicyMapSchema.parse({});
    const prices = ResourcePriceMapSchema.parse({});
    for (const id of RESOURCE_IDS) {
      expect(policies[id]).toEqual({
        subsidyPctGdp: 0,
        regulatoryStance: "neutral",
        tariffRate: 0,
      });
      expect(prices[id]).toBe(100);
    }
  });

  it("acepta endowments no negativos y rechaza negativos", () => {
    expect(ResourceEndowmentsSchema.parse({})).toEqual({});
    expect(ResourceEndowmentsSchema.parse({ energy: 1.2 }).energy).toBe(1.2);
    expect(ResourceEndowmentsSchema.safeParse({ food: -0.1 }).success).toBe(false);
  });

  it("completa el mapa de dotaciones con 0 y exige los 8 recursos", () => {
    const map = createResourceEndowmentMap({ energy: 1.2 });
    expect(map).toEqual({
      food: 0,
      energy: 1.2,
      minerals: 0,
      materials: 0,
      machinery: 0,
      pharma: 0,
      electronics: 0,
      armaments: 0,
    });
    expect(ResourceEndowmentMapSchema.parse(map)).toEqual(map);
    expect(createResourceEndowmentMap()).not.toBe(createResourceEndowmentMap());

    const { food: _food, ...missingFood } = map;
    expect(ResourceEndowmentMapSchema.safeParse(missingFood).success).toBe(false);
    expect(ResourceEndowmentMapSchema.safeParse({ ...map, pharma: -1 }).success).toBe(false);

    const withDefault = CountryResourcesStateSchema.parse({
      policies: createDefaultPolicyMap(),
    });
    expect(withDefault.endowments).toEqual(createResourceEndowmentMap());
    const otherDefault = CountryResourcesStateSchema.parse({
      policies: createDefaultPolicyMap(),
    });
    expect(otherDefault.endowments).not.toBe(withDefault.endowments);
  });
});

function createDefaultPolicyMap() {
  return ResourcePolicyMapSchema.parse({});
}

describe("Fase 4 — esquemas políticos y de reformas", () => {
  it("valida vectores ideológicos en [-1, 1]", () => {
    expect(IdeologyVectorSchema.parse({ economic: -1, institutional: 1 })).toEqual({
      economic: -1,
      institutional: 1,
    });
    expect(IdeologyVectorSchema.safeParse({ economic: 1.01, institutional: 0 }).success).toBe(false);
    expect(IdeologyVectorSchema.safeParse({ economic: 0, institutional: -1.01 }).success).toBe(false);
    expect(
      IdeologyVectorSchema.safeParse({ economic: Number.POSITIVE_INFINITY, institutional: 0 }).success,
    ).toBe(false);
  });

  it("valida facciones y rechaza escaños fuera de rango o campos faltantes", () => {
    expect(PoliticalFactionSchema.parse(validFaction).id).toBe("f1");
    expect(
      PoliticalFactionSchema.safeParse({ ...validFaction, lowerSeatsShare: 1.2 }).success,
    ).toBe(false);
    expect(PoliticalFactionSchema.safeParse({ ...validFaction, loyalty: 101 }).success).toBe(false);
    expect(PoliticalFactionSchema.safeParse({ ...validFaction, unknown: true }).success).toBe(false);
  });

  it("exige suma 1.0 por cámara e IDs únicos cuando hay facciones", () => {
    const second = { ...validFaction, id: "f2", lowerSeatsShare: 0.4, upperSeatsShare: 0.5 };
    expect(PoliticalFactionsSchema.parse([validFaction, second])).toHaveLength(2);
    expect(PoliticalFactionsSchema.safeParse([]).success).toBe(true);
    expect(
      PoliticalFactionsSchema.safeParse([validFaction, { ...second, lowerSeatsShare: 0.3 }]).success,
    ).toBe(false);
    expect(
      PoliticalFactionsSchema.safeParse([validFaction, { ...second, upperSeatsShare: 0.4 }]).success,
    ).toBe(false);
    expect(
      PoliticalFactionsSchema.safeParse([validFaction, { ...second, id: "f1" }]).success,
    ).toBe(false);
  });

  it("valida ReformLaw y rechaza categoría inválida o semanas no positivas", () => {
    const law = {
      id: "health_mixed",
      category: "health",
      name: "Sistema Mixto",
      description: "Combina aseguramiento público y privado.",
      ideologyTarget: { economic: 0.1, institutional: 0.2 },
      effects: { investmentClimate: 2, inflationAnnual: -0.005 },
      baseWeeksPerStage: 4,
    };
    expect(ReformLawSchema.parse(law).category).toBe("health");
    expect(ReformLawSchema.safeParse({ ...law, category: "defense" }).success).toBe(false);
    expect(ReformLawSchema.safeParse({ ...law, baseWeeksPerStage: 0 }).success).toBe(false);
    expect(ReformLawSchema.safeParse({ ...law, effects: { unknownEffect: 1 } }).success).toBe(false);
  });

  it("valida ActiveBill con defaults y rechaza etapa o riesgo inválidos", () => {
    const bill = ActiveBillSchema.parse({
      lawId: "health_mixed",
      category: "health",
      stage: "study",
    });
    expect(bill).toEqual({
      lawId: "health_mixed",
      category: "health",
      stage: "study",
      weeksInStage: 0,
      supportBonus: 0,
      concessionsApplied: [],
      bribeCount: 0,
      scandalRisk: 0,
    });

    expect(
      ActiveBillSchema.safeParse({
        lawId: "labor_flex",
        category: "labor",
        stage: "upper_chamber",
        weeksInStage: 2,
        supportBonus: 0.15,
        concessionsApplied: ["f2"],
        bribeCount: 1,
        scandalRisk: 0.25,
      }).success,
    ).toBe(true);
    expect(
      ActiveBillSchema.safeParse({ lawId: "x", category: "labor", stage: "plenary" }).success,
    ).toBe(false);
    expect(
      ActiveBillSchema.safeParse({
        lawId: "x",
        category: "labor",
        stage: "debate",
        scandalRisk: 1.2,
      }).success,
    ).toBe(false);
    expect(
      ActiveBillSchema.safeParse({
        lawId: "x",
        category: "labor",
        stage: "debate",
        bribeCount: -1,
      }).success,
    ).toBe(false);
  });

  it("valida la selección de leyes vigentes por categoría", () => {
    expect(ReformLawSelectionSchema.parse({}).education).toBeUndefined();
    expect(ReformLawSelectionSchema.parse({ education: "edu_public" }).education).toBe(
      "edu_public",
    );
    expect(ReformLawSelectionSchema.safeParse({ unknown_category: "x" }).success).toBe(false);
    expect(ReformLawSelectionSchema.safeParse({ education: "" }).success).toBe(false);
  });
});

describe("Fase 4 — esquemas de gabinete", () => {
  it("valida Minister en los límites 0 y 100 y rechaza fuera de rango", () => {
    expect(MinisterSchema.parse({ ...validMinister, competence: 0, integrity: 100 }).competence).toBe(
      0,
    );
    expect(MinisterSchema.safeParse({ ...validMinister, competence: 101 }).success).toBe(false);
    expect(MinisterSchema.safeParse({ ...validMinister, integrity: -1 }).success).toBe(false);
    expect(MinisterSchema.safeParse({ ...validMinister, ministry: "defense" }).success).toBe(false);
  });

  it("valida MinisterMandate con defaults y rechaza campos extra", () => {
    const mandate = MinisterMandateSchema.parse({ minister: validMinister, mandate: "austerity" });
    expect(mandate.delegated).toBe(false);
    expect(mandate.lastActionTick).toBe(-1);
    expect(
      MinisterMandateSchema.safeParse({
        minister: validMinister,
        mandate: "austerity",
        unknown: 1,
      }).success,
    ).toBe(false);
    expect(
      MinisterMandateSchema.safeParse({
        minister: validMinister,
        mandate: "anti_inflation",
      }).success,
    ).toBe(false);
    expect(
      MinisterMandateSchema.safeParse({
        minister: { ...validMinister, ministry: "central_bank" },
        mandate: "austerity",
      }).success,
    ).toBe(false);
  });

  it("valida CabinetState vacío y con cartera, y rechaza cartera cruzada", () => {
    expect(CabinetStateSchema.parse({})).toEqual({});
    const cabinet = CabinetStateSchema.parse({
      finance: { minister: validMinister, mandate: "austerity", delegated: true },
    });
    expect(cabinet.finance?.minister.id).toBe("min_fin_1");

    expect(
      CabinetStateSchema.safeParse({
        finance: { minister: { ...validMinister, ministry: "central_bank" }, mandate: "x" },
      }).success,
    ).toBe(false);
    expect(CabinetStateSchema.safeParse({ economy: { mandate: "x" } }).success).toBe(false);
  });
});

describe("Fase 4 — extensión retrocompatible de CountryProfile y WorldState", () => {
  it("los 13 perfiles reales parsean con los bloques de Fase 4 poblados", () => {
    for (const raw of RAW_COUNTRY_PROFILES) {
      const profile = CountryProfileSchema.parse(raw);
      expect(["democracy", "hybrid", "autocracy"]).toContain(profile.regimeType);
      expect(profile.electionIntervalWeeks === 0 || profile.electionIntervalWeeks === 192).toBe(
        true,
      );
      expect(profile.factions.length).toBeGreaterThanOrEqual(3);
      expect(Object.keys(profile.initialLaws).sort()).toEqual(
        [
          "education",
          "health",
          "labor",
          "security_justice",
          "tax_system",
          "trade_regime",
        ].sort(),
      );
      expect(Object.keys(profile.initialResourceEndowments).length).toBeGreaterThan(0);
    }
  });

  it("tolera un perfil legacy sin los campos de Fase 4", () => {
    const parsed = CountryProfileSchema.parse(RAW_COUNTRY_PROFILES[0]);
    const {
      regimeType: _regime,
      hasUpperChamber: _upper,
      electionIntervalWeeks: _interval,
      factions: _factions,
      initialLaws: _laws,
      initialResourceEndowments: _endowments,
      ...legacy
    } = parsed;
    const reparsed = CountryProfileSchema.parse(legacy);
    expect(reparsed.regimeType).toBe("democracy");
    expect(reparsed.electionIntervalWeeks).toBe(192);
  });

  it("rechaza nuevos campos inválidos en CountryProfile", () => {
    const parsed = CountryProfileSchema.parse(RAW_COUNTRY_PROFILES[0]);
    expect(CountryProfileSchema.safeParse({ ...parsed, regimeType: "monarchy" }).success).toBe(
      false,
    );
    expect(
      CountryProfileSchema.safeParse({ ...parsed, electionIntervalWeeks: -4 }).success,
    ).toBe(false);
    expect(
      CountryProfileSchema.safeParse({
        ...parsed,
        factions: [{ ...validFaction, lowerSeatsShare: 0.9 }],
      }).success,
    ).toBe(false);
    expect(
      CountryProfileSchema.safeParse({
        ...parsed,
        initialResourceEndowments: { energy: -1 },
      }).success,
    ).toBe(false);
  });

  it("createInitialWorldState puebla resources, parliament, activeBill, cabinet y precios globales", () => {
    const profiles = RAW_COUNTRY_PROFILES.map((raw) => CountryProfileSchema.parse(raw));
    const world = createInitialWorldState(profiles, { playerCountryId: "COL" });

    expect(world.global.resourcePrices).toBeDefined();
    for (const id of RESOURCE_IDS) {
      expect(world.global.resourcePrices?.[id]).toBe(100);
    }

    for (const id of world.countryOrder) {
      const profile = profiles.find((candidate) => candidate.id === id);
      if (!profile) throw new Error(`Falta el perfil ${id}`);
      expect(world.resources?.[id]?.policies.energy.regulatoryStance).toBe("neutral");
      expect(world.resources?.[id]?.endowments).toEqual(
        createResourceEndowmentMap(profile.initialResourceEndowments),
      );
      expect(world.resources?.[id]?.endowments).not.toBe(profile.initialResourceEndowments);
      expect(["democracy", "hybrid", "autocracy"]).toContain(world.parliament?.[id]?.regimeType);
      expect(world.parliament?.[id]?.weeksUntilElection).toBe(
        world.parliament?.[id]?.electionIntervalWeeks,
      );
      expect(world.activeBill?.[id]).toBeUndefined();
      expect(world.cabinet?.[id]).toEqual({});
    }

    expect(world.resources?.COL?.policies.food).not.toBe(
      world.resources?.RDM?.policies.food,
    );
    expect(world.resources?.COL?.endowments).not.toBe(world.resources?.RDM?.endowments);

    // Mutar el mundo no debe alterar el perfil de origen.
    const col = profiles.find((candidate) => candidate.id === "COL");
    const before = col?.initialResourceEndowments.energy;
    const colEndowments = world.resources?.COL?.endowments;
    if (!colEndowments) throw new Error("Faltan dotaciones de COL");
    colEndowments.energy = (colEndowments.energy ?? 0) + 10;
    expect(col?.initialResourceEndowments.energy).toBe(before);
  });
});
