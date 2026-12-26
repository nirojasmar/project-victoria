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
import { createRng } from "../src/core/rng";
import { createInitialWorldState } from "../src/core/initWorldState";
import { stepWorld } from "../src/core/stepWorld";
import { runWorldSimulation } from "../src/core/worldRunner";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { WorldEventCatalogSchema } from "../src/schema/worldEvents";
import type { TrackedMetric } from "../src/core/tracked";
import type { InboxMessage } from "../src/schema/inbox";
import {
  DynamicEventCatalogSchema,
  PendingInteractiveEventSchema,
  type ActiveTemporaryModifier,
  type DynamicEventCatalog,
  type PendingInteractiveEvent,
} from "../src/schema/interactiveEvents";
import type {
  BilateralTradeMatrix,
  WorldDecisions,
  WorldState,
} from "../src/schema/worldState";
import { createDefaultMinistersPool } from "../src/systems/cabinet";
import {
  createDefaultReformCatalog,
  LEGISLATIVE_CORRUPTION_ELECTION_FLAG,
  LEGISLATIVE_CORRUPTION_FLAG,
} from "../src/systems/legislation";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);

function rowSum(matrix: BilateralTradeMatrix, id: string, order: readonly string[]): number {
  const row = matrix[id];
  if (!row) throw new Error(`Fila ausente: ${id}`);
  return order.reduce((total, to) => total + (row[to] ?? 0), 0);
}

function columnSum(matrix: BilateralTradeMatrix, id: string, order: readonly string[]): number {
  return order.reduce((total, from) => total + (matrix[from]?.[id] ?? 0), 0);
}

const HISTORICAL_CATALOG = WorldEventCatalogSchema.parse({
  description: "Catálogo de prueba",
  events: [
    {
      id: "TEST-2000-01",
      date: "2000-01",
      title: "Evento de prueba",
      affectedCountries: ["USA"],
      suggestedEffects: {
        globalOilPriceMultiplier: 1.1,
        USA: { industryGrowthShock: 0.01 },
      },
    },
  ],
});

function expectDriversExplain(metric: TrackedMetric, label: string): void {
  expect(Number.isFinite(metric.value), `${label}.value`).toBe(true);
  expect(Number.isFinite(metric.previous), `${label}.previous`).toBe(true);
  const driverSum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
  expect(Math.abs(driverSum - (metric.value - metric.previous)), `${label}.drivers`).toBeLessThan(
    1e-6,
  );
}

function expectUniqueDriverIds(metric: TrackedMetric, label: string): void {
  const ids = metric.drivers.map((driver) => driver.id);
  expect(new Set(ids).size, `${label}.drivers duplicados`).toBe(ids.length);
}

/** Aísla hitos y derrotas de los shocks estocásticos para probar solo la mecánica. */
function deterministicConfig(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

function expectFiniteNumbers(value: unknown, path = "state"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `${path} no es finito`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => expectFiniteNumbers(item, `${path}[${index}]`));
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      expectFiniteNumbers(item, `${path}.${key}`);
    }
  }
}

function createWorld(mode: WorldState["mode"] = "sandbox"): WorldState {
  return createInitialWorldState(profiles, { mode });
}

describe("stepWorld", () => {
  it("avanza una semana y arma un informe completo por país", () => {
    const world = createWorld();
    const { world: next, report } = stepWorld(world, {}, createRng("step-basic"));

    expect(next.tick).toBe(world.tick + 1);
    expect(next.year).toBe(world.year);
    expect(next.month).toBe(world.month);
    expect(next.week).toBe(2);

    expect(report.tick).toBe(world.tick);
    expect(report.date).toBe("2000-01-S1");
    expect(Object.keys(report.countries).sort()).toEqual([...world.countryOrder].sort());
    expect(Object.keys(report.aiActions).sort()).toEqual([...world.countryOrder].sort());
    expect(report.eventsTriggered).toEqual([]);

    for (const id of world.countryOrder) {
      const countryReport = report.countries[id];
      expect(countryReport).toBeDefined();
      expect(countryReport?.gdp.value).toBeGreaterThan(0);
      expect(countryReport?.governmentApproval.value).toBeGreaterThanOrEqual(0);
      expect(countryReport?.governmentApproval.value).toBeLessThanOrEqual(100);
    }

    expectFiniteNumbers(next, "world");
  });

  it("expone métricas trazables adicionales por país que explican su cambio", () => {
    const world = createWorld();
    const { world: next, report } = stepWorld(world, {}, createRng("step-traceable"));

    for (const id of world.countryOrder) {
      const countryReport = report.countries[id];
      const country = next.countries[id];
      expect(countryReport).toBeDefined();
      expect(country).toBeDefined();
      if (!countryReport || !country) continue;

      expectDriversExplain(countryReport.tradeBalance, `${id}.tradeBalance`);
      expectDriversExplain(countryReport.exchangeRateIndex, `${id}.exchangeRateIndex`);
      expectDriversExplain(countryReport.bondYield10y, `${id}.bondYield10y`);

      for (const indexId of ["energy", "transport", "telecom"] as const) {
        const metric = countryReport.infrastructureBreakdown[indexId];
        expectDriversExplain(metric, `${id}.infrastructureBreakdown.${indexId}`);
        expect(metric.value).toBeCloseTo(country.infrastructure[indexId], 9);
      }

      expect(countryReport.tradeBalance.value).toBeCloseTo(
        country.lastTradeBalanceBillions,
        9,
      );
      expect(countryReport.exchangeRateIndex.value).toBeCloseTo(
        country.economy.exchangeRateIndex,
        9,
      );
      expect(countryReport.bondYield10y.value).toBeCloseTo(country.fiscal.bondYield10y, 9);
    }
  });

  it("no muta el estado ni las decisiones de entrada", () => {
    const world = createWorld();
    const snapshot = structuredClone(world);
    const playerDecisions = { ARG: { centralBankRate: 0.2 } };
    const decisionsSnapshot = structuredClone(playerDecisions);

    stepWorld(world, playerDecisions, createRng("step-immutability"));

    expect(structuredClone(world)).toEqual(snapshot);
    expect(playerDecisions).toEqual(decisionsSnapshot);
  });

  it("mantiene el balance comercial agregado nulo y reconstruye los agregados del mundo", () => {
    const world = createWorld();
    const { world: next } = stepWorld(world, {}, createRng("step-aggregates"));
    const order = next.countryOrder;

    let exportsTotal = 0;
    let importsTotal = 0;
    let gdpSum = 0;
    let weightedInflation = 0;

    for (const id of order) {
      exportsTotal += rowSum(next.bilateralTrade, id, order);
      importsTotal += columnSum(next.bilateralTrade, id, order);

      const country = next.countries[id];
      expect(country).toBeDefined();
      if (!country) continue;
      expect(Math.abs(country.trade.exportsBillionsUsd - rowSum(next.bilateralTrade, id, order))).toBeLessThan(1e-6);
      expect(Math.abs(country.trade.importsBillionsUsd - columnSum(next.bilateralTrade, id, order))).toBeLessThan(1e-6);
      gdpSum += country.economy.gdpBillionsUsd;
      weightedInflation += country.economy.gdpBillionsUsd * country.economy.inflationRate;
    }

    expect(Math.abs(exportsTotal - importsTotal)).toBeLessThan(1e-6);
    expect(Math.abs(next.global.worldGdpBillionsUsd - gdpSum)).toBeLessThan(1e-6);
    expect(Math.abs(next.global.worldTradeBillionsUsd - exportsTotal)).toBeLessThan(1e-6);
    expect(Math.abs(next.global.worldInflationWeighted - weightedInflation / gdpSum)).toBeLessThan(1e-6);
  });

  it("traza la tasa libre de riesgo por emisor de reserva y explica su cambio", () => {
    const world = createWorld();
    const { report } = stepWorld(world, {}, createRng("step-rfr-drivers"));
    const metric = report.global.globalRiskFreeRate;
    const reserveIds = world.countryOrder.filter(
      (id) => world.countries[id]?.fiscal.isReserveCurrency,
    );

    expect(reserveIds.length).toBeGreaterThan(0);
    const driverIds = metric.drivers.map((driver) => driver.id);
    for (const id of reserveIds) {
      expect(driverIds).toContain(id);
    }
    expect(driverIds.every((id) => reserveIds.includes(id))).toBe(true);

    const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
    expect(Math.abs(sum - (metric.value - metric.previous))).toBeLessThan(1e-6);
    expect(metric.value).toBeGreaterThanOrEqual(0);
    expect(metric.value).toBeLessThanOrEqual(1);
  });

  it("registra la decisión del jugador sin ejecutar la IA de ese país", () => {
    const world = createWorld();
    const { report } = stepWorld(
      world,
      { ARG: { centralBankRate: 0.25 } },
      createRng("step-player"),
    );

    expect(report.aiActions.ARG).toEqual({
      applied: false,
      decisions: { centralBankRate: 0.25 },
      reasons: ["Decisión del jugador"],
    });
    expect(report.aiActions.USA).toBeDefined();
  });

  it("formatea el año del informe con cuatro dígitos", () => {
    const earlyProfiles = profiles.map((profile) => ({ ...profile, startDate: "0001-01" }));
    const early = createInitialWorldState(earlyProfiles);
    const { report } = stepWorld(early, {}, createRng("step-year-padding"));

    expect(report.date).toBe("0001-01-S1");

    const regular = stepWorld(createWorld(), {}, createRng("step-year-regular"));
    expect(regular.report.date).toBe("2000-01-S1");
  });

  it("sólo dispara eventos históricos en modo historical_2022", () => {
    const sandbox = stepWorld(createWorld("sandbox"), {}, createRng("step-events-a"), {
      eventCatalog: HISTORICAL_CATALOG,
    });
    expect(sandbox.report.eventsTriggered).toEqual([]);

    const historical = stepWorld(
      createInitialWorldState(profiles, { mode: "historical_2022" }),
      {},
      createRng("step-events-b"),
      { eventCatalog: HISTORICAL_CATALOG },
    );
    expect(historical.report.eventsTriggered.map((event) => event.id)).toEqual(["TEST-2000-01"]);
    expect(historical.world.triggeredEvents).toHaveLength(1);
  });

  it("arrastra el shock sectorial de un evento al crecimiento del sector", () => {
    const baseline = createInitialWorldState(profiles, { mode: "historical_2022" });
    const withoutEvents = stepWorld(baseline, {}, createRng("step-shock"));
    const withEvents = stepWorld(baseline, {}, createRng("step-shock"), {
      eventCatalog: HISTORICAL_CATALOG,
    });

    const baselineIndustry = withoutEvents.report.countries.USA?.gdp.value ?? 0;
    const shockedIndustry = withEvents.report.countries.USA?.gdp.value ?? 0;
    expect(shockedIndustry).not.toBe(baselineIndustry);

    const shockedState = withEvents.world.countries.USA;
    const baselineState = withoutEvents.world.countries.USA;
    expect(shockedState).toBeDefined();
    expect(baselineState).toBeDefined();
    expect(shockedState?.sectorGdpBillions.industry ?? 0).toBeGreaterThan(
      baselineState?.sectorGdpBillions.industry ?? 0,
    );
  });

  it.each([0, 5, 1.5, Number.NaN])(
    "rechaza con RangeError un valor inválido de week (%s)",
    (invalidWeek) => {
      const world = createWorld();
      const invalidWorld = {
        ...world,
        week: invalidWeek as WorldState["week"],
      };

      expect(() => stepWorld(invalidWorld, {}, createRng("invalid-week"))).toThrow(
        RangeError,
      );
    },
  );
});

describe("runWorldSimulation", () => {
  it("es determinista con la misma semilla y distinto con otra", () => {
    const a = runWorldSimulation(profiles, { months: 24, seed: "determinism" });
    const b = runWorldSimulation(profiles, { months: 24, seed: "determinism" });
    const c = runWorldSimulation(profiles, { months: 24, seed: "otra-semilla" });

    expect(JSON.stringify(a.finalState)).toBe(JSON.stringify(b.finalState));
    expect(a.history).toEqual(b.history);
    expect(JSON.stringify(a.finalState)).not.toBe(JSON.stringify(c.finalState));
  });

  it("no muta la lista de perfiles de entrada", () => {
    const snapshot = structuredClone(profiles);
    runWorldSimulation(profiles, { months: 6, seed: "profiles-immutability" });
    expect(profiles).toEqual(snapshot);
  });

  it("devuelve el historial por tick y el último informe (48 semanas = 1 año)", () => {
    const result = runWorldSimulation(profiles, { months: 48, seed: "history" });

    expect(result.history.ticks).toHaveLength(49);
    expect(result.history.dates).toHaveLength(49);
    expect(result.history.dates[0]).toBe("2000-01-S1");
    expect(result.history.dates[48]).toBe("2001-01-S1");
    expect(result.lastReport?.date).toBe("2000-12-S4");
    expect(result.finalState.tick).toBe(48);
    expect(result.finalState.year).toBe(2001);
    expect(result.finalState.month).toBe(1);
    expect(result.finalState.week).toBe(1);
  });

  it("acepta cero meses y rechaza meses inválidos", () => {
    const empty = runWorldSimulation(profiles, { months: 0, seed: "empty" });
    expect(empty.finalState.tick).toBe(0);
    expect(empty.lastReport).toBeNull();
    expect(empty.history.ticks).toHaveLength(1);

    expect(() => runWorldSimulation(profiles, { months: -1, seed: "bad" })).toThrow(RangeError);
    expect(() => runWorldSimulation(profiles, { months: 1.5, seed: "bad" })).toThrow(RangeError);
  });

  it("inyecta las decisiones del jugador cada mes", () => {
    let calls = 0;
    const result = runWorldSimulation(profiles, {
      months: 6,
      seed: "player",
      playerCountryId: "ARG",
      playerPolicyProvider: (world, countryId) => {
        calls += 1;
        expect(countryId).toBe("ARG");
        expect(world.countries.ARG).toBeDefined();
        return { centralBankRate: 0.3 };
      },
    });

    expect(calls).toBe(6);
    expect(result.lastReport?.aiActions.ARG?.decisions).toEqual({ centralBankRate: 0.3 });
  });

  it("rechaza un país jugador desconocido o no jugable", () => {
    expect(() =>
      runWorldSimulation(profiles, { months: 1, seed: "x", playerCountryId: "XXX" }),
    ).toThrow(RangeError);
    expect(() =>
      runWorldSimulation(profiles, { months: 1, seed: "x", playerCountryId: "RDM" }),
    ).toThrow(RangeError);
  });

  it("simula 120 meses de 13 países en menos de 1000 ms", () => {
    const started = performance.now();
    const result = runWorldSimulation(profiles, { months: 120, seed: "performance" });
    const elapsed = performance.now() - started;

    expect(result.finalState.tick).toBe(120);
    expect(elapsed).toBeLessThan(1000);
    expectFiniteNumbers(result.finalState, "finalState");
  });
});

const SMALL_PROFILES: CountryProfile[] = [
  CountryProfileSchema.parse(USA),
  CountryProfileSchema.parse(RDM),
];

function smallWorld(
  playerCountryId = "USA",
  difficulty: WorldState["difficulty"] = "standard",
): WorldState {
  return createInitialWorldState(SMALL_PROFILES, { playerCountryId, difficulty });
}

function cloneWorld(world: WorldState): WorldState {
  return structuredClone(world);
}

function makePendingEvent(
  instanceId: string,
  eventId: string,
  countryId = "USA",
): PendingInteractiveEvent {
  return PendingInteractiveEventSchema.parse({
    instanceId,
    eventId,
    countryId,
    tick: 0,
    date: "2022-01",
    title: `Evento ${eventId}`,
    description: "Evento de prueba pendiente.",
    category: "politics",
    options: [
      {
        id: "accept",
        label: "Aceptar",
        description: "Acepta el evento.",
        tradeoffSummary: "Sin coste.",
        effects: {},
      },
    ],
  });
}

function corruptionCatalog(): DynamicEventCatalog {
  return DynamicEventCatalogSchema.parse({
    description: "Catálogo de prueba de escándalo",
    events: [
      {
        id: "legislative_corruption_scandal",
        title: "Escándalo de corrupción legislativa",
        description: "Escándalo activo.",
        category: "politics",
        triggerConditions: [],
        weeklyProbability: 1,
        cooldownWeeks: 0,
        requiresFlags: [LEGISLATIVE_CORRUPTION_FLAG],
        options: [
          {
            id: "accept",
            label: "Aceptar",
            description: "Acepta el evento.",
            tradeoffSummary: "Sin coste.",
            effects: {},
          },
          {
            id: "reject",
            label: "Rechazar",
            description: "Rechaza el evento.",
            tradeoffSummary: "Sin coste.",
            effects: {},
          },
        ],
      },
    ],
  });
}

describe("stepWorld: seguridad, journal y crisis", () => {
  it("integra seguridad y journal en la corrida oficial", () => {
    const world = createInitialWorldState(profiles, { playerCountryId: "USA" });
    const { world: next, report } = stepWorld(world, {}, createRng("step-security-journal"));

    const countryReport = report.countries.USA;
    const country = next.countries.USA;
    expect(countryReport?.securityIndex).toBeDefined();
    expect(country).toBeDefined();
    if (!countryReport?.securityIndex || !country) return;

    expect(countryReport.securityIndex.value).toBe(country.security.securityIndex);
    expectDriversExplain(countryReport.securityIndex, "USA.securityIndex");

    const withJournal = cloneWorld(world);
    const usa = withJournal.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.journalEntries = [
      {
        id: "test_journal",
        title: "Objetivo de prueba",
        description: "Se completa de inmediato.",
        category: "economy",
        targetConditions: [{ metric: "inflationRate", operator: ">=", threshold: -1 }],
        requiredWeeks: 1,
        status: "active",
        weeksMet: 0,
        progressPct: 0,
        rewardModifier: {
          id: "test_journal_reward",
          name: "Recompensa de prueba",
          description: "Modificador temporal de prueba.",
          severity: 0.1,
          effects: { stability: 1 },
          isRemovable: true,
        },
      },
    ];

    const journalStep = stepWorld(withJournal, {}, createRng("step-journal"));
    const journalCountry = journalStep.world.countries.USA;
    expect(journalCountry?.journalEntries[0]?.status).toBe("completed");
    expect(
      journalCountry?.structuralModifiers.some((modifier) => modifier.id === "test_journal_reward"),
    ).toBe(true);
    expect(journalStep.report.countries.USA?.newlyCompletedJournalIds).toContain("test_journal");
  });

  it("aplica los efectos de una crisis activa con trazabilidad en el informe", () => {
    const world = smallWorld();
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.fiscal.debtToGdpRatio = 2;
    usa.fiscal.debtBillionsUsd = usa.economy.gdpBillionsUsd * 2;
    usa.fiscal.bondYield10y = 0.2;
    usa.crises.debt = { status: "active", severityWeeks: 4 };

    const { world: next, report } = stepWorld(world, {}, createRng("step-crisis"));
    const countryReport = report.countries.USA;
    const country = next.countries.USA;
    expect(countryReport).toBeDefined();
    expect(country?.crises.debt.status).toBe("active");
    if (!countryReport || !country) return;

    expect(
      countryReport.investmentClimate.drivers.some((driver) => driver.id.startsWith("crisis_debt_")),
    ).toBe(true);
    expectDriversExplain(countryReport.investmentClimate, "USA.investmentClimate");
    expectDriversExplain(countryReport.socialStability, "USA.socialStability");
    expectDriversExplain(countryReport.governmentApproval, "USA.governmentApproval");
    expectDriversExplain(countryReport.bondYield10y, "USA.bondYield10y");
    expectDriversExplain(countryReport.exchangeRateIndex, "USA.exchangeRateIndex");
    expectDriversExplain(countryReport.gdp, "USA.gdp");
    expect(countryReport.gdp.value).toBeCloseTo(country.economy.gdpBillionsUsd, 9);
    expect(
      countryReport.gdp.drivers.some((driver) => driver.id === "crisis_debt_growth"),
    ).toBe(true);
    expect(countryReport.crisisAlerts?.some((alert) => alert.crisis === "debt")).toBe(true);

    for (const metric of [
      countryReport.gdp,
      countryReport.investmentClimate,
      countryReport.socialStability,
      countryReport.governmentApproval,
      countryReport.bondYield10y,
      countryReport.exchangeRateIndex,
    ]) {
      expectUniqueDriverIds(metric, "USA.metric");
    }

    const sectorSum = Object.values(country.sectorGdpBillions).reduce(
      (sum, value) => sum + value,
      0,
    );
    expect(sectorSum).toBeCloseTo(country.economy.gdpBillionsUsd, 9);
  });

  it("consolida el recorte de rango sin duplicar drivers ni separarse del país", () => {
    const world = smallWorld();
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.politics.governmentApproval = 1;
    usa.politics.socialStability = 1;
    usa.crises.social = { status: "active", severityWeeks: 4 };

    const { world: stepped, report } = stepWorld(world, {}, createRng("clamp-crisis"));
    const country = stepped.countries.USA;
    if (!country) throw new Error("USA ausente tras el tick");
    const countryReport = report.countries.USA;
    if (!countryReport) throw new Error("USA ausente en el informe");

    for (const metric of [
      countryReport.governmentApproval,
      countryReport.socialStability,
    ]) {
      expect(metric.value).toBeGreaterThanOrEqual(0);
      expect(metric.value).toBeLessThanOrEqual(100);
      expectUniqueDriverIds(metric, "USA.metric");
    }
    expect(countryReport.governmentApproval.value).toBeCloseTo(
      country.politics.governmentApproval,
      9,
    );
    expect(countryReport.socialStability.value).toBeCloseTo(
      country.politics.socialStability,
      9,
    );
  });

  it("recorre deuda: inactiva -> advertencia -> activa -> derrota sin inyectar semanas", () => {
    let world = smallWorld();
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.fiscal.debtToGdpRatio = 1.9;
    usa.fiscal.debtBillionsUsd = usa.economy.gdpBillionsUsd * 1.9;
    usa.fiscal.bondYield10y = 0.2;

    const decisions = {
      USA: {
        taxRates: { income: 0, corporate: 0, consumption: 0 },
        budgetPctGdp: {
          infrastructure: 0.85,
          education: 0.85,
          healthAndSocial: 0.85,
          researchAndDev: 0.85,
          defense: 0.85,
          adminAndJustice: 0.85,
        },
      },
    };

    let sawWarning = false;
    let sawActive = false;
    for (let tick = 0; tick < 45 && world.gameStatus.status === "playing"; tick += 1) {
      const step = stepWorld(world, decisions, createRng(`stress-debt-${tick}`));
      world = step.world;
      const status = world.countries.USA?.crises.debt.status;
      if (status === "warning") sawWarning = true;
      if (status === "active") sawActive = true;
    }

    expect(sawWarning).toBe(true);
    expect(sawActive).toBe(true);
    expect(world.gameStatus.status).toBe("defeat");
    expect(world.gameStatus.crisisType).toBe("debt");
    expect(world.gameStatus.tick).toBeGreaterThan(0);
    expect(world.gameStatus.reason).toMatch(/deuda/i);
  });

  it("recorre estallido social: inactiva -> advertencia -> activa -> derrota sin inyectar semanas", () => {
    let world = smallWorld();
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.politics.socialStability = 5;
    usa.politics.governmentApproval = 5;

    const decisions = {
      USA: {
        taxRates: { income: 0.7, corporate: 0.7, consumption: 0.7 },
        budgetPctGdp: {
          infrastructure: 0,
          education: 0,
          healthAndSocial: 0,
          researchAndDev: 0,
          defense: 0,
          adminAndJustice: 0,
        },
      },
    };

    let sawWarning = false;
    let sawActive = false;
    for (let tick = 0; tick < 45 && world.gameStatus.status === "playing"; tick += 1) {
      const step = stepWorld(world, decisions, createRng(`stress-social-${tick}`));
      world = step.world;
      const status = world.countries.USA?.crises.social.status;
      if (status === "warning") sawWarning = true;
      if (status === "active") sawActive = true;
    }

    expect(sawWarning).toBe(true);
    expect(sawActive).toBe(true);
    expect(world.gameStatus.status).toBe("defeat");
    expect(world.gameStatus.crisisType).toBe("social");
    expect(world.gameStatus.tick).toBeGreaterThan(0);
    expect(world.gameStatus.reason).toMatch(/social|Estallido/i);
  });

  it("modula la derrota según la dificultad", () => {
    const makeWorld = (difficulty: WorldState["difficulty"]): WorldState => {
      const world = smallWorld("USA", difficulty);
      const usa = world.countries.USA;
      if (!usa) throw new Error("USA ausente");
      usa.fiscal.debtToGdpRatio = 2;
      usa.fiscal.debtBillionsUsd = usa.economy.gdpBillionsUsd * 2;
      usa.fiscal.bondYield10y = 0.2;
      usa.crises.debt = { status: "active", severityWeeks: 12 };
      return world;
    };

    const hard = stepWorld(makeWorld("hard"), {}, createRng("step-defeat-hard"));
    expect(hard.world.gameStatus.status).toBe("defeat");

    const easy = stepWorld(makeWorld("easy"), {}, createRng("step-defeat-easy"));
    expect(easy.world.gameStatus.status).toBe("playing");
  });
});

describe("stepWorld: hito de diez años", () => {
  it("marca el hito en el tick 480 y permite continuar en sandbox", () => {
    const at480 = runWorldSimulation(SMALL_PROFILES, {
      months: 480,
      seed: "milestone",
      config: deterministicConfig(),
    });

    expect(at480.finalState.tick).toBe(480);
    expect(at480.finalState.gameStatus.status).toBe("milestone_reached");
    expect(at480.finalState.gameStatus.tick).toBe(480);

    const after = stepWorld(at480.finalState, {}, createRng("milestone-after"));
    expect(after.world.tick).toBe(481);
    expect(after.world.gameStatus.status).toBe("milestone_reached");
    expect(after.world.gameStatus.tick).toBe(480);
  });

  it("valida el país del jugador al inicializar y al avanzar", () => {
    expect(() => createInitialWorldState(SMALL_PROFILES, { playerCountryId: "XXX" })).toThrow(
      RangeError,
    );
    expect(() => createInitialWorldState(SMALL_PROFILES, { playerCountryId: "usa" })).toThrow(
      RangeError,
    );

    const world = smallWorld();
    expect(() =>
      stepWorld(world, {}, createRng("bad-player"), { playerCountryId: "XXX" }),
    ).toThrow(RangeError);
  });
});

describe("stepWorld: inmutabilidad y determinismo con condiciones de derrota", () => {
  it("no muta la entrada y es determinista", () => {
    const world = createInitialWorldState(profiles, { playerCountryId: "USA" });
    const snapshot = structuredClone(world);

    const first = stepWorld(world, {}, createRng("deterministic-defeat"));
    expect(world).toEqual(snapshot);

    const second = stepWorld(world, {}, createRng("deterministic-defeat"));
    expect(second).toEqual(first);
  });
});

describe("stepWorld: orquestación Fase 4 (gabinete, recursos y legislativo)", () => {
  it("es determinista con ministros IA delegados, leyes activas y políticas de recursos", () => {
    const world = smallWorld("USA");
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.economy.inflationRate = 0.18;
    const pool = createDefaultMinistersPool();
    const socialMinister = pool.find((minister) => minister.ministry === "infra_social");
    if (!socialMinister) throw new Error("Ministro social ausente");
    const decisions: WorldDecisions = {
      USA: {
        resourcePolicies: {
          electronics: { subsidyPctGdp: 0.015, regulatoryStance: "promote" },
          energy: { tariffRate: 0.08 },
        },
        cabinetActions: [
          { type: "appoint_minister", ministry: "infra_social", ministerId: socialMinister.id },
          { type: "set_mandate", ministry: "infra_social", mandate: "infrastructure_push" },
          { type: "set_delegated", ministry: "infra_social", delegated: true },
        ],
      },
    };
    const snapshot = structuredClone(world);
    const run = () => {
      let current = world;
      const rng = createRng("phase4-orchestration");
      for (let tick = 0; tick < 6; tick += 1) {
        current = stepWorld(
          current,
          tick === 0 ? decisions : { USA: {} },
          rng,
          { config: deterministicConfig() },
        ).world;
      }
      return current;
    };

    const first = run();
    const second = run();
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(world).toEqual(snapshot);
    expect(first.resources?.USA?.policies.electronics.subsidyPctGdp).toBe(0.015);
    expect(first.resources?.USA?.policies.electronics.regulatoryStance).toBe("promote");
    expect(first.resources?.USA?.policies.energy.tariffRate).toBe(0.08);
  });

  it("prioriza la decisión del jugador y deja actuar al ministro en otras palancas", () => {
    const world = smallWorld("USA");
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.economy.inflationRate = 0.2;
    usa.fiscal.budgetPctGdp.infrastructure = 0;
    const initialInfrastructureShare = usa.fiscal.budgetPctGdp.infrastructure;
    const pool = createDefaultMinistersPool();
    const centralBankMinister = pool.find((minister) => minister.ministry === "central_bank");
    const socialMinister = pool.find((minister) => minister.ministry === "infra_social");
    if (!centralBankMinister || !socialMinister) throw new Error("Ministros ausentes");

    const { world: next, report } = stepWorld(
      world,
      {
        USA: {
          centralBankRate: 0.25,
          cabinetActions: [
            {
              type: "appoint_minister",
              ministry: "central_bank",
              ministerId: centralBankMinister.id,
            },
            { type: "set_mandate", ministry: "central_bank", mandate: "anti_inflation" },
            { type: "set_delegated", ministry: "central_bank", delegated: true },
            {
              type: "appoint_minister",
              ministry: "infra_social",
              ministerId: socialMinister.id,
            },
            { type: "set_mandate", ministry: "infra_social", mandate: "infrastructure_push" },
            { type: "set_delegated", ministry: "infra_social", delegated: true },
          ],
        },
      },
      createRng("cabinet-priority"),
      { config: deterministicConfig() },
    );
    const nextUsa = next.countries.USA;
    if (!nextUsa) throw new Error("USA ausente tras el tick");

    expect(nextUsa.economy.centralBankRate).toBe(0.25);
    expect(report.aiActions.USA?.decisions.centralBankRate).toBe(0.25);
    expect(nextUsa.fiscal.budgetPctGdp.infrastructure).toBeGreaterThan(initialInfrastructureShare);
    const ministerMemos = next.inbox.filter(
      (message) => message.category === "minister" && message.id.startsWith("cabinet:USA:"),
    );
    expect(ministerMemos.some((message) => message.id.endsWith(":central_bank"))).toBe(false);
    expect(ministerMemos.some((message) => message.id.endsWith(":infra_social"))).toBe(true);
    expect(next.cabinet?.USA?.central_bank?.delegated).toBe(true);
    expect(next.cabinet?.USA?.central_bank?.lastActionTick).toBe(-1);
    expect(next.cabinet?.USA?.infra_social?.lastActionTick).toBe(0);
  });

  it("reserva el presupuesto del jugador antes de los incrementos de los ministros", () => {
    const world = smallWorld("USA");
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.fiscal.budgetPctGdp.infrastructure = 0;
    usa.fiscal.budgetPctGdp.education = 0.2;
    usa.fiscal.budgetPctGdp.healthAndSocial = 0;
    usa.fiscal.budgetPctGdp.researchAndDev = 0;
    usa.fiscal.budgetPctGdp.defense = 0;
    usa.fiscal.budgetPctGdp.adminAndJustice = 0;
    const pool = createDefaultMinistersPool();
    const socialMinister = pool.find((minister) => minister.ministry === "infra_social");
    if (!socialMinister) throw new Error("Ministro social ausente");

    const { world: next } = stepWorld(
      world,
      {
        USA: {
          budgetPctGdp: { education: 0.85 },
          cabinetActions: [
            {
              type: "appoint_minister",
              ministry: "infra_social",
              ministerId: socialMinister.id,
            },
            { type: "set_mandate", ministry: "infra_social", mandate: "infrastructure_push" },
            { type: "set_delegated", ministry: "infra_social", delegated: true },
          ],
        },
      },
      createRng("cabinet-player-budget-headroom"),
      { config: deterministicConfig() },
    );
    const nextUsa = next.countries.USA;
    if (!nextUsa) throw new Error("USA ausente tras el tick");
    expect(nextUsa.fiscal.budgetPctGdp.education).toBe(0.85);
    expect(nextUsa.fiscal.budgetPctGdp.infrastructure).toBe(0);
  });

  it("incluye en el informe las políticas de recursos aplicadas por el gabinete", () => {
    const world = smallWorld("USA");
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.trade.avgTariffRate = 0.6;
    const pool = createDefaultMinistersPool();
    const tradeMinister = pool.find((minister) => minister.ministry === "industry_trade");
    if (!tradeMinister) throw new Error("Ministro de comercio ausente");

    const { report } = stepWorld(
      world,
      {
        USA: {
          resourcePolicies: {
            minerals: { subsidyPctGdp: 0.004 },
          },
          cabinetActions: [
            {
              type: "appoint_minister",
              ministry: "industry_trade",
              ministerId: tradeMinister.id,
            },
            {
              type: "set_mandate",
              ministry: "industry_trade",
              mandate: "industrial_promotion",
            },
            { type: "set_delegated", ministry: "industry_trade", delegated: true },
          ],
        },
      },
      createRng("cabinet-resource-report"),
      { config: deterministicConfig() },
    );
    const decisions = report.aiActions.USA?.decisions;
    expect(decisions?.resourcePolicies?.minerals).toEqual({
      subsidyPctGdp: 0.004,
      regulatoryStance: "promote",
    });
    expect(decisions?.resourcePolicies?.materials?.subsidyPctGdp).toBeGreaterThan(0);
    expect(decisions?.resourcePolicies?.materials?.regulatoryStance).toBe("promote");
  });

  it("tramita una ley con legislativeActions hasta promulgarla en stepWorld", () => {
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament) throw new Error("Parlamento USA ausente");
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    parliament.hasUpperChamber = false;
    parliament.weeksUntilElection = 1000;
    parliament.factions = parliament.factions.map((faction) => ({
      ...faction,
      ideology: { ...law.ideologyTarget },
      inCoalition: true,
      loyalty: 100,
    }));

    let current = world;
    for (let tick = 0; tick < 60; tick += 1) {
      const decisions: WorldDecisions = {
        USA:
          tick === 0
            ? { legislativeActions: [{ type: "propose_law", lawId: law.id }] }
            : {},
      };
      current = stepWorld(current, decisions, createRng(`law-pass-${tick}`), {
        config: deterministicConfig(),
      }).world;
      if (current.parliament?.USA?.activeLaws[law.category] === law.id) break;
    }

    expect(current.parliament?.USA?.activeLaws[law.category]).toBe(law.id);
    expect(
      current.countries.USA?.structuralModifiers.some(
        (modifier) => modifier.id === `law:${law.category}`,
      ),
    ).toBe(true);
  });

  it("propaga escándalo legislativo a eventFlags e inbox tras sobornar", () => {
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament || parliament.factions.length === 0) {
      throw new Error("Parlamento USA ausente");
    }
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    const factionId = parliament.factions[0]!.id;
    const config = {
      ...structuredClone(ENGINE_CONFIG),
      stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
      legislation: { ...ENGINE_CONFIG.legislation, scandalWeeklyProbabilityScale: 1 },
    } as unknown as EngineConfig;
    const actions: NonNullable<WorldDecisions["USA"]>["legislativeActions"] = [
      { type: "propose_law", lawId: law.id },
      ...Array.from({ length: 10 }, () => ({
        type: "bribe_faction" as const,
        factionId,
      })),
    ];

    let current = world;
    const rng = createRng("scandal-seed");
    let sawFlag = false;
    let sawMessage = false;
    for (let tick = 0; tick < 30; tick += 1) {
      const decisions: WorldDecisions = {
        USA: tick === 0 ? { legislativeActions: actions } : {},
      };
      current = stepWorld(current, decisions, rng, { config }).world;
      if ((current.eventFlags.USA ?? []).includes(LEGISLATIVE_CORRUPTION_FLAG)) {
        sawFlag = true;
      }
      if (
        current.inbox.some(
          (message) =>
            message.category === "crisis" &&
            message.id.startsWith("legislative_corruption_scandal:") &&
            message.linkedEventId === undefined,
        )
      ) {
        sawMessage = true;
      }
      if (sawFlag && sawMessage) break;
    }

    expect(sawFlag).toBe(true);
    expect(sawMessage).toBe(true);
    expect(current.activeBill?.USA?.bribeCount).toBe(10);
  });

  it("ejecuta elecciones al llegar weeksUntilElection a cero", () => {
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament) throw new Error("Parlamento USA ausente");
    parliament.weeksUntilElection = 1;

    const { world: next } = stepWorld(world, { USA: {} }, createRng("elections-step"), {
      config: deterministicConfig(),
    });
    const nextParliament = next.parliament?.USA;
    if (!nextParliament) throw new Error("Parlamento USA ausente tras el tick");

    expect(nextParliament.weeksUntilElection).toBe(nextParliament.electionIntervalWeeks);
    expect(next.inbox.some((message) => message.id.startsWith("election:"))).toBe(true);
    const lowerSum = nextParliament.factions.reduce(
      (total, faction) => total + faction.lowerSeatsShare,
      0,
    );
    const upperSum = nextParliament.factions.reduce(
      (total, faction) => total + faction.upperSeatsShare,
      0,
    );
    expect(Math.abs(lowerSum - 1)).toBeLessThan(1e-6);
    expect(Math.abs(upperSum - 1)).toBeLessThan(1e-6);
  });

  it("separa el flag electoral del escándalo legislativo, lo consume al votar y penaliza la coalición", () => {
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament || parliament.factions.length === 0) {
      throw new Error("Parlamento USA ausente");
    }
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    const factionId = parliament.factions[0]!.id;
    const config = {
      ...structuredClone(ENGINE_CONFIG),
      stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
      legislation: { ...ENGINE_CONFIG.legislation, scandalWeeklyProbabilityScale: 1 },
    } as unknown as EngineConfig;
    const actions: NonNullable<WorldDecisions["USA"]>["legislativeActions"] = [
      { type: "propose_law", lawId: law.id },
      ...Array.from({ length: 10 }, () => ({
        type: "bribe_faction" as const,
        factionId,
      })),
    ];
    parliament.weeksUntilElection = 40;

    let current = world;
    const rng = createRng("scandal-seed");
    let erupted = false;
    for (let tick = 0; tick < 30; tick += 1) {
      const decisions: WorldDecisions = {
        USA: tick === 0 ? { legislativeActions: actions } : {},
      };
      current = stepWorld(current, decisions, rng, { config }).world;
      if ((current.eventFlags.USA ?? []).includes(LEGISLATIVE_CORRUPTION_FLAG)) {
        erupted = true;
        break;
      }
    }
    expect(erupted).toBe(true);
    expect(current.eventFlags.USA ?? []).toContain(LEGISLATIVE_CORRUPTION_ELECTION_FLAG);

    for (let tick = 0; tick < 2; tick += 1) {
      const weeksBefore = current.parliament?.USA?.weeksUntilElection;
      const result = stepWorld(current, { USA: {} }, rng, { config });
      current = result.world;
      expect((current.eventFlags.USA ?? []).includes(LEGISLATIVE_CORRUPTION_FLAG)).toBe(true);
      expect((current.eventFlags.USA ?? []).includes(LEGISLATIVE_CORRUPTION_ELECTION_FLAG)).toBe(
        true,
      );
      expect(
        result.world.inbox.some((message) => message.id.startsWith("election:")),
      ).toBe(false);
      expect(current.parliament?.USA?.weeksUntilElection).toBe((weeksBefore ?? 0) - 1);
    }

    const withFlag = cloneWorld(current);
    const withoutFlag = cloneWorld(current);
    withoutFlag.eventFlags.USA = (withoutFlag.eventFlags.USA ?? []).filter(
      (flag) => flag !== LEGISLATIVE_CORRUPTION_ELECTION_FLAG,
    );
    if (!withFlag.parliament?.USA || !withoutFlag.parliament?.USA) {
      throw new Error("Parlamento USA ausente en clones");
    }
    withFlag.parliament.USA.weeksUntilElection = 1;
    withoutFlag.parliament.USA.weeksUntilElection = 1;

    const flaggedResult = stepWorld(withFlag, { USA: {} }, createRng("scandal-election-penalty"), {
      config,
    });
    const unflaggedResult = stepWorld(
      withoutFlag,
      { USA: {} },
      createRng("scandal-election-penalty"),
      { config },
    );

    expect(
      (flaggedResult.world.eventFlags.USA ?? []).includes(LEGISLATIVE_CORRUPTION_ELECTION_FLAG),
    ).toBe(false);
    expect((flaggedResult.world.eventFlags.USA ?? []).includes(LEGISLATIVE_CORRUPTION_FLAG)).toBe(
      true,
    );
    expect(flaggedResult.world.parliament?.USA?.weeksUntilElection).toBe(
      flaggedResult.world.parliament?.USA?.electionIntervalWeeks,
    );
    expect(flaggedResult.world.inbox.some((message) => message.id.startsWith("election:"))).toBe(
      true,
    );
    const coalitionLowerShare = (state: WorldState): number =>
      (state.parliament?.USA?.factions ?? [])
        .filter((faction) => faction.inCoalition)
        .reduce((total, faction) => total + faction.lowerSeatsShare, 0);
    expect(coalitionLowerShare(flaggedResult.world)).toBeLessThan(
      coalitionLowerShare(unflaggedResult.world),
    );
  });

  it("incluye el rechazo parlamentario en el informe con la aprobación inicial del tick", () => {
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament) throw new Error("Parlamento USA ausente");
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    parliament.hasUpperChamber = false;
    parliament.weeksUntilElection = 1000;
    parliament.factions = parliament.factions.map((faction) => ({
      ...faction,
      ideology: {
        economic: -law.ideologyTarget.economic,
        institutional: -law.ideologyTarget.institutional,
      },
      inCoalition: false,
      loyalty: 0,
    }));
    world.activeBill = {
      USA: {
        lawId: law.id,
        category: law.category,
        stage: "lower_chamber",
        weeksInStage: law.baseWeeksPerStage - 1,
        supportBonus: 0,
        concessionsApplied: [],
        bribeCount: 0,
        scandalRisk: 0,
      },
    };
    const tickStartApproval = world.countries.USA?.politics.governmentApproval;
    if (tickStartApproval === undefined) throw new Error("USA ausente");

    const { world: next, report } = stepWorld(
      world,
      { USA: {} },
      createRng("rejected-trace"),
      { config: deterministicConfig() },
    );

    expect(next.activeBill?.USA).toBeUndefined();
    const approval = report.countries.USA?.governmentApproval;
    if (!approval) throw new Error("Métrica de aprobación ausente");
    expect(approval.previous).toBeCloseTo(tickStartApproval, 6);
    const rejectionDriver = approval.drivers.find((driver) => driver.id === "bill_rejected");
    expect(rejectionDriver).toBeDefined();
    expect(rejectionDriver?.delta).toBeCloseTo(-ENGINE_CONFIG.legislation.rejectionApprovalPenalty, 6);
    expectDriversExplain(approval, "USA.governmentApproval");
    expectUniqueDriverIds(approval, "USA.governmentApproval");
  });

  it("incluye el escándalo legislativo en aprobación y estabilidad con el valor inicial del tick", () => {
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament || parliament.factions.length === 0) {
      throw new Error("Parlamento USA ausente");
    }
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    const factionId = parliament.factions[0]!.id;
    const config = {
      ...structuredClone(ENGINE_CONFIG),
      stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
      legislation: { ...ENGINE_CONFIG.legislation, scandalWeeklyProbabilityScale: 1 },
    } as unknown as EngineConfig;
    const actions: NonNullable<WorldDecisions["USA"]>["legislativeActions"] = [
      { type: "propose_law", lawId: law.id },
      ...Array.from({ length: 10 }, () => ({
        type: "bribe_faction" as const,
        factionId,
      })),
    ];

    let current = world;
    const rng = createRng("scandal-seed");
    let erupted = false;
    for (let tick = 0; tick < 30; tick += 1) {
      const tickStartApproval = current.countries.USA?.politics.governmentApproval;
      const tickStartStability = current.countries.USA?.politics.socialStability;
      if (tickStartApproval === undefined || tickStartStability === undefined) {
        throw new Error("USA ausente");
      }
      const decisions: WorldDecisions = {
        USA: tick === 0 ? { legislativeActions: actions } : {},
      };
      const result = stepWorld(current, decisions, rng, { config });
      current = result.world;
      if ((current.eventFlags.USA ?? []).includes(LEGISLATIVE_CORRUPTION_FLAG)) {
        erupted = true;
        const usaReport = result.report.countries.USA;
        if (!usaReport) throw new Error("Informe USA ausente");
        const approval = usaReport.governmentApproval;
        const stability = usaReport.socialStability;
        expect(approval.previous).toBeCloseTo(tickStartApproval, 6);
        expect(approval.drivers.some((driver) => driver.id === LEGISLATIVE_CORRUPTION_FLAG)).toBe(
          true,
        );
        expectDriversExplain(approval, "USA.governmentApproval");
        expectUniqueDriverIds(approval, "USA.governmentApproval");
        expect(stability.previous).toBeCloseTo(tickStartStability, 6);
        expect(
          stability.drivers.some(
            (driver) => driver.id === `${LEGISLATIVE_CORRUPTION_FLAG}_stability`,
          ),
        ).toBe(true);
        expectDriversExplain(stability, "USA.socialStability");
        expectUniqueDriverIds(stability, "USA.socialStability");
        break;
      }
    }
    expect(erupted).toBe(true);
  });

  it("conserva el mensaje del evento pendiente al recortar el Buzón combinado", () => {
    const config = deterministicConfig();
    const world = smallWorld("USA");
    const usa = world.countries.USA;
    if (!usa) throw new Error("USA ausente");
    usa.economy.inflationRate = 0.18;
    usa.fiscal.budgetPctGdp.infrastructure = 0;
    const pending = makePendingEvent("legacy:pending", "legacy_event");
    const oldMessages: InboxMessage[] = Array.from({ length: 60 }, (_, index) => ({
      id: `old:${index}`,
      tick: 0,
      date: "2022-01-S1",
      category: "news",
      sender: "prensa_internacional",
      title: `Noticia ${index}`,
      body: `Cuerpo de la noticia ${index}`,
      severity: "info",
      read: true,
      ...(index === 0 ? { linkedEventId: pending.instanceId } : {}),
    }));
    world.inbox = oldMessages;
    world.pendingEvents = [pending];

    const pool = createDefaultMinistersPool();
    const centralBankMinister = pool.find((minister) => minister.ministry === "central_bank");
    const socialMinister = pool.find((minister) => minister.ministry === "infra_social");
    if (!centralBankMinister || !socialMinister) throw new Error("Ministros ausentes");
    const decisions: WorldDecisions = {
      USA: {
        cabinetActions: [
          {
            type: "appoint_minister",
            ministry: "central_bank",
            ministerId: centralBankMinister.id,
          },
          { type: "set_mandate", ministry: "central_bank", mandate: "anti_inflation" },
          { type: "set_delegated", ministry: "central_bank", delegated: true },
          {
            type: "appoint_minister",
            ministry: "infra_social",
            ministerId: socialMinister.id,
          },
          { type: "set_mandate", ministry: "infra_social", mandate: "infrastructure_push" },
          { type: "set_delegated", ministry: "infra_social", delegated: true },
        ],
      },
    };

    const stepped = stepWorld(world, decisions, createRng("pending-inbox"), { config });
    expect(stepped.world.inbox.some((message) => message.id === "old:0")).toBe(true);
    expect(stepped.world.inbox.some((message) => message.category === "minister")).toBe(true);
    expect(
      stepped.world.pendingEvents.some((event) => event.instanceId === pending.instanceId),
    ).toBe(true);

    const resolved = stepWorld(
      stepped.world,
      { USA: {} },
      createRng("pending-inbox-resolve"),
      { config, eventChoices: { [pending.instanceId]: "accept" } },
    );
    expect(
      resolved.world.pendingEvents.some((event) => event.instanceId === pending.instanceId),
    ).toBe(false);
    expect(resolved.world.inbox.some((message) => message.id === "old:0")).toBe(false);
  });

  it("no borra la elegibilidad del evento de escándalo si la cola está llena en semana electoral", () => {
    const config = deterministicConfig();
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament) throw new Error("Parlamento USA ausente");
    parliament.weeksUntilElection = 1;
    world.eventFlags = {
      ...world.eventFlags,
      USA: [LEGISLATIVE_CORRUPTION_FLAG, LEGISLATIVE_CORRUPTION_ELECTION_FLAG],
    };
    world.pendingEvents = [
      makePendingEvent("filler:1", "filler_one"),
      makePendingEvent("filler:2", "filler_two"),
      makePendingEvent("filler:3", "filler_three"),
    ];
    const dynamicEventCatalog = corruptionCatalog();

    const electionWeek = stepWorld(world, { USA: {} }, createRng("scandal-queue"), {
      config,
      dynamicEventCatalog,
    });
    expect(electionWeek.world.inbox.some((message) => message.id.startsWith("election:"))).toBe(
      true,
    );
    expect(
      electionWeek.world.pendingEvents.some(
        (pending) => pending.eventId === LEGISLATIVE_CORRUPTION_FLAG,
      ),
    ).toBe(false);
    expect(electionWeek.world.eventFlags.USA ?? []).toContain(LEGISLATIVE_CORRUPTION_FLAG);
    expect(electionWeek.world.eventFlags.USA ?? []).not.toContain(
      LEGISLATIVE_CORRUPTION_ELECTION_FLAG,
    );

    const cleared = cloneWorld(electionWeek.world);
    cleared.pendingEvents = [];
    const nextWeek = stepWorld(cleared, { USA: {} }, createRng("scandal-queue-next"), {
      config,
      dynamicEventCatalog,
    });
    expect(
      nextWeek.world.pendingEvents.some(
        (pending) => pending.eventId === LEGISLATIVE_CORRUPTION_FLAG,
      ),
    ).toBe(true);
    expect(nextWeek.world.eventFlags.USA ?? []).not.toContain(LEGISLATIVE_CORRUPTION_FLAG);
  });

  it("penaliza la elección si el escándalo estalla esa semana y no la siguiente", () => {
    const baseConfig = deterministicConfig();
    const scandalConfig = {
      ...baseConfig,
      legislation: {
        ...baseConfig.legislation,
        scandalWeeklyProbabilityScale: 1,
        scandalApprovalPenalty: 0,
        scandalStabilityPenalty: 0,
      },
      elections: { ...baseConfig.elections, noiseAmplitude: 0 },
    } as unknown as EngineConfig;
    const controlConfig = {
      ...scandalConfig,
      legislation: { ...scandalConfig.legislation, scandalWeeklyProbabilityScale: 0 },
    } as unknown as EngineConfig;

    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament || parliament.factions.length === 0) {
      throw new Error("Parlamento USA ausente");
    }
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    parliament.weeksUntilElection = 1;
    world.activeBill = {
      USA: {
        lawId: law.id,
        category: law.category,
        stage: "debate",
        weeksInStage: 0,
        supportBonus: 0,
        concessionsApplied: [],
        bribeCount: 0,
        scandalRisk: 1,
      },
    };
    const control = cloneWorld(world);
    const coalitionShare = (state: WorldState): number =>
      (state.parliament?.USA?.factions ?? [])
        .filter((faction) => faction.inCoalition)
        .reduce((total, faction) => total + faction.lowerSeatsShare, 0);

    const erupted = stepWorld(world, { USA: {} }, createRng("scandal-election"), {
      config: scandalConfig,
    });
    const unpenalized = stepWorld(control, { USA: {} }, createRng("scandal-election"), {
      config: controlConfig,
    });
    expect(coalitionShare(erupted.world)).toBeLessThan(coalitionShare(unpenalized.world));
    expect(erupted.world.eventFlags.USA ?? []).toContain(LEGISLATIVE_CORRUPTION_FLAG);
    expect(erupted.world.eventFlags.USA ?? []).not.toContain(
      LEGISLATIVE_CORRUPTION_ELECTION_FLAG,
    );

    const nextClean = cloneWorld(erupted.world);
    const nextPenalized = cloneWorld(erupted.world);
    const nextCleanParliament = nextClean.parliament?.USA;
    const nextPenalizedParliament = nextPenalized.parliament?.USA;
    if (!nextCleanParliament || !nextPenalizedParliament) {
      throw new Error("Parlamento USA ausente tras elecciones");
    }
    nextCleanParliament.weeksUntilElection = 1;
    nextPenalizedParliament.weeksUntilElection = 1;
    nextPenalized.eventFlags.USA = [
      ...(nextPenalized.eventFlags.USA ?? []),
      LEGISLATIVE_CORRUPTION_ELECTION_FLAG,
    ];
    const nextCleanResult = stepWorld(nextClean, { USA: {} }, createRng("scandal-next-election"), {
      config: scandalConfig,
    });
    const nextPenalizedResult = stepWorld(
      nextPenalized,
      { USA: {} },
      createRng("scandal-next-election"),
      { config: scandalConfig },
    );
    expect(coalitionShare(nextCleanResult.world)).toBeGreaterThan(
      coalitionShare(nextPenalizedResult.world),
    );
    expect(nextCleanResult.world.eventFlags.USA ?? []).not.toContain(
      LEGISLATIVE_CORRUPTION_ELECTION_FLAG,
    );
  });

  it("expira la concesión exactamente en su tick exclusivo y deja de aplicarla", () => {
    const config = deterministicConfig();
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    if (!parliament || parliament.factions.length === 0) {
      throw new Error("Parlamento USA ausente");
    }
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    parliament.weeksUntilElection = 1000;
    const factionId = parliament.factions[0]!.id;
    const modifierId = `concession:${factionId}`;
    const actions: NonNullable<WorldDecisions["USA"]>["legislativeActions"] = [
      { type: "propose_law", lawId: law.id },
      { type: "offer_concession", factionId },
    ];

    let current = world;
    for (let tick = 0; tick <= 24; tick += 1) {
      const decisions: WorldDecisions = {
        USA: tick === 0 ? { legislativeActions: actions } : {},
      };
      const result = stepWorld(current, decisions, createRng(`concession-expiry-${tick}`), {
        config,
      });
      current = result.world;
      const active = current.activeTemporaryModifiers.find(
        (modifier) => modifier.countryId === "USA" && modifier.modifierId === modifierId,
      );
      const structural =
        current.countries.USA?.structuralModifiers.some(
          (modifier) => modifier.id === modifierId,
        ) ?? false;
      const driverPresent =
        result.report.countries.USA?.socialStability.drivers.some(
          (driver) => driver.id === `structural_modifier:${modifierId}`,
        ) ?? false;
      if (tick < 24) {
        expect(active).toBeDefined();
        expect(active?.expiresTick).toBe(24);
        expect(structural).toBe(true);
        expect(driverPresent).toBe(true);
      } else {
        expect(active).toBeUndefined();
        expect(structural).toBe(false);
        expect(driverPresent).toBe(false);
      }
    }
  });

  it("reemplaza el temporizador previo al renovar una concesión", () => {
    const config = deterministicConfig();
    const world = smallWorld("USA");
    const parliament = world.parliament?.USA;
    const usa = world.countries.USA;
    if (!parliament || parliament.factions.length === 0 || !usa) {
      throw new Error("Parlamento USA ausente");
    }
    const catalog = createDefaultReformCatalog();
    const law = Object.values(catalog).find(
      (candidate) => parliament.activeLaws[candidate.category] !== candidate.id,
    );
    if (!law) throw new Error("No hay ley alternativa para la prueba");
    parliament.weeksUntilElection = 1000;
    const factionId = parliament.factions[0]!.id;
    const modifierId = `concession:${factionId}`;
    const previousModifier = {
      id: modifierId,
      name: "Concesión parlamentaria",
      description: "Compromiso previo.",
      severity: 1,
      effects: { stability: -1 },
      isRemovable: true,
    };
    const previousTimer: ActiveTemporaryModifier = {
      instanceId: `concession:USA:0:${factionId}`,
      countryId: "USA",
      modifierId,
      expiresTick: 10,
      modifier: previousModifier,
    };
    world.activeTemporaryModifiers = [previousTimer];
    usa.structuralModifiers = [...usa.structuralModifiers, previousModifier];

    const actions: NonNullable<WorldDecisions["USA"]>["legislativeActions"] = [
      { type: "propose_law", lawId: law.id },
      { type: "offer_concession", factionId },
    ];
    const { world: next } = stepWorld(
      world,
      { USA: { legislativeActions: actions } },
      createRng("concession-renew"),
      { config },
    );
    const timers = next.activeTemporaryModifiers.filter(
      (modifier) => modifier.countryId === "USA" && modifier.modifierId === modifierId,
    );
    expect(timers).toHaveLength(1);
    expect(timers[0]?.expiresTick).toBe(24);
    const structural =
      next.countries.USA?.structuralModifiers.filter((modifier) => modifier.id === modifierId) ??
      [];
    expect(structural).toHaveLength(1);
  });

  it("valida acciones malformadas antes de consumir el RNG", () => {
    const world = smallWorld("USA");
    const rng = createRng("invalid-actions-rng");
    expect(() =>
      stepWorld(world, { USA: { cabinetActions: [null as never] } }, rng),
    ).toThrow(RangeError);
    expect(() =>
      stepWorld(
        world,
        { USA: { legislativeActions: [{ type: "bribe_faction" } as never] } },
        rng,
      ),
    ).toThrow(RangeError);
    const afterInvalid = stepWorld(world, {}, rng);
    const reference = stepWorld(world, {}, createRng("invalid-actions-rng"));
    expect(afterInvalid.world).toEqual(reference.world);
  });

  it("simula 120 semanas con los sistemas de Fase 4", () => {
    const world = smallWorld("USA");
    const pool = createDefaultMinistersPool();
    const financeMinister = pool.find((minister) => minister.ministry === "finance");
    if (!financeMinister) throw new Error("Ministro de finanzas ausente");
    const config = deterministicConfig();
    let current = world;
    const decisions: WorldDecisions = {
      USA: {
        cabinetActions: [
          { type: "appoint_minister", ministry: "finance", ministerId: financeMinister.id },
          { type: "set_delegated", ministry: "finance", delegated: true },
        ],
      },
    };
    const rng = createRng("phase4-performance");
    for (let tick = 0; tick < 120; tick += 1) {
      current = stepWorld(current, tick === 0 ? decisions : { USA: {} }, rng, {
        config,
      }).world;
    }

    expect(current.tick).toBe(120);
    expectFiniteNumbers(current, "current");
  });
});
