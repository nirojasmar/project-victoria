import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import {
  CABINET_MANDATES,
  CABINET_MANDATE_CATALOG,
  DEFAULT_MANDATE_BY_MINISTRY,
  ENGINE_CONFIG,
  InboxMessageSchema,
  MINISTRY_IDS,
  MinisterSchema,
  CabinetStateSchema,
  CountryProfileSchema,
  POLICY_LIMITS,
  RESOURCE_IDS,
  applyCabinetAction,
  createDefaultCabinetFromPool,
  createDefaultMinistersPool,
  createInitialWorldState,
  findMandateDefinition,
  getMandatesForMinistry,
  isValidMandateForMinistry,
  stepCabinet,
  type CabinetAction,
  type CabinetState,
  type CabinetStepResult,
  type CountryProfile,
  type Minister,
  type MinistryId,
  type WorldState,
} from "../src/index";

const colProfile: CountryProfile = CountryProfileSchema.parse(COL);
const rdmProfile: CountryProfile = CountryProfileSchema.parse(RDM);
const config = ENGINE_CONFIG;
const pool = createDefaultMinistersPool();

function ministerById(id: string): Minister {
  const found = pool.find((minister) => minister.id === id);
  if (!found) throw new Error(`Ministro de prueba inexistente: ${id}`);
  return found;
}

function makeWorld(): WorldState {
  return createInitialWorldState([colProfile, rdmProfile], {
    playerCountryId: "COL",
  });
}

function cloneWorld(world: WorldState): WorldState {
  return JSON.parse(JSON.stringify(world)) as WorldState;
}

function singleCabinet(
  ministry: MinistryId,
  minister: Minister,
  mandate: string,
  delegated: boolean,
): CabinetState {
  return CabinetStateSchema.parse({
    [ministry]: { minister, mandate, delegated, lastActionTick: -1 },
  });
}

function cabinetFor(
  ministry: MinistryId,
  ministerId: string,
  mandate: string,
  delegated: boolean,
): CabinetState {
  let result = applyCabinetAction(
    {},
    { type: "appoint_minister", ministry, ministerId },
  );
  if (!result.applied) throw new Error(result.reason ?? "appoint falló");
  result = applyCabinetAction(result.cabinet, {
    type: "set_mandate",
    ministry,
    mandate,
  });
  if (!result.applied) throw new Error(result.reason ?? "set_mandate falló");
  result = applyCabinetAction(result.cabinet, {
    type: "set_delegated",
    ministry,
    delegated,
  });
  if (!result.applied) throw new Error(result.reason ?? "set_delegated falló");
  return result.cabinet;
}

function withCabinet(
  world: WorldState,
  cabinet: CabinetState,
  countryId = "COL",
): WorldState {
  return {
    ...world,
    cabinet: { ...(world.cabinet ?? {}), [countryId]: cabinet },
  };
}

function advanceWorld(
  world: WorldState,
  result: CabinetStepResult,
  tick: number,
): WorldState {
  return {
    ...world,
    tick,
    cabinet: { ...(world.cabinet ?? {}), COL: result.cabinet },
    countries: { ...world.countries, COL: result.country },
    ...(result.resources
      ? { resources: { ...(world.resources ?? {}), COL: result.resources } }
      : {}),
  };
}

function makeScenarioWorld(): WorldState {
  const world = makeWorld();
  const col = world.countries.COL;
  if (!col) throw new Error("Falta COL en el mundo de prueba");
  col.economy.inflationRate = 0.08;
  col.economy.centralBankRate = 0.02;
  col.lastFiscalBalanceBillions =
    -(0.04 * col.economy.gdpBillionsUsd) / config.time.ticksPerYear;
  col.politics.socialStability = 40;
  col.security.securityIndex = 55;
  col.security.internalConflictSeverity = 0.2;
  const resources = world.resources?.COL;
  if (resources) {
    for (const resourceId of RESOURCE_IDS) {
      resources.states[resourceId].inputShortage = 0;
    }
  }
  return world;
}

function assertAllDecisionNumbersFinite(result: CabinetStepResult): void {
  const values: number[] = [];
  for (const action of result.actions) {
    for (const value of Object.values(action.decisions.taxRates ?? {})) {
      if (value !== undefined) values.push(value);
    }
    for (const value of Object.values(action.decisions.budgetPctGdp ?? {})) {
      if (value !== undefined) values.push(value);
    }
    if (action.decisions.centralBankRate !== undefined) {
      values.push(action.decisions.centralBankRate);
    }
    if (action.decisions.avgTariffRate !== undefined) {
      values.push(action.decisions.avgTariffRate);
    }
    if (action.resourcePolicies) {
      for (const resourceId of RESOURCE_IDS) {
        const policy = action.resourcePolicies[resourceId];
        values.push(policy.subsidyPctGdp, policy.tariffRate);
      }
    }
  }
  for (const value of values) expect(Number.isFinite(value)).toBe(true);
}

describe("Fase 4 — gabinete y ministros IA", () => {
  it("expone un catálogo tipado de 3 mandatos por cartera con palancas exclusivas", () => {
    expect(CABINET_MANDATE_CATALOG).toBe(CABINET_MANDATES);
    expect(MINISTRY_IDS).toHaveLength(5);
    for (const ministry of MINISTRY_IDS) {
      const mandates = getMandatesForMinistry(ministry);
      expect(mandates).toHaveLength(3);
      expect(new Set(mandates.map((mandate) => mandate.id)).size).toBe(3);
      for (const mandate of mandates) {
        expect(mandate.ministry).toBe(ministry);
        expect(mandate.title.length).toBeGreaterThan(0);
        expect(mandate.description.length).toBeGreaterThan(0);
        expect(mandate.levers.length).toBeGreaterThan(0);
        expect(isValidMandateForMinistry(ministry, mandate.id)).toBe(true);
        expect(findMandateDefinition(ministry, mandate.id)?.id).toBe(mandate.id);
      }
      expect(
        isValidMandateForMinistry(ministry, DEFAULT_MANDATE_BY_MINISTRY[ministry]),
      ).toBe(true);
      expect(isValidMandateForMinistry(ministry, "mandato_inexistente")).toBe(false);
    }
  });

  it("inicializa pool y gabinete por defecto validados con Zod", () => {
    expect(pool).toHaveLength(15);
    expect(new Set(pool.map((minister) => minister.id)).size).toBe(15);
    const cabinet = createDefaultCabinetFromPool();
    for (const ministry of MINISTRY_IDS) {
      const slot = cabinet[ministry];
      expect(slot).toBeDefined();
      expect(slot?.minister.ministry).toBe(ministry);
      expect(slot?.mandate).toBe(DEFAULT_MANDATE_BY_MINISTRY[ministry]);
      expect(slot?.delegated).toBe(false);
      expect(slot?.lastActionTick).toBe(-1);
    }
    expect(() => createDefaultMinistersPool([{ id: "invalido" }])).toThrow();
  });

  it("applyCabinetAction designa, cambia mandato y delegación con rechazo seguro", () => {
    const appointed = applyCabinetAction(
      {},
      { type: "appoint_minister", ministry: "finance", ministerId: "min_fin_1" },
    );
    expect(appointed.applied).toBe(true);
    expect(appointed.cabinet.finance?.minister.id).toBe("min_fin_1");
    expect(appointed.cabinet.finance?.mandate).toBe("balanced_budget");
    expect(appointed.cabinet.finance?.delegated).toBe(false);
    expect(appointed.cabinet.finance?.lastActionTick).toBe(-1);

    const before = JSON.stringify(appointed.cabinet);
    const wrongMinistry = applyCabinetAction(appointed.cabinet, {
      type: "appoint_minister",
      ministry: "finance",
      ministerId: "min_cb_1",
    });
    expect(wrongMinistry.applied).toBe(false);
    expect(wrongMinistry.reason).toMatch(/pertenece/i);
    expect(JSON.stringify(wrongMinistry.cabinet)).toBe(before);

    const missing = applyCabinetAction(appointed.cabinet, {
      type: "appoint_minister",
      ministry: "finance",
      ministerId: "min_inexistente",
    });
    expect(missing.applied).toBe(false);

    const invalidMinistry = applyCabinetAction(appointed.cabinet, {
      type: "set_delegated",
      ministry: "hacienda" as unknown as MinistryId,
      delegated: true,
    });
    expect(invalidMinistry.applied).toBe(false);
    expect(JSON.stringify(invalidMinistry.cabinet)).toBe(before);

    const invalidPool = applyCabinetAction(
      appointed.cabinet,
      { type: "appoint_minister", ministry: "finance", ministerId: "min_fin_2" },
      { pool: [{ id: "roto" }] as unknown as readonly Minister[] },
    );
    expect(invalidPool.applied).toBe(false);

    const changedMandate = applyCabinetAction(appointed.cabinet, {
      type: "set_mandate",
      ministry: "finance",
      mandate: "austerity",
    });
    expect(changedMandate.applied).toBe(true);
    expect(changedMandate.cabinet.finance?.mandate).toBe("austerity");
    expect(changedMandate.cabinet.finance?.minister.id).toBe("min_fin_1");

    const badMandate = applyCabinetAction(changedMandate.cabinet, {
      type: "set_mandate",
      ministry: "finance",
      mandate: "anti_inflation",
    });
    expect(badMandate.applied).toBe(false);
    expect(JSON.stringify(badMandate.cabinet)).toBe(
      JSON.stringify(changedMandate.cabinet),
    );

    const vacantMandate = applyCabinetAction(
      {},
      { type: "set_mandate", ministry: "central_bank", mandate: "anti_inflation" },
    );
    expect(vacantMandate.applied).toBe(false);

    const delegated = applyCabinetAction(changedMandate.cabinet, {
      type: "set_delegated",
      ministry: "finance",
      delegated: true,
    });
    expect(delegated.applied).toBe(true);
    expect(delegated.cabinet.finance?.delegated).toBe(true);

    const badDelegated = applyCabinetAction(delegated.cabinet, {
      type: "set_delegated",
      ministry: "finance",
      delegated: "si" as unknown as boolean,
    });
    expect(badDelegated.applied).toBe(false);
    expect(JSON.stringify(badDelegated.cabinet)).toBe(JSON.stringify(delegated.cabinet));

    const vacantDelegated = applyCabinetAction(
      {},
      { type: "set_delegated", ministry: "industry_trade", delegated: true },
    );
    expect(vacantDelegated.applied).toBe(false);

    const preserved = CabinetStateSchema.parse({
      finance: {
        minister: ministerById("min_fin_1"),
        mandate: "austerity",
        delegated: true,
        lastActionTick: 7,
      },
    });
    const replacement = applyCabinetAction(preserved, {
      type: "appoint_minister",
      ministry: "finance",
      ministerId: "min_fin_2",
    });
    expect(replacement.applied).toBe(true);
    expect(replacement.cabinet.finance?.minister.id).toBe("min_fin_2");
    expect(replacement.cabinet.finance?.mandate).toBe("austerity");
    expect(replacement.cabinet.finance?.delegated).toBe(true);
    expect(replacement.cabinet.finance?.lastActionTick).toBe(7);
    expect(preserved.finance?.minister.id).toBe("min_fin_1");

    const invalidAction = applyCabinetAction(
      appointed.cabinet,
      { type: "accion_desconocida", ministry: "finance" } as unknown as CabinetAction,
    );
    expect(invalidAction.applied).toBe(false);
  });

  it("calcula pasivos del gabinete completo con métricas trazables por ministro", () => {
    const cabinet = CabinetStateSchema.parse({
      finance: {
        minister: ministerById("min_fin_1"),
        mandate: "balanced_budget",
        delegated: false,
        lastActionTick: -1,
      },
      central_bank: {
        minister: ministerById("min_cb_1"),
        mandate: "balanced_monetary",
        delegated: false,
        lastActionTick: -1,
      },
    });
    const world = withCabinet(makeWorld(), cabinet);
    const result = stepCabinet(world, "COL", config);
    const passives = result.cabinetPassives;

    expect(passives.averageIntegrity.value).toBeCloseTo((74 + 82) / 2, 6);
    expect(passives.averageCompetence.value).toBeCloseTo((82 + 88) / 2, 6);
    expect(passives.ideology.economic.value).toBeCloseTo((0.15 + 0.3) / 2, 6);
    expect(passives.ideology.institutional.value).toBeCloseTo((0.2 + 0.25) / 2, 6);
    expect(passives.averageIntegrity.previous).toBe(config.cabinet.passives.neutralIntegrity);
    expect(passives.averageIntegrity.drivers.map((driver) => driver.id).sort()).toEqual([
      "integrity:min_cb_1",
      "integrity:min_fin_1",
    ]);
    expect(passives.averageCompetence.drivers.map((driver) => driver.id).sort()).toEqual([
      "competence:min_cb_1",
      "competence:min_fin_1",
    ]);
    const driverSum =
      passives.averageIntegrity.previous +
      passives.averageIntegrity.drivers.reduce((sum, driver) => sum + driver.delta, 0);
    expect(driverSum).toBeCloseTo(passives.averageIntegrity.value, 6);

    const emptyResult = stepCabinet(withCabinet(makeWorld(), {}), "COL", config);
    expect(emptyResult.cabinetPassives.averageIntegrity.value).toBe(50);
    expect(emptyResult.cabinetPassives.averageCompetence.value).toBe(50);
    expect(emptyResult.cabinetPassives.ideology.economic.value).toBe(0);
    expect(emptyResult.cabinetPassives.ideology.institutional.value).toBe(0);
    expect(emptyResult.cabinetPassives.averageIntegrity.drivers).toEqual([]);
  });

  it("banco central con anti_inflation sube la tasa bajo inflación alta sin tocar otros lever y emite memo válido", () => {
    const baseWorld = makeWorld();
    const col = baseWorld.countries.COL;
    if (!col) throw new Error("Falta COL");
    col.economy.inflationRate = 0.45;
    col.economy.centralBankRate = 0.05;
    const cabinet = cabinetFor(
      "central_bank",
      "min_cb_1",
      "anti_inflation",
      true,
    );
    const world = withCabinet(baseWorld, cabinet);
    const snapshot = JSON.stringify(world);
    const before = cloneWorld(world);
    const beforeCol = before.countries.COL;
    if (!beforeCol) throw new Error("Falta COL antes");

    const result = stepCabinet(world, "COL", config);
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]?.ministry).toBe("central_bank");
    expect(result.actions[0]?.emergency).toBe(true);
    expect(Object.keys(result.actions[0]?.decisions ?? {})).toEqual(["centralBankRate"]);
    expect(result.country.economy.centralBankRate).toBeGreaterThan(0.05);
    expect(result.country.economy.centralBankRate).toBeLessThanOrEqual(
      POLICY_LIMITS.centralBankRateMax,
    );
    expect(result.country.fiscal.taxRates).toEqual(beforeCol.fiscal.taxRates);
    expect(result.country.fiscal.budgetPctGdp).toEqual(beforeCol.fiscal.budgetPctGdp);
    expect(result.country.fiscal.budgetPctGdp.defense).toBe(
      beforeCol.fiscal.budgetPctGdp.defense,
    );
    expect(result.country.trade.avgTariffRate).toBe(beforeCol.trade.avgTariffRate);
    expect(result.resourcePolicies).toBeUndefined();
    expect(result.resources).toBeUndefined();
    expect(result.cabinet.central_bank?.lastActionTick).toBe(world.tick);
    expect(result.decisions).toEqual({
      centralBankRate: result.country.economy.centralBankRate,
    });

    expect(result.messages).toHaveLength(1);
    const memo = InboxMessageSchema.parse(result.messages[0]);
    expect(memo.category).toBe("minister");
    expect(memo.tick).toBe(world.tick);
    expect(memo.id).toBe(result.actions[0]?.memoId);
    expect(memo.read).toBe(false);
    expect(memo.severity).toBe("warning");

    expect(JSON.stringify(world)).toBe(snapshot);
  });

  it("ministro no delegado o cartera vacante nunca altera palancas del jugador", () => {
    for (const mode of ["not_delegated", "vacant"] as const) {
      const baseWorld = makeWorld();
      const col = baseWorld.countries.COL;
      if (!col) throw new Error("Falta COL");
      col.economy.inflationRate = 0.45;
      col.economy.centralBankRate = 0.05;
      const cabinet =
        mode === "not_delegated"
          ? singleCabinet(
              "central_bank",
              ministerById("min_cb_1"),
              "anti_inflation",
              false,
            )
          : {};
      const world = withCabinet(baseWorld, cabinet);
      const before = JSON.stringify(world);
      const result = stepCabinet(world, "COL", config);
      expect(result.actions).toEqual([]);
      expect(result.messages).toEqual([]);
      expect(result.decisions).toEqual({});
      expect(result.country.economy.centralBankRate).toBe(0.05);
      expect(result.country.fiscal).toEqual(col.fiscal);
      expect(result.country.trade).toEqual(col.trade);
      expect(result.cabinet.central_bank?.lastActionTick ?? -1).toBe(-1);
      expect(JSON.stringify(world)).toBe(before);
    }
  });

  it("cada una de las 5 carteras respeta exclusividad de palancas y emite memo", () => {
    interface Case {
      ministry: MinistryId;
      ministerId: string;
      mandate: string;
      decisionKey: string;
      budgetKeys?: readonly string[];
      expectResourcePolicies?: boolean;
    }
    const cases: Case[] = [
      {
        ministry: "finance",
        ministerId: "min_fin_1",
        mandate: "austerity",
        decisionKey: "taxRates",
      },
      {
        ministry: "central_bank",
        ministerId: "min_cb_1",
        mandate: "anti_inflation",
        decisionKey: "centralBankRate",
      },
      {
        ministry: "industry_trade",
        ministerId: "min_trade_1",
        mandate: "strategic_protection",
        decisionKey: "avgTariffRate",
        expectResourcePolicies: true,
      },
      {
        ministry: "infra_social",
        ministerId: "min_infra_1",
        mandate: "social_welfare",
        decisionKey: "budgetPctGdp",
        budgetKeys: ["education", "healthAndSocial"],
      },
      {
        ministry: "security_defense",
        ministerId: "min_sec_1",
        mandate: "defense_deterrence",
        decisionKey: "budgetPctGdp",
        budgetKeys: ["defense"],
      },
    ];

    for (const entry of cases) {
      const base = makeScenarioWorld();
      const beforeCol = cloneWorld(base).countries.COL;
      const beforeResources = cloneWorld(base).resources?.COL;
      if (!beforeCol) throw new Error("Falta COL");
      const cabinet = cabinetFor(
        entry.ministry,
        entry.ministerId,
        entry.mandate,
        true,
      );
      const world = withCabinet(base, cabinet);
      const snapshot = JSON.stringify(world);
      const result = stepCabinet(world, "COL", config);

      expect(result.actions).toHaveLength(1);
      const action = result.actions[0];
      expect(action?.ministry).toBe(entry.ministry);
      expect(action?.emergency).toBe(false);
      expect(Object.keys(action?.decisions ?? {})).toEqual([entry.decisionKey]);

      if (entry.ministry === "finance") {
        expect(result.country.fiscal.taxRates).not.toEqual(beforeCol.fiscal.taxRates);
        expect(result.country).toEqual({
          ...beforeCol,
          fiscal: { ...beforeCol.fiscal, taxRates: result.country.fiscal.taxRates },
        });
        expect(result.resourcePolicies).toBeUndefined();
        expect(result.resources).toBeUndefined();
      } else if (entry.ministry === "central_bank") {
        expect(result.country.economy.centralBankRate).not.toBe(
          beforeCol.economy.centralBankRate,
        );
        expect(result.country).toEqual({
          ...beforeCol,
          economy: {
            ...beforeCol.economy,
            centralBankRate: result.country.economy.centralBankRate,
          },
        });
        expect(result.resourcePolicies).toBeUndefined();
        expect(result.resources).toBeUndefined();
      } else if (entry.ministry === "industry_trade") {
        expect(result.country.trade.avgTariffRate).not.toBe(
          beforeCol.trade.avgTariffRate,
        );
        expect(result.country).toEqual({
          ...beforeCol,
          trade: {
            ...beforeCol.trade,
            avgTariffRate: result.country.trade.avgTariffRate,
          },
        });
        expect(result.resourcePolicies).toBeDefined();
        expect(result.resources).toBeDefined();
        expect(result.resources?.policies).toEqual(result.resourcePolicies);
        expect(result.resources?.endowments).toEqual(beforeResources?.endowments);
        expect(result.resources?.states).toEqual(beforeResources?.states);
      } else {
        const budgetKeys = Object.keys(
          action?.decisions.budgetPctGdp ?? {},
        ).sort();
        expect(budgetKeys).toEqual([...(entry.budgetKeys ?? [])].sort());
        expect(result.country.fiscal.budgetPctGdp).not.toEqual(
          beforeCol.fiscal.budgetPctGdp,
        );
        expect(result.country).toEqual({
          ...beforeCol,
          fiscal: {
            ...beforeCol.fiscal,
            budgetPctGdp: result.country.fiscal.budgetPctGdp,
          },
        });
        if (entry.ministry === "infra_social") {
          expect(result.country.fiscal.budgetPctGdp.defense).toBe(
            beforeCol.fiscal.budgetPctGdp.defense,
          );
          expect(result.country.fiscal.budgetPctGdp.adminAndJustice).toBe(
            beforeCol.fiscal.budgetPctGdp.adminAndJustice,
          );
        } else {
          expect(result.country.fiscal.budgetPctGdp.infrastructure).toBe(
            beforeCol.fiscal.budgetPctGdp.infrastructure,
          );
          expect(result.country.fiscal.budgetPctGdp.adminAndJustice).toBe(
            beforeCol.fiscal.budgetPctGdp.adminAndJustice,
          );
        }
        expect(result.resources).toBeUndefined();
      }

      expect(result.cabinet[entry.ministry]?.lastActionTick).toBe(world.tick);
      expect(result.messages).toHaveLength(1);
      const memo = InboxMessageSchema.parse(result.messages[0]);
      expect(memo.category).toBe("minister");
      expect(memo.id).toBe(action?.memoId);
      expect(memo.severity).toBe("info");
      assertAllDecisionNumbersFinite(result);
      expect(JSON.stringify(world)).toBe(snapshot);
    }
  });

  it("respeta cadencia de 4 semanas en las 5 carteras y solo la adelanta una emergencia real", () => {
    interface CadenceCase {
      ministry: MinistryId;
      ministerId: string;
      mandate: string;
    }
    const cases: CadenceCase[] = [
      { ministry: "finance", ministerId: "min_fin_1", mandate: "austerity" },
      {
        ministry: "central_bank",
        ministerId: "min_cb_1",
        mandate: "anti_inflation",
      },
      {
        ministry: "industry_trade",
        ministerId: "min_trade_1",
        mandate: "strategic_protection",
      },
      {
        ministry: "infra_social",
        ministerId: "min_infra_1",
        mandate: "social_welfare",
      },
      {
        ministry: "security_defense",
        ministerId: "min_sec_1",
        mandate: "defense_deterrence",
      },
    ];

    for (const entry of cases) {
      const world0 = withCabinet(
        makeScenarioWorld(),
        cabinetFor(entry.ministry, entry.ministerId, entry.mandate, true),
      );
      const first = stepCabinet(world0, "COL", config);
      expect(first.actions).toHaveLength(1);
      expect(first.cabinet[entry.ministry]?.lastActionTick).toBe(0);
      let currentWorld = world0;
      let currentResult = first;

      for (let tick = 1; tick < 4; tick += 1) {
        currentWorld = advanceWorld(currentWorld, currentResult, tick);
        const idle = stepCabinet(currentWorld, "COL", config);
        expect(idle.actions).toHaveLength(0);
        expect(idle.messages).toHaveLength(0);
        expect(idle.decisions).toEqual({});
        expect(idle.cabinet[entry.ministry]?.lastActionTick).toBe(0);
        currentResult = idle;
      }

      currentWorld = advanceWorld(currentWorld, currentResult, 4);
      const atFour = stepCabinet(currentWorld, "COL", config);
      expect(atFour.actions).toHaveLength(1);
      expect(atFour.cabinet[entry.ministry]?.lastActionTick).toBe(4);
    }

    const base = withCabinet(
      makeScenarioWorld(),
      cabinetFor("central_bank", "min_cb_1", "anti_inflation", true),
    );
    const initial = stepCabinet(base, "COL", config);
    expect(initial.actions).toHaveLength(1);
    const emergencyCountry = {
      ...initial.country,
      economy: { ...initial.country.economy, inflationRate: 0.5 },
    };
    const emergencyWorld: WorldState = {
      ...base,
      tick: 1,
      cabinet: { ...(base.cabinet ?? {}), COL: initial.cabinet },
      countries: { ...base.countries, COL: emergencyCountry },
    };
    const emergency = stepCabinet(emergencyWorld, "COL", config);
    expect(emergency.actions).toHaveLength(1);
    expect(emergency.actions[0]?.emergency).toBe(true);
    expect(emergency.cabinet.central_bank?.lastActionTick).toBe(1);
    expect(emergency.messages[0]?.severity).toBe("warning");

    const sameTickWorld: WorldState = {
      ...emergencyWorld,
      cabinet: { ...(emergencyWorld.cabinet ?? {}), COL: emergency.cabinet },
      countries: { ...emergencyWorld.countries, COL: emergency.country },
    };
    const repeated = stepCabinet(sameTickWorld, "COL", config);
    expect(repeated.actions).toHaveLength(0);
    expect(repeated.decisions).toEqual({});
  });

  it("mayor competencia produce un ajuste más efectivo y calibrado que menor competencia", () => {
    const baseMinister = ministerById("min_cb_1");
    const lowCompetence = MinisterSchema.parse({
      ...baseMinister,
      id: "min_cb_low",
      name: "Ministro Baja Competencia",
      competence: 20,
    });
    const highCompetence = MinisterSchema.parse({
      ...baseMinister,
      id: "min_cb_high",
      name: "Ministra Alta Competencia",
      competence: 95,
    });
    const prepared = makeWorld();
    const col = prepared.countries.COL;
    if (!col) throw new Error("Falta COL");
    col.economy.inflationRate = 0.45;
    col.economy.centralBankRate = 0.05;
    const lowWorld = withCabinet(
      cloneWorld(prepared),
      singleCabinet("central_bank", lowCompetence, "anti_inflation", true),
    );
    const highWorld = withCabinet(
      cloneWorld(prepared),
      singleCabinet("central_bank", highCompetence, "anti_inflation", true),
    );
    const startRate = 0.05;
    const lowResult = stepCabinet(lowWorld, "COL", config);
    const highResult = stepCabinet(highWorld, "COL", config);
    const lowRate = lowResult.country.economy.centralBankRate;
    const highRate = highResult.country.economy.centralBankRate;
    const targetCap = POLICY_LIMITS.centralBankRateMax;

    expect(highRate).toBeGreaterThan(lowRate);
    expect(highRate - startRate).toBeGreaterThan(lowRate - startRate);
    expect(Math.abs(targetCap - highRate)).toBeLessThan(
      Math.abs(targetCap - lowRate),
    );
    expect(highRate).toBeLessThanOrEqual(targetCap);
    expect(lowRate).toBeGreaterThan(startRate);
    expect(
      highRate - startRate,
    ).toBeLessThanOrEqual(config.cabinet.monetary.antiInflationStep);
  });

  it("es puro, inmutable, determinista y acumula los 5 ministerios sin escalar palancas ajenas", () => {
    const cabinet = CabinetStateSchema.parse({
      finance: {
        minister: ministerById("min_fin_1"),
        mandate: "austerity",
        delegated: true,
        lastActionTick: -1,
      },
      central_bank: {
        minister: ministerById("min_cb_1"),
        mandate: "anti_inflation",
        delegated: true,
        lastActionTick: -1,
      },
      industry_trade: {
        minister: ministerById("min_trade_1"),
        mandate: "strategic_protection",
        delegated: true,
        lastActionTick: -1,
      },
      infra_social: {
        minister: ministerById("min_infra_1"),
        mandate: "social_welfare",
        delegated: true,
        lastActionTick: -1,
      },
      security_defense: {
        minister: ministerById("min_sec_1"),
        mandate: "defense_deterrence",
        delegated: true,
        lastActionTick: -1,
      },
    });
    const world = withCabinet(makeScenarioWorld(), cabinet);
    const beforeCol = cloneWorld(world).countries.COL;
    if (!beforeCol) throw new Error("Falta COL");
    const snapshot = JSON.stringify(world);

    const first = stepCabinet(world, "COL", config);
    const second = stepCabinet(world, "COL", config);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(JSON.stringify(world)).toBe(snapshot);
    expect(first.actions).toHaveLength(5);
    expect(first.messages).toHaveLength(5);
    for (const message of first.messages) {
      expect(InboxMessageSchema.parse(message).category).toBe("minister");
    }
    expect(JSON.stringify(first.cabinet)).not.toBe(JSON.stringify(cabinet));
    expect(first.country.fiscal.budgetPctGdp.infrastructure).toBe(
      beforeCol.fiscal.budgetPctGdp.infrastructure,
    );
    expect(first.country.fiscal.budgetPctGdp.researchAndDev).toBe(
      beforeCol.fiscal.budgetPctGdp.researchAndDev,
    );
    expect(first.country.fiscal.budgetPctGdp.adminAndJustice).toBe(
      beforeCol.fiscal.budgetPctGdp.adminAndJustice,
    );
    const budgetTotal = Object.values(first.country.fiscal.budgetPctGdp).reduce(
      (sum, value) => sum + value,
      0,
    );
    expect(budgetTotal).toBeLessThanOrEqual(POLICY_LIMITS.budgetTotalMax + 1e-9);
    expect(first.country.security.securityIndex).toBe(
      beforeCol.security.securityIndex,
    );
    expect(first.country.trade.avgTariffRate).not.toBe(beforeCol.trade.avgTariffRate);
    assertAllDecisionNumbersFinite(first);
  });

  it("mantiene seguridad numérica ante valores extremos y entradas no finitas", () => {
    const extreme = withCabinet(
      makeScenarioWorld(),
      CabinetStateSchema.parse({
        finance: {
          minister: ministerById("min_fin_1"),
          mandate: "austerity",
          delegated: true,
          lastActionTick: -1,
        },
        central_bank: {
          minister: ministerById("min_cb_1"),
          mandate: "anti_inflation",
          delegated: true,
          lastActionTick: -1,
        },
        industry_trade: {
          minister: ministerById("min_trade_1"),
          mandate: "strategic_protection",
          delegated: true,
          lastActionTick: -1,
        },
        infra_social: {
          minister: ministerById("min_infra_1"),
          mandate: "social_welfare",
          delegated: true,
          lastActionTick: -1,
        },
        security_defense: {
          minister: ministerById("min_sec_1"),
          mandate: "defense_deterrence",
          delegated: true,
          lastActionTick: -1,
        },
      }),
    );
    const extremeCol = extreme.countries.COL;
    if (!extremeCol) throw new Error("Falta COL");
    extremeCol.economy.inflationRate = 500;
    extremeCol.economy.centralBankRate = POLICY_LIMITS.centralBankRateMin;
    extremeCol.economy.informalityRate = 0.99;
    extremeCol.lastFiscalBalanceBillions = -1e12;
    extremeCol.lastMonthlyGdpGrowth = -1;
    extremeCol.fiscal.debtToGdpRatio = 100;
    extremeCol.fiscal.taxRates.income = POLICY_LIMITS.taxRateMax;
    extremeCol.fiscal.taxRates.corporate = POLICY_LIMITS.taxRateMax;
    extremeCol.fiscal.taxRates.consumption = POLICY_LIMITS.taxRateMax - 0.000001;
    extremeCol.fiscal.budgetPctGdp.infrastructure = 0;
    extremeCol.fiscal.budgetPctGdp.education = 0;
    extremeCol.fiscal.budgetPctGdp.healthAndSocial = 0;
    extremeCol.fiscal.budgetPctGdp.researchAndDev = 0;
    extremeCol.fiscal.budgetPctGdp.defense = 0;
    extremeCol.fiscal.budgetPctGdp.adminAndJustice = 0.05;
    extremeCol.trade.avgTariffRate = 0;
    const extremeResult = stepCabinet(extreme, "COL", config);
    assertAllDecisionNumbersFinite(extremeResult);
    expect(extremeResult.country.economy.centralBankRate).toBeLessThanOrEqual(
      POLICY_LIMITS.centralBankRateMax,
    );
    expect(extremeResult.country.economy.centralBankRate).toBeGreaterThanOrEqual(
      POLICY_LIMITS.centralBankRateMin,
    );
    for (const value of Object.values(extremeResult.country.fiscal.taxRates)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(POLICY_LIMITS.taxRateMin);
      expect(value).toBeLessThanOrEqual(POLICY_LIMITS.taxRateMax);
    }
    for (const value of Object.values(extremeResult.country.fiscal.budgetPctGdp)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(POLICY_LIMITS.budgetTotalMax);
    }
    expect(extremeResult.country.trade.avgTariffRate).toBeLessThanOrEqual(
      POLICY_LIMITS.tariffRateMax,
    );

    const nonFinite = withCabinet(
      makeScenarioWorld(),
      CabinetStateSchema.parse({
        central_bank: {
          minister: ministerById("min_cb_1"),
          mandate: "anti_inflation",
          delegated: true,
          lastActionTick: -1,
        },
        infra_social: {
          minister: ministerById("min_infra_1"),
          mandate: "social_welfare",
          delegated: true,
          lastActionTick: -1,
        },
        industry_trade: {
          minister: ministerById("min_trade_1"),
          mandate: "strategic_protection",
          delegated: true,
          lastActionTick: -1,
        },
      }),
    );
    const nonFiniteCol = nonFinite.countries.COL;
    if (!nonFiniteCol) throw new Error("Falta COL");
    nonFiniteCol.economy.inflationRate = Number.NaN;
    nonFiniteCol.fiscal.budgetPctGdp.education = Number.NaN;
    nonFiniteCol.trade.avgTariffRate = 0.15;
    const nonFiniteResources = nonFinite.resources?.COL;
    if (nonFiniteResources) {
      nonFiniteResources.policies.food.subsidyPctGdp = Number.NaN;
    }
    expect(() => stepCabinet(nonFinite, "COL", config)).not.toThrow();
    const nonFiniteResult = stepCabinet(nonFinite, "COL", config);
    expect(nonFiniteResult.decisions).toEqual({});
    expect(nonFiniteResult.actions).toEqual([]);
  });

  it("los mandatos de aumento no recortan aranceles ni subsidios que ya superan el tope", () => {
    for (const mandate of ["industrial_promotion", "strategic_protection"]) {
      const baseWorld = makeScenarioWorld();
      const col = baseWorld.countries.COL;
      const resources = baseWorld.resources?.COL;
      if (!col || !resources) throw new Error("Falta COL");
      col.trade.avgTariffRate = 0.4;
      for (const resourceId of RESOURCE_IDS) {
        resources.policies[resourceId].subsidyPctGdp = 0.02;
        resources.policies[resourceId].tariffRate = 0.4;
        resources.policies[resourceId].regulatoryStance = "promote";
      }
      const world = withCabinet(
        baseWorld,
        cabinetFor("industry_trade", "min_trade_1", mandate, true),
      );
      const result = stepCabinet(world, "COL", config);
      expect(result.country.trade.avgTariffRate).toBe(0.4);
      expect(result.decisions.avgTariffRate).toBeUndefined();
      expect(result.resources).toBeUndefined();
      assertAllDecisionNumbersFinite(result);
    }
  });

  it("el esquema rechaza un mandato que no pertenece a la cartera del ministro", () => {
    expect(
      CabinetStateSchema.safeParse({
        finance: {
          minister: ministerById("min_fin_1"),
          mandate: "anti_inflation",
        },
      }).success,
    ).toBe(false);
  });
});
