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

import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { clamp } from "../core/math";
import type { PolicyDecisions } from "../schema/simulationState";
import type { CountryId, WorldState } from "../schema/worldState";
import { POLICY_LIMITS } from "./policies";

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

/** Convierte un flujo mensual (miles de millones USD) en share anual del PIB. */
function annualShareOfGdp(
  monthlyBillionsUsd: number,
  gdpBillionsUsd: number,
  monthsPerYear: number,
): number | null {
  return safeRatio(monthlyBillionsUsd * monthsPerYear, gdpBillionsUsd);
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
 * La revisión ordinaria ocurre cada `config.ai.reviewIntervalMonths` meses,
 * escalonada por la posición del país en `countryOrder` y respetando
 * `world.aiMemory[countryId].lastActionTick`. Una emergencia (inflación alta,
 * déficit anualizado elevado o reservas críticas) habilita revisión mensual.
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

  const ai = config.ai;
  const monthsPerYear = config.time.monthsPerYear;
  const gdp = country.economy.gdpBillionsUsd;
  const inflation = country.economy.inflationRate;
  const unemployment = country.economy.unemploymentRate;

  const fiscalDeficitShare = annualShareOfGdp(
    -country.lastFiscalBalanceBillions,
    gdp,
    monthsPerYear,
  );
  const tradeDeficitShare = annualShareOfGdp(
    -country.lastTradeBalanceBillions,
    gdp,
    monthsPerYear,
  );

  const monthlyImports = country.trade.importsBillionsUsd / monthsPerYear;
  const reservesImportMonths =
    monthlyImports > 0
      ? country.fiscal.reservesBillionsUsd / monthlyImports
      : Number.POSITIVE_INFINITY;

  const emergency =
    inflation > ai.emergencyInflationThreshold ||
    (fiscalDeficitShare !== null &&
      fiscalDeficitShare > ai.emergencyDeficitToGdpThreshold) ||
    reservesImportMonths < ai.emergencyReservesImportMonths;

  const memory = world.aiMemory[countryId];
  const neverActed = memory === undefined || memory.lastActionTick < 0;
  const cooledDown =
    neverActed || world.tick - memory.lastActionTick >= ai.reviewIntervalMonths;
  const staggered = isStaggeredReview(world, countryId, ai.reviewIntervalMonths);

  if (!emergency && !(cooledDown && staggered)) return empty;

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
    reasons.push(
      nextRate > currentRate
        ? "Inflación sobre meta: sube tasa BC"
        : "Desempleo alto y holgura de demanda: baja tasa BC",
    );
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
    const nextCut = clamp(
      budget[cutPartida] - ai.nonPriorityBudgetCutStep,
      0,
      POLICY_LIMITS.budgetTotalMax,
    );
    if (Math.abs(nextCut - budget[cutPartida]) > CHANGE_EPSILON) {
      decisions.budgetPctGdp = { [cutPartida]: nextCut };
    }

    // Con alta informalidad, gravar el consumo es menos distorsivo que subir
    // impuestos directos, que empujarían más actividad hacia la informalidad.
    const taxKey = highInformality ? "consumption" : "income";
    const nextTax = clamp(
      country.fiscal.taxRates[taxKey] + ai.taxHikeStep,
      POLICY_LIMITS.taxRateMin,
      POLICY_LIMITS.taxRateMax,
    );
    if (Math.abs(nextTax - country.fiscal.taxRates[taxKey]) > CHANGE_EPSILON) {
      decisions.taxRates = { [taxKey]: nextTax };
    }

    if (decisions.taxRates !== undefined || decisions.budgetPctGdp !== undefined) {
      reasons.push(
        highInformality
          ? "Deuda elevada: recorta gasto no prioritario y sube impuesto al consumo para no agravar la informalidad"
          : "Deuda elevada: recorta gasto no prioritario y sube moderadamente el impuesto a la renta",
      );
    }
  }

  const stimulusWorthy =
    country.fiscal.debtToGdpRatio < ai.stimulusDebtThreshold &&
    (country.lastMonthlyGdpGrowth < 0 ||
      unemployment > ai.highUnemploymentThreshold);

  if (!consolidation && stimulusWorthy) {
    const currentCorporate = country.fiscal.taxRates.corporate;
    const nextCorporate = clamp(
      currentCorporate - ai.stimulusCorporateTaxCutStep,
      POLICY_LIMITS.taxRateMin,
      POLICY_LIMITS.taxRateMax,
    );
    if (Math.abs(nextCorporate - currentCorporate) > CHANGE_EPSILON) {
      decisions.taxRates = { corporate: nextCorporate };
      reasons.push(
        "Deuda baja y recesión: alivia el impuesto corporativo como estímulo",
      );
    }
  }

  // --- Regla de infraestructura --------------------------------------------
  const bottleneck =
    country.infrastructure.energy < ai.infrastructureBottleneckThreshold ||
    country.infrastructure.transport < ai.infrastructureBottleneckThreshold;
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
      reasons.push(
        "Cuello de botella logístico: aumenta gasto en infraestructura",
      );
    }
  }

  // --- Regla comercial (aranceles) -----------------------------------------
  const currentTariff = country.trade.avgTariffRate;
  if (
    tradeDeficitShare !== null &&
    tradeDeficitShare > ai.tradeDeficitToGdpThreshold &&
    currentTariff < ai.lowTariffThreshold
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
