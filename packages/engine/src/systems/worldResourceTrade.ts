import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import {
  RESOURCE_IDS,
  createDefaultResourcePolicyMap,
  createDefaultResourceStateMap,
  type CountryResourcesState,
  type ResourceId,
  type ResourcePolicyMap,
  type ResourcePriceMap,
} from "../schema/resources";
import type { SectorId } from "../schema/simulationState";
import {
  MAX_TRADE_FRICTION,
  getBilateralValue,
  type CountryId,
  type WorldState,
} from "../schema/worldState";
import { resourceExportBarrierRate } from "./worldTrade";
import type { ResourceCatalogMap } from "./resources";

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

const SECTOR_INDEX: Record<SectorId, number> = {
  agriculture: 0,
  oilAndMining: 1,
  industry: 2,
  services: 3,
  technology: 4,
};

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

/** Flujo bilateral físico de un recurso en el tick, con su valor económico. */
export interface ResourceTradeFlow {
  resourceId: ResourceId;
  exporter: CountryId;
  importer: CountryId;
  quantity: number;
  valueBillionsUsd: number;
}

/** Señales e indicadores de comercio de recursos de un país. */
export interface ResourceTradeCountryMetrics {
  importedValueBillionsUsd: number;
  exportedValueBillionsUsd: number;
  /** Costo medio de los recursos importados (índice base 100). */
  importedInputCostIndex: number;
  /** Importaciones de recursos / valor de la demanda interna de recursos, en [0, 1]. */
  importDependencyRatio: number;
  /** Contracción de importaciones atribuible a aranceles y fricciones, en [0, 1]. */
  importContraction: number;
  /** Barrera media (exceso arancelario + fricción) soportada por las exportaciones. */
  exportBarrier: number;
  /** Exposición exportadora por sector: valor exportado / PIB sectorial. */
  sectorExportExposure: Record<SectorId, number>;
  importedInputCostMetric: TrackedMetric;
  importContractionMetric: TrackedMetric;
  exportBarrierMetric: TrackedMetric;
}

/** Resultado del comercio bilateral de recursos y precios globales del tick. */
export interface WorldResourceTradeStepResult {
  /** Recursos por país con `netTrade` actualizado (positivo = importaciones netas). */
  resources: Record<CountryId, CountryResourcesState>;
  resourcePrices: ResourcePriceMap;
  priceMetrics: Record<ResourceId, TrackedMetric>;
  flows: ResourceTradeFlow[];
  metrics: Record<CountryId, ResourceTradeCountryMetrics>;
  worldTradeValueBillionsUsd: number;
  worldTradeValueMetric: TrackedMetric;
}

function copyPolicies(policies: ResourcePolicyMap): ResourcePolicyMap {
  const copy = createDefaultResourcePolicyMap();
  for (const id of RESOURCE_IDS) {
    copy[id] = { ...policies[id] };
  }
  return copy;
}

function fallbackResources(): CountryResourcesState {
  return {
    policies: createDefaultResourcePolicyMap(),
    endowments: {
      food: 0,
      energy: 0,
      minerals: 0,
      materials: 0,
      machinery: 0,
      pharma: 0,
      electronics: 0,
      armaments: 0,
    },
    states: createDefaultResourceStateMap(),
  };
}

function readPrice(
  prices: ResourcePriceMap | undefined,
  id: ResourceId,
  config: EngineConfig,
): number {
  const tradeConfig = config.worldResourceTrade;
  return clamp(
    assertFinite(prices?.[id] ?? tradeConfig.priceBase, `worldResourceTrade.price.${id}`),
    tradeConfig.priceMin,
    tradeConfig.priceMax,
  );
}

/**
 * Resuelve el comercio bilateral de los ocho recursos y actualiza sus precios
 * globales. La asignación usa la afinidad comercial previa y penaliza aranceles
 * promedio, aranceles específicos del recurso y fricciones bilaterales. Todos
 * los flujos se derivan de una única matriz por recurso, de modo que
 * `Σ exportaciones === Σ importaciones` con error de coma flotante.
 *
 * Función pura: no muta `world`, `resourceCatalog` ni `config`.
 */
export function stepWorldResourceTrade(
  world: WorldState,
  resourceCatalog: ResourceCatalogMap,
  config: EngineConfig = ENGINE_CONFIG,
): WorldResourceTradeStepResult {
  const tradeConfig = config.worldResourceTrade;
  const order = world.countryOrder;
  const n = order.length;

  const inputResources: CountryResourcesState[] = [];
  for (const id of order) {
    const existing = world.resources?.[id];
    inputResources.push(
      existing
        ? {
            policies: copyPolicies(existing.policies),
            endowments: { ...existing.endowments },
            states: { ...existing.states },
          }
        : fallbackResources(),
    );
  }

  // Matrices planas: afinidad base y fricción bilateral.
  const affinityMatrix = new Float64Array(n * n);
  const frictionMatrix = new Float64Array(n * n);
  const previousFlows = new Float64Array(n * n);
  let bilateralTotal = 0;
  for (let from = 0; from < n; from += 1) {
    for (let to = 0; to < n; to += 1) {
      if (from === to) continue;
      const pair = from * n + to;
      const fromId = order[from]!;
      const toId = order[to]!;
      const value = Math.max(0, getBilateralValue(world.bilateralTrade, fromId, toId, 0));
      previousFlows[pair] = value;
      bilateralTotal += value;
      frictionMatrix[pair] = clamp(
        getBilateralValue(world.tradeFrictions, fromId, toId, 0),
        0,
        MAX_TRADE_FRICTION,
      );
    }
  }
  const uniform = n > 1 ? 1 / (n * (n - 1)) : 0;
  for (let from = 0; from < n; from += 1) {
    for (let to = 0; to < n; to += 1) {
      if (from === to) continue;
      const pair = from * n + to;
      const share = bilateralTotal > 0 ? previousFlows[pair]! / bilateralTotal : uniform;
      affinityMatrix[pair] = Math.max(
        tradeConfig.affinityWeight * share + (1 - tradeConfig.affinityWeight) * uniform,
        1e-12,
      );
    }
  }

  const avgTariffs = new Float64Array(n);
  const pairPenaltyBase = new Float64Array(n * n);
  for (let to = 0; to < n; to += 1) {
    const id = order[to]!;
    const avgTariff = clamp(
      assertFinite(
        world.countries[id]?.trade.avgTariffRate ?? 0,
        `worldResourceTrade(${id}).avgTariffRate`,
      ),
      0,
      1,
    );
    avgTariffs[to] = avgTariff;
    const tariffGap = Math.max(0, avgTariff - config.trade.tariffNeutralRate);
    const avgFactor = clamp(
      1 - tradeConfig.avgTariffPenalty * tariffGap,
      tradeConfig.minTradeWeight,
      1,
    );
    for (let from = 0; from < n; from += 1) {
      if (from === to) continue;
      const pair = from * n + to;
      const frictionFactor = clamp(
        1 - tradeConfig.frictionPenalty * frictionMatrix[pair]!,
        tradeConfig.minTradeWeight,
        1,
      );
      pairPenaltyBase[pair] = avgFactor * frictionFactor;
    }
  }

  const resourceCount = RESOURCE_IDS.length;
  const exportQty: Float64Array[] = [];
  const importQty: Float64Array[] = [];
  const importedValueByResource: Float64Array[] = [];
  const exportedValueByResource: Float64Array[] = [];
  const exportBarrierByResource: Float64Array[] = [];
  const importContractionByResource: Float64Array[] = [];
  const demandValueByResource: Float64Array[] = [];
  const sectorExportedValue: Float64Array[] = [];
  for (let i = 0; i < n; i += 1) {
    exportQty.push(new Float64Array(resourceCount));
    importQty.push(new Float64Array(resourceCount));
    importedValueByResource.push(new Float64Array(resourceCount));
    exportedValueByResource.push(new Float64Array(resourceCount));
    exportBarrierByResource.push(new Float64Array(resourceCount));
    importContractionByResource.push(new Float64Array(resourceCount));
    demandValueByResource.push(new Float64Array(resourceCount));
    sectorExportedValue.push(new Float64Array(SECTOR_IDS.length));
  }

  const flows: ResourceTradeFlow[] = [];
  const resourcePrices = {} as ResourcePriceMap;
  const priceMetrics = {} as Record<ResourceId, TrackedMetric>;
  const worldTradeValueDrivers: Driver[] = [];
  let worldTradeValueBillionsUsd = 0;

  const production = new Float64Array(n);
  const demand = new Float64Array(n);
  const supplyShare = new Float64Array(n);
  const demandShare = new Float64Array(n);
  const freeColumn = new Float64Array(n);
  const weightedColumn = new Float64Array(n);
  const resourceTariffs = new Float64Array(n);
  const resourceFactors = new Float64Array(n);
  const penalties = new Float64Array(n * n);
  const weights = new Float64Array(n * n);

  for (let rIndex = 0; rIndex < resourceCount; rIndex += 1) {
    const resourceId = RESOURCE_IDS[rIndex]!;
    const price = readPrice(world.global.resourcePrices, resourceId, config);
    let totalSupply = 0;
    let totalDemand = 0;

    for (let i = 0; i < n; i += 1) {
      const id = order[i]!;
      const state = inputResources[i]!.states[resourceId];
      const prod = Math.max(
        0,
        assertFinite(state.production, `worldResourceTrade(${id}).${resourceId}.production`),
      );
      const dem = Math.max(
        0,
        assertFinite(state.demand, `worldResourceTrade(${id}).${resourceId}.demand`),
      );
      production[i] = prod;
      demand[i] = dem;
      totalSupply += prod;
      totalDemand += dem;
      demandValueByResource[i]![rIndex] = (dem * price) / tradeConfig.priceBase;
      importContractionByResource[i]![rIndex] = 0;
    }

    // Precio global: presión oferta/demanda más reversión suave a la base 100.
    const imbalance =
      totalSupply + totalDemand > 0
        ? clamp((totalDemand - totalSupply) / Math.max(totalDemand, totalSupply), -1, 1)
        : 0;
    const balanceDelta = price * tradeConfig.priceAdjustmentSensitivity * imbalance;
    const reversionDelta = tradeConfig.priceReversionWeekly * (tradeConfig.priceBase - price);
    const priceMetric = createTrackedMetric(
      price,
      [
        {
          id: "supply_demand_balance",
          label: "Balance oferta-demanda mundial",
          delta: balanceDelta,
        },
        {
          id: "reversion_to_base",
          label: "Reversión a la base",
          delta: reversionDelta,
        },
      ],
      [tradeConfig.priceMin, tradeConfig.priceMax],
    );
    resourcePrices[resourceId] = priceMetric.value;
    priceMetrics[resourceId] = priceMetric;

    const traded =
      n > 1 && totalSupply > 0 && totalDemand > 0
        ? tradeConfig.tradeOpennessShare * Math.min(totalSupply, totalDemand)
        : 0;

    if (traded > 0) {
      weights.fill(0);
      for (let i = 0; i < n; i += 1) {
        supplyShare[i] = production[i]! / totalSupply;
        demandShare[i] = demand[i]! / totalDemand;
        freeColumn[i] = 0;
        weightedColumn[i] = 0;
        const base = inputResources[i]!.policies[resourceId].tariffRate;
        const resourceTariff = clamp(
          assertFinite(base, `worldResourceTrade(${order[i]!}).${resourceId}.tariffRate`),
          0,
          1,
        );
        resourceTariffs[i] = resourceTariff;
        resourceFactors[i] = clamp(
          1 - tradeConfig.resourceTariffPenalty * resourceTariff,
          tradeConfig.minTradeWeight,
          1,
        );
      }

      let weightedTotal = 0;
      let freeTotal = 0;
      for (let from = 0; from < n; from += 1) {
        const supply = supplyShare[from]!;
        if (supply === 0) continue;
        for (let to = 0; to < n; to += 1) {
          if (from === to) continue;
          const pair = from * n + to;
          const basePair = supply * demandShare[to]! * affinityMatrix[pair]!;
          freeTotal += basePair;
          const penalty = Math.max(
            tradeConfig.minTradeWeight,
            pairPenaltyBase[pair]! * resourceFactors[to]!,
          );
          penalties[pair] = penalty;
          const weight = basePair * penalty;
          weights[pair] = weight;
          weightedTotal += weight;
          const baseColumn = supply * affinityMatrix[pair]!;
          freeColumn[to]! += baseColumn;
          weightedColumn[to]! += baseColumn * penalty;
        }
      }

      if (weightedTotal > 0) {
        const flowMatrix = new Float64Array(n * n);
        const remainingCapacity = new Float64Array(n);
        const saturated = new Uint8Array(n);
        for (let i = 0; i < n; i += 1) {
          remainingCapacity[i] = production[i]!;
        }
        let remainingTarget = traded;

        // Reparto proporcional con tope por producción disponible de cada
        // exportador; el remanente se redistribuye entre exportadores con oferta.
        for (let pass = 0; pass < n && remainingTarget > 0; pass += 1) {
          const activeExporterWeights = new Float64Array(n);
          let activeWeightTotal = 0;
          for (let from = 0; from < n; from += 1) {
            if (saturated[from] !== 0 || remainingCapacity[from]! <= 0) continue;
            let fromWeight = 0;
            for (let to = 0; to < n; to += 1) {
              if (from === to) continue;
              fromWeight += weights[from * n + to]!;
            }
            activeExporterWeights[from] = fromWeight;
            activeWeightTotal += fromWeight;
          }
          if (activeWeightTotal <= 0) break;

          const scale = remainingTarget / activeWeightTotal;
          let cappedAny = false;
          for (let from = 0; from < n; from += 1) {
            const fromWeight = activeExporterWeights[from]!;
            if (fromWeight <= 0) continue;
            const proposedExport = scale * fromWeight;
            if (proposedExport > remainingCapacity[from]!) {
              const capScale = remainingCapacity[from]! / fromWeight;
              for (let to = 0; to < n; to += 1) {
                if (from === to) continue;
                const pair = from * n + to;
                flowMatrix[pair] = weights[pair]! * capScale;
              }
              remainingTarget -= remainingCapacity[from]!;
              remainingCapacity[from] = 0;
              saturated[from] = 1;
              cappedAny = true;
            }
          }
          if (!cappedAny) {
            for (let from = 0; from < n; from += 1) {
              if (activeExporterWeights[from]! <= 0) continue;
              for (let to = 0; to < n; to += 1) {
                if (from === to) continue;
                const pair = from * n + to;
                flowMatrix[pair] = weights[pair]! * scale;
              }
            }
            remainingTarget = 0;
            break;
          }
        }

        const valueFactor = price / tradeConfig.priceBase;
        const parentSector = resourceCatalog[resourceId].parentSector;
        const sectorIndex = SECTOR_INDEX[parentSector];
        let resourceTradeValue = 0;

        for (let from = 0; from < n; from += 1) {
          const fromId = order[from]!;
          for (let to = 0; to < n; to += 1) {
            if (from === to) continue;
            const pair = from * n + to;
            const flow = flowMatrix[pair]!;
            if (flow <= 0) continue;
            const value = flow * valueFactor;
            const outQty = exportQty[from]!;
            const inQty = importQty[to]!;
            const outValue = exportedValueByResource[from]!;
            const inValue = importedValueByResource[to]!;
            const outSector = sectorExportedValue[from]!;
            outQty[rIndex] = outQty[rIndex]! + flow;
            inQty[rIndex] = inQty[rIndex]! + flow;
            outValue[rIndex] = outValue[rIndex]! + value;
            inValue[rIndex] = inValue[rIndex]! + value;
            outSector[sectorIndex] = outSector[sectorIndex]! + value;
            const barrier = resourceExportBarrierRate(
              avgTariffs[to]!,
              resourceTariffs[to]!,
              frictionMatrix[pair]!,
              config,
            );
            const outBarrier = exportBarrierByResource[from]!;
            outBarrier[rIndex] = outBarrier[rIndex]! + value * barrier;
            resourceTradeValue += value;
            flows.push({
              resourceId,
              exporter: fromId,
              importer: order[to]!,
              quantity: flow,
              valueBillionsUsd: value,
            });
          }
        }
        worldTradeValueBillionsUsd += resourceTradeValue;
        worldTradeValueDrivers.push({
          id: `resource_trade_value:${resourceId}`,
          label: `Comercio de ${RESOURCE_LABELS[resourceId]}`,
          delta: resourceTradeValue,
        });

        // Contracción de cada importador frente a una asignación sin penalizaciones.
        if (freeTotal > 0) {
          const globalFactor = freeTotal / weightedTotal;
          for (let to = 0; to < n; to += 1) {
            if (demandShare[to]! === 0) continue;
            const free = freeColumn[to]!;
            if (free <= 0) continue;
            const ratio = (weightedColumn[to]! / free) * globalFactor;
            importContractionByResource[to]![rIndex] = clamp(1 - ratio, 0, 1);
          }
        }
      }
    }
  }

  // Recursos actualizados por país con `netTrade = importaciones - exportaciones`.
  const nextResources: Record<CountryId, CountryResourcesState> = {};
  for (let i = 0; i < n; i += 1) {
    const id = order[i]!;
    const previous = inputResources[i]!;
    const states = createDefaultResourceStateMap();
    for (let rIndex = 0; rIndex < resourceCount; rIndex += 1) {
      const resourceId = RESOURCE_IDS[rIndex]!;
      const previousState = previous.states[resourceId];
      const netTrade = assertFinite(
        importQty[i]![rIndex]! - exportQty[i]![rIndex]!,
        `worldResourceTrade(${id}).${resourceId}.netTrade`,
      );
      states[resourceId] = { ...previousState, netTrade };
    }
    nextResources[id] = {
      policies: copyPolicies(previous.policies),
      endowments: { ...previous.endowments },
      states,
    };
  }

  const metrics: Record<CountryId, ResourceTradeCountryMetrics> = {};
  for (let i = 0; i < n; i += 1) {
    const id = order[i]!;
    const country = world.countries[id];
    const importedCostDrivers: Driver[] = [];
    const barrierDrivers: Driver[] = [];
    let importedValue = 0;
    let exportedValue = 0;
    let demandValue = 0;
    let importedWeightedCost = 0;
    let exportedBarrier = 0;
    let contractionWeighted = 0;

    for (let rIndex = 0; rIndex < resourceCount; rIndex += 1) {
      const resourceId = RESOURCE_IDS[rIndex]!;
      const importedValueResource = importedValueByResource[i]![rIndex]!;
      const exportedValueResource = exportedValueByResource[i]![rIndex]!;
      const demandValueResource = demandValueByResource[i]![rIndex]!;
      const contractionResource = importContractionByResource[i]![rIndex]!;
      const barrierResource = exportBarrierByResource[i]![rIndex]!;
      importedValue += importedValueResource;
      exportedValue += exportedValueResource;
      demandValue += demandValueResource;
      importedWeightedCost += importedValueResource * resourcePrices[resourceId];
      exportedBarrier += barrierResource;
      contractionWeighted += demandValueResource * contractionResource;
    }

    const importedInputCostIndex =
      importedValue > 0
        ? clamp(
            importedWeightedCost / importedValue,
            tradeConfig.priceMin,
            tradeConfig.priceMax,
          )
        : tradeConfig.priceBase;
    if (importedValue > 0) {
      for (let rIndex = 0; rIndex < resourceCount; rIndex += 1) {
        const resourceId = RESOURCE_IDS[rIndex]!;
        const valueShare = importedValueByResource[i]![rIndex]! / importedValue;
        if (valueShare <= 0) continue;
        importedCostDrivers.push({
          id: `imported_resource:${resourceId}`,
          label: `Costo de ${RESOURCE_LABELS[resourceId]} importado`,
          delta: valueShare * (resourcePrices[resourceId] - tradeConfig.priceBase),
        });
      }
    }
    for (let rIndex = 0; rIndex < resourceCount; rIndex += 1) {
      const resourceId = RESOURCE_IDS[rIndex]!;
      const value = exportedValueByResource[i]![rIndex]!;
      if (value <= 0 || exportedValue <= 0) continue;
      const barrierResource = exportBarrierByResource[i]![rIndex]! / value;
      barrierDrivers.push({
        id: `export_barrier:${resourceId}`,
        label: `Barrera a exportaciones de ${RESOURCE_LABELS[resourceId]}`,
        delta: (value / exportedValue) * barrierResource,
      });
    }
    const importDependencyRatio = demandValue > 0 ? clamp(importedValue / demandValue, 0, 1) : 0;
    const importContraction = demandValue > 0 ? clamp(contractionWeighted / demandValue, 0, 1) : 0;
    const exportBarrier = exportedValue > 0 ? clamp(exportedBarrier / exportedValue, 0, 10) : 0;

    const contractionMetricDrivers: Driver[] =
      demandValue > 0
        ? RESOURCE_IDS.flatMap((resourceId, rIndex) => {
            const contraction = importContractionByResource[i]![rIndex]!;
            if (contraction <= 0) return [];
            return [
              {
                id: `import_contraction:${resourceId}`,
                label: `Contracción de importaciones de ${RESOURCE_LABELS[resourceId]}`,
                delta: (demandValueByResource[i]![rIndex]! / demandValue) * contraction,
              },
            ];
          })
        : [];

    const sectorExportExposure = {} as Record<SectorId, number>;
    for (let sIndex = 0; sIndex < SECTOR_IDS.length; sIndex += 1) {
      const sectorId = SECTOR_IDS[sIndex]!;
      const sectorGdp = Math.max(
        0,
        assertFinite(
          country?.sectorGdpBillions[sectorId] ?? 0,
          `worldResourceTrade(${id}).${sectorId}.gdp`,
        ),
      );
      const exportedSector = sectorExportedValue[i]![sIndex]!;
      sectorExportExposure[sectorId] =
        sectorGdp > 0
          ? clamp(
              exportedSector / sectorGdp,
              0,
              tradeConfig.economyChannel.maxSectorExportExposure,
            )
          : 0;
    }

    metrics[id] = {
      importedValueBillionsUsd: importedValue,
      exportedValueBillionsUsd: exportedValue,
      importedInputCostIndex,
      importDependencyRatio,
      importContraction,
      exportBarrier,
      sectorExportExposure,
      importedInputCostMetric: createTrackedMetric(
        tradeConfig.priceBase,
        importedCostDrivers,
        [tradeConfig.priceMin, tradeConfig.priceMax],
      ),
      importContractionMetric: createTrackedMetric(0, contractionMetricDrivers),
      exportBarrierMetric: createTrackedMetric(0, barrierDrivers),
    };
  }

  return {
    resources: nextResources,
    resourcePrices,
    priceMetrics,
    flows,
    metrics,
    worldTradeValueBillionsUsd: assertFinite(
      worldTradeValueBillionsUsd,
      "worldResourceTrade.worldTradeValueBillionsUsd",
    ),
    worldTradeValueMetric: createTrackedMetric(0, worldTradeValueDrivers),
  };
}
