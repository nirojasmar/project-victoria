import { describe, expect, it } from "vitest";
import COL_FACTS from "../../data/countries/COL.json";
import SAU_FACTS from "../../data/countries/SAU.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { INITIAL_GLOBAL_ENVIRONMENT, createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
  SectorId,
} from "../src/schema/simulationState";
import { stepEconomy } from "../src/systems/economy";
import { stepInfrastructure } from "../src/systems/infrastructure";
import { stepInvestmentClimate } from "../src/systems/investment";

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

function loadCountry(facts: unknown): CountryRuntimeState {
  return createInitialState(CountryProfileSchema.parse(facts)).country;
}

function run(
  country: CountryRuntimeState,
  global: GlobalEnvironmentState = INITIAL_GLOBAL_ENVIRONMENT,
  config: EngineConfig = ENGINE_CONFIG,
) {
  const infraResult = stepInfrastructure(country, config);
  const investmentResult = stepInvestmentClimate(infraResult.country, infraResult, config);
  return stepEconomy(
    investmentResult.country,
    global,
    infraResult,
    investmentResult.metric,
    config,
  );
}

/** Copia de la config con límites de crecimiento estrechos para forzar el acotado. */
function withGrowthBounds(min: number, max: number): EngineConfig {
  return {
    ...ENGINE_CONFIG,
    economy: { ...ENGINE_CONFIG.economy, minMonthlyGrowth: min, maxMonthlyGrowth: max },
  } as EngineConfig;
}

function withCentralBankRate(country: CountryRuntimeState, rate: number): CountryRuntimeState {
  return { ...country, economy: { ...country.economy, centralBankRate: rate } };
}

describe("stepEconomy", () => {
  const baselineCountry = loadCountry(COL_FACTS);
  const baselineGlobal = { ...INITIAL_GLOBAL_ENVIRONMENT };
  const baselineGdp = Object.values(baselineCountry.sectorGdpBillions).reduce(
    (sum, value) => sum + value,
    0,
  );

  it("recalcula participaciones que suman 1 y un PIB coherente", () => {
    const result = run(baselineCountry, baselineGlobal);
    const shareSum = SECTOR_IDS.reduce(
      (sum, id) => sum + result.country.economy.sectors[id],
      0,
    );

    expect(shareSum).toBeCloseTo(1, 6);
    expect(Math.abs(shareSum - 1)).toBeLessThanOrEqual(1e-6);
    for (const id of SECTOR_IDS) {
      expect(Number.isFinite(result.country.sectorGdpBillions[id])).toBe(true);
      expect(result.country.sectorGdpBillions[id]).toBeGreaterThan(0);
      expect(Number.isFinite(result.sectorGrowthRates[id])).toBe(true);
    }
    expect(result.country.economy.gdpBillionsUsd).toBeCloseTo(result.gdpMetric.value, 8);
    expect(result.country.lastMonthlyGdpGrowth).toBeCloseTo(result.monthlyGdpGrowth, 12);
    expect(result.monthlyGdpGrowth).toBeCloseTo(result.gdpMetric.value / baselineGdp - 1, 10);
  });

  it("la suma de drivers coincide con el delta real del PIB", () => {
    const result = run(baselineCountry, baselineGlobal);
    const driverSum = result.gdpMetric.drivers.reduce((sum, driver) => sum + driver.delta, 0);

    expect(driverSum).toBeCloseTo(result.gdpMetric.value - result.gdpMetric.previous, 6);
    expect(result.gdpMetric.value - result.gdpMetric.previous).toBeCloseTo(
      result.country.economy.gdpBillionsUsd - baselineGdp,
      8,
    );
  });

  it("subir fuertemente la tasa de interés enfría industry", () => {
    const cooled = run(withCentralBankRate(baselineCountry, 0.3), baselineGlobal);
    const reference = run(baselineCountry, baselineGlobal);

    const realRateDelta = (result: typeof cooled): number =>
      result.gdpMetric.drivers.find((driver) => driver.id === "real_rate")?.delta ?? 0;

    expect(cooled.sectorGrowthRates.industry).toBeLessThan(reference.sectorGrowthRates.industry);
    expect(realRateDelta(cooled)).toBeLessThan(realRateDelta(reference));
    expect(cooled.country.sectorGdpBillions.industry).toBeLessThan(
      reference.country.sectorGdpBillions.industry,
    );
  });

  it("subir el índice de petróleo impulsa oilAndMining y frena industry en SAU y COL", () => {
    const expensiveOil = { ...INITIAL_GLOBAL_ENVIRONMENT, globalOilPriceIndex: 200 };

    for (const facts of [SAU_FACTS, COL_FACTS]) {
      const country = loadCountry(facts);
      const reference = run(country, baselineGlobal);
      const shocked = run(country, expensiveOil);

      expect(shocked.sectorGrowthRates.oilAndMining).toBeGreaterThan(
        reference.sectorGrowthRates.oilAndMining,
      );
      expect(shocked.country.sectorGdpBillions.oilAndMining).toBeGreaterThan(
        reference.country.sectorGdpBillions.oilAndMining,
      );
      expect(shocked.sectorGrowthRates.industry).toBeLessThan(
        reference.sectorGrowthRates.industry,
      );
    }
  });

  it("acota el crecimiento sectorial manteniendo PIB, drivers y métrica coherentes", () => {
    // Límites muy estrechos: todos los sectores superan `growth` sin acotar.
    // Se aísla de seguridad/modificadores para conservar esa condición.
    const tightConfig = withGrowthBounds(-1e-4, 1e-4);
    const cleanCountry: CountryRuntimeState = {
      ...baselineCountry,
      security: {
        ...baselineCountry.security,
        securityIndex: ENGINE_CONFIG.economy.security.neutralIndex,
      },
      structuralModifiers: [],
    };
    const result = run(cleanCountry, baselineGlobal, tightConfig);
    const sectorSum = SECTOR_IDS.reduce(
      (sum, id) => sum + result.country.sectorGdpBillions[id],
      0,
    );
    const driverSum = result.gdpMetric.drivers.reduce((sum, driver) => sum + driver.delta, 0);

    for (const id of SECTOR_IDS) {
      expect(result.sectorGrowthRates[id]).toBe(
        tightConfig.economy.maxMonthlyGrowth / tightConfig.time.weeksPerMonth,
      );
    }
    expect(sectorSum).toBeCloseTo(result.country.economy.gdpBillionsUsd, 8);
    expect(result.gdpMetric.value).toBeCloseTo(result.country.economy.gdpBillionsUsd, 8);
    expect(driverSum).toBeCloseTo(result.gdpMetric.value - result.gdpMetric.previous, 6);
    expect(result.gdpMetric.previous).toBeCloseTo(baselineGdp, 8);
    expect(result.monthlyGdpGrowth).toBeCloseTo(sectorSum / baselineGdp - 1, 10);
  });

  it("es inmutable y determinista", () => {
    const country = loadCountry(SAU_FACTS);
    const countrySnapshot = JSON.parse(JSON.stringify(country));
    const globalSnapshot = JSON.parse(JSON.stringify(baselineGlobal));

    const first = run(country, baselineGlobal);
    const second = run(country, baselineGlobal);

    expect(country).toEqual(countrySnapshot);
    expect(baselineGlobal).toEqual(globalSnapshot);
    expect(first.country).not.toBe(country);
    expect(first.country.economy.sectors).not.toBe(country.economy.sectors);
    expect(first).toEqual(second);
  });

  it("mantiene los invariantes con una tasa extrema", () => {
    const extreme = run(withCentralBankRate(baselineCountry, 5), baselineGlobal);
    const shareSum = SECTOR_IDS.reduce(
      (sum, id) => sum + extreme.country.economy.sectors[id],
      0,
    );

    expect(Number.isFinite(extreme.country.economy.gdpBillionsUsd)).toBe(true);
    expect(extreme.country.economy.gdpBillionsUsd).toBeGreaterThan(0);
    expect(extreme.country.economy.gdpPerCapitaPppUsd).toBeGreaterThan(0);
    expect(Math.abs(shareSum - 1)).toBeLessThanOrEqual(1e-6);
    for (const id of SECTOR_IDS) {
      expect(extreme.sectorGrowthRates[id]).toBeGreaterThanOrEqual(
        ENGINE_CONFIG.economy.minMonthlyGrowth,
      );
      expect(extreme.sectorGrowthRates[id]).toBeLessThanOrEqual(
        ENGINE_CONFIG.economy.maxMonthlyGrowth,
      );
    }
  });
});
