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
import { createInitialWorldState } from "../src/core/initWorldState";
import type { TrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import type { WorldState } from "../src/schema/worldState";
import { stepGlobalMarkets } from "../src/index";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const world = createInitialWorldState(profiles);
const baseline = stepGlobalMarkets(world);
const { globalMarkets } = ENGINE_CONFIG;

function getCountry(state: WorldState, id: string): CountryRuntimeState {
  const country = state.countries[id];
  if (country === undefined) throw new Error(`País ausente: ${id}`);
  return country;
}

function mapCountries(
  state: WorldState,
  patch: (country: CountryRuntimeState) => CountryRuntimeState,
): WorldState {
  const countries: Record<string, CountryRuntimeState> = {};
  for (const id of state.countryOrder) {
    countries[id] = patch(getCountry(state, id));
  }
  return { ...state, countries };
}

function sumDrivers(metric: TrackedMetric): number {
  return metric.drivers.reduce((total, driver) => total + driver.delta, 0);
}

function expectExplained(metric: TrackedMetric): void {
  expect(sumDrivers(metric)).toBeCloseTo(metric.value - metric.previous, 9);
}

describe("stepGlobalMarkets", () => {
  it("es determinista, no muta la entrada y deja todos los agregados finitos", () => {
    const snapshot = JSON.stringify(world);
    const first = stepGlobalMarkets(world, {
      oilPriceShockMultiplier: 2,
      stochasticOilDelta: 0.05,
    });
    const second = stepGlobalMarkets(world, {
      oilPriceShockMultiplier: 2,
      stochasticOilDelta: 0.05,
    });

    expect(first).toEqual(second);
    expect(JSON.stringify(world)).toBe(snapshot);

    for (const value of [
      first.global.worldGdpBillionsUsd,
      first.global.worldInflationWeighted,
      first.global.worldTradeBillionsUsd,
      first.global.globalOilPriceIndex,
      first.global.globalRiskFreeRate,
      first.global.globalDemandGrowthAnnual,
      first.global.oilSupplyIndex,
      first.global.oilDemandIndex,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("recalcula PIB, inflación y comercio mundiales de forma coherente", () => {
    const result = stepGlobalMarkets(world);

    let gdp = 0;
    let weightedInflation = 0;
    let exports = 0;
    for (const id of world.countryOrder) {
      const country = getCountry(world, id);
      gdp += country.economy.gdpBillionsUsd;
      weightedInflation += country.economy.inflationRate * country.economy.gdpBillionsUsd;
      exports += country.trade.exportsBillionsUsd;
    }

    expect(result.global.worldGdpBillionsUsd).toBeCloseTo(gdp, 6);
    expect(result.global.worldInflationWeighted).toBeCloseTo(weightedInflation / gdp, 10);
    expect(result.global.worldTradeBillionsUsd).toBeCloseTo(exports, 6);
    expect(result.worldGdp.value).toBeCloseTo(gdp, 6);
    expectExplained(result.worldGdp);
  });

  it("sube la tasa libre de riesgo si sube el bono de una divisa de reserva", () => {
    const usa = getCountry(world, "USA");
    expect(usa.fiscal.isReserveCurrency).toBe(true);

    const higher = mapCountries(world, (country) =>
      country.id === "USA"
        ? {
            ...country,
            fiscal: {
              ...country.fiscal,
              bondYield10y: country.fiscal.bondYield10y + 0.02,
            },
          }
        : country,
    );
    const result = stepGlobalMarkets(higher);

    expect(result.global.globalRiskFreeRate).toBeGreaterThan(
      baseline.global.globalRiskFreeRate,
    );
    const usaDriver = result.globalRiskFreeRate.drivers.find(
      (driver) => driver.id === "USA",
    );
    expect(usaDriver?.delta).toBeGreaterThan(0);
    expectExplained(result.globalRiskFreeRate);
  });

  it("usa el promedio mundial ponderado por PIB si ningún país es divisa de reserva", () => {
    const noReserve = mapCountries(world, (country) => ({
      ...country,
      fiscal: { ...country.fiscal, isReserveCurrency: false },
    }));

    let weightedYield = 0;
    let weight = 0;
    for (const id of noReserve.countryOrder) {
      const country = getCountry(noReserve, id);
      weightedYield += country.fiscal.bondYield10y * country.economy.gdpBillionsUsd;
      weight += country.economy.gdpBillionsUsd;
    }
    const target = weightedYield / weight;
    const previous = noReserve.global.globalRiskFreeRate;
    const expected = previous + globalMarkets.riskFreeRateSmoothingMonthly * (target - previous);

    const result = stepGlobalMarkets(noReserve);
    expect(result.global.globalRiskFreeRate).toBeCloseTo(expected, 10);
    expectExplained(result.globalRiskFreeRate);
  });

  it("un auge industrial con oferta extractiva estancada sube el petróleo y una recesión lo baja", () => {
    const boom = mapCountries(world, (country) => ({
      ...country,
      lastMonthlyGdpGrowth: 0.01,
      sectorGdpBillions: {
        ...country.sectorGdpBillions,
        industry: country.sectorGdpBillions.industry * 1.2,
      },
    }));
    const recession = mapCountries(world, (country) => ({
      ...country,
      lastMonthlyGdpGrowth: -0.02,
      sectorGdpBillions: {
        ...country.sectorGdpBillions,
        industry: country.sectorGdpBillions.industry * 0.8,
      },
    }));

    const boomResult = stepGlobalMarkets(boom);
    const recessionResult = stepGlobalMarkets(recession);

    expect(boomResult.global.globalOilPriceIndex).toBeGreaterThan(
      baseline.global.globalOilPriceIndex,
    );
    expect(recessionResult.global.globalOilPriceIndex).toBeLessThan(
      baseline.global.globalOilPriceIndex,
    );
    expect(boomResult.global.oilDemandIndex).toBeGreaterThan(
      baseline.global.oilDemandIndex,
    );
    expect(recessionResult.global.oilDemandIndex).toBeLessThan(
      baseline.global.oilDemandIndex,
    );
    expect(boomResult.global.globalDemandGrowthAnnual).toBeGreaterThan(
      baseline.global.globalDemandGrowthAnnual,
    );
    expectExplained(boomResult.globalOilPriceIndex);
    expectExplained(recessionResult.globalOilPriceIndex);
  });

  it("aplica el multiplicador de shock y el estocástico de forma trazable", () => {
    const shocked = stepGlobalMarkets(world, { oilPriceShockMultiplier: 1.5 });
    const stochastic = stepGlobalMarkets(world, { stochasticOilDelta: 0.1 });
    const downShock = stepGlobalMarkets(world, { stochasticOilDelta: -0.1 });

    expect(shocked.global.globalOilPriceIndex).toBeGreaterThan(
      baseline.global.globalOilPriceIndex,
    );
    expect(stochastic.global.globalOilPriceIndex).toBeGreaterThan(
      baseline.global.globalOilPriceIndex,
    );
    expect(downShock.global.globalOilPriceIndex).toBeLessThan(
      baseline.global.globalOilPriceIndex,
    );
    expect(
      shocked.globalOilPriceIndex.drivers.find((driver) => driver.id === "oil_event_shock")
        ?.delta,
    ).toBeGreaterThan(0);
    expect(
      stochastic.globalOilPriceIndex.drivers.find((driver) => driver.id === "oil_stochastic")
        ?.delta,
    ).toBeGreaterThan(0);
    expectExplained(shocked.globalOilPriceIndex);
    expectExplained(stochastic.globalOilPriceIndex);
  });

  it("acota entradas extremas sin NaN, Infinity ni mutar el mundo", () => {
    const extremeGrowth = mapCountries(world, (country) => ({
      ...country,
      lastMonthlyGdpGrowth: 1e9,
    }));
    const extremeYield = mapCountries(world, (country) => ({
      ...country,
      fiscal: { ...country.fiscal, bondYield10y: 1e9 },
    }));
    const snapshot = JSON.stringify(extremeYield);

    const huge = stepGlobalMarkets(extremeGrowth, {
      oilPriceShockMultiplier: 1e9,
      stochasticOilDelta: 1e9,
    });
    const low = stepGlobalMarkets(world, {
      oilPriceShockMultiplier: -5,
      stochasticOilDelta: -1e9,
    });
    const yieldResult = stepGlobalMarkets(extremeYield);

    expect(huge.global.globalOilPriceIndex).toBeLessThanOrEqual(
      globalMarkets.oilPriceMax,
    );
    expect(low.global.globalOilPriceIndex).toBeGreaterThanOrEqual(
      globalMarkets.oilPriceMin,
    );
    expect(huge.global.globalDemandGrowthAnnual).toBeLessThanOrEqual(
      globalMarkets.demandGrowthMaxAnnual,
    );
    expect(yieldResult.global.globalRiskFreeRate).toBeLessThanOrEqual(
      globalMarkets.riskFreeRateMax,
    );
    for (const result of [huge, low, yieldResult]) {
      expect(Number.isFinite(result.global.globalOilPriceIndex)).toBe(true);
      expect(Number.isFinite(result.global.globalRiskFreeRate)).toBe(true);
      expect(Number.isFinite(result.global.globalDemandGrowthAnnual)).toBe(true);
    }
    expect(JSON.stringify(extremeYield)).toBe(snapshot);

    expect(() =>
      stepGlobalMarkets(world, { oilPriceShockMultiplier: Number.NaN }),
    ).toThrow(/finite/);
    expect(() => stepGlobalMarkets(world, { stochasticOilDelta: Infinity })).toThrow(
      /finite/,
    );
  });
});
