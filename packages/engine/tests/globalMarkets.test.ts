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
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import type { TrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import type { WorldState } from "../src/schema/worldState";
import {
  monthlySmoothingToWeekly,
  stepGlobalMarkets,
  type GlobalMarketsStepInputs,
} from "../src/index";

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

/** Encadena varios ticks usando el estado global devuelto por cada paso. */
function advanceMonths(
  state: WorldState,
  months: number,
  inputs: GlobalMarketsStepInputs = {},
): WorldState {
  let current = state;
  for (let month = 0; month < months; month += 1) {
    current = { ...current, global: stepGlobalMarkets(current, inputs).global };
  }
  return current;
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
    expect(
      result.globalRiskFreeRate.drivers.some(
        (driver) => driver.id === "default_risk_free_anchor",
      ),
    ).toBe(false);
    expectExplained(result.globalRiskFreeRate);
  });

  it("ancla la tasa al valor neutral y no realimenta bonos si no hay divisa de reserva", () => {
    const noReserve = mapCountries(world, (country) => ({
      ...country,
      fiscal: { ...country.fiscal, isReserveCurrency: false },
    }));
    const far: WorldState = {
      ...noReserve,
      global: { ...noReserve.global, globalRiskFreeRate: 0.5 },
    };
    const previous = far.global.globalRiskFreeRate;
    const expected =
      previous +
      monthlySmoothingToWeekly(globalMarkets.riskFreeRateSmoothingMonthly) *
        (ENGINE_CONFIG.global.defaultRiskFreeRate - previous);

    const result = stepGlobalMarkets(far);
    expect(result.global.globalRiskFreeRate).toBeCloseTo(expected, 10);
    expect(result.global.globalRiskFreeRate).toBeLessThan(previous);
    expect(
      result.globalRiskFreeRate.drivers.some(
        (driver) => driver.id === "default_risk_free_anchor",
      ),
    ).toBe(true);
    expectExplained(result.globalRiskFreeRate);
  });

  it("no escala la tasa sin emisor de reserva aunque los bonos no reserva suban", () => {
    const noReserve = mapCountries(world, (country) => ({
      ...country,
      fiscal: { ...country.fiscal, isReserveCurrency: false, bondYield10y: 0.2 },
    }));
    const highYields: WorldState = {
      ...noReserve,
      global: { ...noReserve.global, globalRiskFreeRate: 0.5 },
    };
    const lowYields = mapCountries(highYields, (country) => ({
      ...country,
      fiscal: { ...country.fiscal, bondYield10y: 0.001 },
    }));

    const high = stepGlobalMarkets(highYields);
    const low = stepGlobalMarkets(lowYields);
    expect(high.global.globalRiskFreeRate).toBe(low.global.globalRiskFreeRate);
    expect(high.global.globalRiskFreeRate).toBeLessThanOrEqual(
      highYields.global.globalRiskFreeRate,
    );

    const after120 = advanceMonths(highYields, 480);
    expect(after120.global.globalRiskFreeRate).toBeCloseTo(
      ENGINE_CONFIG.global.defaultRiskFreeRate,
      6,
    );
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

  it("converge de forma estable con crecimiento normal durante 120 meses", () => {
    const after60 = advanceMonths(world, 60);
    const after120 = advanceMonths(world, 120);

    const price = after120.global.globalOilPriceIndex;
    expect(price).toBeGreaterThan(95);
    expect(price).toBeLessThan(115);
    expect(after60.global.globalOilPriceIndex).toBeGreaterThan(95);
    expect(after60.global.globalOilPriceIndex).toBeLessThan(115);
    expect(Math.abs(price - after60.global.globalOilPriceIndex)).toBeLessThan(2);
  });

  it("aplica un shock de evento de un tick sobre el nivel previo y luego revierte", () => {
    const shock = stepGlobalMarkets(world, { oilPriceShockMultiplier: 1.35 });
    expect(shock.global.globalOilPriceIndex).toBeGreaterThan(130);
    expect(shock.global.globalOilPriceIndex).toBeLessThan(140);

    const afterShock = { ...world, global: shock.global };
    const next = stepGlobalMarkets(afterShock);
    expect(next.global.globalOilPriceIndex).toBeLessThan(
      shock.global.globalOilPriceIndex,
    );
    expect(next.global.globalOilPriceIndex).toBeGreaterThan(100);

    const afterTwelve = advanceMonths(afterShock, 48);
    expect(afterTwelve.global.globalOilPriceIndex).toBeLessThan(
      next.global.globalOilPriceIndex,
    );
    expect(afterTwelve.global.globalOilPriceIndex).toBeGreaterThanOrEqual(95);
    expect(afterTwelve.global.globalOilPriceIndex).toBeLessThan(120);

    const after120 = advanceMonths(afterShock, 480);
    expect(after120.global.globalOilPriceIndex).toBeGreaterThan(95);
    expect(after120.global.globalOilPriceIndex).toBeLessThan(115);
  });

  it("lanza si el crecimiento de demanda previo no es finito", () => {
    const corrupted: WorldState = {
      ...world,
      global: { ...world.global, globalDemandGrowthAnnual: Number.NaN },
    };
    expect(() => stepGlobalMarkets(corrupted)).toThrow(/finite/);
  });

  it("usa config.globalMarkets.oilPriceBase en los cálculos y lo valida", () => {
    const withOilPriceBase = (base: number): EngineConfig =>
      ({
        ...ENGINE_CONFIG,
        globalMarkets: { ...globalMarkets, oilPriceBase: base },
      }) as EngineConfig;

    const base200 = withOilPriceBase(200);
    const result = stepGlobalMarkets(world, {}, base200);
    expect(result.global.globalOilPriceIndex).toBeGreaterThan(
      baseline.global.globalOilPriceIndex,
    );

    const invalid = withOilPriceBase(0);
    expect(() => stepGlobalMarkets(world, {}, invalid)).toThrow(/mayor que 0/);
  });
});
