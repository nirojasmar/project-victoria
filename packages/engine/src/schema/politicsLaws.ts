import { z } from "zod";
import { StructuralModifierEffectsSchema } from "./journal";

/** Tolerancia al comprobar que las participaciones de escaños suman 1.0. */
const SEAT_SHARE_SUM_TOLERANCE = 1e-4;

const finiteNumber = z.number().finite();
const share = finiteNumber.min(0).max(1);
const index = finiteNumber.min(0).max(100);
const signedUnit = finiteNumber.min(-1).max(1);

export const RegimeTypeSchema = z.enum(["democracy", "hybrid", "autocracy"]);

export type RegimeType = z.infer<typeof RegimeTypeSchema>;

/** Posición ideológica en dos ejes, ambos en [-1, 1]. */
export const IdeologyVectorSchema = z
  .object({
    economic: signedUnit,
    institutional: signedUnit,
  })
  .strict();

export type IdeologyVector = z.infer<typeof IdeologyVectorSchema>;

export const PoliticalFactionSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    ideology: IdeologyVectorSchema,
    lowerSeatsShare: share,
    upperSeatsShare: share,
    loyalty: index,
    inCoalition: z.boolean(),
  })
  .strict();

export type PoliticalFaction = z.infer<typeof PoliticalFactionSchema>;

/**
 * Facciones de un país. Si hay alguna, los IDs no se repiten y cada cámara
 * reparte exactamente 1.0 de escaños (tolerancia 1e-4).
 */
export const PoliticalFactionsSchema = z
  .array(PoliticalFactionSchema)
  .superRefine((factions, ctx) => {
    if (factions.length === 0) return;

    const seen = new Set<string>();
    let lowerSum = 0;
    let upperSum = 0;
    factions.forEach((faction, position) => {
      if (seen.has(faction.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ID de facción "${faction.id}" está duplicado`,
          path: [position, "id"],
        });
      }
      seen.add(faction.id);
      lowerSum += faction.lowerSeatsShare;
      upperSum += faction.upperSeatsShare;
    });

    if (Math.abs(lowerSum - 1) > SEAT_SHARE_SUM_TOLERANCE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Las participaciones de Cámara Baja deben sumar 1.0 (tolerancia 1e-4)",
        path: ["lowerSeatsShare"],
      });
    }
    if (Math.abs(upperSum - 1) > SEAT_SHARE_SUM_TOLERANCE) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Las participaciones de Cámara Alta deben sumar 1.0 (tolerancia 1e-4)",
        path: ["upperSeatsShare"],
      });
    }
  })
  .default([]);

export const ReformCategoryIdSchema = z.enum([
  "education",
  "health",
  "labor",
  "tax_system",
  "trade_regime",
  "security_justice",
]);

export type ReformCategoryId = z.infer<typeof ReformCategoryIdSchema>;

export const ReformStageSchema = z.enum([
  "study",
  "debate",
  "lower_chamber",
  "upper_chamber",
]);

export type ReformStage = z.infer<typeof ReformStageSchema>;

/** Ley estructural macro data-driven con sus efectos permanentes. */
export const ReformLawSchema = z
  .object({
    id: z.string().min(1),
    category: ReformCategoryIdSchema,
    name: z.string().min(1),
    description: z.string().min(1),
    ideologyTarget: IdeologyVectorSchema,
    effects: StructuralModifierEffectsSchema,
    baseWeeksPerStage: z.number().int().positive(),
  })
  .strict();

export type ReformLaw = z.infer<typeof ReformLawSchema>;

/** Ley vigente por categoría (selección parcial de IDs de ley). */
export const ReformLawSelectionSchema = z
  .object({
    education: z.string().min(1).optional(),
    health: z.string().min(1).optional(),
    labor: z.string().min(1).optional(),
    tax_system: z.string().min(1).optional(),
    trade_regime: z.string().min(1).optional(),
    security_justice: z.string().min(1).optional(),
  })
  .strict()
  .default({});

export type ReformLawSelection = z.infer<typeof ReformLawSelectionSchema>;

/** Proyecto de ley en tramitación (máximo uno activo por país). */
export const ActiveBillSchema = z
  .object({
    lawId: z.string().min(1),
    category: ReformCategoryIdSchema,
    stage: ReformStageSchema,
    weeksInStage: z.number().int().nonnegative().default(0),
    supportBonus: finiteNumber.default(0),
    concessionsApplied: z.array(z.string().min(1)).default([]),
    bribeCount: z.number().int().nonnegative().default(0),
    scandalRisk: share.default(0),
  })
  .strict();

export type ActiveBill = z.infer<typeof ActiveBillSchema>;

/** Estado parlamentario persistente de un país. */
export const ParliamentStateSchema = z
  .object({
    regimeType: RegimeTypeSchema,
    hasUpperChamber: z.boolean(),
    electionIntervalWeeks: z.number().int().nonnegative(),
    weeksUntilElection: z.number().int().nonnegative(),
    factions: PoliticalFactionsSchema,
    activeLaws: ReformLawSelectionSchema,
  })
  .strict();

export type ParliamentState = z.infer<typeof ParliamentStateSchema>;
