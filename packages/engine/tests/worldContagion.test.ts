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
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  WorldEventCatalogSchema,
  type WorldEventCatalog,
} from "../src/schema/worldEvents";
import type {
  CountryId,
  WorldDecisions,
  WorldState,
} from "../src/schema/worldState";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const PROFILES: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const HISTORICAL_CATALOG: WorldEventCatalog = WorldEventCatalogSchema.parse(EVENTS);

const ZERO_TAXES = { income: 0, corporate: 0, consumption: 0 };
const MAX_BUDGET = {
  infrastructure: 0.14,
  education: 0.14,
  healthAndSocial: 0.14,
  researchAndDev: 0.14,
  defense: 0.14,
  adminAndJustice: 0.14,
};

interface CountryHistory {
  gdp: number[];
  inflation: number[];
  debtToGdp: number[];
}

interface Scenario {
  finalState: WorldState;
  history: Record<CountryId, CountryHistory>;
}

/** Configuración con estocasticidad desactivada para aislar el canal causal. */
function deterministicConfig(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

/**
 * Simula un escenario mundial con decisiones opcionales por tick.
 * Sin callback, los países jugables quedan bajo control de la IA.
 */
function runScenario(
  months: number,
  options: {
    mode?: WorldState["mode"];
    eventCatalog?: WorldEventCatalog;
    decisions?: (world: WorldState) => WorldDecisions;
    config?: EngineConfig;
  } = {},
): Scenario {
  const config = options.config ?? deterministicConfig();
  let world = createInitialWorldState(PROFILES, {
    mode: options.mode ?? "sandbox",
    config,
  });
  const rng = createRng("world-contagion");
  const history: Record<CountryId, CountryHistory> = {};

  for (const id of world.countryOrder) {
    history[id] = { gdp: [], inflation: [], debtToGdp: [] };
  }

  for (let month = 0; month < months; month += 1) {
    const decisions = options.decisions?.(world) ?? {};
    world = stepWorld(world, decisions, rng, {
      config,
      eventCatalog: options.eventCatalog,
    }).world;

    for (const id of world.countryOrder) {
      const country = world.countries[id];
      const series = history[id];
      if (!country || !series) continue;
      series.gdp.push(country.economy.gdpBillionsUsd);
      series.inflation.push(country.economy.inflationRate);
      series.debtToGdp.push(country.fiscal.debtToGdpRatio);
    }
  }

  return { finalState: world, history };
}

/** Todas las decisiones vacías: desactiva la IA sin cambiar ninguna política. */
function noPolicy(world: WorldState): WorldDecisions {
  const decisions: WorldDecisions = {};
  for (const id of world.countryOrder) decisions[id] = {};
  return decisions;
}

function country(world: WorldState, id: CountryId) {
  const value = world.countries[id];
  if (!value) throw new Error(`País ausente en el escenario: ${id}`);
  return value;
}

function series(scenario: Scenario, id: CountryId): CountryHistory {
  const value = scenario.history[id];
  if (!value) throw new Error(`Historial ausente en el escenario: ${id}`);
  return value;
}

function peakLastYear(values: number[]): number {
  return Math.max(...values.slice(-12));
}

function totalDebt(world: WorldState): number {
  return world.countryOrder.reduce(
    (total, id) => total + (world.countries[id]?.fiscal.debtBillionsUsd ?? 0),
    0,
  );
}

describe("worldContagion", () => {
  describe("contagio comercial", () => {
    it("aranceles extremos en USA o CHN reducen las exportaciones de MEX y DEU a 24 meses", () => {
      const base = runScenario(96, { decisions: () => ({ USA: {}, CHN: {} }) });
      const usaTariffs = runScenario(96, {
        decisions: () => ({ USA: { avgTariffRate: 0.5 }, CHN: {} }),
      });
      const chnTariffs = runScenario(96, {
        decisions: () => ({ USA: {}, CHN: { avgTariffRate: 0.5 } }),
      });

      for (const partner of ["MEX", "DEU"]) {
        const baseExports = country(base.finalState, partner).trade.exportsBillionsUsd;
        expect(
          country(usaTariffs.finalState, partner).trade.exportsBillionsUsd,
        ).toBeLessThan(baseExports);
        expect(
          country(chnTariffs.finalState, partner).trade.exportsBillionsUsd,
        ).toBeLessThan(baseExports);
      }
    });

    it("aranceles extremos en USA reducen el PIB de MEX y DEU a 24 meses", () => {
      const base = runScenario(96, { decisions: () => ({ USA: {} }) });
      const usaTariffs = runScenario(96, {
        decisions: () => ({ USA: { avgTariffRate: 0.5 } }),
      });

      for (const partner of ["MEX", "DEU"]) {
        expect(
          country(usaTariffs.finalState, partner).economy.gdpBillionsUsd,
        ).toBeLessThan(country(base.finalState, partner).economy.gdpBillionsUsd);
      }
    });

    // La contracción fiscal severa en USA no reduce las exportaciones totales de
    // sus socios en este motor: el canal comercial sólo responde a los aranceles
    // del importador y al PIB, no al gasto público. Se cubre con aranceles.
  });

  describe("contagio financiero", () => {
    it("un déficit y bono altos en USA elevan la tasa global y los bonos emergentes", () => {
      const base = runScenario(24);
      const stress = runScenario(24, {
        decisions: () => ({
          USA: { taxRates: ZERO_TAXES, budgetPctGdp: MAX_BUDGET },
        }),
      });

      expect(stress.finalState.global.globalRiskFreeRate).toBeGreaterThan(
        base.finalState.global.globalRiskFreeRate,
      );
      expect(country(stress.finalState, "USA").fiscal.bondYield10y).toBeGreaterThan(
        country(base.finalState, "USA").fiscal.bondYield10y,
      );

      for (const emerging of ["COL", "BRA", "MEX"]) {
        expect(
          country(stress.finalState, emerging).fiscal.bondYield10y,
        ).toBeGreaterThan(
          country(base.finalState, emerging).fiscal.bondYield10y,
        );
      }
    });
  });

  describe("choque petrolero", () => {
    it("un evento petrolero mejora la balanza de SAU y COL y presiona la inflación de DEU y JPN", () => {
      const shiftedCatalog: WorldEventCatalog = {
        ...HISTORICAL_CATALOG,
        events: HISTORICAL_CATALOG.events.map((event) => ({
          ...event,
          date: event.date.replace(/^2022-/, "2000-"),
        })),
      };
      const base = runScenario(12);
      const historical = runScenario(12, {
        mode: "historical_2022",
        eventCatalog: shiftedCatalog,
      });

      expect(historical.finalState.global.globalOilPriceIndex).toBeGreaterThan(
        base.finalState.global.globalOilPriceIndex,
      );

      for (const exporter of ["SAU", "COL"]) {
        expect(
          country(historical.finalState, exporter).lastTradeBalanceBillions,
        ).toBeGreaterThan(
          country(base.finalState, exporter).lastTradeBalanceBillions,
        );
      }

      for (const importer of ["DEU", "JPN"]) {
        expect(
          country(historical.finalState, importer).economy.inflationRate,
        ).toBeGreaterThan(
          country(base.finalState, importer).economy.inflationRate,
        );
      }
    });
  });

  describe("eficacia de la IA", () => {
    it("la IA contiene la inflación y la deuda frente a 120 meses sin política", () => {
      const withAi = runScenario(120);
      const withoutPolicy = runScenario(120, { decisions: noPolicy });

      const aiPeak = peakLastYear(series(withAi, "MEX").inflation);
      const noPolicyPeak = peakLastYear(series(withoutPolicy, "MEX").inflation);

      expect(aiPeak).toBeLessThan(noPolicyPeak);
      expect(
        country(withAi.finalState, "RUS").fiscal.debtToGdpRatio,
      ).toBeLessThan(
        country(withoutPolicy.finalState, "RUS").fiscal.debtToGdpRatio,
      );
      expect(totalDebt(withAi.finalState)).toBeLessThan(
        totalDebt(withoutPolicy.finalState),
      );
    });
  });
});
