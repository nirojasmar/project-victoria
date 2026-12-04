import { annualToWeeklyRate, assertFinite } from "../core/math";
import type { CountryRuntimeState } from "../schema/simulationState";

/**
 * Avanza la población una semana con la tasa semanal equivalente (48/año) de
 * `populationGrowthRate`. Devuelve una copia sin mutar `country`.
 */
export function stepDemographics(country: CountryRuntimeState): CountryRuntimeState {
  const weeklyRate = annualToWeeklyRate(country.demographics.populationGrowthRate);
  const populationMillions = assertFinite(
    country.demographics.populationMillions * (1 + weeklyRate),
    `stepDemographics(${country.id}).populationMillions`,
  );

  return {
    ...country,
    demographics: { ...country.demographics, populationMillions },
  };
}
