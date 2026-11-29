import { describe, expect, it } from "vitest";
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
});
