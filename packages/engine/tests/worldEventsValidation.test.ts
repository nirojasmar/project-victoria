import { describe, expect, it } from "vitest";
import EVENTS from "../../data/events_2022.json";
import { WorldEventCatalogSchema } from "../src/schema/worldEvents";
import type { WorldEvent, WorldEventCatalog } from "../src/schema/worldEvents";

const catalog = WorldEventCatalogSchema.parse(EVENTS);

function firstEvent(): WorldEvent {
  const [event] = catalog.events;
  if (!event) throw new Error("el catálogo de prueba está vacío");
  return event;
}

/** Copia el catálogo sustituyendo el primer evento por el resultado de `patch`. */
function catalogWithFirstEvent(patch: (event: WorldEvent) => unknown): unknown {
  return {
    ...catalog,
    events: catalog.events.map((event, index) => (index === 0 ? patch(event) : event)),
  };
}

describe("WorldEventCatalogSchema", () => {
  it("valida el catálogo real con los 8 eventos de 2022", () => {
    expect(catalog.events).toHaveLength(8);
    expect(catalog.events.map((event) => event.id)).toEqual([
      "rus_ukr_invasion_2022",
      "deu_zeitenwende_2022",
      "esp_sahara_algeria_2022",
      "chn_covid_zero_2022",
      "col_election_2022",
      "gbr_exec_turbulence_2022",
      "jpn_defense_shift_2022",
      "bra_election_2022",
    ]);
  });

  it("tipa los efectos globales y por país del evento real de invasión", () => {
    const invasion = catalog.events.find((event) => event.id === "rus_ukr_invasion_2022");
    expect(invasion?.suggestedEffects.globalOilPriceMultiplier).toBe(1.35);
    expect(invasion?.suggestedEffects.DEU?.energyInfraShock).toBe(-8);
    expect(invasion?.suggestedEffects.RUS?.tariffAndSanctionPenalty).toBe(0.25);
  });

  it("acepta flags booleanos y montos especiales de defensa", () => {
    const zeitenwende = catalog.events.find((event) => event.id === "deu_zeitenwende_2022");
    expect(zeitenwende?.suggestedEffects.DEU?.specialDefenseFundBillionsUsd).toBe(108);
    expect(zeitenwende?.suggestedEffects.DEU?.energyTransitionPriority).toBe(true);
  });

  it("rechaza una fecha con mes fuera de 01-12", () => {
    const invalid = catalogWithFirstEvent((event) => ({ ...event, date: "2022-13" }));
    expect(WorldEventCatalogSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza un multiplicador de petróleo negativo o nulo", () => {
    for (const multiplier of [-1.35, 0]) {
      const invalid = catalogWithFirstEvent((event) => ({
        ...event,
        suggestedEffects: { ...event.suggestedEffects, globalOilPriceMultiplier: multiplier },
      }));
      expect(WorldEventCatalogSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("rechaza un efecto de país desconocido", () => {
    const invalid = catalogWithFirstEvent((event) => ({
      ...event,
      suggestedEffects: { DEU: { bogusEffect: 1 } },
    }));
    expect(WorldEventCatalogSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza una clave de efecto que no es un código ISO3", () => {
    const invalid = catalogWithFirstEvent((event) => ({
      ...event,
      suggestedEffects: { deu: { socialStabilityDelta: -1 } },
    }));
    expect(WorldEventCatalogSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza un efecto con tipo incorrecto o un campo extra en el evento", () => {
    const invalidEffect = catalogWithFirstEvent((event) => ({
      ...event,
      suggestedEffects: { DEU: { energyTransitionPriority: "sí" } },
    }));
    const extraField = catalogWithFirstEvent((event) => ({ ...event, extra: true }));
    expect(WorldEventCatalogSchema.safeParse(invalidEffect).success).toBe(false);
    expect(WorldEventCatalogSchema.safeParse(extraField).success).toBe(false);
  });

  it("rechaza un catálogo sin eventos o sin descripción", () => {
    const noEvents: WorldEventCatalog = { ...catalog, events: [] };
    const noDescription = { ...catalog, description: "" };
    expect(WorldEventCatalogSchema.safeParse(noEvents).success).toBe(false);
    expect(WorldEventCatalogSchema.safeParse(noDescription).success).toBe(false);
  });

  it("rechaza un evento sin países afectados", () => {
    const invalid = catalogWithFirstEvent((event) => ({ ...event, affectedCountries: [] }));
    expect(WorldEventCatalogSchema.safeParse(invalid).success).toBe(false);
  });

  it("rechaza un evento con países afectados duplicados", () => {
    const invalid = catalogWithFirstEvent((event) => ({
      ...event,
      affectedCountries: [event.affectedCountries[0], event.affectedCountries[0]],
    }));
    const result = WorldEventCatalogSchema.safeParse(invalid);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["events", 0, "affectedCountries"]);
    }
  });

  it("rechaza un catálogo con IDs de evento duplicados", () => {
    const [first] = catalog.events;
    if (!first) throw new Error("el catálogo de prueba está vacío");
    const duplicated = { ...catalog, events: [...catalog.events, first] };
    const result = WorldEventCatalogSchema.safeParse(duplicated);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["events", catalog.events.length, "id"]);
    }
  });

  it("no muta el catálogo original al validarlo", () => {
    const snapshot = JSON.stringify(EVENTS);
    WorldEventCatalogSchema.parse(EVENTS);
    expect(JSON.stringify(EVENTS)).toBe(snapshot);
  });

  it("es determinista: dos validaciones producen el mismo resultado", () => {
    expect(WorldEventCatalogSchema.parse(EVENTS)).toEqual(catalog);
    expect(firstEvent().id).toBe("rus_ukr_invasion_2022");
  });
});
