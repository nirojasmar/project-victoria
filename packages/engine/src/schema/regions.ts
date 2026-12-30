import { z } from "zod";
import { BudgetLevelSchema } from "./discretePolicies";

const finiteNumber = z.number().finite();
const share = finiteNumber.min(0).max(1);
const index = finiteNumber.min(0).max(100);

/** Tolerancia al comprobar que los pesos de población suman 1.0. */
const POPULATION_WEIGHT_SUM_TOLERANCE = 1e-4;

export const REGION_TRAITS = [
  "deep_water_port",
  "energy_basin",
  "university_hub",
  "border_corridor",
  "conflict_zone",
  "industrial_heartland",
  "agricultural_belt",
  "financial_center",
] as const;
export const RegionTraitSchema = z.enum(REGION_TRAITS);
export type RegionTrait = z.infer<typeof RegionTraitSchema>;

export const RegionTierSchema = z.number().int().min(1).max(5);
export type RegionTier = z.infer<typeof RegionTierSchema>;

/** Slots de megaproyecto disponibles por tier urbano. */
export const REGION_TIER_SLOTS = {
  1: 2,
  2: 3,
  3: 4,
  4: 5,
  5: 5,
} as const satisfies Record<RegionTier, number>;

export const MEGAPROJECT_PHASES = [
  "phase_1_licensing",
  "phase_2_construction",
  "phase_3_commissioning",
  "completed",
] as const;
export const MegaprojectPhaseSchema = z.enum(MEGAPROJECT_PHASES);
export type MegaprojectPhase = z.infer<typeof MegaprojectPhaseSchema>;

export const MEGAPROJECT_IDS = [
  "rail_corridor",
  "megaport_hub",
  "strategic_power_plant",
  "tech_university_hub",
  "special_economic_zone",
  "hospital_urban_complex",
  "territorial_control_center",
  "digital_state_platform",
] as const;
export const MegaprojectIdSchema = z.enum(MEGAPROJECT_IDS);
export type MegaprojectId = z.infer<typeof MegaprojectIdSchema>;

export const MegaprojectVariantSchema = z.enum(["standard", "nuclear", "renewable"]);
export type MegaprojectVariant = z.infer<typeof MegaprojectVariantSchema>;

export const MEGAPROJECT_KINDS = ["regional_project", "unique_megaproject"] as const;
export const MegaprojectKindSchema = z.enum(MEGAPROJECT_KINDS);
export type MegaprojectKind = z.infer<typeof MegaprojectKindSchema>;

/**
 * Efectos permanentes al completar un megaproyecto: deltas absolutos en las
 * unidades de cada métrica (puntos de índice o decimales anuales). Todos
 * opcionales; solo se aplican los declarados.
 */
export const MegaprojectEffectsSchema = z
  .object({
    transport: finiteNumber.optional(),
    energy: finiteNumber.optional(),
    telecom: finiteNumber.optional(),
    securityIndex: finiteNumber.optional(),
    stability: finiteNumber.optional(),
    governmentApproval: finiteNumber.optional(),
    investmentClimate: finiteNumber.optional(),
    gdpGrowthAnnual: finiteNumber.optional(),
    inflationAnnual: finiteNumber.optional(),
    taxCollection: finiteNumber.optional(),
    exportCapacity: finiteNumber.optional(),
    internalConflictSeverity: finiteNumber.optional(),
    regionalOrder: finiteNumber.optional(),
    privateDevelopment: finiteNumber.optional(),
    tierProgress: finiteNumber.optional(),
  })
  .strict();
export type MegaprojectEffects = z.infer<typeof MegaprojectEffectsSchema>;

/** Definición data-driven de un megaproyecto (catálogo `megaprojects.json`). */
export const MegaprojectDefinitionSchema = z
  .object({
    id: MegaprojectIdSchema,
    kind: z.literal("regional_project").default("regional_project"),
    name: z.string().min(1),
    description: z.string().min(1),
    idealTraits: z.array(RegionTraitSchema),
    requiresCapital: z.boolean().optional(),
    baseDurationWeeks: z.number().int().positive(),
    baseCostBillionsUsd: finiteNumber.positive(),
    costPctGdpMultiplier: finiteNumber.nonnegative(),
    annualMaintenancePctGdp: finiteNumber.nonnegative(),
    requiredLawId: z.string().min(1).optional(),
    requiredBudgetMinLevel: BudgetLevelSchema.optional(),
    allowMultiplePerRegion: z.boolean(),
    maxPerCountry: z.number().int().positive(),
    effects: MegaprojectEffectsSchema,
    completionApprovalBonus: finiteNumber,
    variant: MegaprojectVariantSchema.optional(),
  })
  .strict();
export type MegaprojectDefinition = z.infer<typeof MegaprojectDefinitionSchema>;

/** Instancia de megaproyecto en construcción o completada en una región. */
export const MegaprojectInstanceSchema = z
  .object({
    instanceId: z.string().min(1),
    // Acepta en runtime IDs regionales y Únicos de Capa 2; el tipo se mantiene
    // como `MegaprojectId` para no romper consumidores v2.0.0.
    definitionId: z.string().min(1) as unknown as typeof MegaprojectIdSchema,
    // Optional para no romper guardados v2.0.0 ni literales previos.
    kind: MegaprojectKindSchema.optional(),
    regionId: z.string().min(1),
    variant: MegaprojectVariantSchema.default("standard"),
    phase: MegaprojectPhaseSchema,
    progressPct: index,
    weeksElapsed: z.number().int().nonnegative(),
    totalWeeks: z.number().int().positive(),
    costOverrunMultiplier: finiteNumber.positive(),
    startedTick: z.number().int().nonnegative(),
    completedTick: z.number().int().nonnegative().optional(),
    hasIdealTraitBonus: z.boolean(),
  })
  .strict();
export type MegaprojectInstance = z.infer<typeof MegaprojectInstanceSchema>;

/** Coordenadas geográficas `[lon, lat]` en grados. */
export const RegionCoordinatesSchema = z.tuple([
  finiteNumber.min(-180).max(180),
  finiteNumber.min(-90).max(90),
]);
export type RegionCoordinates = z.infer<typeof RegionCoordinatesSchema>;

const RegionTraitsSchema = z
  .array(RegionTraitSchema)
  .min(1)
  .max(2)
  .superRefine((traits, ctx) => {
    const seen = new Set<RegionTrait>();
    traits.forEach((trait, position) => {
      if (seen.has(trait)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El rasgo regional "${trait}" está duplicado`,
          path: [position],
        });
      }
      seen.add(trait);
    });
  });

const regionBaseFields = {
  id: z.string().min(1),
  name: z.string().min(1),
  isCapital: z.boolean(),
  coordinates: RegionCoordinatesSchema,
  populationWeight: finiteNumber.positive().max(1),
  traits: RegionTraitsSchema,
  tier: RegionTierSchema,
  privateDevelopment: index,
  regionalOrder: index,
  megaprojects: z.array(MegaprojectInstanceSchema).default([]),
};

/** Perfil estático de región/ciudad dentro de un país. */
export const RegionProfileSchema = z.object(regionBaseFields).strict();
export type RegionProfile = z.infer<typeof RegionProfileSchema>;

/** Estado runtime de región: perfil + país + progreso de tier. */
export const RegionRuntimeStateSchema = z
  .object({
    countryId: z.string().min(1),
    ...regionBaseFields,
    tierProgressWeeks: z.number().int().nonnegative().default(0),
  })
  .strict();
export type RegionRuntimeState = z.infer<typeof RegionRuntimeStateSchema>;

interface RegionListInvariantEntry {
  id: string;
  isCapital: boolean;
  populationWeight: number;
}

function refineRegionListInvariants(
  regions: readonly RegionListInvariantEntry[],
  ctx: z.RefinementCtx,
): void {
  if (regions.length === 0) return;

  const seen = new Set<string>();
  let capitals = 0;
  let weightSum = 0;
  regions.forEach((region, position) => {
    if (seen.has(region.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `El ID de región "${region.id}" está duplicado`,
        path: [position, "id"],
      });
    }
    seen.add(region.id);
    if (region.isCapital) capitals += 1;
    weightSum += region.populationWeight;
  });

  if (capitals !== 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Debe existir exactamente una región capital (recibidas ${capitals})`,
      path: ["isCapital"],
    });
  }
  if (Math.abs(weightSum - 1) > POPULATION_WEIGHT_SUM_TOLERANCE) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Los populationWeight de las regiones deben sumar 1.0 (tolerancia 1e-4)",
      path: ["populationWeight"],
    });
  }
}

/**
 * Lista de regiones de un país. Si hay regiones exige IDs únicos, exactamente
 * una capital y pesos de población que sumen 1.0 (tolerancia 1e-4).
 */
export const RegionsProfileListSchema = z
  .array(RegionProfileSchema)
  .superRefine((regions, ctx) => refineRegionListInvariants(regions, ctx));
export type RegionsProfileList = z.infer<typeof RegionsProfileListSchema>;

/**
 * Lista runtime de regiones de un país. Además de los invariantes de perfil,
 * exige que cada megaproyecto apunte a su propia región y use `instanceId`
 * únicos dentro del país.
 */
export const RegionsRuntimeListSchema = z
  .array(RegionRuntimeStateSchema)
  .superRefine((regions, ctx) => {
    refineRegionListInvariants(regions, ctx);
    const seenInstances = new Set<string>();
    regions.forEach((region, position) => {
      region.megaprojects.forEach((megaproject, projectPosition) => {
        if (megaproject.regionId !== region.id) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `El megaproyecto "${megaproject.instanceId}" debe pertenecer a la región "${region.id}"`,
            path: [position, "megaprojects", projectPosition, "regionId"],
          });
        }
        if (seenInstances.has(megaproject.instanceId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `El instanceId "${megaproject.instanceId}" está duplicado en el país`,
            path: [position, "megaprojects", projectPosition, "instanceId"],
          });
        }
        seenInstances.add(megaproject.instanceId);
      });
    });
  });
export type RegionsRuntimeList = z.infer<typeof RegionsRuntimeListSchema>;
