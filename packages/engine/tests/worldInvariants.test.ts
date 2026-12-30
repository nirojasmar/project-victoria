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
import { MINISTRY_IDS } from "../src/schema/cabinet";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { RESOURCE_IDS } from "../src/schema/resources";
import type { PolicyDecisions } from "../src/schema/simulationState";
import {
  WorldEventCatalogSchema,
  type WorldEventCatalog,
} from "../src/schema/worldEvents";
import {
  validateBilateralTradeMatrix,
  validateTradeFrictionMatrix,
  type BilateralTradeMatrix,
  type WorldDecisions,
  type WorldMonthlyReport,
  type WorldState,
} from "../src/schema/worldState";
import {
  createDefaultMinistersPool,
  type CabinetAction,
} from "../src/systems/cabinet";
import { CABINET_PORTFOLIO_IDS } from "../src/schema/cabinet";
import { createDefaultReformCatalog } from "../src/systems/legislation";
import { createDefaultMacroReformCatalog } from "../src/systems/reforms";
import { POLICY_LIMITS } from "../src/systems/policies";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const PROFILES: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const HISTORICAL_CATALOG: WorldEventCatalog = WorldEventCatalogSchema.parse(EVENTS);
const MINISTERS_POOL = createDefaultMinistersPool();
const REFORM_LAWS = Object.values(createDefaultReformCatalog());

const SECTOR_SHARE_TOLERANCE = 1e-6;
const TRADE_TOLERANCE = 1e-6;
const SEAT_SHARE_TOLERANCE = 1e-6;
const RESOURCE_PRICE_MIN = 40;
const RESOURCE_PRICE_MAX = 250;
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

  const resourcePrices = world.global.resourcePrices;
  check(errors, resourcePrices !== undefined, `${context}: faltan precios globales de recursos`);
  if (resourcePrices !== undefined) {
    for (const resourceId of RESOURCE_IDS) {
      const price = resourcePrices[resourceId];
      check(
        errors,
        Number.isFinite(price) &&
          price >= RESOURCE_PRICE_MIN &&
          price <= RESOURCE_PRICE_MAX,
        `${context}: precio global de ${resourceId} fuera de [${RESOURCE_PRICE_MIN}, ${RESOURCE_PRICE_MAX}] (${price})`,
      );
    }
  }

  const netTradeByResource = new Map<string, number>();
  for (const resourceId of RESOURCE_IDS) netTradeByResource.set(resourceId, 0);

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

    const resources = world.resources?.[id];
    check(errors, resources !== undefined, `${context} ${id}: faltan recursos del país`);
    if (resources !== undefined) {
      for (const resourceId of RESOURCE_IDS) {
        const state = resources.states[resourceId];
        check(
          errors,
          state !== undefined,
          `${context} ${id}: falta el estado del recurso ${resourceId}`,
        );
        if (state === undefined) continue;
        check(
          errors,
          Number.isFinite(state.capacity) && state.capacity >= 0,
          `${context} ${id}.${resourceId}: capacidad inválida (${state.capacity})`,
        );
        check(
          errors,
          Number.isFinite(state.production) && state.production >= 0,
          `${context} ${id}.${resourceId}: producción inválida (${state.production})`,
        );
        check(
          errors,
          Number.isFinite(state.demand) && state.demand >= 0,
          `${context} ${id}.${resourceId}: demanda inválida (${state.demand})`,
        );
        check(
          errors,
          Number.isFinite(state.netTrade),
          `${context} ${id}.${resourceId}: netTrade inválido (${state.netTrade})`,
        );
        check(
          errors,
          Number.isFinite(state.inputShortage) &&
            state.inputShortage >= 0 &&
            state.inputShortage <= 1,
          `${context} ${id}.${resourceId}: escasez de insumos fuera de [0, 1] (${state.inputShortage})`,
        );
        netTradeByResource.set(
          resourceId,
          (netTradeByResource.get(resourceId) ?? 0) + state.netTrade,
        );
      }
    }

    const parliament = world.parliament?.[id];
    check(errors, parliament !== undefined, `${context} ${id}: falta el parlamento`);
    if (parliament !== undefined && parliament.factions.length > 0) {
      const lowerSum = parliament.factions.reduce(
        (sum, faction) => sum + faction.lowerSeatsShare,
        0,
      );
      const upperSum = parliament.factions.reduce(
        (sum, faction) => sum + faction.upperSeatsShare,
        0,
      );
      check(
        errors,
        Number.isFinite(lowerSum) && Math.abs(lowerSum - 1) < SEAT_SHARE_TOLERANCE,
        `${context} ${id}: escaños de Cámara Baja no suman 1 (${lowerSum})`,
      );
      check(
        errors,
        Number.isFinite(upperSum) && Math.abs(upperSum - 1) < SEAT_SHARE_TOLERANCE,
        `${context} ${id}: escaños de Cámara Alta no suman 1 (${upperSum})`,
      );
    }

    check(errors, world.cabinet?.[id] !== undefined, `${context} ${id}: falta el gabinete`);
    const activeBill = world.activeBill?.[id];
    if (activeBill !== undefined) {
      check(
        errors,
        Number.isInteger(activeBill.weeksInStage) && activeBill.weeksInStage >= 0,
        `${context} ${id}: semanas de etapa del proyecto inválidas (${activeBill.weeksInStage})`,
      );
      check(
        errors,
        Number.isFinite(activeBill.supportBonus) &&
          Number.isFinite(activeBill.scandalRisk) &&
          activeBill.scandalRisk >= 0 &&
          activeBill.scandalRisk <= 1,
        `${context} ${id}: estado financiero del proyecto inválido`,
      );
    }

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

  if (order.length === 13) {
    for (const resourceId of RESOURCE_IDS) {
      const netSum = netTradeByResource.get(resourceId) ?? 0;
      check(
        errors,
        Math.abs(netSum) < TRADE_TOLERANCE,
        `${context}: conservación comercial rota en ${resourceId} (${netSum})`,
      );
    }
  }
}

interface SimulationOutcome {
  finalState: WorldState;
  errors: string[];
  electionCounts: Record<string, number>;
  promulgationCounts: Record<string, number>;
}

/**
 * Decisiones de Fase 4 para todas las naciones: nombra y delega las cinco
 * carteras en el tick 0, y mantiene un proyecto legislativo activo negociando
 * concesiones con las facciones.
 */
function phase4Decisions(world: WorldState): WorldDecisions {
  const decisions: Record<string, PolicyDecisions> = {};
  for (const id of world.countryOrder) {
    const decision: PolicyDecisions = {};
    if (world.tick === 0) {
      const cabinetActions: CabinetAction[] = [];
      for (const ministry of MINISTRY_IDS) {
        const minister = MINISTERS_POOL.find(
          (candidate) => candidate.ministry === ministry,
        );
        if (minister === undefined) continue;
        cabinetActions.push({
          type: "appoint_minister",
          ministry,
          ministerId: minister.id,
        });
        cabinetActions.push({
          type: "set_delegated",
          ministry,
          delegated: true,
        });
      }
      if (cabinetActions.length > 0) decision.cabinetActions = cabinetActions;
    }

    const parliament = world.parliament?.[id];
    if (parliament !== undefined) {
      const activeBill = world.activeBill?.[id];
      if (activeBill === undefined) {
        const law = REFORM_LAWS.find(
          (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
        );
        if (law !== undefined) {
          decision.legislativeActions = [
            { type: "propose_law", lawId: law.id },
          ];
        }
      } else {
        const pendingFactions = parliament.factions.filter(
          (faction) => !activeBill.concessionsApplied.includes(faction.id),
        );
        if (pendingFactions.length > 0) {
          decision.legislativeActions = pendingFactions.map((faction) => ({
            type: "offer_concession" as const,
            factionId: faction.id,
          }));
        }
      }
    }

    if (Object.keys(decision).length > 0) decisions[id] = decision;
  }
  return decisions;
}

/** Decisiones Capa 1: inicia una reforma macro distinta por país en el tick 0. */
function capa1Decisions(world: WorldState): WorldDecisions {
  if (world.tick !== 0) return {};
  const catalog = Object.values(createDefaultMacroReformCatalog());
  const decisions: Record<string, PolicyDecisions> = {};
  for (const id of world.countryOrder) {
    const country = world.countries[id];
    if (!country?.playable) continue;
    const politics = world.politicsV2?.[id] ?? country.politicsV2;
    if (politics === undefined) continue;
    const law = catalog.find(
      (candidate) => politics.enactedLaws[candidate.category] !== candidate.id,
    );
    if (law !== undefined) decisions[id] = { startReform: law.id };
  }
  return decisions;
}

/** Simula tick a tick para poder inspeccionar todas las semanas, no sólo la final. */
function simulateWorld(
  weeks: number,
  options: {
    mode: WorldState["mode"];
    seed: string;
    stochastic?: boolean;
    phase4?: boolean;
    capa1?: boolean;
  },
): SimulationOutcome {
  const config = configWithStochastic(options.stochastic ?? true);
  let world = createInitialWorldState(PROFILES, { mode: options.mode, config });
  if (options.capa1) {
    const cabinetV2: WorldState["cabinetV2"] = { ...(world.cabinetV2 ?? {}) };
    const countries: Record<string, WorldState["countries"][string]> = { ...world.countries };
    for (const id of world.countryOrder) {
      const country = world.countries[id];
      if (!country?.playable) continue;
      const cabinet = cabinetV2[id];
      if (cabinet === undefined) continue;
      const delegated = { ...cabinet };
      for (const portfolio of CABINET_PORTFOLIO_IDS) {
        const slot = delegated[portfolio];
        if (slot !== undefined) delegated[portfolio] = { ...slot, delegated: true };
      }
      cabinetV2[id] = delegated;
      countries[id] = { ...country, cabinetV2: delegated };
    }
    world = { ...world, cabinetV2, countries };
  }
  const rng = createRng(options.seed);
  const errors: string[] = [];
  const electionCounts: Record<string, number> = {};
  const promulgationCounts: Record<string, number> = {};

  collectTickErrors(world, null, errors, "tick 0");

  for (let week = 0; week < weeks; week += 1) {
    const previousParliament = world.parliament;
    const decisions = options.phase4
      ? phase4Decisions(world)
      : options.capa1
        ? capa1Decisions(world)
        : {};
    const shiftedCatalog = {
      ...HISTORICAL_CATALOG,
      events: HISTORICAL_CATALOG.events.map((event) => ({
        ...event,
        date: event.date.replace(/^2022-/, "2000-"),
      })),
    };
    const result = stepWorld(world, decisions, rng, {
      config,
      eventCatalog: shiftedCatalog,
    });

    if (options.phase4 && previousParliament !== undefined) {
      for (const id of world.countryOrder) {
        const before = previousParliament[id];
        const after = result.world.parliament?.[id];
        if (before === undefined || after === undefined) continue;
        if (
          before.electionIntervalWeeks > 0 &&
          after.weeksUntilElection > before.weeksUntilElection
        ) {
          electionCounts[id] = (electionCounts[id] ?? 0) + 1;
        }
        if (
          after.activeLaws.education !== before.activeLaws.education ||
          after.activeLaws.health !== before.activeLaws.health ||
          after.activeLaws.labor !== before.activeLaws.labor ||
          after.activeLaws.tax_system !== before.activeLaws.tax_system ||
          after.activeLaws.trade_regime !== before.activeLaws.trade_regime ||
          after.activeLaws.security_justice !== before.activeLaws.security_justice
        ) {
          promulgationCounts[id] = (promulgationCounts[id] ?? 0) + 1;
        }
      }
    }

    world = result.world;
    collectTickErrors(world, result.report, errors, `tick ${world.tick}`);
  }

  return { finalState: world, errors, electionCounts, promulgationCounts };
}

describe("worldInvariants", () => {
  it("mantiene los invariantes durante 480 semanas (10 años) en sandbox con Fase 4 activa", () => {
    const outcome = simulateWorld(480, {
      mode: "sandbox",
      seed: "world-invariants-sandbox",
      phase4: true,
    });

    expect(outcome.finalState.tick).toBe(480);
    expect(outcome.errors).toEqual([]);
    expect(outcome.electionCounts.COL).toBeGreaterThanOrEqual(2);
    expect(outcome.electionCounts.USA).toBeGreaterThanOrEqual(2);
    expect(
      outcome.finalState.cabinet?.COL?.finance?.delegated,
    ).toBe(true);
    expect(
      Object.values(outcome.promulgationCounts).reduce((sum, count) => sum + count, 0),
    ).toBeGreaterThan(0);
  }, 15_000);

  it("mantiene los invariantes durante 480 semanas (10 años) en historical_2022 con eventos reales y Fase 4 activa", () => {
    const outcome = simulateWorld(480, {
      mode: "historical_2022",
      seed: "world-invariants-historical",
      phase4: true,
    });

    expect(outcome.finalState.tick).toBe(480);
    expect(outcome.finalState.triggeredEvents.length).toBeGreaterThan(0);
    expect(outcome.errors).toEqual([]);
    expect(outcome.electionCounts.COL).toBeGreaterThanOrEqual(2);
    expect(
      Object.values(outcome.promulgationCounts).reduce((sum, count) => sum + count, 0),
    ).toBeGreaterThan(0);
  }, 15_000);

  it("mantiene los invariantes durante 960 semanas (20 años) en sandbox", () => {
    const outcome = simulateWorld(960, { mode: "sandbox", seed: "world-invariants-long" });

    expect(outcome.finalState.tick).toBe(960);
    expect(outcome.errors).toEqual([]);
  }, 15_000);

  it("es determinista a 480 semanas con ministros IA y reformas activas", () => {
    const first = simulateWorld(480, {
      mode: "sandbox",
      seed: "world-invariants-determinism",
      phase4: true,
    });
    const second = simulateWorld(480, {
      mode: "sandbox",
      seed: "world-invariants-determinism",
      phase4: true,
    });

    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    expect(first.electionCounts).toEqual(second.electionCounts);
    expect(first.promulgationCounts).toEqual(second.promulgationCounts);
    expect(JSON.stringify(first.finalState)).toBe(JSON.stringify(second.finalState));
  }, 60_000);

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

  it("mantiene los invariantes durante 480 semanas (10 años) con Capa 1 activa", () => {
    const outcome = simulateWorld(480, {
      mode: "sandbox",
      seed: "capa1-480",
      stochastic: false,
      capa1: true,
    });
    expect(outcome.finalState.tick).toBe(480);
    expect(outcome.errors).toEqual([]);
    expect(outcome.finalState.discretePolicies?.ARG).toBeDefined();
    expect(outcome.finalState.politicsV2?.ARG?.enactedLaws).toBeDefined();
    expect(outcome.finalState.cabinetV2?.ARG).toBeDefined();
    expect(outcome.finalState.countries.ARG?.regions?.length ?? 0).toBeGreaterThan(0);
  });

  it(
    "mantiene los invariantes durante 1440 semanas (30 años) con Capa 1 activa",
    () => {
      const outcome = simulateWorld(1440, {
        mode: "sandbox",
        seed: "capa1-1440",
        stochastic: false,
        capa1: true,
      });
      expect(outcome.finalState.tick).toBe(1440);
      expect(outcome.errors).toEqual([]);
      for (const id of outcome.finalState.countryOrder) {
        const country = outcome.finalState.countries[id];
        expect(country?.regions).toBeDefined();
        if ((country?.regions?.length ?? 0) > 0) {
          const weightSum = (country?.regions ?? []).reduce(
            (sum, region) => sum + region.populationWeight,
            0,
          );
          expect(Math.abs(weightSum - 1)).toBeLessThan(1e-6);
        }
      }
      expect(outcome.finalState.discretePolicies?.COL).toBeDefined();
      expect(outcome.finalState.politicsV2?.COL).toBeDefined();
      expect(outcome.finalState.cabinetV2?.COL).toBeDefined();
    },
    30000,
  );
});
