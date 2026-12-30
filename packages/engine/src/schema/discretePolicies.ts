import { z } from "zod";

const finiteNumber = z.number().finite();

/** Carga tributaria discreta (5 niveles). */
export const TAX_LEVELS = ["minimal", "low", "standard", "high", "extreme"] as const;
export const TaxLevelSchema = z.enum(TAX_LEVELS);
export type TaxLevel = z.infer<typeof TaxLevelSchema>;

/** Postura monetaria discreta (5 niveles). */
export const MONETARY_STANCES = [
  "aggressive_stimulus",
  "expansive",
  "neutral",
  "restrictive",
  "anti_inflation_shock",
] as const;
export const MonetaryStanceSchema = z.enum(MONETARY_STANCES);
export type MonetaryStance = z.infer<typeof MonetaryStanceSchema>;

/** Postura comercial discreta (4 niveles). */
export const TRADE_STANCES = [
  "free_trade",
  "selective_openness",
  "protectionism",
  "autarky",
] as const;
export const TradeStanceSchema = z.enum(TRADE_STANCES);
export type TradeStance = z.infer<typeof TradeStanceSchema>;

/** Bloques presupuestarios de Capa 1. */
export const BUDGET_BLOCK_IDS = [
  "infrastructure",
  "welfare",
  "educationScience",
  "securityJustice",
  "defense",
] as const;
export const BudgetBlockIdSchema = z.enum(BUDGET_BLOCK_IDS);
export type BudgetBlockId = z.infer<typeof BudgetBlockIdSchema>;

/** Niveles de esfuerzo fiscal por bloque (4 niveles). */
export const BUDGET_LEVELS = ["austerity", "maintenance", "expansion", "national_priority"] as const;
export const BudgetLevelSchema = z.enum(BUDGET_LEVELS);
export type BudgetLevel = z.infer<typeof BudgetLevelSchema>;

export const BudgetLevelsSchema = z
  .object({
    infrastructure: BudgetLevelSchema,
    welfare: BudgetLevelSchema,
    educationScience: BudgetLevelSchema,
    securityJustice: BudgetLevelSchema,
    defense: BudgetLevelSchema,
  })
  .strict();
export type BudgetLevels = z.infer<typeof BudgetLevelsSchema>;

export const BudgetLevelsPatchSchema = z
  .object({
    infrastructure: BudgetLevelSchema.optional(),
    welfare: BudgetLevelSchema.optional(),
    educationScience: BudgetLevelSchema.optional(),
    securityJustice: BudgetLevelSchema.optional(),
    defense: BudgetLevelSchema.optional(),
  })
  .strict();
export type BudgetLevelsPatch = z.infer<typeof BudgetLevelsPatchSchema>;

/** Palancas discretas: 3 ejecutivas + 5 bloques presupuestarios. */
export const DISCRETE_POLICY_LEVER_IDS = [
  "taxLevel",
  "monetaryStance",
  "tradeStance",
  "infrastructure",
  "welfare",
  "educationScience",
  "securityJustice",
  "defense",
] as const;
export const DiscretePolicyLeverIdSchema = z.enum(DISCRETE_POLICY_LEVER_IDS);
export type DiscretePolicyLeverId = z.infer<typeof DiscretePolicyLeverIdSchema>;

/**
 * Ticks de expiración del cooldown por palanca (`tick >= valor` vuelve a estar
 * disponible). 0 significa sin cooldown activo.
 */
export const DiscretePolicyCooldownsSchema = z
  .object({
    taxLevel: z.number().int().nonnegative().default(0),
    monetaryStance: z.number().int().nonnegative().default(0),
    tradeStance: z.number().int().nonnegative().default(0),
    infrastructure: z.number().int().nonnegative().default(0),
    welfare: z.number().int().nonnegative().default(0),
    educationScience: z.number().int().nonnegative().default(0),
    securityJustice: z.number().int().nonnegative().default(0),
    defense: z.number().int().nonnegative().default(0),
  })
  .strict();
export type DiscretePolicyCooldowns = z.infer<typeof DiscretePolicyCooldownsSchema>;

/** Estado persistente de las palancas discretas de un país. */
export const DiscretePoliciesStateSchema = z
  .object({
    taxLevel: TaxLevelSchema,
    monetaryStance: MonetaryStanceSchema,
    tradeStance: TradeStanceSchema,
    budgetLevels: BudgetLevelsSchema,
    cooldowns: DiscretePolicyCooldownsSchema.default({
      taxLevel: 0,
      monetaryStance: 0,
      tradeStance: 0,
      infrastructure: 0,
      welfare: 0,
      educationScience: 0,
      securityJustice: 0,
      defense: 0,
    }),
    lastTaxChangeDelta: finiteNumber.default(0),
    stabilizationPlanActive: z.boolean().optional(),
    stabilizationCivilWar: z.boolean().optional(),
  })
  .strict();
export type DiscretePoliciesState = z.infer<typeof DiscretePoliciesStateSchema>;

/** Cambio parcial de palancas discretas solicitado por jugador o IA. */
export const DiscretePolicyPatchSchema = z
  .object({
    taxLevel: TaxLevelSchema.optional(),
    monetaryStance: MonetaryStanceSchema.optional(),
    tradeStance: TradeStanceSchema.optional(),
    budgetLevels: BudgetLevelsPatchSchema.optional(),
  })
  .strict();
export type DiscretePolicyPatch = z.infer<typeof DiscretePolicyPatchSchema>;
