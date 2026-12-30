import { z } from "zod";
import {
  STRATEGIC_RESOURCE_IDS,
  StrategicResourceIdSchema,
  type StrategicResourceId,
} from "./uniqueMegaprojects";

const finiteNumber = z.number().finite();
const share = finiteNumber.min(0).max(1);
const nonNegative = finiteNumber.nonnegative();
const ISO3_PATTERN = /^[A-Z]{3}$/;
const SECTOR_WEIGHT_SUM_TOLERANCE = 1e-4;

const SectorWeightsSchema = z
  .object({
    agriculture: share,
    oilAndMining: share,
    industry: share,
    services: share,
    technology: share,
  })
  .strict()
  .refine(
    (weights) =>
      Math.abs(
        weights.agriculture +
          weights.oilAndMining +
          weights.industry +
          weights.services +
          weights.technology -
          1,
      ) <= SECTOR_WEIGHT_SUM_TOLERANCE,
    { message: "Los pesos sectoriales deben sumar 1.0 (tolerancia 1e-4)" },
  );
export type StrategicResourceSectorWeights = z.infer<typeof SectorWeightsSchema>;

const TraitProductionBonusesSchema = z
  .object({
    deep_water_port: nonNegative.optional(),
    energy_basin: nonNegative.optional(),
    university_hub: nonNegative.optional(),
    border_corridor: nonNegative.optional(),
    conflict_zone: nonNegative.optional(),
    industrial_heartland: nonNegative.optional(),
    agricultural_belt: nonNegative.optional(),
    financial_center: nonNegative.optional(),
  })
  .strict();
export type StrategicResourceTraitBonuses = z.infer<typeof TraitProductionBonusesSchema>;

const ProductionBonusRecordSchema = z.record(z.string().min(1), nonNegative);

export const StrategicResourceDefinitionSchema = z
  .object({
    id: StrategicResourceIdSchema,
    name: z.string().min(1),
    description: z.string().min(1),
    unitLabel: z.string().min(1),
    baseGlobalPriceUsd: finiteNumber.positive(),
    sectorProductionWeights: SectorWeightsSchema,
    traitProductionBonuses: TraitProductionBonusesSchema,
    megaprojectProductionBonuses: ProductionBonusRecordSchema,
    techProductionBonuses: ProductionBonusRecordSchema,
    demandSectorWeights: SectorWeightsSchema,
    deficitInflationWeight: nonNegative,
    deficitMegaprojectPenaltyWeight: nonNegative,
    autoMarketCoverageCap: share,
  })
  .strict();
export type StrategicResourceDefinition = z.infer<typeof StrategicResourceDefinitionSchema>;

export const StrategicResourceCatalogSchema = z
  .array(StrategicResourceDefinitionSchema)
  .superRefine((catalog, ctx) => {
    if (catalog.length !== STRATEGIC_RESOURCE_IDS.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `El catálogo debe contener exactamente ${STRATEGIC_RESOURCE_IDS.length} recursos estratégicos (recibidos ${catalog.length})`,
      });
    }
    const seen = new Set<StrategicResourceId>();
    catalog.forEach((definition, position) => {
      if (seen.has(definition.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El recurso estratégico "${definition.id}" está duplicado`,
          path: [position, "id"],
        });
      }
      seen.add(definition.id);
    });
    for (const id of STRATEGIC_RESOURCE_IDS) {
      if (!seen.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Falta el recurso estratégico "${id}" en el catálogo`,
        });
      }
    }
  });
export type StrategicResourceCatalog = z.infer<typeof StrategicResourceCatalogSchema>;

export const RESOURCE_AGREEMENT_STATUSES = [
  "active",
  "expired",
  "cancelled_embargo",
  "cancelled",
] as const;
export const ResourceAgreementStatusSchema = z.enum(RESOURCE_AGREEMENT_STATUSES);
export type ResourceAgreementStatus = z.infer<typeof ResourceAgreementStatusSchema>;

export const ResourceAgreementSchema = z
  .object({
    id: z.string().min(1),
    supplierId: z.string().regex(ISO3_PATTERN),
    buyerId: z.string().regex(ISO3_PATTERN),
    resourceId: StrategicResourceIdSchema,
    volume: finiteNumber.positive(),
    durationWeeks: z.number().int().positive(),
    remainingWeeks: z.number().int().nonnegative(),
    pricePremium: finiteNumber.min(-0.5).max(1),
    status: ResourceAgreementStatusSchema,
    createdTick: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((agreement, ctx) => {
    if (agreement.supplierId === agreement.buyerId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El comprador y el proveedor de un acuerdo deben ser países distintos",
        path: ["buyerId"],
      });
    }
  });
export type ResourceAgreement = z.infer<typeof ResourceAgreementSchema>;

export const CountryStrategicResourceBalanceSchema = z
  .object({
    production: nonNegative,
    demand: nonNegative,
    netBalanceBeforeAgreements: finiteNumber,
    agreementExports: nonNegative,
    agreementImports: nonNegative,
    autoMarketImports: nonNegative,
    netBalance: finiteNumber,
    uncoveredDeficit: nonNegative,
  })
  .strict();
export type CountryStrategicResourceBalance = z.infer<
  typeof CountryStrategicResourceBalanceSchema
>;

export const CountryStrategicResourceBalancesSchema = z
  .object({
    energy: CountryStrategicResourceBalanceSchema,
    critical_minerals: CountryStrategicResourceBalanceSchema,
    semiconductors: CountryStrategicResourceBalanceSchema,
    strategic_food: CountryStrategicResourceBalanceSchema,
    advanced_tech: CountryStrategicResourceBalanceSchema,
  })
  .strict();
export type CountryStrategicResourceBalances = z.infer<
  typeof CountryStrategicResourceBalancesSchema
>;

export const GlobalStrategicResourcePricesSchema = z
  .object({
    energy: finiteNumber.positive(),
    critical_minerals: finiteNumber.positive(),
    semiconductors: finiteNumber.positive(),
    strategic_food: finiteNumber.positive(),
    advanced_tech: finiteNumber.positive(),
  })
  .strict();
export type GlobalStrategicResourcePrices = z.infer<
  typeof GlobalStrategicResourcePricesSchema
>;

export const WorldStrategicResourcesStateSchema = z
  .object({
    balancesByCountry: z.record(z.string().regex(ISO3_PATTERN), CountryStrategicResourceBalancesSchema),
    agreements: z.array(ResourceAgreementSchema),
    globalPrices: GlobalStrategicResourcePricesSchema,
  })
  .strict();
export type WorldStrategicResourcesState = z.infer<typeof WorldStrategicResourcesStateSchema>;
