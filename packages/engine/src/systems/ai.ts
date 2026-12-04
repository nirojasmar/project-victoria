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
