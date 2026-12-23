import { RAW_RESOURCE_CATALOG } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { annualToWeeklyRate, assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import {
  RESOURCE_IDS,
  ResourceCatalogSchema,
  type CountryResourcesState,
  type ResourceCatalog,
  type ResourceEndowmentMap,
  type ResourceId,
  type ResourcePolicy,
  type ResourcePolicyMap,
  type ResourcePriceMap,
  type ResourceState,
  type ResourceStateMap,
  createDefaultResourcePolicyMap,
  createDefaultResourceStateMap,
} from "../schema/resources";
import type {
  CountryRuntimeState,
  SectorGdpBillions,
  SectorId,
} from "../schema/simulationState";

export type ResourceCatalogMap = Record<ResourceId, ResourceCatalog>;

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

const RESOURCE_LABELS: Record<ResourceId, string> = {
  food: "Alimentos",
  energy: "Energía",
  minerals: "Minerales",
  materials: "Materiales",
  machinery: "Maquinaria",
  pharma: "Farmacéuticos",
  electronics: "Electrónica",
  armaments: "Armamento",
};

/** Resultado del paso semanal de recursos (inmutable y trazable). */
export interface ResourcesStepResult {
  /** Estado de recursos actualizado (nuevo objeto, la entrada no se muta). */
  resources: CountryResourcesState;
  /** Suma de subsidios productivos como fracción del PIB. */
  totalSubsidyPctGdp: number;
  subsidyMetric: TrackedMetric;
  capacityMetrics: Record<ResourceId, TrackedMetric>;
  productionMetrics: Record<ResourceId, TrackedMetric>;
  demandMetrics: Record<ResourceId, TrackedMetric>;
  /** Multiplicador de productividad sectorial, con neutro 1. */
  sectorProductivityMultipliers: Record<SectorId, number>;
  sectorProductivityMetrics: Record<SectorId, TrackedMetric>;
}

/** Catálogo por defecto a partir de los datos versionados (para hidratar estados). */
export function createDefaultResourceCatalogMap(): ResourceCatalogMap {
  return {
    food: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.food),
    energy: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.energy),
    minerals: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.minerals),
    materials: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.materials),
    machinery: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.machinery),
    pharma: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.pharma),
    electronics: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.electronics),
    armaments: ResourceCatalogSchema.parse(RAW_RESOURCE_CATALOG.armaments),
  };
}

/** Demanda mínima de un insumo derivada de las recetas de recursos avanzados locales. */
function recipeInputDemand(
  inputId: ResourceId,
  productions: Record<ResourceId, number>,
  resourceCatalog: ResourceCatalogMap,
  weight: number,
): number {
  let total = 0;
  for (const consumerId of RESOURCE_IDS) {
    const entry = resourceCatalog[consumerId];
    if (entry.type !== "advanced") continue;
    const quantity = entry.inputs[inputId];
    if (quantity === undefined || quantity <= 0) continue;
    const production = Math.max(0, productions[consumerId]);
    if (production === 0) continue;
    total += production * quantity;
  }
  return Math.max(0, assertFinite(total * weight, `resources.recipeInputDemand.${inputId}`));
}

/** Estado inicial determinista por recurso a partir de dotaciones y PIB sectorial. */
export function createInitialResourceStates(
  sectorGdpBillions: SectorGdpBillions,
  endowments: ResourceEndowmentMap,
  resourceCatalog: ResourceCatalogMap,
  config: EngineConfig = ENGINE_CONFIG,
): ResourceStateMap {
  const capacityPerGdp = config.resources.initialCapacityPerSectorGdp;
  const utilization = config.resources.production.utilization;
  const recipeWeight = config.resources.demand.recipeInputDemandWeight;
  const states = createDefaultResourceStateMap();
  const productions = {} as Record<ResourceId, number>;
  for (const id of RESOURCE_IDS) {
    const parentSector = resourceCatalog[id].parentSector;
    const sectorGdp = Math.max(
      0,
      assertFinite(
        sectorGdpBillions[parentSector],
        `initResources(${id}).sectorGdp.${parentSector}`,
      ),
    );
    const endowment = Math.max(
      0,
      assertFinite(endowments[id], `initResources(${id}).endowment`),
    );
    const capacity = assertFinite(
      sectorGdp * endowment * capacityPerGdp,
      `initResources(${id}).capacity`,
    );
    const production = assertFinite(
      capacity * utilization,
      `initResources(${id}).production`,
    );
    productions[id] = production;
    states[id] = { capacity, production, demand: production, netTrade: 0, inputShortage: 0 };
  }
  for (const id of RESOURCE_IDS) {
    const demand = Math.max(
      states[id].production,
      recipeInputDemand(id, productions, resourceCatalog, recipeWeight),
    );
    states[id] = { ...states[id], demand };
  }
  return states;
}

function normalize(value: number, center: number, span: number, bound: number): number {
  const safeSpan = span > 0 ? span : 1;
  return clamp((value - center) / safeSpan, -bound, bound);
}

function copyResourcePolicies(policies: ResourcePolicyMap): ResourcePolicyMap {
  const copy = createDefaultResourcePolicyMap();
  for (const id of RESOURCE_IDS) {
    copy[id] = { ...policies[id] };
  }
  return copy;
}

/** Fusiona un parche parcial por recurso sobre un mapa completo de políticas. */
export function mergeResourcePolicyPatch(
  base: ResourcePolicyMap,
  patch?: Partial<Record<ResourceId, Partial<ResourcePolicy>>>,
): ResourcePolicyMap {
  const next = createDefaultResourcePolicyMap();
  for (const id of RESOURCE_IDS) {
    const basePolicy = base[id];
    const patchPolicy = patch?.[id];
    next[id] = {
      subsidyPctGdp:
        patchPolicy?.subsidyPctGdp !== undefined
          ? patchPolicy.subsidyPctGdp
          : basePolicy.subsidyPctGdp,
      regulatoryStance:
        patchPolicy?.regulatoryStance !== undefined
          ? patchPolicy.regulatoryStance
          : basePolicy.regulatoryStance,
      tariffRate:
        patchPolicy?.tariffRate !== undefined ? patchPolicy.tariffRate : basePolicy.tariffRate,
    };
  }
  return next;
}

function copyResourceEndowments(endowments: ResourceEndowmentMap): ResourceEndowmentMap {
  return { ...endowments };
}

function readPrice(
  prices: ResourcePriceMap,
  id: ResourceId,
  config: EngineConfig,
): number {
  return clamp(
    assertFinite(prices[id], `resources.price.${id}`),
    config.resources.priceMin,
    config.resources.priceMax,
  );
}

function regulatoryWeeklyRate(
  stance: ResourcePolicy["regulatoryStance"],
  config: EngineConfig,
): number {
  const rates = config.resources.capacityGrowth.regulatoryWeekly;
  const rate =
    stance === "promote"
      ? rates.promote
      : stance === "restrict"
        ? rates.restrict
        : rates.neutral;
  return assertFinite(rate, "resources.capacityGrowth.regulatoryWeekly");
}

function inputCostIndex(
  id: ResourceId,
  prices: ResourcePriceMap,
  catalog: ResourceCatalogMap,
  config: EngineConfig,
): number {
  const inputs = catalog[id].inputs;
  let cost = 0;
  for (const inputId of RESOURCE_IDS) {
    const quantity = inputs[inputId];
    if (quantity === undefined || quantity === 0) {
      continue;
    }
    const safeQuantity = Math.max(0, assertFinite(quantity, `resources.inputs.${id}.${inputId}`));
    cost += safeQuantity * readPrice(prices, inputId, config);
  }
  return cost;
}

function resourceHealth(state: ResourceState): number {
  if (state.demand > 0) {
    const availability = Math.max(0, state.production + state.netTrade);
    return clamp(availability / state.demand - 1, -1, 1);
  }
  return state.production > 0 ? 1 : 0;
}

/**
 * Evoluciona semanalmente capacidad, producción, demanda y escasez de insumos
 * de los ocho recursos, y calcula el costo fiscal de subsidios y los
 * multiplicadores de productividad sectorial.
 *
 * Función pura: no muta `country`, `resources`, `globalResourcePrices` ni el
 * catálogo. Todas las unidades de producción/consumo son índices relativos y
 * los subsidios se expresan como fracción del PIB.
 */
export function stepResources(
  country: CountryRuntimeState,
  resources: CountryResourcesState,
  globalResourcePrices: ResourcePriceMap,
  resourceCatalog: ResourceCatalogMap,
  config: EngineConfig = ENGINE_CONFIG,
): ResourcesStepResult {
  const resourceConfig = config.resources;
  const growthConfig = resourceConfig.capacityGrowth;
  const profitabilityConfig = resourceConfig.profitability;
  const productionConfig = resourceConfig.production;
  const utilization = productionConfig.utilization;
  const bounds = profitabilityConfig.signalBound;

  const investmentClimate = assertFinite(
    country.investmentClimate,
    `resources(${country.id}).investmentClimate`,
  );
  const infrastructure = {
    energy: assertFinite(country.infrastructure.energy, `resources(${country.id}).infra.energy`),
    transport: assertFinite(
      country.infrastructure.transport,
      `resources(${country.id}).infra.transport`,
    ),
    telecom: assertFinite(country.infrastructure.telecom, `resources(${country.id}).infra.telecom`),
  };

  const nextCapacities = {} as Record<ResourceId, number>;
  const capacityMetrics = {} as Record<ResourceId, TrackedMetric>;

  // Pasada 1: evolución de capacidad instalada según rentabilidad, clima de
  // inversión, infraestructura del sector padre, subsidio y marco regulatorio.
  for (const id of RESOURCE_IDS) {
    const previousState = resources.states[id];
    const previousCapacity = Math.max(
      0,
      assertFinite(previousState.capacity, `resources(${country.id}).${id}.capacity`),
    );
    const policy = resources.policies[id];
    const subsidy = clamp(
      assertFinite(policy.subsidyPctGdp, `resources(${country.id}).${id}.subsidyPctGdp`),
      0,
      1,
    );
    const stance = policy.regulatoryStance;

    const outputPrice = readPrice(globalResourcePrices, id, config);
    const inputCost =
      profitabilityConfig.inputCostWeight *
      inputCostIndex(id, globalResourcePrices, resourceCatalog, config);
    const profitabilitySignal = normalize(
      outputPrice - inputCost,
      profitabilityConfig.neutralMargin,
      profitabilityConfig.marginSpan,
      bounds,
    );
    const investmentSignal = normalize(
      investmentClimate,
      growthConfig.neutralInvestmentClimate,
      growthConfig.investmentClimateSpan,
      bounds,
    );

    const parentSector = resourceCatalog[id].parentSector;
    const infraWeights = config.economy.sectors[parentSector].infrastructureWeights;
    const weightedInfrastructure =
      infraWeights.energy * infrastructure.energy +
      infraWeights.transport * infrastructure.transport +
      infraWeights.telecom * infrastructure.telecom;
    const infrastructureSignal = normalize(
      weightedInfrastructure,
      growthConfig.neutralInfrastructure,
      growthConfig.infrastructureSpan,
      bounds,
    );

    const baseWeekly = annualToWeeklyRate(growthConfig.baseGrowthAnnual);
    const profitabilityRate = profitabilitySignal * growthConfig.profitabilitySensitivity;
    const investmentRate = investmentSignal * growthConfig.investmentClimateSensitivity;
    const infrastructureRate = infrastructureSignal * growthConfig.infrastructureSensitivity;
    const subsidyRate = subsidy * growthConfig.subsidySensitivity;
    const regulatoryRate = regulatoryWeeklyRate(stance, config);

    const totalGrowth =
      baseWeekly +
      profitabilityRate +
      investmentRate +
      infrastructureRate +
      subsidyRate +
      regulatoryRate;
    const boundedGrowth = clamp(
      assertFinite(totalGrowth, `resources(${country.id}).${id}.capacityGrowth`),
      growthConfig.minWeeklyGrowth,
      growthConfig.maxWeeklyGrowth,
    );
    const nextCapacity = Math.max(
      0,
      assertFinite(
        previousCapacity * (1 + boundedGrowth),
        `resources(${country.id}).${id}.nextCapacity`,
      ),
    );

    const contributionSpecs: Array<{ id: string; label: string; rate: number }> = [
      { id: "base_growth", label: "Crecimiento base", rate: baseWeekly },
      { id: "profitability", label: "Rentabilidad privada", rate: profitabilityRate },
      { id: "investment_climate", label: "Clima de inversión", rate: investmentRate },
      { id: "infrastructure", label: "Infraestructura", rate: infrastructureRate },
      { id: "subsidy", label: "Subsidio productivo", rate: subsidyRate },
      { id: "regulatory_stance", label: "Marco regulatorio", rate: regulatoryRate },
    ];
    const rawDelta = previousCapacity * totalGrowth;
    const actualDelta = nextCapacity - previousCapacity;
    const scale = rawDelta !== 0 ? actualDelta / rawDelta : 0;
    const drivers: Driver[] = contributionSpecs.map((spec) => ({
      id: spec.id,
      label: spec.label,
      delta: previousCapacity * spec.rate * scale,
    }));
    const capacityMetric = createTrackedMetric(previousCapacity, drivers);
    nextCapacities[id] = capacityMetric.value;
    capacityMetrics[id] = capacityMetric;
  }

  // Estados calculados en esta pasada; el fallback a `resources.states` solo
  // aplica cuando el insumo aún no se ha procesado (orden del catálogo).
  const computedStates: Partial<Record<ResourceId, ResourceState>> = {};
  const currentProductions = {} as Record<ResourceId, number>;
  const productionMetrics = {} as Record<ResourceId, TrackedMetric>;
  const demandMetrics = {} as Record<ResourceId, TrackedMetric>;
  const demandConfig = resourceConfig.demand;
  const demandWeeklyGrowth = annualToWeeklyRate(demandConfig.baseGrowthAnnual);

  // Pasada 2: producción efectiva con cuello de botella de insumos encadenados.
  for (const id of RESOURCE_IDS) {
    const previousState = resources.states[id];
    const previousCapacity = Math.max(
      0,
      assertFinite(previousState.capacity, `resources(${country.id}).${id}.capacity`),
    );
    const previousProduction = Math.max(
      0,
      assertFinite(previousState.production, `resources(${country.id}).${id}.production`),
    );
    const previousNetTrade = assertFinite(
      previousState.netTrade,
      `resources(${country.id}).${id}.netTrade`,
    );

    const capacity = nextCapacities[id];
    const potential = assertFinite(
      capacity * utilization,
      `resources(${country.id}).${id}.potentialProduction`,
    );

    let inputShortage = 0;
    const entry = resourceCatalog[id];
    const inputIds = RESOURCE_IDS.filter((inputId) => {
      const quantity = entry.inputs[inputId];
      return quantity !== undefined && quantity > 0;
    });
    if (entry.type === "advanced" && inputIds.length > 0) {
      let totalQuantity = 0;
      let weightedShortage = 0;
      for (const inputId of inputIds) {
        const quantity = Math.max(
          0,
          assertFinite(entry.inputs[inputId] ?? 0, `resources(${country.id}).${id}.inputs.${inputId}`),
        );
        if (quantity === 0) {
          continue;
        }
        const inputState = computedStates[inputId] ?? resources.states[inputId];
        const inputProduction = Math.max(
          0,
          assertFinite(inputState.production, `resources(${country.id}).${inputId}.production`),
        );
        const inputNetTrade = assertFinite(
          inputState.netTrade,
          `resources(${country.id}).${inputId}.netTrade`,
        );
        const available = Math.max(0, inputProduction + inputNetTrade);
        const required = potential * quantity;
        const ratio = required > 0 ? clamp((required - available) / required, 0, 1) : 0;
        totalQuantity += quantity;
        weightedShortage += quantity * ratio;
      }
      inputShortage = totalQuantity > 0 ? clamp(weightedShortage / totalQuantity, 0, 1) : 0;
    }

    const efficiency = clamp(
      1 - inputShortage * productionConfig.shortagePenaltyStrength,
      productionConfig.minEfficiency,
      1,
    );
    const targetProduction = assertFinite(
      potential * efficiency,
      `resources(${country.id}).${id}.productionTarget`,
    );
    const capacityEffect = (capacity - previousCapacity) * utilization * efficiency;
    const shortageEffect = targetProduction - previousProduction - capacityEffect;
    const productionMetric = createTrackedMetric(previousProduction, [
      { id: "capacity_growth", label: "Capacidad instalada", delta: capacityEffect },
      { id: "input_shortage", label: "Escasez de insumos", delta: shortageEffect },
    ]);
    const production = Math.max(0, productionMetric.value);
    productionMetrics[id] = productionMetric;
    currentProductions[id] = production;

    computedStates[id] = {
      capacity,
      production,
      demand: 0,
      netTrade: previousNetTrade,
      inputShortage,
    };
  }

  // Pasada 3: demanda interna propia más piso derivado de recetas locales.
  for (const id of RESOURCE_IDS) {
    const previousState = resources.states[id];
    const previousDemand = Math.max(
      0,
      assertFinite(previousState.demand, `resources(${country.id}).${id}.demand`),
    );
    const grownDemand = Math.max(
      0,
      assertFinite(
        previousDemand * (1 + demandWeeklyGrowth),
        `resources(${country.id}).${id}.nextDemand`,
      ),
    );
    const recipeFloor = recipeInputDemand(
      id,
      currentProductions,
      resourceCatalog,
      demandConfig.recipeInputDemandWeight,
    );
    const nextDemand = Math.max(
      0,
      assertFinite(
        Math.max(grownDemand, recipeFloor),
        `resources(${country.id}).${id}.nextDemand`,
      ),
    );
    const growthDelta = grownDemand - previousDemand;
    const recipeDelta = nextDemand - grownDemand;
    const drivers: Driver[] = [
      {
        id: "demand_growth",
        label: "Crecimiento de la demanda",
        delta: growthDelta,
      },
    ];
    if (recipeDelta > 0) {
      drivers.push({
        id: "recipe_input_demand",
        label: "Demanda derivada de recetas",
        delta: recipeDelta,
      });
    }
    const demandMetric = createTrackedMetric(previousDemand, drivers);
    demandMetrics[id] = demandMetric;
    const state = computedStates[id];
    if (state !== undefined) {
      computedStates[id] = { ...state, demand: Math.max(0, demandMetric.value) };
    }
  }

  const nextStates = createDefaultResourceStateMap();
  for (const id of RESOURCE_IDS) {
    const state = computedStates[id];
    if (state !== undefined) {
      nextStates[id] = state;
    }
  }

  // Costo fiscal total de subsidios y su trazabilidad por recurso.
  const subsidyDrivers: Driver[] = [];
  let totalSubsidyPctGdp = 0;
  for (const id of RESOURCE_IDS) {
    const subsidy = clamp(
      assertFinite(
        resources.policies[id].subsidyPctGdp,
        `resources(${country.id}).${id}.subsidyPctGdp`,
      ),
      0,
      1,
    );
    totalSubsidyPctGdp += subsidy;
    subsidyDrivers.push({
      id: `resource_subsidy:${id}`,
      label: `Subsidio a ${RESOURCE_LABELS[id]}`,
      delta: subsidy,
    });
  }
  const subsidyMetric = createTrackedMetric(0, subsidyDrivers);
  totalSubsidyPctGdp = Math.max(0, assertFinite(totalSubsidyPctGdp, "totalSubsidyPctGdp"));

  // Multiplicador de productividad por sector según salud de recursos asociados.
  const sectorConfig = resourceConfig.sectorProductivity;
  const sectorProductivityMultipliers = {} as Record<SectorId, number>;
  const sectorProductivityMetrics = {} as Record<SectorId, TrackedMetric>;
  for (const sectorId of SECTOR_IDS) {
    const weights: Partial<Record<ResourceId, number>> =
      sectorConfig.resourceWeights[sectorId];
    const drivers: Driver[] = [];
    for (const id of RESOURCE_IDS) {
      const weight = weights[id];
      if (weight === undefined || weight === 0) {
        continue;
      }
      const health = resourceHealth(nextStates[id]);
      const delta = sectorConfig.sensitivity * weight * health;
      drivers.push({
        id: `resource_health:${id}`,
        label: `Salud de ${RESOURCE_LABELS[id]}`,
        delta,
      });
    }
    const metric = createTrackedMetric(
      sectorConfig.neutral,
      drivers,
      [sectorConfig.min, sectorConfig.max],
    );
    sectorProductivityMultipliers[sectorId] = metric.value;
    sectorProductivityMetrics[sectorId] = metric;
  }

  const nextResources: CountryResourcesState = {
    policies: copyResourcePolicies(resources.policies),
    endowments: copyResourceEndowments(resources.endowments),
    states: nextStates,
  };

  return {
    resources: nextResources,
    totalSubsidyPctGdp,
    subsidyMetric,
    capacityMetrics,
    productionMetrics,
    demandMetrics,
    sectorProductivityMultipliers,
    sectorProductivityMetrics,
  };
}
