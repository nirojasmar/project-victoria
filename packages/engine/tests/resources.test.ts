import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import {
  RESOURCE_IDS,
  ResourceCatalogSchema,
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createDefaultResourceStateMap,
  createResourceEndowmentMap,
  type CountryResourcesState,
  type ResourceId,
  type ResourcePolicy,
  type ResourcePriceMap,
  type ResourceStateMap,
} from "../src/schema/resources";
import type { SectorId } from "../src/schema/simulationState";
import { stepFiscal } from "../src/systems/fiscal";
import {
  createDefaultResourceCatalogMap,
  createInitialResourceStates,
  mergeResourcePolicyPatch,
  stepResources,
  type ResourcesStepResult,
} from "../src/systems/resources";

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

const colProfile = CountryProfileSchema.parse(COL);
const initialState = createInitialState(colProfile, ENGINE_CONFIG);
const baseCountry = initialState.country;
const baseGlobal = initialState.global;
const catalog = createDefaultResourceCatalogMap();

function createBaseResources(): CountryResourcesState {
  const endowments = createResourceEndowmentMap(colProfile.initialResourceEndowments);
  return {
    policies: createDefaultResourcePolicyMap(),
    endowments,
    states: createInitialResourceStates(
      baseCountry.sectorGdpBillions,
      endowments,
      catalog,
      ENGINE_CONFIG,
    ),
  };
}

function withPolicy(
  resources: CountryResourcesState,
  id: ResourceId,
  patch: Partial<ResourcePolicy>,
): CountryResourcesState {
  return {
    ...resources,
    policies: {
      ...resources.policies,
      [id]: { ...resources.policies[id], ...patch },
    },
  };
}

function step(
  resources: CountryResourcesState,
  prices: ResourcePriceMap = createDefaultResourcePriceMap(),
): ResourcesStepResult {
  return stepResources(baseCountry, resources, prices, catalog, ENGINE_CONFIG);
}

function driverIds(metric: { drivers: ReadonlyArray<{ id: string }> }): string[] {
  return metric.drivers.map((driver) => driver.id);
}

describe("stepResources — estímulos indirectos y capacidad", () => {
  it("promover y subsidiar electrónica incrementa capacidad y producción de forma gradual y trazable", () => {
    const initial = createBaseResources();
    const promoted = withPolicy(initial, "electronics", {
      subsidyPctGdp: 0.1,
      regulatoryStance: "promote",
    });
    const restricted = withPolicy(initial, "electronics", {
      regulatoryStance: "restrict",
    });

    let baseline = initial;
    let stimulated = promoted;
    let restrained = restricted;
    let previousStimulatedCapacity = initial.states.electronics.capacity;
    let previousStimulatedProduction = initial.states.electronics.production;
    let lastStimulated: ResourcesStepResult | undefined;

    for (let week = 0; week < 12; week += 1) {
      baseline = step(baseline).resources;
      lastStimulated = step(stimulated);
      stimulated = lastStimulated.resources;
      restrained = step(restrained).resources;

      const state = stimulated.states.electronics;
      expect(state.capacity).toBeGreaterThan(previousStimulatedCapacity);
      expect(state.production).toBeGreaterThan(previousStimulatedProduction);
      previousStimulatedCapacity = state.capacity;
      previousStimulatedProduction = state.production;
    }

    if (!lastStimulated) throw new Error("Falta el último paso semanal");
    expect(stimulated.states.electronics.capacity).toBeGreaterThan(
      baseline.states.electronics.capacity,
    );
    expect(stimulated.states.electronics.production).toBeGreaterThan(
      baseline.states.electronics.production,
    );
    expect(restrained.states.electronics.capacity).toBeLessThan(
      baseline.states.electronics.capacity,
    );

    expect(driverIds(lastStimulated.capacityMetrics.electronics)).toEqual(
      expect.arrayContaining([
        "base_growth",
        "profitability",
        "investment_climate",
        "infrastructure",
        "subsidy",
        "regulatory_stance",
      ]),
    );
    expect(driverIds(lastStimulated.productionMetrics.electronics)).toContain(
      "capacity_growth",
    );
    expect(lastStimulated.totalSubsidyPctGdp).toBeCloseTo(0.1, 9);
    expect(
      lastStimulated.subsidyMetric.drivers.find(
        (driver) => driver.id === "resource_subsidy:electronics",
      )?.delta,
    ).toBeCloseTo(0.1, 9);
    expect(lastStimulated.sectorProductivityMultipliers.technology).toBeGreaterThan(1);
  });

  it("promover y subsidiar maquinaria también expande su capacidad y producción", () => {
    const initial = createBaseResources();
    const promoted = withPolicy(initial, "machinery", {
      subsidyPctGdp: 0.05,
      regulatoryStance: "promote",
    });

    let baseline = initial;
    let stimulated = promoted;
    for (let week = 0; week < 8; week += 1) {
      baseline = step(baseline).resources;
      stimulated = step(stimulated).resources;
    }

    expect(stimulated.states.machinery.capacity).toBeGreaterThan(
      baseline.states.machinery.capacity,
    );
    expect(stimulated.states.machinery.production).toBeGreaterThan(
      baseline.states.machinery.production,
    );
    expect(stimulated.states.machinery.capacity).toBeGreaterThan(
      initial.states.machinery.capacity,
    );
  });
});

describe("stepResources — cuello de botella de insumos", () => {
  it("la escasez de minerales o energía frena maquinaria y armamentos y deja input_shortage en drivers", () => {
    const initial = createBaseResources();
    const baseline = step(initial).resources;

    const scarceMinerals = withZeroCapacity(initial, "minerals");
    const resultMinerals = step(scarceMinerals);
    for (const id of ["machinery", "armaments"] as const) {
      expect(resultMinerals.resources.states[id].inputShortage).toBeGreaterThan(0);
      expect(resultMinerals.resources.states[id].production).toBeLessThan(
        baseline.states[id].production,
      );
      const driver = resultMinerals.productionMetrics[id].drivers.find(
        (candidate) => candidate.id === "input_shortage",
      );
      expect(driver).toBeDefined();
      expect(driver?.delta).toBeLessThan(0);
    }

    const scarceEnergy = withZeroCapacity(initial, "energy");
    const resultEnergy = step(scarceEnergy);
    for (const id of ["machinery", "armaments"] as const) {
      expect(resultEnergy.resources.states[id].inputShortage).toBeGreaterThan(0);
      expect(resultEnergy.resources.states[id].production).toBeLessThan(
        baseline.states[id].production,
      );
      expect(driverIds(resultEnergy.productionMetrics[id])).toContain("input_shortage");
    }
  });

  it("las importaciones netas positivas alivian la escasez de un insumo", () => {
    const initial = createBaseResources();
    const scarce = withZeroCapacity(initial, "minerals");
    const withoutImports = step(scarce).resources.states.machinery;

    const withImports: CountryResourcesState = {
      ...scarce,
      states: {
        ...scarce.states,
        minerals: {
          ...scarce.states.minerals,
          netTrade: scarce.states.minerals.demand + scarce.states.machinery.capacity * 100,
        },
      },
    };
    const imported = step(withImports).resources.states.machinery;

    expect(withoutImports.inputShortage).toBeGreaterThan(0);
    expect(imported.inputShortage).toBeLessThan(withoutImports.inputShortage);
    expect(imported.production).toBeGreaterThan(withoutImports.production);
  });

  it("las exportaciones netas reducen disponibilidad, escasez y salud del recurso", () => {
    const initial = createBaseResources();
    const baseMinerals = initial.states.minerals;
    const reducedProduction = baseMinerals.production * 0.2;
    const withNetTrade = (factor: number): CountryResourcesState => ({
      ...initial,
      states: {
        ...initial.states,
        minerals: {
          ...baseMinerals,
          capacity: baseMinerals.capacity * 0.2,
          production: reducedProduction,
          netTrade: reducedProduction * factor,
        },
      },
    });

    const exported = step(withNetTrade(-0.5));
    const neutral = step(withNetTrade(0));
    const imported = step(withNetTrade(0.5));

    expect(neutral.resources.states.machinery.inputShortage).toBeGreaterThan(0);
    expect(exported.resources.states.machinery.inputShortage).toBeGreaterThan(
      neutral.resources.states.machinery.inputShortage,
    );
    expect(imported.resources.states.machinery.inputShortage).toBeLessThan(
      neutral.resources.states.machinery.inputShortage,
    );
    expect(exported.sectorProductivityMultipliers.oilAndMining).toBeLessThan(
      neutral.sectorProductivityMultipliers.oilAndMining,
    );
    expect(imported.sectorProductivityMultipliers.oilAndMining).toBeGreaterThan(
      neutral.sectorProductivityMultipliers.oilAndMining,
    );
  });

  it("un país con maquinaria pero sin minerales demanda el insumo por receta", () => {
    const endowments = {
      ...createBaseResources().endowments,
      minerals: 0,
    };
    const states = createInitialResourceStates(
      baseCountry.sectorGdpBillions,
      endowments,
      catalog,
      ENGINE_CONFIG,
    );
    expect(states.machinery.production).toBeGreaterThan(0);
    expect(states.minerals.production).toBe(0);
    expect(states.minerals.demand).toBeGreaterThan(0);

    const stepped = step({
      policies: createDefaultResourcePolicyMap(),
      endowments,
      states,
    });
    expect(stepped.resources.states.minerals.demand).toBeGreaterThan(0);
  });
});

describe("mergeResourcePolicyPatch", () => {
  it("preserva la política existente ante campos undefined y respeta 0 y neutral explícitos", () => {
    const base = createDefaultResourcePolicyMap();
    base.electronics = { subsidyPctGdp: 0.12, regulatoryStance: "promote", tariffRate: 0.2 };

    const merged = mergeResourcePolicyPatch(base, {
      electronics: { subsidyPctGdp: undefined },
    });
    expect(merged.electronics).toEqual(base.electronics);

    const explicit = mergeResourcePolicyPatch(base, {
      electronics: { subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 },
    });
    expect(explicit.electronics).toEqual({
      subsidyPctGdp: 0,
      regulatoryStance: "neutral",
      tariffRate: 0,
    });
    expect(base.electronics.subsidyPctGdp).toBe(0.12);
  });
});

describe("stepFiscal — subsidios a recursos", () => {
  it("descuenta resource_subsidies del saldo fiscal y lo traza como driver", () => {
    const noSubsidy = stepFiscal(
      baseCountry,
      baseGlobal,
      { tariffRevenueMonthly: 0 },
      ENGINE_CONFIG,
    );
    const withSubsidy = stepFiscal(
      baseCountry,
      baseGlobal,
      { tariffRevenueMonthly: 0, resourceSubsidiesPctGdp: 0.04 },
      ENGINE_CONFIG,
    );
    const expectedMonthly =
      (baseCountry.economy.gdpBillionsUsd * 0.04) / ENGINE_CONFIG.time.ticksPerYear;

    expect(withSubsidy.fiscalBalanceMetric.value - noSubsidy.fiscalBalanceMetric.value).toBeCloseTo(
      -expectedMonthly,
      9,
    );
    const driver = withSubsidy.fiscalBalanceMetric.drivers.find(
      (candidate) => candidate.id === "resource_subsidies",
    );
    expect(driver?.delta).toBeCloseTo(-expectedMonthly, 9);
    expect(
      noSubsidy.fiscalBalanceMetric.drivers.find(
        (candidate) => candidate.id === "resource_subsidies",
      ),
    ).toBeUndefined();

    const withResources = step(
      withPolicy(createBaseResources(), "electronics", { subsidyPctGdp: 0.05 }),
    );
    const fiscalFromResources = stepFiscal(
      baseCountry,
      baseGlobal,
      {
        tariffRevenueMonthly: 0,
        resourceSubsidiesPctGdp: withResources.totalSubsidyPctGdp,
      },
      ENGINE_CONFIG,
    );
    expect(
      fiscalFromResources.fiscalBalanceMetric.drivers.find(
        (candidate) => candidate.id === "resource_subsidies",
      )?.delta,
    ).toBeCloseTo(
      -(baseCountry.economy.gdpBillionsUsd * 0.05) / ENGINE_CONFIG.time.ticksPerYear,
      9,
    );
  });
});

describe("stepResources — multiplicadores sectoriales", () => {
  it("los multiplicadores sectoriales responden a la salud de sus recursos", () => {
    const initial = createBaseResources();
    const healthy = step(initial);
    let scarceStates = initial.states;
    for (const id of ["energy", "minerals"] as const) {
      scarceStates = {
        ...scarceStates,
        [id]: { ...scarceStates[id], capacity: 0, production: 0 },
      };
    }
    const scarce = step({ ...initial, states: scarceStates });

    for (const sectorId of SECTOR_IDS) {
      expect(Number.isFinite(healthy.sectorProductivityMultipliers[sectorId])).toBe(true);
      expect(Number.isFinite(scarce.sectorProductivityMultipliers[sectorId])).toBe(true);
      expect(scarce.sectorProductivityMultipliers[sectorId]).toBeLessThanOrEqual(1);
      expect(scarce.sectorProductivityMultipliers[sectorId]).toBeGreaterThanOrEqual(
        ENGINE_CONFIG.resources.sectorProductivity.min,
      );
    }
    expect(scarce.sectorProductivityMultipliers.industry).toBeLessThan(
      healthy.sectorProductivityMultipliers.industry,
    );
    expect(scarce.sectorProductivityMultipliers.technology).toBeLessThan(
      healthy.sectorProductivityMultipliers.technology,
    );
    expect(scarce.sectorProductivityMultipliers.oilAndMining).toBeLessThan(
      healthy.sectorProductivityMultipliers.oilAndMining,
    );

    const industryMetric = scarce.sectorProductivityMetrics.industry;
    expect(
      industryMetric.drivers.some(
        (driver) => driver.id === "resource_health:minerals" && driver.delta < 0,
      ),
    ).toBe(true);
    expect(industryMetric.value).toBe(
      scarce.sectorProductivityMultipliers.industry,
    );
  });
});

describe("stepResources — pureza, determinismo y seguridad numérica", () => {
  it("no muta entradas, es determinista y devuelve objetos nuevos", () => {
    const resources = createBaseResources();
    const prices = createDefaultResourcePriceMap();
    const resourcesSnapshot = JSON.stringify(resources);
    const pricesSnapshot = JSON.stringify(prices);

    const first = step(resources, prices);
    const second = step(resources, prices);
    expect(first).toEqual(second);
    expect(JSON.stringify(resources)).toBe(resourcesSnapshot);
    expect(JSON.stringify(prices)).toBe(pricesSnapshot);

    expect(first.resources).not.toBe(resources);
    expect(first.resources.states).not.toBe(resources.states);
    expect(first.resources.states.food).not.toBe(resources.states.food);
    expect(first.resources.policies).not.toBe(resources.policies);
    expect(first.resources.policies.food).not.toBe(resources.policies.food);
    expect(first.resources.endowments).not.toBe(resources.endowments);

    first.resources.states.food.capacity = 9999;
    first.resources.policies.food.subsidyPctGdp = 1;
    expect(resources.states.food.capacity).not.toBe(9999);
    expect(resources.policies.food.subsidyPctGdp).toBe(0);
  });

  it("permanece finito ante precios extremos, capacidad cero y subsidios máximos", () => {
    const initial = createBaseResources();
    const extremePrices: ResourcePriceMap = {
      ...createDefaultResourcePriceMap(),
      food: 1e12,
      energy: 1e-9,
      minerals: -50,
      materials: 0,
      machinery: 1e9,
    };
    const zeroStates: ResourceStateMap = createDefaultResourceStateMap();
    const maxPolicies = createDefaultResourcePolicyMap();
    for (const id of RESOURCE_IDS) {
      maxPolicies[id] = {
        ...maxPolicies[id],
        subsidyPctGdp: 1,
        regulatoryStance: "promote",
      };
    }

    const zeroResources: CountryResourcesState = {
      ...initial,
      policies: maxPolicies,
      states: zeroStates,
    };
    const zeroResult = step(zeroResources, extremePrices);
    expect(zeroResult.totalSubsidyPctGdp).toBeCloseTo(8, 9);
    assertSafeResult(zeroResult);

    let stressed: CountryResourcesState = {
      ...initial,
      policies: maxPolicies,
    };
    let previousCapacity = initial.states.electronics.capacity;
    const maxWeekly = ENGINE_CONFIG.resources.capacityGrowth.maxWeeklyGrowth;
    let last: ResourcesStepResult | undefined;
    for (let week = 0; week < 6; week += 1) {
      last = step(stressed, extremePrices);
      stressed = last.resources;
      assertSafeResult(last);
      const capacity = stressed.states.electronics.capacity;
      expect(capacity).toBeLessThanOrEqual(previousCapacity * (1 + maxWeekly) + 1e-6);
      previousCapacity = capacity;
    }
    if (!last) throw new Error("Falta el último paso semanal");
    const capacityRatio =
      stressed.states.electronics.capacity / initial.states.electronics.capacity;
    expect(capacityRatio).toBeLessThanOrEqual((1 + maxWeekly) ** 6 + 1e-6);

    const fiscal = stepFiscal(
      baseCountry,
      baseGlobal,
      {
        tariffRevenueMonthly: 0,
        resourceSubsidiesPctGdp: last.totalSubsidyPctGdp,
      },
      ENGINE_CONFIG,
    );
    expect(Number.isFinite(fiscal.fiscalBalanceMetric.value)).toBe(true);
  });
});

describe("stepResources — orden de resolución de insumos", () => {
  it("un insumo posterior en RESOURCE_IDS usa su estado previo, no ceros", () => {
    const laterInputCatalog = {
      ...catalog,
      food: ResourceCatalogSchema.parse({
        type: "advanced",
        parentSector: "agriculture",
        inputs: { machinery: 0.0001 },
      }),
    };
    const initial = createBaseResources();
    const resources: CountryResourcesState = {
      ...initial,
      states: {
        ...initial.states,
        machinery: {
          capacity: 100,
          production: 100,
          demand: 100,
          netTrade: 0,
          inputShortage: 0,
        },
      },
    };
    const run = (input: CountryResourcesState) =>
      stepResources(
        baseCountry,
        input,
        createDefaultResourcePriceMap(),
        laterInputCatalog,
        ENGINE_CONFIG,
      );

    const supplied = run(resources);
    expect(supplied.resources.states.food.inputShortage).toBe(0);
    expect(supplied.resources.states.food.production).toBeGreaterThan(0);

    const starved = withZeroCapacity(resources, "machinery");
    expect(run(starved).resources.states.food.inputShortage).toBe(1);
  });
});

function withZeroCapacity(
  resources: CountryResourcesState,
  id: ResourceId,
): CountryResourcesState {
  return {
    ...resources,
    states: {
      ...resources.states,
      [id]: { ...resources.states[id], capacity: 0, production: 0 },
    },
  };
}

function assertSafeResult(result: ResourcesStepResult): void {
  for (const id of RESOURCE_IDS) {
    const state = result.resources.states[id];
    for (const value of [
      state.capacity,
      state.production,
      state.demand,
      state.netTrade,
      state.inputShortage,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(state.capacity).toBeGreaterThanOrEqual(0);
    expect(state.production).toBeGreaterThanOrEqual(0);
    expect(state.demand).toBeGreaterThanOrEqual(0);
    expect(state.inputShortage).toBeGreaterThanOrEqual(0);
    expect(state.inputShortage).toBeLessThanOrEqual(1);
    expect(result.capacityMetrics[id].value).toBe(state.capacity);
    expect(Number.isFinite(result.productionMetrics[id].value)).toBe(true);
    expect(Number.isFinite(result.demandMetrics[id].value)).toBe(true);
  }
  expect(Number.isFinite(result.totalSubsidyPctGdp)).toBe(true);
  for (const sectorId of SECTOR_IDS) {
    const multiplier = result.sectorProductivityMultipliers[sectorId];
    expect(Number.isFinite(multiplier)).toBe(true);
    expect(multiplier).toBeGreaterThanOrEqual(ENGINE_CONFIG.resources.sectorProductivity.min);
    expect(multiplier).toBeLessThanOrEqual(ENGINE_CONFIG.resources.sectorProductivity.max);
  }
}
