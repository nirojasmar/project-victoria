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
   * Margen sobre la prima de riesgo soberano (en tasa anual decimal):
   * positivo en `easy` (suaviza prima/intereses), `0` en `standard`,
   * negativo en `hard` (incrementa prima de riesgo).
   */
  fiscalToleranceBonus: number;
  /**
   * Multiplicador sobre la caída de aprobación ante presiones negativas:
   * `< 1` atenúa (`easy`), `1.0` neutral (`standard`), `> 1` amplifica (`hard`).
   */
  approvalDecayMultiplier: number;
}

export const DIFFICULTY_PRESETS: Readonly<Record<DifficultyLevel, DifficultyPreset>> = {
  easy: {
    id: "easy",
    label: "Fácil",
    description:
      "Shocks externos atenuados, mayor margen fiscal y menor desgaste de aprobación.",
    crisisThresholdMultiplier: 1.25,
    shockSeverityMultiplier: 0.75,
    fiscalToleranceBonus: 0.005,
    approvalDecayMultiplier: 0.8,
  },
  standard: {
    id: "standard",
    label: "Estándar",
    description:
      "Balance base calibrado del simulador sin bonificaciones ni penalizaciones.",
    crisisThresholdMultiplier: 1.0,
    shockSeverityMultiplier: 1.0,
    fiscalToleranceBonus: 0,
    approvalDecayMultiplier: 1.0,
  },
  hard: {
    id: "hard",
    label: "Difícil",
    description:
      "Shocks más severos, menor tolerancia de mercados a la deuda y mayor desgaste político.",
    crisisThresholdMultiplier: 0.8,
    shockSeverityMultiplier: 1.35,
    fiscalToleranceBonus: -0.005,
    approvalDecayMultiplier: 1.25,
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
