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
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { PolicyDecisions } from "../src/schema/simulationState";
import { TECH_BRANCHES, type TechBranch } from "../src/schema/technology";
import {
  validateBilateralTradeMatrix,
  validateTradeFrictionMatrix,
  type WorldState,
} from "../src/schema/worldState";
import { STRATEGIC_RESOURCE_IDS } from "../src/schema/uniqueMegaprojects";
import { createDefaultTechCatalog } from "../src/systems/technology";

const PLAYABLE_IDS = [
  "USA",
  "JPN",
  "DEU",
  "GBR",
  "CHN",
  "ESP",
  "MEX",
  "BRA",
  "ARG",
  "SAU",
  "COL",
  "RUS",
] as const;

const PROFILES: CountryProfile[] = [
  ARG,
  BRA,
  CHN,
  COL,
  DEU,
  ESP,
  GBR,
  JPN,
  MEX,
  RDM,
  RUS,
  SAU,
  USA,
].map((raw) => CountryProfileSchema.parse(raw));

const PROFILE_BY_ID = new Map(PROFILES.map((profile) => [profile.id, profile]));

const TRADE_TOLERANCE = 1e-6;
const SHARE_TOLERANCE = 1e-4;
const MAX_ERRORS = 25;
const SEED = 42;
const COL_DATACENTER_ID = "col_datacenters_orinoquia";
const COL_DATACENTER_TECH_ID = "tech_e2_cyber_datacenters";

const TECH_PRIORITY: Record<TechBranch, readonly string[]> = {
  economy_industry: [
    "tech_e1_digital_networks",
    "tech_e1_renewable_energy",
    "tech_e1_advanced_manufacturing",
    "tech_e1_global_logistics",
  ],
  society_state: [
    "tech_e1_social_state",
    "tech_e1_biotech_health",
    "tech_e1_digital_education",
    "tech_e1_urban_governance",
  ],
  cyber_defense: [
    "tech_e1_cyber_defense",
    "tech_e1_cyber_intelligence",
    "tech_e1_data_sovereignty",
    COL_DATACENTER_TECH_ID,
    "tech_e2_quantum_cryptography",
  ],
};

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

function numeric(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "object" && value !== null && "value" in value) {
    const inner = (value as { value: unknown }).value;
    if (typeof inner === "number") return inner;
  }
  return Number.NaN;
}

function assertFiniteWorld(world: WorldState): void {
  const errors: string[] = [];
  collectNonFinite(world, "world", errors);
  expect(errors, errors.join("\n")).toEqual([]);
}

function assertTradeInvariants(world: WorldState): void {
  const order = [...world.countryOrder];
  const errors = validateBilateralTradeMatrix(world.bilateralTrade, order);
  expect(errors, errors.join("\n")).toEqual([]);
  const frictionErrors = validateTradeFrictionMatrix(world.tradeFrictions, order);
  expect(frictionErrors, frictionErrors.join("\n")).toEqual([]);

  for (const from of order) {
    const row = world.bilateralTrade[from]!;
    for (const to of order) {
      const flow = row[to] ?? 0;
      expect(flow).toBeGreaterThanOrEqual(0);
      if (from === to) expect(flow).toBe(0);
    }
  }

  let totalExports = 0;
  let totalImports = 0;
  for (const id of order) {
    for (const to of order) totalExports += world.bilateralTrade[id]?.[to] ?? 0;
    for (const from of order) totalImports += world.bilateralTrade[from]?.[id] ?? 0;
  }
  expect(Math.abs(totalExports - totalImports)).toBeLessThan(TRADE_TOLERANCE);
}

function seatShareSum(world: WorldState, id: string): number {
  const parties =
    world.politicsV2?.[id]?.parties ??
    world.countries[id]?.politicsV2?.parties ??
    [];
  return parties.reduce((sum, party) => sum + numeric(party.seatShare), 0);
}

function assertPoliticalAndRegionalInvariants(world: WorldState): void {
  for (const id of PLAYABLE_IDS) {
    const country = world.countries[id]!;
    const regions = country.regions ?? [];
    const populationWeightSum = regions.reduce(
      (sum, region) => sum + numeric(region.populationWeight),
      0,
    );
    expect(Math.abs(populationWeightSum - 1)).toBeLessThan(SHARE_TOLERANCE);

    const seatSum = seatShareSum(world, id);
    expect(seatSum).toBeGreaterThan(0);
    expect(Math.abs(seatSum - 1)).toBeLessThan(SHARE_TOLERANCE);
  }
}

function assertStrategicResourceConservation(world: WorldState): void {
  const resources = world.strategicResources;
  expect(resources).toBeDefined();
  if (!resources) return;
  for (const resourceId of STRATEGIC_RESOURCE_IDS) {
    let exports = 0;
    let imports = 0;
    for (const id of world.countryOrder) {
      const balance = resources.balancesByCountry[id]?.[resourceId];
      if (!balance) continue;
      for (const value of [
        balance.production,
        balance.demand,
        balance.netBalanceBeforeAgreements,
        balance.agreementExports,
        balance.agreementImports,
        balance.autoMarketImports,
        balance.uncoveredDeficit,
        balance.netBalance,
      ]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(balance.agreementExports).toBeGreaterThanOrEqual(0);
      expect(balance.agreementImports).toBeGreaterThanOrEqual(0);
      exports += balance.agreementExports;
      imports += balance.agreementImports;
    }
    expect(Math.abs(exports - imports)).toBeLessThan(TRADE_TOLERANCE);
  }
}

function cagr(initial: number, final: number, years: number): number {
  return Math.pow(final / initial, 1 / years) - 1;
}

function createColombiaPolicyProvider(): (world: WorldState) => PolicyDecisions {
  const catalog = createDefaultTechCatalog();
  const byId = new Map(catalog.map((tech) => [tech.id, tech]));

  return (world: WorldState): PolicyDecisions => {
    const decisions: PolicyDecisions = {};
    const techState = world.technology?.["COL"];
    if (!techState) return decisions;
    const unlocked = new Set(techState.unlockedTechIds);

    for (const branch of TECH_BRANCHES) {
      if (techState.activeResearchByBranch[branch] !== null) continue;
      const candidate = TECH_PRIORITY[branch].find((techId) => {
        const tech = byId.get(techId);
        return (
          tech !== undefined &&
          tech.branch === branch &&
          !unlocked.has(techId) &&
          tech.era <= techState.currentEra &&
          tech.prerequisites.every((prerequisite) => unlocked.has(prerequisite))
        );
      });
      if (candidate !== undefined) {
        decisions.selectTech = { branch, techId: candidate };
        break;
      }
    }

    if (unlocked.has(COL_DATACENTER_TECH_ID)) {
      const col = world.countries["COL"];
      const alreadyStarted = (col?.regions ?? []).some((region) =>
        region.megaprojects.some(
          (project) => String(project.definitionId) === COL_DATACENTER_ID,
        ),
      );
      if (!alreadyStarted) {
        decisions.startUniqueMegaproject = { definitionId: COL_DATACENTER_ID };
      }
    }
    return decisions;
  };
}

interface CheckpointRun {
  finalWorld: WorldState;
  snapshots: ReadonlyMap<number, WorldState>;
}

function runProgressiveSimulation(checkpoints: readonly number[]): CheckpointRun {
  const config = ENGINE_CONFIG;
  const rng = createRng(SEED);
  const provider = createColombiaPolicyProvider();
  const checkpointSet = new Set(checkpoints);
  const snapshots = new Map<number, WorldState>();
  let world = createInitialWorldState(PROFILES, {
    mode: "sandbox",
    config,
  });

  const maxTick = Math.max(...checkpoints);
  for (let index = 0; index < maxTick; index += 1) {
    // La IA gobierna todos los países; solo Colombia recibe decisiones puntuales
    // (selección de tecnología y arranque del megaproyecto único) en los ticks necesarios.
    const colDecisions = provider(world);
    const decisions = Object.keys(colDecisions).length > 0 ? { COL: colDecisions } : {};
    world = stepWorld(world, decisions, rng, { config }).world;
    if (checkpointSet.has(world.tick)) snapshots.set(world.tick, world);
  }
  return { finalWorld: world, snapshots };
}

describe("Calibración NeoWorld Capa 2 — horizonte 2000–2200", () => {
  it("progresión determinista 20 / 75 / 200 años (seed 42) cumple todas las invariantes de Capa 2", () => {
    const { finalWorld, snapshots } = runProgressiveSimulation([960, 3600, 9600]);
    const world20 = snapshots.get(960);
    const world75 = snapshots.get(3600);
    const world200 = snapshots.get(9600);
    if (!world20 || !world75 || !world200) throw new Error("Faltan checkpoints de calibración");

    // 20 años (2000–2020)
    expect(world20.tick).toBe(960);
    expect(world20.year).toBe(2020);
    assertFiniteWorld(world20);
    assertTradeInvariants(world20);
    assertPoliticalAndRegionalInvariants(world20);
    assertStrategicResourceConservation(world20);
    for (const id of PLAYABLE_IDS) {
      const country = world20.countries[id]!;
      const initial = PROFILE_BY_ID.get(id)!;
      const initialGdp = initial.economy.gdpBillionsUsd;
      const countryCagr = cagr(initialGdp, country.economy.gdpBillionsUsd, 20);
      expect(countryCagr, `${id} CAGR 20a`).toBeGreaterThanOrEqual(-0.015);
      const tech = world20.technology?.[id];
      expect(tech, `Sin tecnología ${id}`).toBeDefined();
      expect(tech!.currentEra, `${id} alcanzó Era II tras completar hitos de Era I`).toBe(2);
      const era1Completed = tech!.unlockedTechIds.filter((techId) =>
        techId.startsWith("tech_e1_"),
      );
      expect(era1Completed.length, `${id} completó tecnologías de Era I`).toBeGreaterThan(0);
    }
    const totalProjects20 = PLAYABLE_IDS.reduce(
      (count, id) =>
        count +
        (world20.countries[id]!.regions ?? []).reduce(
          (sum, region) => sum + region.megaprojects.length,
          0,
        ),
      0,
    );
    const completedProjects20 = PLAYABLE_IDS.reduce(
      (count, id) =>
        count +
        (world20.countries[id]!.regions ?? []).reduce(
          (sum, region) =>
            sum + region.megaprojects.filter((project) => project.phase === "completed").length,
          0,
        ),
      0,
    );
    expect(totalProjects20).toBeGreaterThan(0);
    expect(completedProjects20).toBeGreaterThan(0);
    expect(
      world20.strategicResources?.agreements.filter((agreement) => agreement.status === "active")
        .length ?? 0,
    ).toBeGreaterThan(0);

    // 75 años (2000–2075)
    expect(world75.tick).toBe(3600);
    expect(world75.year).toBe(2075);
    assertFiniteWorld(world75);
    assertTradeInvariants(world75);
    assertPoliticalAndRegionalInvariants(world75);
    assertStrategicResourceConservation(world75);
    for (const id of PLAYABLE_IDS) {
      const country = world75.countries[id]!;
      const tech = world75.technology?.[id];
      expect(tech?.currentEra, `${id} en Era II a 2075`).toBe(2);
      expect(country.economy.inflationRate).toBeGreaterThanOrEqual(-0.1);
      expect(country.economy.inflationRate).toBeLessThanOrEqual(0.2);
      expect(country.fiscal.debtToGdpRatio).toBeGreaterThanOrEqual(0);
      expect(country.fiscal.debtToGdpRatio).toBeLessThanOrEqual(
        ENGINE_CONFIG.fiscal.maxDebtToGdpRatio,
      );
    }
    const colTech75 = world75.technology?.["COL"];
    expect(colTech75?.unlockedTechIds).toContain(COL_DATACENTER_TECH_ID);
    const colProjects75 = (world75.countries["COL"]!.regions ?? []).flatMap(
      (region) => region.megaprojects,
    );
    const datacenter = colProjects75.find(
      (project) => String(project.definitionId) === COL_DATACENTER_ID,
    );
    expect(datacenter, "col_datacenters_orinoquia iniciado tras desbloquear su tecnología").toBeDefined();
    expect(datacenter?.kind).toBe("unique_megaproject");
    expect(datacenter?.phase).toBe("completed");

    // Smoke 200 años (2000–2200)
    expect(world200.tick).toBe(9600);
    expect(world200.year).toBe(2200);
    expect(world200.gameStatus?.cause).toBe("end_of_era_2200");
    expect(finalWorld.tick).toBe(9600);
    assertFiniteWorld(world200);
    assertTradeInvariants(world200);
    assertPoliticalAndRegionalInvariants(world200);
    assertStrategicResourceConservation(world200);
    for (const id of PLAYABLE_IDS) {
      const country = world200.countries[id]!;
      const initial = PROFILE_BY_ID.get(id)!;
      expect(country.economy.gdpBillionsUsd).toBeGreaterThan(initial.economy.gdpBillionsUsd * 0.1);
      expect(country.economy.inflationRate).toBeGreaterThanOrEqual(-0.1);
      expect(country.economy.inflationRate).toBeLessThanOrEqual(0.2);
      expect(country.fiscal.debtToGdpRatio).toBeGreaterThanOrEqual(0);
      expect(country.fiscal.debtToGdpRatio).toBeLessThanOrEqual(
        ENGINE_CONFIG.fiscal.maxDebtToGdpRatio,
      );
      expect(country.fiscal.reservesBillionsUsd).toBeGreaterThanOrEqual(0);
    }
  }, 180_000);
});
