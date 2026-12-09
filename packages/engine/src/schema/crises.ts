import { z } from "zod";

const finiteNumber = z.number().finite();
const weeks = finiteNumber.int().min(0);

/** Identificadores de las cuatro crisis agudas de Fase 3.5. */
export const CRISIS_IDS = [
  "debt",
  "reserves",
  "hyperinflation",
  "social",
] as const;

export const CrisisIdSchema = z.enum(CRISIS_IDS);

export type CrisisId = z.infer<typeof CrisisIdSchema>;

/** Etiquetas legibles compartidas por alertas y consumidores del motor. */
export const CRISIS_LABELS: Readonly<Record<CrisisId, string>> = {
  debt: "Crisis de deuda soberana",
  reserves: "Crisis de reservas",
  hyperinflation: "Espiral hiperinflacionaria",
  social: "Estallido social",
};

/**
 * `inactive`: sin condiciones de crisis.
 * `warning`: umbrales de riesgo sostenidos, aún sin activación plena.
 * `active`: crisis declarada con sus efectos completos.
 */
export const CrisisStatusSchema = z.enum(["inactive", "warning", "active"]);

export type CrisisStatus = z.infer<typeof CrisisStatusSchema>;

/** Estado persistente de una crisis: fase y semanas consecutivas bajo riesgo. */
export const CrisisStateSchema = z
  .object({
    status: CrisisStatusSchema,
    severityWeeks: weeks,
  })
  .strict();

export type CrisisState = z.infer<typeof CrisisStateSchema>;

/** Estado de las cuatro crisis agudas de un país. */
export const CountryCrisesStateSchema = z
  .object({
    debt: CrisisStateSchema,
    reserves: CrisisStateSchema,
    hyperinflation: CrisisStateSchema,
    social: CrisisStateSchema,
  })
  .strict();

export type CountryCrisesState = z.infer<typeof CountryCrisesStateSchema>;

/** Alerta estructurada emitida por `stepCrises` para crisis en warning o activas. */
export interface CrisisAlert {
  crisis: CrisisId;
  label: string;
  status: Exclude<CrisisStatus, "inactive">;
  severityWeeks: number;
  message: string;
}

/** Construye el estado inicial limpio (todas las crisis inactivas). */
export function createInitialCrisesState(): CountryCrisesState {
  return {
    debt: { status: "inactive", severityWeeks: 0 },
    reserves: { status: "inactive", severityWeeks: 0 },
    hyperinflation: { status: "inactive", severityWeeks: 0 },
    social: { status: "inactive", severityWeeks: 0 },
  };
}
