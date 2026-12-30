import { z } from "zod";
import { MegaprojectEffectsSchema } from "./regions";

const finiteNumber = z.number().finite();

/** Recursos estratégicos que puede demandar una obra única (alineado con Ola 3). */
export const STRATEGIC_RESOURCE_IDS = [
  "energy",
  "critical_minerals",
  "semiconductors",
  "strategic_food",
  "advanced_tech",
] as const;
export const StrategicResourceIdSchema = z.enum(STRATEGIC_RESOURCE_IDS);
export type StrategicResourceId = z.infer<typeof StrategicResourceIdSchema>;

export const UniqueMegaprojectEraSchema = z.union([z.literal(1), z.literal(2)]);
export type UniqueMegaprojectEra = z.infer<typeof UniqueMegaprojectEraSchema>;

export const StrategicResourceNeedsSchema = z
  .object({
    energy: finiteNumber.nonnegative(),
    critical_minerals: finiteNumber.nonnegative(),
    semiconductors: finiteNumber.nonnegative(),
    strategic_food: finiteNumber.nonnegative(),
    advanced_tech: finiteNumber.nonnegative(),
  })
  .partial()
  .strict();
export type StrategicResourceNeeds = z.infer<typeof StrategicResourceNeedsSchema>;

/** Definición data-driven de una obra única nacional (`unique_megaprojects.json`). */
export const UniqueMegaprojectDefinitionSchema = z
  .object({
    id: z.string().min(1),
    kind: z.literal("unique_megaproject").default("unique_megaproject"),
    name: z.string().min(1),
    description: z.string().min(1),
    countryId: z.string().regex(/^[A-Z]{3}$/),
    regionId: z.string().min(1),
    era: UniqueMegaprojectEraSchema,
    historicalPost2000: z.boolean(),
    requiredTechId: z.string().min(1).optional(),
    requiredLawId: z.string().min(1).optional(),
    strategicResourceNeeds: StrategicResourceNeedsSchema.optional(),
    baseDurationWeeks: z.number().int().positive(),
    baseCostBillionsUsd: finiteNumber.positive(),
    costPctGdpMultiplier: finiteNumber.nonnegative(),
    annualMaintenancePctGdp: finiteNumber.nonnegative(),
    effects: MegaprojectEffectsSchema,
    prestigeBonus: finiteNumber.nonnegative().optional(),
    uniqueIconId: z.string().min(1),
    journalEntryId: z.string().min(1),
  })
  .strict()
  .superRefine((definition, ctx) => {
    if (definition.era === 2 && definition.requiredTechId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Las obras únicas de Era II requieren requiredTechId",
        path: ["requiredTechId"],
      });
    }
  });
export type UniqueMegaprojectDefinition = z.infer<typeof UniqueMegaprojectDefinitionSchema>;

/** Catálogo completo: IDs y entradas de diario únicos. */
export const UniqueMegaprojectCatalogSchema = z
  .array(UniqueMegaprojectDefinitionSchema)
  .superRefine((catalog, ctx) => {
    const seenIds = new Set<string>();
    const seenJournalEntries = new Set<string>();
    catalog.forEach((project, position) => {
      if (seenIds.has(project.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ID de obra única "${project.id}" está duplicado`,
          path: [position, "id"],
        });
      }
      seenIds.add(project.id);
      if (seenJournalEntries.has(project.journalEntryId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El journalEntryId "${project.journalEntryId}" está duplicado`,
          path: [position, "journalEntryId"],
        });
      }
      seenJournalEntries.add(project.journalEntryId);
    });
  });
export type UniqueMegaprojectCatalog = z.infer<typeof UniqueMegaprojectCatalogSchema>;

export interface UniqueMegaprojectCountryRef {
  readonly id: string;
  readonly playable: boolean;
  readonly regions?: readonly { readonly id: string }[] | undefined;
}

/**
 * Verifica que cada obra apunte a un país jugable existente y a una región
 * real de ese país. Devuelve la lista de errores (vacía si es válido).
 */
export function validateUniqueMegaprojectsAgainstCountries(
  catalog: readonly UniqueMegaprojectDefinition[],
  profiles: readonly UniqueMegaprojectCountryRef[],
): string[] {
  const profilesById = new Map(profiles.map((profile) => [profile.id, profile] as const));
  const errors: string[] = [];
  for (const project of catalog) {
    const profile = profilesById.get(project.countryId);
    if (profile === undefined) {
      errors.push(`${project.id}: el país "${project.countryId}" no existe`);
      continue;
    }
    if (!profile.playable) {
      errors.push(`${project.id}: el país "${project.countryId}" no es jugable`);
      continue;
    }
    const regions = profile.regions ?? [];
    if (!regions.some((region) => region.id === project.regionId)) {
      errors.push(
        `${project.id}: la región "${project.regionId}" no existe en ${project.countryId}`,
      );
    }
  }
  return errors;
}
