import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { CabinetStateV2Schema, type CabinetState, type CabinetStateV2 } from "../src/schema/cabinet";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { BudgetLevel, DiscretePoliciesState } from "../src/schema/discretePolicies";
import {
  MegaprojectInstanceSchema,
  type RegionRuntimeState,
} from "../src/schema/regions";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import {
  TECH_BRANCHES,
  TechDefinitionSchema,
  type CountryTechnologyState,
  type TechBranch,
  type TechCatalog,
  type TechDefinition,
} from "../src/schema/technology";
import { canStartUniqueMegaproject } from "../src/systems/megaprojects";
import {
  aggregateTechPassiveEffects,
  chooseAiTechForBranch,
  computeWeeklySciencePoints,
  createDefaultTechCatalog,
  createInitialCountryTechnologyState,
  drawBranchOptions,
  selectTechForBranch,
  stepTechnology,
  type TechnologyContext,
} from "../src/systems/technology";

const colProfile = CountryProfileSchema.parse(COL);
const argProfile = CountryProfileSchema.parse(ARG);
const world = createInitialWorldState([colProfile, argProfile], { playerCountryId: "COL" });
const baseCountry = world.countries.COL;
if (baseCountry === undefined) throw new Error("País COL ausente");
const baseCatalog = createDefaultTechCatalog();

const cloneMap = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const withTechConfig = (
  patch: Partial<Record<keyof EngineConfig["technology"], unknown>>,
): EngineConfig => ({
  ...ENGINE_CONFIG,
  technology: { ...ENGINE_CONFIG.technology, ...patch } as EngineConfig["technology"],
});

const makeTech = (
  id: string,
  overrides: Partial<TechDefinition> = {},
): TechDefinition =>
  TechDefinitionSchema.parse({
    id,
    name: `Tecnología ${id}`,
    description: "Definición de prueba",
    branch: "economy_industry",
    nodeType: "emergent",
    era: 1,
    researchCost: 10,
    prerequisites: [],
    baseDrawWeight: 10,
    drawWeights: [],
    unlocksLawIds: [],
    unlocksUniqueMegaprojectIds: [],
    unlocksProjectUpgrades: [],
    unlocksCyberOps: [],
    ...overrides,
  });

const baseTechnologyState = (
  overrides: Partial<CountryTechnologyState> = {},
): CountryTechnologyState => ({
  currentEra: 1,
  unlockedTechIds: [],
  activeResearchByBranch: {
    economy_industry: null,
    society_state: null,
    cyber_defense: null,
  },
  offeredChoicesByBranch: {
    economy_industry: [],
    society_state: [],
    cyber_defense: [],
  },
  sciencePointsPerWeek: 0,
  ...overrides,
});

const completedProject = (definitionId: string, regionId: string, kind = "regional_project") =>
  MegaprojectInstanceSchema.parse({
    instanceId: `${definitionId}-${regionId}-test`,
    definitionId,
    kind,
    regionId,
    variant: "standard",
    phase: "completed",
    progressPct: 100,
    weeksElapsed: 12,
    totalWeeks: 12,
    costOverrunMultiplier: 1,
    startedTick: 0,
    completedTick: 12,
    hasIdealTraitBonus: false,
  });

const withCompletedProject = (
  country: CountryRuntimeState,
  regionId: string,
  definitionId: string,
  kind?: string,
): CountryRuntimeState => {
  const regions = country.regions ?? [];
  const nextRegions: RegionRuntimeState[] = regions.map((region) =>
    region.id === regionId
      ? {
          ...region,
          megaprojects: [
            ...region.megaprojects,
            completedProject(definitionId, regionId, kind ?? "regional_project"),
          ],
        }
      : { ...region, megaprojects: region.megaprojects.map((project) => ({ ...project })) },
  );
  return { ...country, regions: nextRegions };
};

const cabinetV2WithCompetence = (competence: 1 | 3 | 5): CabinetStateV2 =>
  CabinetStateV2Schema.parse({
    finance: {
      minister: {
        id: "min-fin",
        name: "Ministra de Hacienda",
        portfolio: "finance",
        competence,
        integrity: 3,
        ideology: { economic: 0, institutional: 0 },
        trait: "technocrat",
      },
      mandate: "balanced_growth",
      delegated: false,
      lastActionTick: -1,
    },
    infrastructure: {
      minister: {
        id: "min-infra",
        name: "Ministro de Infraestructura",
        portfolio: "infrastructure",
        competence,
        integrity: 3,
        ideology: { economic: 0, institutional: 0 },
        trait: "reformer",
      },
      mandate: "megaproject_push",
      delegated: false,
      lastActionTick: -1,
    },
    interior: {
      minister: {
        id: "min-int",
        name: "Ministra de Interior",
        portfolio: "interior",
        competence,
        integrity: 3,
        ideology: { economic: 0, institutional: 0 },
        trait: "technocrat",
      },
      mandate: "rule_of_law",
      delegated: false,
      lastActionTick: -1,
    },
    foreignTrade: {
      minister: {
        id: "min-ext",
        name: "Ministro de Comercio",
        portfolio: "foreignTrade",
        competence,
        integrity: 3,
        ideology: { economic: 0, institutional: 0 },
        trait: "technocrat",
      },
      mandate: "selective_balance",
      delegated: false,
      lastActionTick: -1,
    },
  });

const legacyCabinetWithCompetence = (competence: number): CabinetState => ({
  finance: {
    minister: {
      id: "legacy-fin",
      name: "Ministro Legacy",
      ministry: "finance",
      competence,
      integrity: 50,
      ideology: { economic: 0, institutional: 0 },
    },
    mandate: "balanced_budget",
    delegated: false,
    lastActionTick: -1,
  },
});

const withEducationBudget = (
  country: CountryRuntimeState,
  level: BudgetLevel,
): CountryRuntimeState => {
  const policies: DiscretePoliciesState = country.discretePolicies ?? {
    taxLevel: "standard",
    monetaryStance: "neutral",
    tradeStance: "selective_openness",
    budgetLevels: {
      infrastructure: "maintenance",
      welfare: "maintenance",
      educationScience: "maintenance",
      securityJustice: "maintenance",
      defense: "maintenance",
    },
    cooldowns: {
      taxLevel: 0,
      monetaryStance: 0,
      tradeStance: 0,
      infrastructure: 0,
      welfare: 0,
      educationScience: 0,
      securityJustice: 0,
      defense: 0,
    },
    lastTaxChangeDelta: 0,
  };
  return {
    ...country,
    discretePolicies: {
      ...policies,
      budgetLevels: { ...policies.budgetLevels, educationScience: level },
    },
  };
};

describe("Capa 2 — Ola 2 — Motor de Investigación Híbrida (Tarea 2.2)", () => {
  it("inicializa Era I con hasta 3 opciones por rama de forma determinista e inmutable", () => {
    const beforeCountry = cloneMap(baseCountry);
    const first = createInitialCountryTechnologyState(baseCountry, createRng("seed-init"));
    const second = createInitialCountryTechnologyState(baseCountry, createRng("seed-init"));

    expect(first).toEqual(second);
    expect(first.currentEra).toBe(1);
    expect(first.unlockedTechIds).toEqual([]);
    expect(first.activeResearchByBranch).toEqual({
      economy_industry: null,
      society_state: null,
      cyber_defense: null,
    });
    for (const branch of TECH_BRANCHES) {
      const choices = first.offeredChoicesByBranch[branch];
      expect(choices.length).toBeLessThanOrEqual(3);
      expect(choices.length).toBeGreaterThan(0);
      expect(new Set(choices).size).toBe(choices.length);
    }
    expect(first.sciencePointsPerWeek).toBeGreaterThan(0);
    expect(baseCountry).toEqual(beforeCountry);
  });

  it("calcula ciencia semanal con desglose causal exacto y etiquetas legibles en español", () => {
    const result = computeWeeklySciencePoints(baseCountry);
    expect(result.sciencePointsPerWeek).toBeGreaterThan(0);
    expect(Number.isFinite(result.sciencePointsPerWeek)).toBe(true);
    expect(result.metric.value).toBeCloseTo(result.sciencePointsPerWeek, 10);
    expect(result.metric.previous).toBe(0);

    const driverSum = result.metric.drivers.reduce((sum, driver) => sum + driver.delta, 0);
    expect(driverSum).toBeCloseTo(result.sciencePointsPerWeek, 8);
    expect(result.metric.drivers.some((driver) => driver.id === "base_nacional")).toBe(true);
    expect(result.metric.drivers.every((driver) => driver.label.trim().length > 0)).toBe(true);
    const expansion = computeWeeklySciencePoints(
      withEducationBudget(baseCountry, "expansion"),
    );
    expect(
      expansion.metric.drivers.some((driver) => driver.label.includes("Educación y Ciencia")),
    ).toBe(true);
  });

  it("aplica los factores causales: régimen, presupuesto, polos, megaproyectos, ministros y pasivas", () => {
    const baseline = computeWeeklySciencePoints(baseCountry).sciencePointsPerWeek;

    const democracyState: CountryRuntimeState = {
      ...baseCountry,
      politicsV2: baseCountry.politicsV2
        ? { ...baseCountry.politicsV2, regimeType: "democracy" }
        : undefined,
    };
    const autocracyState: CountryRuntimeState = {
      ...baseCountry,
      politicsV2: baseCountry.politicsV2
        ? { ...baseCountry.politicsV2, regimeType: "autocracy" }
        : undefined,
    };
    const democracy = computeWeeklySciencePoints(democracyState).sciencePointsPerWeek;
    const autocracy = computeWeeklySciencePoints(autocracyState).sciencePointsPerWeek;
    const hybrid = computeWeeklySciencePoints(baseCountry, { regimeType: "hybrid" })
      .sciencePointsPerWeek;
    expect(democracy).toBeGreaterThan(hybrid);
    expect(hybrid).toBeGreaterThan(autocracy);

    const austerity = withEducationBudget(baseCountry, "austerity");
    const priority = withEducationBudget(baseCountry, "national_priority");
    expect(computeWeeklySciencePoints(priority).sciencePointsPerWeek).toBeGreaterThan(
      computeWeeklySciencePoints(austerity).sciencePointsPerWeek,
    );

    const noPoliciesLow: CountryRuntimeState = {
      ...baseCountry,
      fiscal: {
        ...baseCountry.fiscal,
        budgetPctGdp: {
          ...baseCountry.fiscal.budgetPctGdp,
          education: 0.01,
          researchAndDev: 0,
        },
      },
    };
    delete noPoliciesLow.discretePolicies;
    const noPoliciesHigh: CountryRuntimeState = {
      ...noPoliciesLow,
      fiscal: {
        ...noPoliciesLow.fiscal,
        budgetPctGdp: {
          ...noPoliciesLow.fiscal.budgetPctGdp,
          education: 0.09,
          researchAndDev: 0.03,
        },
      },
    };
    expect(computeWeeklySciencePoints(noPoliciesHigh).sciencePointsPerWeek).toBeGreaterThan(
      computeWeeklySciencePoints(noPoliciesLow).sciencePointsPerWeek,
    );

    const withUniversityHub = withCompletedProject(
      baseCountry,
      "col_bogota",
      "tech_university_hub",
    );
    expect(computeWeeklySciencePoints(withUniversityHub).sciencePointsPerWeek).toBeGreaterThan(
      baseline,
    );

    const withScienceUnique = withCompletedProject(
      baseCountry,
      "col_orinoquia",
      "col_datacenters_orinoquia",
      "unique_megaproject",
    );
    expect(computeWeeklySciencePoints(withScienceUnique).sciencePointsPerWeek).toBeGreaterThan(
      baseline,
    );

    const highCabinet = computeWeeklySciencePoints(baseCountry, {
      cabinetV2: cabinetV2WithCompetence(5),
    }).sciencePointsPerWeek;
    const lowCabinet = computeWeeklySciencePoints(baseCountry, {
      cabinetV2: cabinetV2WithCompetence(1),
    }).sciencePointsPerWeek;
    expect(highCabinet).toBeGreaterThan(lowCabinet);

    const legacyCountry: CountryRuntimeState = { ...baseCountry };
    delete legacyCountry.cabinetV2;
    const legacyHigh = computeWeeklySciencePoints(legacyCountry, {
      cabinet: legacyCabinetWithCompetence(90),
    }).sciencePointsPerWeek;
    const legacyLow = computeWeeklySciencePoints(legacyCountry, {
      cabinet: legacyCabinetWithCompetence(10),
    }).sciencePointsPerWeek;
    expect(legacyHigh).toBeGreaterThan(legacyLow);

    const withPassive = computeWeeklySciencePoints(baseCountry, {
      unlockedTechIds: ["tech_e1_digital_networks"],
    }).sciencePointsPerWeek;
    expect(withPassive).toBeGreaterThan(baseline);
  });

  it("agrega efectos pasivos de tecnologías desbloqueadas de forma pura", () => {
    const aggregate = aggregateTechPassiveEffects(
      ["tech_e2_cyber_ai", "tech_e1_digital_networks", "tech_e1_digital_networks"],
      baseCatalog,
    );
    expect(aggregate.scienceRateMultiplier).toBeCloseTo(1.02 * 1.04, 5);
    expect(aggregate.cyberCapacityBonus).toBe(12);
    expect(aggregate.gdpGrowthAnnual).toBe(0);
    expect(aggregate.energyEfficiency).toBe(1);
    expect(aggregateTechPassiveEffects([], baseCatalog)).toEqual({
      scienceRateMultiplier: 1,
      gdpGrowthAnnual: 0,
      cyberCapacityBonus: 0,
      energyEfficiency: 1,
      megaprojectSpeedBonus: 0,
    });
  });

  it("sortea el mazo ponderando por drawWeights (rasgos, leyes, recursos y presupuesto) sin mutar estado", () => {
    const traitCatalog: TechCatalog = [
      makeTech("tech_e1_favored", {
        drawWeights: [{ regionTrait: "university_hub", multiplier: 5 }],
      }),
      makeTech("tech_e1_plain"),
    ];
    const state = baseTechnologyState();
    let favoredFirst = 0;
    for (let seed = 1; seed <= 160; seed += 1) {
      const choices = drawBranchOptions(
        baseCountry,
        state,
        "economy_industry",
        { catalog: traitCatalog },
        createRng(`draw-trait-${seed}`),
      );
      expect(choices).toHaveLength(2);
      if (choices[0] === "tech_e1_favored") favoredFirst += 1;
    }
    expect(favoredFirst).toBeGreaterThan(105);

    const contextCatalog: TechCatalog = [
      makeTech("tech_e1_law", {
        drawWeights: [{ lawId: "energy_mixed_transition", multiplier: 5 }],
      }),
      makeTech("tech_e1_plain"),
    ];
    let lawFirst = 0;
    for (let seed = 1; seed <= 120; seed += 1) {
      const choices = drawBranchOptions(
        baseCountry,
        state,
        "economy_industry",
        { catalog: contextCatalog },
        createRng(`draw-law-${seed}`),
      );
      if (choices[0] === "tech_e1_law") lawFirst += 1;
    }
    expect(lawFirst).toBeGreaterThan(75);

    const resourceCatalog: TechCatalog = [
      makeTech("tech_e1_resource", {
        drawWeights: [
          { strategicResource: "energy", condition: "deficit", multiplier: 5 },
        ],
      }),
      makeTech("tech_e1_plain"),
    ];
    let resourceFirst = 0;
    for (let seed = 1; seed <= 120; seed += 1) {
      const choices = drawBranchOptions(
        baseCountry,
        state,
        "economy_industry",
        {
          catalog: resourceCatalog,
          strategicResourceConditions: { energy: "deficit" },
        },
        createRng(`draw-resource-${seed}`),
      );
      if (choices[0] === "tech_e1_resource") resourceFirst += 1;
    }
    expect(resourceFirst).toBeGreaterThan(75);

    const budgetCatalog: TechCatalog = [
      makeTech("tech_e1_budget", {
        drawWeights: [
          { budgetBlock: "educationScience", minBudgetLevel: "national_priority", multiplier: 5 },
        ],
      }),
      makeTech("tech_e1_plain"),
    ];
    const budgetCountry = withEducationBudget(baseCountry, "national_priority");
    let budgetFirst = 0;
    for (let seed = 1; seed <= 120; seed += 1) {
      const choices = drawBranchOptions(
        budgetCountry,
        state,
        "economy_industry",
        { catalog: budgetCatalog },
        createRng(`draw-budget-${seed}`),
      );
      if (choices[0] === "tech_e1_budget") budgetFirst += 1;
    }
    expect(budgetFirst).toBeGreaterThan(75);
  });

  it("selecciona tecnología validando rama, prerequisitos, era y oferta sin mutar", () => {
    const state = createInitialCountryTechnologyState(baseCountry, createRng("select-seed"));
    const snapshot = cloneMap(state);
    const offeredBranch: TechBranch = "economy_industry";
    const techId = state.offeredChoicesByBranch[offeredBranch][0];
    expect(techId).toBeDefined();
    if (techId === undefined) return;

    const selected = selectTechForBranch(state, offeredBranch, techId, baseCatalog);
    expect(selected.ok).toBe(true);
    if (selected.ok) {
      expect(selected.techState.activeResearchByBranch[offeredBranch]).toEqual({
        techId,
        progressPoints: 0,
      });
    }
    expect(state).toEqual(snapshot);

    const busy = selectTechForBranch(state, offeredBranch, techId, baseCatalog);
    if (busy.ok) {
      const busyAgain = selectTechForBranch(
        busy.techState,
        offeredBranch,
        techId,
        baseCatalog,
      );
      expect(busyAgain.ok).toBe(false);
      if (!busyAgain.ok) expect(busyAgain.reason).toBe("branch_busy");
    }

    const unknown = selectTechForBranch(state, offeredBranch, "tech_e1_inexistente", baseCatalog);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.reason).toBe("unknown_tech");

    const wrongBranch = selectTechForBranch(
      state,
      "society_state",
      "tech_e1_digital_networks",
      baseCatalog,
    );
    expect(wrongBranch.ok).toBe(false);
    if (!wrongBranch.ok) expect(wrongBranch.reason).toBe("wrong_branch");

    const alreadyUnlocked = selectTechForBranch(
      baseTechnologyState({ unlockedTechIds: ["tech_e1_digital_networks"] }),
      "economy_industry",
      "tech_e1_digital_networks",
      baseCatalog,
    );
    expect(alreadyUnlocked.ok).toBe(false);
    if (!alreadyUnlocked.ok) expect(alreadyUnlocked.reason).toBe("already_unlocked");

    const eraLocked = selectTechForBranch(
      state,
      "economy_industry",
      "tech_e2_energy_fusion",
      baseCatalog,
    );
    expect(eraLocked.ok).toBe(false);
    if (!eraLocked.ok) expect(eraLocked.reason).toBe("era_locked");

    const missingPrereq = selectTechForBranch(
      state,
      "economy_industry",
      "tech_e1_advanced_manufacturing",
      baseCatalog,
    );
    expect(missingPrereq.ok).toBe(false);
    if (!missingPrereq.ok) expect(missingPrereq.reason).toBe("missing_prerequisites");

    const eligibleNotOffered = selectTechForBranch(
      baseTechnologyState(),
      "economy_industry",
      "tech_e1_digital_networks",
      baseCatalog,
    );
    expect(eligibleNotOffered.ok).toBe(true);
  });

  it("paso semanal determinista, inmutable, con notificaciones y desbloqueos concretos", () => {
    const state = baseTechnologyState({
      activeResearchByBranch: {
        economy_industry: { techId: "tech_e1_digital_networks", progressPoints: 39.99 },
        society_state: { techId: "tech_e1_social_state", progressPoints: 0 },
        cyber_defense: null,
      },
      offeredChoicesByBranch: {
        economy_industry: ["tech_e1_digital_networks"],
        society_state: ["tech_e1_social_state"],
        cyber_defense: ["tech_e1_cyber_defense"],
      },
    });
    const beforeState = cloneMap(state);
    const beforeCountry = cloneMap(baseCountry);
    const beforeCatalog = cloneMap(baseCatalog);

    const first = stepTechnology(baseCountry, state, { tick: 10 }, createRng("step-seed"));
    const second = stepTechnology(baseCountry, state, { tick: 10 }, createRng("step-seed"));

    expect(first).toEqual(second);
    expect(state).toEqual(beforeState);
    expect(baseCountry).toEqual(beforeCountry);
    expect(baseCatalog).toEqual(beforeCatalog);

    expect(first.completedTechIds).toEqual(["tech_e1_digital_networks"]);
    expect(first.techState.unlockedTechIds).toContain("tech_e1_digital_networks");
    expect(first.techState.activeResearchByBranch.economy_industry).toBeNull();
    expect(first.techState.activeResearchByBranch.society_state?.progressPoints).toBeGreaterThan(0);
    expect(first.unlockedProjectUpgrades).toContain("digital_state_platform");
    expect(first.triggeredEventId).toBe("digital_id_rollout");
    expect(first.inboxNotifications.length).toBeGreaterThanOrEqual(1);
    expect(first.inboxNotifications[0]?.title).toContain("Redes Digitales Nacionales");
    expect(first.techState.offeredChoicesByBranch.economy_industry.length).toBeGreaterThan(0);
    expect(first.scienceMetric.drivers.reduce((sum, driver) => sum + driver.delta, 0)).toBeCloseTo(
      first.sciencePointsPerWeek,
      8,
    );
  });

  it("consume el bono de Espionaje Tecnológico de forma segura e inmutable", () => {
    const techId = "tech_e1_advanced_manufacturing";
    const baseState = baseTechnologyState({
      unlockedTechIds: ["tech_e1_digital_networks"],
      activeResearchByBranch: {
        economy_industry: { techId, progressPoints: 0 },
        society_state: null,
        cyber_defense: null,
      },
    });
    const espionageState: CountryTechnologyState = {
      ...baseState,
      espionageBonusByTechId: { [techId]: 0.5 },
    };
    const snapshot = cloneMap(espionageState);
    const withoutBonus = stepTechnology(baseCountry, baseState, { tick: 4 }, createRng("esp-0"));
    const withBonus = stepTechnology(
      baseCountry,
      espionageState,
      { tick: 4 },
      createRng("esp-0"),
    );
    expect(espionageState).toEqual(snapshot);
    expect(withBonus.techState.activeResearchByBranch.economy_industry?.progressPoints).toBeGreaterThan(
      (withoutBonus.techState.activeResearchByBranch.economy_industry?.progressPoints ?? 0) + 10,
    );
    expect(withBonus.techState.espionageBonusByTechId).toBeUndefined();
  });

  it("desbloquea col_datacenters_orinoquia en canStartUniqueMegaproject tras investigar su tecnología", () => {
    const techId = "tech_e2_cyber_datacenters";
    const tech = baseCatalog.find((candidate) => candidate.id === techId);
    expect(tech?.unlocksUniqueMegaprojectIds).toContain("col_datacenters_orinoquia");

    const regionsBefore = baseCountry.regions ?? [];
    const notUnlocked = canStartUniqueMegaproject(
      baseCountry,
      world,
      regionsBefore,
      { definitionId: "col_datacenters_orinoquia" },
      { tick: 0, unlockedTechIds: [] },
    );
    expect(notUnlocked.ok).toBe(false);
    if (!notUnlocked.ok) expect(notUnlocked.reason).toBe("tech_required");

    const state = baseTechnologyState({
      currentEra: 2,
      unlockedTechIds: [
        "tech_e1_digital_networks",
        "tech_e1_cyber_defense",
        "tech_e1_cyber_intelligence",
        "tech_e1_data_sovereignty",
      ],
      activeResearchByBranch: {
        economy_industry: null,
        society_state: null,
        cyber_defense: { techId, progressPoints: 89.99 },
      },
    });
    const step = stepTechnology(baseCountry, state, { tick: 24 }, createRng("datacenters"));
    expect(step.completedTechIds).toContain(techId);
    expect(step.unlockedUniqueMegaprojectIds).toContain("col_datacenters_orinoquia");
    expect(step.techState.unlockedTechIds).toContain(techId);

    const countryAfter: CountryRuntimeState = {
      ...baseCountry,
      unlockedTechIds: step.techState.unlockedTechIds,
    };
    const allowed = canStartUniqueMegaproject(
      countryAfter,
      world,
      countryAfter.regions ?? [],
      { definitionId: "col_datacenters_orinoquia" },
      { tick: 24 },
    );
    expect(allowed.ok).toBe(true);
    if (allowed.ok) expect(allowed.definition.id).toBe("col_datacenters_orinoquia");
  });

  it("asciende automáticamente a Era II al completar 3 hitos de Era I y refresca opciones", () => {
    const customCatalog: TechCatalog = [
      makeTech("tech_e1_m1", { nodeType: "milestone", branch: "economy_industry" }),
      makeTech("tech_e1_m2", { nodeType: "milestone", branch: "society_state" }),
      makeTech("tech_e1_m3", { nodeType: "milestone", branch: "cyber_defense" }),
      makeTech("tech_e2_future", { nodeType: "milestone", era: 2, branch: "economy_industry" }),
    ];
    const state = baseTechnologyState({
      activeResearchByBranch: {
        economy_industry: { techId: "tech_e1_m1", progressPoints: 9.99 },
        society_state: { techId: "tech_e1_m2", progressPoints: 9.99 },
        cyber_defense: { techId: "tech_e1_m3", progressPoints: 9.99 },
      },
    });
    const result = stepTechnology(
      baseCountry,
      state,
      { tick: 48, catalog: customCatalog },
      createRng("era-transition"),
    );
    expect(result.eraAdvanced).toBe(true);
    expect(result.previousEra).toBe(1);
    expect(result.currentEra).toBe(2);
    expect(result.techState.currentEra).toBe(2);
    expect(result.completedTechIds.sort()).toEqual([
      "tech_e1_m1",
      "tech_e1_m2",
      "tech_e1_m3",
    ]);
    expect(result.inboxNotifications.some((message) => message.title.includes("Era II"))).toBe(
      true,
    );
    expect(result.techState.offeredChoicesByBranch.economy_industry).toContain("tech_e2_future");
  });

  it("rellena la rama libre con una tech cross-branch desbloqueada al completar otra rama", () => {
    const customCatalog: TechCatalog = [
      makeTech("tech_e1_rama_a", { branch: "economy_industry" }),
      makeTech("tech_e1_rama_b", {
        branch: "society_state",
        prerequisites: ["tech_e1_rama_a"],
      }),
    ];
    const state = baseTechnologyState({
      activeResearchByBranch: {
        economy_industry: { techId: "tech_e1_rama_a", progressPoints: 9.99 },
        society_state: null,
        cyber_defense: null,
      },
      offeredChoicesByBranch: {
        economy_industry: [],
        society_state: [],
        cyber_defense: [],
      },
    });
    const snapshot = cloneMap(state);
    const result = stepTechnology(
      baseCountry,
      state,
      { tick: 10, catalog: customCatalog },
      createRng("cross-branch"),
    );
    expect(state).toEqual(snapshot);
    expect(result.completedTechIds).toEqual(["tech_e1_rama_a"]);
    expect(result.techState.offeredChoicesByBranch.society_state).toContain("tech_e1_rama_b");

    const repeat = stepTechnology(
      baseCountry,
      cloneMap(state),
      { tick: 10, catalog: customCatalog },
      createRng("cross-branch"),
    );
    expect(repeat.techState).toEqual(result.techState);
  });

  it("transiciona a Era II con el catálogo real al completar 3 hitos de Era I", () => {
    const state = baseTechnologyState({
      activeResearchByBranch: {
        economy_industry: { techId: "tech_e1_digital_networks", progressPoints: 39.99 },
        society_state: { techId: "tech_e1_social_state", progressPoints: 39.99 },
        cyber_defense: { techId: "tech_e1_cyber_defense", progressPoints: 44.99 },
      },
    });
    const result = stepTechnology(
      baseCountry,
      state,
      { tick: 100 },
      createRng("era-real"),
    );
    expect(result.completedTechIds).toHaveLength(3);
    expect(result.eraAdvanced).toBe(true);
    expect(result.techState.currentEra).toBe(2);
    expect(result.techState.offeredChoicesByBranch.cyber_defense.length).toBeGreaterThan(0);
  });

  it("la IA elige automáticamente de forma estable, priorizando hitos de Era I", () => {
    const choiceState = baseTechnologyState({
      unlockedTechIds: ["tech_e1_digital_networks"],
      offeredChoicesByBranch: {
        economy_industry: ["tech_e1_advanced_manufacturing", "tech_e1_renewable_energy"],
        society_state: [],
        cyber_defense: [],
      },
    });
    const chosen = chooseAiTechForBranch(
      baseCountry,
      choiceState,
      "economy_industry",
      {},
      ENGINE_CONFIG,
    );
    expect(chosen).toBe("tech_e1_renewable_energy");
    expect(
      chooseAiTechForBranch(baseCountry, choiceState, "economy_industry", {}, ENGINE_CONFIG),
    ).toBe(chosen);
    expect(chooseAiTechForBranch(baseCountry, choiceState, "society_state")).toBeUndefined();

    const initial = createInitialCountryTechnologyState(baseCountry, createRng("ai-init"));
    const snapshot = cloneMap(initial);
    const stepped = stepTechnology(
      baseCountry,
      initial,
      { tick: 1, isAi: true },
      createRng("ai-step"),
    );
    expect(initial).toEqual(snapshot);
    for (const branch of TECH_BRANCHES) {
      expect(stepped.techState.activeResearchByBranch[branch]).not.toBeNull();
    }
  });

  it("corre 1500 semanas con IA sin ciclos infinitos, NaN ni mutaciones", () => {
    const rng = createRng("ai-long-run");
    let state = createInitialCountryTechnologyState(baseCountry, createRng("ai-long-init"));
    const beforeCountry = cloneMap(baseCountry);

    for (let tick = 0; tick < 1500; tick += 1) {
      const result = stepTechnology(baseCountry, state, { tick, isAi: true }, rng);
      state = result.techState;
      expect(Number.isFinite(state.sciencePointsPerWeek)).toBe(true);
      expect(state.sciencePointsPerWeek).toBeGreaterThanOrEqual(0);
      expect(state.sciencePointsPerWeek).toBeLessThanOrEqual(
        ENGINE_CONFIG.technology.maxSciencePointsPerWeek,
      );
      for (const branch of TECH_BRANCHES) {
        const active = state.activeResearchByBranch[branch];
        if (active !== null) {
          expect(Number.isFinite(active.progressPoints)).toBe(true);
          expect(active.progressPoints).toBeGreaterThanOrEqual(0);
        }
      }
    }

    expect(state.unlockedTechIds.length).toBeGreaterThan(0);
    expect(state.currentEra).toBe(2);
    expect(baseCountry).toEqual(beforeCountry);
    expect(new Set(state.unlockedTechIds).size).toBe(state.unlockedTechIds.length);
  });

  it("acelera la ciencia con un presupuesto nacional de ciencia personalizado en config", () => {
    const boostedConfig = withTechConfig({ baseSciencePointsPerWeek: 0.5 });
    const base = computeWeeklySciencePoints(baseCountry, {}, ENGINE_CONFIG);
    const boosted = computeWeeklySciencePoints(baseCountry, {}, boostedConfig);
    expect(boosted.sciencePointsPerWeek).toBeGreaterThan(base.sciencePointsPerWeek * 4);

    const state = baseTechnologyState({
      activeResearchByBranch: {
        economy_industry: { techId: "tech_e1_digital_networks", progressPoints: 0 },
        society_state: null,
        cyber_defense: null,
      },
    });
    const result = stepTechnology(
      baseCountry,
      state,
      { tick: 0 },
      createRng("boosted"),
      boostedConfig,
    );
    expect(result.techState.activeResearchByBranch.economy_industry?.progressPoints).toBeGreaterThan(
      0.5,
    );
  });
});
