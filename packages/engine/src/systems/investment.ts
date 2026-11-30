import type { EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";
import type { InfrastructureStepResult } from "./infrastructure";

/** Resultado del paso mensual de clima de inversión. */
export interface InvestmentClimateStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  metric: TrackedMetric;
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
  const { weights, corporateTaxScale, bondYieldScale, educationAndRdScale, monthlyInertia } =
    config.investmentClimate;
  const { minIndex, maxIndex } = config.investmentClimate;
  const { bestCreditRatingScore, worstCreditRatingScore } = config.fiscal;

  const previous = country.investmentClimate;

  const infrastructureAverage =
    (infraResult.metrics.energy.value +
      infraResult.metrics.transport.value +
      infraResult.metrics.telecom.value) /
    3;

  const corporateTaxIndex = clamp(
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
  const countryRiskIndex = (creditRiskIndex + bondRiskIndex) / 2;

  const educationAndRdIndex = clamp(
    (country.fiscal.budgetPctGdp.education + country.fiscal.budgetPctGdp.researchAndDev) *
      educationAndRdScale,
    minIndex,
    maxIndex,
  );

  // Valida que todos los pilares son finitos antes de descomponerlos.
  assertFinite(
    weights.socialStability * country.politics.socialStability +
      weights.infrastructure * infrastructureAverage +
      weights.corporateTax * corporateTaxIndex +
      weights.countryRisk * countryRiskIndex +
      weights.educationAndRd * educationAndRdIndex,
    `investmentClimate(${country.id}).target`,
  );

  // Cada driver es la porción de la brecha contra `previous` que aporta su
  // pilar; los pesos suman 1, así que los deltas suman el cambio total.
  const contribution = (weight: number, component: number): number =>
    monthlyInertia * weight * (component - previous);

  const drivers: Driver[] = [
    {
      id: "social_stability",
      label: "Estabilidad social",
      delta: contribution(weights.socialStability, country.politics.socialStability),
    },
    {
      id: "infrastructure",
      label: "Infraestructura",
      delta: contribution(weights.infrastructure, infrastructureAverage),
    },
    {
      id: "corporate_tax",
      label: "Impuesto corporativo",
      delta: contribution(weights.corporateTax, corporateTaxIndex),
    },
    {
      id: "country_risk",
      label: "Riesgo país",
      delta: contribution(weights.countryRisk, countryRiskIndex),
    },
    {
      id: "education_and_rd",
      label: "Educación e I+D",
      delta: contribution(weights.educationAndRd, educationAndRdIndex),
    },
  ];

  const metric = createTrackedMetric(previous, drivers, [minIndex, maxIndex]);

  return {
    country: { ...country, investmentClimate: metric.value },
    metric,
  };
}
