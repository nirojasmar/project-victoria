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
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import {
  type BilateralTradeMatrix,
  validateBilateralTradeMatrix,
} from "../src/schema/worldState";
import { buildInitialBilateralTradeMatrix } from "../src/systems/worldTradeInit";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles = Object.entries(REAL_PROFILES).map(([, raw]) =>
  CountryProfileSchema.parse(raw),
);

const countries = profiles.map((profile) => createInitialState(profile).country);
const countryIds = countries.map((country) => country.id);
const countryById = new Map(countries.map((country) => [country.id, country]));

function rowSum(matrix: BilateralTradeMatrix, id: string): number {
  const row = matrix[id];
  if (!row) throw new Error(`Fila ausente: ${id}`);
  return Object.values(row).reduce((total, value) => total + value, 0);
}

function columnSum(matrix: BilateralTradeMatrix, id: string): number {
  let total = 0;
  for (const exporter of Object.keys(matrix)) total += matrix[exporter]?.[id] ?? 0;
  return total;
}

function country(
  id: string,
  exportsBillionsUsd: number,
  importsBillionsUsd: number,
): CountryRuntimeState {
  const base = countryById.get(id);
  if (!base) throw new Error(`País de prueba ausente: ${id}`);
  return {
    ...base,
    trade: { ...base.trade, exportsBillionsUsd, importsBillionsUsd },
  };
}

function expectBalanced(matrix: BilateralTradeMatrix, ids: readonly string[]): void {
  const exports = ids.reduce((total, id) => total + rowSum(matrix, id), 0);
  const imports = ids.reduce((total, id) => total + columnSum(matrix, id), 0);
  expect(Math.abs(exports - imports)).toBeLessThan(1e-6);
}

describe("buildInitialBilateralTradeMatrix con los 13 países reales", () => {
  const matrix = buildInitialBilateralTradeMatrix(countries);

  it("genera una matriz válida con diagonal cero y flujos finitos no negativos", () => {
    expect(validateBilateralTradeMatrix(matrix, countryIds)).toEqual([]);

    for (const exporter of countryIds) {
      for (const importer of countryIds) {
        const value = matrix[exporter]?.[importer] ?? Number.NaN;
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        if (exporter === importer) expect(value).toBe(0);
      }
    }
  });

  it("respeta los totales de los países jugables y deja a RDM como residual", () => {
    for (const countryState of countries) {
      if (!countryState.playable) continue;
      expect(
        Math.abs(rowSum(matrix, countryState.id) - countryState.trade.exportsBillionsUsd),
      ).toBeLessThan(1e-4);
      expect(
        Math.abs(columnSum(matrix, countryState.id) - countryState.trade.importsBillionsUsd),
      ).toBeLessThan(1e-4);
    }

    const playableExports = countries
      .filter((countryState) => countryState.playable)
      .reduce((total, countryState) => total + countryState.trade.exportsBillionsUsd, 0);
    const totalExports = countryIds.reduce((total, id) => total + rowSum(matrix, id), 0);

    expect(rowSum(matrix, "RDM")).toBeGreaterThan(0);
    expect(totalExports - playableExports).toBeGreaterThan(0);
    expectBalanced(matrix, countryIds);
  });

  it("los socios regionales tienen mayor intensidad relativa que pares lejanos", () => {
    const intensity = (exporter: string, importer: string): number => {
      const from = countryById.get(exporter);
      const to = countryById.get(importer);
      if (!from || !to) throw new Error("País de prueba ausente");
      return (
        (matrix[exporter]?.[importer] ?? 0) /
        (from.trade.exportsBillionsUsd * to.trade.importsBillionsUsd)
      );
    };

    // Misma región (Norteamérica) frente a un socio lejano de tamaño similar.
    expect(intensity("MEX", "USA")).toBeGreaterThan(intensity("MEX", "ESP") * 1.2);
    // Misma región (Europa) frente a Asia Oriental.
    expect(intensity("DEU", "ESP")).toBeGreaterThan(intensity("DEU", "JPN") * 1.2);
    // Vecinos (Europa-Eurasia) frente a un socio neutral.
    expect(intensity("DEU", "RUS")).toBeGreaterThan(intensity("DEU", "BRA") * 1.1);
  });
});

describe("buildInitialBilateralTradeMatrix: desbalances y casos borde", () => {
  it("absorbe el desbalance en la entidad no jugable sin tocar a los jugables", () => {
    const rdm = country("RDM", 20, 10);
    const scenario = [country("USA", 100, 80), country("DEU", 60, 50), rdm];

    const matrix = buildInitialBilateralTradeMatrix(scenario);

    expect(Math.abs(rowSum(matrix, "USA") - 100)).toBeLessThan(1e-4);
    expect(Math.abs(columnSum(matrix, "USA") - 80)).toBeLessThan(1e-4);
    expect(Math.abs(rowSum(matrix, "DEU") - 60)).toBeLessThan(1e-4);
    expect(Math.abs(columnSum(matrix, "DEU") - 50)).toBeLessThan(1e-4);
    expect(Math.abs(rowSum(matrix, "RDM") - 65)).toBeLessThan(1e-4);
    expect(Math.abs(columnSum(matrix, "RDM") - 95)).toBeLessThan(1e-4);
    expectBalanced(matrix, ["USA", "DEU", "RDM"]);
  });

  it("balancea proporcionalmente cuando no existe entidad no jugable", () => {
    const scenario = [country("USA", 100, 80), country("DEU", 60, 50)];

    const matrix = buildInitialBilateralTradeMatrix(scenario);

    expect(validateBilateralTradeMatrix(matrix, ["USA", "DEU"])).toEqual([]);
    expectBalanced(matrix, ["USA", "DEU"]);
    expect(matrix.USA?.USA).toBe(0);
    expect(matrix.DEU?.DEU).toBe(0);
  });

  it("soporta países con exportaciones o importaciones en cero", () => {
    const scenario = [country("ARG", 0, 40), country("BRA", 40, 0)];
    const matrix = buildInitialBilateralTradeMatrix(scenario);

    expect(rowSum(matrix, "ARG")).toBe(0);
    expect(columnSum(matrix, "BRA")).toBe(0);
    expect(Math.abs(rowSum(matrix, "BRA") - 40)).toBeLessThan(1e-4);
    expect(Math.abs(columnSum(matrix, "ARG") - 40)).toBeLessThan(1e-4);
    expect(matrix.ARG?.BRA).toBe(0);
    expect(matrix.BRA?.ARG).toBeCloseTo(40, 6);
  });

  it("no muta las entradas y es exactamente determinista", () => {
    const scenario = [country("USA", 100, 80), country("DEU", 60, 50)];
    const scenarioSnapshot = structuredClone(scenario);
    const configSnapshot = structuredClone(ENGINE_CONFIG);

    const first = buildInitialBilateralTradeMatrix(scenario);
    const second = buildInitialBilateralTradeMatrix(scenario);

    expect(first).toEqual(second);
    expect(scenario).toEqual(scenarioSnapshot);
    expect(ENGINE_CONFIG).toEqual(configSnapshot);
  });

  it("rechaza menos de 2 países e IDs duplicados", () => {
    expect(() => buildInitialBilateralTradeMatrix([])).toThrowError(
      /al menos 2 países/,
    );
    expect(() => buildInitialBilateralTradeMatrix([country("USA", 10, 10)])).toThrowError(
      /al menos 2 países/,
    );

    const duplicated = [country("USA", 10, 10), country("USA", 20, 20)];
    expect(() => buildInitialBilateralTradeMatrix(duplicated)).toThrowError(/duplicado/);
  });

  it("resuelve el intercambio límite sin dejar márgenes jugables fuera de tolerancia", () => {
    const scenario = [
      country("USA", 100, 100),
      country("COL", 1, 1),
      country("RDM", 20, 10),
    ];

    const matrix = buildInitialBilateralTradeMatrix(scenario);

    expect(validateBilateralTradeMatrix(matrix, ["USA", "COL", "RDM"])).toEqual([]);
    expect(Math.abs(rowSum(matrix, "USA") - 100)).toBeLessThan(1e-6);
    expect(Math.abs(columnSum(matrix, "USA") - 100)).toBeLessThan(1e-6);
    expect(Math.abs(rowSum(matrix, "COL") - 1)).toBeLessThan(1e-6);
    expect(Math.abs(columnSum(matrix, "COL") - 1)).toBeLessThan(1e-6);
    expect(matrix.COL?.RDM).toBe(0);
    expect(matrix.RDM?.COL).toBe(0);
    expectBalanced(matrix, ["USA", "COL", "RDM"]);
  });

  it("rechaza totales de comercio negativos o no finitos", () => {
    expect(() =>
      buildInitialBilateralTradeMatrix([country("USA", -1, 10), country("DEU", 10, 10)]),
    ).toThrowError(/no negativo/);
    expect(() =>
      buildInitialBilateralTradeMatrix([
        country("USA", Number.NaN, 10),
        country("DEU", 10, 10),
      ]),
    ).toThrowError(/finito/);
  });
});
