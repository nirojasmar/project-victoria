import { z } from "zod";

/** Número finito: descarta NaN e Infinity, que romperían los cálculos del motor. */
const finiteNumber = z.number().finite();
/** Proporción o tasa expresada en decimal y acotada a [0, 1]. */
const share = finiteNumber.min(0).max(1);
/** Índice normalizado en [0, 100]. */
const index = finiteNumber.min(0).max(100);
/** Magnitud monetaria en miles de millones USD. */
const amount = finiteNumber.nonnegative();

/** Código ISO3 en mayúsculas que identifica a un país afectado (ej. "DEU"). */
const ISO3_PATTERN = /^[A-Z]{3}$/;
/** Fecha de evento en formato `YYYY-MM`. */
const EVENT_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Efectos sugeridos por un evento sobre un único país. Todos los campos son
 * opcionales; las unidades siguen las convenciones del motor (dinero en miles
 * de millones USD, tasas en decimal e índices en [0, 100]).
 */
export const CountryEventEffectSchema = z
  .object({
    /** Variación de infraestructura energética en puntos de índice. */
    energyInfraShock: finiteNumber.optional(),
    /** Shock de inflación anualizada en decimal. */
    inflationShock: finiteNumber.optional(),
    /** Presión adicional sobre el gasto de defensa como proporción del PIB. */
    defenseBudgetPressure: share.optional(),
    /** Penalización comercial bilateral (sanciones, embargos) en [0, 1]. */
    tariffAndSanctionPenalty: share.optional(),
    /** Variación del índice de tipo de cambio en puntos. */
    exchangeRateShock: finiteNumber.optional(),
    /** Fondo especial de defensa, en miles de millones USD. */
    specialDefenseFundBillionsUsd: amount.optional(),
    /** Prioridad política a la transición energética. */
    energyTransitionPriority: z.boolean().optional(),
    /** Shock del coste energético en decimal. */
    energyCostShock: finiteNumber.optional(),
    /** Variación de estabilidad social en puntos de índice. */
    socialStabilityDelta: finiteNumber.optional(),
    /** Shock de crecimiento del sector servicios en decimal. */
    servicesGrowthShock: finiteNumber.optional(),
    /** Shock de crecimiento del sector industrial en decimal. */
    industryGrowthShock: finiteNumber.optional(),
    /** Variación del clima de inversión en puntos de índice. */
    investmentClimateShock: finiteNumber.optional(),
    /** Fija la aprobación de gobierno en [0, 100]. */
    governmentApprovalReset: index.optional(),
    /** Variación de aprobación de gobierno en puntos de índice. */
    governmentApprovalDelta: finiteNumber.optional(),
    /** Debate político sobre la transición del petróleo. */
    oilTransitionDebate: z.boolean().optional(),
    /** Shock del rendimiento del bono a 10 años en decimal. */
    bondYieldShock: finiteNumber.optional(),
    /** Objetivo de gasto en defensa como proporción del PIB. */
    defenseTargetPctGdp: share.optional(),
  })
  .strict();

/**
 * Efectos de un evento: un multiplicador global de petróleo y/o un mapa
 * `código ISO3 -> efectos del país`.
 */
export const SuggestedEffectsSchema = z
  .object({
    /** Multiplicador aplicado al precio global del petróleo (debe ser > 0). */
    globalOilPriceMultiplier: finiteNumber.positive().optional(),
  })
  .catchall(CountryEventEffectSchema)
  .superRefine((effects, ctx) => {
    for (const key of Object.keys(effects)) {
      if (key !== "globalOilPriceMultiplier" && !ISO3_PATTERN.test(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `La clave "${key}" no es un código ISO3 en mayúsculas`,
          path: [key],
        });
      }
    }
  });

/** Evento histórico/contextual fechado y con efectos sugeridos por el diseño. */
export const WorldEventSchema = z
  .object({
    id: z.string().min(1),
    date: z.string().regex(EVENT_DATE_PATTERN),
    title: z.string().min(1),
    affectedCountries: z.array(z.string().regex(ISO3_PATTERN)).min(1),
    suggestedEffects: SuggestedEffectsSchema,
  })
  .strict()
  .superRefine((event, ctx) => {
    if (new Set(event.affectedCountries).size !== event.affectedCountries.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "affectedCountries no debe repetir códigos ISO3",
        path: ["affectedCountries"],
      });
    }
  });

/** Catálogo completo de eventos históricos, p. ej. `events_2022.json`. */
export const WorldEventCatalogSchema = z
  .object({
    description: z.string().min(1),
    events: z.array(WorldEventSchema).min(1),
  })
  .strict()
  .superRefine((catalog, ctx) => {
    const seen = new Set<string>();
    catalog.events.forEach((event, index) => {
      if (seen.has(event.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ID de evento "${event.id}" está duplicado`,
          path: ["events", index, "id"],
        });
      }
      seen.add(event.id);
    });
  });

export type CountryEventEffect = z.infer<typeof CountryEventEffectSchema>;
export type WorldEvent = z.infer<typeof WorldEventSchema>;
export type WorldEventCatalog = z.infer<typeof WorldEventCatalogSchema>;
