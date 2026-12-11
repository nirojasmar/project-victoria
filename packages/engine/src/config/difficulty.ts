import { z } from "zod";

/** Niveles de dificultad soportados por el motor mundial. */
export const DIFFICULTY_LEVELS = ["easy", "standard", "hard"] as const;

export type DifficultyLevel = (typeof DIFFICULTY_LEVELS)[number];

export const DifficultyLevelSchema = z.enum(DIFFICULTY_LEVELS);

export const DEFAULT_DIFFICULTY: DifficultyLevel = "standard";

/**
 * Coeficientes *data-driven* de un preset de dificultad.
 *
 * En `"standard"` todos los multiplicadores son `1` y los bonos son `0`,
 * garantizando equivalencia exacta con el comportamiento base del motor.
 */
export interface DifficultyPreset {
  id: DifficultyLevel;
  label: string;
  description: string;
  /**
   * Multiplicador sobre los umbrales de activación/duración de crisis:
   * `> 1` más permisivo (`easy`), `1.0` neutral (`standard`), `< 1` más estricto (`hard`).
   */
  crisisThresholdMultiplier: number;
  /**
   * Multiplicador de amplitud sobre shocks estocásticos y eventos negativos:
   * `< 1` atenúa (`easy`), `1.0` neutral (`standard`), `> 1` amplifica (`hard`).
   */
  shockSeverityMultiplier: number;
  /**
   * Delta sobre la prima de riesgo soberano (en tasa anual decimal):
   * negativo en `easy` (alivia la prima), `0` en `standard`, positivo en
   * `hard` (endurece la prima).
   */
  riskPremiumDelta: number;
  /**
   * Multiplicador sobre la caída de aprobación ante presiones negativas:
   * `< 1` atenúa (`easy`), `1.0` neutral (`standard`), `> 1` amplifica (`hard`).
   */
  approvalDecayMultiplier: number;
  /**
   * Multiplicador sobre la recuperación de aprobación ante presiones positivas:
   * `> 1` acelera (`easy`), `1.0` neutral (`standard`).
   */
  approvalRecoveryMultiplier: number;
}

export const DIFFICULTY_PRESETS: Readonly<Record<DifficultyLevel, DifficultyPreset>> = {
  easy: {
    id: "easy",
    label: "Fácil",
    description:
      "Shocks externos atenuados, prima de riesgo reducida, crisis más lentas y aprobación más estable.",
    crisisThresholdMultiplier: 1.4,
    shockSeverityMultiplier: 0.65,
    riskPremiumDelta: -0.015,
    approvalDecayMultiplier: 0.65,
    approvalRecoveryMultiplier: 1.25,
  },
  standard: {
    id: "standard",
    label: "Estándar",
    description:
      "Balance base calibrado del simulador sin bonificaciones ni penalizaciones.",
    crisisThresholdMultiplier: 1.0,
    shockSeverityMultiplier: 1.0,
    riskPremiumDelta: 0,
    approvalDecayMultiplier: 1.0,
    approvalRecoveryMultiplier: 1.0,
  },
  hard: {
    id: "hard",
    label: "Difícil",
    description:
      "Shocks más severos, prima de riesgo más exigente, crisis más rápidas y mayor desgaste político.",
    crisisThresholdMultiplier: 0.75,
    shockSeverityMultiplier: 1.35,
    riskPremiumDelta: 0.01,
    approvalDecayMultiplier: 1.3,
    approvalRecoveryMultiplier: 1.0,
  },
};

export function isDifficultyLevel(value: unknown): value is DifficultyLevel {
  return (
    typeof value === "string" &&
    (DIFFICULTY_LEVELS as readonly string[]).includes(value)
  );
}

/** Devuelve el preset de dificultad correspondiente; por defecto `"standard"`. */
export function getDifficultyPreset(
  difficulty: DifficultyLevel = DEFAULT_DIFFICULTY,
): DifficultyPreset {
  return DIFFICULTY_PRESETS[difficulty];
}
