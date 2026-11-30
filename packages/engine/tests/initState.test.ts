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
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState, INITIAL_GLOBAL_ENVIRONMENT } from "../src/core/initState";
import { createRng } from "../src/core/rng";
import { step } from "../src/core/step";
import { computeInvestmentClimateTarget } from "../src/systems/investment";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: Array<[string, CountryProfile]> = Object.entries(REAL_PROFILES).map(
  ([id, raw]) => [id, CountryProfileSchema.parse(raw)],
);

/** Recorre el estado y devuelve los valores numéricos no finitos encontrados. */
function nonFinitePaths(value: unknown, path = "state"): string[] {
  if (typeof value === "number") {
    return Number.isFinite(value) ? [] : [path];
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => nonFinitePaths(child, `${path}.${key}`));
  }
  return [];
}

const argProfile = CountryProfileSchema.parse(ARG);

describe("createInitialState", () => {
  it("arranca en el tick 0 con el año y mes de startDate", () => {
    const state = createInitialState(argProfile);
    expect(state.tick).toBe(0);
    expect(state.year).toBe(2022);
    expect(state.month).toBe(1);
  });

  it("usa el entorno global inicial y no lo comparte entre estados", () => {
    const first = createInitialState(argProfile);
    const second = createInitialState(argProfile);
    expect(first.global).toEqual(INITIAL_GLOBAL_ENVIRONMENT);
    expect(first.global).not.toBe(second.global);
    expect(first.global).not.toBe(INITIAL_GLOBAL_ENVIRONMENT);
  });

  it("los saldos y el crecimiento del tick anterior arrancan en 0", () => {
    const { country } = createInitialState(argProfile);
    expect(country.lastFiscalBalanceBillions).toBe(0);
    expect(country.lastTradeBalanceBillions).toBe(0);
    expect(country.lastMonthlyGdpGrowth).toBe(0);
  });

  it("los sectores suman el PIB del perfil (tolerancia 1e-6)", () => {
    for (const [id, profile] of profiles) {
      const { sectorGdpBillions } = createInitialState(profile).country;
      const total = Object.values(sectorGdpBillions).reduce((sum, value) => sum + value, 0);
      expect(Math.abs(total - profile.economy.gdpBillionsUsd), id).toBeLessThanOrEqual(1e-6);
    }
  });

  it("inicializa los 12 países jugables con clima de inversión en [10, 95]", () => {
    const playable = profiles.filter(([, profile]) => profile.playable);
    expect(playable).toHaveLength(12);

    for (const [id, profile] of playable) {
      const { investmentClimate } = createInitialState(profile).country;
      expect(Number.isFinite(investmentClimate), id).toBe(true);
      expect(investmentClimate, id).toBeGreaterThanOrEqual(10);
      expect(investmentClimate, id).toBeLessThanOrEqual(95);
    }
  });

  it("usa los cinco pilares y no salta en el tick 1", () => {
    const playable = profiles.filter(([, profile]) => profile.playable);

    for (const [id, profile] of playable) {
      const initial = createInitialState(profile);
      const infrastructureAverage =
        (profile.infrastructure.energy +
          profile.infrastructure.transport +
          profile.infrastructure.telecom) /
        3;

      expect(initial.country.investmentClimate, id).toBeCloseTo(
        computeInvestmentClimateTarget(initial.country, infrastructureAverage, ENGINE_CONFIG),
        10,
      );

      const { report } = step(initial, {}, createRng(`tick-1-${id}`));
      expect(
        Math.abs(report.investmentClimate.value - initial.country.investmentClimate),
        id,
      ).toBeLessThan(0.1);
    }
  });

  it("no produce NaN ni Infinity en ningún campo del estado", () => {
    for (const [id, profile] of profiles) {
      const state = createInitialState(profile);
      expect(nonFinitePaths(state), id).toEqual([]);
    }
  });

  it("no muta el perfil de entrada y devuelve copias propias", () => {
    const snapshot = JSON.parse(JSON.stringify(argProfile)) as CountryProfile;
    const state = createInitialState(argProfile);

    expect(argProfile).toEqual(snapshot);

    state.country.fiscal.taxRates.income = 0.99;
    state.country.politics.socialStability = 0;
    expect(argProfile).toEqual(snapshot);
  });

  it("es determinista para el mismo perfil", () => {
    expect(createInitialState(argProfile)).toEqual(createInitialState(argProfile));
  });

  it("subir el impuesto corporativo reduce el clima de inversión inicial", () => {
    const baseline = createInitialState(argProfile).country.investmentClimate;
    const higherTax: CountryProfile = {
      ...argProfile,
      fiscal: {
        ...argProfile.fiscal,
        taxRates: { ...argProfile.fiscal.taxRates, corporate: 0.5 },
      },
    };
    expect(createInitialState(higherTax).country.investmentClimate).toBeLessThan(baseline);
  });

  it("acota el clima de inversión a [0, 100] con perfiles extremos", () => {
    const extreme: CountryProfile = {
      ...argProfile,
      fiscal: {
        ...argProfile.fiscal,
        taxRates: { ...argProfile.fiscal.taxRates, corporate: 1 },
        creditRatingScore: 18,
        bondYield10y: 0.5,
        budgetPctGdp: {
          ...argProfile.fiscal.budgetPctGdp,
          education: 0,
          researchAndDev: 0,
        },
      },
      infrastructure: { energy: 0, transport: 0, telecom: 0 },
      politics: { ...argProfile.politics, socialStability: 0 },
    };
    const { investmentClimate } = createInitialState(extreme).country;
    expect(investmentClimate).toBe(0);
  });
});
