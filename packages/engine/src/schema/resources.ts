import { z } from "zod";

/** Número finito: descarta NaN e Infinity, que romperían los cálculos del motor. */
const finiteNumber = z.number().finite();
/** Proporción o tasa expresada en decimal y acotada a [0, 1]. */
const share = finiteNumber.min(0).max(1);

/** Identificadores de los ocho recursos de Fase 4 (4 primarios + 4 avanzados). */
export const RESOURCE_IDS = [
  "food",
  "energy",
  "minerals",
  "materials",
  "machinery",
  "pharma",
  "electronics",
  "armaments",
] as const;

export const ResourceIdSchema = z.enum(RESOURCE_IDS);

export type ResourceId = z.infer<typeof ResourceIdSchema>;

export const ResourceTypeSchema = z.enum(["primary", "advanced"]);

export type ResourceType = z.infer<typeof ResourceTypeSchema>;

/** Sectores productivos existentes que actúan como padre de cada recurso. */
export const RESOURCE_PARENT_SECTORS = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
] as const;

export const ResourceParentSectorSchema = z.enum(RESOURCE_PARENT_SECTORS);

export type ResourceParentSector = z.infer<typeof ResourceParentSectorSchema>;

/** Receta de insumos: cantidades no negativas por recurso, todas opcionales. */
export const ResourceInputsSchema = z
  .object({
    food: finiteNumber.nonnegative().optional(),
    energy: finiteNumber.nonnegative().optional(),
    minerals: finiteNumber.nonnegative().optional(),
    materials: finiteNumber.nonnegative().optional(),
    machinery: finiteNumber.nonnegative().optional(),
    pharma: finiteNumber.nonnegative().optional(),
    electronics: finiteNumber.nonnegative().optional(),
    armaments: finiteNumber.nonnegative().optional(),
  })
  .strict();

export type ResourceInputs = z.infer<typeof ResourceInputsSchema>;

/** Entrada del catálogo data-driven de recursos. */
export const ResourceCatalogSchema = z
  .object({
    type: ResourceTypeSchema,
    parentSector: ResourceParentSectorSchema,
    inputs: ResourceInputsSchema,
    basePriceIndex: z.literal(100).default(100),
  })
  .strict();

export type ResourceCatalog = z.infer<typeof ResourceCatalogSchema>;

export const RegulatoryStanceSchema = z.enum(["restrict", "neutral", "promote"]);

export type RegulatoryStance = z.infer<typeof RegulatoryStanceSchema>;

/** Controles ejecutivos indirectos sobre un recurso. */
export const ResourcePolicySchema = z
  .object({
    /** Subsidio productivo como fracción del PIB, en decimal. */
    subsidyPctGdp: share.default(0),
    regulatoryStance: RegulatoryStanceSchema.default("neutral"),
    /** Arancel específico del recurso, en decimal. */
    tariffRate: share.default(0),
  })
  .strict();

export type ResourcePolicy = z.infer<typeof ResourcePolicySchema>;

/** Políticas de los ocho recursos de un país; los huecos toman la política neutral. */
export const ResourcePolicyMapSchema = z
  .object({
    food: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
    energy: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
    minerals: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
    materials: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
    machinery: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
    pharma: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
    electronics: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
    armaments: ResourcePolicySchema.default({ subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 }),
  })
  .strict();

export type ResourcePolicyMap = z.infer<typeof ResourcePolicyMapSchema>;

/** Precios globales de los ocho recursos (índice base 100). */
export const ResourcePriceMapSchema = z
  .object({
    food: finiteNumber.positive().default(100),
    energy: finiteNumber.positive().default(100),
    minerals: finiteNumber.positive().default(100),
    materials: finiteNumber.positive().default(100),
    machinery: finiteNumber.positive().default(100),
    pharma: finiteNumber.positive().default(100),
    electronics: finiteNumber.positive().default(100),
    armaments: finiteNumber.positive().default(100),
  })
  .strict();

export type ResourcePriceMap = z.infer<typeof ResourcePriceMapSchema>;

/** Ventaja comparativa base por recurso; los ausentes equivalen a 0. */
export const ResourceEndowmentsSchema = z
  .object({
    food: finiteNumber.nonnegative().optional(),
    energy: finiteNumber.nonnegative().optional(),
    minerals: finiteNumber.nonnegative().optional(),
    materials: finiteNumber.nonnegative().optional(),
    machinery: finiteNumber.nonnegative().optional(),
    pharma: finiteNumber.nonnegative().optional(),
    electronics: finiteNumber.nonnegative().optional(),
    armaments: finiteNumber.nonnegative().optional(),
  })
  .strict()
  .default({});

export type ResourceEndowments = z.infer<typeof ResourceEndowmentsSchema>;

/** Mapa completo de dotaciones: los ocho recursos con valor finito no negativo. */
export const ResourceEndowmentMapSchema = z
  .object({
    food: finiteNumber.nonnegative(),
    energy: finiteNumber.nonnegative(),
    minerals: finiteNumber.nonnegative(),
    materials: finiteNumber.nonnegative(),
    machinery: finiteNumber.nonnegative(),
    pharma: finiteNumber.nonnegative(),
    electronics: finiteNumber.nonnegative(),
    armaments: finiteNumber.nonnegative(),
  })
  .strict();

export type ResourceEndowmentMap = z.infer<typeof ResourceEndowmentMapSchema>;

/** Completa una dotación parcial con 0 en los recursos ausentes (objeto nuevo). */
export function createResourceEndowmentMap(
  partial?: Partial<Record<ResourceId, number>>,
): ResourceEndowmentMap {
  return {
    food: partial?.food ?? 0,
    energy: partial?.energy ?? 0,
    minerals: partial?.minerals ?? 0,
    materials: partial?.materials ?? 0,
    machinery: partial?.machinery ?? 0,
    pharma: partial?.pharma ?? 0,
    electronics: partial?.electronics ?? 0,
    armaments: partial?.armaments ?? 0,
  };
}

/** Estado semanal persistente de un recurso en unidades de producción. */
export const ResourceStateSchema = z
  .object({
    /** Capacidad instalada en unidades de producción. */
    capacity: finiteNumber.nonnegative(),
    /** Producción efectiva del tick, ya penalizada por escasez de insumos. */
    production: finiteNumber.nonnegative(),
    /** Demanda interna en unidades de producción. */
    demand: finiteNumber.nonnegative(),
    /** Balanza neta del recurso: positivo = importaciones netas que suman disponibilidad. */
    netTrade: finiteNumber,
    /** Fracción de insumos no cubierta (0 = holgura, 1 = escasez total). */
    inputShortage: share,
  })
  .strict();

export type ResourceState = z.infer<typeof ResourceStateSchema>;

/** Estado de los ocho recursos de un país; los huecos no se admiten en el mapa completo. */
export const ResourceStateMapSchema = z
  .object({
    food: ResourceStateSchema,
    energy: ResourceStateSchema,
    minerals: ResourceStateSchema,
    materials: ResourceStateSchema,
    machinery: ResourceStateSchema,
    pharma: ResourceStateSchema,
    electronics: ResourceStateSchema,
    armaments: ResourceStateSchema,
  })
  .strict();

export type ResourceStateMap = z.infer<typeof ResourceStateMapSchema>;

/** Bloque de recursos de un país dentro del estado del mundo. */
export const CountryResourcesStateSchema = z
  .object({
    policies: ResourcePolicyMapSchema,
    // Default seguro para tests unitarios; los guardados 0.4.0 exigen el mapa completo.
    endowments: ResourceEndowmentMapSchema.default(() => createResourceEndowmentMap()),
    states: ResourceStateMapSchema.default(() => createDefaultResourceStateMap()),
  })
  .strict();

export type CountryResourcesState = z.infer<typeof CountryResourcesStateSchema>;

export function createDefaultResourcePolicy(): ResourcePolicy {
  return { subsidyPctGdp: 0, regulatoryStance: "neutral", tariffRate: 0 };
}

export function createDefaultResourcePolicyMap(): ResourcePolicyMap {
  return {
    food: createDefaultResourcePolicy(),
    energy: createDefaultResourcePolicy(),
    minerals: createDefaultResourcePolicy(),
    materials: createDefaultResourcePolicy(),
    machinery: createDefaultResourcePolicy(),
    pharma: createDefaultResourcePolicy(),
    electronics: createDefaultResourcePolicy(),
    armaments: createDefaultResourcePolicy(),
  };
}

export function createDefaultResourceState(): ResourceState {
  return { capacity: 0, production: 0, demand: 0, netTrade: 0, inputShortage: 0 };
}

export function createDefaultResourceStateMap(): ResourceStateMap {
  return {
    food: createDefaultResourceState(),
    energy: createDefaultResourceState(),
    minerals: createDefaultResourceState(),
    materials: createDefaultResourceState(),
    machinery: createDefaultResourceState(),
    pharma: createDefaultResourceState(),
    electronics: createDefaultResourceState(),
    armaments: createDefaultResourceState(),
  };
}

export function createDefaultResourcePriceMap(): ResourcePriceMap {
  return {
    food: 100,
    energy: 100,
    minerals: 100,
    materials: 100,
    machinery: 100,
    pharma: 100,
    electronics: 100,
    armaments: 100,
  };
}
