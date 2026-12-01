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
import { CountryProfileSchema } from "../src/schema/countryProfile";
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
