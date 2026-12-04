import type { EngineConfig } from "../config/constants";
import { annualToMonthlyRate, annualToWeeklyRate, assertFinite } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState, SectorGdpBillions } from "../schema/simulationState";

/** Resultado del paso mensual de mercado laboral e informalidad. */
export interface LaborStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  unemploymentMetric: TrackedMetric;
  informalityMetric: TrackedMetric;
}

const SECTOR_IDS = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
] as const satisfies readonly (keyof SectorGdpBillions)[];

/**
 * Tendencia semanal de crecimiento estructural: tasas base sectoriales
 * ponderadas por el peso de cada sector en el PIB.
 */
export function structuralWeeklyGrowth(
  country: CountryRuntimeState,
  config: EngineConfig,
): number {
  let annualTrend = 0;
  for (const id of SECTOR_IDS) {
    annualTrend += country.economy.sectors[id] * config.economy.sectors[id].baseGrowthAnnual;
  }
  return annualToWeeklyRate(annualTrend);
}

/**
 * Tendencia mensual de crecimiento estructural: tasas base sectoriales
 * ponderadas por el peso de cada sector en el PIB.
 */
export function structuralMonthlyGrowth(
  country: CountryRuntimeState,
  config: EngineConfig,
): number {
  let annualTrend = 0;
  for (const id of SECTOR_IDS) {
    annualTrend += country.economy.sectors[id] * config.economy.sectors[id].baseGrowthAnnual;
  }
  return annualToMonthlyRate(annualTrend);
}

/**
 * Actualiza desempleo e informalidad de la semana con la Ley de Okun y los
 * incentivos de formalización. Función pura: devuelve un país nuevo y las dos
 * métricas con sus drivers. Ver `docs/outline_tecnico_y_esquema_de_datos.md` §7.3.
 */
export function stepLabor(
  country: CountryRuntimeState,
  monthlyGdpGrowth: number,
  config: EngineConfig,
): LaborStepResult {
  const { labor, time } = config;
  assertFinite(monthlyGdpGrowth, `stepLabor(${country.id}).monthlyGdpGrowth`);

  // Desempleo: un crecimiento por encima de la tendencia estructural lo reduce.
  const trendWeeklyGrowth = structuralWeeklyGrowth(country, config);
  const unemploymentMetric = createTrackedMetric(
    country.economy.unemploymentRate,
    [
      {
        id: "okun_gap",
        label: "Brecha de crecimiento (Ley de Okun)",
        delta: assertFinite(
          -labor.okunCoefficient * (monthlyGdpGrowth - trendWeeklyGrowth),
          `labor.unemployment(${country.id})`,
        ),
      },
    ],
    [labor.unemploymentMin, labor.unemploymentMax],
  );

  // Informalidad: los ajustes son proporcionales a la tasa vigente para que
  // sean graduales y no puedan hundir o desbordar la métrica de golpe.
  const previousInformality = country.economy.informalityRate;
  const directTaxBurden = country.fiscal.taxRates.income + country.fiscal.taxRates.corporate;
  const taxExcess = Math.max(0, directTaxBurden - labor.directTaxNeutralThreshold);
  // Gasto institucional anual (% del PIB) convertido a su flujo semanal.
  const institutionalSpendingWeekly =
    (country.fiscal.budgetPctGdp.education + country.fiscal.budgetPctGdp.adminAndJustice) /
    time.ticksPerYear;
  const formalGrowth = Math.max(0, monthlyGdpGrowth);

  const drivers: Driver[] = [
    {
      id: "direct_tax_burden",
      label: "Carga tributaria directa",
      delta:
        (labor.informalityTaxSensitivity * taxExcess * previousInformality) /
        time.weeksPerMonth,
    },
    {
      id: "formal_growth",
      label: "Crecimiento formal",
      delta:
        -labor.informalityFormalGrowthSensitivity * formalGrowth * previousInformality,
    },
    {
      id: "institutional_spending",
      label: "Gasto institucional",
      delta:
        -labor.informalityInstitutionalSpendingSensitivity *
        institutionalSpendingWeekly *
        previousInformality,
    },
  ];

  const informalityMetric = createTrackedMetric(previousInformality, drivers, [
    labor.informalityMin,
    labor.informalityMax,
  ]);

  return {
    country: {
      ...country,
      economy: {
        ...country.economy,
        unemploymentRate: unemploymentMetric.value,
        informalityRate: informalityMetric.value,
      },
    },
    unemploymentMetric,
    informalityMetric,
  };
}
