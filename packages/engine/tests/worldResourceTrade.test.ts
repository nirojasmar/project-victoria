import { describe, expect, it } from "vitest";
import CHN from "../../data/countries/CHN.json";
import COL from "../../data/countries/COL.json";
import DEU from "../../data/countries/DEU.json";
import MEX from "../../data/countries/MEX.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  RESOURCE_IDS,
  type ResourceId,
  type ResourcePriceMap,
  type ResourceState,
} from "../src/schema/resources";
import type { SectorId } from "../src/schema/simulationState";
import type { WorldState } from "../src/schema/worldState";
import { stepEconomy, type EconomyResourceTradeChannel } from "../src/systems/economy";
import { stepInfrastructure } from "../src/systems/infrastructure";
import { stepInvestmentClimate } from "../src/systems/investment";
import { createDefaultResourceCatalogMap, createInitialResourceStates } from "../src/systems/resources";
import {
  stepWorldResourceTrade,
  type WorldResourceTradeStepResult,
} from "../src/systems/worldResourceTrade";

const catalog = createDefaultResourceCatalogMap();
const profiles: CountryProfile[] = [CHN, DEU, MEX, USA].map((raw) =>
  CountryProfileSchema.parse(raw),
);
const baseWorld = createInitialWorldState(profiles);
const colProfile = CountryProfileSchema.parse(COL);

function deterministicConfig(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

function runResourceTrade(
  world: WorldState = baseWorld,
  config: EngineConfig = ENGINE_CONFIG,
): WorldResourceTradeStepResult {
  return stepWorldResourceTrade(world, catalog, config);
}

function withCountry(
  world: WorldState,
  id: string,
  patch: (country: WorldState["countries"][string]) => WorldState["countries"][string],
): WorldState {
  const country = world.countries[id];
  if (!country) throw new Error(`País ausente: ${id}`);
  return {
    ...world,
    countries: { ...world.countries, [id]: patch(country) },
  };
}

function withResourcePolicy(
  world: WorldState,
  id: string,
  resourceId: ResourceId,
  patch: Partial<{ tariffRate: number }>,
): WorldState {
  return {
    ...world,
    resources: {
      ...world.resources,
      [id]: {
        ...world.resources![id]!,
        policies: {
          ...world.resources![id]!.policies,
          [resourceId]: {
            ...world.resources![id]!.policies[resourceId],
            ...patch,
          },
        },
      },
    },
  };
}

function withAllResourcePrices(world: WorldState, price: number): WorldState {
  const resourcePrices = {} as ResourcePriceMap;
  for (const id of RESOURCE_IDS) resourcePrices[id] = price;
  return { ...world, global: { ...world.global, resourcePrices } };
}

function withResourceState(
  world: WorldState,
  resourceId: ResourceId,
  patch: Partial<ResourceState>,
): WorldState {
  const resources = { ...world.resources };
  for (const id of world.countryOrder) {
    const entry = resources[id];
    if (!entry) continue;
    resources[id] = {
      ...entry,
      states: {
        ...entry.states,
        [resourceId]: { ...entry.states[resourceId], ...patch },
      },
    };
  }
  return { ...world, resources };
}

function flowTotals(result: WorldResourceTradeStepResult, resourceId: ResourceId) {
  let exports = 0;
  let imports = 0;
  for (const flow of result.flows) {
    if (flow.resourceId !== resourceId) continue;
    exports += flow.quantity;
    imports += flow.quantity;
  }
  return { exports, imports };
}

function countryFlowNet(
  result: WorldResourceTradeStepResult,
  countryId: string,
  resourceId: ResourceId,
) {
  let net = 0;
  for (const flow of result.flows) {
    if (flow.resourceId !== resourceId) continue;
    if (flow.importer === countryId) net += flow.quantity;
    if (flow.exporter === countryId) net -= flow.quantity;
  }
  return net;
}

function importsValue(
  result: WorldResourceTradeStepResult,
  importer: string,
  resourceId?: ResourceId,
): number {
  return result.flows
    .filter(
      (flow) => flow.importer === importer && (resourceId === undefined || flow.resourceId === resourceId),
    )
    .reduce((sum, flow) => sum + flow.valueBillionsUsd, 0);
}

function metricDriversSum(metric: { value: number; previous: number; drivers: ReadonlyArray<{ delta: number }> }): number {
  return metric.drivers.reduce((sum, driver) => sum + driver.delta, 0);
}

describe("stepWorldResourceTrade — conservación, precios y señalización", () => {
  it("conserva exportaciones e importaciones por recurso y produce métricas finitas", () => {
    const snapshot = structuredClone(baseWorld);
    const result = runResourceTrade();

    expect(baseWorld).toEqual(snapshot);
    expect(result.flows.length).toBeGreaterThan(0);
    expect(result.worldTradeValueBillionsUsd).toBeGreaterThan(0);
    expect(result.worldTradeValueMetric.value).toBeCloseTo(result.worldTradeValueBillionsUsd, 9);

    for (const resourceId of RESOURCE_IDS) {
      const totals = flowTotals(result, resourceId);
      expect(Math.abs(totals.exports - totals.imports)).toBeLessThan(1e-9);
      expect(result.resourcePrices[resourceId]).toBeGreaterThanOrEqual(40);
      expect(result.resourcePrices[resourceId]).toBeLessThanOrEqual(250);
      const metric = result.priceMetrics[resourceId];
      expect(metric.value).toBe(result.resourcePrices[resourceId]);
      expect(metricDriversSum(metric)).toBeCloseTo(metric.value - metric.previous, 9);

      const netSum = baseWorld.countryOrder.reduce(
        (sum, id) => sum + (result.resources[id]?.states[resourceId].netTrade ?? 0),
        0,
      );
      expect(Math.abs(netSum)).toBeLessThan(1e-6);
    }

    for (const id of baseWorld.countryOrder) {
      const metrics = result.metrics[id]!;
      expect(metrics.importedValueBillionsUsd).toBeGreaterThan(0);
      expect(metrics.exportedValueBillionsUsd).toBeGreaterThan(0);
      expect(metrics.importedInputCostIndex).toBeGreaterThanOrEqual(40);
      expect(metrics.importedInputCostIndex).toBeLessThanOrEqual(250);
      expect(metrics.importDependencyRatio).toBeGreaterThanOrEqual(0);
      expect(metrics.importDependencyRatio).toBeLessThanOrEqual(1);
      expect(metrics.importContraction).toBeGreaterThanOrEqual(0);
      expect(metrics.importContraction).toBeLessThanOrEqual(1);
      expect(metrics.exportBarrier).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(metrics.importedInputCostMetric.value)).toBe(true);
      expect(Number.isFinite(metrics.exportBarrierMetric.value)).toBe(true);
      for (const sectorId of [
        "agriculture",
        "oilAndMining",
        "industry",
        "services",
        "technology",
      ] as const) {
        expect(Number.isFinite(metrics.sectorExportExposure[sectorId])).toBe(true);
      }
      for (const resourceId of RESOURCE_IDS) {
        const netTrade = result.resources[id]!.states[resourceId].netTrade;
        expect(Number.isFinite(netTrade)).toBe(true);
        expect(netTrade).toBeCloseTo(countryFlowNet(result, id, resourceId), 9);
      }
    }

    expect(runResourceTrade()).toEqual(result);
  });

  it("limita las exportaciones bilaterales a la producción disponible del exportador", () => {
    const exporter = baseWorld.countryOrder[0]!;
    const importer = baseWorld.countryOrder[1]!;
    const exporterEntry = baseWorld.resources![exporter]!;
    const importerEntry = baseWorld.resources![importer]!;
    const twoCountryWorld: WorldState = {
      ...baseWorld,
      countryOrder: [exporter, importer],
      resources: {
        [exporter]: {
          ...exporterEntry,
          states: {
            ...exporterEntry.states,
            energy: {
              capacity: 1,
              production: 1,
              demand: 0,
              netTrade: 0,
              inputShortage: 0,
            },
          },
        },
        [importer]: {
          ...importerEntry,
          states: {
            ...importerEntry.states,
            energy: {
              capacity: 100,
              production: 100,
              demand: 100,
              netTrade: 0,
              inputShortage: 0,
            },
          },
        },
      },
    };

    const result = runResourceTrade(twoCountryWorld);
    const energyFlows = result.flows.filter((flow) => flow.resourceId === "energy");
    expect(energyFlows).toHaveLength(1);
    const flow = energyFlows[0]!;
    expect(flow.exporter).toBe(exporter);
    expect(flow.importer).toBe(importer);
    expect(flow.quantity).toBeLessThanOrEqual(1 + 1e-9);
    expect(flow.quantity).toBeCloseTo(1, 9);
    expect(result.resources[exporter]!.states.energy.netTrade).toBeCloseTo(-flow.quantity, 9);
    expect(result.resources[importer]!.states.energy.netTrade).toBeCloseTo(flow.quantity, 9);
  });

  it("un país sin producción de minerales importa el insumo cuando lo demanda su maquinaria", () => {
    const entry = baseWorld.resources!.MEX!;
    const mex = baseWorld.countries.MEX!;
    const endowments = { ...entry.endowments, minerals: 0 };
    const states = createInitialResourceStates(
      mex.sectorGdpBillions,
      endowments,
      catalog,
      ENGINE_CONFIG,
    );
    expect(states.machinery.production).toBeGreaterThan(0);
    expect(states.minerals.production).toBe(0);
    expect(states.minerals.demand).toBeGreaterThan(0);

    const world: WorldState = {
      ...baseWorld,
      resources: { ...baseWorld.resources, MEX: { ...entry, endowments, states } },
    };
    const result = runResourceTrade(world);
    expect(result.resources.MEX!.states.minerals.netTrade).toBeGreaterThan(0);
    expect(
      result.flows.some(
        (flow) => flow.resourceId === "minerals" && flow.importer === "MEX" && flow.quantity > 0,
      ),
    ).toBe(true);
  });

  it("conserva exactamente los flujos en cada tick de una simulación acoplada", () => {
    const config = deterministicConfig();
    let world = createInitialWorldState(profiles, { config });
    const rng = createRng("resource-trade-conservation");

    for (let tick = 0; tick < 16; tick += 1) {
      world = stepWorld(world, {}, rng, { config }).world;
      expect(world.resources).toBeDefined();
      expect(world.global.resourcePrices).toBeDefined();
      for (const resourceId of RESOURCE_IDS) {
        let netSum = 0;
        for (const id of world.countryOrder) {
          const state = world.resources?.[id]?.states[resourceId];
          expect(state).toBeDefined();
          expect(Number.isFinite(state!.netTrade)).toBe(true);
          netSum += state!.netTrade;
        }
        expect(Math.abs(netSum)).toBeLessThan(1e-6);
        const price = world.global.resourcePrices![resourceId];
        expect(price).toBeGreaterThanOrEqual(40);
        expect(price).toBeLessThanOrEqual(250);
      }
    }
  });

  it("mueve precios por escasez, revierte a la base y respeta las cotas [40, 250]", () => {
    const shortage = runResourceTrade(withResourceState(baseWorld, "energy", { production: 50, demand: 150 }));
    const surplus = runResourceTrade(withResourceState(baseWorld, "energy", { production: 150, demand: 50 }));
    expect(shortage.resourcePrices.energy).toBeGreaterThan(100);
    expect(surplus.resourcePrices.energy).toBeLessThan(100);

    const balanced = withResourceState(baseWorld, "energy", { production: 100, demand: 100 });
    const reversionWorld = withAllResourcePrices(balanced, 200);
    const reverted = runResourceTrade(reversionWorld);
    expect(reverted.resourcePrices.energy).toBeLessThan(200);
    expect(reverted.resourcePrices.energy).toBeGreaterThan(100);

    const ceilingWorld = withResourceState(
      withAllResourcePrices(baseWorld, 9999),
      "energy",
      { production: 0, demand: 100 },
    );
    const ceiling = runResourceTrade(ceilingWorld);
    expect(ceiling.resourcePrices.energy).toBe(250);
    expect(ceiling.priceMetrics.energy.drivers.some((d) => d.id === "range_cap")).toBe(true);

    const floorWorld = withResourceState(
      withAllResourcePrices(baseWorld, 1),
      "energy",
      { production: 100, demand: 0 },
    );
    const floor = runResourceTrade(floorWorld);
    expect(floor.resourcePrices.energy).toBe(40);
    expect(floor.priceMetrics.energy.drivers.some((d) => d.id === "range_cap")).toBe(true);
    for (const id of RESOURCE_IDS) {
      expect(floor.resourcePrices[id]).toBeGreaterThanOrEqual(40);
      expect(floor.resourcePrices[id]).toBeLessThanOrEqual(250);
    }
  });

  it("penaliza aranceles promedio, aranceles específicos y fricciones en los flujos bilaterales", () => {
    const baseline = runResourceTrade();
    const baselineUsaImports = importsValue(baseline, "USA");

    const tariffWorld = withCountry(baseWorld, "USA", (country) => ({
      ...country,
      trade: { ...country.trade, avgTariffRate: 0.5 },
    }));
    const tariff = runResourceTrade(tariffWorld);
    expect(importsValue(tariff, "USA")).toBeLessThan(baselineUsaImports);
    expect(tariff.metrics.USA!.importContraction).toBeGreaterThan(
      baseline.metrics.USA!.importContraction,
    );

    const foodTariffWorld = withResourcePolicy(baseWorld, "USA", "food", { tariffRate: 1 });
    const foodTariff = runResourceTrade(foodTariffWorld);
    expect(importsValue(foodTariff, "USA", "food")).toBeLessThan(
      importsValue(baseline, "USA", "food"),
    );
    expect(importsValue(foodTariff, "USA", "energy")).toBeCloseTo(
      importsValue(baseline, "USA", "energy"),
      9,
    );

    const frictionWorld: WorldState = {
      ...baseWorld,
      tradeFrictions: {
        ...baseWorld.tradeFrictions,
        MEX: { ...baseWorld.tradeFrictions.MEX, USA: 0.9 },
      },
    };
    const friction = runResourceTrade(frictionWorld);
    expect(importsValue(friction, "USA")).toBeLessThan(baselineUsaImports);
    expect(friction.metrics.MEX!.exportBarrier).toBeGreaterThanOrEqual(
      baseline.metrics.MEX!.exportBarrier,
    );
  });

  it("maneja escenarios extremos y de un solo país sin NaN ni flujos negativos", () => {
    const extremeWorld = withResourceState(
      withResourcePolicy(
        withCountry(withAllResourcePrices(baseWorld, 500), "USA", (country) => ({
          ...country,
          trade: { ...country.trade, avgTariffRate: 1 },
        })),
        "USA",
        "food",
        { tariffRate: 1 },
      ),
      "energy",
      { production: 0, demand: 100 },
    );
    const extreme = runResourceTrade(extremeWorld);
    for (const flow of extreme.flows) {
      expect(Number.isFinite(flow.quantity)).toBe(true);
      expect(flow.quantity).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(flow.valueBillionsUsd)).toBe(true);
    }
    for (const resourceId of RESOURCE_IDS) {
      const totals = flowTotals(extreme, resourceId);
      expect(Math.abs(totals.exports - totals.imports)).toBeLessThan(1e-6);
      expect(extreme.resourcePrices[resourceId]).toBeGreaterThanOrEqual(40);
      expect(extreme.resourcePrices[resourceId]).toBeLessThanOrEqual(250);
    }

    const first = baseWorld.countryOrder[0]!;
    const singleWorld: WorldState = {
      ...baseWorld,
      countryOrder: [first],
      resources: { [first]: baseWorld.resources![first]! },
    };
    const single = runResourceTrade(singleWorld);
    expect(single.flows).toEqual([]);
    for (const resourceId of RESOURCE_IDS) {
      expect(single.resources[first]!.states[resourceId].netTrade).toBe(0);
      expect(Number.isFinite(single.resourcePrices[resourceId])).toBe(true);
      expect(single.resourcePrices[resourceId]).toBeGreaterThanOrEqual(40);
      expect(single.resourcePrices[resourceId]).toBeLessThanOrEqual(250);
    }
  });
});

describe("canal recursos y comercio → PIB sectorial", () => {
  function economyBase() {
    const initial = createInitialState(colProfile, ENGINE_CONFIG);
    const infrastructure = stepInfrastructure(initial.country, ENGINE_CONFIG);
    const investment = stepInvestmentClimate(infrastructure.country, infrastructure, ENGINE_CONFIG);
    return { initial, infrastructure, investment };
  }

  function stepWithChannel(channel?: EconomyResourceTradeChannel) {
    const { initial, infrastructure, investment } = economyBase();
    return stepEconomy(
      investment.country,
      initial.global,
      infrastructure,
      investment.metric,
      ENGINE_CONFIG,
      {},
      channel,
    );
  }

  it("un mayor costo de insumos importados reduce el crecimiento del PIB", () => {
    const base = stepWithChannel();
    const costly = stepWithChannel({
      importedInputCostIndex: 250,
      importDependencyRatio: 0.8,
    });
    expect(costly.monthlyGdpGrowth).toBeLessThan(base.monthlyGdpGrowth);
    expect(costly.gdpMetric.drivers.some((driver) => driver.id === "imported_input_cost")).toBe(
      true,
    );
  });

  it("la contracción de importaciones y la barrera exportadora frenan el PIB", () => {
    const base = stepWithChannel();
    const contraction = stepWithChannel({
      importContraction: 0.6,
      importDependencyRatio: 0.7,
    });
    expect(contraction.monthlyGdpGrowth).toBeLessThan(base.monthlyGdpGrowth);
    expect(
      contraction.gdpMetric.drivers.some((driver) => driver.id === "imported_input_contraction"),
    ).toBe(true);

    const sectorExposure: Partial<Record<SectorId, number>> = {
      agriculture: 0.2,
      oilAndMining: 0.2,
      industry: 0.3,
      services: 0.1,
      technology: 0.2,
    };
    const barrier = stepWithChannel({
      exportBarrier: 0.5,
      sectorExportExposure: sectorExposure,
    });
    expect(barrier.monthlyGdpGrowth).toBeLessThan(base.monthlyGdpGrowth);
    expect(
      barrier.gdpMetric.drivers.some((driver) => driver.id === "resource_export_demand"),
    ).toBe(true);
  });

  it("el multiplicador de productividad de stepResources se transmite al crecimiento sectorial", () => {
    const base = stepWithChannel();
    const productive = stepWithChannel({
      sectorProductivityMultipliers: {
        agriculture: 1.2,
        oilAndMining: 1.2,
        industry: 1.2,
        services: 1.2,
        technology: 1.2,
      },
    });
    expect(productive.monthlyGdpGrowth).toBeGreaterThan(base.monthlyGdpGrowth);
    expect(productive.gdpMetric.drivers.some((driver) => driver.id === "resource_productivity")).toBe(
      true,
    );
  });

  it("la productividad de recursos conserva su signo económico en contracción", () => {
    const sectorIds: SectorId[] = [
      "agriculture",
      "oilAndMining",
      "industry",
      "services",
      "technology",
    ];
    const multipliers = (value: number): Partial<Record<SectorId, number>> =>
      Object.fromEntries(sectorIds.map((sectorId) => [sectorId, value])) as Partial<
        Record<SectorId, number>
      >;
    const shocks: Partial<Record<SectorId, number>> = multipliers(-0.01);
    const step = (channel?: EconomyResourceTradeChannel) => {
      const { initial, infrastructure, investment } = economyBase();
      return stepEconomy(
        investment.country,
        initial.global,
        infrastructure,
        investment.metric,
        ENGINE_CONFIG,
        shocks,
        channel,
      );
    };
    const productivityDriver = (result: ReturnType<typeof step>) =>
      result.gdpMetric.drivers.find((driver) => driver.id === "resource_productivity");

    const base = step();
    expect(base.monthlyGdpGrowth).toBeLessThan(0);

    const productive = step({ sectorProductivityMultipliers: multipliers(1.5) });
    expect(productive.monthlyGdpGrowth).toBeGreaterThan(base.monthlyGdpGrowth);
    expect(productivityDriver(productive)?.delta ?? 0).toBeGreaterThan(0);

    const constrained = step({ sectorProductivityMultipliers: multipliers(0.5) });
    expect(constrained.monthlyGdpGrowth).toBeLessThan(base.monthlyGdpGrowth);
    expect(productivityDriver(constrained)?.delta ?? 0).toBeLessThan(0);
  });

  it("el valor de comercio de recursos es trazable con sus drivers por recurso", () => {
    const result = runResourceTrade();
    expect(metricDriversSum(result.worldTradeValueMetric)).toBeCloseTo(
      result.worldTradeValueMetric.value,
      9,
    );
    expect(result.worldTradeValueMetric.drivers.length).toBeGreaterThan(0);
    expect(result.metrics.MEX).toBeDefined();
  });
});
