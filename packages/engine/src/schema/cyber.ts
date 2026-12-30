import { z } from "zod";
import { CyberOpIdSchema } from "./technology";

const finiteNumber = z.number().finite();
const index = finiteNumber.min(0).max(100);
const ISO3_PATTERN = /^[A-Z]{3}$/;
const CountryIdSchema = z.string().regex(ISO3_PATTERN);

/** Postura defensiva del dominio Ciber. */
export const CYBER_DEFENSE_POSTURES = ["minimal", "standard", "hardened"] as const;
export const CyberDefensePostureSchema = z.enum(CYBER_DEFENSE_POSTURES);
export type CyberDefensePosture = z.infer<typeof CyberDefensePostureSchema>;

/** Etiqueta cualitativa de riesgo de atribución para la UI. */
export const CYBER_ATTRIBUTION_RISK_LABELS = [
  "low",
  "moderate",
  "high",
  "extreme",
] as const;
export const CyberAttributionRiskLabelSchema = z.enum(CYBER_ATTRIBUTION_RISK_LABELS);
export type CyberAttributionRiskLabel = z.infer<typeof CyberAttributionRiskLabelSchema>;

export const CYBER_OPERATION_STATUSES = [
  "active",
  "completed",
  "blocked",
  "attributed",
  "cancelled",
] as const;
export const CyberOperationStatusSchema = z.enum(CYBER_OPERATION_STATUSES);
export type CyberOperationStatus = z.infer<typeof CyberOperationStatusSchema>;

/** Operación cibernética encubierta o en curso. */
export const CyberOperationSchema = z
  .object({
    id: z.string().min(1),
    attackerId: CountryIdSchema,
    targetCountryId: CountryIdSchema,
    targetRegionId: z.string().min(1).optional(),
    targetTechId: z.string().min(1).optional(),
    opType: CyberOpIdSchema,
    progressPct: index,
    status: CyberOperationStatusSchema,
    startedTick: z.number().int().nonnegative(),
    attributed: z.boolean(),
    riskLabel: CyberAttributionRiskLabelSchema,
  })
  .strict()
  .superRefine((operation, ctx) => {
    if (operation.attackerId === operation.targetCountryId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Una operación cibernética no puede atacarse a sí misma",
        path: ["targetCountryId"],
      });
    }
  });
export type CyberOperation = z.infer<typeof CyberOperationSchema>;

/** Estado cibernético de un país (capacidad, defensa y operaciones). */
export const CountryCyberStateSchema = z
  .object({
    cyberCapacity: index,
    cyberDefense: index,
    defensePosture: CyberDefensePostureSchema,
    maxActiveOperations: z.union([z.literal(1), z.literal(2)]),
    activeOperations: z.array(CyberOperationSchema).max(2),
    recentCompletedOperations: z.array(CyberOperationSchema).max(20),
  })
  .strict();
export type CountryCyberState = z.infer<typeof CountryCyberStateSchema>;

/** Estado mundial del dominio Ciber, indexado por ISO3. */
export const WorldCyberStateSchema = z
  .object({
    byCountry: z.record(CountryIdSchema, CountryCyberStateSchema),
  })
  .strict();
export type WorldCyberState = z.infer<typeof WorldCyberStateSchema>;

export const CyberSetPostureActionSchema = z
  .object({
    type: z.literal("setCyberPosture"),
    actorId: CountryIdSchema,
    posture: CyberDefensePostureSchema,
  })
  .strict();
export type CyberSetPostureAction = z.infer<typeof CyberSetPostureActionSchema>;

export const CyberLaunchOperationActionSchema = z
  .object({
    type: z.literal("launchCyberOperation"),
    actorId: CountryIdSchema,
    targetCountryId: CountryIdSchema,
    opType: CyberOpIdSchema,
    targetRegionId: z.string().min(1).optional(),
    targetTechId: z.string().min(1).optional(),
  })
  .strict();
export type CyberLaunchOperationAction = z.infer<typeof CyberLaunchOperationActionSchema>;

export const CyberCancelOperationActionSchema = z
  .object({
    type: z.literal("cancelCyberOperation"),
    actorId: CountryIdSchema,
    operationId: z.string().min(1),
  })
  .strict();
export type CyberCancelOperationAction = z.infer<typeof CyberCancelOperationActionSchema>;

export const CyberActionSchema = z.discriminatedUnion("type", [
  CyberSetPostureActionSchema,
  CyberLaunchOperationActionSchema,
  CyberCancelOperationActionSchema,
]);
export type CyberAction = z.infer<typeof CyberActionSchema>;
