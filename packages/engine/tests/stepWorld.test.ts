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
import type { BilateralTradeMatrix, WorldState } from "../src/schema/worldState";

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
      id: "TEST-2022-01",
      date: "2022-01",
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
    expect(report.date).toBe("2022-01-S1");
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
    expect(regular.report.date).toBe("2022-01-S1");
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
    expect(historical.report.eventsTriggered.map((event) => event.id)).toEqual(["TEST-2022-01"]);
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
    expect(result.history.dates[0]).toBe("2022-01-S1");
    expect(result.history.dates[48]).toBe("2023-01-S1");
    expect(result.lastReport?.date).toBe("2022-12-S4");
    expect(result.finalState.tick).toBe(48);
    expect(result.finalState.year).toBe(2023);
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

  it("simula 120 meses de 13 países en menos de 600 ms", () => {
    const started = performance.now();
    const result = runWorldSimulation(profiles, { months: 120, seed: "performance" });
    const elapsed = performance.now() - started;

    expect(result.finalState.tick).toBe(120);
    expect(elapsed).toBeLessThan(600);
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
