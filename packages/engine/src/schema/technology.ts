import { z } from "zod";
import { BudgetBlockIdSchema, BudgetLevelSchema } from "./discretePolicies";
import { MegaprojectIdSchema, RegionTraitSchema } from "./regions";
import { StrategicResourceIdSchema } from "./uniqueMegaprojects";

const finiteNumber = z.number().finite();

export const TECH_BRANCHES = ["economy_industry", "society_state", "cyber_defense"] as const;
export const TechBranchSchema = z.enum(TECH_BRANCHES);
export type TechBranch = z.infer<typeof TechBranchSchema>;

export const TECH_NODE_TYPES = ["milestone", "emergent"] as const;
export const TechNodeTypeSchema = z.enum(TECH_NODE_TYPES);
export type TechNodeType = z.infer<typeof TechNodeTypeSchema>;

export const TECH_ERAS = [1, 2] as const;
export const TechEraSchema = z.union([z.literal(1), z.literal(2)]);
export type TechEra = z.infer<typeof TechEraSchema>;

/** Operaciones cibernéticas desbloqueables por tecnología (alineado con Ola 4). */
export const CYBER_OP_IDS = [
  "tech_espionage",
  "infra_sabotage",
  "political_destabilization",
] as const;
export const CyberOpIdSchema = z.enum(CYBER_OP_IDS);
export type CyberOpId = z.infer<typeof CyberOpIdSchema>;

export const STRATEGIC_RESOURCE_CONDITIONS = ["surplus", "deficit", "present"] as const;
export const StrategicResourceConditionSchema = z.enum(STRATEGIC_RESOURCE_CONDITIONS);
export type StrategicResourceCondition = z.infer<typeof StrategicResourceConditionSchema>;

export const TechDrawWeightSchema = z.union([
  z
    .object({
      regionTrait: RegionTraitSchema,
      multiplier: finiteNumber.positive(),
    })
    .strict(),
  z
    .object({
      lawId: z.string().min(1),
      multiplier: finiteNumber.positive(),
    })
    .strict(),
  z
    .object({
      strategicResource: StrategicResourceIdSchema,
      condition: StrategicResourceConditionSchema,
      multiplier: finiteNumber.positive(),
    })
    .strict(),
  z
    .object({
      budgetBlock: BudgetBlockIdSchema,
      minBudgetLevel: BudgetLevelSchema,
      multiplier: finiteNumber.positive(),
    })
    .strict(),
]);
export type TechDrawWeight = z.infer<typeof TechDrawWeightSchema>;

/** Efectos pasivos puntuales: toda tecnología debe desbloquear valor concreto además de esto. */
export const TechPassiveEffectsSchema = z
  .object({
    scienceRateMultiplier: finiteNumber.positive().optional(),
    gdpGrowthAnnual: finiteNumber.optional(),
    cyberCapacityBonus: finiteNumber.nonnegative().optional(),
    energyEfficiency: finiteNumber.positive().optional(),
    megaprojectSpeedBonus: finiteNumber.nonnegative().optional(),
  })
  .strict()
  .refine((effects) => Object.values(effects).some((value) => value !== undefined), {
    message: "passiveEffects debe declarar al menos un efecto",
  });
export type TechPassiveEffects = z.infer<typeof TechPassiveEffectsSchema>;

export const TechDefinitionSchema = z
  .object({
    id: z
      .string()
      .regex(/^tech_e[12]_[a-z0-9_]+$/, "El ID debe seguir el formato tech_e<era>_<slug>"),
    name: z.string().min(1),
    description: z.string().min(1),
    branch: TechBranchSchema,
    nodeType: TechNodeTypeSchema,
    era: TechEraSchema,
    researchCost: finiteNumber.positive(),
    prerequisites: z.array(z.string().min(1)),
    baseDrawWeight: finiteNumber.positive(),
    drawWeights: z.array(TechDrawWeightSchema),
    unlocksLawIds: z.array(z.string().min(1)),
    unlocksUniqueMegaprojectIds: z.array(z.string().min(1)),
    unlocksProjectUpgrades: z.array(MegaprojectIdSchema),
    unlocksCyberOps: z.array(CyberOpIdSchema),
    triggersEventId: z.string().min(1).optional(),
    passiveEffects: TechPassiveEffectsSchema.optional(),
  })
  .strict()
  .superRefine((technology, ctx) => {
    if (!technology.id.startsWith(`tech_e${technology.era}_`)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `El ID "${technology.id}" no coincide con la era ${technology.era}`,
        path: ["id"],
      });
    }
  });
export type TechDefinition = z.infer<typeof TechDefinitionSchema>;

/**
 * Valida estructura del catálogo: IDs únicos, prerrequisitos existentes,
 * prerrequisitos de era no superior y ausencia de ciclos (DAG por DFS).
 */
export function validateTechCatalog(catalog: readonly TechDefinition[]): string[] {
  const errors: string[] = [];
  const byId = new Map<string, TechDefinition>();
  for (const technology of catalog) {
    if (byId.has(technology.id)) {
      errors.push(`ID de tecnología duplicado: "${technology.id}"`);
    } else {
      byId.set(technology.id, technology);
    }
  }

  for (const technology of catalog) {
    for (const prerequisiteId of technology.prerequisites) {
      const prerequisite = byId.get(prerequisiteId);
      if (prerequisite === undefined) {
        errors.push(
          `${technology.id}: el prerrequisito "${prerequisiteId}" no existe en el catálogo`,
        );
        continue;
      }
      if (prerequisite.era > technology.era) {
        errors.push(
          `${technology.id}: el prerrequisito "${prerequisiteId}" es de Era ${prerequisite.era} y supera la Era ${technology.era}`,
        );
      }
    }
  }

  const visitState = new Map<string, 1 | 2>();
  const visit = (id: string, path: string[]): void => {
    const state = visitState.get(id);
    if (state === 1) {
      errors.push(`Ciclo detectado en prerrequisitos tecnológicos: ${[...path, id].join(" -> ")}`);
      return;
    }
    if (state === 2) return;
    visitState.set(id, 1);
    const technology = byId.get(id);
    if (technology !== undefined) {
      for (const prerequisiteId of technology.prerequisites) {
        if (byId.has(prerequisiteId)) visit(prerequisiteId, [...path, id]);
      }
    }
    visitState.set(id, 2);
  };

  for (const id of byId.keys()) {
    if (visitState.get(id) === undefined) visit(id, []);
  }

  return errors;
}

export const TechCatalogSchema = z
  .array(TechDefinitionSchema)
  .superRefine((catalog, ctx) => {
    for (const message of validateTechCatalog(catalog)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }
  });
export type TechCatalog = z.infer<typeof TechCatalogSchema>;

export interface TechReferenceCatalogs {
  readonly lawIds: ReadonlyArray<string> | ReadonlySet<string>;
  readonly uniqueMegaprojectIds: ReadonlyArray<string> | ReadonlySet<string>;
  readonly megaprojectIds: ReadonlyArray<string> | ReadonlySet<string>;
  readonly eventIds: ReadonlyArray<string> | ReadonlySet<string>;
}

function toIdSet(ids: ReadonlyArray<string> | ReadonlySet<string>): ReadonlySet<string> {
  return ids instanceof Set ? ids : new Set(ids);
}

/** Verifica que todos los desbloqueos referencien catálogos reales. Vacío = válido. */
export function validateTechReferences(
  catalog: readonly TechDefinition[],
  references: TechReferenceCatalogs,
): string[] {
  const lawIds = toIdSet(references.lawIds);
  const uniqueMegaprojectIds = toIdSet(references.uniqueMegaprojectIds);
  const megaprojectIds = toIdSet(references.megaprojectIds);
  const eventIds = toIdSet(references.eventIds);
  const cyberOps = new Set<string>(CYBER_OP_IDS);
  const errors: string[] = [];

  for (const technology of catalog) {
    for (const lawId of technology.unlocksLawIds) {
      if (!lawIds.has(lawId)) {
        errors.push(`${technology.id}: la ley "${lawId}" no existe en reforms.json`);
      }
    }
    for (const projectId of technology.unlocksUniqueMegaprojectIds) {
      if (!uniqueMegaprojectIds.has(projectId)) {
        errors.push(
          `${technology.id}: la obra única "${projectId}" no existe en unique_megaprojects.json`,
        );
      }
    }
    for (const megaprojectId of technology.unlocksProjectUpgrades) {
      if (!megaprojectIds.has(megaprojectId)) {
        errors.push(
          `${technology.id}: el megaproyecto "${megaprojectId}" no existe en megaprojects.json`,
        );
      }
    }
    for (const cyberOp of technology.unlocksCyberOps) {
      if (!cyberOps.has(cyberOp)) {
        errors.push(`${technology.id}: la operación cibernética "${cyberOp}" no existe`);
      }
    }
    if (technology.triggersEventId !== undefined && !eventIds.has(technology.triggersEventId)) {
      errors.push(
        `${technology.id}: el evento "${technology.triggersEventId}" no existe en dynamic_events.json`,
      );
    }
  }

  return errors;
}

export const ActiveTechResearchSchema = z
  .object({
    techId: z.string().min(1),
    progressPoints: finiteNumber.nonnegative(),
  })
  .strict();
export type ActiveTechResearch = z.infer<typeof ActiveTechResearchSchema>;

const activeResearchByBranchShape = {
  economy_industry: ActiveTechResearchSchema.nullable(),
  society_state: ActiveTechResearchSchema.nullable(),
  cyber_defense: ActiveTechResearchSchema.nullable(),
} as const;

const offeredChoicesByBranchShape = {
  economy_industry: z.array(z.string().min(1)),
  society_state: z.array(z.string().min(1)),
  cyber_defense: z.array(z.string().min(1)),
} as const;

export const CountryTechnologyStateSchema = z
  .object({
    currentEra: TechEraSchema,
    unlockedTechIds: z.array(z.string().min(1)),
    activeResearchByBranch: z.object(activeResearchByBranchShape).strict(),
    offeredChoicesByBranch: z.object(offeredChoicesByBranchShape).strict(),
    sciencePointsPerWeek: finiteNumber.nonnegative(),
    espionageBonusByTechId: z.record(z.string(), finiteNumber).optional(),
  })
  .strict();
export type CountryTechnologyState = z.infer<typeof CountryTechnologyStateSchema>;
