import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import {
  CyberActionSchema,
  CyberOperationSchema,
  WorldCyberStateSchema,
  type CyberOperation,
  type WorldCyberState,
} from "../src/schema/cyber";
import {
  BilateralRelationSchema,
  type WorldDiplomacyState,
} from "../src/schema/diplomacy";
import { MegaprojectInstanceSchema } from "../src/schema/regions";
import { CYBER_OP_IDS, type CyberOpId } from "../src/schema/technology";
import type { CountryId, WorldState } from "../src/schema/worldState";
import {
  applyCyberAttributionPenalty,
  createInitialDiplomacyState,
  diplomaticPairKey,
  getBilateralRelation,
} from "../src/systems/diplomacy";
import {
  applyCyberAction,
  assessCyberAttributionRisk,
  canLaunchCyberOperation,
  computeCyberCapabilities,
  createInitialCyberState,
  stepCyber,
  type CyberContext,
} from "../src/systems/cyber";
import { createDefaultTechCatalog } from "../src/systems/technology";

const colProfile = CountryProfileSchema.parse(COL);
const argProfile = CountryProfileSchema.parse(ARG);

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const catalog = createDefaultTechCatalog();
const cyberTechIds = catalog
  .filter((tech) => tech.branch === "cyber_defense")
  .map((tech) => tech.id);
const targetTechId = catalog[0]!.id;

const zeroRiskCyberConfig = {
  ...ENGINE_CONFIG.cyber,
  secondOperationCapacityThreshold: 0,
  block: { ...ENGINE_CONFIG.cyber.block, advantageThreshold: 999, baseChance: 0 },
  attribution: {
    ...ENGINE_CONFIG.cyber.attribution,
    baseProbability: 0,
    minProbability: 0,
    maxProbability: 0,
    opTypeRiskBonus: { tech_espionage: 0, infra_sabotage: 0, political_destabilization: 0 },
  },
  progress: {
    ...ENGINE_CONFIG.cyber.progress,
    basePerWeek: 100,
    maxPerWeek: 100,
  },
} as unknown as EngineConfig["cyber"];

function withCyberConfig(patch: Record<string, unknown>): EngineConfig {
  return {
    ...ENGINE_CONFIG,
    cyber: { ...ENGINE_CONFIG.cyber, ...patch },
  } as unknown as EngineConfig;
}

function createWorld(): WorldState {
  const world = createInitialWorldState([colProfile, argProfile], {
    playerCountryId: "COL",
  });
  const next = clone(world);
  next.countries.COL!.unlockedTechIds = [];
  next.countries.ARG!.unlockedTechIds = [targetTechId];
  return next;
}

function activeMegaproject(regionId: string) {
  return MegaprojectInstanceSchema.parse({
    instanceId: "inst_sabotaje_1",
    definitionId: "rail_corridor",
    regionId,
    variant: "standard",
    phase: "phase_2_construction",
    progressPct: 40,
    weeksElapsed: 4,
    totalWeeks: 12,
    costOverrunMultiplier: 1,
    startedTick: 1,
    hasIdealTraitBonus: false,
  });
}

function addActiveMegaproject(world: WorldState, countryId: CountryId): string {
  const country = world.countries[countryId]!;
  const capital = country.regions!.find((region) => region.isCapital) ?? country.regions![0]!;
  capital.megaprojects = [activeMegaproject(capital.id)];
  return capital.id;
}

const allOpsContext: CyberContext = {
  catalog,
  unlockedCyberOps: [...CYBER_OP_IDS],
};

describe("cyber: capacidades, postura y límites", () => {
  it("calcula cyberCapacity y cyberDefense con drivers causales y desbloquea la segunda operación al superar el umbral", () => {
    const world = createWorld();
    const col = world.countries.COL!;
    const base = computeCyberCapabilities(col, { catalog });
    expect(base.cyberCapacity).toBeGreaterThanOrEqual(0);
    expect(base.cyberCapacity).toBeLessThanOrEqual(100);
    expect(base.cyberDefense).toBeGreaterThanOrEqual(0);
    expect(base.cyberDefense).toBeLessThanOrEqual(100);
    expect(base.metric.value).toBe(base.cyberCapacity);
    expect(base.metric.previous).toBe(0);
    const driverSum = base.metric.drivers.reduce((sum, driver) => sum + driver.delta, 0);
    expect(driverSum).toBeCloseTo(base.cyberCapacity, 8);
    expect(base.metric.drivers.length).toBeGreaterThan(0);
    expect(base.metric.drivers.every((driver) => driver.label.length > 0)).toBe(true);
    expect(base.maxActiveOperations).toBe(1);

    const enrichedCountry = clone(col);
    enrichedCountry.infrastructure.telecom = 100;
    const capital = enrichedCountry.regions!.find((region) => region.isCapital)!;
    capital.megaprojects = [
      MegaprojectInstanceSchema.parse({
        ...activeMegaproject(capital.id),
        instanceId: "inst_estado_digital",
        definitionId: "digital_state_platform",
        phase: "completed",
        progressPct: 100,
        completedTick: 12,
      }),
    ];
    const enriched = computeCyberCapabilities(enrichedCountry, {
      catalog,
      unlockedTechIds: cyberTechIds,
      defensePosture: "standard",
    });
    expect(enriched.cyberCapacity).toBeGreaterThanOrEqual(
      ENGINE_CONFIG.cyber.secondOperationCapacityThreshold,
    );
    expect(enriched.maxActiveOperations).toBe(2);
    expect(enriched.cyberCapacity).toBeGreaterThan(base.cyberCapacity);

    const hardened = computeCyberCapabilities(enrichedCountry, {
      catalog,
      unlockedTechIds: cyberTechIds,
      defensePosture: "hardened",
    });
    const minimal = computeCyberCapabilities(enrichedCountry, {
      catalog,
      unlockedTechIds: cyberTechIds,
      defensePosture: "minimal",
    });
    expect(hardened.cyberDefense).toBeGreaterThan(minimal.cyberDefense);

    const state = createInitialCyberState(world, { catalog }, ENGINE_CONFIG);
    expect(() => WorldCyberStateSchema.parse(state)).not.toThrow();
    expect(state.byCountry.COL!.maxActiveOperations).toBe(1);
    expect(state.byCountry.COL!.activeOperations).toEqual([]);
  });

  it("valida límite de operaciones activas (1 y 2), duplicados, auto-ataque y desbloqueo por tecnología", () => {
    const world = createWorld();
    const initial = createInitialCyberState(world, allOpsContext, ENGINE_CONFIG);

    expect(
      canLaunchCyberOperation(world, initial, "COL", "COL", "tech_espionage", allOpsContext),
    ).toMatchObject({ allowed: false });
    expect(
      canLaunchCyberOperation(world, initial, "COL", "ARG", "tech_espionage", {
        catalog,
        unlockedCyberOps: [],
      }),
    ).toMatchObject({ allowed: false });

    const first = applyCyberAction(
      world,
      initial,
      { type: "launchCyberOperation", actorId: "COL", targetCountryId: "ARG", opType: "tech_espionage" },
      allOpsContext,
      0,
      ENGINE_CONFIG,
    );
    expect(first.applied).toBe(true);
    expect(first.operation?.opType).toBe("tech_espionage");
    expect(initial.byCountry.COL!.activeOperations).toHaveLength(0);
    expect(first.cyberState.byCountry.COL!.activeOperations).toHaveLength(1);

    const duplicate = applyCyberAction(
      world,
      first.cyberState,
      { type: "launchCyberOperation", actorId: "COL", targetCountryId: "ARG", opType: "tech_espionage" },
      allOpsContext,
      1,
      ENGINE_CONFIG,
    );
    expect(duplicate.applied).toBe(false);
    const overLimit = applyCyberAction(
      world,
      first.cyberState,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "infra_sabotage",
      },
      allOpsContext,
      1,
      ENGINE_CONFIG,
    );
    expect(overLimit.applied).toBe(false);
    expect(overLimit.cyberState.byCountry.COL!.activeOperations).toHaveLength(1);

    const twoOpsWorld = clone(world);
    twoOpsWorld.countries.COL!.infrastructure.telecom = 100;
    const twoOpsState = createInitialCyberState(
      twoOpsWorld,
      { ...allOpsContext, unlockedTechIds: cyberTechIds },
      ENGINE_CONFIG,
    );
    expect(twoOpsState.byCountry.COL!.maxActiveOperations).toBe(2);
    const launchOne = applyCyberAction(
      twoOpsWorld,
      twoOpsState,
      { type: "launchCyberOperation", actorId: "COL", targetCountryId: "ARG", opType: "tech_espionage" },
      allOpsContext,
      0,
      ENGINE_CONFIG,
    );
    const launchTwo = applyCyberAction(
      twoOpsWorld,
      launchOne.cyberState,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "infra_sabotage",
      },
      allOpsContext,
      1,
      ENGINE_CONFIG,
    );
    expect(launchTwo.applied).toBe(true);
    const launchThree = applyCyberAction(
      twoOpsWorld,
      launchTwo.cyberState,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "political_destabilization",
      },
      allOpsContext,
      2,
      ENGINE_CONFIG,
    );
    expect(launchThree.applied).toBe(false);

    const cancelled = applyCyberAction(
      twoOpsWorld,
      launchTwo.cyberState,
      {
        type: "cancelCyberOperation",
        actorId: "COL",
        operationId: launchOne.operation!.id,
      },
      allOpsContext,
      3,
      ENGINE_CONFIG,
    );
    expect(cancelled.applied).toBe(true);
    expect(cancelled.cyberState.byCountry.COL!.activeOperations).toHaveLength(1);
    expect(
      cancelled.cyberState.byCountry.COL!.recentCompletedOperations.some(
        (op) => op.status === "cancelled",
      ),
    ).toBe(true);

    const posture = applyCyberAction(
      twoOpsWorld,
      twoOpsState,
      { type: "setCyberPosture", actorId: "COL", posture: "hardened" },
      allOpsContext,
      4,
      ENGINE_CONFIG,
    );
    expect(posture.applied).toBe(true);
    expect(posture.cyberState.byCountry.COL!.defensePosture).toBe("hardened");

    expect(
      CyberOperationSchema.safeParse({
        id: "x",
        attackerId: "COL",
        targetCountryId: "COL",
        opType: "tech_espionage",
        progressPct: 0,
        status: "active",
        startedTick: 0,
        attributed: false,
        riskLabel: "low",
      }).success,
    ).toBe(false);
    expect(
      CyberActionSchema.safeParse({
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "tech_espionage",
      }).success,
    ).toBe(true);
    const assessment = assessCyberAttributionRisk(90, 10, "political_destabilization");
    expect(assessment.probability).toBeGreaterThanOrEqual(0);
    expect(assessment.probability).toBeLessThanOrEqual(1);
    expect(["low", "moderate", "high", "extreme"]).toContain(assessment.riskLabel);
  });
});

describe("cyber: éxito silencioso de las tres operaciones", () => {
  it("entrega bono de espionaje, retrasa obra y baja orden regional, y desestabiliza sin atribución", () => {
    const world = createWorld();
    const targetRegionId = addActiveMegaproject(world, "ARG");
    const fastConfig = withCyberConfig(zeroRiskCyberConfig);
    const initial = createInitialCyberState(world, allOpsContext, fastConfig);
    const diplomacy = createInitialDiplomacyState(world, ENGINE_CONFIG);

    const op1 = applyCyberAction(
      world,
      initial,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "tech_espionage",
        targetTechId,
      },
      allOpsContext,
      0,
      fastConfig,
    );
    expect(op1.applied).toBe(true);
    const op2 = applyCyberAction(
      world,
      op1.cyberState,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "infra_sabotage",
        targetRegionId,
      },
      allOpsContext,
      0,
      fastConfig,
    );
    expect(op2.applied).toBe(true);

    const step1 = stepCyber(
      world,
      op2.cyberState,
      diplomacy,
      { catalog },
      createRng("semilla-exito-silencioso"),
      fastConfig,
    );
    expect(step1.completedOperationIds.sort()).toEqual(
      [op1.operation!.id, op2.operation!.id].sort(),
    );
    expect(step1.attributedOperationIds).toEqual([]);
    expect(step1.blockedOperationIds).toEqual([]);
    expect(step1.inboxNotifications).toEqual([]);
    expect(step1.diplomaticIncidentEvents).toEqual([]);
    expect(step1.espionageBonusesByCountry.COL?.[targetTechId]).toBeCloseTo(
      ENGINE_CONFIG.cyber.effects.techEspionageResearchCostFraction,
      8,
    );
    expect(step1.megaprojectDelayByCountry.ARG).toBe(
      ENGINE_CONFIG.cyber.effects.sabotageMegaprojectDelayWeeks,
    );
    expect(step1.megaprojectProgressPenaltyByInstance["inst_sabotaje_1"]).toBe(
      ENGINE_CONFIG.cyber.effects.sabotageMegaprojectProgressPenaltyPct,
    );
    expect(step1.regionOrderDeltaByRegion[targetRegionId]).toBe(
      ENGINE_CONFIG.cyber.effects.sabotageRegionOrderDelta,
    );
    expect(step1.cyberState.byCountry.COL!.activeOperations).toEqual([]);
    const recentStatuses = step1.cyberState.byCountry.COL!.recentCompletedOperations.map(
      (op) => op.status,
    );
    expect(recentStatuses.every((status) => status === "completed")).toBe(true);

    const op3 = applyCyberAction(
      world,
      step1.cyberState,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "political_destabilization",
      },
      allOpsContext,
      1,
      fastConfig,
    );
    expect(op3.applied).toBe(true);
    const step2 = stepCyber(
      world,
      op3.cyberState,
      step1.diplomacyState,
      { catalog },
      createRng("semilla-desestabilizacion"),
      fastConfig,
    );
    expect(step2.completedOperationIds).toEqual([op3.operation!.id]);
    expect(step2.attributedOperationIds).toEqual([]);
    expect(step2.politicalEffectsByCountry.ARG).toEqual({
      socialStabilityDelta: ENGINE_CONFIG.cyber.effects.politicalStabilityDelta,
      governmentApprovalDelta: ENGINE_CONFIG.cyber.effects.politicalApprovalDelta,
      protestRiskDelta: ENGINE_CONFIG.cyber.effects.politicalProtestRiskDelta,
    });
    const relation = getBilateralRelation(step2.diplomacyState, "COL", "ARG", ENGINE_CONFIG);
    const initialRelation = getBilateralRelation(diplomacy, "COL", "ARG", ENGINE_CONFIG);
    expect(relation.score).toBe(initialRelation.score);
    expect(relation.trust).toBe(initialRelation.trust);
  });
});

describe("cyber: defensa alta bloquea la operación", () => {
  it("marca la operación como blocked y no aplica efectos ni atribución", () => {
    const world = createWorld();
    addActiveMegaproject(world, "ARG");
    world.countries.COL!.infrastructure.telecom = 0;
    world.countries.ARG!.infrastructure.telecom = 100;
    const initial = createInitialCyberState(world, allOpsContext, ENGINE_CONFIG);
    const diplomacy = createInitialDiplomacyState(world, ENGINE_CONFIG);
    const config = withCyberConfig({
      ...zeroRiskCyberConfig,
      block: { advantageThreshold: 1, baseChance: 1, perAdvantagePoint: 0, maxChance: 1 },
    });
    const hardenedTarget = applyCyberAction(
      world,
      initial,
      { type: "setCyberPosture", actorId: "ARG", posture: "hardened" },
      allOpsContext,
      0,
      ENGINE_CONFIG,
    );
    const launched = applyCyberAction(
      world,
      hardenedTarget.cyberState,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "infra_sabotage",
      },
      allOpsContext,
      0,
      ENGINE_CONFIG,
    );
    expect(launched.applied).toBe(true);
    const result = stepCyber(
      world,
      launched.cyberState,
      diplomacy,
      { catalog },
      createRng("semilla-bloqueo"),
      config,
    );
    expect(result.blockedOperationIds).toEqual([launched.operation!.id]);
    expect(result.completedOperationIds).toEqual([]);
    expect(result.attributedOperationIds).toEqual([]);
    expect(result.cyberState.byCountry.COL!.activeOperations).toEqual([]);
    const recent = result.cyberState.byCountry.COL!.recentCompletedOperations;
    expect(recent).toHaveLength(1);
    expect(recent[0]!.status).toBe("blocked");
    expect(recent[0]!.progressPct).toBe(0);
    expect(result.megaprojectDelayByCountry).toEqual({});
    expect(result.regionOrderDeltaByRegion).toEqual({});
    expect(result.inboxNotifications).toEqual([]);
    expect(result.diplomaticIncidentEvents).toEqual([]);
    expect(result.diplomacyState).toEqual(diplomacy);
  });
});

describe("cyber: atribución determinista y penalización diplomática", () => {
  it("aplica -30 relación, -25 confianza, embargo de represalia y emite notificaciones y eventos para ambos países", () => {
    const world = createWorld();
    const initial = createInitialCyberState(world, allOpsContext, ENGINE_CONFIG);
    const baseDiplomacy = createInitialDiplomacyState(world, ENGINE_CONFIG);
    const diplomacy = clone(baseDiplomacy);
    const key = diplomaticPairKey("COL", "ARG");
    const previousRelation = getBilateralRelation(diplomacy, "COL", "ARG", ENGINE_CONFIG);
    diplomacy.relations[key] = BilateralRelationSchema.parse({
      ...previousRelation,
      score: -20,
      trust: 80,
      status: "neutral",
      embargoedBy: [],
    });
    const config = withCyberConfig({
      ...zeroRiskCyberConfig,
      attribution: {
        ...zeroRiskCyberConfig.attribution,
        baseProbability: 1,
        minProbability: 1,
        maxProbability: 1,
      },
    });
    const launched = applyCyberAction(
      world,
      initial,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "political_destabilization",
      },
      allOpsContext,
      0,
      config,
    );
    expect(launched.applied).toBe(true);
    const beforeDiplomacy = clone(diplomacy);
    const result = stepCyber(
      world,
      launched.cyberState,
      diplomacy,
      { catalog },
      createRng("semilla-atribucion"),
      config,
    );

    expect(result.attributedOperationIds).toEqual([launched.operation!.id]);
    expect(result.completedOperationIds).toEqual([launched.operation!.id]);
    expect(result.politicalEffectsByCountry.ARG).toBeDefined();
    const recent = result.cyberState.byCountry.COL!.recentCompletedOperations;
    expect(recent[0]).toMatchObject({
      status: "attributed",
      attributed: true,
      id: launched.operation!.id,
    });

    const relation = getBilateralRelation(result.diplomacyState, "COL", "ARG", config);
    expect(relation.score).toBeCloseTo(-20 - ENGINE_CONFIG.diplomacy.actions.cyberScorePenalty, 8);
    expect(relation.trust).toBeCloseTo(80 - ENGINE_CONFIG.diplomacy.actions.cyberTrustPenalty, 8);
    expect(relation.score).toBeLessThanOrEqual(
      ENGINE_CONFIG.diplomacy.actions.cyberEmbargoScoreThreshold,
    );
    expect(relation.status).toBe("embargoed");
    expect(relation.embargoedBy).toContain("ARG");
    // La entrada original no se muta; la penalización pura coincide con la aplicada en stepCyber.
    expect(diplomacy).toEqual(beforeDiplomacy);
    expect(result.diplomacyState).toEqual(
      applyCyberAttributionPenalty(beforeDiplomacy, "COL", "ARG", world.tick, config),
    );

    expect(result.diplomaticIncidentEvents).toHaveLength(1);
    const incident = result.diplomaticIncidentEvents[0]!;
    expect(incident).toMatchObject({
      attackerId: "COL",
      targetCountryId: "ARG",
      operationId: launched.operation!.id,
      opType: "political_destabilization",
      tick: world.tick,
    });
    expect(result.inboxNotifications).toHaveLength(2);
    const attackerMsg = result.inboxNotifications.find((msg) =>
      msg.id.endsWith(`_attacker_COL`),
    )!;
    const targetMsg = result.inboxNotifications.find((msg) =>
      msg.id.endsWith(`_target_ARG`),
    )!;
    expect(attackerMsg.read).toBe(false);
    expect(targetMsg.read).toBe(false);
    expect(attackerMsg.linkedEventId).toBe(incident.id);
    expect(targetMsg.linkedEventId).toBe(incident.id);
    expect(attackerMsg.category).toBe("news");
    expect(targetMsg.category).toBe("news");
    expect(targetMsg.severity).toBe("critical");
    expect(attackerMsg.body).toContain("Argentina");
    expect(targetMsg.body).toContain("Colombia");
  });
});

describe("cyber: determinismo e inmutabilidad", () => {
  it("produce resultados idénticos con la misma semilla y no muta entradas", () => {
    const world = createWorld();
    addActiveMegaproject(world, "ARG");
    const initial = createInitialCyberState(world, allOpsContext, ENGINE_CONFIG);
    const diplomacy = createInitialDiplomacyState(world, ENGINE_CONFIG);
    const config = withCyberConfig({
      ...zeroRiskCyberConfig,
      attribution: {
        ...zeroRiskCyberConfig.attribution,
        baseProbability: 0.5,
        minProbability: 0.5,
        maxProbability: 0.5,
      },
      progress: {
        basePerWeek: 6,
        attackerCapacityWeight: 0.09,
        defenderDefenseWeight: 0.05,
        minPerWeek: 1.5,
        maxPerWeek: 12,
      },
    });
    const launched = applyCyberAction(
      world,
      initial,
      {
        type: "launchCyberOperation",
        actorId: "COL",
        targetCountryId: "ARG",
        opType: "infra_sabotage",
      },
      allOpsContext,
      0,
      config,
    );
    const state = launched.cyberState;
    const worldBefore = JSON.stringify(world);
    const stateBefore = JSON.stringify(state);
    const diplomacyBefore = JSON.stringify(diplomacy);
    const configBefore = JSON.stringify(config);

    const runOnce = () =>
      stepCyber(
        world,
        clone(state),
        clone(diplomacy),
        { catalog },
        createRng("semilla-repetible-cyber"),
        config,
      );
    const first = runOnce();
    const second = runOnce();

    expect(first).toEqual(second);
    expect(JSON.stringify(world)).toBe(worldBefore);
    expect(JSON.stringify(state)).toBe(stateBefore);
    expect(JSON.stringify(diplomacy)).toBe(diplomacyBefore);
    expect(JSON.stringify(config)).toBe(configBefore);
    expect(first.cyberState).not.toBe(state);
    expect(first.capabilitiesByCountry.COL).toBeDefined();
    expect(first.capabilitiesByCountry.ARG).toBeDefined();

    const opState: CyberOperation = clone(state.byCountry.COL!.activeOperations[0]!);
    expect(opState.opType satisfies CyberOpId).toBe("infra_sabotage");
    expect(state.byCountry.COL!.activeOperations).toHaveLength(1);
  });
});
