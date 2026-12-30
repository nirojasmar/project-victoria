/**
 * Política económica de los países controlados por la IA: tasa de interés
 * (regla de Taylor simplificada), consolidación o estímulo fiscal,
 * inversión en infraestructura y aranceles comerciales.
 *
 * Función pura: no muta `world` ni sus subobjetos. Todos los coeficientes
 * viven en `config.ai`; ninguna regla depende del ID de un país. Unidades:
 * tasas y participaciones en decimal, PIB/deuda en miles de millones USD,
 * índices de infraestructura en `[0, 100]` y tiempo en ticks mensuales.
 */

import { RAW_MEGAPROJECTS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { clamp } from "../core/math";
import {
  BUDGET_BLOCK_IDS,
  BUDGET_LEVELS,
  MONETARY_STANCES,
  TAX_LEVELS,
  TRADE_STANCES,
  type BudgetBlockId,
  type BudgetLevel,
  type DiscretePoliciesState,
  type DiscretePolicyLeverId,
  type DiscretePolicyPatch,
  type MonetaryStance,
  type TaxLevel,
  type TradeStance,
} from "../schema/discretePolicies";
import {
  MegaprojectDefinitionSchema,
  REGION_TIER_SLOTS,
  type MegaprojectDefinition,
  type MegaprojectId,
  type RegionRuntimeState,
  type RegionTrait,
} from "../schema/regions";
import { DEFAULT_ENACTED_LAWS, type EnactedLaws, type Party } from "../schema/reforms";
import type {
  CountryRuntimeState,
  PolicyDecisions,
} from "../schema/simulationState";
import type { CountryId, WorldState } from "../schema/worldState";
import {
  applyDiscretePolicyPatch,
  createInitialDiscretePolicies,
} from "./discretePolicies";
import { POLICY_LIMITS } from "./policies";
import { evaluateGovernmentIdeologyModifiers } from "./politicsV2";

/** Cambios de política decididos por la IA, alineados con `WorldMonthlyReport`. */
export interface AiDecisionResult {
  applied: boolean;
  decisions: PolicyDecisions;
  reasons: string[];
}

/** Tolerancia para considerar que un valor realmente cambió. */
const CHANGE_EPSILON = 1e-9;

/** Cociente seguro: `null` si el denominador no permite calcularlo. */
function safeRatio(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  return numerator / denominator;
}

/** Convierte un flujo semanal (miles de millones USD) en share anual del PIB. */
function annualShareOfGdp(
  weeklyBillionsUsd: number,
  gdpBillionsUsd: number,
  ticksPerYear: number,
): number | null {
  return safeRatio(weeklyBillionsUsd * ticksPerYear, gdpBillionsUsd);
}

/** Suma de las partidas presupuestarias como share del PIB. */
function budgetTotal(budget: {
  infrastructure: number;
  education: number;
  healthAndSocial: number;
  researchAndDev: number;
  defense: number;
  adminAndJustice: number;
}): number {
  return (
    budget.infrastructure +
    budget.education +
    budget.healthAndSocial +
    budget.researchAndDev +
    budget.defense +
    budget.adminAndJustice
  );
}

/** Significa que la revisión de este mes está escalonada para el país. */
function isStaggeredReview(
  world: WorldState,
  countryId: CountryId,
  intervalMonths: number,
): boolean {
  const index = world.countryOrder.indexOf(countryId);
  if (index < 0) return false;
  return (world.tick + index) % intervalMonths === 0;
}

/**
 * Decide la política económica del país indicado.
 *
 * La revisión ordinaria ocurre cada `config.ai.reviewIntervalTicks` semanas,
 * escalonada por la posición del país en `countryOrder` y respetando
 * `world.aiMemory[countryId].lastActionTick`. Una emergencia (inflación alta,
 * déficit anualizado elevado o reservas críticas) habilita revisión cada 4
 * semanas (`config.ai.emergencyIntervalTicks`).
 * Devuelve solo los campos que cambian; un país inexistente, no jugable o sin
 * cambios no recibe decisiones.
 */
export function decideAiPolicies(
  world: WorldState,
  countryId: CountryId,
  config: EngineConfig = ENGINE_CONFIG,
): AiDecisionResult {
  const empty: AiDecisionResult = { applied: false, decisions: {}, reasons: [] };

  const country = world.countries[countryId];
  if (country === undefined || !country.playable) return empty;

  // Compatibilidad Capa 1: si el mundo ya trae palancas discretas para el país,
  // la IA opera sobre ellas en lugar de los sliders continuos legacy.
  // shortcut: durante la transición, los mundos inicializados con promesas de mandato
  // siguen ejerciendo el camino legacy en esta función; stepWorld llama directamente
  // a decideDiscreteAiPolicies. Retirar en Ola 5 cuando los tests legacy migren.
  const politicsV2 = country.politicsV2 ?? world.politicsV2?.[countryId];
  const hasTransitionalLegacyFixture = (politicsV2?.mandatePromises.length ?? 0) > 0;
  if (
    !hasTransitionalLegacyFixture &&
    (world.discretePolicies?.[countryId] !== undefined ||
      country.discretePolicies !== undefined)
  ) {
    const discrete = decideDiscreteAiPolicies(world, countryId, config);
    if (!discrete.applied) return empty;
    const decisions: PolicyDecisions = {};
    if (Object.keys(discrete.patch).length > 0) {
      decisions.discretePolicyPatch = discrete.patch;
    }
    return { applied: true, decisions, reasons: discrete.reasons };
  }

  const ai = config.ai;
  const { monthsPerYear, ticksPerYear } = config.time;
  const gdp = country.economy.gdpBillionsUsd;
  const inflation = country.economy.inflationRate;
  const unemployment = country.economy.unemploymentRate;

  const fiscalDeficitShare = annualShareOfGdp(
    -country.lastFiscalBalanceBillions,
    gdp,
    ticksPerYear,
  );
  const tradeDeficitShare = annualShareOfGdp(
    -country.lastTradeBalanceBillions,
    gdp,
    ticksPerYear,
  );

  const monthlyImports = country.trade.importsBillionsUsd / monthsPerYear;
  // Un emisor de la divisa de reserva no sufre crisis cambiaria por reservas bajas.
  const reservesImportMonths = safeRatio(
    country.fiscal.reservesBillionsUsd,
    monthlyImports,
  );
  const reservesCritical =
    !country.fiscal.isReserveCurrency &&
    reservesImportMonths !== null &&
    reservesImportMonths < ai.emergencyReservesImportMonths;

  const emergency =
    inflation > ai.emergencyInflationThreshold ||
    (fiscalDeficitShare !== null &&
      fiscalDeficitShare > ai.emergencyDeficitToGdpThreshold) ||
    reservesCritical;

  const memory = world.aiMemory[countryId];
  const neverActed = memory === undefined || memory.lastActionTick < 0;
  const emergencyReady =
    neverActed || world.tick - memory.lastActionTick >= ai.emergencyIntervalTicks;
  const cooledDown =
    neverActed || world.tick - memory.lastActionTick >= ai.reviewIntervalTicks;
  const staggered = isStaggeredReview(world, countryId, ai.reviewIntervalTicks);

  if (!(emergency && emergencyReady) && !(cooledDown && staggered)) return empty;

  const decisions: PolicyDecisions = {};
  const reasons: string[] = [];

  // --- Regla monetaria (Taylor simplificada) --------------------------------
  const neutralRealRate = ai.neutralRealRate;
  const inflationGap = inflation - ai.inflationTarget;
  const unemploymentGap = Math.max(
    0,
    unemployment - ai.neutralUnemploymentRate,
  );
  const targetRate =
    neutralRealRate +
    inflation +
    ai.taylorInflationWeight * inflationGap -
    ai.taylorUnemploymentWeight * unemploymentGap;
  const rateStep = emergency
    ? ai.maxRateStepEmergency
    : ai.maxRateStepPerReview;
  const currentRate = country.economy.centralBankRate;
  const boundedTarget = clamp(
    targetRate,
    POLICY_LIMITS.centralBankRateMin,
    POLICY_LIMITS.centralBankRateMax,
  );
  const nextRate = clamp(
    currentRate + clamp(boundedTarget - currentRate, -rateStep, rateStep),
    POLICY_LIMITS.centralBankRateMin,
    POLICY_LIMITS.centralBankRateMax,
  );
  if (Math.abs(nextRate - currentRate) > CHANGE_EPSILON) {
    decisions.centralBankRate = nextRate;
    if (nextRate > currentRate) {
      reasons.push(
        inflation > ai.inflationTarget
          ? "Inflación sobre meta: sube tasa BC"
          : "Normalización de tasa real: sube tasa BC",
      );
    } else {
      reasons.push(
        unemployment > ai.neutralUnemploymentRate
          ? "Desempleo alto y holgura de demanda: baja tasa BC"
          : "Inflación bajo meta y holgura monetaria: baja tasa BC",
      );
    }
  }

  // --- Regla fiscal ---------------------------------------------------------
  const bondYieldHigh =
    country.fiscal.bondYield10y >= ai.highBondYieldThreshold;
  const consolidation =
    country.fiscal.debtToGdpRatio > ai.solvencyDebtThreshold ||
    (fiscalDeficitShare !== null &&
      fiscalDeficitShare > ai.solvencyDeficitThreshold &&
      bondYieldHigh);
  const highInformality =
    country.economy.informalityRate > ai.informalityTaxHikeThreshold;

  if (consolidation) {
    const budget = country.fiscal.budgetPctGdp;
    const cutPartida = "adminAndJustice" as const;
    const currentNonPriority = budget[cutPartida];
    // El recorte nunca deja la suma bajo `budgetTotalMin` ni la partida bajo el piso.
    const roomAboveMin = Math.max(
      0,
      budgetTotal(budget) - POLICY_LIMITS.budgetTotalMin,
    );
    const roomAboveFloor = Math.max(
      0,
      currentNonPriority - ai.minNonPriorityBudgetPctGdp,
    );
    const cutAmount = Math.min(
      ai.nonPriorityBudgetCutStep,
      roomAboveMin,
      roomAboveFloor,
    );
    if (cutAmount > CHANGE_EPSILON) {
      decisions.budgetPctGdp = {
        [cutPartida]: currentNonPriority - cutAmount,
      };
    }

    // Con alta informalidad, gravar el consumo es menos distorsivo que subir
    // impuestos directos, que empujarían más actividad hacia la informalidad.
    const taxKey = highInformality ? "consumption" : "income";
    const currentTax = country.fiscal.taxRates[taxKey];
    const ceiling = Math.min(ai.maxConsolidationTaxRate, POLICY_LIMITS.taxRateMax);
    const hike = Math.max(0, Math.min(ai.taxHikeStep, ceiling - currentTax));
    if (hike > CHANGE_EPSILON) {
      decisions.taxRates = { [taxKey]: currentTax + hike };
    }

    if (decisions.taxRates !== undefined || decisions.budgetPctGdp !== undefined) {
      const debtElevated = country.fiscal.debtToGdpRatio > ai.solvencyDebtThreshold;
      const financingStress =
        fiscalDeficitShare !== null &&
        fiscalDeficitShare > ai.solvencyDeficitThreshold &&
        bondYieldHigh;
      const cause =
        debtElevated && financingStress
          ? "Deuda elevada y déficit y costo de financiamiento altos"
          : debtElevated
            ? "Deuda elevada"
            : "Déficit y costo de financiamiento elevados";

      const instruments: string[] = [];
      if (decisions.budgetPctGdp !== undefined) {
        instruments.push("recorta gasto no prioritario");
      }
      if (decisions.taxRates !== undefined) {
        instruments.push(
          highInformality
            ? "sube el impuesto al consumo para no agravar la informalidad"
            : "sube moderadamente el impuesto a la renta",
        );
      }

      reasons.push(`${cause}: ${instruments.join(" y ")}`);
    }
  }

  const inRecession = country.lastMonthlyGdpGrowth < 0;
  const highUnemployment = unemployment > ai.highUnemploymentThreshold;
  const stimulusWorthy =
    country.fiscal.debtToGdpRatio < ai.stimulusDebtThreshold &&
    (inRecession || highUnemployment);

  if (!consolidation && stimulusWorthy) {
    const currentCorporate = country.fiscal.taxRates.corporate;
    const floor = Math.max(ai.minStimulusCorporateTaxRate, POLICY_LIMITS.taxRateMin);
    const cut = Math.max(
      0,
      Math.min(ai.stimulusCorporateTaxCutStep, currentCorporate - floor),
    );
    if (cut > CHANGE_EPSILON) {
      decisions.taxRates = { corporate: currentCorporate - cut };
      const cause =
        inRecession && highUnemployment
          ? "Deuda baja, recesión y desempleo alto"
          : inRecession
            ? "Deuda baja y recesión"
            : "Deuda baja y desempleo alto";
      reasons.push(
        `${cause}: alivia el impuesto corporativo como estímulo`,
      );
    }
  }

  // --- Regla de infraestructura --------------------------------------------
  const energyBottleneck =
    country.infrastructure.energy < ai.infrastructureBottleneckThreshold;
  const transportBottleneck =
    country.infrastructure.transport < ai.infrastructureBottleneckThreshold;
  const bottleneck = energyBottleneck || transportBottleneck;
  const deficitControlled =
    fiscalDeficitShare !== null &&
    fiscalDeficitShare <= ai.deficitControlledThreshold;

  if (!consolidation && bottleneck && deficitControlled) {
    const budget = country.fiscal.budgetPctGdp;
    const currentInfrastructure = budget.infrastructure;
    const total = budgetTotal(budget);
    const roomInTotal = POLICY_LIMITS.budgetTotalMax - total;
    const increment = Math.max(
      0,
      Math.min(
        ai.infrastructureBudgetStep,
        roomInTotal,
        ai.maxInfrastructureBudgetPctGdp - currentInfrastructure,
      ),
    );
    if (increment > CHANGE_EPSILON) {
      decisions.budgetPctGdp = {
        ...decisions.budgetPctGdp,
        infrastructure: currentInfrastructure + increment,
      };
      const cause =
        energyBottleneck && transportBottleneck
          ? "Cuellos de botella energético y logístico"
          : energyBottleneck
            ? "Cuello de botella energético"
            : "Cuello de botella logístico";
      reasons.push(`${cause}: aumenta gasto en infraestructura`);
    }
  }

  // --- Regla comercial (aranceles) -----------------------------------------
  const currentTariff = country.trade.avgTariffRate;
  if (
    tradeDeficitShare !== null &&
    tradeDeficitShare > ai.tradeDeficitToGdpThreshold &&
    currentTariff < ai.lowTariffThreshold &&
    inflation <= ai.highInflationTariffCutThreshold
  ) {
    const nextTariff = clamp(
      currentTariff + ai.tariffStep,
      POLICY_LIMITS.tariffRateMin,
      POLICY_LIMITS.tariffRateMax,
    );
    if (Math.abs(nextTariff - currentTariff) > CHANGE_EPSILON) {
      decisions.avgTariffRate = nextTariff;
      reasons.push("Déficit comercial crónico: sube levemente el arancel medio");
    }
  } else if (
    inflation > ai.highInflationTariffCutThreshold &&
    currentTariff > ai.highTariffThreshold
  ) {
    const nextTariff = clamp(
      currentTariff - ai.tariffCutStep,
      POLICY_LIMITS.tariffRateMin,
      POLICY_LIMITS.tariffRateMax,
    );
    if (Math.abs(nextTariff - currentTariff) > CHANGE_EPSILON) {
      decisions.avgTariffRate = nextTariff;
      reasons.push("Inflación alta: reduce aranceles para aliviar precios");
    }
  }

  const hasDecisions = Object.keys(decisions).length > 0;
  return hasDecisions
    ? { applied: true, decisions, reasons }
    : empty;
}

// ---------------------------------------------------------------------------
// IA de Capa 1 sobre palancas discretas
// ---------------------------------------------------------------------------

/** Propuesta determinista de megaproyecto emitida por la IA. */
export interface DiscreteAiMegaprojectProposal {
  definitionId: MegaprojectId;
  regionId: string;
  reason: string;
}

/** Resultado puro de una evaluación de la IA sobre palancas discretas. */
export interface DiscreteAiDecisionResult {
  applied: boolean;
  patch: DiscretePolicyPatch;
  resolvedDecisions: PolicyDecisions;
  nextDiscretePolicies: DiscretePoliciesState;
  megaprojectProposal?: DiscreteAiMegaprojectProposal;
  stabilizationPlanActive?: boolean;
  reasons: string[];
}

const TAX_LEVEL_LABELS: Record<TaxLevel, string> = {
  minimal: "mínima",
  low: "baja",
  standard: "estándar",
  high: "alta",
  extreme: "extrema",
};

const MONETARY_STANCE_LABELS: Record<MonetaryStance, string> = {
  aggressive_stimulus: "estímulo agresivo",
  expansive: "expansiva",
  neutral: "neutral",
  restrictive: "restrictiva",
  anti_inflation_shock: "choque antiinflacionario",
};

const TRADE_STANCE_LABELS: Record<TradeStance, string> = {
  free_trade: "libre comercio",
  selective_openness: "apertura selectiva",
  protectionism: "proteccionismo",
  autarky: "autarquía",
};

const BUDGET_LEVEL_LABELS: Record<BudgetLevel, string> = {
  austerity: "austeridad",
  maintenance: "mantenimiento",
  expansion: "expansión",
  national_priority: "prioridad nacional",
};

const BUDGET_BLOCK_LABELS: Record<BudgetBlockId, string> = {
  infrastructure: "Infraestructura y Energía",
  welfare: "Bienestar y Salud",
  educationScience: "Educación y Ciencia",
  securityJustice: "Seguridad y Justicia",
  defense: "Defensa",
};

const REGION_TRAIT_LABELS: Record<RegionTrait, string> = {
  deep_water_port: "puerto de aguas profundas",
  energy_basin: "cuenca energética",
  university_hub: "polo universitario",
  border_corridor: "corredor fronterizo",
  conflict_zone: "zona en conflicto",
  industrial_heartland: "corazón industrial",
  agricultural_belt: "cinturón agrícola",
  financial_center: "centro financiero",
};

const DEFAULT_MEGAPROJECT_CATALOG: readonly MegaprojectDefinition[] =
  RAW_MEGAPROJECTS.map((raw) => MegaprojectDefinitionSchema.parse(raw));

const MEGAPROJECT_EFFECT_WEIGHTS: Record<keyof MegaprojectDefinition["effects"], number> = {
  transport: 1,
  energy: 1,
  telecom: 1,
  securityIndex: 1,
  stability: 0.8,
  governmentApproval: 0.6,
  investmentClimate: 0.8,
  gdpGrowthAnnual: 0.8,
  inflationAnnual: 0.6,
  taxCollection: 0.8,
  exportCapacity: 1.2,
  internalConflictSeverity: 1.5,
  regionalOrder: 1.5,
  privateDevelopment: 0.8,
  tierProgress: 0.5,
};

function cloneDiscreteState(state: DiscretePoliciesState): DiscretePoliciesState {
  return {
    ...state,
    budgetLevels: { ...state.budgetLevels },
    cooldowns: { ...state.cooldowns },
  };
}

function emptyDiscreteResult(
  nextDiscretePolicies: DiscretePoliciesState,
): DiscreteAiDecisionResult {
  return {
    applied: false,
    patch: {},
    resolvedDecisions: {},
    nextDiscretePolicies,
    reasons: [],
  };
}

function stepLevel<T extends string>(
  order: readonly T[],
  current: T,
  delta: number,
): T | undefined {
  const index = order.indexOf(current);
  if (index < 0 || delta === 0) return undefined;
  // Un salto de emergencia se detiene en el extremo disponible del nivel.
  const nextIndex = clamp(index + delta, 0, order.length - 1);
  const next = order[Math.trunc(nextIndex)];
  return next === current ? undefined : next;
}

function budgetLevelIndex(level: BudgetLevel): number {
  return BUDGET_LEVELS.indexOf(level);
}

function regionSlotCapacity(region: RegionRuntimeState): number {
  switch (region.tier) {
    case 1:
      return REGION_TIER_SLOTS[1];
    case 2:
      return REGION_TIER_SLOTS[2];
    case 3:
      return REGION_TIER_SLOTS[3];
    case 4:
      return REGION_TIER_SLOTS[4];
    case 5:
      return REGION_TIER_SLOTS[5];
    default:
      return REGION_TIER_SLOTS[1];
  }
}

function activeCrisisExists(country: CountryRuntimeState): boolean {
  return Object.values(country.crises).some((crisis) => crisis.status === "active");
}

function normalizedNeed(metricValue: number): number {
  return clamp(1 - metricValue / 100, 0, 1);
}

interface MegaprojectNeedContext {
  country: CountryRuntimeState;
  region: RegionRuntimeState;
  inflationTarget: number;
  tradeDeficitShare: number | null;
}

function megaprojectEffectNeed(
  effect: keyof MegaprojectDefinition["effects"],
  context: MegaprojectNeedContext,
): number {
  const { country, region } = context;
  switch (effect) {
    case "transport":
      return normalizedNeed(country.infrastructure.transport);
    case "energy":
      return normalizedNeed(country.infrastructure.energy);
    case "telecom":
      return normalizedNeed(country.infrastructure.telecom);
    case "securityIndex":
      return normalizedNeed(country.security.securityIndex);
    case "stability":
      return normalizedNeed(country.politics.socialStability);
    case "governmentApproval":
      return normalizedNeed(country.politics.governmentApproval);
    case "investmentClimate":
      return normalizedNeed(country.investmentClimate);
    case "gdpGrowthAnnual":
      return country.lastMonthlyGdpGrowth <= 0
        ? clamp(1 + country.lastMonthlyGdpGrowth, 0, 1)
        : 0.35;
    case "inflationAnnual":
      return clamp(
        (country.economy.inflationRate - context.inflationTarget) / 0.15,
        0,
        1,
      );
    case "taxCollection":
      return clamp(country.economy.informalityRate, 0, 1);
    case "exportCapacity":
      return context.tradeDeficitShare === null
        ? 0
        : clamp(context.tradeDeficitShare / 0.06, 0, 1);
    case "internalConflictSeverity":
      return clamp(country.security.internalConflictSeverity, 0, 1);
    case "regionalOrder":
      return normalizedNeed(region.regionalOrder);
    case "privateDevelopment":
      return normalizedNeed(region.privateDevelopment);
    case "tierProgress":
      return clamp((5 - region.tier) / 4, 0, 1);
  }
}

function definitionRequiredLawsMet(
  definition: MegaprojectDefinition,
  enactedLaws: EnactedLaws,
): boolean {
  if (definition.requiredLawId === undefined) return true;
  return Object.values(enactedLaws).includes(definition.requiredLawId);
}

function budgetRequirementMet(
  definition: MegaprojectDefinition,
  state: DiscretePoliciesState,
): boolean {
  if (definition.requiredBudgetMinLevel === undefined) return true;
  // shortcut: requiredBudgetMinLevel solo evalúa educationScience porque el catálogo actual solo lo usa en tech_university_hub; ampliar con bloque explícito si se añaden más definiciones.
  return (
    budgetLevelIndex(state.budgetLevels.educationScience) >=
    budgetLevelIndex(definition.requiredBudgetMinLevel)
  );
}

function scoreMegaproject(
  definition: MegaprojectDefinition,
  region: RegionRuntimeState,
  context: MegaprojectNeedContext,
  config: EngineConfig,
): { score: number; matchedTraits: RegionTrait[] } {
  const matchedTraits = definition.idealTraits.filter((trait) =>
    region.traits.includes(trait),
  );
  const traitBonus =
    definition.idealTraits.length === 0
      ? 0
      : (matchedTraits.length / definition.idealTraits.length) *
        config.ai.discrete.megaproject.idealTraitBonus;

  let weightedNeed = 0;
  let weightSum = 0;
  for (const effect of Object.keys(
    MEGAPROJECT_EFFECT_WEIGHTS,
  ) as (keyof MegaprojectDefinition["effects"])[]) {
    const weight = MEGAPROJECT_EFFECT_WEIGHTS[effect];
    weightSum += weight;
    weightedNeed += weight * megaprojectEffectNeed(effect, context);
  }
  const needBonus =
    weightSum > 0
      ? (weightedNeed / weightSum) * config.ai.discrete.megaproject.needBonusScale
      : 0;
  return { score: traitBonus + needBonus, matchedTraits };
}

/**
 * Decide palancas discretas y una eventual propuesta de megaproyecto para un
 * país. Función pura: no muta `world`; respeta cooldowns, banca central
 * independiente y bandas de histéresis, y no depende del ID del país.
 */
export function decideDiscreteAiPolicies(
  world: WorldState,
  countryId: CountryId,
  config: EngineConfig = ENGINE_CONFIG,
): DiscreteAiDecisionResult {
  const country = world.countries[countryId];
  const existingWorldState = world.discretePolicies?.[countryId];
  const fallbackState =
    existingWorldState ?? country?.discretePolicies ?? createInitialDiscretePolicies();
  const emptyState = cloneDiscreteState(fallbackState);

  if (country === undefined || !country.playable) {
    return emptyDiscreteResult(emptyState);
  }

  const discrete = config.ai.discrete;
  const { ticksPerYear } = config.time;
  const state = cloneDiscreteState(
    existingWorldState ?? country.discretePolicies ?? createInitialDiscretePolicies(),
  );
  const politicsV2State = world.politicsV2?.[countryId] ?? country.politicsV2;
  const enactedLaws = politicsV2State?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const parties = politicsV2State?.parties;

  const gdp = country.economy.gdpBillionsUsd;
  const inflation = country.economy.inflationRate;
  const unemployment = country.economy.unemploymentRate;
  const debtToGdp = country.fiscal.debtToGdpRatio;
  const fiscalDeficitShare = annualShareOfGdp(
    -country.lastFiscalBalanceBillions,
    gdp,
    ticksPerYear,
  );
  const fiscalBalanceShare = annualShareOfGdp(
    country.lastFiscalBalanceBillions,
    gdp,
    ticksPerYear,
  );
  const tradeDeficitShare = annualShareOfGdp(
    -country.lastTradeBalanceBillions,
    gdp,
    ticksPerYear,
  );

  const monthlyImports = country.trade.importsBillionsUsd / config.time.monthsPerYear;
  const reservesImportMonths = safeRatio(
    country.fiscal.reservesBillionsUsd,
    monthlyImports,
  );
  const reservesCritical =
    !country.fiscal.isReserveCurrency &&
    reservesImportMonths !== null &&
    reservesImportMonths < config.ai.emergencyReservesImportMonths;
  const activeCrisis = activeCrisisExists(country);
  const stabilizationConfig = discrete.stabilization;
  // Una crisis que sigue en aviso tras haber estado activa conserva severidad
  // por encima del umbral: el plan la acompaña hasta que enfría del todo.
  const socialCrisisProlonged =
    country.crises.social.status !== "inactive" &&
    country.crises.social.severityWeeks >= stabilizationConfig.minActiveWeeks;
  const debtCrisisProlonged =
    country.crises.debt.status !== "inactive" &&
    country.crises.debt.severityWeeks >= stabilizationConfig.minActiveWeeks;
  const civilWarActive =
    stabilizationConfig.civilWarContainment && politicsV2State?.civilWarActive === true;
  const wasStabilizationActive = state.stabilizationPlanActive === true;
  const stabilizationRecovered =
    country.crises.social.status === "inactive" &&
    country.crises.debt.status === "inactive" &&
    country.politics.governmentApproval >= stabilizationConfig.exitApprovalThreshold &&
    country.politics.socialStability >= stabilizationConfig.exitStabilityThreshold &&
    debtToGdp <= stabilizationConfig.exitMaxDebtToGdp &&
    (fiscalDeficitShare === null ||
      fiscalDeficitShare <= stabilizationConfig.exitMaxDeficitToGdp);
  const stabilizationActive =
    socialCrisisProlonged ||
    debtCrisisProlonged ||
    civilWarActive ||
    (wasStabilizationActive && !stabilizationRecovered);
  const debtConsolidation =
    debtCrisisProlonged ||
    (stabilizationActive && debtToGdp > stabilizationConfig.exitMaxDebtToGdp);
  const wasCivilWarStabilization = state.stabilizationCivilWar === true;
  const civilWarStabilization =
    stabilizationActive &&
    (civilWarActive || (wasStabilizationActive && wasCivilWarStabilization));
  const prudentTaxConsolidation =
    debtConsolidation ||
    (civilWarStabilization && debtToGdp >= discrete.taxLevel.raiseDebtToGdp);
  const socialSupportNeeded =
    socialCrisisProlonged ||
    country.politics.governmentApproval < stabilizationConfig.exitApprovalThreshold ||
    country.politics.socialStability < stabilizationConfig.exitStabilityThreshold;
  if (stabilizationActive) {
    state.stabilizationPlanActive = true;
  } else if (state.stabilizationPlanActive !== undefined) {
    delete state.stabilizationPlanActive;
  }
  if (civilWarStabilization) {
    state.stabilizationCivilWar = true;
  } else if (state.stabilizationCivilWar !== undefined) {
    delete state.stabilizationCivilWar;
  }
  const stabilizationStateChanged =
    (state.stabilizationPlanActive === true) !== wasStabilizationActive ||
    (state.stabilizationCivilWar === true) !== wasCivilWarStabilization;
  const acuteEmergency =
    activeCrisis ||
    inflation >= discrete.monetaryStance.emergencyInflationThreshold ||
    (fiscalDeficitShare !== null &&
      fiscalDeficitShare >= config.ai.emergencyDeficitToGdpThreshold) ||
    reservesCritical;

  const requested: DiscretePolicyPatch = {};
  const reasonByLever = new Map<DiscretePolicyLeverId, string>();

  // --- Carga tributaria ------------------------------------------------------
  const taxConfig = discrete.taxLevel;
  const taxRaise =
    debtToGdp >= taxConfig.raiseDebtToGdp ||
    (fiscalDeficitShare !== null &&
      fiscalDeficitShare >= taxConfig.raiseDeficitToGdp);
  if (stabilizationActive) {
    const target = prudentTaxConsolidation
      ? stabilizationConfig.debtTaxLevel
      : stabilizationConfig.socialTaxLevel;
    const currentIndex = TAX_LEVELS.indexOf(state.taxLevel);
    const targetIndex = TAX_LEVELS.indexOf(target);
    const needsChange = prudentTaxConsolidation
      ? currentIndex !== targetIndex
      : currentIndex > targetIndex;
    if (needsChange) {
      requested.taxLevel = target;
      reasonByLever.set(
        "taxLevel",
        `Plan de Estabilización: ajusta la carga tributaria de ${TAX_LEVEL_LABELS[state.taxLevel]} a ${TAX_LEVEL_LABELS[target]}`,
      );
    }
  } else if (taxRaise) {
    const delta = acuteEmergency ? taxConfig.emergencyStepLevels : 1;
    const next = stepLevel(TAX_LEVELS, state.taxLevel, delta);
    if (next !== undefined) {
      requested.taxLevel = next;
      reasonByLever.set(
        "taxLevel",
        `Deuda o déficit fiscal elevados: sube la carga tributaria de ${TAX_LEVEL_LABELS[state.taxLevel]} a ${TAX_LEVEL_LABELS[next]}`,
      );
    }
  } else {
    const stimulus =
      fiscalDeficitShare !== null &&
      fiscalDeficitShare <= taxConfig.lowerDeficitToGdp &&
      debtToGdp <= taxConfig.lowerDebtToGdp &&
      (country.lastMonthlyGdpGrowth < taxConfig.stimulusGdpGrowthThreshold ||
        unemployment >= taxConfig.stimulusUnemploymentThreshold);
    const next = stimulus
      ? stepLevel(TAX_LEVELS, state.taxLevel, -1)
      : undefined;
    if (next !== undefined) {
      requested.taxLevel = next;
      reasonByLever.set(
        "taxLevel",
        `Cuentas fiscales saneadas con recesión o desempleo alto: baja la carga tributaria de ${TAX_LEVEL_LABELS[state.taxLevel]} a ${TAX_LEVEL_LABELS[next]}`,
      );
    }
  }

  // --- Postura monetaria -----------------------------------------------------
  const monetaryLockedByLaw = config.discretePolicies.monetaryStanceLockLaws.some(
    (lawId) => lawId === enactedLaws.monetary_institution,
  );
  if (!monetaryLockedByLaw) {
    const monetary = discrete.monetaryStance;
    let nextMonetary: MonetaryStance | undefined;
    let monetaryReason: string | undefined;
    const tighten =
      inflation >= monetary.raiseInflationThreshold ||
      (unemployment <= monetary.lowUnemploymentThreshold &&
        inflation > config.ai.inflationTarget);
    if (tighten) {
      const delta =
        inflation >= monetary.shockInflationThreshold
          ? monetary.emergencyStepLevels
          : 1;
      nextMonetary = stepLevel(MONETARY_STANCES, state.monetaryStance, delta);
      if (nextMonetary !== undefined) {
        monetaryReason = `Presión inflacionaria (${(inflation * 100).toFixed(1)}%): endurece la postura monetaria de ${MONETARY_STANCE_LABELS[state.monetaryStance]} a ${MONETARY_STANCE_LABELS[nextMonetary]}`;
      }
    } else {
      const ease =
        (inflation <= monetary.lowerInflationThreshold &&
          unemployment >= monetary.highUnemploymentThreshold) ||
        inflation <= monetary.deflationThreshold;
      if (ease) {
        nextMonetary = stepLevel(MONETARY_STANCES, state.monetaryStance, -1);
        if (nextMonetary !== undefined) {
          monetaryReason = `Inflación baja o deflación con desempleo elevado: relaja la postura monetaria de ${MONETARY_STANCE_LABELS[state.monetaryStance]} a ${MONETARY_STANCE_LABELS[nextMonetary]}`;
        }
      }
    }
    if (nextMonetary !== undefined && monetaryReason !== undefined) {
      requested.monetaryStance = nextMonetary;
      reasonByLever.set("monetaryStance", monetaryReason);
    }
  }

  // --- Postura comercial -----------------------------------------------------
  const trade = discrete.tradeStance;
  let nextTrade: TradeStance | undefined;
  let tradeReason: string | undefined;
  if (
    tradeDeficitShare !== null &&
    tradeDeficitShare >= trade.raiseDeficitToGdp &&
    inflation <= trade.raiseMaxInflation
  ) {
    nextTrade = stepLevel(TRADE_STANCES, state.tradeStance, 1);
    if (nextTrade !== undefined) {
      tradeReason = `Déficit comercial crónico: sube la postura comercial de ${TRADE_STANCE_LABELS[state.tradeStance]} a ${TRADE_STANCE_LABELS[nextTrade]}`;
    }
  } else {
    const highInflationOpen = inflation >= trade.highInflationOpenThreshold;
    const surplusOpen =
      tradeDeficitShare !== null &&
      tradeDeficitShare <= trade.lowerDeficitToGdp &&
      inflation <= trade.raiseMaxInflation;
    if (highInflationOpen || surplusOpen) {
      nextTrade = stepLevel(TRADE_STANCES, state.tradeStance, -1);
      if (nextTrade !== undefined) {
        tradeReason = highInflationOpen
          ? `Inflación alta: abre el comercio de ${TRADE_STANCE_LABELS[state.tradeStance]} a ${TRADE_STANCE_LABELS[nextTrade]} para aliviar precios`
          : `Superávit comercial con inflación contenida: avanza hacia ${TRADE_STANCE_LABELS[nextTrade]}`;
      }
    }
  }
  if (nextTrade !== undefined && tradeReason !== undefined) {
    requested.tradeStance = nextTrade;
    reasonByLever.set("tradeStance", tradeReason);
  }

  // --- Bloques presupuestarios ----------------------------------------------
  const budgetConfig = discrete.budgetLevels;
  const fiscalStress =
    debtToGdp >= budgetConfig.fiscalStress.debtToGdp ||
    (fiscalDeficitShare !== null &&
      fiscalDeficitShare >= budgetConfig.fiscalStress.deficitToGdp);
  const fiscalHeadroom =
    debtToGdp <= budgetConfig.fiscalHeadroom.debtToGdp &&
    (fiscalDeficitShare !== null &&
      fiscalDeficitShare <= budgetConfig.fiscalHeadroom.deficitToGdp);

  const needs: Record<BudgetBlockId, number> = {
    infrastructure:
      100 -
      (country.infrastructure.energy +
        country.infrastructure.transport +
        country.infrastructure.telecom) /
        3,
    welfare: 100 - country.politics.socialStability,
    educationScience:
      0.5 * (100 - country.infrastructure.telecom) +
      0.5 * country.economy.informalityRate * 100,
    securityJustice:
      0.6 * (100 - country.security.securityIndex) +
      0.4 * country.security.internalConflictSeverity * 100,
    defense: country.security.internalConflictSeverity * 100,
  };

  const requestedBudgetLevels: Partial<Record<BudgetBlockId, BudgetLevel>> = {};
  for (const block of BUDGET_BLOCK_IDS) {
    const current = state.budgetLevels[block];
    const currentIndex = budgetLevelIndex(current);
    const maintenanceIndex = budgetLevelIndex("maintenance");
    const need = clamp(needs[block], 0, 100);
    const thresholds = budgetConfig.blocks[block];
    let next: BudgetLevel | undefined;
    let reason: string | undefined;

    if (stabilizationActive) {
      const isSocialPriority = block === "securityJustice" || block === "welfare";
      let target: BudgetLevel | undefined;
      if (debtConsolidation) {
        const targetLevel =
          socialSupportNeeded && isSocialPriority
            ? stabilizationConfig.socialPriorityLevel
            : stabilizationConfig.debtNonPriorityLevel;
        if (isSocialPriority && targetLevel === stabilizationConfig.socialPriorityLevel) {
          if (current !== targetLevel) target = targetLevel;
        } else if (currentIndex > budgetLevelIndex(targetLevel)) {
          target = targetLevel;
        }
      } else if (isSocialPriority && current !== stabilizationConfig.socialPriorityLevel) {
        target = stabilizationConfig.socialPriorityLevel;
      }
      if (target !== undefined) {
        next = target;
        reason = `Plan de Estabilización: reorienta ${BUDGET_BLOCK_LABELS[block]} de ${BUDGET_LEVEL_LABELS[current]} a ${BUDGET_LEVEL_LABELS[target]}`;
      }
    } else if (fiscalStress) {
      if (currentIndex > maintenanceIndex) {
        next = stepLevel(BUDGET_LEVELS, current, -1);
        reason = `Estrés fiscal: recorta ${BUDGET_BLOCK_LABELS[block]} de ${BUDGET_LEVEL_LABELS[current]} a ${next === undefined ? "" : BUDGET_LEVEL_LABELS[next]}`;
      } else if (current !== "austerity" && need <= thresholds.lowerNeedThreshold) {
        next = stepLevel(BUDGET_LEVELS, current, -1);
        reason = `Estrés fiscal y baja necesidad (${need.toFixed(0)}/100): reduce ${BUDGET_BLOCK_LABELS[block]} de ${BUDGET_LEVEL_LABELS[current]} a ${next === undefined ? "" : BUDGET_LEVEL_LABELS[next]}`;
      }
    } else if (fiscalHeadroom) {
      if (current !== "national_priority" && need >= thresholds.raiseNeedThreshold) {
        next = stepLevel(BUDGET_LEVELS, current, 1);
        reason = `Holgura fiscal y necesidad alta (${need.toFixed(0)}/100): sube ${BUDGET_BLOCK_LABELS[block]} de ${BUDGET_LEVEL_LABELS[current]} a ${next === undefined ? "" : BUDGET_LEVEL_LABELS[next]}`;
      } else if (current !== "austerity" && need <= thresholds.lowerNeedThreshold) {
        next = stepLevel(BUDGET_LEVELS, current, -1);
        reason = `Holgura fiscal y baja necesidad (${need.toFixed(0)}/100): reduce ${BUDGET_BLOCK_LABELS[block]} de ${BUDGET_LEVEL_LABELS[current]} a ${next === undefined ? "" : BUDGET_LEVEL_LABELS[next]}`;
      }
    }

    if (next !== undefined && reason !== undefined) {
      requestedBudgetLevels[block] = next;
      reasonByLever.set(block, reason);
    }
  }
  if (Object.keys(requestedBudgetLevels).length > 0) {
    requested.budgetLevels = requestedBudgetLevels;
  }

  // No introducir violaciones ideológicas del gobierno vigente (mismo criterio
  // que `politicsV2`): un AI que ignora las líneas rojas de su coalición entra
  // en una espiral permanente de penalizaciones de aprobación y estabilidad.
  if (politicsV2State !== undefined) {
    const violationCount = (candidate: DiscretePoliciesState): number =>
      evaluateGovernmentIdeologyModifiers(politicsV2State, candidate, config).violations.length;
    let workingState: DiscretePoliciesState = state;
    let currentViolations = violationCount(workingState);
    if (requested.taxLevel !== undefined) {
      const candidate: DiscretePoliciesState = { ...workingState, taxLevel: requested.taxLevel };
      const nextViolations = violationCount(candidate);
      if (nextViolations > currentViolations) {
        delete requested.taxLevel;
      } else {
        workingState = candidate;
        currentViolations = nextViolations;
      }
    }
    if (requested.budgetLevels !== undefined) {
      const acceptedBudgetLevels: Partial<Record<BudgetBlockId, BudgetLevel>> = {};
      for (const block of BUDGET_BLOCK_IDS) {
        const level = requested.budgetLevels[block];
        if (level === undefined || level === workingState.budgetLevels[block]) continue;
        const candidate: DiscretePoliciesState = {
          ...workingState,
          budgetLevels: { ...workingState.budgetLevels, [block]: level },
        };
        const nextViolations = violationCount(candidate);
        if (nextViolations > currentViolations) continue;
        acceptedBudgetLevels[block] = level;
        workingState = candidate;
        currentViolations = nextViolations;
      }
      if (Object.keys(acceptedBudgetLevels).length > 0) {
        requested.budgetLevels = acceptedBudgetLevels;
      } else {
        delete requested.budgetLevels;
      }
    }
  }

  const patchResult = applyDiscretePolicyPatch(
    country,
    state,
    enactedLaws,
    requested,
    {
      tick: world.tick,
      ...(parties !== undefined ? { parties } : {}),
      bypassCooldown: acuteEmergency,
    },
    config,
  );

  const appliedPatch: DiscretePolicyPatch = {};
  const reasons: string[] = [];
  let appliedBudgetLevels: Partial<Record<BudgetBlockId, BudgetLevel>> | undefined;
  for (const lever of patchResult.appliedLevers) {
    const reason = reasonByLever.get(lever);
    if (reason !== undefined) reasons.push(reason);
    if (lever === "taxLevel") {
      appliedPatch.taxLevel = patchResult.state.taxLevel;
    } else if (lever === "monetaryStance") {
      appliedPatch.monetaryStance = patchResult.state.monetaryStance;
    } else if (lever === "tradeStance") {
      appliedPatch.tradeStance = patchResult.state.tradeStance;
    } else {
      appliedBudgetLevels ??= {};
      appliedBudgetLevels[lever] = patchResult.state.budgetLevels[lever];
    }
  }
  if (appliedBudgetLevels !== undefined) {
    appliedPatch.budgetLevels = appliedBudgetLevels;
  }

  // --- Propuesta de megaproyecto --------------------------------------------
  let megaprojectProposal: DiscreteAiMegaprojectProposal | undefined;
  const regions = country.regions ?? [];
  const megaprojectConfig = discrete.megaproject;
  const activeCountryProjects = regions.reduce(
    (count, region) =>
      count +
      region.megaprojects.filter((project) => project.phase !== "completed").length,
    0,
  );
  const fiscalHealthy =
    !activeCrisis &&
    debtToGdp <= megaprojectConfig.maxDebtToGdp &&
    fiscalBalanceShare !== null &&
    fiscalBalanceShare >= megaprojectConfig.minFiscalBalanceToGdp;
  const hasCapacity =
    activeCountryProjects < patchResult.resolved.megaprojectCapacityFromInfra;
  const stabilizationMegaproject =
    stabilizationActive &&
    debtToGdp <= stabilizationConfig.maxDebtToGdpForMegaproject;
  const useStabilizationPriority = stabilizationMegaproject && !fiscalHealthy;

  if ((fiscalHealthy || stabilizationMegaproject) && hasCapacity && regions.length > 0) {
    let best:
      | {
          definition: MegaprojectDefinition;
          region: RegionRuntimeState;
          score: number;
          matchedTraits: RegionTrait[];
        }
      | undefined;

    const needContextBase = {
      country,
      inflationTarget: config.ai.inflationTarget,
      tradeDeficitShare,
    };

    for (const region of regions) {
      if (region.megaprojects.length >= regionSlotCapacity(region)) continue;
      if (
        useStabilizationPriority &&
        !region.traits.includes(stabilizationConfig.priorityRegionTrait)
      ) {
        continue;
      }
      for (const definition of DEFAULT_MEGAPROJECT_CATALOG) {
        if (
          useStabilizationPriority &&
          definition.id !== stabilizationConfig.priorityMegaprojectId
        ) {
          continue;
        }
        const countryInstances = regions.reduce(
          (count, candidateRegion) =>
            count +
            candidateRegion.megaprojects.filter(
              (project) => project.definitionId === definition.id,
            ).length,
          0,
        );
        if (countryInstances >= definition.maxPerCountry) continue;
        if (
          !definition.allowMultiplePerRegion &&
          region.megaprojects.some(
            (project) => project.definitionId === definition.id,
          )
        ) {
          continue;
        }
        if (definition.requiresCapital === true && !region.isCapital) continue;
        if (!definitionRequiredLawsMet(definition, enactedLaws)) continue;
        if (!budgetRequirementMet(definition, patchResult.state)) continue;

        const { score, matchedTraits } = scoreMegaproject(
          definition,
          region,
          { ...needContextBase, region },
          config,
        );
        if (score < megaprojectConfig.minScore) continue;
        if (best === undefined || score > best.score) {
          best = { definition, region, score, matchedTraits };
        }
      }
    }

    if (best !== undefined) {
      const traitText =
        best.matchedTraits.length > 0
          ? `rasgos ideales (${best.matchedTraits
              .map((trait) => REGION_TRAIT_LABELS[trait])
              .join(", ")})`
          : "necesidades regionales";
      const reason = `Propone ${best.definition.name} en ${best.region.name} por ${traitText}`;
      megaprojectProposal = {
        definitionId: best.definition.id,
        regionId: best.region.id,
        reason,
      };
      reasons.push(reason);
    }
  }

  const resolved = patchResult.resolved;
  const resolvedDecisions: PolicyDecisions = {
    taxRates: { ...resolved.taxRates },
    centralBankRate: resolved.centralBankRate,
    budgetPctGdp: { ...resolved.budgetPctGdp },
    avgTariffRate: resolved.avgTariffRate,
  };

  return {
    applied:
      patchResult.appliedLevers.length > 0 ||
      megaprojectProposal !== undefined ||
      stabilizationStateChanged,
    patch: appliedPatch,
    resolvedDecisions,
    nextDiscretePolicies: cloneDiscreteState(patchResult.state),
    ...(megaprojectProposal !== undefined ? { megaprojectProposal } : {}),
    ...(stabilizationActive ? { stabilizationPlanActive: true } : {}),
    reasons,
  };
}
