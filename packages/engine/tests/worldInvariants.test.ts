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
import EVENTS from "../../data/events_2022.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createRng } from "../src/core/rng";
import { createInitialWorldState } from "../src/core/initWorldState";
import { stepWorld } from "../src/core/stepWorld";
import { runWorldSimulation } from "../src/core/worldRunner";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  WorldEventCatalogSchema,
  type WorldEventCatalog,
} from "../src/schema/worldEvents";
import {
  validateBilateralTradeMatrix,
  validateTradeFrictionMatrix,
  type BilateralTradeMatrix,
  type WorldMonthlyReport,
  type WorldState,
} from "../src/schema/worldState";
import { POLICY_LIMITS } from "../src/systems/policies";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const PROFILES: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const HISTORICAL_CATALOG: WorldEventCatalog = WorldEventCatalogSchema.parse(EVENTS);

const SECTOR_SHARE_TOLERANCE = 1e-6;
const TRADE_TOLERANCE = 1e-6;
const MAX_ERRORS = 25;

function configWithStochastic(enabled: boolean): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled },
  } as unknown as EngineConfig;
}

/** Recorre recursivamente todos los valores numéricos de un estado o informe. */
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

function rowSum(
  matrix: BilateralTradeMatrix,
  id: string,
  order: readonly string[],
): number {
  const row = matrix[id];
  if (!row) throw new Error(`Fila comercial ausente: ${id}`);
  return order.reduce((total, to) => total + (row[to] ?? 0), 0);
}

function columnSum(
  matrix: BilateralTradeMatrix,
  id: string,
  order: readonly string[],
): number {
  return order.reduce((total, from) => total + (matrix[from]?.[id] ?? 0), 0);
}

function check(
  errors: string[],
  condition: boolean,
  message: string,
): void {
  if (!condition && errors.length < MAX_ERRORS) errors.push(message);
}

/** Comprueba los invariantes del estado y del informe de un tick. */
function collectTickErrors(
  world: WorldState,
  report: WorldMonthlyReport | null,
  errors: string[],
  context: string,
): void {
  collectNonFinite(world, `${context}.world`, errors);
  if (report) collectNonFinite(report, `${context}.report`, errors);

  const order = world.countryOrder;
  check(errors, order.length === 13, `${context}: se esperaban 13 países, hay ${order.length}`);

  const orderErrors = validateBilateralTradeMatrix(world.bilateralTrade, order);
  for (const error of orderErrors) check(errors, false, `${context}: matriz comercial inválida: ${error}`);
  const frictionErrors = validateTradeFrictionMatrix(world.tradeFrictions, order);
  for (const error of frictionErrors) check(errors, false, `${context}: fricciones inválidas: ${error}`);

  let totalExports = 0;
  let totalImports = 0;

  for (const id of order) {
    const country = world.countries[id];
    if (!country) {
      check(errors, false, `${context}: falta el país ${id}`);
      continue;
    }

    const exports = rowSum(world.bilateralTrade, id, order);
    const imports = columnSum(world.bilateralTrade, id, order);
    totalExports += exports;
    totalImports += imports;

    check(
      errors,
      country.economy.gdpBillionsUsd > 0,
      `${context} ${id}: PIB no positivo (${country.economy.gdpBillionsUsd})`,
    );
    check(
      errors,
      country.demographics.populationMillions > 0,
      `${context} ${id}: población no positiva (${country.demographics.populationMillions})`,
    );
    check(
      errors,
      country.fiscal.debtBillionsUsd >= 0,
      `${context} ${id}: deuda negativa (${country.fiscal.debtBillionsUsd})`,
    );
    check(
      errors,
      country.fiscal.reservesBillionsUsd >= 0,
      `${context} ${id}: reservas negativas (${country.fiscal.reservesBillionsUsd})`,
    );
    check(
      errors,
      Math.abs(
        country.trade.exportsBillionsUsd - exports,
      ) < TRADE_TOLERANCE,
      `${context} ${id}: exportaciones no coinciden con la fila bilateral`,
    );
    check(
      errors,
      Math.abs(
        country.trade.importsBillionsUsd - imports,
      ) < TRADE_TOLERANCE,
      `${context} ${id}: importaciones no coinciden con la columna bilateral`,
    );

    const sectorValues = Object.values(country.economy.sectors);
    for (const [sector, share] of Object.entries(country.economy.sectors)) {
      check(
        errors,
        share >= 0 && share <= 1,
        `${context} ${id}: participación sectorial fuera de [0, 1] en ${sector} (${share})`,
      );
    }
    const sectorSum = sectorValues.reduce((sum, share) => sum + share, 0);
    check(
      errors,
      Math.abs(sectorSum - 1) <= SECTOR_SHARE_TOLERANCE,
      `${context} ${id}: la suma sectorial no es 1 (${sectorSum})`,
    );

    for (const [indexName, value] of Object.entries(country.infrastructure)) {
      check(
        errors,
        value >= ENGINE_CONFIG.infrastructure.minIndex &&
          value <= ENGINE_CONFIG.infrastructure.maxIndex,
        `${context} ${id}: infraestructura.${indexName} fuera de rango (${value})`,
      );
    }
    check(
      errors,
      country.investmentClimate >= ENGINE_CONFIG.investmentClimate.minIndex &&
        country.investmentClimate <= ENGINE_CONFIG.investmentClimate.maxIndex,
      `${context} ${id}: clima de inversión fuera de rango (${country.investmentClimate})`,
    );
    check(
      errors,
      country.politics.governmentApproval >= 0 &&
        country.politics.governmentApproval <= 100,
      `${context} ${id}: aprobación fuera de rango (${country.politics.governmentApproval})`,
    );
    check(
      errors,
      country.politics.socialStability >= 0 && country.politics.socialStability <= 100,
      `${context} ${id}: estabilidad social fuera de rango (${country.politics.socialStability})`,
    );
    check(
      errors,
      country.economy.centralBankRate >= POLICY_LIMITS.centralBankRateMin &&
        country.economy.centralBankRate <= POLICY_LIMITS.centralBankRateMax,
      `${context} ${id}: tasa de política fuera de rango (${country.economy.centralBankRate})`,
    );
    // Alemania arranca 2022 con bono negativo: sólo se acota el techo de seguridad.
    check(
      errors,
      country.fiscal.bondYield10y <= 1,
      `${context} ${id}: rendimiento del bono por encima del techo (${country.fiscal.bondYield10y})`,
    );
    check(
      errors,
      country.economy.inflationRate >= ENGINE_CONFIG.inflation.minRate &&
        country.economy.inflationRate <= ENGINE_CONFIG.inflation.maxRate,
      `${context} ${id}: inflación fuera de rango (${country.economy.inflationRate})`,
    );
    check(
      errors,
      country.economy.unemploymentRate >= ENGINE_CONFIG.labor.unemploymentMin &&
        country.economy.unemploymentRate <= ENGINE_CONFIG.labor.unemploymentMax,
      `${context} ${id}: desempleo fuera de rango (${country.economy.unemploymentRate})`,
    );
    check(
      errors,
      country.economy.informalityRate >= ENGINE_CONFIG.labor.informalityMin &&
        country.economy.informalityRate <= ENGINE_CONFIG.labor.informalityMax,
      `${context} ${id}: informalidad fuera de rango (${country.economy.informalityRate})`,
    );
    check(
      errors,
      country.economy.exchangeRateIndex > 0,
      `${context} ${id}: índice de tipo de cambio no positivo (${country.economy.exchangeRateIndex})`,
    );

    if (report) {
      check(
        errors,
        report.countries[id] !== undefined,
        `${context}: falta el informe de ${id}`,
      );
    }
  }

  check(
    errors,
    Math.abs(totalExports - totalImports) < TRADE_TOLERANCE,
    `${context}: conservación comercial rota (${totalExports} vs ${totalImports})`,
  );
}

interface SimulationOutcome {
  finalState: WorldState;
  errors: string[];
}

/** Simula tick a tick para poder inspeccionar todas las semanas, no sólo la final. */
function simulateWorld(
  weeks: number,
  options: { mode: WorldState["mode"]; seed: string; stochastic?: boolean },
): SimulationOutcome {
  const config = configWithStochastic(options.stochastic ?? true);
  let world = createInitialWorldState(PROFILES, { mode: options.mode, config });
  const rng = createRng(options.seed);
  const errors: string[] = [];

  collectTickErrors(world, null, errors, "tick 0");

  for (let week = 0; week < weeks; week += 1) {
    const result = stepWorld(world, {}, rng, {
      config,
      eventCatalog: HISTORICAL_CATALOG,
    });
    world = result.world;
    collectTickErrors(world, result.report, errors, `tick ${world.tick}`);
  }

  return { finalState: world, errors };
}

describe("worldInvariants", () => {
  it("mantiene los invariantes durante 480 semanas (10 años) en sandbox", () => {
    const outcome = simulateWorld(480, { mode: "sandbox", seed: "world-invariants-sandbox" });

    expect(outcome.finalState.tick).toBe(480);
    expect(outcome.errors).toEqual([]);
  });

  it("mantiene los invariantes durante 480 semanas (10 años) en historical_2022 con eventos reales", () => {
    const outcome = simulateWorld(480, {
      mode: "historical_2022",
      seed: "world-invariants-historical",
    });

    expect(outcome.finalState.tick).toBe(480);
    expect(outcome.finalState.triggeredEvents.length).toBeGreaterThan(0);
    expect(outcome.errors).toEqual([]);
  });

  it("mantiene los invariantes durante 960 semanas (20 años) en sandbox", () => {
    const outcome = simulateWorld(960, { mode: "sandbox", seed: "world-invariants-long" });

    expect(outcome.finalState.tick).toBe(960);
    expect(outcome.errors).toEqual([]);
  });

  it("es determinista con la misma semilla y diverge con otra cuando hay estocasticidad", () => {
    const config = configWithStochastic(true);
    const first = runWorldSimulation(PROFILES, { months: 96, seed: "same-seed", config });
    const second = runWorldSimulation(PROFILES, { months: 96, seed: "same-seed", config });
    const different = runWorldSimulation(PROFILES, { months: 96, seed: "other-seed", config });

    expect(JSON.stringify(first.finalState)).toBe(JSON.stringify(second.finalState));
    expect(first.history).toEqual(second.history);
    expect(JSON.stringify(first.finalState)).not.toBe(JSON.stringify(different.finalState));
    expect(first.history.global.worldGdp).not.toEqual(different.history.global.worldGdp);
  });

  it("no diverge con semillas distintas cuando la estocasticidad está desactivada", () => {
    const config = configWithStochastic(false);
    const first = runWorldSimulation(PROFILES, { months: 96, seed: "seed-a", config });
    const second = runWorldSimulation(PROFILES, { months: 96, seed: "seed-b", config });

    expect(JSON.stringify(first.finalState)).toBe(JSON.stringify(second.finalState));
    expect(first.history).toEqual(second.history);
  });
});
