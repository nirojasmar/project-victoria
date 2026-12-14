import type { EngineConfig } from "../config/constants";
import { assertFinite, monthlyInertiaToWeekly } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Decimal rate (0.05 = 5%) expressed in percentage points. */
const TO_PERCENTAGE_POINTS = 100;

/**
 * Entradas del paso mensual de política interna.
 *
 * Todas las tasas son decimales: `0.20` representa 20 pp.
 */
export interface PoliticsInputs {
  /**
   * Cambio total de la carga tributaria respecto al mes anterior, en decimal.
   * Es el `taxChangeDelta` que devuelve `applyPolicies`.
   */
  taxChangeDelta: number;
  /** Crecimiento mensual del PIB per cápita, en decimal (`0.005` = 0.5%). */
  monthlyGdpPerCapitaGrowth: number;
  /**
   * Tasa de inflación anualizada del mes, en decimal. Por defecto se usa la
   * del país, que el sistema de inflación ya habrá actualizado.
   */
  inflationRate?: number;
  /** Tasa de desempleo, en decimal. Por defecto, la del país. */
  unemploymentRate?: number;
}

/** Resultado del paso mensual de política interna. */
export interface PoliticsStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  governmentApproval: TrackedMetric;
  socialStability: TrackedMetric;
}

function percentagePoints(rate: number): number {
  return rate * TO_PERCENTAGE_POINTS;
}

/**
 * Aprobación ciudadana: reacciona al bolsillo (crecimiento del PIB per cápita),
 * a la inflación por encima del umbral, a la brecha de desempleo respecto de su
 * nivel estructural, a los cambios de impuestos y al gasto social y educativo.
 * Los pesos están en puntos de índice por punto porcentual del driver.
 * Ver `docs/outline_tecnico_y_esquema_de_datos.md` §7.7.
 */
function stepApproval(
  country: CountryRuntimeState,
  inputs: PoliticsInputs,
  inflationRate: number,
  unemploymentRate: number,
  config: EngineConfig,
  approvalDecayMultiplier: number,
  approvalRecoveryMultiplier: number,
): TrackedMetric {
  const { approval, minIndex, maxIndex } = config.politics;
  const neutralUnemployment = config.economy.neutral.unemploymentRate;
  const ticksPerYear = config.time.ticksPerYear;
  const socialSpending =
    country.fiscal.budgetPctGdp.healthAndSocial + country.fiscal.budgetPctGdp.education;

  // La inflación, la brecha de desempleo y el gasto social son tasas/flujos
  // anuales: se aplican en cuarentaiochoavos (48 semanas/año). El crecimiento
  // per cápita ya es semanal y el cambio de impuestos es un shock puntual.
  const drivers: Driver[] = [
    {
      id: "gdp_per_capita_growth",
      label: "Crecimiento del PIB per cápita",
      delta:
        approval.gdpPerCapitaGrowthWeight *
        percentagePoints(inputs.monthlyGdpPerCapitaGrowth),
    },
    {
      id: "inflation_excess",
      label: "Inflación por encima del umbral",
      delta:
        (-approval.inflationWeight *
          percentagePoints(Math.max(0, inflationRate - approval.inflationThreshold))) /
        ticksPerYear,
    },
    {
      id: "unemployment_gap",
      label: "Brecha de desempleo",
      delta:
        (-approval.unemploymentWeight *
          percentagePoints(unemploymentRate - neutralUnemployment)) /
        ticksPerYear,
    },
    {
      id: "tax_change",
      label: "Cambio de impuestos",
      delta: -approval.taxChangeWeight * percentagePoints(inputs.taxChangeDelta),
    },
    {
      id: "social_spending",
      label: "Gasto en salud, educación y protección social",
      delta:
        (approval.socialSpendingWeight * percentagePoints(socialSpending)) / ticksPerYear,
    },
  ];

  const scaledDrivers =
    approvalDecayMultiplier === 1 && approvalRecoveryMultiplier === 1
      ? drivers
      : drivers.map((driver) =>
          driver.delta < 0
            ? { ...driver, delta: driver.delta * approvalDecayMultiplier }
            : { ...driver, delta: driver.delta * approvalRecoveryMultiplier },
        );

  return createTrackedMetric(
    country.politics.governmentApproval,
    scaledDrivers,
    [minIndex, maxIndex],
  );
}

/**
 * Estabilidad social: se mueve con inercia respecto a la presión del mes.
 * Se deteriora con una aprobación por debajo del umbral, inflación o desempleo
 * extremos, y se recupera con estabilidad macroeconómica, gasto público en
 * administración/justicia y salud, y una aprobación saludable. Ver §7.7 del
 * outline técnico.
 */
function stepStability(
  country: CountryRuntimeState,
  inflationRate: number,
  unemploymentRate: number,
  approval: TrackedMetric,
  config: EngineConfig,
): TrackedMetric {
  const { approval: approvalConfig, stability, minIndex, maxIndex } = config.politics;
  const monthsPerYear = config.time.monthsPerYear;

  const macroStable =
    inflationRate <= stability.inflationThreshold &&
    unemploymentRate <= stability.unemploymentThreshold;

  const publicSpending =
    country.fiscal.budgetPctGdp.adminAndJustice +
    country.fiscal.budgetPctGdp.healthAndSocial;

  const pressures: Driver[] = [
    {
      id: "approval_shortfall",
      label: "Aprobación por debajo del umbral",
      delta:
        -stability.approvalShortfallWeight *
        Math.max(0, stability.approvalThreshold - approval.value),
    },
    {
      id: "inflation_pressure",
      label: "Inflación extrema",
      delta: -approvalConfig.inflationWeight * percentagePoints(
        Math.max(0, inflationRate - stability.inflationThreshold),
      ),
    },
    {
      id: "unemployment_pressure",
      label: "Desempleo extremo",
      delta: -approvalConfig.unemploymentWeight * percentagePoints(
        Math.max(0, unemploymentRate - stability.unemploymentThreshold),
      ),
    },
    {
      id: "admin_and_justice_spending",
      label: "Gasto en administración, justicia y salud",
      delta: macroStable
        ? (stability.publicSpendingWeight * percentagePoints(publicSpending)) /
          monthsPerYear
        : 0,
    },
    {
      id: "healthy_approval_recovery",
      label: "Aprobación saludable",
      delta: macroStable
        ? stability.healthyApprovalRecoveryWeight *
          Math.max(0, approval.value - stability.healthyApprovalThreshold)
        : 0,
    },
    {
      id: "security_index",
      label: "Índice de seguridad",
      delta:
        stability.securityWeight *
        (assertFinite(
          country.security.securityIndex,
          `stepPolitics(${country.id}).securityIndex`,
        ) -
          stability.neutralSecurityIndex),
    },
    ...country.structuralModifiers.flatMap((modifier) => {
      const effect = modifier.effects.stability;
      if (effect === undefined) {
        return [];
      }
      return [
        {
          id: `structural_modifier:${modifier.id}`,
          label: modifier.name,
          delta: assertFinite(effect, `stepPolitics(${country.id}).${modifier.id}`),
        },
      ];
    }),
  ];

  // La inercia semanal absorbe parte de la presión: (1 - lambda_w).
  const retention = monthlyInertiaToWeekly(stability.monthlyInertia);
  const applied = pressures.map((driver) => ({
    ...driver,
    delta: driver.delta * (1 - retention),
  }));

  return createTrackedMetric(
    country.politics.socialStability,
    applied,
    [minIndex, maxIndex],
  );
}

export interface PoliticsDifficultyOptions {
  approvalDecayMultiplier?: number;
  approvalRecoveryMultiplier?: number;
}

/**
 * Actualiza aprobación y estabilidad social del mes. Función pura: devuelve un
 * país nuevo y ambas métricas con sus drivers; no muta `country` ni `inputs`.
 */
export function stepPolitics(
  country: CountryRuntimeState,
  inputs: PoliticsInputs,
  config: EngineConfig,
  difficultyOptions: PoliticsDifficultyOptions = {},
): PoliticsStepResult {
  const approvalDecayMultiplier = assertFinite(
    difficultyOptions.approvalDecayMultiplier ?? 1,
    `stepPolitics(${country.id}).approvalDecayMultiplier`,
  );
  if (approvalDecayMultiplier < 0) {
    throw new RangeError(
      `stepPolitics(${country.id}).approvalDecayMultiplier debe ser >= 0, recibido ${approvalDecayMultiplier}`,
    );
  }
  const approvalRecoveryMultiplier = assertFinite(
    difficultyOptions.approvalRecoveryMultiplier ?? 1,
    `stepPolitics(${country.id}).approvalRecoveryMultiplier`,
  );
  if (approvalRecoveryMultiplier < 0) {
    throw new RangeError(
      `stepPolitics(${country.id}).approvalRecoveryMultiplier debe ser >= 0, recibido ${approvalRecoveryMultiplier}`,
    );
  }
  const taxChangeDelta = assertFinite(
    inputs.taxChangeDelta,
    `stepPolitics(${country.id}).taxChangeDelta`,
  );
  const monthlyGdpPerCapitaGrowth = assertFinite(
    inputs.monthlyGdpPerCapitaGrowth,
    `stepPolitics(${country.id}).monthlyGdpPerCapitaGrowth`,
  );
  const inflationRate = assertFinite(
    inputs.inflationRate ?? country.economy.inflationRate,
    `stepPolitics(${country.id}).inflationRate`,
  );
  const unemploymentRate = assertFinite(
    inputs.unemploymentRate ?? country.economy.unemploymentRate,
    `stepPolitics(${country.id}).unemploymentRate`,
  );

  const governmentApproval = stepApproval(
    country,
    { taxChangeDelta, monthlyGdpPerCapitaGrowth },
    inflationRate,
    unemploymentRate,
    config,
    approvalDecayMultiplier,
    approvalRecoveryMultiplier,
  );
  const socialStability = stepStability(
    country,
    inflationRate,
    unemploymentRate,
    governmentApproval,
    config,
  );

  return {
    country: {
      ...country,
      politics: {
        ...country.politics,
        governmentApproval: governmentApproval.value,
        socialStability: socialStability.value,
      },
    },
    governmentApproval,
    socialStability,
  };
}
