import { z } from "zod";
import { IdeologyVectorSchema } from "./politicsLaws";

const finiteNumber = z.number().finite();
const index = finiteNumber.min(0).max(100);

export const MINISTRY_IDS = [
  "finance",
  "central_bank",
  "industry_trade",
  "infra_social",
  "security_defense",
] as const;

export const MinistryIdSchema = z.enum(MINISTRY_IDS);

export type MinistryId = z.infer<typeof MinistryIdSchema>;

export const MinisterSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    ministry: MinistryIdSchema,
    competence: index,
    integrity: index,
    ideology: IdeologyVectorSchema,
  })
  .strict();

export type Minister = z.infer<typeof MinisterSchema>;

/** Cartera asignada: ministro, mandato, delegación y última actuación. */
export const MinisterMandateSchema = z
  .object({
    minister: MinisterSchema,
    mandate: z.string().min(1),
    delegated: z.boolean().default(false),
    /** Tick de la última acción del ministro; -1 si aún no ha actuado. */
    lastActionTick: z.number().int().min(-1).default(-1),
  })
  .strict();

export type MinisterMandate = z.infer<typeof MinisterMandateSchema>;

/** Estado de las cinco carteras; una cartera ausente está vacante. */
export const CabinetStateSchema = z
  .object({
    finance: MinisterMandateSchema.optional(),
    central_bank: MinisterMandateSchema.optional(),
    industry_trade: MinisterMandateSchema.optional(),
    infra_social: MinisterMandateSchema.optional(),
    security_defense: MinisterMandateSchema.optional(),
  })
  .strict()
  .superRefine((cabinet, ctx) => {
    for (const [ministry, mandate] of Object.entries(cabinet)) {
      if (mandate !== undefined && mandate.minister.ministry !== ministry) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `La cartera "${ministry}" no coincide con el ministerio del ministro "${mandate.minister.ministry}"`,
          path: [ministry, "minister", "ministry"],
        });
      }
    }
  });

export type CabinetState = z.infer<typeof CabinetStateSchema>;
