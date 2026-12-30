import { z } from "zod";

/** Número finito: descarta NaN e Infinity, que romperían los cálculos del motor. */
const finiteNumber = z.number().finite();
/** Proporción o tasa expresada en decimal y acotada a [0, 1]. */
const share = finiteNumber.min(0).max(1);
/** Índice normalizado en [0, 100]. */
const index = finiteNumber.min(0).max(100);

/**
 * Efectos de un modificador estructural, expresados como deltas absolutos en
 * las unidades de cada métrica: puntos de índice para `*-Index`, `transport` y
 * `stability`; decimales para tasas como `gdpGrowthAnnual` o `inflationAnnual`.
 * Todos son opcionales: solo se aplican los declarados.
 */
export const StructuralModifierEffectsSchema = z
  .object({
    investmentClimate: finiteNumber.optional(),
    gdpGrowthAnnual: finiteNumber.optional(),
    inflationAnnual: finiteNumber.optional(),
    securityIndex: finiteNumber.optional(),
    taxCollection: finiteNumber.optional(),
    stability: finiteNumber.optional(),
    transport: finiteNumber.optional(),
  })
  .strict();

export type StructuralModifierEffects = z.infer<typeof StructuralModifierEffectsSchema>;

/** Modificador estructural persistente aplicado mientras esté activo. */
export const StructuralModifierSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().min(1),
    /** Intensidad del modificador en [0, 1]; 1 es el máximo castigo/beneficio. */
    severity: share,
    effects: StructuralModifierEffectsSchema,
    /** Los modificadores no removibles representan lastres estructurales permanentes. */
    isRemovable: z.boolean(),
  })
  .strict();

export type StructuralModifier = z.infer<typeof StructuralModifierSchema>;

export const JournalCategorySchema = z.enum([
  "stability",
  "economy",
  "security",
  "fiscal",
  "development",
]);

export type JournalCategory = z.infer<typeof JournalCategorySchema>;

export const JournalConditionOperatorSchema = z.enum([">=", "<=", ">", "<"]);

export type JournalConditionOperator = z.infer<typeof JournalConditionOperatorSchema>;

/** Métricas que un objetivo de Journal puede evaluar de forma declarativa. */
export const JournalMetricKeySchema = z.enum([
  "securityIndex",
  "transport",
  "energy",
  "telecom",
  "infrastructureAverage",
  "inflationRate",
  "unemploymentRate",
  "informalityRate",
  "debtToGdpRatio",
  "socialStability",
  "governmentApproval",
  "investmentClimate",
  "gdpGrowthAnnual",
  "fiscalBalancePctGdp",
  "reservesBillionsUsd",
  "bondYield10y",
  "internalConflictSeverity",
]);

export type JournalMetricKey = z.infer<typeof JournalMetricKeySchema>;

/** Condición sostenida que debe cumplirse para avanzar un objetivo de Journal. */
export const JournalTargetConditionSchema = z
  .object({
    metric: JournalMetricKeySchema,
    operator: JournalConditionOperatorSchema,
    threshold: finiteNumber,
    label: z.string().min(1).optional(),
  })
  .strict();

export type JournalTargetCondition = z.infer<typeof JournalTargetConditionSchema>;

/** Objetivo de Journal: condiciones sostenidas N semanas y su recompensa declarativa. */
export const JournalEntrySchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    category: JournalCategorySchema,
    targetConditions: z.array(JournalTargetConditionSchema).min(1),
    requiredWeeks: z.number().int().positive(),
    status: z.enum(["active", "completed", "failed"]).default("active"),
    weeksMet: z.number().int().min(0).default(0),
    progressPct: index.default(0),
    /** Modificador estructural que se desactiva al completar el objetivo. */
    removesModifierId: z.string().min(1).optional(),
    /** Modificador estructural que se activa como recompensa al completar el objetivo. */
    rewardModifier: StructuralModifierSchema.optional(),
    /** Vínculo opcional con una instancia de Obra Única (Capa 2). */
    megaprojectInstanceId: z.string().min(1).optional(),
    megaprojectDefinitionId: z.string().min(1).optional(),
  })
  .strict();

export type JournalEntry = z.infer<typeof JournalEntrySchema>;

/** Seguridad interior inicial de un país. */
export const CountrySecuritySchema = z
  .object({
    securityIndex: index.default(65),
    internalConflictSeverity: share.default(0),
  })
  .strict();

export type CountrySecurity = z.infer<typeof CountrySecuritySchema>;
