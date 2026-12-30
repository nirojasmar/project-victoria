import { z } from "zod";
import {
  JournalMetricKeySchema,
  StructuralModifierEffectsSchema,
  StructuralModifierSchema,
} from "./journal";

/** Número finito: descarta NaN e Infinity, que romperían los cálculos del motor. */
const finiteNumber = z.number().finite();

/** Categorías temáticas de un evento dinámico. */
export const DynamicEventCategorySchema = z.enum([
  "economy",
  "politics",
  "security",
  "social",
  "trade",
  "environment",
  "technology",
  "foreign",
]);

export type DynamicEventCategory = z.infer<typeof DynamicEventCategorySchema>;

/**
 * Métricas evaluables por las condiciones de disparo. Reutiliza las del Journal
 * (inflación, deuda/PIB, seguridad, estabilidad, desempleo, reservas, etc.) y
 * añade participaciones sectoriales y variables del entorno global para que los
 * eventos sean 100 % declarativos y no dependan del identificador del país.
 */
export const DynamicEventMetricKeySchema = z.union([
  JournalMetricKeySchema,
  z.enum([
    "agricultureShare",
    "oilMiningShare",
    "industryShare",
    "servicesShare",
    "technologyShare",
    "globalOilPriceIndex",
    "globalRiskFreeRate",
    "globalDemandGrowthAnnual",
  ]),
]);

export type DynamicEventMetricKey = z.infer<typeof DynamicEventMetricKeySchema>;

/** Operadores de comparación admitidos en una condición de disparo. */
export const DynamicEventConditionOperatorSchema = z.enum([">=", "<=", ">", "<"]);

export type DynamicEventConditionOperator = z.infer<
  typeof DynamicEventConditionOperatorSchema
>;

/**
 * Condición declarativa sobre una métrica. Todas las condiciones de un evento
 * deben cumplirse (conjunción) para que el evento pueda dispararse.
 */
export const DynamicEventTriggerConditionSchema = z
  .object({
    metric: DynamicEventMetricKeySchema,
    operator: DynamicEventConditionOperatorSchema,
    threshold: finiteNumber,
    /** Texto legible que explica al jugador por qué aplica la condición. */
    label: z.string().min(1).optional(),
  })
  .strict();

export type DynamicEventTriggerCondition = z.infer<
  typeof DynamicEventTriggerConditionSchema
>;

/**
 * Efectos inmediatos de una opción. Los deltas de índices se expresan en puntos,
 * los monetarios en miles de millones USD, las tasas en decimal y los shocks de
 * infraestructura en puntos de índice.
 */
export const DynamicEventEffectsSchema = z
  .object({
    /** Variación inmediata del saldo fiscal, en miles de millones USD. */
    fiscalBalanceBillionsUsd: finiteNumber.optional(),
    /** Variación de la deuda pública, en miles de millones USD. */
    debtBillionsUsd: finiteNumber.optional(),
    /** Variación de reservas internacionales, en miles de millones USD. */
    reservesBillionsUsd: finiteNumber.optional(),
    /** Variación de aprobación de gobierno en puntos de índice. */
    governmentApprovalDelta: finiteNumber.optional(),
    /** Variación de estabilidad social en puntos de índice. */
    socialStabilityDelta: finiteNumber.optional(),
    /** Variación del índice de seguridad interior en puntos. */
    securityIndexDelta: finiteNumber.optional(),
    /** Variación del clima de inversión en puntos de índice. */
    investmentClimateDelta: finiteNumber.optional(),
    /** Shock de inflación anualizada en decimal (negativo = desinflación). */
    inflationShock: finiteNumber.optional(),
    /** Shock de crecimiento anual del PIB en decimal. */
    gdpGrowthShock: finiteNumber.optional(),
    /** Variación de la tasa de desempleo en decimal. */
    unemploymentDelta: finiteNumber.optional(),
    /** Variación del índice de tipo de cambio en puntos. */
    exchangeRateShock: finiteNumber.optional(),
    /** Variación del rendimiento del bono a 10 años en decimal. */
    bondYieldShock: finiteNumber.optional(),
    /** Variación de la infraestructura energética en puntos de índice. */
    energyInfraDelta: finiteNumber.optional(),
    /** Variación de la infraestructura de transporte en puntos de índice. */
    transportInfraDelta: finiteNumber.optional(),
    /** Variación de la infraestructura de telecomunicaciones en puntos. */
    telecomInfraDelta: finiteNumber.optional(),
  })
  .strict();

export type DynamicEventEffects = z.infer<typeof DynamicEventEffectsSchema>;

/**
 * Modificador temporal activado por una opción. Sus efectos usan las mismas
 * unidades que los modificadores estructurales del Journal y expiran tras
 * `durationWeeks` semanas de simulación.
 */
export const DynamicEventTemporaryModifierSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string().min(1),
    /** Duración en ticks semanales. */
    durationWeeks: z.number().int().positive(),
    effects: StructuralModifierEffectsSchema,
  })
  .strict()
  .superRefine((modifier, ctx) => {
    if (Object.keys(modifier.effects).length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "El modificador temporal debe declarar al menos un efecto",
        path: ["effects"],
      });
    }
  });

export type DynamicEventTemporaryModifier = z.infer<
  typeof DynamicEventTemporaryModifierSchema
>;

/** Etiqueta cualitativa de riesgo para opciones con outcomes (sin spoilers numéricos). */
export const DynamicEventRiskLabelSchema = z.enum([
  "uncertain",
  "risky",
  "likely_success",
  "high_stakes",
]);
export type DynamicEventRiskLabel = z.infer<typeof DynamicEventRiskLabelSchema>;

/** Fuente del bono determinista aplicado a outcomes favorables. */
export const DynamicEventModifierSourceSchema = z.enum([
  "ministerCompetence",
  "regionalOrder",
]);
export type DynamicEventModifierSource = z.infer<typeof DynamicEventModifierSourceSchema>;

/** Resultado probabilístico de una opción; se sortea con `weight` al resolverla. */
export const DynamicEventOutcomeSchema = z
  .object({
    id: z.string().min(1),
    weight: finiteNumber.gt(0),
    narrativeResult: z.string().min(1),
    effects: DynamicEventEffectsSchema,
    nextEventId: z.string().min(1).optional(),
    chainDelayWeeks: z.number().int().positive().optional(),
    grantsModifier: StructuralModifierSchema.optional(),
  })
  .strict();

export type DynamicEventOutcome = z.infer<typeof DynamicEventOutcomeSchema>;

/** Opción de decisión que el jugador puede elegir ante un evento dinámico. */
export const DynamicEventOptionSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    description: z.string().min(1),
    /** Resumen breve y legible de beneficios y costes de la opción. */
    tradeoffSummary: z.string().min(1),
    effects: DynamicEventEffectsSchema,
    temporaryModifiers: z.array(DynamicEventTemporaryModifierSchema).default([]),
    /** Alternativas probabilísticas; si existen, sustituyen a `effects` al resolver. */
    outcomes: z.array(DynamicEventOutcomeSchema).min(2).optional(),
    /** Etiqueta cualitativa de riesgo; la UI no muestra pesos ni efectos numéricos. */
    riskLabel: DynamicEventRiskLabelSchema.optional(),
    /** Fuente del bono determinista a outcomes favorables. */
    modifierSource: DynamicEventModifierSourceSchema.optional(),
    /** Si se indica, encadena el siguiente evento tras `chainDelayWeeks`. */
    nextEventId: z.string().min(1).optional(),
    /** Retardo en ticks semanales antes del siguiente paso; por defecto 4. */
    chainDelayWeeks: z.number().int().positive().optional(),
    /** Banderas que activa esta opción en el país. */
    setsFlags: z.array(z.string().min(1)).optional(),
    /** Banderas que desactiva esta opción en el país. */
    clearsFlags: z.array(z.string().min(1)).optional(),
    /** Modificador estructural permanente que otorga la opción. */
    grantsModifier: StructuralModifierSchema.optional(),
  })
  .strict()
  .superRefine((option, ctx) => {
    const seenModifiers = new Set<string>();
    option.temporaryModifiers.forEach((modifier, index) => {
      if (seenModifiers.has(modifier.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ID de modificador temporal "${modifier.id}" está duplicado`,
          path: ["temporaryModifiers", index, "id"],
        });
      }
      seenModifiers.add(modifier.id);
    });
    const seenOutcomes = new Set<string>();
    option.outcomes?.forEach((outcome, index) => {
      if (seenOutcomes.has(outcome.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ID de outcome "${outcome.id}" está duplicado en la opción "${option.id}"`,
          path: ["outcomes", index, "id"],
        });
      }
      seenOutcomes.add(outcome.id);
    });
  });

export type DynamicEventOption = z.infer<typeof DynamicEventOptionSchema>;

/** Evento dinámico con condiciones de disparo, enfriamiento y decisiones. */
export const DynamicEventSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    category: DynamicEventCategorySchema,
    /** Condiciones que deben cumplirse; vacío = evento de alcance general. */
    triggerConditions: z.array(DynamicEventTriggerConditionSchema).default([]),
    /** Probabilidad de disparo por semana, en `(0, 1]`. */
    weeklyProbability: finiteNumber.gt(0).lte(1),
    /** Peso relativo en el muestreo ponderado; por defecto `defaultWeight` de ENGINE_CONFIG. */
    weight: finiteNumber.gt(0).optional(),
    /** Semanas mínimas entre dos disparos del mismo evento. */
    cooldownWeeks: z.number().int().nonnegative(),
    /** Banderas que el país debe tener todas para poder disparar el evento. */
    requiresFlags: z.array(z.string().min(1)).optional(),
    /** Banderas que el país no debe tener para poder disparar el evento. */
    forbidsFlags: z.array(z.string().min(1)).optional(),
    /** ID de una entrada del Journal que el país debe tener completada. */
    onJournalCompleted: z.string().min(1).optional(),
    /** ID de tecnología requerida; gancho de Fase 5, hoy no dispara si se declara. */
    onTechUnlocked: z.string().min(1).optional(),
    /** Identificador de la cadena a la que pertenece el evento. */
    chainId: z.string().min(1).optional(),
    /** Posición del evento dentro de su cadena (1 = inicial). */
    chainStep: z.number().int().positive().optional(),
    /**
     * Los pasos 2+ de una cadena nunca se disparan por el catálogo: solo se
     * encolan desde la opción anterior y se consumen en `scheduledChainEvents`.
     */
    isChainFollowUp: z.boolean().optional(),
    options: z.array(DynamicEventOptionSchema).min(2).max(3),
  })
  .strict()
  .superRefine((event, ctx) => {
    const seenOptions = new Set<string>();
    event.options.forEach((option, index) => {
      if (seenOptions.has(option.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ID de opción "${option.id}" está duplicado en el evento "${event.id}"`,
          path: ["options", index, "id"],
        });
      }
      seenOptions.add(option.id);
    });
  });

export type DynamicEvent = z.infer<typeof DynamicEventSchema>;

/** Catálogo completo de eventos dinámicos, p. ej. `dynamic_events.json`. */
export const DynamicEventCatalogSchema = z
  .object({
    description: z.string().min(1),
    events: z.array(DynamicEventSchema).min(1),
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
    catalog.events.forEach((event, eventIndex) => {
      event.options.forEach((option, optionIndex) => {
        if (option.nextEventId !== undefined && !seen.has(option.nextEventId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `La opción "${option.id}" referencia el evento inexistente "${option.nextEventId}"`,
            path: ["events", eventIndex, "options", optionIndex, "nextEventId"],
          });
        }
        option.outcomes?.forEach((outcome, outcomeIndex) => {
          if (outcome.nextEventId !== undefined && !seen.has(outcome.nextEventId)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `El outcome "${outcome.id}" referencia el evento inexistente "${outcome.nextEventId}"`,
              path: ["events", eventIndex, "options", optionIndex, "outcomes", outcomeIndex, "nextEventId"],
            });
          }
        });
      });
    });

    const graph = new Map<string, string[]>();
    for (const event of catalog.events) {
      const nextIds: string[] = [];
      for (const option of event.options) {
        if (option.nextEventId !== undefined) nextIds.push(option.nextEventId);
        for (const outcome of option.outcomes ?? []) {
          if (outcome.nextEventId !== undefined) nextIds.push(outcome.nextEventId);
        }
      }
      graph.set(event.id, nextIds);
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (id: string): void => {
      if (visited.has(id)) return;
      if (visiting.has(id)) {
        const eventIndex = catalog.events.findIndex((event) => event.id === id);
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `La cadena de eventos contiene un ciclo en "${id}"`,
          path: eventIndex >= 0 ? ["events", eventIndex, "options"] : ["events"],
        });
        return;
      }
      visiting.add(id);
      for (const nextId of graph.get(id) ?? []) {
        if (seen.has(nextId)) visit(nextId);
      }
      visiting.delete(id);
      visited.add(id);
    };
    for (const event of catalog.events) visit(event.id);
  });

export type DynamicEventCatalog = z.infer<typeof DynamicEventCatalogSchema>;

/** Categorías del Buzón que puede generar una plantilla de noticias. */
export const NewsTemplateCategorySchema = z.enum([
  "minister",
  "news",
  "event",
  "crisis",
  "foreign_impact",
  "journal",
]);

export type NewsTemplateCategory = z.infer<typeof NewsTemplateCategorySchema>;

/** Remitentes/ministerios que firman las noticias del Buzón. */
export const NewsTemplateSenderSchema = z.enum([
  "hacienda",
  "economia",
  "interior_seguridad",
  "comercio",
  "prensa_internacional",
]);

export type NewsTemplateSender = z.infer<typeof NewsTemplateSenderSchema>;

/** Severidad de un mensaje del Buzón. */
export const NewsTemplateSeveritySchema = z.enum(["info", "warning", "critical"]);

export type NewsTemplateSeverity = z.infer<typeof NewsTemplateSeveritySchema>;

/**
 * Variables de interpolación admitidas en las plantillas. Se escriben entre
 * llaves en `title`/`body`, por ejemplo `{country}` o `{value}`.
 */
export const NEWS_TEMPLATE_PLACEHOLDERS = [
  "country",
  "value",
  "partner",
  "date",
  "sector",
  "metric",
  "change",
  "commodity",
  "policy",
  "region",
  "year",
  "week",
] as const;

export type NewsTemplatePlaceholder = (typeof NEWS_TEMPLATE_PLACEHOLDERS)[number];

const PLACEHOLDER_PATTERN = /\{([a-z_]+)\}/g;

/** Extrae los placeholders de un texto y detecta llaves mal formadas. */
function collectPlaceholders(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const name = match[1];
    if (name !== undefined) {
      found.push(name);
    }
  }
  return found;
}

/** Devuelve los problemas de placeholders de un texto de plantilla. */
function findTemplateIssues(
  text: string,
  path: (string | number)[],
): { message: string; path: (string | number)[] }[] {
  const issues: { message: string; path: (string | number)[] }[] = [];
  const allowed = new Set<string>(NEWS_TEMPLATE_PLACEHOLDERS);
  for (const name of collectPlaceholders(text)) {
    if (!allowed.has(name)) {
      issues.push({
        message: `El placeholder "{${name}}" no está permitido`,
        path,
      });
    }
  }
  const withoutPlaceholders = text.replace(PLACEHOLDER_PATTERN, "");
  if (withoutPlaceholders.includes("{") || withoutPlaceholders.includes("}")) {
    issues.push({
      message: "La plantilla contiene llaves desbalanceadas o mal formadas",
      path,
    });
  }
  return issues;
}

/** Plantilla de noticia o mensaje de ministerio con interpolación declarativa. */
export const NewsTemplateSchema = z
  .object({
    id: z.string().min(1),
    category: NewsTemplateCategorySchema,
    sender: NewsTemplateSenderSchema,
    title: z.string().min(1),
    body: z.string().min(1),
    severity: NewsTemplateSeveritySchema,
    /** Cooldown sugerido para evitar repetir la misma plantilla. */
    cooldownWeeks: z.number().int().nonnegative().optional(),
    tags: z.array(z.string().min(1)).default([]),
  })
  .strict()
  .superRefine((template, ctx) => {
    for (const issue of [
      ...findTemplateIssues(template.title, ["title"]),
      ...findTemplateIssues(template.body, ["body"]),
    ]) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue });
    }
  });

export type NewsTemplate = z.infer<typeof NewsTemplateSchema>;

/**
 * Catálogo de plantillas de noticias. Exige IDs únicos y que todos los
 * remitentes y categorías del Buzón tengan al menos una plantilla.
 */
export const NewsTemplateCatalogSchema = z
  .object({
    description: z.string().min(1),
    templates: z.array(NewsTemplateSchema).min(1),
  })
  .strict()
  .superRefine((catalog, ctx) => {
    const seen = new Set<string>();
    catalog.templates.forEach((template, index) => {
      if (seen.has(template.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `El ID de plantilla "${template.id}" está duplicado`,
          path: ["templates", index, "id"],
        });
      }
      seen.add(template.id);
    });

    const senders = new Set(catalog.templates.map((template) => template.sender));
    for (const sender of NewsTemplateSenderSchema.options) {
      if (!senders.has(sender)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Falta al menos una plantilla del remitente "${sender}"`,
          path: ["templates"],
        });
      }
    }

    const categories = new Set(catalog.templates.map((template) => template.category));
    for (const category of NewsTemplateCategorySchema.options) {
      if (!categories.has(category)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Falta al menos una plantilla de la categoría "${category}"`,
          path: ["templates"],
        });
      }
    }
  });

export type NewsTemplateCatalog = z.infer<typeof NewsTemplateCatalogSchema>;

/** Evento dinámico pendiente de decisión del jugador. */
export const PendingInteractiveEventSchema = z
  .object({
    /** ID determinista de la instancia: `${eventId}:${countryId}:${tick}`. */
    instanceId: z.string().min(1),
    eventId: z.string().min(1),
    countryId: z.string().min(1),
    /** Tick en el que se disparó el evento. */
    tick: z.number().int().nonnegative(),
    /** Fecha del tick en formato `YYYY-MM`. */
    date: z.string().min(1),
    title: z.string().min(1),
    description: z.string().min(1),
    category: DynamicEventCategorySchema,
    /** Cadena a la que pertenece el evento, si aplica. */
    chainId: z.string().min(1).optional(),
    /** Posición dentro de la cadena, si aplica. */
    chainStep: z.number().int().positive().optional(),
    /** Copia congelada de las opciones del catálogo al dispararse. */
    options: z.array(DynamicEventOptionSchema).min(1),
  })
  .strict();

export type PendingInteractiveEvent = z.infer<typeof PendingInteractiveEventSchema>;

/** Paso de cadena encolado para dispararse en un tick futuro. */
export const ScheduledChainEventSchema = z
  .object({
    eventId: z.string().min(1),
    countryId: z.string().min(1),
    /** Tick a partir del cual puede dispararse (inclusive). */
    triggerTick: z.number().int().nonnegative(),
    chainId: z.string().min(1),
  })
  .strict();

export type ScheduledChainEvent = z.infer<typeof ScheduledChainEventSchema>;

/** Registro de un evento interactivo ya resuelto. */
export const ResolvedInteractiveEventSchema = z
  .object({
    instanceId: z.string().min(1),
    eventId: z.string().min(1),
    countryId: z.string().min(1),
    optionId: z.string().min(1),
    optionLabel: z.string().min(1),
    /** Outcome sorteado cuando la opción tenía `outcomes`. */
    outcomeId: z.string().min(1).optional(),
    /** Texto narrativo del outcome sorteado, registrado también en el Buzón. */
    narrativeResult: z.string().min(1).optional(),
    resolvedBy: z.enum(["player", "ai"]),
    tick: z.number().int().nonnegative(),
    date: z.string().min(1),
  })
  .strict();

export type ResolvedInteractiveEvent = z.infer<typeof ResolvedInteractiveEventSchema>;

/** Modificador estructural temporal activo, con su tick de expiración. */
export const ActiveTemporaryModifierSchema = z
  .object({
    instanceId: z.string().min(1),
    countryId: z.string().min(1),
    modifierId: z.string().min(1),
    /** Tick a partir del cual deja de aplicarse (exclusivo). */
    expiresTick: z.number().int().nonnegative(),
    modifier: StructuralModifierSchema,
  })
  .strict();

export type ActiveTemporaryModifier = z.infer<typeof ActiveTemporaryModifierSchema>;
