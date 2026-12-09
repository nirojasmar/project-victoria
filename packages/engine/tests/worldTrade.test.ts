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
import { createInitialWorldState } from "../src/core/initWorldState";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  type BilateralTradeMatrix,
  type WorldState,
  validateBilateralTradeMatrix,
} from "../src/schema/worldState";
import { stepWorldTrade, type WorldTradeStepResult } from "../src/systems/worldTrade";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const baseWorld = createInitialWorldState(profiles);

function rowSum(matrix: BilateralTradeMatrix, id: string, order: readonly string[]): number {
  const row = matrix[id];
  if (!row) throw new Error(`Fila ausente: ${id}`);
  return order.reduce((total, to) => total + (row[to] ?? 0), 0);
}

function columnSum(
  matrix: BilateralTradeMatrix,
  id: string,
  order: readonly string[],
): number {
  return order.reduce((total, from) => total + (matrix[from]?.[id] ?? 0), 0);
}

function withGrowth(world: WorldState, id: string, growth: number): WorldState {
  const country = world.countries[id];
  if (!country) throw new Error(`País ausente: ${id}`);
  return {
    ...world,
    countries: {
      ...world.countries,
      [id]: { ...country, lastMonthlyGdpGrowth: growth },
    },
  };
}

function withGdp(world: WorldState, id: string, gdpBillionsUsd: number): WorldState {
  const country = world.countries[id];
  if (!country) throw new Error(`País ausente: ${id}`);
  return {
    ...world,
    countries: {
      ...world.countries,
      [id]: {
        ...country,
        economy: { ...country.economy, gdpBillionsUsd },
      },
    },
  };
}

function withOilPrice(world: WorldState, oilPriceIndex: number): WorldState {
  return {
    ...world,
    global: { ...world.global, globalOilPriceIndex: oilPriceIndex },
  };
}

function withExchangeRate(world: WorldState, id: string, index: number): WorldState {
  const country = world.countries[id];
  if (!country) throw new Error(`País ausente: ${id}`);
  return {
    ...world,
    countries: {
      ...world.countries,
      [id]: { ...country, economy: { ...country.economy, exchangeRateIndex: index } },
    },
  };
}

function withFriction(
  world: WorldState,
  from: string,
  to: string,
  friction: number,
): WorldState {
  const row = world.tradeFrictions[from];
  if (!row) throw new Error(`Fila de fricciones ausente: ${from}`);
  return {
    ...world,
    tradeFrictions: {
      ...world.tradeFrictions,
      [from]: { ...row, [to]: friction },
    },
  };
}

function applyResult(world: WorldState, result: WorldTradeStepResult): WorldState {
  return {
    ...world,
    tick: world.tick + 1,
    countries: result.countries,
    bilateralTrade: result.bilateralTrade,
    global: {
      ...world.global,
      worldTradeBillionsUsd: result.worldTradeBillionsUsd,
    },
  };
}

function expectConservation(
  world: WorldState,
  result: WorldTradeStepResult,
): void {
  expect(validateBilateralTradeMatrix(result.bilateralTrade, world.countryOrder)).toEqual([]);

  let totalExports = 0;
  let totalImports = 0;
  for (const id of world.countryOrder) {
    const country = result.countries[id];
    expect(country).toBeDefined();
    expect(result.bilateralTrade[id]?.[id]).toBe(0);
    expect(country?.trade.exportsBillionsUsd).toBeCloseTo(
      rowSum(result.bilateralTrade, id, world.countryOrder),
      6,
    );
    expect(country?.trade.importsBillionsUsd).toBeCloseTo(
      columnSum(result.bilateralTrade, id, world.countryOrder),
      6,
    );
    totalExports += country?.trade.exportsBillionsUsd ?? Number.NaN;
    totalImports += country?.trade.importsBillionsUsd ?? Number.NaN;
  }

  expect(Math.abs(totalExports - totalImports)).toBeLessThan(1e-6);
  expect(result.worldTradeBillionsUsd).toBeCloseTo(totalExports, 6);
  expect(result.worldTradeBillionsUsd).toBeCloseTo(totalImports, 6);
  expect(result.worldTradeVolumeMetric.value).toBeCloseTo(result.worldTradeBillionsUsd, 6);
}

describe("stepWorldTrade con los 13 países reales", () => {
  it("mantiene la identidad contable y la validez numérica en 12 ticks encadenados", () => {
    let world = baseWorld;
    for (let tick = 0; tick < 12; tick += 1) {
      const result = stepWorldTrade(world);
      expectConservation(world, result);
      world = applyResult(world, result);
    }
  });

  it("permanece finito y conservado a 240 meses sin colapsar el comercio", () => {
    const initialVolume = baseWorld.global.worldTradeBillionsUsd;
    let world = baseWorld;
    for (let tick = 0; tick < 240; tick += 1) {
      const result = stepWorldTrade(world);
      expect(validateBilateralTradeMatrix(result.bilateralTrade, world.countryOrder)).toEqual([]);
      let totalExports = 0;
      let totalImports = 0;
      for (const id of world.countryOrder) {
        totalExports += result.countries[id]?.trade.exportsBillionsUsd ?? Number.NaN;
        totalImports += result.countries[id]?.trade.importsBillionsUsd ?? Number.NaN;
        expect(result.countries[id]?.economy.exchangeRateIndex).toBeGreaterThan(0);
        expect(result.countries[id]?.fiscal.reservesBillionsUsd).toBeGreaterThanOrEqual(0);
      }
      expect(Math.abs(totalExports - totalImports)).toBeLessThan(1e-6);
      expect(Number.isFinite(result.worldTradeBillionsUsd)).toBe(true);
      world = applyResult(world, result);
    }

    // El ancla estructural por PIB impide la fuga diagonal que colapsaba el
    // volumen mundial (~48% a 240 meses).
    expect(initialVolume).toBeGreaterThan(0);
    expect(world.global.worldTradeBillionsUsd).toBeGreaterThan(0.8 * initialVolume);
    expect(world.global.worldTradeBillionsUsd).toBeLessThan(1.2 * initialVolume);
    // La afinidad regional inicial sobrevive: MEX sigue vendiendo mucho más a
    // USA que a JPN.
    expect(world.bilateralTrade.MEX?.USA ?? 0).toBeGreaterThan(
      2 * (world.bilateralTrade.MEX?.JPN ?? 0),
    );
  });

  it("el ancla estructural empuja las importaciones hacia PIB x baselineImportGdpShare", () => {
    const bra = baseWorld.countries.BRA;
    if (!bra) throw new Error("País ausente: BRA");
    const initialImports = columnSum(baseWorld.bilateralTrade, "BRA", baseWorld.countryOrder);
    let world = withGdp(baseWorld, "BRA", bra.economy.gdpBillionsUsd * 1.5);
    for (let tick = 0; tick < 48; tick += 1) {
      world = applyResult(world, stepWorldTrade(world));
    }
    const finalImports = columnSum(world.bilateralTrade, "BRA", baseWorld.countryOrder);
    expect(finalImports).toBeGreaterThan(initialImports * 1.05);
    // El desalineamiento se traza como driver estructural en el primer tick.
    const detail = stepWorldTrade(withGdp(baseWorld, "BRA", bra.economy.gdpBillionsUsd * 1.5))
      .details.BRA;
    expect(detail?.tradeBalanceMetric.drivers.map((driver) => driver.id)).toContain(
      "structural_anchor",
    );
  });

  it("reconstruye las importaciones cuando la columna bilateral queda en cero", () => {
    const importer = "COL";
    const bilateralTrade = Object.fromEntries(
      baseWorld.countryOrder.map((exporter) => [
        exporter,
        { ...baseWorld.bilateralTrade[exporter], [importer]: 0 },
      ]),
    ) as BilateralTradeMatrix;
    const world: WorldState = { ...baseWorld, bilateralTrade };

    const result = stepWorldTrade(world);
    const imports = result.countries[importer]?.trade.importsBillionsUsd ?? 0;
    const anchor =
      (world.countries[importer]?.economy.gdpBillionsUsd ?? 0) *
      (world.countries[importer]?.baselineImportGdpShare ?? 0);

    expect(imports).toBeGreaterThan(0);
    expect(imports).toBeLessThan(anchor);
    expect(columnSum(result.bilateralTrade, importer, world.countryOrder)).toBeCloseTo(
      imports,
      6,
    );
  });

  it("no muta el mundo de entrada y es determinista", () => {
    const snapshot = structuredClone(baseWorld);
    const first = stepWorldTrade(baseWorld);
    const second = stepWorldTrade(baseWorld);

    expect(baseWorld).toEqual(snapshot);
    expect(first).toEqual(second);
  });

  it("traza saldo, aranceles y tipo de cambio con drivers aditivos", () => {
    const world = withExchangeRate(
      withOilPrice(withFriction(withGrowth(baseWorld, "CHN", -0.02), "RUS", "DEU", 0.4), 150),
      "CHN",
      120,
    );
    const result = stepWorldTrade(world);

    const allBalanceDriverIds = new Set<string>();
    for (const id of world.countryOrder) {
      const detail = result.details[id];
      expect(detail).toBeDefined();
      if (!detail) continue;
      for (const driver of detail.tradeBalanceMetric.drivers) {
        allBalanceDriverIds.add(driver.id);
      }

      const balanceTrace =
        detail.tradeBalanceMetric.previous +
        detail.tradeBalanceMetric.drivers.reduce((total, driver) => total + driver.delta, 0);
      expect(Math.abs(balanceTrace - detail.tradeBalanceMetric.value)).toBeLessThan(1e-6);
      expect(Math.abs(detail.tradeBalanceMetric.value - detail.tradeBalanceMonthly)).toBeLessThan(
        1e-6,
      );

      const tariffTrace =
        detail.tariffRevenueMetric.previous +
        detail.tariffRevenueMetric.drivers.reduce((total, driver) => total + driver.delta, 0);
      expect(Math.abs(tariffTrace - detail.tariffRevenueMetric.value)).toBeLessThan(1e-6);
      expect(Math.abs(detail.tariffRevenueMetric.value - detail.tariffRevenueMonthly)).toBeLessThan(
        1e-6,
      );

      const exchangeTrace =
        detail.exchangeRateMetric.previous +
        detail.exchangeRateMetric.drivers.reduce((total, driver) => total + driver.delta, 0);
      expect(Math.abs(exchangeTrace - detail.exchangeRateMetric.value)).toBeLessThan(1e-5);
      expect(detail.exchangeRateMetric.value).toBeCloseTo(
        detail.country.economy.exchangeRateIndex,
        8,
      );
      expect(detail.exchangeRateMetric.value).toBeCloseTo(
        detail.exchangeRateMetric.previous * (1 + detail.exchangeRateDelta),
        10,
      );
    }

    expect(allBalanceDriverIds).toContain("partner_demand");
    expect(allBalanceDriverIds).toContain("oil_price");
    expect(allBalanceDriverIds).toContain("exchange_competitiveness");
    expect(allBalanceDriverIds).toContain("tariffs_and_sanctions");
  });
});

describe("stepWorldTrade: transmisión de shocks", () => {
  const baseline = stepWorldTrade(baseWorld);

  it("una recesión en CHN reduce las exportaciones de MEX, DEU y BRA en el mismo tick", () => {
    const recession = stepWorldTrade(withGrowth(baseWorld, "CHN", -0.02));

    for (const partner of ["MEX", "DEU", "BRA"]) {
      expect(rowSum(recession.bilateralTrade, partner, baseWorld.countryOrder)).toBeLessThan(
        rowSum(baseline.bilateralTrade, partner, baseWorld.countryOrder),
      );
    }
    expect(recession.bilateralTrade.MEX?.CHN).toBeLessThan(
      baseline.bilateralTrade.MEX?.CHN ?? Number.NaN,
    );
  });

  it("una recesión en USA reduce las exportaciones de sus socios principales", () => {
    const recession = stepWorldTrade(withGrowth(baseWorld, "USA", -0.02));

    for (const partner of ["MEX", "DEU", "BRA"]) {
      expect(rowSum(recession.bilateralTrade, partner, baseWorld.countryOrder)).toBeLessThan(
        rowSum(baseline.bilateralTrade, partner, baseWorld.countryOrder),
      );
    }
  });

  it("una fricción bilateral RUS -> DEU contrae ese flujo y las exportaciones de RUS", () => {
    const sanctioned = stepWorldTrade(withFriction(baseWorld, "RUS", "DEU", 0.5));

    expect(sanctioned.bilateralTrade.RUS?.DEU).toBeLessThan(
      baseline.bilateralTrade.RUS?.DEU ?? Number.NaN,
    );
    expect(rowSum(sanctioned.bilateralTrade, "RUS", baseWorld.countryOrder)).toBeLessThan(
      rowSum(baseline.bilateralTrade, "RUS", baseWorld.countryOrder),
    );

    // Una sanción severa debe morder en el primer mes (4 semanas, >= 3%) y
    // converger en 12 meses (48 semanas), no quedarse en un ~1% anual.
    const initialFlow = baseWorld.bilateralTrade.RUS?.DEU ?? 0;
    expect(initialFlow).toBeGreaterThan(0);
    expect((sanctioned.bilateralTrade.RUS?.DEU ?? 0) / initialFlow).toBeLessThan(0.992);

    let world = withFriction(baseWorld, "RUS", "DEU", 0.5);
    for (let tick = 0; tick < 48; tick += 1) {
      world = applyResult(world, stepWorldTrade(world));
      if (tick === 3) {
        expect((world.bilateralTrade.RUS?.DEU ?? 0) / initialFlow).toBeLessThan(0.97);
      }
    }
    expect((world.bilateralTrade.RUS?.DEU ?? 0) / initialFlow).toBeLessThan(0.75);
  });

  it("subir el precio del petróleo beneficia relativamente más a los exportadores extractivos", () => {
    const highOil = stepWorldTrade(withOilPrice(baseWorld, 150));

    const relativeGrowth = (id: string): number =>
      (rowSum(highOil.bilateralTrade, id, baseWorld.countryOrder) /
        rowSum(baseline.bilateralTrade, id, baseWorld.countryOrder)) -
      1;

    expect(relativeGrowth("SAU")).toBeGreaterThan(relativeGrowth("DEU"));
    expect(relativeGrowth("COL")).toBeGreaterThan(relativeGrowth("JPN"));
    expect(relativeGrowth("RUS")).toBeGreaterThan(relativeGrowth("CHN"));
  });
});
