import { describe, expect, it } from "vitest";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import type { TrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type {
  BudgetLevel,
  DiscretePoliciesState,
  TaxLevel,
} from "../src/schema/discretePolicies";
import {
  REGION_TIER_SLOTS,
  type MegaprojectId,
  type MegaprojectInstance,
  type RegionCoordinates,
  type RegionRuntimeState,
} from "../src/schema/regions";
import {
  DEFAULT_ENACTED_LAWS,
  type EnactedLaws,
} from "../src/schema/reforms";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { createInitialDiscretePolicies } from "../src/systems/discretePolicies";
import { stepInfrastructure } from "../src/systems/infrastructure";
import {
  aggregateRegionsToCountry,
  createInitialRegions,
  stepRegions,
  type RegionTierUpEvent,
  type RegionsStepContext,
  type RegionsStepResult,
} from "../src/systems/regions";
import { computeSecurityEquilibrium, stepSecurity } from "../src/systems/security";
import { createDefaultMegaprojectCatalog } from "../src/systems/megaprojects";

const colProfile = CountryProfileSchema.parse(COL);
const rdmProfile = CountryProfileSchema.parse(RDM);
const baseCountry = createInitialState(colProfile).country;

function makeRegion(overrides: Partial<RegionRuntimeState> = {}): RegionRuntimeState {
  const {
    coordinates: overrideCoordinates,
    traits: overrideTraits,
    megaprojects: overrideMegaprojects,
    ...rest
  } = overrides;
  const coordinates: RegionCoordinates = overrideCoordinates
    ? [overrideCoordinates[0], overrideCoordinates[1]]
    : [-74.07, 4.71];
  return {
    countryId: "COL",
    id: "r_test",
    name: "Región de Prueba",
    isCapital: true,
    populationWeight: 1,
    tier: 1,
    privateDevelopment: 50,
    regionalOrder: 60,
    tierProgressWeeks: 0,
    ...rest,
    coordinates,
    traits: overrideTraits ? [...overrideTraits] : ["financial_center"],
    megaprojects: (overrideMegaprojects ?? []).map((project) => ({ ...project })),
  };
}

function withRegions(
  country: CountryRuntimeState,
  regions: RegionRuntimeState[],
  overrides: Partial<CountryRuntimeState> = {},
): CountryRuntimeState {
  return { ...country, regions, ...overrides };
}

function makePolicies(options: {
  taxLevel?: TaxLevel;
  securityJustice?: BudgetLevel;
} = {}): DiscretePoliciesState {
  const base = createInitialDiscretePolicies();
  return {
    ...base,
    taxLevel: options.taxLevel ?? base.taxLevel,
    budgetLevels: {
      ...base.budgetLevels,
      securityJustice: options.securityJustice ?? base.budgetLevels.securityJustice,
    },
    cooldowns: { ...base.cooldowns },
  };
}

function makeLaws(overrides: Partial<EnactedLaws> = {}): EnactedLaws {
  return { ...DEFAULT_ENACTED_LAWS, ...overrides };
}

function makeContext(
  overrides: Partial<RegionsStepContext> = {},
): RegionsStepContext {
  return {
    year: 2000,
    tick: 0,
    discretePolicies: makePolicies(),
    enactedLaws: makeLaws(),
    ...overrides,
  };
}

function runRegionWeeks(
  country: CountryRuntimeState,
  context: RegionsStepContext,
  weeks: number,
  onStep?: (week: number, result: RegionsStepResult) => void,
): RegionsStepResult {
  let current = country;
  let last: RegionsStepResult | undefined;
  for (let week = 1; week <= weeks; week += 1) {
    last = stepRegions(current, context, ENGINE_CONFIG);
    current = { ...current, regions: last.regions };
    onStep?.(week, last);
  }
  if (last === undefined) {
    throw new Error("runRegionWeeks requiere al menos 1 semana");
  }
  return last;
}

function completedProject(
  definitionId: MegaprojectId,
  regionId: string,
  overrides: Partial<MegaprojectInstance> = {},
): MegaprojectInstance {
  return {
    instanceId: `${definitionId}-${regionId}`,
    definitionId,
    regionId,
    variant: "standard",
    phase: "completed",
    progressPct: 100,
    weeksElapsed: 72,
    totalWeeks: 72,
    costOverrunMultiplier: 1,
    startedTick: 0,
    completedTick: 72,
    hasIdealTraitBonus: false,
    ...overrides,
  };
}

function expectFiniteMetric(metric: TrackedMetric): void {
  expect(Number.isFinite(metric.value)).toBe(true);
  expect(Number.isFinite(metric.previous)).toBe(true);
  const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
  expect(sum).toBeCloseTo(metric.value - metric.previous, 6);
}

function throwIfInvalidMetric(metric: TrackedMetric, label: string): void {
  if (!Number.isFinite(metric.value) || !Number.isFinite(metric.previous)) {
    throw new Error(`${label}: métrica no finita`);
  }
  for (const driver of metric.drivers) {
    if (!Number.isFinite(driver.delta)) {
      throw new Error(`${label}: driver no finito ${driver.id}`);
    }
  }
  const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
  if (Math.abs(sum - (metric.value - metric.previous)) > 1e-6) {
    throw new Error(`${label}: drivers no explican value - previous`);
  }
}

function driverDelta(metric: TrackedMetric, id: string): number | undefined {
  return metric.drivers.find((driver) => driver.id === id)?.delta;
}

function convergeSecurity(country: CountryRuntimeState, weeks: number) {
  let result = stepSecurity(country, ENGINE_CONFIG);
  for (let week = 1; week < weeks; week += 1) {
    result = stepSecurity(result.country, ENGINE_CONFIG);
  }
  return result;
}

describe("createInitialRegions", () => {
  it("clona en profundidad las regiones del perfil y añade countryId y tierProgressWeeks", () => {
    const regions = createInitialRegions(colProfile);
    expect(regions).toHaveLength(colProfile.regions?.length ?? 0);
    expect(regions.every((region) => region.countryId === "COL")).toBe(true);
    expect(regions.every((region) => region.tierProgressWeeks === 0)).toBe(true);

    const source = colProfile.regions?.[0];
    const cloned = regions[0];
    expect(source).toBeDefined();
    expect(cloned).toBeDefined();
    if (source === undefined || cloned === undefined) return;
    expect(cloned).not.toBe(source);
    expect(cloned.traits).not.toBe(source.traits);
    expect(cloned.coordinates).not.toBe(source.coordinates);
    expect(cloned.megaprojects).not.toBe(source.megaprojects);
  });

  it("RDM sin regiones devuelve lista vacía", () => {
    expect(createInitialRegions(rdmProfile)).toEqual([]);
  });
});

describe("aggregateRegionsToCountry", () => {
  it("pondera medias por populationWeight y agrega bonos de megaproyectos completados", () => {
    const regions = [
      makeRegion({
        id: "r1",
        name: "Región Uno",
        populationWeight: 0.6,
        traits: ["conflict_zone"],
        tier: 2,
        privateDevelopment: 40,
        regionalOrder: 30,
        megaprojects: [
          completedProject("rail_corridor", "r1"),
          completedProject("megaport_hub", "r1"),
          completedProject("digital_state_platform", "r1"),
          completedProject("tech_university_hub", "r1", { phase: "phase_2_construction", progressPct: 60 }),
        ],
      }),
      makeRegion({
        id: "r2",
        name: "Región Dos",
        populationWeight: 0.4,
        traits: ["financial_center"],
        tier: 4,
        privateDevelopment: 80,
        regionalOrder: 70,
        megaprojects: [
          completedProject("strategic_power_plant", "r2"),
          completedProject("territorial_control_center", "r2"),
        ],
      }),
    ];

    const aggregates = aggregateRegionsToCountry(regions, ENGINE_CONFIG);
    expect(aggregates.weightedPrivateDevelopment).toBeCloseTo(56, 10);
    expect(aggregates.weightedRegionalOrder).toBeCloseTo(46, 10);
    expect(aggregates.averageTier).toBeCloseTo(2.8, 10);
    expect(aggregates.conflictZoneWeight).toBeCloseTo(0.6, 10);

    expect(aggregates.transport).toBeCloseTo(6 + 5, 10);
    expect(aggregates.energy).toBeCloseTo(8, 10);
    expect(aggregates.telecom).toBeCloseTo(6, 10);
    expect(aggregates.securityIndex).toBeCloseTo(5, 10);
    expect(aggregates.gdpGrowthAnnual).toBeCloseTo(0.0015, 10);
    expect(aggregates.taxCollection).toBeCloseTo(0.003 + 0.008, 10);
    expect(aggregates.exportCapacity).toBeCloseTo(0.06, 10);
    expect(aggregates.investmentClimate).toBeCloseTo(2.5 + 3 + 2, 10);
    expect(aggregates.inflationAnnual).toBeCloseTo(-0.003, 10);
    expect(aggregates.megaprojectBonuses.transport).toBe(aggregates.transport);
  });

  it("aplica +25% a los efectos permanentes cuando hasIdealTraitBonus es true", () => {
    const baseRegion = makeRegion({
      megaprojects: [
        completedProject("rail_corridor", "r_test", { hasIdealTraitBonus: false }),
      ],
    });
    const bonusRegion = makeRegion({
      megaprojects: [
        completedProject("rail_corridor", "r_test", { hasIdealTraitBonus: true }),
      ],
    });

    const base = aggregateRegionsToCountry([baseRegion], ENGINE_CONFIG);
    const bonus = aggregateRegionsToCountry([bonusRegion], ENGINE_CONFIG);

    expect(bonus.transport).toBeCloseTo(base.transport * 1.25, 10);
    expect(bonus.gdpGrowthAnnual).toBeCloseTo(base.gdpGrowthAnnual * 1.25, 10);
  });

  it("usa el catálogo personalizado inyectado en aggregateRegionsToCountry", () => {
    const catalog = createDefaultMegaprojectCatalog();
    const rail = catalog.rail_corridor;
    if (rail === undefined) throw new Error("rail_corridor ausente");
    catalog.rail_corridor = {
      ...rail,
      effects: { ...rail.effects, transport: 20 },
    };
    const region = makeRegion({
      megaprojects: [completedProject("rail_corridor", "r_test")],
    });

    const defaultAggregates = aggregateRegionsToCountry([region], ENGINE_CONFIG);
    const customAggregates = aggregateRegionsToCountry([region], ENGINE_CONFIG, catalog);

    expect(defaultAggregates.transport).toBeCloseTo(6, 10);
    expect(customAggregates.transport).toBeCloseTo(20, 10);
  });

  it("agrega los bonos permanentes de Obras Únicas completadas", () => {
    const uniqueRegion = makeRegion({
      id: "col_bogota",
      megaprojects: [
        completedProject("col_tunel_la_linea" as unknown as MegaprojectId, "col_bogota"),
      ],
    });
    const aggregates = aggregateRegionsToCountry([uniqueRegion], ENGINE_CONFIG);
    expect(aggregates.transport).toBeCloseTo(10, 10);
    expect(aggregates.gdpGrowthAnnual).toBeCloseTo(0.0018, 10);
    expect(aggregates.megaprojectBonuses.transport).toBeCloseTo(10, 10);

    const baselineCountry = withRegions(baseCountry, [
      makeRegion({ id: "col_bogota" }),
    ]);
    const uniqueCountry = withRegions(baseCountry, [uniqueRegion]);
    const baselineStep = stepRegions(baselineCountry, makeContext(), ENGINE_CONFIG);
    const uniqueStep = stepRegions(uniqueCountry, makeContext(), ENGINE_CONFIG);
    expect(uniqueStep.aggregates.transport).toBeCloseTo(10, 10);
    const baselineRegion = baselineStep.regions[0];
    const uniqueStepRegion = uniqueStep.regions[0];
    if (baselineRegion === undefined || uniqueStepRegion === undefined) {
      throw new Error("Región ausente tras stepRegions");
    }
    expect(uniqueStepRegion.privateDevelopment).toBeGreaterThan(
      baselineRegion.privateDevelopment,
    );
    expect(uniqueStepRegion.regionalOrder).toBeGreaterThan(baselineRegion.regionalOrder);
  });

  it("lista vacía devuelve agregados neutros en ceros", () => {
    const aggregates = aggregateRegionsToCountry([], ENGINE_CONFIG);
    expect(aggregates.weightedRegionalOrder).toBe(0);
    expect(aggregates.weightedPrivateDevelopment).toBe(0);
    expect(aggregates.averageTier).toBe(0);
    expect(aggregates.conflictZoneWeight).toBe(0);
    expect(aggregates.transport).toBe(0);
    expect(aggregates.energy).toBe(0);
    expect(aggregates.telecom).toBe(0);
    expect(aggregates.securityIndex).toBe(0);
  });
});

describe("stepRegions", () => {
  it("país sin regiones o con regiones vacías no falla y devuelve estado intacto", () => {
    const withoutRegions: CountryRuntimeState = { ...baseCountry };
    delete withoutRegions.regions;
    const emptyCountry = withRegions(baseCountry, []);

    for (const country of [withoutRegions, emptyCountry]) {
      const result = stepRegions(country, makeContext(), ENGINE_CONFIG);
      expect(result.regions).toEqual([]);
      expect(result.tierUpEvents).toEqual([]);
      expect(result.aggregates.weightedRegionalOrder).toBe(0);
      expect(result.regionalOrderMetric.value).toBe(0);
      expect(result.privateDevelopmentMetric.value).toBe(0);
      expect(result.regionalOrderMetric.drivers).toEqual([]);
    }
  });

  it("privateDevelopment mejora con buen clima, impuestos bajos y market_free_enterprise", () => {
    const region = makeRegion({ privateDevelopment: 40, regionalOrder: 70, traits: ["university_hub"] });
    const goodCountry = withRegions(baseCountry, [region], { investmentClimate: 75 });
    const badCountry = withRegions(baseCountry, [region], { investmentClimate: 25 });

    const good = runRegionWeeks(
      goodCountry,
      makeContext({
        discretePolicies: makePolicies({ taxLevel: "minimal" }),
        enactedLaws: makeLaws({ market_framework: "market_free_enterprise" }),
      }),
      96,
    );
    const standard = runRegionWeeks(
      goodCountry,
      makeContext({
        discretePolicies: makePolicies({ taxLevel: "standard" }),
        enactedLaws: makeLaws({ market_framework: "market_mixed_economy" }),
      }),
      96,
    );
    const stateCapitalism = runRegionWeeks(
      badCountry,
      makeContext({
        discretePolicies: makePolicies({ taxLevel: "extreme" }),
        enactedLaws: makeLaws({ market_framework: "market_state_capitalism" }),
      }),
      96,
    );

    const goodDev = good.regions[0]?.privateDevelopment ?? 0;
    const standardDev = standard.regions[0]?.privateDevelopment ?? 0;
    const badDev = stateCapitalism.regions[0]?.privateDevelopment ?? 0;

    expect(goodDev).toBeGreaterThan(40);
    expect(goodDev).toBeGreaterThan(standardDev);
    expect(standardDev).toBeGreaterThan(badDev);
    expect(badDev).toBeLessThan(40);
    expectFiniteMetric(good.privateDevelopmentMetric);
    expect(good.privateDevelopmentMetric.drivers.length).toBeGreaterThan(0);
  });

  it("privateDevelopment decae con impuestos extremos o regionalOrder por debajo de 45", () => {
    const highTaxRegion = makeRegion({
      privateDevelopment: 70,
      regionalOrder: 70,
      traits: ["university_hub"],
    });
    const highTaxCountry = withRegions(baseCountry, [highTaxRegion], { investmentClimate: 50 });
    const highTax = runRegionWeeks(
      highTaxCountry,
      makeContext({
        discretePolicies: makePolicies({ taxLevel: "extreme" }),
        enactedLaws: makeLaws({ market_framework: "market_mixed_economy" }),
      }),
      96,
    );
    expect(highTax.regions[0]?.privateDevelopment ?? 0).toBeLessThan(70);

    const lowOrderRegion = makeRegion({
      privateDevelopment: 70,
      regionalOrder: 25,
      traits: ["financial_center"],
    });
    const highOrderRegion = makeRegion({
      id: "r_high",
      privateDevelopment: 70,
      regionalOrder: 75,
      traits: ["financial_center"],
    });
    const lowOrderCountry = withRegions(baseCountry, [lowOrderRegion], { investmentClimate: 50 });
    const highOrderCountry = withRegions(baseCountry, [highOrderRegion], { investmentClimate: 50 });
    const context = makeContext({
      discretePolicies: makePolicies({ taxLevel: "standard" }),
      enactedLaws: makeLaws({ market_framework: "market_mixed_economy" }),
    });
    const lowResult = runRegionWeeks(lowOrderCountry, context, 96);
    const highResult = runRegionWeeks(highOrderCountry, context, 96);

    expect(lowResult.regions[0]?.privateDevelopment ?? 0).toBeLessThan(70);
    expect(lowResult.regions[0]?.privateDevelopment ?? 0).toBeLessThan(
      highResult.regions[0]?.privateDevelopment ?? 0,
    );
  });

  it("regionalOrder mejora al subir securityJustice y con ley de seguridad integral", () => {
    const region = makeRegion({
      regionalOrder: 30,
      traits: ["conflict_zone"],
      privateDevelopment: 40,
    });
    const country = withRegions(baseCountry, [region], {
      politics: { ...baseCountry.politics, socialStability: 55 },
      economy: { ...baseCountry.economy, unemploymentRate: 0.08 },
    });

    const expansion = runRegionWeeks(
      country,
      makeContext({
        discretePolicies: makePolicies({ securityJustice: "expansion" }),
        enactedLaws: makeLaws({ security_rule_of_law: "security_integral" }),
      }),
      96,
    );
    const austerity = runRegionWeeks(
      country,
      makeContext({
        discretePolicies: makePolicies({ securityJustice: "austerity" }),
        enactedLaws: makeLaws({ security_rule_of_law: "security_integral" }),
      }),
      96,
    );
    const exception = runRegionWeeks(
      country,
      makeContext({
        discretePolicies: makePolicies({ securityJustice: "maintenance" }),
        enactedLaws: makeLaws({ security_rule_of_law: "security_state_of_exception" }),
      }),
      96,
    );
    const rightsBased = runRegionWeeks(
      country,
      makeContext({
        discretePolicies: makePolicies({ securityJustice: "maintenance" }),
        enactedLaws: makeLaws({ security_rule_of_law: "security_rights_based" }),
      }),
      96,
    );

    expect(expansion.regions[0]?.regionalOrder ?? 0).toBeGreaterThan(30);
    expect(expansion.regions[0]?.regionalOrder ?? 0).toBeGreaterThan(
      austerity.regions[0]?.regionalOrder ?? 0,
    );
    expect(exception.regions[0]?.regionalOrder ?? 0).toBeGreaterThan(
      rightsBased.regions[0]?.regionalOrder ?? 0,
    );
    expectFiniteMetric(expansion.regionalOrderMetric);
  });

  it("completar territorial_control_center mejora regionalOrder en una región conflict_zone", () => {
    const baseRegion = makeRegion({
      regionalOrder: 25,
      traits: ["conflict_zone"],
      privateDevelopment: 40,
    });
    const withProject = makeRegion({
      regionalOrder: 25,
      traits: ["conflict_zone"],
      privateDevelopment: 40,
      megaprojects: [completedProject("territorial_control_center", "r_test")],
    });
    const countryBase = withRegions(baseCountry, [baseRegion], {
      politics: { ...baseCountry.politics, socialStability: 55 },
      economy: { ...baseCountry.economy, unemploymentRate: 0.08 },
    });
    const countryProject = withRegions(baseCountry, [withProject], {
      politics: { ...baseCountry.politics, socialStability: 55 },
      economy: { ...baseCountry.economy, unemploymentRate: 0.08 },
    });
    const context = makeContext();

    const withoutResult = runRegionWeeks(countryBase, context, 96);
    const withResult = runRegionWeeks(countryProject, context, 96);

    expect(withResult.regions[0]?.regionalOrder ?? 0).toBeGreaterThan(
      withoutResult.regions[0]?.regionalOrder ?? 0,
    );
    expect(withResult.regions[0]?.regionalOrder ?? 0).toBeGreaterThan(25);
  });

  it("regionalOrder decae con desempleo alto o baja estabilidad social", () => {
    const region = makeRegion({
      regionalOrder: 80,
      traits: ["financial_center"],
    });
    const highUnemployment = withRegions(baseCountry, [region], {
      politics: { ...baseCountry.politics, socialStability: 50 },
      economy: { ...baseCountry.economy, unemploymentRate: 0.3 },
    });
    const lowStability = withRegions(baseCountry, [region], {
      politics: { ...baseCountry.politics, socialStability: 10 },
      economy: { ...baseCountry.economy, unemploymentRate: 0.08 },
    });

    const unemploymentResult = runRegionWeeks(highUnemployment, makeContext(), 96);
    const stabilityResult = runRegionWeeks(lowStability, makeContext(), 96);

    expect(unemploymentResult.regions[0]?.regionalOrder ?? 0).toBeLessThan(80);
    expect(stabilityResult.regions[0]?.regionalOrder ?? 0).toBeLessThan(80);
  });

  it("asciende automáticamente de Tier 1 a Tier 2 emitiendo evento con slots desbloqueados", () => {
    const region = makeRegion({
      tier: 1,
      privateDevelopment: 60,
      regionalOrder: 70,
      traits: ["university_hub"],
    });
    const country = withRegions(baseCountry, [region], {
      investmentClimate: 80,
      infrastructure: { energy: 70, transport: 70, telecom: 70 },
    });
    const events: Array<{ week: number; event: RegionTierUpEvent }> = [];
    const result = runRegionWeeks(country, makeContext({ year: 2000 }), 24, (week, step) => {
      for (const event of step.tierUpEvents) {
        events.push({ week, event });
      }
    });

    expect(events).toHaveLength(1);
    const first = events[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect(first.event.regionId).toBe("r_test");
    expect(first.event.regionName).toBe("Región de Prueba");
    expect(first.event.previousTier).toBe(1);
    expect(first.event.nextTier).toBe(2);
    expect(first.event.unlockedSlots).toBe(REGION_TIER_SLOTS[2]);
    expect(result.regions[0]?.tier).toBe(2);
    expect(result.regions[0]?.tierProgressWeeks).toBe(0);
  });

  it("respeta el año mínimo de era para Tier 3 (>= 2015)", () => {
    const region = makeRegion({
      tier: 2,
      privateDevelopment: 85,
      regionalOrder: 70,
      traits: ["university_hub"],
    });
    const country = withRegions(baseCountry, [region], {
      investmentClimate: 85,
      infrastructure: { energy: 80, transport: 80, telecom: 80 },
    });

    const beforeEra = runRegionWeeks(country, makeContext({ year: 2010 }), 120);
    expect(beforeEra.regions[0]?.tier).toBe(2);
    expect(beforeEra.tierUpEvents).toHaveLength(0);

    const events: RegionTierUpEvent[] = [];
    const inEra = runRegionWeeks(country, makeContext({ year: 2015 }), 40, (_week, step) => {
      events.push(...step.tierUpEvents);
    });
    expect(inEra.regions[0]?.tier).toBe(3);
    expect(events.some((event) => event.previousTier === 2 && event.nextTier === 3)).toBe(true);
  });

  it("acelera el ascenso de Tier con megaproyectos que aportan tierProgress", () => {
    const baseRegion = makeRegion({
      tier: 1,
      privateDevelopment: 60,
      regionalOrder: 70,
      traits: ["financial_center"],
    });
    const boostedRegion = makeRegion({
      tier: 1,
      privateDevelopment: 60,
      regionalOrder: 70,
      traits: ["financial_center"],
      megaprojects: [completedProject("hospital_urban_complex", "r_test")],
    });
    const countryBase = withRegions(baseCountry, [baseRegion], {
      investmentClimate: 80,
      infrastructure: { energy: 70, transport: 70, telecom: 70 },
    });
    const countryBoosted = withRegions(baseCountry, [boostedRegion], {
      investmentClimate: 80,
      infrastructure: { energy: 70, transport: 70, telecom: 70 },
    });

    function weekOfTierUp(country: CountryRuntimeState): number {
      let current = country;
      for (let week = 1; week <= 30; week += 1) {
        const step = stepRegions(current, makeContext({ year: 2000 }), ENGINE_CONFIG);
        if (step.tierUpEvents.length > 0) return week;
        current = { ...current, regions: step.regions };
      }
      return Number.POSITIVE_INFINITY;
    }

    const baseWeek = weekOfTierUp(countryBase);
    const boostedWeek = weekOfTierUp(countryBoosted);
    expect(boostedWeek).toBeLessThan(baseWeek);
  });

  it("un megaproyecto con hasIdealTraitBonus aporta +25% en stepRegions respecto a uno sin bono", () => {
    const baseRegion = makeRegion({
      privateDevelopment: 30,
      regionalOrder: 30,
      traits: ["conflict_zone"],
      megaprojects: [
        completedProject("rail_corridor", "r_test", { hasIdealTraitBonus: false }),
      ],
    });
    const bonusRegion = makeRegion({
      privateDevelopment: 30,
      regionalOrder: 30,
      traits: ["conflict_zone"],
      megaprojects: [
        completedProject("rail_corridor", "r_test", { hasIdealTraitBonus: true }),
      ],
    });
    const countryOverrides: Partial<CountryRuntimeState> = {
      investmentClimate: 50,
      politics: { ...baseCountry.politics, socialStability: 55 },
      economy: { ...baseCountry.economy, unemploymentRate: 0.08 },
    };
    const context = makeContext({
      discretePolicies: makePolicies({ taxLevel: "standard" }),
      enactedLaws: makeLaws({ market_framework: "market_mixed_economy" }),
    });

    const baseResult = runRegionWeeks(
      withRegions(baseCountry, [baseRegion], countryOverrides),
      context,
      2400,
    );
    const bonusResult = runRegionWeeks(
      withRegions(baseCountry, [bonusRegion], countryOverrides),
      context,
      2400,
    );

    const baseDev = baseResult.regions[0]?.privateDevelopment ?? 0;
    const bonusDev = bonusResult.regions[0]?.privateDevelopment ?? 0;
    const baseOrder = baseResult.regions[0]?.regionalOrder ?? 0;
    const bonusOrder = bonusResult.regions[0]?.regionalOrder ?? 0;

    // rail_corridor: privateDevelopment 5 y regionalOrder 6 → bonos de +1.25 y +1.5.
    expect(bonusDev - baseDev).toBeCloseTo(1.25, 2);
    expect(bonusOrder - baseOrder).toBeCloseTo(1.5, 2);
  });

  it("es pura, inmutable y determinista", () => {
    const regions = createInitialRegions(colProfile);
    const country = withRegions(baseCountry, regions);
    const snapshot = JSON.stringify(country);
    const context = makeContext({ year: 2005, tick: 240 });

    const first = stepRegions(country, context, ENGINE_CONFIG);
    const second = stepRegions(country, context, ENGINE_CONFIG);

    expect(JSON.stringify(country)).toBe(snapshot);
    expect(first).toEqual(second);
    expect(first.regions).not.toBe(country.regions);
    first.regions.forEach((region, index) => {
      const source = country.regions?.[index];
      expect(region).not.toBe(source);
      expect(region.traits).not.toBe(source?.traits);
      expect(region.coordinates).not.toBe(source?.coordinates);
      expect(region.megaprojects).not.toBe(source?.megaprojects);
    });
    expectFiniteMetric(first.regionalOrderMetric);
    expectFiniteMetric(first.privateDevelopmentMetric);
  });

  it(
    "se mantiene finito, acotado y determinista durante 200 años (9600 ticks) en los 12 países",
    () => {
      for (const rawProfile of RAW_COUNTRY_PROFILES) {
        const profile = CountryProfileSchema.parse(rawProfile);
        if ((profile.regions ?? []).length === 0) continue;

        const initial = createInitialState(profile).country;
        const policies = createInitialDiscretePolicies(profile);
        const laws = profile.initialEnactedLaws ?? DEFAULT_ENACTED_LAWS;
        let country = withRegions(initial, createInitialRegions(profile));
        let eventsCount = 0;

        for (let tick = 0; tick < 9600; tick += 1) {
          const year = 2000 + Math.floor(tick / ENGINE_CONFIG.time.ticksPerYear);
          const result = stepRegions(
            country,
            { year, tick, discretePolicies: policies, enactedLaws: laws },
            ENGINE_CONFIG,
          );
          throwIfInvalidMetric(result.regionalOrderMetric, `${profile.id}.regionalOrder`);
          throwIfInvalidMetric(
            result.privateDevelopmentMetric,
            `${profile.id}.privateDevelopment`,
          );
          eventsCount += result.tierUpEvents.length;

          for (const region of result.regions) {
            if (!Number.isFinite(region.privateDevelopment)) {
              throw new Error(`${profile.id}/${region.id}: privateDevelopment no finito`);
            }
            if (!Number.isFinite(region.regionalOrder)) {
              throw new Error(`${profile.id}/${region.id}: regionalOrder no finito`);
            }
            if (region.privateDevelopment < 0 || region.privateDevelopment > 100) {
              throw new Error(`${profile.id}/${region.id}: privateDevelopment fuera de rango`);
            }
            if (region.regionalOrder < 0 || region.regionalOrder > 100) {
              throw new Error(`${profile.id}/${region.id}: regionalOrder fuera de rango`);
            }
            if (!Number.isInteger(region.tier) || region.tier < 1 || region.tier > 5) {
              throw new Error(`${profile.id}/${region.id}: tier inválido ${region.tier}`);
            }
            if (!Number.isInteger(region.tierProgressWeeks) || region.tierProgressWeeks < 0) {
              throw new Error(`${profile.id}/${region.id}: tierProgressWeeks inválido`);
            }
          }

          country = { ...country, regions: result.regions };
        }

        expect(Number.isFinite(eventsCount)).toBe(true);
        expect(Number.isFinite(aggregateRegionsToCountry(country.regions ?? []).weightedRegionalOrder)).toBe(true);
      }
    },
    60000,
  );
});

describe("acoplamiento Ciudad → País en security.ts", () => {
  it("incorpora el driver trazable regional_order y mejora de forma visible sin saturar", () => {
    const initialRegions = createInitialRegions(colProfile);
    const countryInitial = withRegions(baseCountry, initialRegions);
    const contextExpansion = makeContext({
      discretePolicies: makePolicies({ securityJustice: "expansion" }),
      enactedLaws: makeLaws({ security_rule_of_law: "security_integral" }),
    });
    const contextMaintenance = makeContext({
      discretePolicies: makePolicies({ securityJustice: "maintenance" }),
      enactedLaws: makeLaws({ security_rule_of_law: "security_integral" }),
    });

    const expandedRegions = runRegionWeeks(countryInitial, contextExpansion, 120).regions;
    const maintainedRegions = runRegionWeeks(countryInitial, contextMaintenance, 120).regions;
    const countryExpanded = withRegions(baseCountry, expandedRegions);
    const countryMaintained = withRegions(baseCountry, maintainedRegions);

    const expandedAggregates = aggregateRegionsToCountry(expandedRegions, ENGINE_CONFIG);
    const maintainedAggregates = aggregateRegionsToCountry(maintainedRegions, ENGINE_CONFIG);
    expect(expandedAggregates.weightedRegionalOrder).toBeGreaterThan(
      maintainedAggregates.weightedRegionalOrder,
    );
    expect(expandedAggregates.conflictZoneWeight).toBeGreaterThan(0);

    const equilibriumInitial = computeSecurityEquilibrium(countryInitial, ENGINE_CONFIG);
    const equilibriumExpanded = computeSecurityEquilibrium(countryExpanded, ENGINE_CONFIG);
    const equilibriumMaintained = computeSecurityEquilibrium(countryMaintained, ENGINE_CONFIG);
    expect(equilibriumExpanded).toBeGreaterThan(equilibriumInitial + 0.5);
    expect(equilibriumExpanded).toBeGreaterThan(equilibriumMaintained);
    expect(equilibriumExpanded).toBeLessThan(95);

    const initialStep = stepSecurity(countryInitial, ENGINE_CONFIG);
    const expandedStep = stepSecurity(countryExpanded, ENGINE_CONFIG);
    expect(driverDelta(initialStep.securityMetric, "regional_order")).toBeDefined();
    expect(driverDelta(expandedStep.securityMetric, "regional_order")).toBeGreaterThan(
      driverDelta(initialStep.securityMetric, "regional_order") ?? 0,
    );
    expectFiniteMetric(initialStep.securityMetric);
    expectFiniteMetric(expandedStep.securityMetric);
    expect(expandedStep.equilibriumTarget).toBeCloseTo(equilibriumExpanded, 10);

    const baselineConverged = convergeSecurity(countryInitial, 240);
    const expandedConverged = convergeSecurity(countryExpanded, 240);
    expect(expandedConverged.country.security.securityIndex).toBeGreaterThan(
      baselineConverged.country.security.securityIndex + 0.5,
    );
    expect(expandedConverged.country.security.securityIndex).toBeLessThan(100);
    expectFiniteMetric(expandedConverged.securityMetric);
  });

  it("sin regiones conserva el comportamiento exacto y no añade drivers regionales", () => {
    const withoutRegions: CountryRuntimeState = { ...baseCountry };
    delete withoutRegions.regions;
    const emptyRegions = withRegions(baseCountry, []);

    expect(computeSecurityEquilibrium(withoutRegions, ENGINE_CONFIG)).toBe(
      computeSecurityEquilibrium(emptyRegions, ENGINE_CONFIG),
    );
    const noRegionsStep = stepSecurity(withoutRegions, ENGINE_CONFIG);
    const emptyStep = stepSecurity(emptyRegions, ENGINE_CONFIG);
    expect(noRegionsStep.securityMetric).toEqual(emptyStep.securityMetric);
    expect(driverDelta(noRegionsStep.securityMetric, "regional_order")).toBeUndefined();
    expect(driverDelta(emptyStep.securityMetric, "regional_order")).toBeUndefined();
  });
});

describe("acoplamiento Ciudad → País en infrastructure.ts", () => {
  it("incorpora bonos de megaproyectos y desarrollo regional como drivers trazables", () => {
    const regions = [
      makeRegion({
        id: "r1",
        populationWeight: 0.6,
        tier: 2,
        privateDevelopment: 80,
        regionalOrder: 70,
        traits: ["deep_water_port", "agricultural_belt"],
        megaprojects: [
          completedProject("rail_corridor", "r1"),
          completedProject("megaport_hub", "r1"),
          completedProject("digital_state_platform", "r1"),
        ],
      }),
      makeRegion({
        id: "r2",
        countryId: "COL",
        isCapital: false,
        name: "Región Dos",
        populationWeight: 0.4,
        coordinates: [-75.5, 6.2],
        traits: ["energy_basin", "university_hub"],
        tier: 3,
        privateDevelopment: 75,
        regionalOrder: 65,
        megaprojects: [
          completedProject("strategic_power_plant", "r2"),
          completedProject("tech_university_hub", "r2"),
          completedProject("territorial_control_center", "r2"),
        ],
      }),
    ];
    const baseInfrastructure = { energy: 40, transport: 40, telecom: 40 };
    const countryWith = withRegions(baseCountry, regions, { infrastructure: baseInfrastructure });
    const countryWithout = { ...baseCountry, infrastructure: baseInfrastructure };
    delete countryWithout.regions;

    const withResult = stepInfrastructure(countryWith, ENGINE_CONFIG);
    const withoutResult = stepInfrastructure(countryWithout, ENGINE_CONFIG);

    expect(withResult.country.infrastructure.energy).toBeGreaterThan(
      withoutResult.country.infrastructure.energy,
    );
    expect(withResult.country.infrastructure.transport).toBeGreaterThan(
      withoutResult.country.infrastructure.transport,
    );
    expect(withResult.country.infrastructure.telecom).toBeGreaterThan(
      withoutResult.country.infrastructure.telecom,
    );

    for (const id of ["energy", "transport", "telecom"] as const) {
      const metric = withResult.metrics[id];
      expectFiniteMetric(metric);
      expect(driverDelta(metric, "regional_megaprojects")).toBeDefined();
      expect(driverDelta(metric, "regional_development")).toBeDefined();
      expect(driverDelta(metric, "regional_megaprojects") ?? 0).toBeGreaterThan(0);
      expect(driverDelta(metric, "regional_development") ?? 0).toBeGreaterThan(0);
    }

    const aggregates = aggregateRegionsToCountry(regions, ENGINE_CONFIG);
    expect(driverDelta(withResult.metrics.transport, "regional_megaprojects")).toBeCloseTo(
      aggregates.transport / ENGINE_CONFIG.time.ticksPerYear,
      10,
    );
    expect(driverDelta(withResult.metrics.energy, "regional_megaprojects")).toBeCloseTo(
      aggregates.energy / ENGINE_CONFIG.time.ticksPerYear,
      10,
    );
    expect(driverDelta(withResult.metrics.telecom, "regional_megaprojects")).toBeCloseTo(
      aggregates.telecom / ENGINE_CONFIG.time.ticksPerYear,
      10,
    );

    for (const id of ["energy", "transport", "telecom"] as const) {
      expect(driverDelta(withoutResult.metrics[id], "regional_megaprojects")).toBeUndefined();
      expect(driverDelta(withoutResult.metrics[id], "regional_development")).toBeUndefined();
    }
    expect(withResult.country.regions).toEqual(countryWith.regions);
  });

  it(
    "se mantiene finito y acotado en un horizonte de 200 años con regiones",
    () => {
      let country = withRegions(baseCountry, createInitialRegions(colProfile));
      const policies = makePolicies({ securityJustice: "expansion" });
      const laws = makeLaws({ security_rule_of_law: "security_integral" });

      for (let tick = 0; tick < 9600; tick += 1) {
        const year = 2000 + Math.floor(tick / ENGINE_CONFIG.time.ticksPerYear);
        const regionsResult = stepRegions(
          country,
          { year, tick, discretePolicies: policies, enactedLaws: laws },
          ENGINE_CONFIG,
        );
        throwIfInvalidMetric(regionsResult.regionalOrderMetric, "long.regionalOrder");
        throwIfInvalidMetric(regionsResult.privateDevelopmentMetric, "long.privateDevelopment");
        country = { ...country, regions: regionsResult.regions };

        const infrastructure = stepInfrastructure(country, ENGINE_CONFIG);
        for (const id of ["energy", "transport", "telecom"] as const) {
          const value = infrastructure.country.infrastructure[id];
          if (!Number.isFinite(value) || value < 0 || value > 100) {
            throw new Error(`Infraestructura ${id} inválida en tick ${tick}: ${value}`);
          }
          throwIfInvalidMetric(infrastructure.metrics[id], `long.infrastructure.${id}`);
        }
        country = infrastructure.country;

        const securityStep = stepSecurity(country, ENGINE_CONFIG);
        throwIfInvalidMetric(securityStep.securityMetric, "long.security");
        if (!Number.isFinite(securityStep.country.security.securityIndex)) {
          throw new Error(`securityIndex no finito en tick ${tick}`);
        }
        if (
          securityStep.country.security.securityIndex < 0 ||
          securityStep.country.security.securityIndex > 100
        ) {
          throw new Error(`securityIndex fuera de rango en tick ${tick}`);
        }
        country = securityStep.country;
      }

      expect(Number.isFinite(country.security.securityIndex)).toBe(true);
      expect(Number.isFinite(country.infrastructure.energy)).toBe(true);
    },
    60000,
  );
});
