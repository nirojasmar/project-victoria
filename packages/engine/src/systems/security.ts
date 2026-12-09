import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, monthlyInertiaToWeekly } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Resultado del paso semanal de seguridad interna. */
export interface SecurityStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  /** Índice de seguridad con la contribución de cada driver. */
  securityMetric: TrackedMetric;
}

/** Lleva un valor a su desviación estándar respecto del neutro. */
function normalize(value: number, center: number, span: number, bound: number): number {
  const safeSpan = span > 0 ? span : 1;
  return clamp((value - center) / safeSpan, -bound, bound);
}

/**
 * Actualiza el índice de seguridad (`[0, 100]`) hacia un equilibrio suavizado.
 *
 * El equilibrio sube con el gasto en defensa, administración/justicia y
 * educación, y con la estabilidad social; baja con desempleo, informalidad,
 * inflación por encima del umbral y severidad del conflicto interno. Los
 * modificadores estructurales aportan sus efectos `securityIndex` como puntos
 * de índice ya calibrados (la severidad no se vuelve a multiplicar).
 *
 * Función pura y determinista: no muta `country` ni usa aleatoriedad.
 */
export function stepSecurity(
  country: CountryRuntimeState,
  config: EngineConfig = ENGINE_CONFIG,
): SecurityStepResult {
  const { security } = config;
  const previous = assertFinite(
    country.security.securityIndex,
    `stepSecurity(${country.id}).previousSecurityIndex`,
  );
  const conflictSeverity = clamp(
    assertFinite(
      country.security.internalConflictSeverity,
      `stepSecurity(${country.id}).internalConflictSeverity`,
    ),
    0,
    1,
  );

  const defense = assertFinite(
    country.fiscal.budgetPctGdp.defense,
    `stepSecurity(${country.id}).defense`,
  );
  const adminAndJustice = assertFinite(
    country.fiscal.budgetPctGdp.adminAndJustice,
    `stepSecurity(${country.id}).adminAndJustice`,
  );
  const education = assertFinite(
    country.fiscal.budgetPctGdp.education,
    `stepSecurity(${country.id}).education`,
  );
  const spending = defense + adminAndJustice + education;
  const bound = security.signalBound;

  const spendingSignal = normalize(
    assertFinite(spending, `stepSecurity(${country.id}).securitySpending`),
    security.spendingBaseline,
    security.spendingSpan,
    bound,
  );
  const stabilitySignal = normalize(
    assertFinite(
      country.politics.socialStability,
      `stepSecurity(${country.id}).socialStability`,
    ),
    security.stabilityNeutral,
    security.stabilitySpan,
    bound,
  );
  const unemploymentSignal = normalize(
    assertFinite(
      country.economy.unemploymentRate,
      `stepSecurity(${country.id}).unemploymentRate`,
    ),
    security.unemploymentNeutral,
    security.unemploymentSpan,
    bound,
  );
  const informalitySignal = normalize(
    assertFinite(
      country.economy.informalityRate,
      `stepSecurity(${country.id}).informalityRate`,
    ),
    security.informalityNeutral,
    security.informalitySpan,
    bound,
  );
  const inflationSignal = normalize(
    Math.max(
      0,
      assertFinite(
        country.economy.inflationRate,
        `stepSecurity(${country.id}).inflationRate`,
      ) - security.inflationNeutral,
    ),
    0,
    security.inflationSpan,
    bound,
  );

  const pressures: Driver[] = [
    {
      id: "security_spending",
      label: "Gasto en defensa, justicia y educación",
      delta: security.spendingSensitivity * spendingSignal,
    },
    {
      id: "social_stability",
      label: "Estabilidad social",
      delta: security.stabilitySensitivity * stabilitySignal,
    },
    {
      id: "unemployment",
      label: "Desempleo",
      delta: -security.unemploymentSensitivity * unemploymentSignal,
    },
    {
      id: "informality",
      label: "Informalidad",
      delta: -security.informalitySensitivity * informalitySignal,
    },
    {
      id: "inflation",
      label: "Inflación",
      delta: -security.inflationSensitivity * inflationSignal,
    },
    {
      id: "internal_conflict",
      label: "Conflicto interno",
      delta: -security.conflictPenalty * conflictSeverity,
    },
  ];

  for (const modifier of country.structuralModifiers) {
    const effect = modifier.effects.securityIndex;
    if (effect === undefined) {
      continue;
    }
    pressures.push({
      id: `structural_modifier:${modifier.id}`,
      label: modifier.name,
      delta: assertFinite(effect, `stepSecurity(${country.id}).${modifier.id}`),
    });
  }

  // Equilibrio completo; los drivers son la porción semanal de cada presión más
  // la brecha contra el nivel base, así su suma explica el cambio real.
  const weeklyRate = 1 - monthlyInertiaToWeekly(security.monthlyInertia);
  const drivers: Driver[] = [
    {
      id: "baseline_gap",
      label: "Brecha respecto al nivel base",
      delta: weeklyRate * (security.baseIndex - previous),
    },
    ...pressures.map((driver) => ({
      ...driver,
      delta: weeklyRate * driver.delta,
    })),
  ];

  const metric = createTrackedMetric(previous, drivers, [
    security.minIndex,
    security.maxIndex,
  ]);

  // Dinámica data-driven del conflicto: la seguridad sostenida por encima del
  // umbral lo reduce; una caída crítica lo recrudece. En paz (0) no se genera.
  const nextSecurityIndex = metric.value;
  let nextConflictSeverity = conflictSeverity;
  if (conflictSeverity > 0) {
    const excess = Math.max(0, nextSecurityIndex - security.conflictDecaySecurityThreshold);
    const shortfall = Math.max(
      0,
      security.conflictWorsenSecurityThreshold - nextSecurityIndex,
    );
    const decay = excess / security.conflictDecaySpan / config.time.ticksPerYear;
    const worsening =
      shortfall / security.conflictWorsenSpan / config.time.ticksPerYear;
    nextConflictSeverity = clamp(conflictSeverity - decay + worsening, 0, 1);
  }

  return {
    country: {
      ...country,
      security: {
        ...country.security,
        securityIndex: nextSecurityIndex,
        internalConflictSeverity: nextConflictSeverity,
      },
    },
    securityMetric: metric,
  };
}
