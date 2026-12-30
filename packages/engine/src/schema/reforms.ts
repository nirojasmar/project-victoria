import { z } from "zod";
import { BudgetBlockIdSchema, BudgetLevelSchema, TaxLevelSchema } from "./discretePolicies";
import { JournalConditionOperatorSchema, StructuralModifierEffectsSchema } from "./journal";
import { IdeologyVectorSchema, RegimeTypeSchema } from "./politicsLaws";

export {
  IdeologyVectorSchema,
  RegimeTypeSchema,
  type IdeologyVector,
  type RegimeType,
} from "./politicsLaws";

const finiteNumber = z.number().finite();
const share = finiteNumber.min(0).max(1);
const index = finiteNumber.min(0).max(100);

/** Tolerancia al comprobar que los escaños de partidos suman 1.0. */
const SEAT_SHARE_SUM_TOLERANCE = 1e-4;

/** Partido o facción política con peso legislativo y afinidad con el gobierno. */
export const PartySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    ideology: IdeologyVectorSchema,
    seatShare: share,
    affinity: index,
    inGovernment: z.boolean(),
    disallowedBudgetAusterity: z.array(BudgetBlockIdSchema).optional(),
    disallowedTaxLevels: z.array(TaxLevelSchema).optional(),
  })
  .strict();
export type Party = z.infer<typeof PartySchema>;

/**
 * Partidos de un país. Si hay alguno exige entre 3 y 5, IDs únicos y
 * `seatShare` que suma 1.0 (tolerancia 1e-4).
 */
export const PartiesListSchema = z.array(PartySchema).superRefine((parties, ctx) => {
  if (parties.length === 0) return;

  if (parties.length < 3 || parties.length > 5) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Debe haber entre 3 y 5 partidos (recibidos ${parties.length})`,
      path: ["parties"],
    });
  }

  const seen = new Set<string>();
  let seatSum = 0;
  parties.forEach((party, position) => {
    if (seen.has(party.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `El ID de partido "${party.id}" está duplicado`,
        path: [position, "id"],
      });
    }
    seen.add(party.id);
    seatSum += party.seatShare;
  });

  if (Math.abs(seatSum - 1) > SEAT_SHARE_SUM_TOLERANCE) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Los seatShare de los partidos deben sumar 1.0 (tolerancia 1e-4)",
      path: ["seatShare"],
    });
  }
});
export type PartiesList = z.infer<typeof PartiesListSchema>;

/** Promesa de mandato de campaña con objetivo verificable a 4 años. */
export const MandatePromiseSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    metric: z.string().min(1).optional(),
    operator: JournalConditionOperatorSchema.optional(),
    threshold: finiteNumber.optional(),
    requiredLawId: z.string().min(1).optional(),
    requiredBudgetBlock: BudgetBlockIdSchema.optional(),
    requiredBudgetMinLevel: BudgetLevelSchema.optional(),
    deadlineTick: z.number().int().nonnegative(),
    status: z.enum(["active", "fulfilled", "broken"]).default("active"),
  })
  .strict();
export type MandatePromise = z.infer<typeof MandatePromiseSchema>;

/** Las 6 categorías de Reforma Macro de Capa 1. */
export const MACRO_REFORM_CATEGORIES = [
  "tax_structure",
  "labor_regime",
  "monetary_institution",
  "energy_doctrine",
  "security_rule_of_law",
  "market_framework",
] as const;
export const MacroReformCategorySchema = z.enum(MACRO_REFORM_CATEGORIES);
export type MacroReformCategory = z.infer<typeof MacroReformCategorySchema>;

/** Fases del trámite de una Reforma Macro (máximo una activa por país). */
export const MACRO_REFORM_PHASES = ["study", "debate", "vote"] as const;
export const MacroReformPhaseSchema = z.enum(MACRO_REFORM_PHASES);
export type MacroReformPhase = z.infer<typeof MacroReformPhaseSchema>;

/** Ley estructural de Reforma Macro data-driven. */
export const MacroReformLawSchema = z
  .object({
    id: z.string().min(1),
    category: MacroReformCategorySchema,
    name: z.string().min(1),
    description: z.string().min(1),
    ideologyTarget: IdeologyVectorSchema,
    effects: StructuralModifierEffectsSchema,
    baseStudyWeeks: z.number().int().positive(),
    baseDebateWeeks: z.number().int().positive(),
    requiresSupermajority: z.boolean().default(false),
    locksMonetaryStance: z.boolean().default(false),
    unlocksNuclearMegaprojects: z.boolean().default(false),
    autocraticDriftDelta: finiteNumber.default(0),
    privateDevSpeedMultiplier: finiteNumber.positive().default(1),
    megaprojectCostMultiplier: finiteNumber.positive().default(1),
  })
  .strict();
export type MacroReformLaw = z.infer<typeof MacroReformLawSchema>;

/** Ley vigente por cada una de las 6 categorías de Reforma Macro. */
export const EnactedLawsSchema = z
  .object({
    tax_structure: z.string().min(1),
    labor_regime: z.string().min(1),
    monetary_institution: z.string().min(1),
    energy_doctrine: z.string().min(1),
    security_rule_of_law: z.string().min(1),
    market_framework: z.string().min(1),
  })
  .strict();
export type EnactedLaws = z.infer<typeof EnactedLawsSchema>;

/** Leyes vigentes por defecto: IDs reales del catálogo `reforms.json`. */
export const DEFAULT_ENACTED_LAWS: Readonly<EnactedLaws> = {
  tax_structure: "tax_mixed_balanced",
  labor_regime: "labor_standard_protection",
  monetary_institution: "monetary_dual_mandate",
  energy_doctrine: "energy_mixed_transition",
  security_rule_of_law: "security_integral",
  market_framework: "market_mixed_economy",
};

/** Concesión política ofrecida durante el debate de una Reforma Macro. */
export const ActiveReformConcessionSchema = z
  .object({
    partyId: z.string().min(1),
    description: z.string().min(1),
    voteBonus: finiteNumber,
    budgetBlock: BudgetBlockIdSchema.optional(),
    minBudgetLevel: BudgetLevelSchema.optional(),
    expiresTick: z.number().int().nonnegative(),
  })
  .strict();
export type ActiveReformConcession = z.infer<typeof ActiveReformConcessionSchema>;

/** Reforma Macro actualmente en trámite en un país. */
export const ActiveReformSchema = z
  .object({
    lawId: z.string().min(1),
    category: MacroReformCategorySchema,
    phase: MacroReformPhaseSchema,
    weeksInPhase: z.number().int().nonnegative(),
    targetPhaseWeeks: z.number().int().positive(),
    supportBonus: finiteNumber.default(0),
    concessions: z.array(ActiveReformConcessionSchema).default([]),
    bribeCount: z.number().int().nonnegative().default(0),
    scandalRisk: share.default(0),
  })
  .strict();
export type ActiveReform = z.infer<typeof ActiveReformSchema>;

/** Estado político v2 de un país (partidos, promesas, reformas, deriva). */
export const PoliticsV2StateSchema = z
  .object({
    regimeType: RegimeTypeSchema,
    parties: PartiesListSchema,
    mandatePromises: z.array(MandatePromiseSchema).default([]),
    enactedLaws: EnactedLawsSchema,
    activeReform: ActiveReformSchema.optional(),
    electionIntervalWeeks: z.number().int().positive().default(192),
    weeksUntilElection: z.number().int().nonnegative(),
    autocraticDrift: index.default(0),
    civilWarCountdownWeeks: z.number().int().nonnegative().optional(),
    civilWarActive: z.boolean().default(false),
    recentScandals: z.number().int().nonnegative().default(0),
    gdpPerCapitaAtTermStart: finiteNumber.positive().optional(),
  })
  .strict();
export type PoliticsV2State = z.infer<typeof PoliticsV2StateSchema>;
