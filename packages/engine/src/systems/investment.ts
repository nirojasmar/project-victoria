import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, monthlySmoothingToWeekly } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";
import type { InfrastructureStepResult } from "./infrastructure";

/** Campos del país que alimentan el clima de inversión. */
type InvestmentClimateCountry = Pick<
  CountryRuntimeState,
  "id" | "fiscal" | "politics" | "security" | "structuralModifiers"
>;

/** Los cinco pilares ya normalizados a [0, 100]. */
export interface ClimatePillars {
  socialStability: number;
  infrastructure: number;
  corporateTax: number;
  countryRisk: number;
  educationAndRd: number;
}

/** Resultado del paso mensual de clima de inversión. */
export interface InvestmentClimateStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  metric: TrackedMetric;
}

function computePillars(
  country: InvestmentClimateCountry,
  infrastructureAverage: number,
  config: EngineConfig,
): ClimatePillars {
  const { corporateTaxScale, bondYieldScale, educationAndRdScale, minIndex, maxIndex } =
    config.investmentClimate;
  const { bestCreditRatingScore, worstCreditRatingScore } = config.fiscal;

  const corporateTax = clamp(
    maxIndex - country.fiscal.taxRates.corporate * corporateTaxScale,
    minIndex,
    maxIndex,
  );

  // Riesgo país: media entre la nota crediticia y el rendimiento del bono 10a.
  const creditRiskIndex = clamp(
    ((worstCreditRatingScore - country.fiscal.creditRatingScore) /
      (worstCreditRatingScore - bestCreditRatingScore)) *
      maxIndex,
    minIndex,
    maxIndex,
  );
  const bondRiskIndex = clamp(
    maxIndex - country.fiscal.bondYield10y * bondYieldScale,
    minIndex,
    maxIndex,
  );

  return {
    socialStability: country.politics.socialStability,
    infrastructure: infrastructureAverage,
    corporateTax,
    countryRisk: (creditRiskIndex + bondRiskIndex) / 2,
    educationAndRd: clamp(
      (country.fiscal.budgetPctGdp.education + country.fiscal.budgetPctGdp.researchAndDev) *
        educationAndRdScale,
      minIndex,
      maxIndex,
    ),
  };
}

/**
 * Ajuste estructural del objetivo: seguridad respecto del neutro más los
 * efectos `investmentClimate` de cada modificador activo (puntos de índice ya
 * calibrados; la severidad no se multiplica).
 */
function structuralAdjustment(
  country: InvestmentClimateCountry,
  config: EngineConfig,
): { total: number; drivers: Driver[] } {
  const { securityWeight, neutralSecurityIndex } = config.investmentClimate;
  const drivers: Driver[] = [
    {
      id: "security_index",
      label: "Índice de seguridad",
      delta:
        securityWeight *
        (assertFinite(
          country.security.securityIndex,
          `investmentClimate(${country.id}).securityIndex`,
        ) -
          neutralSecurityIndex),
    },
  ];

  for (const modifier of country.structuralModifiers) {
    const effect = modifier.effects.investmentClimate;
    if (effect === undefined) {
      continue;
    }
    drivers.push({
      id: `structural_modifier:${modifier.id}`,
      label: modifier.name,
      delta: assertFinite(effect, `investmentClimate(${country.id}).${modifier.id}`),
    });
  }

  return {
    total: drivers.reduce((sum, driver) => sum + driver.delta, 0),
    drivers,
  };
}

function weightedTarget(
  country: InvestmentClimateCountry,
  pillars: ClimatePillars,
  config: EngineConfig,
): number {
  const { weights, minIndex, maxIndex } = config.investmentClimate;
  const target =
    weights.socialStability * pillars.socialStability +
    weights.infrastructure * pillars.infrastructure +
    weights.corporateTax * pillars.corporateTax +
    weights.countryRisk * pillars.countryRisk +
    weights.educationAndRd * pillars.educationAndRd +
    structuralAdjustment(country, config).total;

  return assertFinite(
    clamp(target, minIndex, maxIndex),
    `investmentClimate(${country.id}).target`,
  );
}

/**
 * Objetivo de clima de inversión de los cinco pilares. Es la misma fórmula que
 * usa el paso mensual, para que el estado inicial no salte en el primer tick.
 */
export function computeInvestmentClimateTarget(
  country: InvestmentClimateCountry,
  infrastructureAverage: number,
  config: EngineConfig,
): number {
  return weightedTarget(country, computePillars(country, infrastructureAverage, config), config);
}

/**
 * Pilares actuales del clima de inversión a partir del estado del país.
 * Expone la misma fórmula que usa el paso mensual para la interfaz.
 */
export function computeInvestmentClimatePillars(
  country: CountryRuntimeState,
  config: EngineConfig = ENGINE_CONFIG,
): ClimatePillars {
  const { energy, transport, telecom } = country.infrastructure;
  return computePillars(country, (energy + transport + telecom) / 3, config);
}

/**
 * Recalcula el clima de inversión con inercia mensual: el valor nuevo avanza
 * sólo una fracción (`monthlyInertia`) hacia el objetivo ponderado, evitando
 * saltos bruscos. Ver `docs/outline_tecnico_y_esquema_de_datos.md` §7.2.
 */
export function stepInvestmentClimate(
  country: CountryRuntimeState,
  infraResult: InfrastructureStepResult,
  config: EngineConfig,
): InvestmentClimateStepResult {
  const { weights, monthlyInertia, minIndex, maxIndex } = config.investmentClimate;
  const weeklyInertia = monthlySmoothingToWeekly(monthlyInertia);

  const previous = country.investmentClimate;

  const infrastructureAverage =
    (infraResult.metrics.energy.value +
      infraResult.metrics.transport.value +
      infraResult.metrics.telecom.value) /
    3;

  const pillars = computePillars(country, infrastructureAverage, config);

  // Cada driver es la porción de la brecha contra `previous` que aporta su
  // pilar; los pesos suman 1, así que los deltas suman el cambio total.
  const contribution = (weight: number, component: number): number =>
    weeklyInertia * weight * (component - previous);

  const structural = structuralAdjustment(country, config);

  const drivers: Driver[] = [
    ...structural.drivers.map((driver) => ({
      ...driver,
      delta: weeklyInertia * driver.delta,
    })),
    {
      id: "social_stability",
      label: "Estabilidad social",
      delta: contribution(weights.socialStability, pillars.socialStability),
    },
    {
      id: "infrastructure",
      label: "Infraestructura",
      delta: contribution(weights.infrastructure, pillars.infrastructure),
    },
    {
      id: "corporate_tax",
      label: "Impuesto corporativo",
      delta: contribution(weights.corporateTax, pillars.corporateTax),
    },
    {
      id: "country_risk",
      label: "Riesgo país",
      delta: contribution(weights.countryRisk, pillars.countryRisk),
    },
    {
      id: "education_and_rd",
      label: "Educación e I+D",
      delta: contribution(weights.educationAndRd, pillars.educationAndRd),
    },
  ];

  const metric = createTrackedMetric(previous, drivers, [minIndex, maxIndex]);

  return {
    country: { ...country, investmentClimate: metric.value },
    metric,
  };
}
