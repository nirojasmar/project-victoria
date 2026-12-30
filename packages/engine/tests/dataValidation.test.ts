import { describe, expect, it } from "vitest";
import {
  RAW_COUNTRY_PROFILES,
  RAW_EVENTS_2022,
  RAW_MACRO_REFORMS,
  RAW_MEGAPROJECTS,
  RAW_MINISTERS_POOL,
  RAW_REFORM_LAWS,
  RAW_RESOURCE_CATALOG,
  RAW_UNIQUE_MEGAPROJECTS,
} from "@victoria/data";
import { CABINET_PORTFOLIO_IDS, MINISTRY_IDS, MinisterSchema, MinisterV2Schema } from "../src/schema/cabinet";
import { ReformCategoryIdSchema, ReformLawSchema } from "../src/schema/politicsLaws";
import {
  DEFAULT_ENACTED_LAWS,
  MACRO_REFORM_CATEGORIES,
  MacroReformLawSchema,
} from "../src/schema/reforms";
import {
  MEGAPROJECT_IDS,
  MegaprojectDefinitionSchema,
  MegaprojectInstanceSchema,
} from "../src/schema/regions";
import {
  STRATEGIC_RESOURCE_IDS,
  UniqueMegaprojectCatalogSchema,
  UniqueMegaprojectDefinitionSchema,
  validateUniqueMegaprojectsAgainstCountries,
} from "../src/schema/uniqueMegaprojects";
import {
  RESOURCE_IDS,
  ResourceCatalogSchema,
  createResourceEndowmentMap,
} from "../src/schema/resources";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import CHN from "../../data/countries/CHN.json";
import COL from "../../data/countries/COL.json";
import DEU from "../../data/countries/DEU.json";
import ESP from "../../data/countries/ESP.json";
import GBR from "../../data/countries/GBR.json";
import JPN from "../../data/countries/JPN.json";
import MEX from "../../data/countries/MEX.json";
import RDM from "../../data/countries/RDM.json";
import RUS from "../../data/countries/RUS.json";
import SAU from "../../data/countries/SAU.json";
import USA from "../../data/countries/USA.json";
import { createInitialState } from "../src/core/initState";
import { createInitialWorldState } from "../src/core/initWorldState";
import { ENGINE_CONFIG } from "../src/config/constants";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { CountryProfile } from "../src/schema/countryProfile";
import { stepJournal } from "../src/systems/journal";
import { WorldEventCatalogSchema } from "../src/schema/worldEvents";

type IsReadonlyArray<T> = T extends readonly unknown[] ? (T extends unknown[] ? false : true) : false;

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const argProfile = CountryProfileSchema.parse(ARG);

describe("CountryProfileSchema", () => {
  it("cubre exactamente los 13 perfiles reales", () => {
    expect(Object.keys(REAL_PROFILES)).toEqual([
      "ARG",
      "BRA",
      "CHN",
      "COL",
      "DEU",
      "ESP",
      "GBR",
      "JPN",
      "MEX",
      "RDM",
      "RUS",
      "SAU",
      "USA",
    ]);
  });

  for (const [id, profile] of Object.entries(REAL_PROFILES)) {
    it(`acepta el perfil real ${id}`, () => {
      const parsed = CountryProfileSchema.parse(profile);
      expect(parsed.id).toBe(id);
    });
  }

  it("tolera un desvío sectorial dentro de la tolerancia de 1e-4", () => {
    const adjusted = {
      ...argProfile,
      economy: {
        ...argProfile.economy,
        sectors: {
          ...argProfile.economy.sectors,
          technology: argProfile.economy.sectors.technology + 5e-5,
        },
      },
    };
    expect(CountryProfileSchema.safeParse(adjusted).success).toBe(true);
  });

  it("rechaza sectores que no suman 1.0", () => {
    const invalid = {
      ...argProfile,
      economy: {
        ...argProfile.economy,
        sectors: {
          ...argProfile.economy.sectors,
          technology: argProfile.economy.sectors.technology + 0.01,
        },
      },
    };
    expect(CountryProfileSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza un gdpBillionsUsd negativo", () => {
    const invalid = {
      ...argProfile,
      economy: { ...argProfile.economy, gdpBillionsUsd: -1 },
    };
    expect(CountryProfileSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza un creditRatingScore fuera de la escala 1-18", () => {
    const tooLow = { ...argProfile, fiscal: { ...argProfile.fiscal, creditRatingScore: 0 } };
    const tooHigh = { ...argProfile, fiscal: { ...argProfile.fiscal, creditRatingScore: 19 } };
    expect(CountryProfileSchema.safeParse(tooLow).success).toBe(false);
    expect(CountryProfileSchema.safeParse(tooHigh).success).toBe(false);
  });

  it("rechaza un startDate con mes fuera de 01-12", () => {
    const invalidMonth = { ...argProfile, startDate: "2022-13" };
    expect(CountryProfileSchema.safeParse(invalidMonth).success).toBe(false);
  });

  it("aplica los valores por defecto fiscales si faltan (retrocompatibilidad)", () => {
    const { otherRevenuePctGdp: _other, isReserveCurrency: _reserve, ...legacyFiscal } =
      argProfile.fiscal;
    const legacy = { ...argProfile, fiscal: legacyFiscal };
    const parsed = CountryProfileSchema.parse(legacy);

    expect(parsed.fiscal.otherRevenuePctGdp).toBe(0);
    expect(parsed.fiscal.isReserveCurrency).toBe(false);
  });

  it("solo USA es emisor de la divisa de reserva", () => {
    for (const [id, profile] of Object.entries(REAL_PROFILES)) {
      expect(CountryProfileSchema.parse(profile).fiscal.isReserveCurrency).toBe(id === "USA");
    }
  });

  it("acepta los ingresos estructurales de los 13 perfiles dentro de [0, 1]", () => {
    for (const profile of Object.values(REAL_PROFILES)) {
      const other = CountryProfileSchema.parse(profile).fiscal.otherRevenuePctGdp;
      expect(other).toBeGreaterThan(0);
      expect(other).toBeLessThanOrEqual(1);
    }
  });

  it("puebla security en los 13 perfiles reales", () => {
    for (const profile of Object.values(REAL_PROFILES)) {
      const { security } = CountryProfileSchema.parse(profile);
      expect(security.securityIndex).toBeGreaterThanOrEqual(0);
      expect(security.securityIndex).toBeLessThanOrEqual(100);
      expect(security.internalConflictSeverity).toBeGreaterThanOrEqual(0);
      expect(security.internalConflictSeverity).toBeLessThanOrEqual(1);
    }
  });

  it("los países jugables declaran modificadores estructurales y objetivos de Journal", () => {
    for (const profile of Object.values(REAL_PROFILES)) {
      const parsed = CountryProfileSchema.parse(profile);
      if (!parsed.playable) continue;
      expect(parsed.structuralModifiers.length).toBeGreaterThanOrEqual(1);
      expect(parsed.journalEntries.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("COL declara el conflicto interno y el objetivo de pacificación", () => {
    const col = CountryProfileSchema.parse(COL);
    const conflict = col.structuralModifiers.find(
      (modifier) => modifier.id === "col_internal_conflict",
    );
    expect(conflict).toBeDefined();
    expect(conflict?.severity).toBeGreaterThan(0.5);
    expect(conflict?.isRemovable).toBe(true);

    const pacification = col.journalEntries.find(
      (entry) => entry.title === "Pacificación y Control Territorial",
    );
    expect(pacification).toBeDefined();
    expect(pacification?.requiredWeeks).toBe(48);
    expect(pacification?.removesModifierId).toBe("col_internal_conflict");
    expect(pacification?.rewardModifier).toBeDefined();
    expect(pacification?.targetConditions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ metric: "securityIndex", operator: ">=", threshold: 58 }),
        expect.objectContaining({ metric: "transport", operator: ">=", threshold: 64 }),
      ]),
    );
  });

  it("aplica los valores por defecto de seguridad y Journal si faltan (retrocompatibilidad)", () => {
    const {
      security: _security,
      structuralModifiers: _modifiers,
      journalEntries: _journal,
      ...legacy
    } = argProfile;
    const parsed = CountryProfileSchema.parse(legacy);

    expect(parsed.security).toEqual({ securityIndex: 65, internalConflictSeverity: 0 });
    expect(parsed.structuralModifiers).toEqual([]);
    expect(parsed.journalEntries).toEqual([]);
  });

  it("rechaza un securityIndex fuera de [0, 100]", () => {
    const tooHigh = {
      ...argProfile,
      security: { ...argProfile.security, securityIndex: 101 },
    };
    const tooLow = {
      ...argProfile,
      security: { ...argProfile.security, securityIndex: -1 },
    };
    expect(CountryProfileSchema.safeParse(tooHigh).success).toBe(false);
    expect(CountryProfileSchema.safeParse(tooLow).success).toBe(false);
  });

  it("rechaza un internalConflictSeverity fuera de [0, 1]", () => {
    const invalid = {
      ...argProfile,
      security: { ...argProfile.security, internalConflictSeverity: 1.1 },
    };
    expect(CountryProfileSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza una severidad de modificador fuera de [0, 1]", () => {
    const modifier = argProfile.structuralModifiers[0];
    if (!modifier) throw new Error("ARG debe declarar un modificador estructural");
    const invalid = {
      ...argProfile,
      structuralModifiers: [{ ...modifier, severity: 1.5 }],
    };
    expect(CountryProfileSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza objetivos de Journal con requiredWeeks <= 0 o targetConditions vacío", () => {
    const entry = argProfile.journalEntries[0];
    if (!entry) throw new Error("ARG debe declarar un objetivo de Journal");
    const zeroWeeks = {
      ...argProfile,
      journalEntries: [{ ...entry, requiredWeeks: 0 }],
    };
    const noConditions = {
      ...argProfile,
      journalEntries: [{ ...entry, targetConditions: [] }],
    };
    expect(CountryProfileSchema.safeParse(zeroWeeks).success).toBe(false);
    expect(CountryProfileSchema.safeParse(noConditions).success).toBe(false);
  });

  it("rechaza claves desconocidas en los bloques nuevos (.strict())", () => {
    const rootExtra = { ...argProfile, unknownBlock: true };
    const securityExtra = {
      ...argProfile,
      security: { ...argProfile.security, unknownSecurityKey: 1 },
    };
    const entry = argProfile.journalEntries[0];
    if (!entry) throw new Error("ARG debe declarar un objetivo de Journal");
    const journalExtra = {
      ...argProfile,
      journalEntries: [{ ...entry, unknownJournalKey: 1 }],
    };
    expect(CountryProfileSchema.safeParse(rootExtra).success).toBe(false);
    expect(CountryProfileSchema.safeParse(securityExtra).success).toBe(false);
    expect(CountryProfileSchema.safeParse(journalExtra).success).toBe(false);
  });

  it("createInitialState copia en profundidad seguridad, modificadores y Journal", () => {
    const parsed = CountryProfileSchema.parse(COL);
    const state = createInitialState(parsed);
    const sourceModifier = parsed.structuralModifiers[0];
    const sourceEntry = parsed.journalEntries[0];
    const sourceCondition = sourceEntry?.targetConditions[0];

    expect(state.country.security).toEqual(parsed.security);
    expect(state.country.security).not.toBe(parsed.security);
    expect(state.country.structuralModifiers).toEqual(parsed.structuralModifiers);
    expect(state.country.structuralModifiers[0]).not.toBe(sourceModifier);
    expect(state.country.structuralModifiers[0]?.effects).not.toBe(sourceModifier?.effects);
    expect(state.country.journalEntries).toEqual(parsed.journalEntries);
    expect(state.country.journalEntries[0]).not.toBe(sourceEntry);
    expect(state.country.journalEntries[0]?.targetConditions).not.toBe(sourceEntry?.targetConditions);
    expect(state.country.journalEntries[0]?.targetConditions[0]).not.toBe(sourceCondition);

    const reward = state.country.journalEntries.find(
      (entry) => entry.id === "col_pacification",
    )?.rewardModifier;
    const sourceReward = parsed.journalEntries.find(
      (entry) => entry.id === "col_pacification",
    )?.rewardModifier;
    expect(reward).toBeDefined();
    expect(reward).not.toBe(sourceReward);
    expect(reward?.effects).not.toBe(sourceReward?.effects);
  });

  it("createInitialState tolera un perfil legacy sin seguridad, modificadores ni Journal", () => {
    const {
      security: _security,
      structuralModifiers: _modifiers,
      journalEntries: _journal,
      ...legacy
    } = argProfile;
    const state = createInitialState(legacy as CountryProfile);

    expect(state.country.security).toEqual({
      securityIndex: 65,
      internalConflictSeverity: 0,
    });
    expect(state.country.structuralModifiers).toEqual([]);
    expect(state.country.journalEntries).toEqual([]);
    expect(Number.isFinite(state.country.investmentClimate)).toBe(true);
  });

  it("cada removesModifierId apunta a un modificador removible del mismo país", () => {
    for (const [id, raw] of Object.entries(REAL_PROFILES)) {
      const profile = CountryProfileSchema.parse(raw);
      for (const entry of profile.journalEntries) {
        if (entry.removesModifierId === undefined) continue;
        const modifier = profile.structuralModifiers.find(
          (candidate) => candidate.id === entry.removesModifierId,
        );
        expect(modifier, `${id}/${entry.id}`).toBeDefined();
        expect(modifier?.isRemovable, `${id}/${entry.id}`).toBe(true);
      }
    }
  });

  it("ningún objetivo real está cumplido en las métricas del tick 0", () => {
    for (const [id, raw] of Object.entries(REAL_PROFILES)) {
      const profile = CountryProfileSchema.parse(raw);
      const result = stepJournal(createInitialState(profile).country, ENGINE_CONFIG);
      for (const entry of result.country.journalEntries) {
        expect(entry.weeksMet, `${id}/${entry.id}`).toBe(0);
      }
    }
  });
});

describe("@victoria/data manifest", () => {
  it("expone los 13 perfiles reales sin duplicados ni faltantes", () => {
    const manifestIds = RAW_COUNTRY_PROFILES.map((profile) => profile.id);
    expect(manifestIds).toHaveLength(13);
    expect(new Set(manifestIds).size).toBe(13);
    expect([...manifestIds].sort()).toEqual(Object.keys(REAL_PROFILES).sort());
  });

  it("valida cada perfil crudo con CountryProfileSchema", () => {
    for (const profile of RAW_COUNTRY_PROFILES) {
      expect(CountryProfileSchema.parse(profile).id).toBe(profile.id);
    }
  });

  it("expone el catálogo crudo de 8 eventos válido", () => {
    expect(WorldEventCatalogSchema.parse(RAW_EVENTS_2022).events).toHaveLength(8);
  });

  it("es inmutable en tipo y en tiempo de ejecución", () => {
    expect(Object.isFrozen(RAW_COUNTRY_PROFILES)).toBe(true);
    const readonlyCheck: IsReadonlyArray<typeof RAW_COUNTRY_PROFILES> = true;
    expect(readonlyCheck).toBe(true);
  });
});

describe("Catálogos Fase 4", () => {
  it("resources.json define exactamente los 8 recursos con sus recetas", () => {
    expect(Object.keys(RAW_RESOURCE_CATALOG).sort()).toEqual([...RESOURCE_IDS].sort());

    const catalog = Object.fromEntries(
      Object.entries(RAW_RESOURCE_CATALOG).map(([id, entry]) => [
        id,
        ResourceCatalogSchema.parse(entry),
      ]),
    );

    const primaries = Object.values(catalog).filter((entry) => entry.type === "primary");
    const advanced = Object.values(catalog).filter((entry) => entry.type === "advanced");
    expect(primaries).toHaveLength(4);
    expect(advanced).toHaveLength(4);
    for (const entry of Object.values(catalog)) {
      expect(entry.basePriceIndex).toBe(100);
    }

    expect(catalog.machinery?.inputs).toMatchObject({
      minerals: expect.any(Number),
      energy: expect.any(Number),
    });
    expect(catalog.pharma?.inputs).toMatchObject({
      food: expect.any(Number),
      energy: expect.any(Number),
    });
    expect(catalog.electronics?.inputs).toMatchObject({
      minerals: expect.any(Number),
      energy: expect.any(Number),
    });
    expect(catalog.armaments?.inputs).toMatchObject({
      minerals: expect.any(Number),
      machinery: expect.any(Number),
      electronics: expect.any(Number),
    });
    for (const id of ["machinery", "pharma", "electronics", "armaments"] as const) {
      const inputs = catalog[id]?.inputs ?? {};
      expect(Object.keys(inputs).length).toBeGreaterThan(0);
      for (const value of Object.values(inputs)) expect(value).toBeGreaterThan(0);
    }
  });

  it("reforms.json define 18 leyes válidas con 3 opciones por categoría", () => {
    const laws = RAW_REFORM_LAWS.map((law) => ReformLawSchema.parse(law));
    expect(laws).toHaveLength(18);
    expect(new Set(laws.map((law) => law.id)).size).toBe(18);

    for (const category of ReformCategoryIdSchema.options) {
      const inCategory = laws.filter((law) => law.category === category);
      expect(inCategory, category).toHaveLength(3);
    }
    for (const law of laws) {
      expect(Object.keys(law.effects).length).toBeGreaterThan(0);
    }
  });

  it("ministers_pool.json valida todos los candidatos y cubre las 5 carteras", () => {
    const ministers = RAW_MINISTERS_POOL.map((minister) => MinisterSchema.parse(minister));
    expect(ministers.length).toBeGreaterThanOrEqual(MINISTRY_IDS.length * 2);
    expect(new Set(ministers.map((minister) => minister.id)).size).toBe(ministers.length);

    for (const ministry of MINISTRY_IDS) {
      const candidates = ministers.filter((minister) => minister.ministry === ministry);
      expect(candidates.length, ministry).toBeGreaterThanOrEqual(2);
      expect(new Set(candidates.map((candidate) => candidate.competence)).size).toBeGreaterThan(1);
    }
  });

  it("los 13 perfiles declaran régimen, facciones, leyes y dotaciones consistentes", () => {
    const lawsById = new Map(
      RAW_REFORM_LAWS.map((law) => {
        const parsed = ReformLawSchema.parse(law);
        return [parsed.id, parsed] as const;
      }),
    );

    for (const [id, raw] of Object.entries(REAL_PROFILES)) {
      const profile = CountryProfileSchema.parse(raw);
      if (profile.regimeType === "autocracy") {
        expect(profile.electionIntervalWeeks, id).toBe(0);
      } else {
        expect(profile.electionIntervalWeeks, id).toBe(192);
      }

      expect(profile.factions.length, id).toBeGreaterThanOrEqual(3);
      expect(profile.factions.length, id).toBeLessThanOrEqual(4);
      const lowerSum = profile.factions.reduce((sum, faction) => sum + faction.lowerSeatsShare, 0);
      const upperSum = profile.factions.reduce((sum, faction) => sum + faction.upperSeatsShare, 0);
      expect(Math.abs(lowerSum - 1), `${id} cámara baja`).toBeLessThan(1e-9);
      expect(Math.abs(upperSum - 1), `${id} cámara alta`).toBeLessThan(1e-9);

      for (const category of ReformCategoryIdSchema.options) {
        const lawId = profile.initialLaws[category];
        expect(lawId, `${id}/${category}`).toBeDefined();
        if (lawId === undefined) continue;
        const law = lawsById.get(lawId);
        expect(law, `${id}/${category}/${lawId}`).toBeDefined();
        expect(law?.category, `${id}/${category}/${lawId}`).toBe(category);
      }

      const endowmentKeys = Object.keys(profile.initialResourceEndowments);
      expect(endowmentKeys.length, id).toBeGreaterThan(0);
      for (const key of endowmentKeys) {
        expect(RESOURCE_IDS, `${id}/${key}`).toContain(key);
      }
    }
  });

  it("createInitialWorldState refleja los bloques políticos y legales del perfil", () => {
    const profiles = RAW_COUNTRY_PROFILES.map((raw) => CountryProfileSchema.parse(raw));
    const world = createInitialWorldState(profiles, { playerCountryId: "COL" });
    for (const profile of profiles) {
      const parliament = world.parliament?.[profile.id];
      expect(parliament?.regimeType, profile.id).toBe(profile.regimeType);
      expect(parliament?.hasUpperChamber, profile.id).toBe(profile.hasUpperChamber);
      expect(parliament?.electionIntervalWeeks, profile.id).toBe(profile.electionIntervalWeeks);
      expect(parliament?.weeksUntilElection, profile.id).toBe(profile.electionIntervalWeeks);
      expect(parliament?.activeLaws, profile.id).toEqual(profile.initialLaws);
      expect(parliament?.factions, profile.id).toEqual(profile.factions);

      const resources = world.resources?.[profile.id];
      const expectedEndowments = createResourceEndowmentMap(profile.initialResourceEndowments);
      expect(resources?.endowments, profile.id).toEqual(expectedEndowments);
      expect(resources?.endowments, profile.id).not.toBe(profile.initialResourceEndowments);
    }

    // El mapa de dotaciones se copia en profundidad (sin referencias compartidas).
    const colWorld = world.resources?.COL;
    const colProfile = profiles.find((profile) => profile.id === "COL");
    if (!colWorld || !colProfile) throw new Error("Falta COL");
    const sourceEndowments = colProfile.initialResourceEndowments;
    const originalEnergy = colWorld.endowments.energy;
    colWorld.endowments.energy = (originalEnergy ?? 0) + 5;
    expect(sourceEndowments.energy).toBe(originalEnergy);
    expect(colWorld.endowments).not.toBe(world.resources?.RDM?.endowments);
  });
});

describe("Dataset Año 2000 y Catálogos Capa 1 — Tarea 0.3", () => {
  it("los 13 perfiles parten de baselineYear 1999 y startDate 2000-01 con comercio mundial equilibrado", () => {
    let totalExports = 0;
    let totalImports = 0;

    for (const raw of RAW_COUNTRY_PROFILES) {
      const profile = CountryProfileSchema.parse(raw);
      expect(profile.baselineYear, profile.id).toBe(1999);
      expect(profile.startDate, profile.id).toBe("2000-01");
      totalExports += profile.trade.exportsBillionsUsd;
      totalImports += profile.trade.importsBillionsUsd;
    }

    expect(Math.abs(totalExports - totalImports)).toBeLessThan(1e-6);
  });

  it("megaprojects.json valida los 8 megaproyectos estratégicos de Capa 1", () => {
    const parsed = RAW_MEGAPROJECTS.map((item) => MegaprojectDefinitionSchema.parse(item));
    expect(parsed).toHaveLength(8);
    expect(parsed.map((item) => item.id).sort()).toEqual([...MEGAPROJECT_IDS].sort());
    expect(parsed.every((item) => item.kind === "regional_project")).toBe(true);
  });

  it("reforms.json valida las 6 categorías de Reformas Macro de Capa 1", () => {
    const parsed = RAW_MACRO_REFORMS.map((item) => MacroReformLawSchema.parse(item));
    expect(parsed.length).toBeGreaterThanOrEqual(18);
    expect(new Set(parsed.map((item) => item.id)).size).toBe(parsed.length);

    for (const category of MACRO_REFORM_CATEGORIES) {
      const lawsInCategory = parsed.filter((law) => law.category === category);
      expect(lawsInCategory.length, category).toBeGreaterThanOrEqual(3);
    }
  });

  it("DEFAULT_ENACTED_LAWS referencia leyes reales del catálogo en su categoría", () => {
    const lawsById = new Map(
      RAW_MACRO_REFORMS.map((raw) => MacroReformLawSchema.parse(raw)).map((law) => [law.id, law]),
    );
    for (const category of MACRO_REFORM_CATEGORIES) {
      const lawId = DEFAULT_ENACTED_LAWS[category];
      const law = lawsById.get(lawId);
      expect(law, `${category}: ${lawId}`).toBeDefined();
      expect(law?.category, `${category}: ${lawId}`).toBe(category);
    }
  });

  it("todos los países jugables declaran regiones, partidos, gabinete (≥8), políticas discretas, leyes v2 y arco icónico", () => {
    const macroLawsById = new Map(
      RAW_MACRO_REFORMS.map((law) => {
        const parsed = MacroReformLawSchema.parse(law);
        return [parsed.id, parsed] as const;
      }),
    );

    let totalRegions = 0;
    for (const raw of RAW_COUNTRY_PROFILES) {
      const profile = CountryProfileSchema.parse(raw);

      if (!profile.playable) {
        expect(profile.regimeType, profile.id).toBe("hybrid");
        expect(profile.regions ?? [], profile.id).toHaveLength(0);
        continue;
      }

      // Regiones (3..5 por país jugable) y pesos = 1.0
      expect(profile.regions, profile.id).toBeDefined();
      const regions = profile.regions ?? [];
      expect(regions.length, profile.id).toBeGreaterThanOrEqual(3);
      expect(regions.length, profile.id).toBeLessThanOrEqual(5);
      const popSum = regions.reduce((sum, r) => sum + r.populationWeight, 0);
      expect(Math.abs(popSum - 1), `${profile.id} populationWeight`).toBeLessThan(1e-4);
      totalRegions += regions.length;

      // Partidos (3..5) y seatShare = 1.0
      expect(profile.parties, profile.id).toBeDefined();
      const parties = profile.parties ?? [];
      expect(parties.length, profile.id).toBeGreaterThanOrEqual(3);
      expect(parties.length, profile.id).toBeLessThanOrEqual(5);
      const seatSum = parties.reduce((sum, p) => sum + p.seatShare, 0);
      expect(Math.abs(seatSum - 1), `${profile.id} seatShare`).toBeLessThan(1e-4);

      // Pool de ministros (>=8 cubriendo las 4 carteras)
      expect(profile.cabinetPool, profile.id).toBeDefined();
      const pool = (profile.cabinetPool ?? []).map((m) => MinisterV2Schema.parse(m));
      expect(pool.length, profile.id).toBeGreaterThanOrEqual(8);
      for (const portfolio of CABINET_PORTFOLIO_IDS) {
        expect(
          pool.filter((m) => m.portfolio === portfolio).length,
          `${profile.id}/${portfolio}`,
        ).toBeGreaterThanOrEqual(2);
      }

      // Políticas discretas iniciales, leyes v2 y arco icónico
      expect(profile.initialDiscretePolicies, profile.id).toBeDefined();
      expect(profile.iconicArc, profile.id).toBeDefined();
      expect(profile.initialEnactedLaws, profile.id).toBeDefined();
      const enacted = profile.initialEnactedLaws!;
      for (const category of MACRO_REFORM_CATEGORIES) {
        const law = macroLawsById.get(enacted[category]);
        expect(law, `${profile.id}/${category}/${enacted[category]}`).toBeDefined();
        expect(law?.category, `${profile.id}/${category}`).toBe(category);
      }
    }

    expect(totalRegions).toBeGreaterThanOrEqual(50);
  });
});

describe("Capa 2 — Ola 1 — Catálogo de 28 Megaproyectos Únicos (Tarea 1.1)", () => {
  const catalog = UniqueMegaprojectCatalogSchema.parse(RAW_UNIQUE_MEGAPROJECTS);
  const profiles = RAW_COUNTRY_PROFILES.map((raw) => CountryProfileSchema.parse(raw));
  const playableIds = profiles.filter((profile) => profile.playable).map((profile) => profile.id);
  const reformLawIds = new Set(RAW_MACRO_REFORMS.map((raw) => raw.id));

  it("valida exactamente 28 obras únicas en 12 países jugables (≥2 por país)", () => {
    expect(catalog).toHaveLength(28);
    expect(catalog.every((project) => project.kind === "unique_megaproject")).toBe(true);

    const countsByCountry = new Map<string, number>();
    for (const project of catalog) {
      countsByCountry.set(project.countryId, (countsByCountry.get(project.countryId) ?? 0) + 1);
    }
    expect([...countsByCountry.keys()].sort()).toEqual([...playableIds].sort());
    for (const countryId of playableIds) {
      expect(countsByCountry.get(countryId), countryId).toBeGreaterThanOrEqual(2);
    }
    expect([...countsByCountry.values()].some((count) => count === 3)).toBe(true);

    expect(validateUniqueMegaprojectsAgainstCountries(catalog, profiles)).toEqual([]);
  });

  it("incluye las 3 obras únicas exigidas para Colombia", () => {
    const byId = new Map(catalog.map((project) => [project.id, project] as const));

    expect(byId.get("col_tunel_la_linea")).toMatchObject({
      countryId: "COL",
      regionId: "col_bogota",
      era: 1,
      historicalPost2000: true,
    });
    expect(byId.get("col_superpuerto_cartagena")).toMatchObject({
      countryId: "COL",
      regionId: "col_barranquilla",
      era: 1,
      historicalPost2000: true,
    });
    const datacenters = byId.get("col_datacenters_orinoquia");
    expect(datacenters).toMatchObject({
      countryId: "COL",
      regionId: "col_orinoquia",
      era: 2,
      historicalPost2000: false,
    });
    expect(datacenters?.requiredTechId).toBeTruthy();
  });

  it("mantiene IDs, journalEntryId e iconos únicos y leyes existentes", () => {
    expect(new Set(catalog.map((project) => project.id)).size).toBe(catalog.length);
    expect(new Set(catalog.map((project) => project.journalEntryId)).size).toBe(catalog.length);
    expect(new Set(catalog.map((project) => project.uniqueIconId)).size).toBe(catalog.length);
    for (const project of catalog) {
      if (project.requiredLawId !== undefined) {
        expect(reformLawIds.has(project.requiredLawId), `${project.id}: ${project.requiredLawId}`).toBe(
          true,
        );
      }
    }
  });

  it("coherenta eras, requisitos tecnológicos y valores numéricos finitos y acotados", () => {
    for (const project of catalog) {
      expect(Number.isFinite(project.baseCostBillionsUsd), project.id).toBe(true);
      expect(project.baseDurationWeeks, project.id).toBeGreaterThanOrEqual(12);
      expect(project.baseDurationWeeks, project.id).toBeLessThanOrEqual(400);
      expect(project.baseCostBillionsUsd, project.id).toBeGreaterThan(0);
      expect(project.baseCostBillionsUsd, project.id).toBeLessThanOrEqual(100);
      expect(project.costPctGdpMultiplier, project.id).toBeGreaterThanOrEqual(0);
      expect(project.costPctGdpMultiplier, project.id).toBeLessThanOrEqual(0.05);
      expect(project.annualMaintenancePctGdp, project.id).toBeGreaterThanOrEqual(0);
      expect(project.annualMaintenancePctGdp, project.id).toBeLessThanOrEqual(0.05);
      if (project.prestigeBonus !== undefined) {
        expect(project.prestigeBonus, project.id).toBeGreaterThanOrEqual(0);
        expect(project.prestigeBonus, project.id).toBeLessThanOrEqual(10);
      }
      expect(Object.keys(project.effects).length, project.id).toBeGreaterThan(0);
      for (const value of Object.values(project.effects)) {
        if (value !== undefined) expect(Number.isFinite(value), project.id).toBe(true);
      }
      if (project.strategicResourceNeeds !== undefined) {
        for (const key of Object.keys(project.strategicResourceNeeds)) {
          expect(STRATEGIC_RESOURCE_IDS).toContain(key);
        }
        for (const value of Object.values(project.strategicResourceNeeds)) {
          if (value !== undefined) {
            expect(Number.isFinite(value), project.id).toBe(true);
            expect(value, project.id).toBeGreaterThanOrEqual(0);
            expect(value, project.id).toBeLessThanOrEqual(100);
          }
        }
      }
      if (project.era === 1) {
        expect(project.historicalPost2000, project.id).toBe(true);
      } else {
        expect(project.historicalPost2000, project.id).toBe(false);
        expect(project.requiredTechId, project.id).toMatch(/^tech_e2_[a-z0-9_]+$/);
      }
    }
  });

  it("rechaza duplicados, países/regiones inválidos y Era II sin tecnología", () => {
    const [first, second] = catalog;
    expect(first).toBeDefined();
    expect(second).toBeDefined();

    expect(UniqueMegaprojectCatalogSchema.safeParse([first, { ...first }]).success).toBe(false);
    expect(
      UniqueMegaprojectCatalogSchema.safeParse([
        first,
        { ...second, id: "otra_obra", journalEntryId: first!.journalEntryId },
      ]).success,
    ).toBe(false);

    expect(
      UniqueMegaprojectDefinitionSchema.safeParse({
        ...first,
        era: 2,
        historicalPost2000: false,
        requiredTechId: undefined,
      }).success,
    ).toBe(false);
    expect(UniqueMegaprojectDefinitionSchema.safeParse({ ...first, extra: true }).success).toBe(
      false,
    );

    expect(
      validateUniqueMegaprojectsAgainstCountries(
        [{ ...first!, countryId: "ZZZ", regionId: "r" }],
        profiles,
      ),
    ).not.toEqual([]);
    expect(
      validateUniqueMegaprojectsAgainstCountries(
        [{ ...first!, countryId: "RDM", regionId: "r" }],
        profiles,
      ),
    ).not.toEqual([]);
    expect(
      validateUniqueMegaprojectsAgainstCountries(
        [{ ...first!, regionId: "region_inexistente" }],
        profiles,
      ),
    ).not.toEqual([]);
  });

  it("mantiene compatibilidad retroactiva de kind en definiciones e instancias", () => {
    const definition = MegaprojectDefinitionSchema.parse(RAW_MEGAPROJECTS[0]);
    expect(definition.kind).toBe("regional_project");

    const legacyInstance = {
      instanceId: "inst_legacy",
      definitionId: "rail_corridor",
      regionId: "col_bogota",
      phase: "phase_2_construction",
      progressPct: 40,
      weeksElapsed: 30,
      totalWeeks: 96,
      costOverrunMultiplier: 1.05,
      startedTick: 10,
      hasIdealTraitBonus: true,
    };
    expect(MegaprojectInstanceSchema.parse(legacyInstance).kind).toBeUndefined();
    expect(
      MegaprojectInstanceSchema.parse({ ...legacyInstance, kind: "unique_megaproject" }).kind,
    ).toBe("unique_megaproject");
  });
});
