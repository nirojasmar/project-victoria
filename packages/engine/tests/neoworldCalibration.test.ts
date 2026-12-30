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
import { runWorldSimulation } from "../src/core/worldRunner";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { PolicyDecisions } from "../src/schema/simulationState";
import {
  validateBilateralTradeMatrix,
  validateTradeFrictionMatrix,
  type WorldState,
} from "../src/schema/worldState";

const PLAYABLE_IDS = [
  "USA",
  "JPN",
  "DEU",
  "GBR",
  "CHN",
  "ESP",
  "MEX",
  "BRA",
  "ARG",
  "SAU",
  "COL",
  "RUS",
] as const;

const PROFILES: CountryProfile[] = [
  ARG,
  BRA,
  CHN,
  COL,
  DEU,
  ESP,
  GBR,
  JPN,
  MEX,
  RDM,
  RUS,
  SAU,
  USA,
].map((raw) => CountryProfileSchema.parse(raw));

const PROFILE_BY_ID = new Map(PROFILES.map((profile) => [profile.id, profile]));

const BASELINE_WORLD_GDP_2000 = 32822.71;
const TRADE_TOLERANCE = 1e-6;
const SHARE_TOLERANCE = 1e-4;
const MAX_ERRORS = 25;

function collectNonFinite(value: unknown, path: string, errors: string[]): void {
  if (typeof value === "number") {
    if (!Number.isFinite(value) && errors.length < MAX_ERRORS) {
      errors.push(`${path} no es finito: ${value}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectNonFinite(item, `${path}[${index}]`, errors));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      collectNonFinite(item, `${path}.${key}`, errors);
    }
  }
}

function numeric(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "object" && value !== null && "value" in value) {
    const inner = (value as { value: unknown }).value;
    if (typeof inner === "number") return inner;
  }
  return Number.NaN;
}

function assertFiniteWorld(world: WorldState): void {
  const errors: string[] = [];
  collectNonFinite(world, "world", errors);
  expect(errors, errors.join("\n")).toEqual([]);
}

function assertTradeInvariants(world: WorldState): void {
  const order = [...world.countryOrder];
  const errors = validateBilateralTradeMatrix(world.bilateralTrade, order);
  expect(errors, errors.join("\n")).toEqual([]);
  const frictionErrors = validateTradeFrictionMatrix(world.tradeFrictions, order);
  expect(frictionErrors, frictionErrors.join("\n")).toEqual([]);

  for (const from of order) {
    const row = world.bilateralTrade[from]!;
    for (const to of order) {
      const flow = row[to] ?? 0;
      expect(flow).toBeGreaterThanOrEqual(0);
      if (from === to) expect(flow).toBe(0);
    }
  }

  let totalExports = 0;
  let totalImports = 0;
  for (const id of order) {
    for (const to of order) totalExports += world.bilateralTrade[id]?.[to] ?? 0;
    for (const from of order) totalImports += world.bilateralTrade[from]?.[id] ?? 0;
  }
  expect(Math.abs(totalExports - totalImports)).toBeLessThan(TRADE_TOLERANCE);
}

function seatShareSum(world: WorldState, id: string): number {
  const parties =
    world.politicsV2?.[id]?.parties ??
    world.countries[id]?.politicsV2?.parties ??
    [];
  return parties.reduce((sum, party) => sum + numeric(party.seatShare), 0);
}

function assertPoliticalAndRegionalInvariants(world: WorldState): void {
  for (const id of PLAYABLE_IDS) {
    const country = world.countries[id]!;
    const regions = country.regions ?? [];
    const populationWeightSum = regions.reduce(
      (sum, region) => sum + numeric(region.populationWeight),
      0,
    );
    expect(Math.abs(populationWeightSum - 1)).toBeLessThan(SHARE_TOLERANCE);

    const seatSum = seatShareSum(world, id);
    expect(seatSum).toBeGreaterThan(0);
    expect(Math.abs(seatSum - 1)).toBeLessThan(SHARE_TOLERANCE);
  }
}

function cagr(initial: number, final: number, years: number): number {
  return Math.pow(final / initial, 1 / years) - 1;
}

describe("Calibración NeoWorld Capa 1 — horizonte 2000–2200", () => {
  it("simula 20 años (960 ticks, seed 42) con 12 países jugables + RDM sin divergencias numéricas", () => {
    const result = runWorldSimulation(PROFILES, { months: 960, seed: 42 });
    const { finalState, history } = result;

    expect(finalState.tick).toBe(960);
    expect(finalState.year).toBe(2020);
    assertFiniteWorld(finalState);

    for (const id of finalState.countryOrder) {
      const series = history.countries[id];
      expect(series, `Falta serie histórica de ${id}`).toBeDefined();
      expect(series!.gdp).toHaveLength(961);
      expect(series!.inflation).toHaveLength(961);
    }

    assertTradeInvariants(finalState);
    expect(numeric(finalState.global.worldTradeBillionsUsd)).toBeGreaterThan(4933.2);

    const worldGdp = numeric(finalState.global.worldGdpBillionsUsd);
    const worldGrowth = cagr(BASELINE_WORLD_GDP_2000, worldGdp, 20);
    expect(worldGdp).toBeGreaterThan(BASELINE_WORLD_GDP_2000 * 1.5);
    expect(worldGdp).toBeLessThan(BASELINE_WORLD_GDP_2000 * 2.6);
    expect(worldGrowth).toBeGreaterThan(0.02);
    expect(worldGrowth).toBeLessThan(0.055);

    assertPoliticalAndRegionalInvariants(finalState);

    const cagrs = PLAYABLE_IDS.map((id) => {
      const profile = PROFILE_BY_ID.get(id)!;
      const finalGdp = numeric(finalState.countries[id]!.economy.gdpBillionsUsd);
      expect(Number.isFinite(finalGdp)).toBe(true);
      expect(finalGdp).toBeGreaterThan(0);
      return cagr(numeric(profile.economy.gdpBillionsUsd), finalGdp, 20);
    });
    for (const id of finalState.countryOrder) {
      const profile = PROFILE_BY_ID.get(id)!;
      const finalGdp = numeric(finalState.countries[id]!.economy.gdpBillionsUsd);
      const countryCagr = cagr(numeric(profile.economy.gdpBillionsUsd), finalGdp, 20);
      expect(
        countryCagr,
        `${id} contrajo ${(countryCagr * 100).toFixed(2)}% CAGR (mínimo -1.5%)`,
      ).toBeGreaterThanOrEqual(-0.015);
    }
    const roundedCagrs = new Set(cagrs.map((value) => value.toFixed(3)));
    expect(roundedCagrs.size).toBeGreaterThanOrEqual(8);
    expect(Math.max(...cagrs) - Math.min(...cagrs)).toBeGreaterThan(0.05);

    const argentina = finalState.countries.ARG!;
    const argentinaCagr = cagrs[PLAYABLE_IDS.indexOf("ARG")]!;
    expect(argentinaCagr).toBeLessThan(worldGrowth);
    expect(numeric(argentina.fiscal.debtToGdpRatio)).toBeGreaterThan(0.3);
    expect(numeric(argentina.economy.unemploymentRate)).toBeGreaterThan(0.08);
    expect(numeric(argentina.politics.governmentApproval)).toBeGreaterThan(0);

    const china = finalState.countries.CHN!;
    const chinaProfile = PROFILE_BY_ID.get("CHN")!;
    const chinaCagr = cagrs[PLAYABLE_IDS.indexOf("CHN")]!;
    expect(chinaCagr).toBeGreaterThan(0.02);
    expect(numeric(china.economy.gdpBillionsUsd)).toBeGreaterThan(
      numeric(chinaProfile.economy.gdpBillionsUsd) * 1.5,
    );
    let upgradedRegions = 0;
    const chinaFinalRegions = china.regions ?? [];
    for (const initialRegion of chinaProfile.regions ?? []) {
      const finalRegion = chinaFinalRegions.find((region) => region.id === initialRegion.id)!;
      expect(finalRegion, `Región china ausente: ${initialRegion.id}`).toBeDefined();
      expect(numeric(finalRegion.privateDevelopment)).toBeGreaterThan(
        numeric(initialRegion.privateDevelopment),
      );
      expect(numeric(finalRegion.tier)).toBeGreaterThanOrEqual(numeric(initialRegion.tier));
      if (numeric(finalRegion.tier) > numeric(initialRegion.tier)) upgradedRegions += 1;
    }
    expect(upgradedRegions).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it("permite pacificar Colombia con estrategia realista sin quiebra", () => {
    const months = 240;
    const baseline = runWorldSimulation(PROFILES, {
      months,
      seed: 42,
      playerCountryId: "COL",
      playerPolicyProvider: () => ({} as PolicyDecisions),
    });
    const strategy = runWorldSimulation(PROFILES, {
      months,
      seed: 42,
      playerCountryId: "COL",
      playerPolicyProvider: (world) => ({
        discretePolicyPatch: {
          budgetLevels: {
            securityJustice: "national_priority",
            welfare: "expansion",
            educationScience: "expansion",
          },
        },
        ...(world.tick === 0
          ? {
              startMegaproject: {
                regionId: "col_cali",
                definitionId: "territorial_control_center" as const,
              },
            }
          : {}),
      }),
    });

    assertFiniteWorld(strategy.finalState);
    assertTradeInvariants(strategy.finalState);

    const initialProfile = PROFILE_BY_ID.get("COL")!;
    const initialCali = (initialProfile.regions ?? []).find((region) => region.id === "col_cali")!;
    const initialOrder = numeric(initialCali.regionalOrder);
    const initialSecurity = numeric(initialProfile.security.securityIndex);

    const baseCountry = baseline.finalState.countries.COL!;
    const baseCali = (baseCountry.regions ?? []).find((region) => region.id === "col_cali")!;
    const country = strategy.finalState.countries.COL!;
    const cali = (country.regions ?? []).find((region) => region.id === "col_cali")!;

    expect(strategy.finalState.gameStatus.status).toBe("playing");
    const debtToGdp = numeric(country.fiscal.debtToGdpRatio);
    expect(debtToGdp).toBeLessThan(2);

    const finalOrder = numeric(cali.regionalOrder);
    const securityIndex = numeric(country.security.securityIndex);
    expect(finalOrder).toBeGreaterThan(initialOrder + 20);
    expect(finalOrder).toBeGreaterThan(numeric(baseCali.regionalOrder) + 20);
    expect(securityIndex).toBeGreaterThan(initialSecurity);
    expect(securityIndex).toBeGreaterThan(numeric(baseCountry.security.securityIndex) + 15);
    expect(cali.megaprojects.some((project) => project.definitionId === "territorial_control_center")).toBe(
      true,
    );
  }, 60_000);

  it(
    "resiste 200 años (9.600 ticks, 2000–2200) sin NaN ni pérdida de invariantes",
    () => {
      const result = runWorldSimulation(PROFILES, { months: 9600, seed: 42 });
      const { finalState } = result;

      expect(finalState.tick).toBe(9600);
      expect(finalState.year).toBe(2200);
      expect(finalState.gameStatus.cause).toBe("end_of_era_2200");
      assertFiniteWorld(finalState);

      assertTradeInvariants(finalState);
      assertPoliticalAndRegionalInvariants(finalState);

      for (const id of finalState.countryOrder) {
        const country = finalState.countries[id]!;
        const inflation = numeric(country.economy.inflationRate);
        const debtToGdp = numeric(country.fiscal.debtToGdpRatio);
        expect(inflation).toBeGreaterThanOrEqual(-0.1);
        expect(inflation).toBeLessThanOrEqual(0.2);
        expect(debtToGdp).toBeGreaterThanOrEqual(0);
        expect(debtToGdp).toBeLessThanOrEqual(ENGINE_CONFIG.fiscal.maxDebtToGdpRatio);
        expect(numeric(country.fiscal.reservesBillionsUsd)).toBeGreaterThanOrEqual(0);
        const initialGdp = numeric(PROFILE_BY_ID.get(id)!.economy.gdpBillionsUsd);
        const finalGdp = numeric(country.economy.gdpBillionsUsd);
        expect(finalGdp, `${id} colapsó su PIB en 200 años`).toBeGreaterThan(initialGdp * 0.1);
        expect(
          cagr(initialGdp, finalGdp, 200),
          `${id} contrajo más de -1.5% CAGR en 200 años`,
        ).toBeGreaterThanOrEqual(-0.015);
      }
    },
    180_000,
  );
});
