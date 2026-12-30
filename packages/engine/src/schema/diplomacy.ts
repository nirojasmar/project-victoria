import { z } from "zod";
import { StrategicResourceIdSchema } from "./uniqueMegaprojects";

const finiteNumber = z.number().finite();
const ISO3_PATTERN = /^[A-Z]{3}$/;
const CountryIdSchema = z.string().regex(ISO3_PATTERN);

export const DIPLOMATIC_STATUSES = [
  "neutral",
  "economic_alliance",
  "defense_pact",
  "embargoed",
  "rival",
] as const;
export const DiplomaticStatusSchema = z.enum(DIPLOMATIC_STATUSES);
export type DiplomaticStatus = z.infer<typeof DiplomaticStatusSchema>;

export const DIPLOMATIC_MISSIONS = ["improve", "deteriorate"] as const;
export const DiplomaticMissionSchema = z.enum(DIPLOMATIC_MISSIONS);
export type DiplomaticMission = z.infer<typeof DiplomaticMissionSchema>;

export const ALLIANCE_TYPES = ["economic_alliance", "defense_pact"] as const;
export const AllianceTypeSchema = z.enum(ALLIANCE_TYPES);
export type AllianceType = z.infer<typeof AllianceTypeSchema>;

export const BilateralRelationSchema = z
  .object({
    countryA: CountryIdSchema,
    countryB: CountryIdSchema,
    score: finiteNumber.min(-100).max(100),
    trust: finiteNumber.min(0).max(100),
    status: DiplomaticStatusSchema,
    overlordId: CountryIdSchema.optional(),
    activeMission: DiplomaticMissionSchema.optional(),
    embargoedBy: z.array(CountryIdSchema).optional(),
    lastUpdatedTick: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((relation, ctx) => {
    if (!(relation.countryA < relation.countryB)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El par bilateral debe estar en orden canónico countryA < countryB",
        path: ["countryA"],
      });
    }
    if (
      relation.overlordId !== undefined &&
      relation.overlordId !== relation.countryA &&
      relation.overlordId !== relation.countryB
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El país soberano debe ser uno de los dos países del par bilateral",
        path: ["overlordId"],
      });
    }
  });
export type BilateralRelation = z.infer<typeof BilateralRelationSchema>;

export const WorldDiplomacyStateSchema = z
  .object({
    relations: z.record(z.string().min(1), BilateralRelationSchema),
    overlordsByVassal: z.record(CountryIdSchema, CountryIdSchema),
    lastAiReviewTickByCountry: z.record(CountryIdSchema, z.number().int()),
  })
  .strict()
  .superRefine((state, ctx) => {
    for (const [pairKey, relation] of Object.entries(state.relations)) {
      if (pairKey !== `${relation.countryA}:${relation.countryB}`) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `La clave "${pairKey}" no coincide con el par canónico de la relación`,
          path: ["relations", pairKey],
        });
      }
    }
  });
export type WorldDiplomacyState = z.infer<typeof WorldDiplomacyStateSchema>;

const SetDiplomaticMissionActionSchema = z
  .object({
    type: z.literal("setDiplomaticMission"),
    actorId: CountryIdSchema,
    targetId: CountryIdSchema,
    mission: DiplomaticMissionSchema.nullable(),
  })
  .strict();

const ProposeResourceAgreementActionSchema = z
  .object({
    type: z.literal("proposeResourceAgreement"),
    actorId: CountryIdSchema,
    supplierId: CountryIdSchema,
    buyerId: CountryIdSchema,
    resourceId: StrategicResourceIdSchema,
    volume: finiteNumber.positive(),
    durationWeeks: z.number().int().positive(),
    pricePremium: finiteNumber.min(-0.5).max(1),
  })
  .strict()
  .superRefine((action, ctx) => {
    if (action.supplierId === action.buyerId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El comprador y el proveedor deben ser países distintos",
        path: ["buyerId"],
      });
    }
    if (action.actorId !== action.supplierId && action.actorId !== action.buyerId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El actor debe ser el comprador o el proveedor del acuerdo",
        path: ["actorId"],
      });
    }
  });

const ProposeAllianceActionSchema = z
  .object({
    type: z.literal("proposeAlliance"),
    actorId: CountryIdSchema,
    targetId: CountryIdSchema,
    allianceType: AllianceTypeSchema,
  })
  .strict()
  .refine((action) => action.actorId !== action.targetId, {
    message: "Un país no puede proponerse una alianza a sí mismo",
    path: ["targetId"],
  });

const ImposeEmbargoActionSchema = z
  .object({
    type: z.literal("imposeEmbargo"),
    actorId: CountryIdSchema,
    targetId: CountryIdSchema,
  })
  .strict()
  .refine((action) => action.actorId !== action.targetId, {
    message: "Un país no puede embargarse a sí mismo",
    path: ["targetId"],
  });

const LiftEmbargoActionSchema = z
  .object({
    type: z.literal("liftEmbargo"),
    actorId: CountryIdSchema,
    targetId: CountryIdSchema,
  })
  .strict()
  .refine((action) => action.actorId !== action.targetId, {
    message: "Un país no puede retirar un embargo contra sí mismo",
    path: ["targetId"],
  });

const RequestIndependenceActionSchema = z
  .object({
    type: z.literal("requestIndependence"),
    vassalId: CountryIdSchema,
    overlordId: CountryIdSchema,
  })
  .strict()
  .refine((action) => action.vassalId !== action.overlordId, {
    message: "Un país no puede pedirse independencia a sí mismo",
    path: ["overlordId"],
  });

export const DiplomaticActionSchema = z.discriminatedUnion("type", [
  SetDiplomaticMissionActionSchema,
  ProposeResourceAgreementActionSchema,
  ProposeAllianceActionSchema,
  ImposeEmbargoActionSchema,
  LiftEmbargoActionSchema,
  RequestIndependenceActionSchema,
]);
export type DiplomaticAction = z.infer<typeof DiplomaticActionSchema>;
