import { describe, expect, it } from "vitest";
import {
  NEWS_TEMPLATE_PLACEHOLDERS,
  DynamicEventCatalogSchema,
  DynamicEventSchema,
  NewsTemplateCatalogSchema,
  NewsTemplateSenderSchema,
  NewsTemplateCategorySchema,
} from "../src/schema/interactiveEvents";
import type { DynamicEvent, NewsTemplate } from "../src/schema/interactiveEvents";
import { WorldEventCatalogSchema } from "../src/schema/worldEvents";
import {
  RAW_DYNAMIC_EVENTS,
  RAW_EVENTS_2000_ERA1,
  RAW_EVENTS_2022,
  RAW_EVENTS_2022_2026,
  RAW_NEWS_TEMPLATES,
} from "@victoria/data";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import CHN from "../../data/countries/CHN.json";
import COL from "../../data/countries/COL.json";
import DEU from "../../data/countries/DEU.json";
import ESP from "../../data/countries/ESP.json";
import GBR from "../../data/countries/GBR.json";
import JPN from "../../data/countries/JPN.json";
import MEX from "../../data/countries/MEX.json";
import RDM from "../../data/countries/RDM.json";
import RUS from "../../data/countries/RUS.json";
import SAU from "../../data/countries/SAU.json";
import USA from "../../data/countries/USA.json";

const dynamicCatalog = DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS);
const era1Catalog = DynamicEventCatalogSchema.parse(RAW_EVENTS_2000_ERA1);
const newsCatalog = NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES);
const historicalCatalog = WorldEventCatalogSchema.parse(RAW_EVENTS_2022_2026);
const base2022Catalog = WorldEventCatalogSchema.parse(RAW_EVENTS_2022);

const ISO3_CODES = new Set(
  [
    ARG,
    BRA,
    CHN,
    COL,
    DEU,
    ESP,
    GBR,
    JPN,
    MEX,
    RDM,
    RUS,
    SAU,
    USA,
  ].map((profile) => CountryProfileSchema.parse(profile).id),
);

function firstDynamicEvent(): DynamicEvent {
  const [event] = dynamicCatalog.events;
  if (!event) throw new Error("el catálogo dinámico está vacío");
  return event;
}

function firstNewsTemplate(): NewsTemplate {
  const [template] = newsCatalog.templates;
  if (!template) throw new Error("el catálogo de plantillas está vacío");
  return template;
}

function catalogWithFirstDynamicEvent(
  patch: (event: DynamicEvent) => Record<string, unknown>,
): unknown {
  return {
    ...dynamicCatalog,
    events: dynamicCatalog.events.map((event, index) =>
      index === 0 ? patch(event) : event,
    ),
  };
}

function catalogWithFirstTemplate(patch: (template: NewsTemplate) => Record<string, unknown>): unknown {
  return {
    ...newsCatalog,
    templates: newsCatalog.templates.map((template, index) =>
      index === 0 ? patch(template) : template,
    ),
  };
}

describe("DynamicEventCatalogSchema — catálogo real", () => {
  it("valida al menos 20 eventos dinámicos", () => {
    expect(dynamicCatalog.events.length).toBeGreaterThanOrEqual(20);
  });

  it("tiene IDs de evento únicos", () => {
    const ids = dynamicCatalog.events.map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("cada evento ofrece entre 2 y 3 opciones con IDs únicos", () => {
    for (const event of dynamicCatalog.events) {
      expect(event.options.length).toBeGreaterThanOrEqual(2);
      expect(event.options.length).toBeLessThanOrEqual(3);
      const optionIds = event.options.map((option) => option.id);
      expect(new Set(optionIds).size, event.id).toBe(optionIds.length);
    }
  });

  it("declara probabilidades válidas en (0, 1] y cooldowns no negativos", () => {
    for (const event of dynamicCatalog.events) {
      expect(event.weeklyProbability, event.id).toBeGreaterThan(0);
      expect(event.weeklyProbability, event.id).toBeLessThanOrEqual(1);
      expect(Number.isInteger(event.cooldownWeeks), event.id).toBe(true);
      expect(event.cooldownWeeks, event.id).toBeGreaterThanOrEqual(0);
    }
  });

  it("todas las opciones declaran trade-offs legibles y efectos finitos", () => {
    for (const event of dynamicCatalog.events) {
      for (const option of event.options) {
        expect(option.tradeoffSummary.length, `${event.id}/${option.id}`).toBeGreaterThan(0);
        for (const value of Object.values(option.effects)) {
          if (value !== undefined) {
            expect(Number.isFinite(value), `${event.id}/${option.id}`).toBe(true);
          }
        }
        for (const modifier of option.temporaryModifiers) {
          expect(modifier.durationWeeks, `${event.id}/${modifier.id}`).toBeGreaterThan(0);
          expect(Object.keys(modifier.effects).length, `${event.id}/${modifier.id}`).toBeGreaterThan(0);
          for (const value of Object.values(modifier.effects)) {
            if (value !== undefined) {
              expect(Number.isFinite(value), `${event.id}/${modifier.id}`).toBe(true);
            }
          }
        }
      }
    }
  });

  it("acepta eventos generales con condiciones de disparo vacías", () => {
    const general = { ...firstDynamicEvent(), triggerConditions: [] };
    expect(DynamicEventSchema.safeParse(general).success).toBe(true);
  });

  it("no filtra por countryId: el catálogo es 100 % data-driven", () => {
    expect(JSON.stringify(RAW_DYNAMIC_EVENTS)).not.toContain("countryId");
    for (const event of dynamicCatalog.events) {
      expect(Object.keys(event)).not.toContain("countryId");
    }
  });
});

describe("DynamicEventCatalogSchema — casos negativos", () => {
  it("rechaza NaN o probabilidades fuera de rango", () => {
    for (const weeklyProbability of [Number.NaN, 0, 1.1]) {
      const invalid = catalogWithFirstDynamicEvent((event) => ({
        ...event,
        weeklyProbability,
      }));
      expect(DynamicEventCatalogSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("rechaza eventos con menos de 2 opciones", () => {
    const invalid = catalogWithFirstDynamicEvent((event) => ({
      ...event,
      options: event.options.slice(0, 1),
    }));
    expect(DynamicEventCatalogSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza IDs de opción duplicados dentro de un evento", () => {
    const invalid = catalogWithFirstDynamicEvent((event) => {
      const [first] = event.options;
      if (!first) throw new Error("el evento de prueba no tiene opciones");
      return { ...event, options: [first, { ...first }] };
    });
    expect(DynamicEventCatalogSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza IDs de evento duplicados", () => {
    const first = firstDynamicEvent();
    const invalid = { ...dynamicCatalog, events: [...dynamicCatalog.events, first] };
    expect(DynamicEventCatalogSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza opciones que encadenan a un evento inexistente", () => {
    const invalid = catalogWithFirstDynamicEvent((event) => {
      const [first] = event.options;
      if (!first) throw new Error("el evento de prueba no tiene opciones");
      return {
        ...event,
        options: [
          { ...first, nextEventId: "missing-follow-up" },
          ...event.options.slice(1),
        ],
      };
    });
    const parsed = DynamicEventCatalogSchema.safeParse(invalid);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((issue) => issue.path.includes("nextEventId"))).toBe(
        true,
      );
    }
  });

  it("rechaza operadores y métricas inválidas", () => {
    const invalidOperator = catalogWithFirstDynamicEvent((event) => ({
      ...event,
      triggerConditions: [
        { metric: "inflationRate", operator: "==", threshold: 0.1 },
      ],
    }));
    const invalidMetric = catalogWithFirstDynamicEvent((event) => ({
      ...event,
      triggerConditions: [
        { metric: "gdpPerCapita", operator: ">=", threshold: 1000 },
      ],
    }));
    expect(DynamicEventCatalogSchema.safeParse(invalidOperator).success).toBe(false);
    expect(DynamicEventCatalogSchema.safeParse(invalidMetric).success).toBe(false);
  });

  it("rechaza NaN en los efectos y modificadores temporales inválidos", () => {
    const nanEffect = catalogWithFirstDynamicEvent((event) => {
      const [first] = event.options;
      if (!first) throw new Error("el evento de prueba no tiene opciones");
      return {
        ...event,
        options: [
          { ...first, effects: { ...first.effects, fiscalBalanceBillionsUsd: Number.NaN } },
          ...event.options.slice(1),
        ],
      };
    });
    const emptyModifierEffects = catalogWithFirstDynamicEvent((event) => {
      const [first] = event.options;
      if (!first) throw new Error("el evento de prueba no tiene opciones");
      return {
        ...event,
        options: [
          {
            ...first,
            temporaryModifiers: [
              {
                id: "empty",
                name: "Vacío",
                description: "Sin efectos",
                durationWeeks: 4,
                effects: {},
              },
            ],
          },
          ...event.options.slice(1),
        ],
      };
    });
    const duplicateModifier = catalogWithFirstDynamicEvent((event) => {
      const [first] = event.options;
      if (!first) throw new Error("el evento de prueba no tiene opciones");
      const modifier = {
        id: "dup",
        name: "Duplicado",
        description: "Repetido",
        durationWeeks: 2,
        effects: { stability: 1 },
      };
      return {
        ...event,
        options: [
          { ...first, temporaryModifiers: [modifier, { ...modifier }] },
          ...event.options.slice(1),
        ],
      };
    });
    expect(DynamicEventCatalogSchema.safeParse(nanEffect).success).toBe(false);
    expect(DynamicEventCatalogSchema.safeParse(emptyModifierEffects).success).toBe(false);
    expect(DynamicEventCatalogSchema.safeParse(duplicateModifier).success).toBe(false);
  });
});

describe("NewsTemplateCatalogSchema — catálogo real", () => {
  it("valida el banco de plantillas y sus IDs únicos", () => {
    expect(newsCatalog.templates.length).toBeGreaterThanOrEqual(25);
    const ids = newsCatalog.templates.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("cubre todos los remitentes y categorías del Buzón", () => {
    const senders = new Set(newsCatalog.templates.map((template) => template.sender));
    for (const sender of NewsTemplateSenderSchema.options) {
      expect(senders.has(sender), sender).toBe(true);
    }
    const categories = new Set(newsCatalog.templates.map((template) => template.category));
    for (const category of NewsTemplateCategorySchema.options) {
      expect(categories.has(category), category).toBe(true);
    }
  });

  it("usa solo placeholders permitidos y sin llaves sueltas", () => {
    const allowed = new Set<string>(NEWS_TEMPLATE_PLACEHOLDERS);
    for (const template of newsCatalog.templates) {
      for (const text of [template.title, template.body]) {
        for (const match of text.matchAll(/\{([a-z_]+)\}/g)) {
          expect(allowed.has(match[1] ?? ""), `${template.id}: ${match[0]}`).toBe(true);
        }
        expect(text.replace(/\{[a-z_]+\}/g, ""), template.id).not.toMatch(/[{}]/);
      }
    }
  });
});

describe("NewsTemplateCatalogSchema — casos negativos", () => {
  it("rechaza placeholders desconocidos y llaves desbalanceadas", () => {
    const unknown = catalogWithFirstTemplate((template) => ({
      ...template,
      body: "Texto con {bogus} inválido.",
    }));
    const unbalanced = catalogWithFirstTemplate((template) => ({
      ...template,
      title: "Título con {country sin cerrar",
    }));
    expect(NewsTemplateCatalogSchema.safeParse(unknown).success).toBe(false);
    expect(NewsTemplateCatalogSchema.safeParse(unbalanced).success).toBe(false);
  });

  it("rechaza IDs duplicados y la falta de un remitente del Buzón", () => {
    const first = firstNewsTemplate();
    const duplicated = { ...newsCatalog, templates: [...newsCatalog.templates, first] };
    const withoutComercio = {
      ...newsCatalog,
      templates: newsCatalog.templates.filter((template) => template.sender !== "comercio"),
    };
    expect(NewsTemplateCatalogSchema.safeParse(duplicated).success).toBe(false);
    expect(NewsTemplateCatalogSchema.safeParse(withoutComercio).success).toBe(false);
  });
});

describe("WorldEventCatalogSchema — catálogo ampliado 2022–2026", () => {
  it("valida el catálogo y conserva los 8 eventos base de 2022", () => {
    const ids = new Set(historicalCatalog.events.map((event) => event.id));
    for (const event of base2022Catalog.events) {
      expect(ids.has(event.id), event.id).toBe(true);
    }
    expect(historicalCatalog.events.length).toBeGreaterThan(base2022Catalog.events.length);
  });

  it("cubre 2022, 2023, 2024, 2025 y 2026 con fechas dentro del rango", () => {
    const years = new Set(historicalCatalog.events.map((event) => Number(event.date.slice(0, 4))));
    for (const year of [2022, 2023, 2024, 2025, 2026]) {
      expect(years.has(year), String(year)).toBe(true);
    }
    for (const event of historicalCatalog.events) {
      expect(event.date >= "2022-01", event.id).toBe(true);
      expect(event.date <= "2026-12", event.id).toBe(true);
    }
  });

  it("solo referencia países del catálogo y no repite IDs", () => {
    const ids = historicalCatalog.events.map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const event of historicalCatalog.events) {
      for (const code of event.affectedCountries) {
        expect(ISO3_CODES.has(code), `${event.id}: ${code}`).toBe(true);
      }
    }
  });
});

describe("robustez compartida", () => {
  it("no muta los catálogos crudos al validarlos", () => {
    const dynamicSnapshot = JSON.stringify(RAW_DYNAMIC_EVENTS);
    const newsSnapshot = JSON.stringify(RAW_NEWS_TEMPLATES);
    const historicalSnapshot = JSON.stringify(RAW_EVENTS_2022_2026);
    DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS);
    NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES);
    WorldEventCatalogSchema.parse(RAW_EVENTS_2022_2026);
    expect(JSON.stringify(RAW_DYNAMIC_EVENTS)).toBe(dynamicSnapshot);
    expect(JSON.stringify(RAW_NEWS_TEMPLATES)).toBe(newsSnapshot);
    expect(JSON.stringify(RAW_EVENTS_2022_2026)).toBe(historicalSnapshot);
  });

  it("es determinista: dos validaciones producen el mismo resultado", () => {
    expect(DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS)).toEqual(dynamicCatalog);
    expect(NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES)).toEqual(newsCatalog);
    expect(WorldEventCatalogSchema.parse(RAW_EVENTS_2022_2026)).toEqual(historicalCatalog);
  });
});

describe("Cadenas de eventos ramificadas — catálogo real", () => {
  const eventsById = new Map(dynamicCatalog.events.map((event) => [event.id, event]));
  const chainIds = [
    ...new Set(
      dynamicCatalog.events.flatMap((event) => (event.chainId ? [event.chainId] : [])),
    ),
  ];
  const chainSteps = (chainId: string) =>
    dynamicCatalog.events
      .filter((event) => event.chainId === chainId)
      .sort((a, b) => (a.chainStep ?? 1) - (b.chainStep ?? 1));
  const GENERAL_CHAIN_IDS = ["tax_reform", "pacification", "imf_program", "tech_policy"];

  it("incluye al menos 4 cadenas con dos o más pasos ramificados", () => {
    expect(chainIds.length).toBeGreaterThanOrEqual(4);
    for (const chainId of chainIds) {
      const steps = chainSteps(chainId);
      expect(steps.length, chainId).toBeGreaterThanOrEqual(2);
      expect(steps[0]?.chainStep, chainId).toBe(1);
      for (const event of steps) {
        if ((event.chainStep ?? 1) >= 2) {
          expect(event.isChainFollowUp, event.id).toBe(true);
        }
      }
    }
  });

  it("todos los nextEventId existen, no retroceden y no forman ciclos", () => {
    const graph = new Map<string, string[]>();
    for (const event of dynamicCatalog.events) {
      const nextIds = event.options.flatMap((option) =>
        option.nextEventId ? [option.nextEventId] : [],
      );
      graph.set(event.id, nextIds);
      const step = event.chainStep ?? 1;
      for (const nextId of nextIds) {
        expect(nextId, event.id).not.toBe(event.id);
        const target = eventsById.get(nextId);
        expect(target, `${event.id} -> ${nextId}`).toBeDefined();
        expect(target?.chainId, `${event.id} -> ${nextId}`).toBe(event.chainId);
        expect(target?.chainStep, `${event.id} -> ${nextId}`).toBeGreaterThanOrEqual(step);
        expect(target?.chainStep, `${event.id} -> ${nextId}`).toBeLessThanOrEqual(step + 1);
      }
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (id: string): void => {
      if (visited.has(id)) return;
      if (visiting.has(id)) throw new Error(`ciclo en la cadena de eventos: ${id}`);
      visiting.add(id);
      for (const nextId of graph.get(id) ?? []) visit(nextId);
      visiting.delete(id);
      visited.add(id);
    };
    for (const id of graph.keys()) visit(id);
  });

  it("cada opción terminal cierra la cadena con banderas que impiden repetir el bucle", () => {
    for (const chainId of chainIds) {
      const steps = chainSteps(chainId);
      const first = steps[0];
      const forbids = new Set(first?.forbidsFlags ?? []);
      expect(forbids.size, chainId).toBeGreaterThan(0);

      const terminalOptions = steps.flatMap((stepEvent) =>
        stepEvent.options
          .filter((option) => option.nextEventId === undefined)
          .map((option) => ({ eventId: stepEvent.id, option })),
      );
      expect(terminalOptions.length, chainId).toBeGreaterThan(0);

      for (const { eventId, option } of terminalOptions) {
        const label = `${chainId}/${eventId}/${option.id}`;
        const sets = new Set(option.setsFlags ?? []);
        expect(sets.size, label).toBeGreaterThan(0);
        expect([...sets].some((flag) => forbids.has(flag)), label).toBe(true);
        if ((option.clearsFlags ?? []).length > 0) {
          expect([...sets].some((flag) => forbids.has(flag)), label).toBe(true);
        }
      }
    }
  });

  it("cada cadena general ramifica en al menos dos destinos distintos", () => {
    for (const chainId of GENERAL_CHAIN_IDS) {
      const branchSizes = chainSteps(chainId).map(
        (event) =>
          new Set(
            event.options.flatMap((option) => (option.nextEventId ? [option.nextEventId] : [])),
          ).size,
      );
      expect(Math.max(...branchSizes), chainId).toBeGreaterThanOrEqual(2);
    }
  });

  it("no acopla las cadenas generales a journals de un país", () => {
    const countryJournal = /^(arg|bra|chn|col|deu|esp|gbr|jpn|mex|rus|sau|usa|rdm)_/;
    for (const event of dynamicCatalog.events) {
      if (!event.chainId) continue;
      expect(event.onJournalCompleted ?? "", event.id).not.toMatch(countryJournal);
    }
  });

  it("todas las banderas de las cadenas se escriben y se consumen", () => {
    for (const chainId of GENERAL_CHAIN_IDS) {
      const steps = chainSteps(chainId);
      const written = new Set(
        steps.flatMap((event) => event.options.flatMap((option) => option.setsFlags ?? [])),
      );
      const read = new Set(
        steps.flatMap((event) => [
          ...(event.requiresFlags ?? []),
          ...(event.forbidsFlags ?? []),
        ]),
      );
      for (const flag of written) expect(read.has(flag), `${chainId}/${flag}`).toBe(true);
      for (const flag of read) expect(written.has(flag), `${chainId}/${flag}`).toBe(true);
    }
  });
});

describe("RAW_EVENTS_2000_ERA1 — combinación con el catálogo dinámico", () => {
  it("valida sin IDs duplicados ni nextEventId huérfanos", () => {
    const combined = DynamicEventCatalogSchema.parse({
      description: RAW_DYNAMIC_EVENTS.description,
      events: [...RAW_DYNAMIC_EVENTS.events, ...RAW_EVENTS_2000_ERA1.events],
    });
    const ids = combined.events.map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
    const idSet = new Set(ids);
    for (const event of combined.events) {
      for (const option of event.options) {
        if (option.nextEventId !== undefined) {
          expect(idSet.has(option.nextEventId), `${event.id}/${option.id}`).toBe(true);
        }
      }
    }
  });
});

describe("RAW_EVENTS_2000_ERA1 — arcos icónicos y cadenas sistémicas", () => {
  const ICONIC_CHAIN_IDS = [
    "arc_pacification_2000",
    "arc_dotcom_hegemony_2000",
    "arc_dragon_wto_2000",
    "arc_convertibility_2001",
    "arc_energy_motor_2000",
    "arc_beyond_oil_2000",
    "arc_emerging_logistics_2000",
    "arc_nafta_nearshoring_2000",
    "arc_euro_construction_2000",
    "arc_services_cohesion_2000",
    "arc_lost_decade_2000",
    "arc_post_soviet_rebuild_2000",
  ];
  const SYSTEMIC_CHAIN_IDS = [
    "sys_megaproject_overcost",
    "sys_megaproject_sabotage",
    "sys_megaproject_consultation",
    "sys_minister_corruption",
    "sys_minister_resignation",
    "sys_minister_triumph",
    "sys_reform_general_strike",
    "sys_reform_business_lobby",
    "sys_reform_constitutional_clash",
    "sys_currency_run",
    "sys_tech_boom",
    "sys_urban_housing_crunch",
  ];
  const eventsById = new Map(era1Catalog.events.map((event) => [event.id, event]));
  const stepsOf = (chainId: string) =>
    era1Catalog.events
      .filter((event) => event.chainId === chainId)
      .sort((a, b) => (a.chainStep ?? 1) - (b.chainStep ?? 1));

  it("valida contra Zod con IDs únicos y 2–3 opciones por evento", () => {
    const ids = era1Catalog.events.map((event) => event.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const event of era1Catalog.events) {
      expect(event.options.length, event.id).toBeGreaterThanOrEqual(2);
      expect(event.options.length, event.id).toBeLessThanOrEqual(3);
      for (const option of event.options) {
        expect(option.tradeoffSummary.length, `${event.id}/${option.id}`).toBeGreaterThan(0);
        for (const value of Object.values(option.effects)) {
          if (value !== undefined) expect(Number.isFinite(value), `${event.id}/${option.id}`).toBe(true);
        }
      }
    }
  });

  it("no contiene ninguna mención a countryId", () => {
    expect(JSON.stringify(RAW_EVENTS_2000_ERA1)).not.toContain("countryId");
    for (const event of era1Catalog.events) {
      expect(Object.keys(event), event.id).not.toContain("countryId");
    }
  });

  it("incluye los 12 arcos icónicos de 3 capítulos (36 eventos)", () => {
    let total = 0;
    for (const chainId of ICONIC_CHAIN_IDS) {
      const steps = stepsOf(chainId);
      expect(steps.length, chainId).toBe(3);
      expect(steps.map((event) => event.chainStep), chainId).toEqual([1, 2, 3]);
      total += steps.length;
    }
    expect(total).toBe(36);
  });

  it("incluye las 12 cadenas sistémicas universales con al menos 2 capítulos", () => {
    for (const chainId of SYSTEMIC_CHAIN_IDS) {
      const steps = stepsOf(chainId);
      expect(steps.length, chainId).toBeGreaterThanOrEqual(2);
      expect(steps[0]?.chainStep, chainId).toBe(1);
    }
  });

  it("todos los nextEventId existen, encadenan mismo chainId y avanzan exactamente +1 sin ciclos", () => {
    const graph = new Map<string, string[]>();
    for (const event of era1Catalog.events) {
      const nextIds = event.options.flatMap((option) =>
        option.nextEventId ? [option.nextEventId] : [],
      );
      graph.set(event.id, nextIds);
      const step = event.chainStep ?? 1;
      for (const nextId of nextIds) {
        const target = eventsById.get(nextId);
        expect(target, `${event.id} -> ${nextId}`).toBeDefined();
        expect(target?.chainId, `${event.id} -> ${nextId}`).toBe(event.chainId);
        expect(target?.chainStep, `${event.id} -> ${nextId}`).toBe(step + 1);
      }
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (id: string): void => {
      if (visited.has(id)) return;
      if (visiting.has(id)) throw new Error(`ciclo en la cadena de eventos: ${id}`);
      visiting.add(id);
      for (const nextId of graph.get(id) ?? []) visit(nextId);
      visiting.delete(id);
      visited.add(id);
    };
    for (const id of graph.keys()) visit(id);
  });

  it("marca isChainFollowUp en todos los pasos >= 2", () => {
    for (const event of era1Catalog.events) {
      if ((event.chainStep ?? 1) >= 2) {
        expect(event.isChainFollowUp, event.id).toBe(true);
      }
    }
  });

  it("cierra cada cadena con banderas en todas las opciones terminales y prohíbe repetición en paso 1", () => {
    const chainIds = [...new Set(era1Catalog.events.flatMap((event) => (event.chainId ? [event.chainId] : [])))];
    expect(chainIds.length).toBe(ICONIC_CHAIN_IDS.length + SYSTEMIC_CHAIN_IDS.length);
    for (const chainId of chainIds) {
      const steps = stepsOf(chainId);
      const first = steps[0];
      const forbids = new Set(first?.forbidsFlags ?? []);
      expect(forbids.size, chainId).toBeGreaterThan(0);
      const terminalOptions = steps.flatMap((stepEvent) =>
        stepEvent.options
          .filter((option) => option.nextEventId === undefined)
          .map((option) => ({ eventId: stepEvent.id, option })),
      );
      expect(terminalOptions.length, chainId).toBeGreaterThan(0);
      for (const { eventId, option } of terminalOptions) {
        const sets = new Set(option.setsFlags ?? []);
        const label = `${chainId}/${eventId}/${option.id}`;
        expect(sets.size, label).toBeGreaterThan(0);
        expect([...sets].some((flag) => forbids.has(flag)), label).toBe(true);
      }
    }
  });
});

describe("RAW_NEWS_TEMPLATES — plantillas Capa 1", () => {
  it("valida el catálogo con las nuevas plantillas de ministerios, megaproyectos, elecciones y crisis", () => {
    const parsed = NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES);
    const ids = new Set(parsed.templates.map((template) => template.id));
    for (const id of [
      "minister_delegated_memo_finance",
      "minister_delegated_memo_economy",
      "minister_delegated_memo_interior",
      "minister_delegated_memo_trade",
      "minister_resignation_letter",
      "news_megaproject_groundbreaking",
      "news_megaproject_phase",
      "news_city_tier_upgrade",
      "news_election_results",
      "news_coalition_change",
      "foreign_impact_global_shock",
      "foreign_impact_contagion_chain",
      "crisis_autocratic_drift_alert",
      "crisis_civil_war_countdown",
      "crisis_economic_collapse_countdown",
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
  });
});

describe("Outcomes probabilísticos y muestreo ponderado — catálogo real", () => {
  const eventsWithOutcomes = dynamicCatalog.events.flatMap((event) =>
    event.options
      .filter((option) => option.outcomes !== undefined)
      .map((option) => ({ event, option })),
  );

  it("amplía el catálogo en al menos 35 eventos nuevos", () => {
    expect(dynamicCatalog.events.length).toBeGreaterThanOrEqual(81);
  });

  it("declara cooldowns base entre 48 y 96 semanas en eventos no follow-up", () => {
    for (const event of dynamicCatalog.events) {
      const isFollowUp =
        event.isChainFollowUp === true || (event.chainStep !== undefined && event.chainStep > 1);
      if (isFollowUp) continue;
      expect(event.cooldownWeeks, event.id).toBeGreaterThanOrEqual(48);
      expect(event.cooldownWeeks, event.id).toBeLessThanOrEqual(96);
    }
  });

  it("incluye varios eventos con outcomes, riskLabel y opciones 50/50", () => {
    expect(eventsWithOutcomes.length).toBeGreaterThanOrEqual(8);
    let hasEvenSplit = false;
    let hasModifierSource = false;
    for (const { event, option } of eventsWithOutcomes) {
      expect(option.riskLabel, `${event.id}/${option.id}`).toBeDefined();
      expect(option.outcomes?.length ?? 0, `${event.id}/${option.id}`).toBeGreaterThanOrEqual(2);
      const outcomeIds = option.outcomes?.map((entry) => entry.id) ?? [];
      expect(new Set(outcomeIds).size, `${event.id}/${option.id}`).toBe(outcomeIds.length);
      for (const entry of option.outcomes ?? []) {
        expect(entry.weight, `${event.id}/${option.id}/${entry.id}`).toBeGreaterThan(0);
        expect(entry.narrativeResult.length, `${event.id}/${option.id}/${entry.id}`).toBeGreaterThan(0);
        for (const value of Object.values(entry.effects)) {
          if (value !== undefined) {
            expect(Number.isFinite(value), `${event.id}/${option.id}/${entry.id}`).toBe(true);
          }
        }
      }
      const outcomes = option.outcomes ?? [];
      if (
        outcomes.length === 2 &&
        outcomes[0]?.weight === outcomes[1]?.weight
      ) {
        hasEvenSplit = true;
      }
      if (option.modifierSource !== undefined) hasModifierSource = true;
    }
    expect(hasEvenSplit).toBe(true);
    expect(hasModifierSource).toBe(true);
  });

  it("cubre las nuevas cadenas sin ciclos ni nextEventId huérfanos", () => {
    const ids = new Set(dynamicCatalog.events.map((event) => event.id));
    const chainIds = new Set(
      dynamicCatalog.events.flatMap((event) => (event.chainId ? [event.chainId] : [])),
    );
    for (const chainId of [
      "megaproject_audit",
      "cyber_defense_chain",
      "science_breakthrough",
      "resource_sovereignty",
      "minister_hearing",
    ]) {
      expect(chainIds.has(chainId), chainId).toBe(true);
    }
    for (const event of dynamicCatalog.events) {
      for (const option of event.options) {
        if (option.nextEventId !== undefined) {
          expect(ids.has(option.nextEventId), `${event.id}/${option.id}`).toBe(true);
        }
        for (const entry of option.outcomes ?? []) {
          if (entry.nextEventId !== undefined) {
            expect(ids.has(entry.nextEventId), `${event.id}/${option.id}/${entry.id}`).toBe(true);
          }
        }
      }
    }
  });
});

describe("Outcomes probabilísticos — casos negativos", () => {
  const first = firstDynamicEvent();
  const baseOption = first.options[0];
  if (baseOption === undefined) throw new Error("el evento base no tiene opciones");
  const validOutcome = {
    id: "ok",
    weight: 1,
    narrativeResult: "Resultado válido",
    effects: {},
  };
  const withOptions = (options: unknown[]): unknown => ({
    ...dynamicCatalog,
    events: dynamicCatalog.events.map((event, index) =>
      index === 0 ? { ...event, options } : event,
    ),
  });

  it("rechaza outcomes con peso inválido, menos de dos o IDs duplicados", () => {
    const zeroWeight = withOptions([
      { ...baseOption, outcomes: [{ ...validOutcome, weight: 0 }, { ...validOutcome, id: "bad" }] },
      ...first.options.slice(1),
    ]);
    const singleOutcome = withOptions([
      { ...baseOption, outcomes: [validOutcome] },
      ...first.options.slice(1),
    ]);
    const duplicateIds = withOptions([
      { ...baseOption, outcomes: [validOutcome, { ...validOutcome }] },
      ...first.options.slice(1),
    ]);
    expect(DynamicEventCatalogSchema.safeParse(zeroWeight).success).toBe(false);
    expect(DynamicEventCatalogSchema.safeParse(singleOutcome).success).toBe(false);
    expect(DynamicEventCatalogSchema.safeParse(duplicateIds).success).toBe(false);
  });

  it("rechaza riskLabel/modifierSource inválidos y campos desconocidos en outcomes", () => {
    const badRisk = withOptions([
      {
        ...baseOption,
        outcomes: [validOutcome, { ...validOutcome, id: "alt" }],
        riskLabel: "seguro",
      },
      ...first.options.slice(1),
    ]);
    const badSource = withOptions([
      {
        ...baseOption,
        outcomes: [validOutcome, { ...validOutcome, id: "alt" }],
        modifierSource: "clima",
      },
      ...first.options.slice(1),
    ]);
    const extraField = withOptions([
      {
        ...baseOption,
        outcomes: [{ ...validOutcome, spoiler: 0.5 }, { ...validOutcome, id: "alt" }],
      },
      ...first.options.slice(1),
    ]);
    expect(DynamicEventCatalogSchema.safeParse(badRisk).success).toBe(false);
    expect(DynamicEventCatalogSchema.safeParse(badSource).success).toBe(false);
    expect(DynamicEventCatalogSchema.safeParse(extraField).success).toBe(false);
  });

  it("rechaza nextEventId huérfanos en outcomes y ciclos de cadena", () => {
    const orphan = withOptions([
      {
        ...baseOption,
        outcomes: [
          { ...validOutcome, nextEventId: "missing_outcome_target" },
          { ...validOutcome, id: "alt" },
        ],
      },
      ...first.options.slice(1),
    ]);
    const orphanParsed = DynamicEventCatalogSchema.safeParse(orphan);
    expect(orphanParsed.success).toBe(false);
    if (!orphanParsed.success) {
      expect(orphanParsed.error.issues.some((issue) => issue.path.includes("nextEventId"))).toBe(
        true,
      );
    }

    const cyclic = {
      description: "Ciclo de prueba",
      events: [
        {
          ...first,
          id: "cycle-a",
          chainId: "cycle",
          chainStep: 1,
          options: [
            { ...baseOption, id: "to-b", nextEventId: "cycle-b" },
            { ...baseOption, id: "other" },
          ],
        },
        {
          ...first,
          id: "cycle-b",
          chainId: "cycle",
          chainStep: 2,
          isChainFollowUp: true,
          options: [
            { ...baseOption, id: "to-a", nextEventId: "cycle-a" },
            { ...baseOption, id: "other" },
          ],
        },
      ],
    };
    const parsed = DynamicEventCatalogSchema.safeParse(cyclic);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues.some((issue) => issue.message.includes("ciclo"))).toBe(true);
    }
  });
});
