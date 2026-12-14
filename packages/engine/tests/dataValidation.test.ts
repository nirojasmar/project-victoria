import { describe, expect, it } from "vitest";
import { RAW_COUNTRY_PROFILES, RAW_EVENTS_2022 } from "@victoria/data";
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
