import { annualToMonthlyRate, assertFinite } from "../core/math";
import type { CountryRuntimeState } from "../schema/simulationState";

/**
 * Avanza la población un mes con la tasa mensual equivalente de
 * `populationGrowthRate`. Devuelve una copia sin mutar `country`.
 */
export function stepDemographics(country: CountryRuntimeState): CountryRuntimeState {
  const monthlyRate = annualToMonthlyRate(country.demographics.populationGrowthRate);
  const populationMillions = assertFinite(
    country.demographics.populationMillions * (1 + monthlyRate),
    `stepDemographics(${country.id}).populationMillions`,
  );

  return {
    ...country,
    demographics: { ...country.demographics, populationMillions },
  };
}
