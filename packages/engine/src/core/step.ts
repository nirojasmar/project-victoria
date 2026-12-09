import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import type {
  MonthlyReport,
  PolicyDecisions,
  SingleCountryWorldState,
  WeekOfMonth,
} from "../schema/simulationState";
import { stepDemographics } from "../systems/demographics";
import { stepEconomy } from "../systems/economy";
import { stepFiscal } from "../systems/fiscal";
import { stepInflation } from "../systems/inflation";
import {
  stepInfrastructure,
  type InfrastructureId,
  type InfrastructureStepResult,
} from "../systems/infrastructure";
import { stepInvestmentClimate } from "../systems/investment";
import { stepLabor } from "../systems/labor";
import { applyPolicies } from "../systems/policies";
import { stepPolitics } from "../systems/politics";
import { stepTrade } from "../systems/trade";
import { annualToWeeklyRate, assertFinite } from "./math";
import type { Rng } from "./rng";
import { createTrackedMetric, type Driver, type TrackedMetric } from "./tracked";

/** Resultado de un tick mensual: el estado del mes siguiente y su informe. */
export interface StepResult {
  /** Estado con `tick + 1` y la fecha del mes siguiente. */
  state: SingleCountryWorldState;
  /** Métricas del mes recién simulado. */
  report: MonthlyReport;
}

const INFRASTRUCTURE_IDS: readonly InfrastructureId[] = ["energy", "transport", "telecom"];

/** Promedio simple de los tres índices, conservando sus drivers agregados. */
export function averageInfrastructureMetric(
  metrics: InfrastructureStepResult["metrics"],
  config: EngineConfig,
): TrackedMetric {
  const previous =
    INFRASTRUCTURE_IDS.reduce((total, id) => total + metrics[id].previous, 0) /
    INFRASTRUCTURE_IDS.length;
  const deltas = new Map<string, Driver>();

  for (const id of INFRASTRUCTURE_IDS) {
    for (const driver of metrics[id].drivers) {
      const current = deltas.get(driver.id);
      const delta = driver.delta / INFRASTRUCTURE_IDS.length;
      if (current) {
        current.delta += delta;
      } else {
        deltas.set(driver.id, { id: driver.id, label: driver.label, delta });
      }
    }
  }

  return createTrackedMetric(previous, Array.from(deltas.values()), [
    config.infrastructure.minIndex,
    config.infrastructure.maxIndex,
  ]);
}

/**
 * Avanza un mes la simulación aplicando, en orden, las ocho fases del plan:
 * políticas y demografía, infraestructura, clima de inversión, producción,
 * mercado laboral, comercio, inflación y finanzas públicas + política.
 *
 * Función pura: no muta `state` ni `decisions`. `rng` queda inyectado para las
 * fases estocásticas de olas posteriores; hoy ningún sistema lo consume.
 */
export function step(
  state: SingleCountryWorldState,
  decisions: PolicyDecisions,
  rng: Rng,
  config: EngineConfig = ENGINE_CONFIG,
): StepResult {
  void rng;

  assertFinite(state.tick, "step.tick");
  assertFinite(state.year, "step.year");
  assertFinite(state.month, "step.month");
  assertFinite(state.week, "step.week");
  if (
    !Number.isInteger(state.week) ||
    state.week < 1 ||
    state.week > config.time.weeksPerMonth
  ) {
    throw new RangeError(
      `step.week debe ser un entero en [1, ${config.time.weeksPerMonth}], recibido: ${state.week}`,
    );
  }

  // 1. Políticas + demografía.
  const policyResult = applyPolicies(state.country, decisions);
  const demographics = stepDemographics(policyResult.country);

  // 2. Infraestructura.
  const infrastructure = stepInfrastructure(demographics, config);

  // 3. Clima de inversión.
  const investment = stepInvestmentClimate(infrastructure.country, infrastructure, config);

  // 4. Producción: PIB de los cinco sectores.
  const economy = stepEconomy(
    investment.country,
    state.global,
    infrastructure,
    investment.metric,
    config,
  );

  // 5. Mercado laboral e informalidad.
  const labor = stepLabor(economy.country, economy.monthlyGdpGrowth, config);

  // 6. Comercio y tipo de cambio.
  const trade = stepTrade(labor.country, state.global, config);

  // 7. Inflación.
  const inflation = stepInflation(
    trade.country,
    {
      monthlyGdpGrowth: economy.monthlyGdpGrowth,
      energyBottleneck: infrastructure.bottlenecks.energy,
      globalOilPriceIndex: state.global.globalOilPriceIndex,
      exchangeRateDelta: trade.exchangeRateDelta,
    },
    config,
  );

  // 8. Finanzas públicas + política.
  const fiscal = stepFiscal(
    inflation.country,
    state.global,
    { tariffRevenueMonthly: trade.tariffRevenueMonthly },
    config,
  );

  const populationWeeklyGrowth = annualToWeeklyRate(
    fiscal.country.demographics.populationGrowthRate,
  );
  const weeklyGdpPerCapitaGrowth = assertFinite(
    (1 + economy.monthlyGdpGrowth) / Math.max(1 + populationWeeklyGrowth, 1e-9) - 1,
    "step.weeklyGdpPerCapitaGrowth",
  );
  const politics = stepPolitics(
    fiscal.country,
    {
      taxChangeDelta: policyResult.taxChangeDelta,
      monthlyGdpPerCapitaGrowth: weeklyGdpPerCapitaGrowth,
      inflationRate: fiscal.country.economy.inflationRate,
      unemploymentRate: fiscal.country.economy.unemploymentRate,
    },
    config,
  );

  const report: MonthlyReport = {
    gdp: economy.gdpMetric,
    inflationRate: inflation.inflationMetric,
    unemploymentRate: labor.unemploymentMetric,
    informalityRate: labor.informalityMetric,
    debtToGdpRatio: fiscal.debtToGdpRatioMetric,
    investmentClimate: investment.metric,
    governmentApproval: politics.governmentApproval,
    socialStability: politics.socialStability,
    fiscalBalance: fiscal.fiscalBalanceMetric,
    infrastructure: averageInfrastructureMetric(infrastructure.metrics, config),
    infrastructureBreakdown: {
      energy: infrastructure.metrics.energy,
      transport: infrastructure.metrics.transport,
      telecom: infrastructure.metrics.telecom,
    },
    tradeBalance: trade.tradeBalanceMetric,
    exchangeRateIndex: trade.exchangeRateMetric,
    bondYield10y: fiscal.bondYield10yMetric,
  };

  const isMonthEnd = state.week >= config.time.weeksPerMonth;
  const week = (isMonthEnd ? 1 : state.week + 1) as WeekOfMonth;
  const month = isMonthEnd ? (state.month % config.time.monthsPerYear) + 1 : state.month;
  const year =
    isMonthEnd && state.month === config.time.monthsPerYear ? state.year + 1 : state.year;

  return {
    state: {
      tick: state.tick + 1,
      year,
      month,
      week,
      country: politics.country,
      global: { ...state.global },
    },
    report,
  };
}
