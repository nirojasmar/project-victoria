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
import { lawModifierId } from "../src/systems/legislation";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { appendWorldHistoryPoint, createWorldHistorySeries } from "../src/core/worldHistory";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  type BilateralTradeMatrix,
  validateBilateralTradeMatrix,
  validateTradeFrictionMatrix,
} from "../src/schema/worldState";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const gdpById = new Map(profiles.map((profile) => [profile.id, profile.economy.gdpBillionsUsd]));

function rowSum(matrix: BilateralTradeMatrix, id: string, order: readonly string[]): number {
  const row = matrix[id];
  if (!row) throw new Error(`Fila ausente: ${id}`);
  return order.reduce((total, to) => total + (row[to] ?? 0), 0);
}

function columnSum(matrix: BilateralTradeMatrix, id: string, order: readonly string[]): number {
  return order.reduce((total, from) => total + (matrix[from]?.[id] ?? 0), 0);
}

function withReserveFlags(ids: readonly string[]): CountryProfile[] {
  const flags = new Set(ids);
  return profiles.map((profile) => ({
    ...profile,
    fiscal: { ...profile.fiscal, isReserveCurrency: flags.has(profile.id) },
  }));
}

function weightedAverage(
  items: readonly CountryProfile[],
  value: (profile: CountryProfile) => number,
): number {
  let weighted = 0;
  let weight = 0;
  for (const item of items) {
    const gdp = item.economy.gdpBillionsUsd;
    weighted += value(item) * gdp;
    weight += gdp;
  }
  return weighted / weight;
}

describe("createInitialWorldState con los 13 países reales", () => {
  const world = createInitialWorldState(profiles);

  it("produce un estado válido, determinista y sin NaN/Infinity", () => {
    expect(world.countryOrder).toHaveLength(13);
    expect(world.countryOrder).toEqual([...world.countryOrder].sort());
    expect(validateBilateralTradeMatrix(world.bilateralTrade, world.countryOrder)).toEqual([]);
    // La tecnología inicial usa `null` contractual en ramas sin investigación activa.
    expect(JSON.stringify({ ...world, technology: undefined })).not.toContain("null");

    for (const id of world.countryOrder) {
      const country = world.countries[id];
      expect(country).toBeDefined();
      expect(Number.isFinite(country?.trade.exportsBillionsUsd)).toBe(true);
      expect(Number.isFinite(country?.trade.importsBillionsUsd)).toBe(true);
      expect(Number.isFinite(country?.baselineExportGdpShare)).toBe(true);
      expect(Number.isFinite(country?.baselineImportGdpShare)).toBe(true);
    }
  });

  it("ordena countryOrder alfabéticamente independientemente del orden de entrada", () => {
    const reversed = createInitialWorldState([...profiles].reverse());
    expect(reversed).toEqual(world);
    expect(world.countryOrder).toEqual(
      profiles.map((profile) => profile.id).sort(),
    );
  });

  it("agrega el PIB, la inflación y el comercio mundiales de forma consistente", () => {
    const expectedGdp = world.countryOrder.reduce(
      (total, id) => total + (gdpById.get(id) ?? Number.NaN),
      0,
    );
    expect(world.global.worldGdpBillionsUsd).toBeCloseTo(expectedGdp, 6);

    const expectedInflation = weightedAverage(profiles, (p) => p.economy.inflationRate);
    expect(world.global.worldInflationWeighted).toBeCloseTo(expectedInflation, 8);

    const totalFlows = world.countryOrder.reduce(
      (total, id) => total + rowSum(world.bilateralTrade, id, world.countryOrder),
      0,
    );
    expect(world.global.worldTradeBillionsUsd).toBeCloseTo(totalFlows, 6);
  });

  it("usa el rendimiento del emisor de la divisa de reserva como tasa libre de riesgo", () => {
    const usa = profiles.find((profile) => profile.id === "USA");
    expect(usa?.fiscal.isReserveCurrency).toBe(true);
    expect(world.global.globalRiskFreeRate).toBeCloseTo(usa?.fiscal.bondYield10y ?? Number.NaN, 12);
  });

  it("conserva exactamente el comercio en el tick 0 y sincroniza los totales por país", () => {
    let totalExports = 0;
    let totalImports = 0;

    for (const id of world.countryOrder) {
      const country = world.countries[id];
      if (!country) throw new Error(`País ausente: ${id}`);
      const exported = rowSum(world.bilateralTrade, id, world.countryOrder);
      const imported = columnSum(world.bilateralTrade, id, world.countryOrder);

      expect(country.trade.exportsBillionsUsd).toBeCloseTo(exported, 6);
      expect(country.trade.importsBillionsUsd).toBeCloseTo(imported, 6);
      expect(country.baselineExportGdpShare).toBeCloseTo(
        exported / country.economy.gdpBillionsUsd,
        10,
      );
      expect(country.baselineImportGdpShare).toBeCloseTo(
        imported / country.economy.gdpBillionsUsd,
        10,
      );

      totalExports += exported;
      totalImports += imported;
    }

    expect(Math.abs(totalExports - totalImports)).toBeLessThan(1e-6);
    expect(world.global.worldTradeBillionsUsd).toBeCloseTo(totalExports, 6);
    expect(world.global.worldTradeBillionsUsd).toBeCloseTo(totalImports, 6);
  });

  it("inicializa fricciones en cero y memoria IA/eventos sin valores infinitos", () => {
    expect(validateTradeFrictionMatrix(world.tradeFrictions, world.countryOrder)).toEqual([]);
    for (const from of world.countryOrder) {
      for (const to of world.countryOrder) {
        expect(world.tradeFrictions[from]?.[to]).toBe(0);
      }
    }

    for (const id of world.countryOrder) {
      expect(world.aiMemory[id]).toEqual({ lastActionTick: -1, lastReasons: [] });
    }
    expect(world.triggeredEvents).toEqual([]);
    expect(world.tick).toBe(0);
    expect(world.year).toBe(2000);
    expect(world.month).toBe(1);
    expect(world.mode).toBe("sandbox");
    expect(createInitialWorldState(profiles, { mode: "historical_2022" }).mode).toBe(
      "historical_2022",
    );
  });
});

describe("createInitialWorldState: tasa libre de riesgo y validaciones", () => {
  it("cae al promedio global ponderado por PIB si ningún país emite la divisa de reserva", () => {
    const withoutReserve = withReserveFlags([]);
    const world = createInitialWorldState(withoutReserve);
    const expected = weightedAverage(withoutReserve, (p) => p.fiscal.bondYield10y);

    expect(world.global.globalRiskFreeRate).toBeCloseTo(expected, 12);
  });

  it("promedia ponderado por PIB cuando varios países emiten la divisa de reserva", () => {
    const several = withReserveFlags(["USA", "DEU"]);
    const world = createInitialWorldState(several);
    const expected = weightedAverage(
      several.filter((profile) => profile.fiscal.isReserveCurrency),
      (p) => p.fiscal.bondYield10y,
    );

    expect(world.global.globalRiskFreeRate).toBeCloseTo(expected, 12);
  });

  it("rechaza menos de 2 perfiles, IDs duplicados y startDate distintos", () => {
    expect(() => createInitialWorldState([])).toThrowError(/al menos 2 perfiles/);
    expect(() => createInitialWorldState([profiles[0] as CountryProfile])).toThrowError(
      /al menos 2 perfiles/,
    );

    const duplicated = [profiles[0] as CountryProfile, profiles[0] as CountryProfile];
    expect(() => createInitialWorldState(duplicated)).toThrowError(/duplicado/);

    const differentStart = [
      profiles[0] as CountryProfile,
      { ...(profiles[1] as CountryProfile), startDate: "2022-02" },
    ];
    expect(() => createInitialWorldState(differentStart)).toThrowError(/startDate/);

    const invalidId = [
      { ...(profiles[0] as CountryProfile), id: "us" },
      profiles[1] as CountryProfile,
    ];
    expect(() => createInitialWorldState(invalidId)).toThrowError(/ISO3/);
  });

  it("rechaza startDate inválido y PIB no positivo o no finito", () => {
    const first = profiles[0] as CountryProfile;
    const second = profiles[1] as CountryProfile;

    for (const badDate of ["2022-13", "2022-00", "invalido"]) {
      const invalidStart = [
        { ...first, startDate: badDate },
        { ...second, startDate: badDate },
      ];
      expect(() => createInitialWorldState(invalidStart)).toThrowError(/startDate/);
    }

    for (const badGdp of [0, -1, Number.NaN]) {
      const invalidGdp = [
        { ...first, economy: { ...first.economy, gdpBillionsUsd: badGdp } },
        second,
      ];
      expect(() => createInitialWorldState(invalidGdp)).toThrowError(RangeError);
    }
  });

  it("no muta los perfiles de entrada", () => {
    const snapshot = structuredClone(profiles);
    createInitialWorldState(profiles);
    expect(profiles).toEqual(snapshot);
  });

  it("aplica el rango de investmentClimate de la configuración en el tick 0", () => {
    const config = {
      ...ENGINE_CONFIG,
      investmentClimate: { ...ENGINE_CONFIG.investmentClimate, minIndex: 0, maxIndex: 0 },
    } as unknown as EngineConfig;

    const world = createInitialWorldState(profiles, { config });

    for (const id of world.countryOrder) {
      expect(world.countries[id]?.investmentClimate, id).toBe(0);
    }
  });
});

describe("WorldHistorySeries", () => {
  const world = createInitialWorldState(profiles);

  it("crea una serie independiente por país y rechaza IDs inválidos o duplicados", () => {
    const history = createWorldHistorySeries(world.countryOrder);
    expect(history.ticks).toEqual([]);
    expect(history.dates).toEqual([]);
    expect(history.global.worldGdp).toEqual([]);
    expect(Object.keys(history.countries).sort()).toEqual([...world.countryOrder].sort());
    expect(history.countries.ARG).not.toBe(history.countries.BRA);

    expect(() => createWorldHistorySeries(["USA", "USA"])).toThrowError(/duplicado/);
    expect(() => createWorldHistorySeries(["us"])).toThrowError(/ISO3/);
  });

  it("añade puntos globales y por país sin mutar el estado mundial", () => {
    const history = createWorldHistorySeries(world.countryOrder);
    const snapshot = structuredClone(world);

    appendWorldHistoryPoint(history, world);

    expect(history.ticks).toEqual([0]);
    expect(history.dates).toEqual(["2000-01-S1"]);
    expect(history.global.worldGdp).toEqual([world.global.worldGdpBillionsUsd]);
    expect(history.global.worldInflation).toEqual([world.global.worldInflationWeighted]);
    expect(history.global.worldTrade).toEqual([world.global.worldTradeBillionsUsd]);
    expect(history.global.oilPriceIndex).toEqual([world.global.globalOilPriceIndex]);
    expect(history.global.riskFreeRate).toEqual([world.global.globalRiskFreeRate]);
    for (const id of world.countryOrder) {
      expect(history.countries[id]?.gdp).toEqual([world.countries[id]?.economy.gdpBillionsUsd]);
    }
    expect(world).toEqual(snapshot);

    const nextWorld = {
      ...world,
      tick: 1,
      week: 2 as const,
      global: {
        ...world.global,
        worldGdpBillionsUsd: world.global.worldGdpBillionsUsd + 10,
      },
    };
    appendWorldHistoryPoint(history, nextWorld);

    expect(history.ticks).toEqual([0, 1]);
    expect(history.dates).toEqual(["2000-01-S1", "2000-01-S2"]);
    expect(history.global.worldGdp).toEqual([
      world.global.worldGdpBillionsUsd,
      world.global.worldGdpBillionsUsd + 10,
    ]);
    for (const id of world.countryOrder) {
      expect(history.countries[id]?.ticks).toEqual([0, 1]);
    }
    expect(world).toEqual(snapshot);
  });

  it("crea las series que falten al añadir un punto", () => {
    const history = createWorldHistorySeries([]);
    appendWorldHistoryPoint(history, world);

    expect(Object.keys(history.countries).sort()).toEqual([...world.countryOrder].sort());
    for (const id of world.countryOrder) {
      expect(history.countries[id]?.ticks).toEqual([0]);
    }
  });

  it("lanza RangeError sin mutar el historial si falta un país del estado", () => {
    const history = createWorldHistorySeries(world.countryOrder);
    const snapshot = structuredClone(history);
    const [missing] = world.countryOrder;
    if (!missing) throw new Error("El mundo de prueba no tiene países.");

    const broken = { ...world, countries: { ...world.countries } };
    delete broken.countries[missing];

    expect(() => appendWorldHistoryPoint(history, broken)).toThrowError(RangeError);
    expect(history).toEqual(snapshot);
  });

  it("instala los modificadores estructurales de las leyes iniciales desde el tick 0", () => {
    for (const id of ["SAU", "COL"]) {
      const country = world.countries[id];
      const parliament = world.parliament?.[id];
      if (!country || !parliament) throw new Error(`Falta ${id}`);
      const modifiers = country.structuralModifiers.filter(
        (modifier) => modifier.id === lawModifierId("security_justice"),
      );
      expect(modifiers).toHaveLength(1);
      expect(parliament.activeLaws.security_justice).toBe(
        id === "SAU" ? "justice_iron_fist" : "justice_standard",
      );
      expect(modifiers[0]?.isRemovable).toBe(false);
    }
  });
});
