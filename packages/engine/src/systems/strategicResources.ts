import { RAW_STRATEGIC_RESOURCES } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, roundTo } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { RegionRuntimeState } from "../schema/regions";
import type { CountryRuntimeState } from "../schema/simulationState";
import {
  ResourceAgreementSchema,
  StrategicResourceCatalogSchema,
  WorldStrategicResourcesStateSchema,
  type CountryStrategicResourceBalance,
  type CountryStrategicResourceBalances,
  type GlobalStrategicResourcePrices,
  type ResourceAgreement,
  type ResourceAgreementStatus,
  type StrategicResourceCatalog,
  type StrategicResourceDefinition,
  type StrategicResourceSectorWeights,
  type WorldStrategicResourcesState,
} from "../schema/strategicResources";
import type { StrategicResourceCondition } from "../schema/technology";
import {
  STRATEGIC_RESOURCE_IDS,
  type StrategicResourceId,
} from "../schema/uniqueMegaprojects";
import type { CountryId, WorldState } from "../schema/worldState";
import {
  createDefaultUniqueMegaprojectCatalog,
  type UniqueMegaprojectCatalogMap,
} from "./megaprojects";

type ResourceMap<T> = Record<StrategicResourceId, T>;
export type StrategicResourceCatalogMap = Record<StrategicResourceId, StrategicResourceDefinition>;

const DEFAULT_CATALOG: StrategicResourceCatalog = StrategicResourceCatalogSchema.parse(
  RAW_STRATEGIC_RESOURCES,
);

function cloneDefinition(definition: StrategicResourceDefinition): StrategicResourceDefinition {
  return {
    ...definition,
    sectorProductionWeights: { ...definition.sectorProductionWeights },
    traitProductionBonuses: { ...definition.traitProductionBonuses },
    megaprojectProductionBonuses: { ...definition.megaprojectProductionBonuses },
    techProductionBonuses: { ...definition.techProductionBonuses },
    demandSectorWeights: { ...definition.demandSectorWeights },
  };
}

/** Carga y valida el catálogo de los 5 recursos estratégicos (`strategic_resources.json`). */
export function createDefaultStrategicResourceCatalog(): StrategicResourceCatalog {
  return DEFAULT_CATALOG.map(cloneDefinition);
}

function catalogMap(catalog: StrategicResourceCatalog): StrategicResourceCatalogMap {
  const byId = {} as Record<StrategicResourceId, StrategicResourceDefinition | undefined>;
  for (const definition of catalog) byId[definition.id] = definition;
  for (const id of STRATEGIC_RESOURCE_IDS) {
    if (byId[id] === undefined) {
      throw new RangeError(`strategicResources: falta la definición del recurso "${id}"`);
    }
  }
  return byId as StrategicResourceCatalogMap;
}

function emptyResourceMap<T>(factory: () => T): ResourceMap<T> {
  return {
    energy: factory(),
    critical_minerals: factory(),
    semiconductors: factory(),
    strategic_food: factory(),
    advanced_tech: factory(),
  };
}

function cloneBalance(balance: CountryStrategicResourceBalance): CountryStrategicResourceBalance {
  return { ...balance };
}

function cloneBalances(balances: CountryStrategicResourceBalances): CountryStrategicResourceBalances {
  return {
    energy: cloneBalance(balances.energy),
    critical_minerals: cloneBalance(balances.critical_minerals),
    semiconductors: cloneBalance(balances.semiconductors),
    strategic_food: cloneBalance(balances.strategic_food),
    advanced_tech: cloneBalance(balances.advanced_tech),
  };
}

function cloneState(state: WorldStrategicResourcesState): WorldStrategicResourcesState {
  const balancesByCountry: Record<CountryId, CountryStrategicResourceBalances> = {};
  for (const countryId of Object.keys(state.balancesByCountry)) {
    const balances = state.balancesByCountry[countryId];
    if (balances !== undefined) balancesByCountry[countryId] = cloneBalances(balances);
  }
  return {
    balancesByCountry,
    agreements: state.agreements.map((agreement) => ({ ...agreement })),
    globalPrices: { ...state.globalPrices },
  };
}

function zeroBalance(): CountryStrategicResourceBalance {
  return {
    production: 0,
    demand: 0,
    netBalanceBeforeAgreements: 0,
    agreementExports: 0,
    agreementImports: 0,
    autoMarketImports: 0,
    netBalance: 0,
    uncoveredDeficit: 0,
  };
}

function defaultPrices(catalog: StrategicResourceCatalog): GlobalStrategicResourcePrices {
  const byId = catalogMap(catalog);
  const prices = {} as Record<StrategicResourceId, number>;
  for (const id of STRATEGIC_RESOURCE_IDS) {
    const definition = byId[id];
    prices[id] = assertFinite(
      definition.baseGlobalPriceUsd,
      `strategicResources.baseGlobalPriceUsd.${id}`,
    );
  }
  return prices as GlobalStrategicResourcePrices;
}

function sectorWeighted(
  sectors: CountryRuntimeState["economy"]["sectors"],
  weights: StrategicResourceSectorWeights,
): number {
  const value =
    sectors.agriculture * weights.agriculture +
    sectors.oilAndMining * weights.oilAndMining +
    sectors.industry * weights.industry +
    sectors.services * weights.services +
    sectors.technology * weights.technology;
  return assertFinite(Math.max(0, value), "strategicResources.sectorWeighted");
}

function resolvedUnlockedTechIds(
  country: CountryRuntimeState,
  options: StepStrategicResourcesOptions,
): readonly string[] {
  return options.unlockedTechIdsByCountry?.[country.id] ?? country.unlockedTechIds ?? [];
}

function resolvedRegions(country: CountryRuntimeState): readonly RegionRuntimeState[] {
  return country.regions ?? [];
}

function productionBonusFactor(
  definition: StrategicResourceDefinition,
  country: CountryRuntimeState,
  options: StepStrategicResourcesOptions,
  config: EngineConfig,
): number {
  const regions = resolvedRegions(country);
  let bonus = 0;
  for (const region of regions) {
    for (const trait of region.traits) {
      const traitBonus = definition.traitProductionBonuses[trait];
      if (traitBonus !== undefined) bonus += traitBonus;
    }
  }
  for (const region of regions) {
    for (const project of region.megaprojects) {
      if (project.phase !== "completed") continue;
      const projectBonus = definition.megaprojectProductionBonuses[project.definitionId];
      if (projectBonus !== undefined) bonus += projectBonus;
    }
  }
  const unlocked = [...new Set(resolvedUnlockedTechIds(country, options))].sort();
  for (const techId of unlocked) {
    const techBonus = definition.techProductionBonuses[techId];
    if (techBonus !== undefined) bonus += techBonus;
  }
  return clamp(1 + bonus, 1, config.strategicResources.maxProductionBonusMultiplier);
}

interface ActiveUniqueNeeds {
  needs: ResourceMap<number>;
  requiredResources: Set<StrategicResourceId>;
}

function collectActiveUniqueNeeds(
  country: CountryRuntimeState,
  uniqueCatalog: UniqueMegaprojectCatalogMap,
  config: EngineConfig,
): ActiveUniqueNeeds {
  const needs = emptyResourceMap(() => 0);
  const requiredResources = new Set<StrategicResourceId>();
  for (const region of resolvedRegions(country)) {
    for (const project of region.megaprojects) {
      if (project.phase === "completed") continue;
      const definition = uniqueCatalog[project.definitionId];
      const resourceNeeds = definition?.strategicResourceNeeds;
      if (resourceNeeds === undefined) continue;
      for (const id of STRATEGIC_RESOURCE_IDS) {
        const need = resourceNeeds[id];
        if (need === undefined || need <= 0) continue;
        requiredResources.add(id);
        needs[id] += need * config.strategicResources.uniqueMegaprojectNeedWeeklyWeight;
      }
    }
  }
  return { needs, requiredResources };
}

function floorTo(value: number, decimals: number): number {
  const safe = assertFinite(value, "strategicResources.floorTo");
  const factor = 10 ** clamp(Math.trunc(decimals), 0, 15);
  return Math.floor(safe * factor) / factor;
}

function agreementPairKey(supplierId: string, buyerId: string): string {
  return `${supplierId}:${buyerId}`;
}

export interface ResourceAgreementProposal {
  supplierId: string;
  buyerId: string;
  resourceId: StrategicResourceId;
  volume: number;
  durationWeeks: number;
  pricePremium?: number;
}

export interface CreateResourceAgreementResult {
  state: WorldStrategicResourcesState;
  agreement: ResourceAgreement;
}

/** Crea un acuerdo bilateral activo sin mutar el estado de entrada. */
export function createResourceAgreement(
  state: WorldStrategicResourcesState,
  proposal: ResourceAgreementProposal,
  tick: number,
): CreateResourceAgreementResult {
  const nextState = cloneState(state);
  const usedIds = new Set(nextState.agreements.map((agreement) => agreement.id));
  const baseId = `agreement-${proposal.supplierId}-${proposal.buyerId}-${proposal.resourceId}-${tick}`;
  let id = baseId;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  const agreement = ResourceAgreementSchema.parse({
    id,
    supplierId: proposal.supplierId,
    buyerId: proposal.buyerId,
    resourceId: proposal.resourceId,
    volume: proposal.volume,
    durationWeeks: proposal.durationWeeks,
    remainingWeeks: proposal.durationWeeks,
    pricePremium: proposal.pricePremium ?? 0,
    status: "active" satisfies ResourceAgreementStatus,
    createdTick: tick,
  });
  nextState.agreements = [...nextState.agreements, agreement];
  return { state: nextState, agreement };
}

export interface CancelResourceAgreementResult {
  state: WorldStrategicResourcesState;
  cancelled: boolean;
  agreement?: ResourceAgreement;
}

/** Cancela un acuerdo bilateral (o lo marca por embargo) sin mutar la entrada. */
export function cancelResourceAgreement(
  state: WorldStrategicResourcesState,
  agreementId: string,
  reason: "cancelled" | "cancelled_embargo" = "cancelled",
): CancelResourceAgreementResult {
  const nextState = cloneState(state);
  const index = nextState.agreements.findIndex((agreement) => agreement.id === agreementId);
  if (index === -1) {
    return { state: nextState, cancelled: false };
  }
  const current = nextState.agreements[index];
  if (current === undefined) return { state: nextState, cancelled: false };
  const updated: ResourceAgreement = {
    ...current,
    status: reason,
    remainingWeeks: 0,
  };
  nextState.agreements = nextState.agreements.map((agreement, position) =>
    position === index ? updated : agreement,
  );
  return { state: nextState, cancelled: true, agreement: updated };
}

export interface StepStrategicResourcesOptions {
  /** Pares ordenados embargados con clave `"PROVEEDOR:COMPRADOR"`. */
  embargoedPairs?: ReadonlySet<string>;
  catalog?: StrategicResourceCatalog;
  unlockedTechIdsByCountry?: Partial<Record<CountryId, readonly string[]>>;
  uniqueMegaprojectCatalog?: UniqueMegaprojectCatalogMap;
}

export interface CountryStrategicResourceImpact {
  /** Multiplicador de velocidad de obras (<= 1) por escasez de recursos requeridos. */
  megaprojectSpeedMultiplier: number;
  /** Presión anual de inflación causada por déficits no cubiertos, en decimal. */
  inflationAnnualMetric: TrackedMetric;
  /** Penalización aditiva de costo industrial (fracción) por déficits no cubiertos. */
  industrialCostPenalty: number;
  /** Ingresos semanales por ventas de acuerdos activos, en miles de millones USD. */
  supplierRevenueBillionsWeekly: number;
  /** Costo semanal de importaciones por acuerdos y mercado automático, en miles de millones USD. */
  buyerCostBillionsWeekly: number;
  /** Condiciones por recurso compatibles con `TechnologyContext.strategicResourceConditions`. */
  resourceConditions: Partial<Record<StrategicResourceId, StrategicResourceCondition>>;
}

export interface StrategicResourcesStepResult {
  state: WorldStrategicResourcesState;
  impactsByCountry: Record<CountryId, CountryStrategicResourceImpact>;
  /** Bono de afinidad positiva por par ordenado (`"AAA:BBB"`) y su inverso. */
  diplomaticAffinityByPair: Record<string, number>;
  /** Volumen efectivamente entregado por acuerdo en este tick. */
  deliveredVolumeByAgreementId: Record<string, number>;
}

function classifyCondition(
  balance: CountryStrategicResourceBalance,
  epsilon: number,
): StrategicResourceCondition {
  if (balance.uncoveredDeficit > epsilon || balance.netBalance < -epsilon) return "deficit";
  if (balance.production > balance.demand + epsilon) return "surplus";
  return "present";
}

/**
 * Avanza una semana los 5 recursos estratégicos: producción/demanda por país,
 * acuerdos bilaterales con prorrateo conservativo, embargos, mercado automático
 * e impactos reales con trazabilidad causal. 100 % puro y determinista.
 */
export function stepStrategicResources(
  world: WorldState,
  state: WorldStrategicResourcesState,
  options: StepStrategicResourcesOptions = {},
  config: EngineConfig = ENGINE_CONFIG,
): StrategicResourcesStepResult {
  const catalog = options.catalog ?? DEFAULT_CATALOG;
  const uniqueCatalog = options.uniqueMegaprojectCatalog ?? createDefaultUniqueMegaprojectCatalog();
  const srConfig = config.strategicResources;
  const decimals = srConfig.roundingDecimals;
  const byId = catalogMap(catalog);

  const productionByCountry: Record<CountryId, ResourceMap<number>> = {};
  const workingBalances: Record<CountryId, CountryStrategicResourceBalances> = {};
  const requiredResourcesByCountry: Record<CountryId, Set<StrategicResourceId>> = {};

  for (const countryId of world.countryOrder) {
    const country = world.countries[countryId];
    if (country === undefined) {
      throw new RangeError(`strategicResources: país inexistente "${countryId}"`);
    }
    const gdp = assertFinite(country.economy.gdpBillionsUsd, `strategicResources.gdp.${countryId}`);
    const safeGdp = Math.max(0, gdp);
    const sectors = country.economy.sectors;
    const activeNeeds = collectActiveUniqueNeeds(country, uniqueCatalog, config);
    requiredResourcesByCountry[countryId] = activeNeeds.requiredResources;

    const production = emptyResourceMap(() => 0);
    const demand = emptyResourceMap(() => 0);
    const balances = emptyResourceMap(zeroBalance);

    for (const resourceId of STRATEGIC_RESOURCE_IDS) {
      const definition = byId[resourceId];
      const productionWeighted = sectorWeighted(sectors, definition.sectorProductionWeights);
      const demandWeighted = sectorWeighted(sectors, definition.demandSectorWeights);
      const bonusFactor = productionBonusFactor(
        definition,
        country,
        options,
        config,
      );
      const resourceProduction = roundTo(
        safeGdp * srConfig.productionUnitsPerGdp * productionWeighted * bonusFactor,
        decimals,
      );
      const resourceDemand = roundTo(
        safeGdp * srConfig.demandUnitsPerGdp * demandWeighted + activeNeeds.needs[resourceId],
        decimals,
      );
      production[resourceId] = assertFinite(
        Math.max(0, resourceProduction),
        `strategicResources.production.${countryId}.${resourceId}`,
      );
      demand[resourceId] = assertFinite(
        Math.max(0, resourceDemand),
        `strategicResources.demand.${countryId}.${resourceId}`,
      );
      balances[resourceId] = {
        ...zeroBalance(),
        production: production[resourceId],
        demand: demand[resourceId],
      };
    }
    productionByCountry[countryId] = production;
    workingBalances[countryId] = balances;
  }

  const drafts = state.agreements.map((agreement) => ({
    agreement: { ...agreement },
    eligible: false,
    deliveredVolume: 0,
  }));

  for (const draft of drafts) {
    if (draft.agreement.status !== "active") continue;
    const pairKey = agreementPairKey(draft.agreement.supplierId, draft.agreement.buyerId);
    if (options.embargoedPairs?.has(pairKey) === true) {
      draft.agreement.status = "cancelled_embargo";
      draft.agreement.remainingWeeks = 0;
      continue;
    }
    if (draft.agreement.remainingWeeks <= 0) {
      draft.agreement.status = "expired";
      continue;
    }
    draft.eligible = true;
  }

  const requestedBySupplierResource = new Map<string, number>();
  for (const draft of drafts) {
    if (!draft.eligible) continue;
    const key = `${draft.agreement.supplierId}:${draft.agreement.resourceId}`;
    requestedBySupplierResource.set(
      key,
      (requestedBySupplierResource.get(key) ?? 0) + draft.agreement.volume,
    );
  }

  const ratioBySupplierResource = new Map<string, number>();
  for (const [key, requested] of requestedBySupplierResource) {
    const separator = key.lastIndexOf(":");
    const supplierId = key.slice(0, separator);
    const resourceId = key.slice(separator + 1) as StrategicResourceId;
    const supplierProduction = productionByCountry[supplierId]?.[resourceId] ?? 0;
    const available = Math.max(0, supplierProduction) * srConfig.exportableSupplyShare;
    const ratio = requested > 0 ? clamp(available / requested, 0, 1) : 0;
    ratioBySupplierResource.set(key, assertFinite(ratio, `strategicResources.ratio.${key}`));
  }

  for (const draft of drafts) {
    if (!draft.eligible) continue;
    const key = `${draft.agreement.supplierId}:${draft.agreement.resourceId}`;
    const ratio = ratioBySupplierResource.get(key) ?? 0;
    draft.deliveredVolume = floorTo(draft.agreement.volume * ratio, decimals);
  }

  const deliveredVolumeByAgreementId: Record<string, number> = {};
  for (const draft of drafts) {
    const { agreement } = draft;
    deliveredVolumeByAgreementId[agreement.id] = draft.deliveredVolume;
    if (draft.deliveredVolume > 0) {
      const supplierBalances = workingBalances[agreement.supplierId];
      const buyerBalances = workingBalances[agreement.buyerId];
      if (supplierBalances !== undefined && buyerBalances !== undefined) {
        const supplierBalance = supplierBalances[agreement.resourceId];
        const buyerBalance = buyerBalances[agreement.resourceId];
        supplierBalance.agreementExports = assertFinite(
          supplierBalance.agreementExports + draft.deliveredVolume,
          `strategicResources.agreementExports.${agreement.id}`,
        );
        buyerBalance.agreementImports = assertFinite(
          buyerBalance.agreementImports + draft.deliveredVolume,
          `strategicResources.agreementImports.${agreement.id}`,
        );
      }
    }
    if (draft.eligible) {
      const nextRemaining = Math.max(0, agreement.remainingWeeks - 1);
      agreement.remainingWeeks = nextRemaining;
      if (nextRemaining === 0) agreement.status = "expired";
    }
  }

  const finalBalances: Record<CountryId, CountryStrategicResourceBalances> = {};
  for (const countryId of world.countryOrder) {
    const working = workingBalances[countryId];
    if (working === undefined) {
      throw new RangeError(`strategicResources: balances missing for "${countryId}"`);
    }
    const finalized = emptyResourceMap(zeroBalance);
    for (const resourceId of STRATEGIC_RESOURCE_IDS) {
      const definition = byId[resourceId];
      const current = working[resourceId];
      const production = roundTo(current.production, decimals);
      const demand = roundTo(current.demand, decimals);
      const agreementExports = roundTo(current.agreementExports, decimals);
      const agreementImports = roundTo(current.agreementImports, decimals);
      const netBalanceBeforeAgreements = roundTo(production - demand, decimals);
      const remainingDeficit = Math.max(
        0,
        demand + agreementExports - production - agreementImports,
      );
      const autoMarketImports = roundTo(
        remainingDeficit * definition.autoMarketCoverageCap,
        decimals,
      );
      const uncoveredDeficit = roundTo(
        Math.max(0, remainingDeficit - autoMarketImports),
        decimals,
      );
      const netBalance = roundTo(
        production + agreementImports + autoMarketImports - demand - agreementExports,
        decimals,
      );
      finalized[resourceId] = {
        production,
        demand,
        netBalanceBeforeAgreements,
        agreementExports,
        agreementImports,
        autoMarketImports,
        netBalance,
        uncoveredDeficit,
      };
    }
    finalBalances[countryId] = finalized;
  }

  const supplierRevenueByCountry: Record<CountryId, number> = {};
  const buyerAgreementCostByCountry: Record<CountryId, number> = {};
  const affinityByPair = new Map<string, number>();
  for (const countryId of world.countryOrder) {
    supplierRevenueByCountry[countryId] = 0;
    buyerAgreementCostByCountry[countryId] = 0;
  }
  for (const draft of drafts) {
    const { agreement } = draft;
    if (draft.deliveredVolume <= 0) continue;
    if (
      supplierRevenueByCountry[agreement.supplierId] === undefined ||
      buyerAgreementCostByCountry[agreement.buyerId] === undefined
    ) {
      continue;
    }
    const referencePrice = state.globalPrices[agreement.resourceId];
    const unitPrice = assertFinite(
      referencePrice * (1 + agreement.pricePremium),
      `strategicResources.unitPrice.${agreement.id}`,
    );
    const flowBillions = assertFinite(
      (draft.deliveredVolume * unitPrice) / srConfig.usdPerBillion,
      `strategicResources.flow.${agreement.id}`,
    );
    supplierRevenueByCountry[agreement.supplierId] =
      (supplierRevenueByCountry[agreement.supplierId] ?? 0) + flowBillions;
    buyerAgreementCostByCountry[agreement.buyerId] =
      (buyerAgreementCostByCountry[agreement.buyerId] ?? 0) + flowBillions;
    const fulfillment = clamp(draft.deliveredVolume / agreement.volume, 0, 1);
    const affinityBonus =
      srConfig.diplomaticAffinityBonusPerAgreementWeekly * fulfillment;
    const forwardKey = agreementPairKey(agreement.supplierId, agreement.buyerId);
    const reverseKey = agreementPairKey(agreement.buyerId, agreement.supplierId);
    affinityByPair.set(forwardKey, (affinityByPair.get(forwardKey) ?? 0) + affinityBonus);
    affinityByPair.set(reverseKey, (affinityByPair.get(reverseKey) ?? 0) + affinityBonus);
  }

  const impactsByCountry: Record<CountryId, CountryStrategicResourceImpact> = {};
  for (const countryId of world.countryOrder) {
    const country = world.countries[countryId];
    if (country === undefined) continue;
    const balances = finalBalances[countryId];
    if (balances === undefined) {
      throw new RangeError(`strategicResources: balances missing for "${countryId}"`);
    }
    const requiredResources =
      requiredResourcesByCountry[countryId] ?? new Set<StrategicResourceId>();
    const inflationDrivers: Driver[] = [];
    let industrialCostPenalty = 0;
    let megaprojectPenalty = 0;
    let autoMarketCost = 0;
    const resourceConditions: Partial<
      Record<StrategicResourceId, StrategicResourceCondition>
    > = {};

    for (const resourceId of STRATEGIC_RESOURCE_IDS) {
      const definition = byId[resourceId];
      const balance = balances[resourceId];
      const deficitShare =
        balance.demand > 0
          ? clamp(balance.uncoveredDeficit / balance.demand, 0, 1)
          : 0;
      if (balance.uncoveredDeficit > srConfig.conditionEpsilon && deficitShare > 0) {
        const weightedDeficit = deficitShare * definition.deficitInflationWeight;
        industrialCostPenalty += weightedDeficit * srConfig.industrialCostPenaltyScale;
        const inflationDelta = weightedDeficit * srConfig.inflationAnnualScale;
        if (inflationDelta > 1e-7) {
          inflationDrivers.push({
            id: `deficit_${resourceId}`,
            label: `Déficit de ${definition.name} (${resourceId})`,
            delta: inflationDelta,
          });
        }
      }
      if (requiredResources.has(resourceId)) {
        megaprojectPenalty += deficitShare * definition.deficitMegaprojectPenaltyWeight;
      }
      resourceConditions[resourceId] = classifyCondition(
        balance,
        srConfig.conditionEpsilon,
      );
      if (balance.autoMarketImports > 0) {
        const referencePrice = state.globalPrices[resourceId];
        const autoPrice = referencePrice * (1 + srConfig.autoMarketSurchargePct);
        autoMarketCost +=
          (balance.autoMarketImports * autoPrice) / srConfig.usdPerBillion;
      }
    }

    const inflationAnnualMetric = createTrackedMetric(0, inflationDrivers, [
      0,
      srConfig.maxInflationPressureAnnual,
    ]);
    const megaprojectSpeedMultiplier = clamp(
      roundTo(1 - megaprojectPenalty, decimals),
      srConfig.minMegaprojectSpeedMultiplier,
      1,
    );
    impactsByCountry[countryId] = {
      megaprojectSpeedMultiplier,
      inflationAnnualMetric,
      industrialCostPenalty: roundTo(
        assertFinite(industrialCostPenalty, `strategicResources.industrialCostPenalty.${countryId}`),
        decimals,
      ),
      supplierRevenueBillionsWeekly: roundTo(
        assertFinite(
          supplierRevenueByCountry[countryId] ?? 0,
          `strategicResources.supplierRevenue.${countryId}`,
        ),
        decimals,
      ),
      buyerCostBillionsWeekly: roundTo(
        assertFinite(
          (buyerAgreementCostByCountry[countryId] ?? 0) + autoMarketCost,
          `strategicResources.buyerCost.${countryId}`,
        ),
        decimals,
      ),
      resourceConditions,
    };
  }

  const nextPrices = {} as Record<StrategicResourceId, number>;
  for (const resourceId of STRATEGIC_RESOURCE_IDS) {
    const definition = byId[resourceId];
    let totalDemand = 0;
    let totalUncovered = 0;
    for (const countryId of world.countryOrder) {
      const countryBalances = finalBalances[countryId];
      if (countryBalances === undefined) continue;
      const balance = countryBalances[resourceId];
      totalDemand += balance.demand;
      totalUncovered += balance.uncoveredDeficit;
    }
    const scarcity = totalDemand > 0 ? clamp(totalUncovered / totalDemand, 0, 1) : 0;
    const multiplier = clamp(
      1 + scarcity * srConfig.globalPriceScarcitySensitivity,
      1,
      srConfig.maxGlobalPriceMultiplier,
    );
    nextPrices[resourceId] = roundTo(definition.baseGlobalPriceUsd * multiplier, decimals);
  }

  const diplomaticAffinityByPair: Record<string, number> = {};
  for (const [key, value] of [...affinityByPair.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    diplomaticAffinityByPair[key] = roundTo(value, decimals);
  }

  const nextState = WorldStrategicResourcesStateSchema.parse({
    balancesByCountry: finalBalances,
    agreements: drafts.map((draft) => draft.agreement),
    globalPrices: nextPrices as GlobalStrategicResourcePrices,
  });

  return {
    state: nextState,
    impactsByCountry,
    diplomaticAffinityByPair,
    deliveredVolumeByAgreementId,
  };
}

/** Construye el estado inicial de los 5 recursos a partir del mundo y su catálogo. */
export function createInitialStrategicResourcesState(
  world: WorldState,
  catalog: StrategicResourceCatalog = createDefaultStrategicResourceCatalog(),
  config: EngineConfig = ENGINE_CONFIG,
): WorldStrategicResourcesState {
  const balancesByCountry: Record<CountryId, CountryStrategicResourceBalances> = {};
  for (const countryId of world.countryOrder) {
    balancesByCountry[countryId] = emptyResourceMap(zeroBalance);
  }
  const baseState: WorldStrategicResourcesState = {
    balancesByCountry,
    agreements: [],
    globalPrices: defaultPrices(catalog),
  };
  return stepStrategicResources(world, baseState, { catalog }, config).state;
}
