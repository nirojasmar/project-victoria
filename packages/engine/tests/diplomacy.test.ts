import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import USA from "../../data/countries/USA.json";
import { RAW_STRATEGIC_RESOURCES } from "@victoria/data";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import {
  BilateralRelationSchema,
  DiplomaticActionSchema,
  WorldDiplomacyStateSchema,
  type BilateralRelation,
  type WorldDiplomacyState,
} from "../src/schema/diplomacy";
import {
  StrategicResourceCatalogSchema,
  WorldStrategicResourcesStateSchema,
  type WorldStrategicResourcesState,
} from "../src/schema/strategicResources";
import { MAX_TRADE_FRICTION, type CountryId } from "../src/schema/worldState";
import {
  applyCyberAttributionPenalty,
  applyDiplomaticAction,
  createInitialDiplomacyState,
  diplomaticPairKey,
  establishVassalage,
  evaluateAiDiplomaticProposal,
  getBilateralRelation,
  getEmbargoedPairs,
  stepDiplomacy,
} from "../src/systems/diplomacy";
import {
  createInitialStrategicResourcesState,
  createResourceAgreement,
  stepStrategicResources,
} from "../src/systems/strategicResources";

const colProfile = CountryProfileSchema.parse(COL);
const usaProfile = CountryProfileSchema.parse(USA);
const argProfile = CountryProfileSchema.parse(ARG);

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const catalog = StrategicResourceCatalogSchema.parse(RAW_STRATEGIC_RESOURCES);

function createWorld(playerCountryId: CountryId = "COL") {
  return createInitialWorldState([colProfile, usaProfile, argProfile], { playerCountryId });
}

function withRelation(
  state: WorldDiplomacyState,
  a: CountryId,
  b: CountryId,
  patch: Partial<BilateralRelation>,
): WorldDiplomacyState {
  const next = clone(state);
  const key = diplomaticPairKey(a, b);
  const base = next.relations[key] ?? getBilateralRelation(next, a, b);
  next.relations[key] = { ...base, ...patch };
  return next;
}

function withBalance(
  state: WorldStrategicResourcesState,
  countryId: CountryId,
  resourceId: keyof WorldStrategicResourcesState["balancesByCountry"][string],
  patch: Partial<WorldStrategicResourcesState["balancesByCountry"][string][typeof resourceId]>,
): WorldStrategicResourcesState {
  const next = clone(state);
  const balances = next.balancesByCountry[countryId];
  if (!balances) throw new Error(`País sin balances: ${countryId}`);
  balances[resourceId] = { ...balances[resourceId], ...patch };
  return next;
}

function flattenBalances(
  state: WorldStrategicResourcesState,
  production = 100,
  demand = 100,
): WorldStrategicResourcesState {
  const next = clone(state);
  for (const countryId of Object.keys(next.balancesByCountry)) {
    const balances = next.balancesByCountry[countryId];
    if (!balances) continue;
    for (const resourceId of Object.keys(balances) as Array<
      keyof typeof balances
    >) {
      balances[resourceId] = {
        production,
        demand,
        netBalanceBeforeAgreements: production - demand,
        agreementExports: 0,
        agreementImports: 0,
        autoMarketImports: 0,
        netBalance: production - demand,
        uncoveredDeficit: 0,
      };
    }
  }
  return next;
}

describe("diplomacia — esquemas Zod estrictos", () => {
  it("valida relaciones canónicas y rechaza campos extra o orden invertido", () => {
    const valid = BilateralRelationSchema.parse({
      countryA: "COL",
      countryB: "USA",
      score: 10,
      trust: 55,
      status: "neutral",
      lastUpdatedTick: 0,
    });
    expect(valid.countryA).toBe("COL");

    expect(
      BilateralRelationSchema.safeParse({
        ...valid,
        countryA: "USA",
        countryB: "COL",
      }).success,
    ).toBe(false);
    expect(BilateralRelationSchema.safeParse({ ...valid, extra: true }).success).toBe(false);
    expect(BilateralRelationSchema.safeParse({ ...valid, score: 101 }).success).toBe(false);
    expect(BilateralRelationSchema.safeParse({ ...valid, trust: -1 }).success).toBe(false);
  });

  it("valida las seis acciones tipadas y sus restricciones", () => {
    const actions = [
      { type: "setDiplomaticMission", actorId: "COL", targetId: "USA", mission: "improve" },
      {
        type: "proposeResourceAgreement",
        actorId: "COL",
        supplierId: "USA",
        buyerId: "COL",
        resourceId: "energy",
        volume: 10,
        durationWeeks: 52,
        pricePremium: 0.1,
      },
      {
        type: "proposeAlliance",
        actorId: "COL",
        targetId: "USA",
        allianceType: "economic_alliance",
      },
      { type: "imposeEmbargo", actorId: "COL", targetId: "USA" },
      { type: "liftEmbargo", actorId: "COL", targetId: "USA" },
      { type: "requestIndependence", vassalId: "COL", overlordId: "USA" },
    ];
    for (const action of actions) {
      expect(DiplomaticActionSchema.safeParse(action).success).toBe(true);
    }
    expect(
      DiplomaticActionSchema.safeParse({
        type: "imposeEmbargo",
        actorId: "COL",
        targetId: "COL",
      }).success,
    ).toBe(false);
    expect(
      DiplomaticActionSchema.safeParse({
        type: "proposeAlliance",
        actorId: "COL",
        targetId: "USA",
        allianceType: "customs_union",
      }).success,
    ).toBe(false);
    expect(
      DiplomaticActionSchema.safeParse({
        type: "setDiplomaticMission",
        actorId: "COL",
        targetId: "USA",
        mission: "improve",
        extra: 1,
      }).success,
    ).toBe(false);
  });
});

describe("diplomacia — estado inicial, simetría y embargos", () => {
  it("crea relaciones simétricas para todos los pares y es 100% data-driven", () => {
    const world = createWorld();
    const state = createInitialDiplomacyState(world);
    expect(WorldDiplomacyStateSchema.parse(state)).toEqual(state);
    expect(Object.keys(state.relations)).toHaveLength(3);

    const colUsa = getBilateralRelation(state, "COL", "USA");
    const usaCol = getBilateralRelation(state, "USA", "COL");
    expect(colUsa).toEqual(usaCol);
    expect(colUsa.countryA < colUsa.countryB).toBe(true);
    expect(colUsa.score).toBeGreaterThanOrEqual(-100);
    expect(colUsa.score).toBeLessThanOrEqual(100);
    expect(colUsa.trust).toBeGreaterThanOrEqual(0);
    expect(colUsa.trust).toBeLessThanOrEqual(100);
    expect(colUsa.status).toBe("neutral");
    expect(getEmbargoedPairs(state).size).toBe(0);

    // Todos los países inician su revisión trimestral escalonada sin revisar en tick 0.
    const interval = ENGINE_CONFIG.diplomacy.ai.reviewIntervalWeeks;
    for (const countryId of world.countryOrder) {
      const last = state.lastAiReviewTickByCountry[countryId] ?? 0;
      expect(last).toBeLessThanOrEqual(0);
      expect(world.tick - last).toBeLessThan(interval);
    }
  });

  it("devuelve ambas direcciones para cada par embargado", () => {
    const world = createWorld();
    let state = createInitialDiplomacyState(world);
    state = withRelation(state, "COL", "USA", {
      status: "embargoed",
      embargoedBy: ["COL"],
    });
    const pairs = getEmbargoedPairs(state);
    expect(pairs.has("COL:USA")).toBe(true);
    expect(pairs.has("USA:COL")).toBe(true);
    expect(pairs.has("COL:ARG")).toBe(false);
  });
});

describe("diplomacia — evaluación IA explicable", () => {
  it("acepta una propuesta beneficiosa y score es exactamente la suma de factores", () => {
    const world = createWorld();
    let diplomacy = createInitialDiplomacyState(world);
    diplomacy = withRelation(diplomacy, "USA", "ARG", { score: 50, trust: 70 });
    let resources = createInitialStrategicResourcesState(world, catalog);
    resources = withBalance(resources, "USA", "energy", {
      production: 200,
      demand: 100,
      netBalanceBeforeAgreements: 100,
      netBalance: 100,
      uncoveredDeficit: 0,
    });

    const proposal = {
      type: "proposeResourceAgreement" as const,
      actorId: "ARG",
      supplierId: "USA",
      buyerId: "ARG",
      resourceId: "energy" as const,
      volume: 10,
      durationWeeks: 52,
      pricePremium: 0.2,
    };
    const diplomacyBefore = clone(diplomacy);
    const resourcesBefore = clone(resources);
    const evaluation = evaluateAiDiplomaticProposal(world, diplomacy, proposal, {
      strategicResourcesState: resources,
    });
    expect(diplomacy).toEqual(diplomacyBefore);
    expect(resources).toEqual(resourcesBefore);

    const sum = evaluation.factors.reduce((acc, factor) => acc + factor.delta, 0);
    expect(evaluation.score).toBeCloseTo(sum, 10);
    expect(evaluation.accepted).toBe(evaluation.score >= evaluation.threshold);
    expect(evaluation.accepted).toBe(true);
    expect(evaluation.factors.map((factor) => factor.id)).toEqual(
      expect.arrayContaining([
        "relation",
        "trust",
        "regime_compatibility",
        "resource_balance",
        "price_premium",
        "embargo_rivalry",
      ]),
    );
    expect(evaluation.factors.map((factor) => factor.label)).toEqual(
      expect.arrayContaining([
        "Relación bilateral",
        "Confianza bilateral",
        "Compatibilidad de régimen",
        "Superávit del recurso del proveedor",
        "Prima de precio",
        "Embargo o rivalidad",
      ]),
    );
  });

  it("rechaza una propuesta hostil y con sobreprecio negativo", () => {
    const world = createWorld();
    let diplomacy = createInitialDiplomacyState(world);
    diplomacy = withRelation(diplomacy, "USA", "ARG", { score: -50, trust: 10 });
    let resources = createInitialStrategicResourcesState(world, catalog);
    resources = withBalance(resources, "USA", "energy", {
      production: 100,
      demand: 150,
      netBalanceBeforeAgreements: -50,
      netBalance: -50,
      uncoveredDeficit: 50,
    });

    const evaluation = evaluateAiDiplomaticProposal(
      world,
      diplomacy,
      {
        type: "proposeResourceAgreement",
        actorId: "ARG",
        supplierId: "USA",
        buyerId: "ARG",
        resourceId: "energy",
        volume: 10,
        durationWeeks: 52,
        pricePremium: -0.4,
      },
      { strategicResourcesState: resources },
    );
    const sum = evaluation.factors.reduce((acc, factor) => acc + factor.delta, 0);
    expect(evaluation.score).toBeCloseTo(sum, 10);
    expect(evaluation.accepted).toBe(false);
    expect(evaluation.score).toBeLessThan(evaluation.threshold);
  });
});

describe("diplomacia — acciones, embargo y recursos estratégicos", () => {
  it("impone embargo, corta acuerdos de inmediato y los cancela en stepStrategicResources", () => {
    const world = createWorld();
    const diplomacy = createInitialDiplomacyState(world);
    let resources = createInitialStrategicResourcesState(world, catalog);
    resources = createResourceAgreement(
      resources,
      {
        supplierId: "USA",
        buyerId: "COL",
        resourceId: "energy",
        volume: 10,
        durationWeeks: 52,
        pricePremium: 0.1,
      },
      0,
    ).state;
    expect(resources.agreements[0]?.status).toBe("active");

    const diplomacyBefore = clone(diplomacy);
    const resourcesBefore = clone(resources);
    const result = applyDiplomaticAction(
      world,
      diplomacy,
      resources,
      { type: "imposeEmbargo", actorId: "COL", targetId: "USA" },
      1,
    );
    expect(diplomacy).toEqual(diplomacyBefore);
    expect(resources).toEqual(resourcesBefore);
    expect(result.applied).toBe(true);

    const relation = getBilateralRelation(result.diplomacyState, "COL", "USA");
    expect(relation.status).toBe("embargoed");
    expect(relation.embargoedBy).toContain("COL");
    expect(relation.score).toBeLessThan(getBilateralRelation(diplomacy, "COL", "USA").score);
    expect(result.strategicResourcesState.agreements[0]?.status).toBe("cancelled_embargo");
    expect(result.strategicResourcesState.agreements[0]?.remainingWeeks).toBe(0);

    const pairs = getEmbargoedPairs(result.diplomacyState);
    expect(pairs.has("COL:USA")).toBe(true);
    expect(pairs.has("USA:COL")).toBe(true);

    // Integración con stepStrategicResources: un acuerdo activo no sobrevive al embargo.
    const freshResources = createResourceAgreement(
      createInitialStrategicResourcesState(world, catalog),
      {
        supplierId: "USA",
        buyerId: "COL",
        resourceId: "energy",
        volume: 10,
        durationWeeks: 52,
      },
      0,
    ).state;
    const stepped = stepStrategicResources(world, freshResources, { embargoedPairs: pairs });
    expect(stepped.state.agreements[0]?.status).toBe("cancelled_embargo");
    expect(stepped.state.agreements[0]?.remainingWeeks).toBe(0);
    expect(stepped.deliveredVolumeByAgreementId[stepped.state.agreements[0]?.id ?? ""] ?? 0).toBe(0);

    // La fricción comercial se refleja en ambos sentidos en stepDiplomacy.
    const step = stepDiplomacy(world, result.diplomacyState, result.strategicResourcesState);
    expect(step.tradeFrictionOverrides["COL"]?.["USA"]).toBe(
      ENGINE_CONFIG.diplomacy.weekly.embargoTradeFrictionDelta,
    );
    expect(step.tradeFrictionOverrides["USA"]?.["COL"]).toBe(
      ENGINE_CONFIG.diplomacy.weekly.embargoTradeFrictionDelta,
    );
    expect(step.tradeFrictionOverrides["COL"]?.["USA"]).toBeLessThanOrEqual(MAX_TRADE_FRICTION);
  });

  it("retira el embargo y restaura el estado neutral cuando no quedan embargoedores", () => {
    const world = createWorld();
    const initial = createInitialDiplomacyState(world);
    const resources = createInitialStrategicResourcesState(world, catalog);
    const imposed = applyDiplomaticAction(
      world,
      initial,
      resources,
      { type: "imposeEmbargo", actorId: "COL", targetId: "USA" },
      1,
    );
    const lifted = applyDiplomaticAction(
      world,
      imposed.diplomacyState,
      imposed.strategicResourcesState,
      { type: "liftEmbargo", actorId: "COL", targetId: "USA" },
      2,
    );
    expect(lifted.applied).toBe(true);
    const relation = getBilateralRelation(lifted.diplomacyState, "COL", "USA");
    expect(relation.status).not.toBe("embargoed");
    expect(relation.embargoedBy).toBeUndefined();
    expect(getEmbargoedPairs(lifted.diplomacyState).size).toBe(0);
  });
});

describe("diplomacia — vasallaje recuperable y tributo acotado", () => {
  it("establece vasallo, recauda tributo sin Game Over y acepta independencia al mejorar condiciones", () => {
    const world = createWorld();
    let diplomacy = createInitialDiplomacyState(world);
    const resources = createInitialStrategicResourcesState(world, catalog);

    const enemyRelation = withRelation(diplomacy, "USA", "COL", { score: -30, trust: 35 });
    diplomacy = enemyRelation;
    const rejected = applyDiplomaticAction(
      world,
      diplomacy,
      resources,
      { type: "requestIndependence", vassalId: "COL", overlordId: "USA" },
      0,
    );
    expect(rejected.applied).toBe(false);

    diplomacy = establishVassalage(diplomacy, "USA", "COL", 0);
    expect(diplomacy.overlordsByVassal["COL"]).toBe("USA");
    expect(getBilateralRelation(diplomacy, "COL", "USA").overlordId).toBe("USA");
    expect(WorldDiplomacyStateSchema.parse(diplomacy)).toEqual(diplomacy);

    const tribute = stepDiplomacy(world, diplomacy, resources);
    const colTribute = tribute.vassalTributeBillionsByCountry["COL"] ?? 0;
    expect(colTribute).toBeGreaterThan(0);
    expect(Number.isFinite(colTribute)).toBe(true);
    expect(tribute.vassalTributeBillionsByCountry["USA"] ?? 0).toBe(0);
    expect(world.gameStatus.status).toBe("playing");

    // Mejora de condiciones: relación y confianza altas + misión de mejora.
    const improved = withRelation(tribute.diplomacyState, "USA", "COL", {
      score: 80,
      trust: 85,
      activeMission: "improve",
    });
    const evalIndependence = evaluateAiDiplomaticProposal(
      world,
      improved,
      { type: "requestIndependence", vassalId: "COL", overlordId: "USA" },
      { strategicResourcesState: resources },
    );
    expect(evalIndependence.factors.some((factor) => factor.id === "vassal_strength")).toBe(true);
    expect(evalIndependence.factors.find((factor) => factor.id === "vassal_strength")?.label).toBe(
      "Fuerza y estabilidad del vasallo",
    );
    expect(evalIndependence.score).toBeCloseTo(
      evalIndependence.factors.reduce((acc, factor) => acc + factor.delta, 0),
      10,
    );
    expect(evalIndependence.accepted).toBe(true);

    const independent = applyDiplomaticAction(
      world,
      improved,
      resources,
      { type: "requestIndependence", vassalId: "COL", overlordId: "USA" },
      1,
    );
    expect(independent.applied).toBe(true);
    expect(independent.accepted).toBe(true);
    expect(independent.diplomacyState.overlordsByVassal["COL"]).toBeUndefined();
    expect(getBilateralRelation(independent.diplomacyState, "COL", "USA").overlordId).toBeUndefined();
    expect(
      getBilateralRelation(independent.diplomacyState, "COL", "USA").status,
    ).not.toBe("embargoed");
  });
});

describe("diplomacia — IA trimestral", () => {
  it("cierra acuerdos bilaterales ante déficit de un recurso estratégico", () => {
    const baseWorld = createWorld("COL");
    const world = { ...baseWorld, tick: 12 };
    let diplomacy = createInitialDiplomacyState(baseWorld);
    diplomacy = withRelation(diplomacy, "USA", "ARG", { score: 40, trust: 70 });
    let resources = flattenBalances(createInitialStrategicResourcesState(baseWorld, catalog));
    resources = withBalance(resources, "ARG", "energy", {
      production: 0,
      demand: 100,
      netBalanceBeforeAgreements: -100,
      netBalance: -100,
      uncoveredDeficit: 100,
    });
    resources = withBalance(resources, "USA", "energy", {
      production: 200,
      demand: 100,
      netBalanceBeforeAgreements: 100,
      netBalance: 100,
      uncoveredDeficit: 0,
    });

    const diplomacyBefore = clone(diplomacy);
    const resourcesBefore = clone(resources);
    const result = stepDiplomacy(world, diplomacy, resources);
    expect(diplomacy).toEqual(diplomacyBefore);
    expect(resources).toEqual(resourcesBefore);
    expect(WorldDiplomacyStateSchema.parse(result.diplomacyState)).toEqual(result.diplomacyState);
    expect(WorldStrategicResourcesStateSchema.parse(result.strategicResourcesState)).toEqual(
      result.strategicResourcesState,
    );

    const agreement = result.strategicResourcesState.agreements.find(
      (item) =>
        item.status === "active" &&
        item.supplierId === "USA" &&
        item.buyerId === "ARG" &&
        item.resourceId === "energy",
    );
    expect(agreement).toBeDefined();
    expect(agreement?.volume).toBeGreaterThan(0);
    expect(agreement?.durationWeeks).toBe(
      ENGINE_CONFIG.diplomacy.ai.resourceAgreementDurationWeeks,
    );
    expect(result.diplomacyState.lastAiReviewTickByCountry["ARG"]).toBe(12);
    expect(result.diplomacyState.lastAiReviewTickByCountry["USA"]).toBe(12);

    // Determinismo: repetir la misma entrada produce exactamente el mismo resultado.
    const repeat = stepDiplomacy(world, diplomacy, resources);
    expect(repeat).toEqual(result);
  });

  it("propone alianza económica entre países IA con relación y confianza altas", () => {
    const baseWorld = createWorld("COL");
    const world = { ...baseWorld, tick: 12 };
    let diplomacy = createInitialDiplomacyState(baseWorld);
    diplomacy = withRelation(diplomacy, "USA", "ARG", { score: 80, trust: 80 });
    const resources = flattenBalances(createInitialStrategicResourcesState(baseWorld, catalog));

    const result = stepDiplomacy(world, diplomacy, resources, {}, {
      ...ENGINE_CONFIG,
      diplomacy: {
        ...ENGINE_CONFIG.diplomacy,
        ai: {
          ...ENGINE_CONFIG.diplomacy.ai,
          reviewIntervalWeeks: 12,
        },
      },
    });
    expect(getBilateralRelation(result.diplomacyState, "USA", "ARG").status).toBe(
      "economic_alliance",
    );
  });

  it("no fuerza acuerdos de recursos ni alianzas al país jugador", () => {
    const baseWorld = createWorld("COL");
    const world = { ...baseWorld, tick: 12 };
    let diplomacy = createInitialDiplomacyState(baseWorld);
    diplomacy = withRelation(diplomacy, "USA", "COL", { score: 80, trust: 80 });
    let resources = flattenBalances(createInitialStrategicResourcesState(baseWorld, catalog));
    resources = withBalance(resources, "COL", "energy", {
      production: 200,
      demand: 100,
      netBalanceBeforeAgreements: 100,
      netBalance: 100,
      uncoveredDeficit: 0,
    });
    resources = withBalance(resources, "USA", "energy", {
      production: 0,
      demand: 100,
      netBalanceBeforeAgreements: -100,
      netBalance: -100,
      uncoveredDeficit: 100,
    });

    const result = stepDiplomacy(world, diplomacy, resources);
    expect(result.strategicResourcesState.agreements).toHaveLength(0);
    expect(getBilateralRelation(result.diplomacyState, "USA", "COL").status).toBe("neutral");
  });

  it("omite países no jugables en la revisión IA", () => {
    const baseWorld = createWorld("COL");
    const argCountry = baseWorld.countries["ARG"];
    if (!argCountry) throw new Error("ARG ausente en el mundo de prueba");
    const world = {
      ...baseWorld,
      tick: 12,
      countries: {
        ...baseWorld.countries,
        ARG: { ...argCountry, playable: false },
      },
    };
    let diplomacy = createInitialDiplomacyState(baseWorld);
    diplomacy = withRelation(diplomacy, "USA", "ARG", { score: 80, trust: 80 });
    let resources = flattenBalances(createInitialStrategicResourcesState(baseWorld, catalog));
    resources = withBalance(resources, "ARG", "energy", {
      production: 200,
      demand: 100,
      netBalanceBeforeAgreements: 100,
      netBalance: 100,
      uncoveredDeficit: 0,
    });
    resources = withBalance(resources, "USA", "energy", {
      production: 0,
      demand: 100,
      netBalanceBeforeAgreements: -100,
      netBalance: -100,
      uncoveredDeficit: 100,
    });

    const result = stepDiplomacy(world, diplomacy, resources);
    expect(result.strategicResourcesState.agreements).toHaveLength(0);
    expect(getBilateralRelation(result.diplomacyState, "USA", "ARG").status).toBe("neutral");
    expect(result.diplomacyState.lastAiReviewTickByCountry["ARG"]).toBe(0);
    expect(result.diplomacyState.lastAiReviewTickByCountry["USA"]).toBe(12);
  });
});

describe("diplomacia — atribución Ciber y penalización", () => {
  it("aplica -30 de relación y -25 de confianza, y puede activar embargo de represalia", () => {
    const world = createWorld();
    let diplomacy = createInitialDiplomacyState(world);
    diplomacy = withRelation(diplomacy, "USA", "COL", { score: 0, trust: 50 });
    const before = clone(diplomacy);
    const penalized = applyCyberAttributionPenalty(diplomacy, "USA", "COL", 4);
    expect(diplomacy).toEqual(before);
    const relation = getBilateralRelation(penalized, "USA", "COL");
    expect(relation.score).toBe(-30);
    expect(relation.trust).toBe(25);
    expect(relation.lastUpdatedTick).toBe(4);
    expect(relation.status).not.toBe("embargoed");

    const hostile = withRelation(diplomacy, "USA", "COL", { score: -20, trust: 50 });
    const escalated = applyCyberAttributionPenalty(hostile, "USA", "COL", 5);
    const escalatedRelation = getBilateralRelation(escalated, "USA", "COL");
    expect(escalatedRelation.score).toBe(-50);
    expect(escalatedRelation.trust).toBe(25);
    expect(escalatedRelation.status).toBe("embargoed");
    expect(escalatedRelation.embargoedBy).toContain("COL");
  });
});

describe("diplomacia — inmutabilidad, determinismo y pureza del motor", () => {
  it("no duplica la afinidad simétrica generada por stepStrategicResources", () => {
    const world = createWorld("COL");
    let diplomacy = createInitialDiplomacyState(world);
    diplomacy = withRelation(diplomacy, "COL", "USA", { score: 0, status: "neutral" });
    let resources = flattenBalances(createInitialStrategicResourcesState(world, catalog));
    resources = withBalance(resources, "USA", "energy", {
      production: 200,
      demand: 100,
      netBalanceBeforeAgreements: 100,
      netBalance: 100,
      uncoveredDeficit: 0,
    });
    resources = withBalance(resources, "COL", "energy", {
      production: 0,
      demand: 100,
      netBalanceBeforeAgreements: -100,
      netBalance: -100,
      uncoveredDeficit: 100,
    });
    resources = createResourceAgreement(
      resources,
      {
        supplierId: "USA",
        buyerId: "COL",
        resourceId: "energy",
        volume: 10,
        durationWeeks: 52,
      },
      0,
    ).state;
    const strategic = stepStrategicResources(world, resources);
    const affinities = Object.values(strategic.diplomaticAffinityByPair);
    expect(affinities).toHaveLength(2);
    expect(affinities[0]).toBe(affinities[1]);
    expect(affinities[0]).toBeGreaterThan(0);

    const result = stepDiplomacy(world, diplomacy, strategic.state, {
      diplomaticAffinityByPair: strategic.diplomaticAffinityByPair,
    });
    const expectedScore =
      (affinities[0] ?? 0) * ENGINE_CONFIG.diplomacy.weekly.agreementAffinityScoreWeight -
      ENGINE_CONFIG.diplomacy.weekly.scoreDriftPerWeek;
    expect(getBilateralRelation(result.diplomacyState, "COL", "USA").score).toBeCloseTo(
      expectedScore,
      6,
    );
  });

  it("no muta entradas en stepDiplomacy ni applyDiplomaticAction", () => {
    const world = createWorld();
    const diplomacy = createInitialDiplomacyState(world);
    const resources = createInitialStrategicResourcesState(world, catalog);
    const diplomacyBefore = clone(diplomacy);
    const resourcesBefore = clone(resources);

    const stepped = stepDiplomacy(world, diplomacy, resources, {
      diplomaticAffinityByPair: { "COL:USA": 0.5, "USA:COL": 0.5 },
    });
    expect(diplomacy).toEqual(diplomacyBefore);
    expect(resources).toEqual(resourcesBefore);

    const mission = applyDiplomaticAction(
      world,
      stepped.diplomacyState,
      stepped.strategicResourcesState,
      { type: "setDiplomaticMission", actorId: "COL", targetId: "USA", mission: "improve" },
      1,
    );
    expect(mission.applied).toBe(true);
    expect(getBilateralRelation(mission.diplomacyState, "COL", "USA").activeMission).toBe("improve");

    const cleared = applyDiplomaticAction(
      world,
      mission.diplomacyState,
      mission.strategicResourcesState,
      { type: "setDiplomaticMission", actorId: "COL", targetId: "USA", mission: null },
      2,
    );
    expect(getBilateralRelation(cleared.diplomacyState, "COL", "USA").activeMission).toBeUndefined();
  });

  it("mantiene el motor headless, determinista y sin lógica por ID de país", () => {
    const source = readFileSync(
      new URL("../src/systems/diplomacy.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date|setTimeout|process\./);
    expect(source).not.toMatch(
      /\bwindow\b|\bdocument\b|from\s+["'](?:react|@tauri-apps|maplibre-gl|node:fs|fs|path)["']/,
    );
    expect(source).not.toMatch(/country\.id\s*===|countryId\s*===/);
    expect(source).not.toMatch(/["'](?:COL|USA|ARG|CHN|RUS)["']/);
  });
});
