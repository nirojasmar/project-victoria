import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { stepWorld } from "../src/core/stepWorld";
import { roundTo } from "../src/core/math";
import { createRng } from "../src/core/rng";
import type { MinisterV2 } from "../src/schema/cabinet";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { DiscretePoliciesState } from "../src/schema/discretePolicies";
import { DEFAULT_ENACTED_LAWS, type EnactedLaws } from "../src/schema/reforms";
import {
  MegaprojectDefinitionSchema,
  REGION_TIER_SLOTS,
  type MegaprojectDefinition,
  type RegionRuntimeState,
} from "../src/schema/regions";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { createInitialDiscretePolicies } from "../src/systems/discretePolicies";
import {
  canStartMegaproject,
  canStartUniqueMegaproject,
  cancelMegaproject,
  computeMegaprojectCapacity,
  computeMegaprojectCostBillions,
  createDefaultMegaprojectCatalog,
  createDefaultUniqueMegaprojectCatalog,
  startMegaproject,
  startUniqueMegaproject,
  stepMegaprojects,
  type MegaprojectCatalog,
  type MegaprojectStartContext,
  type StepMegaprojectsContext,
} from "../src/systems/megaprojects";
import { computeProjectBudgetSummary, stepFiscal } from "../src/systems/fiscal";

const profile = CountryProfileSchema.parse(COL);
const world = createInitialWorldState([profile, CountryProfileSchema.parse(ARG)]);
const baseCountryRaw = world.countries[profile.id];
if (baseCountryRaw === undefined) throw new Error("País COL ausente");
const baseCountry: CountryRuntimeState = baseCountryRaw;
const basePolicies = createInitialDiscretePolicies(profile);
const baseLaws: EnactedLaws = profile.initialEnactedLaws ?? DEFAULT_ENACTED_LAWS;

const cloneRegions = (): RegionRuntimeState[] =>
  (profile.regions ?? []).map((region) => ({
    ...region,
    countryId: profile.id,
    tierProgressWeeks: 0,
    megaprojects: region.megaprojects.map((project) => ({ ...project })),
  }));

const withBudget = (
  policies: DiscretePoliciesState,
  budgetLevels: Partial<DiscretePoliciesState["budgetLevels"]>,
): DiscretePoliciesState => ({
  ...policies,
  budgetLevels: { ...policies.budgetLevels, ...budgetLevels },
});

const makeCountry = (
  gdpBillionsUsd: number = baseCountry.economy.gdpBillionsUsd,
  policies: DiscretePoliciesState = basePolicies,
): CountryRuntimeState => ({
  ...baseCountry,
  economy: { ...baseCountry.economy, gdpBillionsUsd },
  discretePolicies: policies,
});

const context = (overrides: Partial<MegaprojectStartContext> = {}): MegaprojectStartContext => ({
  tick: 0,
  discretePolicies: withBudget(basePolicies, { infrastructure: "national_priority" }),
  enactedLaws: baseLaws,
  ...overrides,
});

const stepContext = (
  overrides: Partial<StepMegaprojectsContext> = {},
): StepMegaprojectsContext => ({
  ...context(),
  ...overrides,
});

const withMegaprojectConfig = (
  patch: Partial<Record<keyof EngineConfig["megaprojects"], number>>,
): EngineConfig => ({
  ...ENGINE_CONFIG,
  megaprojects: { ...ENGINE_CONFIG.megaprojects, ...patch } as EngineConfig["megaprojects"],
});

const NO_SIGNALS = withMegaprojectConfig({
  overrunBaseWeeklyProb: 0,
  corruptionBaseWeeklyProb: 0,
  sabotageBaseWeeklyProb: 0,
});

const simpleDefinition = (
  overrides: Partial<MegaprojectDefinition> = {},
): MegaprojectDefinition =>
  MegaprojectDefinitionSchema.parse({
    id: "rail_corridor",
    name: "Proyecto de Prueba",
    description: "Definición de prueba",
    idealTraits: ["agricultural_belt"],
    baseDurationWeeks: 100,
    baseCostBillionsUsd: 4,
    costPctGdpMultiplier: 0,
    annualMaintenancePctGdp: 0.0012,
    allowMultiplePerRegion: false,
    maxPerCountry: 4,
    effects: { regionalOrder: 6, transport: 4 },
    completionApprovalBonus: 3,
    variant: "standard",
    ...overrides,
  });

const catalogWith = (definition: MegaprojectDefinition): MegaprojectCatalog => ({
  ...createDefaultMegaprojectCatalog(),
  [definition.id]: definition,
});

const regionById = (regions: readonly RegionRuntimeState[], id: string): RegionRuntimeState => {
  const region = regions.find((candidate) => candidate.id === id);
  if (region === undefined) throw new Error(`Región ausente: ${id}`);
  return region;
};

const startOrThrow = (
  country: CountryRuntimeState,
  regions: readonly RegionRuntimeState[],
  request: Parameters<typeof startMegaproject>[2],
  ctx: MegaprojectStartContext,
  config: EngineConfig = ENGINE_CONFIG,
) => {
  const result = startMegaproject(country, regions, request, ctx, config);
  if (!result.ok) throw new Error(`Inicio rechazado: ${result.reason}`);
  return result;
};

const minister = (integrity: number, trait: MinisterV2["trait"]): MinisterV2 => ({
  id: "infra_min",
  name: "Ministro de Infraestructura",
  portfolio: "infrastructure",
  competence: 3,
  integrity,
  ideology: { economic: 0, institutional: 0 },
  trait,
});

describe("megaprojects — catálogo y capacidad", () => {
  it("carga por defecto las 8 definiciones validadas", () => {
    const catalog = createDefaultMegaprojectCatalog();
    expect(Object.keys(catalog)).toHaveLength(8);
    expect(catalog.digital_state_platform?.requiresCapital).toBe(true);
    expect(catalog.tech_university_hub?.requiredBudgetMinLevel).toBe("maintenance");
  });

  it("calcula capacidad 1..3 según PIB y bloque Infraestructura", () => {
    const lowGdp = makeCountry(86.19, withBudget(basePolicies, { infrastructure: "austerity" }));
    expect(computeMegaprojectCapacity(lowGdp, withBudget(basePolicies, { infrastructure: "austerity" }))).toBe( ENGINE_CONFIG.megaprojects.minCapacity );
    expect(computeMegaprojectCapacity(lowGdp, withBudget(basePolicies, { infrastructure: "maintenance" }))).toBe(1);
    expect(computeMegaprojectCapacity(lowGdp, withBudget(basePolicies, { infrastructure: "expansion" }))).toBe(2);
    expect(computeMegaprojectCapacity(lowGdp, withBudget(basePolicies, { infrastructure: "national_priority" }))).toBe(3);

    const midGdp = makeCountry(283.52, withBudget(basePolicies, { infrastructure: "austerity" }));
    expect(computeMegaprojectCapacity(midGdp, withBudget(basePolicies, { infrastructure: "austerity" }))).toBe(2);

    const highGdp = makeCountry(599.64, withBudget(basePolicies, { infrastructure: "austerity" }));
    expect(computeMegaprojectCapacity(highGdp, withBudget(basePolicies, { infrastructure: "austerity" }))).toBe(3);
    expect(
      computeMegaprojectCapacity(highGdp, withBudget(basePolicies, { infrastructure: "national_priority" })),
    ).toBe(ENGINE_CONFIG.megaprojects.maxCapacity);
  });

  it("respeta los slots de región por tier (REGION_TIER_SLOTS)", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const cali = regionById(regions, "col_cali");
    expect(cali.tier).toBe(1);
    expect(cali.megaprojects).toHaveLength(0);

    let current = startOrThrow(
      country,
      regions,
      { definitionId: "rail_corridor", regionId: "col_cali" },
      context({ tick: 1 }),
    ).regions;
    current = startOrThrow(
      country,
      current,
      { definitionId: "territorial_control_center", regionId: "col_cali" },
      context({ tick: 2 }),
    ).regions;
    expect(regionById(current, "col_cali").megaprojects).toHaveLength(REGION_TIER_SLOTS[1]);

    const third = canStartMegaproject(
      country,
      current,
      { definitionId: "special_economic_zone", regionId: "col_cali" },
      context({ tick: 3 }),
    );
    expect(third).toMatchObject({ ok: false, reason: "no_free_slot" });
  });
});

describe("megaprojects — validaciones de inicio", () => {
  it("digital_state_platform exige región capital", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const nonCapital = canStartMegaproject(
      country,
      regions,
      { definitionId: "digital_state_platform", regionId: "col_cali" },
      context(),
    );
    expect(nonCapital).toMatchObject({ ok: false, reason: "requires_capital" });

    const capital = canStartMegaproject(
      country,
      regions,
      { definitionId: "digital_state_platform", regionId: "col_bogota" },
      context(),
    );
    expect(capital).toMatchObject({ ok: true });
  });

  it("la variante nuclear exige energy_nuclear_enabled", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const denied = canStartMegaproject(
      country,
      regions,
      { definitionId: "strategic_power_plant", regionId: "col_barranquilla", variant: "nuclear" },
      context(),
    );
    expect(denied).toMatchObject({ ok: false, reason: "nuclear_law_required" });

    const allowed = canStartMegaproject(
      country,
      regions,
      { definitionId: "strategic_power_plant", regionId: "col_barranquilla", variant: "nuclear" },
      context({
        enactedLaws: { ...baseLaws, energy_doctrine: "energy_nuclear_enabled" },
      }),
    );
    expect(allowed).toMatchObject({ ok: true, variant: "nuclear" });
  });

  it("tech_university_hub exige educationScience >= maintenance", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const denied = canStartMegaproject(
      country,
      regions,
      { definitionId: "tech_university_hub", regionId: "col_bogota" },
      context({
        discretePolicies: withBudget(basePolicies, {
          infrastructure: "national_priority",
          educationScience: "austerity",
        }),
      }),
    );
    expect(denied).toMatchObject({ ok: false, reason: "budget_level_too_low" });

    const allowed = canStartMegaproject(
      country,
      regions,
      { definitionId: "tech_university_hub", regionId: "col_bogota" },
      context({
        discretePolicies: withBudget(basePolicies, {
          infrastructure: "national_priority",
          educationScience: "maintenance",
        }),
      }),
    );
    expect(allowed).toMatchObject({ ok: true });
  });

  it("rechaza duplicados en la misma región y exceso de capacidad activa", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const first = startOrThrow(
      country,
      regions,
      { definitionId: "rail_corridor", regionId: "col_medellin" },
      context({ tick: 1 }),
    );
    const duplicate = canStartMegaproject(
      country,
      first.regions,
      { definitionId: "rail_corridor", regionId: "col_medellin" },
      context({ tick: 2 }),
    );
    expect(duplicate).toMatchObject({ ok: false, reason: "duplicate_project" });

    const lowCapacityCountry = makeCountry(86.19, withBudget(basePolicies, { infrastructure: "maintenance" }));
    const capacityCtx = context({
      discretePolicies: withBudget(basePolicies, { infrastructure: "maintenance" }),
    });
    const started = startOrThrow(
      lowCapacityCountry,
      regions,
      { definitionId: "rail_corridor", regionId: "col_medellin" },
      capacityCtx,
    );
    const full = canStartMegaproject(
      lowCapacityCountry,
      started.regions,
      { definitionId: "territorial_control_center", regionId: "col_orinoquia" },
      capacityCtx,
    );
    expect(full).toMatchObject({ ok: false, reason: "capacity_full" });
  });
});

describe("megaprojects — inicio, costo y cancelación", () => {
  it("inicia en Fase 1 con pago inicial y costo semanal, sin mutar entradas", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const snapshot = JSON.stringify(regions);
    const result = startOrThrow(
      country,
      regions,
      { definitionId: "rail_corridor", regionId: "col_medellin" },
      context({ tick: 7 }),
    );
    expect(JSON.stringify(regions)).toBe(snapshot);
    expect(result.regions).not.toBe(regions);
    expect(regionById(regions, "col_medellin").megaprojects).toHaveLength(0);

    expect(result.instance.phase).toBe("phase_1_licensing");
    expect(result.instance.progressPct).toBe(0);
    expect(result.instance.startedTick).toBe(7);
    const breakdown = computeMegaprojectCostBillions(
      createDefaultMegaprojectCatalog().rail_corridor as MegaprojectDefinition,
      country,
      baseLaws,
    );
    expect(result.instance.totalWeeks).toBe(72);
    expect(result.hasIdealTraitBonus).toBe(true);
    expect(result.upfrontCostBillions).toBeCloseTo(breakdown.upfrontCostBillions, 6);
    expect(result.weeklyCostBillions).toBeCloseTo(
      roundTo((breakdown.totalCostBillions * (1 - ENGINE_CONFIG.megaprojects.upfrontPct)) / 72, 6),
      6,
    );
  });

  it("aplica el multiplicador de costo de la ley de mercado vigente", () => {
    const country = makeCountry();
    const definition = createDefaultMegaprojectCatalog().rail_corridor as MegaprojectDefinition;
    const base = computeMegaprojectCostBillions(definition, country, baseLaws);
    const stateCapitalism = computeMegaprojectCostBillions(definition, country, {
      ...baseLaws,
      market_framework: "market_state_capitalism",
    });
    const freeMarket = computeMegaprojectCostBillions(definition, country, {
      ...baseLaws,
      market_framework: "market_free_enterprise",
    });
    const raw = definition.baseCostBillionsUsd + country.economy.gdpBillionsUsd * definition.costPctGdpMultiplier;
    expect(base.totalCostBillions).toBeCloseTo(raw, 6);
    expect(stateCapitalism.totalCostBillions).toBeCloseTo(raw * 0.85, 6);
    expect(freeMarket.totalCostBillions).toBeCloseTo(raw * 1.1, 6);
  });

  it("cancelar libera slot y capacidad, reporta penalización y no muta", () => {
    const country = makeCountry();
    const initial = cloneRegions();
    const started = startOrThrow(
      country,
      initial,
      { definitionId: "rail_corridor", regionId: "col_medellin" },
      context({ tick: 1 }),
    );
    const snapshot = JSON.stringify(started.regions);
    const cancelled = cancelMegaproject(started.regions, started.instance.instanceId);
    expect(JSON.stringify(started.regions)).toBe(snapshot);
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.approvalPenalty).toBe(ENGINE_CONFIG.megaprojects.cancellationApprovalPenalty);
    expect(cancelled.refundPct).toBe(ENGINE_CONFIG.megaprojects.cancellationRefundPct);
    expect(regionById(cancelled.regions, "col_medellin").megaprojects).toHaveLength(0);

    const restart = canStartMegaproject(
      country,
      cancelled.regions,
      { definitionId: "rail_corridor", regionId: "col_medellin" },
      context({ tick: 2 }),
    );
    expect(restart).toMatchObject({ ok: true });

    const missing = cancelMegaproject(cancelled.regions, "inexistente");
    expect(missing.cancelled).toBe(false);
    expect(missing.approvalPenalty).toBe(0);
  });
});

describe("megaprojects — rasgo ideal, fases y señal de inauguración", () => {
  it("bono de rasgo ideal: +25% velocidad y +25% efecto", () => {
    const country = makeCountry();
    const catalog = createDefaultMegaprojectCatalog();
    const ideal = canStartMegaproject(
      country,
      cloneRegions(),
      { definitionId: "rail_corridor", regionId: "col_medellin" },
      context({ catalog }),
    );
    const plain = canStartMegaproject(
      country,
      cloneRegions(),
      { definitionId: "rail_corridor", regionId: "col_barranquilla" },
      context({ catalog }),
    );
    expect(ideal).toMatchObject({ ok: true, hasIdealTraitBonus: true, totalWeeks: 72 });
    expect(plain).toMatchObject({ ok: true, hasIdealTraitBonus: false, totalWeeks: 96 });

    // Definición de 4 semanas con rasgo ideal -> 3 semanas y efectos x1.25.
    const definition = simpleDefinition({
      baseDurationWeeks: 4,
      idealTraits: ["conflict_zone"],
      effects: { regionalOrder: 8, privateDevelopment: 4, transport: 4 },
      completionApprovalBonus: 4,
    });
    const regions = cloneRegions();
    const started = startOrThrow(
      country,
      regions,
      { definitionId: definition.id, regionId: "col_medellin" },
      context({ catalog: catalogWith(definition) }),
      NO_SIGNALS,
    );
    expect(started.instance.totalWeeks).toBe(3);
    expect(started.hasIdealTraitBonus).toBe(true);
    const before = regionById(started.regions, "col_medellin");
    let current = started.regions;
    let step = stepMegaprojects(
      country,
      current,
      stepContext({ tick: 1, catalog: catalogWith(definition) }),
      createRng("ideal"),
      NO_SIGNALS,
    );
    for (let week = 2; week <= 3; week += 1) {
      current = step.regions;
      step = stepMegaprojects(
        country,
        current,
        stepContext({ tick: week, catalog: catalogWith(definition) }),
        createRng("ideal"),
        NO_SIGNALS,
      );
    }
    const after = regionById(step.regions, "col_medellin");
    expect(after.regionalOrder).toBeCloseTo(Math.min(100, before.regionalOrder + 10), 6);
    expect(after.privateDevelopment).toBeCloseTo(Math.min(100, before.privateDevelopment + 5), 6);
    expect(step.approvalBonus).toBeCloseTo(5, 6);
    expect(step.completedEvents).toHaveLength(1);
    expect(step.countryEffects.transport).toBeCloseTo(5, 6);
  });

  it("transiciones exactas 0-25-85-100 y activación en 100% con evento", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 100, completionApprovalBonus: 3.5 });
    const catalog = catalogWith(definition);
    const startTick = 10;
    const started = startOrThrow(
      country,
      cloneRegions(),
      { definitionId: definition.id, regionId: "col_bogota" },
      context({ tick: startTick, catalog }),
      NO_SIGNALS,
    );
    expect(started.hasIdealTraitBonus).toBe(false);
    expect(started.instance.totalWeeks).toBe(100);

    let regions = started.regions;
    let approval = 0;
    let events = 0;
    for (let week = 1; week <= 100; week += 1) {
      const tick = startTick + week;
      const result = stepMegaprojects(
        country,
        regions,
        stepContext({ tick, catalog }),
        createRng("phases"),
        NO_SIGNALS,
      );
      regions = result.regions;
      approval += result.approvalBonus;
      events += result.completedEvents.length;
      const project = regionById(regions, "col_bogota").megaprojects[0];
      if (project === undefined) throw new Error("Proyecto ausente");
      expect(project.progressPct).toBe(week);
      if (week <= 24) expect(project.phase).toBe("phase_1_licensing");
      else if (week <= 84) expect(project.phase).toBe("phase_2_construction");
      else if (week <= 99) expect(project.phase).toBe("phase_3_commissioning");
      else {
        expect(project.phase).toBe("completed");
        expect(project.progressPct).toBe(100);
        expect(project.completedTick).toBe(tick);
        expect(result.completedEvents).toHaveLength(1);
        expect(result.completedEvents[0]?.title).toContain("Inauguración");
      }
    }
    expect(events).toBe(1);
    expect(approval).toBeCloseTo(3.5, 6);
    expect(regionById(regions, "col_bogota").megaprojects[0]?.completedTick).toBe(startTick + 100);
  });

  it("la competencia del ministro acelera o frena el progreso semanal", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 100 });
    const catalog = catalogWith(definition);
    const started = startOrThrow(
      country,
      cloneRegions(),
      { definitionId: definition.id, regionId: "col_bogota" },
      context({ tick: 1, catalog }),
      NO_SIGNALS,
    );
    const fast = stepMegaprojects(
      country,
      started.regions,
      stepContext({ tick: 2, catalog, infrastructureMinister: { ...minister(5, "technocrat"), competence: 5 } }),
      createRng("fast"),
      NO_SIGNALS,
    );
    const slow = stepMegaprojects(
      country,
      started.regions,
      stepContext({ tick: 2, catalog, infrastructureMinister: { ...minister(5, "technocrat"), competence: 1 } }),
      createRng("slow"),
      NO_SIGNALS,
    );
    expect(regionById(fast.regions, "col_bogota").megaprojects[0]?.progressPct).toBeCloseTo(1.1, 6);
    expect(regionById(slow.regions, "col_bogota").megaprojects[0]?.progressPct).toBeCloseTo(0.9, 6);
  });

  it("no duplica el bono de competencia cuando se pasa megaprojectSpeedMultiplier", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 100 });
    const catalog = catalogWith(definition);
    const started = startOrThrow(
      country,
      cloneRegions(),
      { definitionId: definition.id, regionId: "col_bogota" },
      context({ tick: 1, catalog }),
      NO_SIGNALS,
    );
    const result = stepMegaprojects(
      country,
      started.regions,
      stepContext({
        tick: 2,
        catalog,
        infrastructureMinister: { ...minister(5, "technocrat"), competence: 5 },
        megaprojectSpeedMultiplier: 0.9,
      }),
      createRng("no-double-count"),
      NO_SIGNALS,
    );
    expect(regionById(result.regions, "col_bogota").megaprojects[0]?.progressPct).toBeCloseTo(0.9, 6);
  });
});

describe("megaprojects — impacto fiscal durante obra y mantenimiento", () => {
  it("cobra gasto semanal solo durante obra y mantenimiento tras completar", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 10 });
    const catalog = catalogWith(definition);
    const started = startOrThrow(
      country,
      cloneRegions(),
      { definitionId: definition.id, regionId: "col_bogota" },
      context({ tick: 1, catalog }),
      NO_SIGNALS,
    );
    const expectedWeekly = 0.32;

    let regions = started.regions;
    let result = stepMegaprojects(
      country,
      regions,
      stepContext({ tick: 2, catalog }),
      createRng("fiscal"),
      NO_SIGNALS,
    );
    expect(result.weeklyConstructionCostBillions).toBeCloseTo(expectedWeekly, 6);
    expect(result.weeklyMaintenanceCostBillions).toBe(0);
    regions = result.regions;

    for (let week = 2; week <= 10; week += 1) {
      result = stepMegaprojects(
        country,
        regions,
        stepContext({ tick: week + 1, catalog }),
        createRng("fiscal"),
        NO_SIGNALS,
      );
      regions = result.regions;
      if (week < 10) {
        expect(result.weeklyConstructionCostBillions).toBeCloseTo(expectedWeekly, 6);
        expect(result.weeklyMaintenanceCostBillions).toBe(0);
      }
    }
    expect(regionById(regions, "col_bogota").megaprojects[0]?.phase).toBe("completed");
    expect(result.weeklyConstructionCostBillions).toBeCloseTo(expectedWeekly, 6);
    expect(result.weeklyMaintenanceCostBillions).toBe(0);

    const after = stepMegaprojects(
      country,
      regions,
      stepContext({ tick: 100, catalog }),
      createRng("fiscal"),
      NO_SIGNALS,
    );
    expect(after.weeklyConstructionCostBillions).toBe(0);
    expect(after.weeklyMaintenanceCostBillions).toBeCloseTo(
      (definition.annualMaintenancePctGdp * country.economy.gdpBillionsUsd) / ENGINE_CONFIG.time.ticksPerYear,
      5,
    );
  });
});

describe("megaprojects — señales deterministas en Fase 2", () => {
  const phase2Regions = (regionId: string, overrides: Partial<RegionRuntimeState> = {}): RegionRuntimeState[] => {
    const definition = simpleDefinition({ baseDurationWeeks: 100 });
    const country = makeCountry();
    const started = startOrThrow(
      country,
      cloneRegions(),
      { definitionId: definition.id, regionId },
      context({ catalog: catalogWith(definition) }),
      NO_SIGNALS,
    );
    return started.regions.map((region) =>
      region.id === regionId
        ? {
            ...region,
            ...overrides,
            megaprojects: region.megaprojects.map((project) => ({
              ...project,
              phase: "phase_2_construction" as const,
              progressPct: 50,
              weeksElapsed: 50,
            })),
          }
        : region,
    );
  };

  it("sobrecosto incrementa costOverrunMultiplier y encarece semanas siguientes", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 100 });
    const catalog = catalogWith(definition);
    const regions = phase2Regions("col_bogota");
    const config = withMegaprojectConfig({
      overrunBaseWeeklyProb: 1,
      corruptionBaseWeeklyProb: 0,
      sabotageBaseWeeklyProb: 0,
    });
    const hit = stepMegaprojects(
      country,
      regions,
      stepContext({ tick: 60, catalog }),
      createRng("overrun"),
      config,
    );
    expect(hit.signals).toHaveLength(1);
    expect(hit.signals[0]).toMatchObject({
      type: "overcost",
      costOverrunMultiplier: 1.1,
      regionId: "col_bogota",
    });
    expect(regionById(hit.regions, "col_bogota").megaprojects[0]?.costOverrunMultiplier).toBe(1.1);

    const next = stepMegaprojects(
      country,
      hit.regions,
      stepContext({ tick: 61, catalog }),
      createRng("overrun-2"),
      NO_SIGNALS,
    );
    expect(next.weeklyConstructionCostBillions).toBeCloseTo(0.032 * 1.1, 6);
  });

  it("corrupción es más frecuente con baja integrity o rasgo hidden_corrupt", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 1000 });
    const catalog = catalogWith(definition);
    const regions = phase2Regions("col_bogota");
    const config = withMegaprojectConfig({
      overrunBaseWeeklyProb: 0,
      corruptionBaseWeeklyProb: 0.2,
      sabotageBaseWeeklyProb: 0,
    });

    const countCorruption = (infraMinister: MinisterV2): number => {
      let count = 0;
      for (let seed = 0; seed < 200; seed += 1) {
        const result = stepMegaprojects(
          country,
          regions,
          stepContext({ tick: 60, catalog, infrastructureMinister: infraMinister }),
          createRng(`corr-${seed}`),
          config,
        );
        if (result.signals.some((signal) => signal.type === "corruption")) count += 1;
      }
      return count;
    };

    const lowIntegrity = countCorruption(minister(1, "technocrat"));
    const highIntegrity = countCorruption(minister(5, "technocrat"));
    const hiddenCorrupt = countCorruption(minister(5, "hidden_corrupt"));
    expect(lowIntegrity).toBeGreaterThan(highIntegrity);
    expect(hiddenCorrupt).toBeGreaterThan(highIntegrity);
  });

  it("sabotaje solo ocurre con regionalOrder < 45", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 1000 });
    const catalog = catalogWith(definition);
    const config = withMegaprojectConfig({
      overrunBaseWeeklyProb: 0,
      corruptionBaseWeeklyProb: 0,
      sabotageBaseWeeklyProb: 1,
    });

    const safe = stepMegaprojects(
      country,
      phase2Regions("col_bogota", { regionalOrder: 45 }),
      stepContext({ tick: 60, catalog }),
      createRng("sabotage-safe"),
      config,
    );
    expect(safe.signals).toHaveLength(0);

    const unsafe = stepMegaprojects(
      country,
      phase2Regions("col_bogota", { regionalOrder: 44.9 }),
      stepContext({ tick: 60, catalog }),
      createRng("sabotage-unsafe"),
      config,
    );
    expect(unsafe.signals.map((signal) => signal.type)).toEqual(["sabotage"]);
  });
});

describe("megaprojects — pureza, inmutabilidad y determinismo", () => {
  it("misma semilla y mismo estado producen resultados idénticos sin mutar entradas", () => {
    const country = makeCountry();
    const definition = simpleDefinition({ baseDurationWeeks: 1000 });
    const catalog = catalogWith(definition);
    const regions: RegionRuntimeState[] = (() => {
      const started = startOrThrow(
        country,
        cloneRegions(),
        { definitionId: definition.id, regionId: "col_medellin" },
        context({ catalog }),
        NO_SIGNALS,
      );
      return started.regions.map((region) => ({
        ...region,
        regionalOrder: 30,
        megaprojects: region.megaprojects.map((project) => ({
          ...project,
          phase: "phase_2_construction" as const,
          progressPct: 30,
          weeksElapsed: 30,
        })),
      }));
    })();
    const countrySnapshot = JSON.stringify(country);
    const regionsSnapshot = JSON.stringify(regions);
    const catalogSnapshot = JSON.stringify(catalog);
    const config = withMegaprojectConfig({
      overrunBaseWeeklyProb: 0.1,
      corruptionBaseWeeklyProb: 0.2,
      sabotageBaseWeeklyProb: 0.1,
    });

    const run = () => {
      let current = regions;
      const results = [];
      for (let week = 0; week < 40; week += 1) {
        const result = stepMegaprojects(
          country,
          current,
          stepContext({ tick: 10 + week, catalog }),
          createRng("determinism-seed"),
          config,
        );
        results.push(result);
        current = result.regions;
      }
      return results;
    };

    const first = run();
    const second = run();
    expect(second).toEqual(first);
    expect(JSON.stringify(country)).toBe(countrySnapshot);
    expect(JSON.stringify(regions)).toBe(regionsSnapshot);
    expect(JSON.stringify(catalog)).toBe(catalogSnapshot);
    expect(first.some((result) => result.signals.length > 0)).toBe(true);
    expect(regionById(regions, "col_medellin").megaprojects[0]?.progressPct).toBe(30);
  });
});

describe("megaprojects únicos — Capa 2", () => {
  const uniqueCatalog = createDefaultUniqueMegaprojectCatalog();
  const tech = "tech_e2_cyber_datacenters";

  it("bloquea col_datacenters_orinoquia sin tecnología y la habilita con tecnología", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const blocked = canStartUniqueMegaproject(
      country,
      world,
      regions,
      { definitionId: "col_datacenters_orinoquia", regionId: "col_orinoquia" },
      context({ uniqueCatalog, unlockedTechIds: [] }),
    );
    expect(blocked).toMatchObject({ ok: false, reason: "tech_required" });
    if (!blocked.ok) expect(blocked.message).toContain(tech);

    const enabled = canStartUniqueMegaproject(
      country,
      world,
      regions,
      { definitionId: "col_datacenters_orinoquia", regionId: "col_orinoquia" },
      context({ uniqueCatalog, unlockedTechIds: [tech] }),
    );
    expect(enabled).toMatchObject({ ok: true });
  });

  it("valida ley requerida y región exacta", () => {
    const argProfile = CountryProfileSchema.parse(ARG);
    const argCountry = world.countries.ARG;
    if (argCountry === undefined) throw new Error("País ARG ausente");
    const argRegions = (argProfile.regions ?? []).map((region) => ({
      ...region,
      countryId: argProfile.id,
      tierProgressWeeks: 0,
      megaprojects: region.megaprojects.map((project) => ({ ...project })),
    }));
    const denied = canStartUniqueMegaproject(
      argCountry,
      world,
      argRegions,
      { definitionId: "arg_atucha_ii_nuclear", regionId: "arg_buenos_aires" },
      context({ uniqueCatalog, enactedLaws: baseLaws }),
    );
    expect(denied).toMatchObject({ ok: false, reason: "law_required" });
    const allowed = canStartUniqueMegaproject(
      argCountry,
      world,
      argRegions,
      { definitionId: "arg_atucha_ii_nuclear", regionId: "arg_buenos_aires" },
      context({
        uniqueCatalog,
        enactedLaws: { ...baseLaws, energy_doctrine: "energy_nuclear_enabled" },
      }),
    );
    expect(allowed).toMatchObject({ ok: true });

    const wrongRegion = canStartUniqueMegaproject(
      makeCountry(),
      world,
      cloneRegions(),
      { definitionId: "col_tunel_la_linea", regionId: "col_cali" },
      context({ uniqueCatalog }),
    );
    expect(wrongRegion).toMatchObject({ ok: false, reason: "wrong_region" });
  });

  it("garantiza unicidad global (máximo 1) y crea la entrada de Journal", () => {
    const country = makeCountry();
    const regions = cloneRegions();
    const first = startUniqueMegaproject(
      country,
      world,
      regions,
      { definitionId: "col_tunel_la_linea", regionId: "col_bogota" },
      context({ uniqueCatalog, tick: 1 }),
    );
    if (!first.ok) throw new Error(first.message);
    expect(first.instance.kind).toBe("unique_megaproject");
    expect(first.upfrontCostBillions).toBeGreaterThan(0);
    expect(first.country.journalEntries.some((e) => e.id === "journal_col_la_linea" && e.status === "active")).toBe(true);

    const second = startUniqueMegaproject(
      first.country,
      world,
      first.regions,
      { definitionId: "col_tunel_la_linea", regionId: "col_bogota" },
      context({ uniqueCatalog, tick: 2 }),
    );
    expect(second).toMatchObject({ ok: false, reason: "unique_limit_reached" });
  });

  it("avanza fases, actualiza Journal y otorga prestigio al inaugurar", () => {
    const base = uniqueCatalog.col_tunel_la_linea;
    if (base === undefined) throw new Error("Obra única base ausente");
    const shortCatalog = {
      ...uniqueCatalog,
      col_tunel_la_linea: { ...base, baseDurationWeeks: 2 },
    };
    const started = startUniqueMegaproject(
      makeCountry(),
      world,
      cloneRegions(),
      { definitionId: "col_tunel_la_linea", regionId: "col_bogota" },
      context({ uniqueCatalog: shortCatalog, tick: 0 }),
    );
    if (!started.ok) throw new Error(started.message);
    const first = stepMegaprojects(
      started.country,
      started.regions,
      stepContext({ tick: 1, uniqueCatalog: shortCatalog, megaprojectSpeedMultiplier: 1 }),
      createRng("unique-progress"),
      NO_SIGNALS,
    );
    const midEntry = first.journalEntries.find((e) => e.id === "journal_col_la_linea");
    expect(midEntry?.status).toBe("active");
    expect(midEntry?.progressPct).toBeGreaterThan(0);
    expect(midEntry?.progressPct).toBeLessThan(100);
    expect(first.prestigeBonus).toBe(0);

    const second = stepMegaprojects(
      started.country,
      first.regions,
      stepContext({ tick: 2, uniqueCatalog: shortCatalog, megaprojectSpeedMultiplier: 1 }),
      createRng("unique-progress-2"),
      NO_SIGNALS,
    );
    const doneEntry = second.journalEntries.find((e) => e.id === "journal_col_la_linea");
    expect(doneEntry?.status).toBe("completed");
    expect(doneEntry?.progressPct).toBe(100);
    expect(second.completedJournalEntries.map((e) => e.id)).toContain("journal_col_la_linea");
    expect(second.prestigeBonus).toBe(1.5);
    expect(second.completedEvents.some((e) => e.definitionId === "col_tunel_la_linea")).toBe(true);

    const stepConfig = {
      ...ENGINE_CONFIG,
      stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
    } as unknown as EngineConfig;
    const oneTickCatalog = {
      ...uniqueCatalog,
      col_tunel_la_linea: { ...base, baseDurationWeeks: 1 },
    };
    const out = stepWorld(
      world,
      { COL: { startUniqueMegaproject: { definitionId: "col_tunel_la_linea" } } },
      createRng("unique-world"),
      { config: stepConfig, playerCountryId: "COL", uniqueMegaprojectCatalog: oneTickCatalog },
    );
    const col = out.world.countries.COL;
    expect(col?.prestige).toBe(1.5);
    expect(col?.journalEntries.find((e) => e.id === "journal_col_la_linea")?.status).toBe("completed");
  });

  it("cobra exactamente en stepFiscal y coincide con computeProjectBudgetSummary", () => {
    const started = startUniqueMegaproject(
      makeCountry(),
      world,
      cloneRegions(),
      { definitionId: "col_tunel_la_linea", regionId: "col_bogota" },
      context({ uniqueCatalog, tick: 0 }),
    );
    if (!started.ok) throw new Error(started.message);
    const progressed = stepMegaprojects(
      started.country,
      started.regions,
      stepContext({ tick: 1, uniqueCatalog, megaprojectSpeedMultiplier: 1 }),
      createRng("unique-fiscal"),
      NO_SIGNALS,
    );
    const regions = progressed.regions;
    const weekly = progressed.weeklyConstructionCostBillions;
    expect(weekly).toBe(started.weeklyCostBillions);

    const countryWithRegions: CountryRuntimeState = { ...started.country, regions };
    const tariffRevenueMonthly =
      (countryWithRegions.trade.importsBillionsUsd / ENGINE_CONFIG.time.ticksPerYear) *
      countryWithRegions.trade.avgTariffRate;
    const baseline = stepFiscal(
      countryWithRegions,
      world.global,
      { tariffRevenueMonthly },
      ENGINE_CONFIG,
    );
    const charged = stepFiscal(
      countryWithRegions,
      world.global,
      { tariffRevenueMonthly, megaprojectConstructionCostBillionsUsd: weekly },
      ENGINE_CONFIG,
    );
    expect(charged.fiscalBalanceMetric.value).toBeCloseTo(baseline.fiscalBalanceMetric.value - weekly, 10);

    const summary = computeProjectBudgetSummary(
      { ...countryWithRegions, lastFiscalBalanceBillions: charged.fiscalBalanceMetric.value },
      world,
      ENGINE_CONFIG,
    );
    expect(summary.activeConstructionAnnualCostBillions).toBeCloseTo(weekly * ENGINE_CONFIG.time.ticksPerYear, 6);
    expect(summary.completedMaintenanceAnnualCostBillions).toBe(0);
    expect(summary.netAnnualFiscalBalanceBillions).toBeCloseTo(charged.fiscalBalanceMetric.value * ENGINE_CONFIG.time.ticksPerYear, 4);
    expect(summary.baseAnnualFiscalBalanceBillions).toBeCloseTo(baseline.fiscalBalanceMetric.value * ENGINE_CONFIG.time.ticksPerYear, 4);
    expect(summary.activeSlotsUsed).toBe(1);
    expect(summary.maxConcurrentSlots).toBe(computeMegaprojectCapacity(makeCountry()));
  });

  it("mantiene invariante el saldo base al iniciar una obra sin tick fiscal nuevo", () => {
    const beforeCountry = makeCountry();
    const beforeRegions = cloneRegions();
    const worldBefore: typeof world = {
      ...world,
      countries: { ...world.countries, COL: beforeCountry },
    };
    const before = computeProjectBudgetSummary(
      { ...beforeCountry, regions: beforeRegions },
      worldBefore,
      ENGINE_CONFIG,
    );

    const started = startMegaproject(
      beforeCountry,
      beforeRegions,
      { definitionId: "rail_corridor", regionId: "col_bogota" },
      context(),
      ENGINE_CONFIG,
    );
    if (!started.ok) throw new Error(started.message);
    const afterCountry: CountryRuntimeState = { ...beforeCountry, regions: started.regions };
    const worldAfter: typeof world = {
      ...world,
      countries: { ...world.countries, COL: afterCountry },
    };
    const after = computeProjectBudgetSummary(afterCountry, worldAfter, ENGINE_CONFIG);

    expect(after.baseAnnualFiscalBalanceBillions).toBeCloseTo(
      before.baseAnnualFiscalBalanceBillions,
      6,
    );
    expect(after.activeConstructionAnnualCostBillions).toBeGreaterThan(
      before.activeConstructionAnnualCostBillions,
    );
    expect(after.netAnnualFiscalBalanceBillions).toBeCloseTo(
      after.baseAnnualFiscalBalanceBillions - after.activeConstructionAnnualCostBillions,
      6,
    );
    expect(
      after.netAnnualFiscalBalanceBillions - before.netAnnualFiscalBalanceBillions,
    ).toBeCloseTo(
      -(after.activeConstructionAnnualCostBillions - before.activeConstructionAnnualCostBillions),
      6,
    );
  });
});
