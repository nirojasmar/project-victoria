import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { annualToWeeklyRate } from "../src/core/math";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import {
  DynamicEventCatalogSchema,
  type DynamicEvent,
  type DynamicEventCatalog,
  type DynamicEventOption,
  type DynamicEventTemporaryModifier,
} from "../src/schema/interactiveEvents";
import { stepInteractiveEvents } from "../src/systems/interactiveEvents";
import { JournalEntrySchema } from "../src/schema/journal";
import { RAW_DYNAMIC_EVENTS } from "@victoria/data";

const PROFILES: CountryProfile[] = [COL, RDM, USA].map((raw) =>
  CountryProfileSchema.parse(raw),
);

const config = (
  interactiveEvents?: { [K in keyof EngineConfig["interactiveEvents"]]?: number },
): EngineConfig =>
  ({
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
    ...(interactiveEvents !== undefined
      ? {
          interactiveEvents: {
            ...ENGINE_CONFIG.interactiveEvents,
            ...interactiveEvents,
          },
        }
      : {}),
  }) as unknown as EngineConfig;

function makeWorld(playerCountryId?: string) {
  return createInitialWorldState(PROFILES, {
    config: config(),
    ...(playerCountryId !== undefined ? { playerCountryId } : {}),
  });
}

function option(
  id: string,
  effects: DynamicEventOption["effects"] = {},
  temporaryModifiers: DynamicEventOption["temporaryModifiers"] = [],
): DynamicEventOption {
  return {
    id,
    label: `Opción ${id}`,
    description: "Descripción de prueba",
    tradeoffSummary: "Compromiso de prueba",
    effects,
    temporaryModifiers,
  };
}

function event(
  partial: Partial<DynamicEvent> & Pick<DynamicEvent, "id" | "options">,
): DynamicEvent {
  return {
    title: `Evento ${partial.id}`,
    description: "Evento de prueba",
    category: "economy",
    triggerConditions: [],
    weeklyProbability: 1,
    cooldownWeeks: 0,
    ...partial,
  };
}

function catalog(events: DynamicEvent[]): DynamicEventCatalog {
  return DynamicEventCatalogSchema.parse({ description: "Catálogo de prueba", events });
}

describe("stepInteractiveEvents", () => {
  it("es determinista con la misma semilla y no muta la entrada", () => {
    const world = makeWorld("COL");
    const snapshot = structuredClone(world);
    const dynamicEvents = catalog([
      event({
        id: "probabilistic",
        options: [option("a"), option("b")],
        weeklyProbability: 0.5,
        cooldownWeeks: 3,
      }),
    ]);

    const first = stepInteractiveEvents(
      world,
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("misma-semilla"),
    );
    const second = stepInteractiveEvents(
      world,
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("misma-semilla"),
    );

    expect(first.world).toEqual(second.world);
    expect(first.effects).toEqual(second.effects);
    expect(world).toEqual(snapshot);
  });

  it("diverge con semillas distintas según el sorteo de probabilidad", () => {
    const world = makeWorld("COL");
    const seedA = "semilla-alfa";
    const seedB = "semilla-beta";
    const valueA = createRng(seedA).next();
    const valueB = createRng(seedB).next();
    expect(valueA).not.toBe(valueB);
    const dynamicEvents = catalog([
      event({
        id: "coin",
        options: [option("a"), option("b")],
        weeklyProbability: (valueA + valueB) / 2,
        cooldownWeeks: 10,
      }),
    ]);

    const first = stepInteractiveEvents(
      world,
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng(seedA),
    );
    const second = stepInteractiveEvents(
      world,
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng(seedB),
    );

    expect(first.triggered.length).not.toBe(second.triggered.length);
    expect(first.triggered.length + second.triggered.length).toBe(1);
  });

  it("evalúa condiciones de país, sectoriales y globales", () => {
    const world = makeWorld();
    const col = world.countries.COL;
    expect(col).toBeDefined();
    if (col === undefined) {
      return;
    }

    const dynamicEvents = catalog([
      event({
        id: "country-true",
        triggerConditions: [
          { metric: "governmentApproval", operator: ">=", threshold: col.politics.governmentApproval },
        ],
        options: [option("a"), option("b")],
      }),
      event({
        id: "country-false",
        triggerConditions: [{ metric: "socialStability", operator: ">", threshold: 100 }],
        options: [option("a"), option("b")],
      }),
      event({
        id: "sector-true",
        triggerConditions: [
          {
            metric: "agricultureShare",
            operator: ">=",
            threshold: col.economy.sectors.agriculture,
          },
        ],
        options: [option("a"), option("b")],
      }),
      event({
        id: "global-true",
        triggerConditions: [
          { metric: "globalOilPriceIndex", operator: "<=", threshold: world.global.globalOilPriceIndex },
        ],
        options: [option("a"), option("b")],
      }),
      event({
        id: "global-false",
        triggerConditions: [
          {
            metric: "globalDemandGrowthAnnual",
            operator: ">",
            threshold: world.global.globalDemandGrowthAnnual + 1,
          },
        ],
        options: [option("a"), option("b")],
      }),
    ]);

    const result = stepInteractiveEvents(
      world,
      {
        catalog: dynamicEvents,
        playerCountryId: "COL",
        config: config({ minWeeksBetweenEvents: 0, maxNewEventsPerCountryPerTick: 3 }),
      },
      createRng("condiciones"),
    );
    const triggeredIds = result.triggered.map((pending) => pending.eventId);

    expect(triggeredIds).toContain("country-true");
    expect(triggeredIds).toContain("sector-true");
    expect(triggeredIds).toContain("global-true");
    expect(triggeredIds).not.toContain("country-false");
    expect(triggeredIds).not.toContain("global-false");
  });

  it("respeta cooldownWeeks de forma estricta", () => {
    const dynamicEvents = catalog([
      event({ id: "cooldown", options: [option("a"), option("b")], cooldownWeeks: 2 }),
    ]);
    const cfg = config({ minWeeksBetweenEvents: 0 });

    const tick0 = stepInteractiveEvents(
      makeWorld(),
      { catalog: dynamicEvents, config: cfg },
      createRng("cooldown"),
    );
    // Sin jugador, COL y USA resuelven como IA; RDM no es jugable.
    expect(tick0.resolved.filter((resolved) => resolved.eventId === "cooldown")).toHaveLength(2);

    const tick1 = stepInteractiveEvents(
      { ...tick0.world, tick: 1 },
      { catalog: dynamicEvents, config: cfg },
      createRng("cooldown"),
    );
    expect(tick1.resolved.filter((resolved) => resolved.eventId === "cooldown")).toHaveLength(0);

    const tick2 = stepInteractiveEvents(
      { ...tick1.world, tick: 2 },
      { catalog: dynamicEvents, config: cfg },
      createRng("cooldown"),
    );
    expect(tick2.resolved.filter((resolved) => resolved.eventId === "cooldown")).toHaveLength(2);
  });

  it("dispara como máximo un evento nuevo por país y tick", () => {
    const dynamicEvents = catalog([
      event({ id: "uno", options: [option("a"), option("b")] }),
      event({ id: "dos", options: [option("a"), option("b")] }),
    ]);

    const result = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("cap"),
    );

    expect(result.triggered.filter((pending) => pending.countryId === "COL")).toHaveLength(1);
  });

  it("aplica la pausa mínima global entre eventos del mismo país", () => {
    const dynamicEvents = catalog([
      event({ id: "uno", options: [option("a"), option("b")] }),
      event({ id: "dos", options: [option("a"), option("b")] }),
    ]);
    const options = { catalog: dynamicEvents, playerCountryId: "COL", config: config() };

    const tick0 = stepInteractiveEvents(makeWorld("COL"), options, createRng("pausa-global"));
    expect(tick0.triggered.map((pending) => pending.eventId)).toEqual(["uno"]);

    for (const tick of [1, 7]) {
      const expected = stepInteractiveEvents(
        { ...tick0.world, tick },
        options,
        createRng("pausa-global"),
      );
      expect(expected.triggered).toHaveLength(0);
    }

    const tick8 = stepInteractiveEvents(
      { ...tick0.world, tick: 8 },
      options,
      createRng("pausa-global"),
    );
    expect(tick8.triggered.map((pending) => pending.eventId)).toEqual(["dos"]);
  });

  it("deriva la pausa global de guardados antiguos (solo cooldowns por evento)", () => {
    const dynamicEvents = catalog([
      event({ id: "viejo", options: [option("a"), option("b")], cooldownWeeks: 10 }),
      event({ id: "nuevo", options: [option("a"), option("b")] }),
    ]);
    const options = { catalog: dynamicEvents, playerCountryId: "COL", config: config() };
    // Guardado antiguo: el evento 'viejo' se disparó en el tick 3 (expira en 13).
    const legacy = {
      ...makeWorld("COL"),
      tick: 5,
      interactiveEventCooldowns: { COL: { viejo: 13 } },
    };

    const blocked = stepInteractiveEvents(legacy, options, createRng("legado"));
    expect(blocked.triggered).toHaveLength(0);

    // En el tick 11 la pausa global (8) ya venció, aunque 'viejo' siga en cooldown propio.
    const allowed = stepInteractiveEvents({ ...legacy, tick: 11 }, options, createRng("legado"));
    expect(allowed.triggered.map((pending) => pending.eventId)).toEqual(["nuevo"]);
  });

  it("ritmo plurianual con catálogo real: sin eventos en semanas consecutivas", () => {
    const dynamicEvents = DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS);
    let world = makeWorld();
    const rng = createRng("frecuencia-eventos");
    const usaTicks: number[] = [];

    for (let tick = 0; tick < 416; tick += 1) {
      const result = stepInteractiveEvents(
        { ...world, tick },
        { catalog: dynamicEvents, config: config() },
        rng,
      );
      world = result.world;
      for (const resolved of result.resolved) {
        if (resolved.countryId === "USA") {
          usaTicks.push(tick);
        }
      }
    }

    for (let index = 1; index < usaTicks.length; index += 1) {
      expect(usaTicks[index]! - usaTicks[index - 1]!).toBeGreaterThanOrEqual(
        ENGINE_CONFIG.interactiveEvents.minWeeksBetweenEvents,
      );
    }
    // Objetivo de calibración: ~1 evento cada 8-16 semanas (26-52 en 416 ticks);
    // la cota inferior es holgada porque el mundo estático limita los eventos elegibles de USA.
    expect(usaTicks.length).toBeGreaterThanOrEqual(20);
    expect(usaTicks.length).toBeLessThanOrEqual(52);
  });

  it("produce estados divergentes y trazables según la opción elegida", () => {
    const dynamicEvents = catalog([
      event({
        id: "choice",
        options: [
          option("a", { governmentApprovalDelta: 5, socialStabilityDelta: 2 }),
          option("b", { governmentApprovalDelta: -5, socialStabilityDelta: -2 }),
        ],
        cooldownWeeks: 10,
      }),
    ]);

    const pendingWorld = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("eleccion"),
    ).world;
    const pending = pendingWorld.pendingEvents.find((candidate) => candidate.eventId === "choice");
    expect(pending).toBeDefined();
    if (pending === undefined) {
      return;
    }

    const runA = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "a" }, config: config() },
      createRng("eleccion"),
    );
    const runB = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "b" }, config: config() },
      createRng("eleccion"),
    );

    const approvalA = runA.world.countries.COL?.politics.governmentApproval ?? 0;
    const approvalB = runB.world.countries.COL?.politics.governmentApproval ?? 0;
    expect(approvalA).toBeGreaterThan(approvalB);
    expect(runA.resolved[0]?.resolvedBy).toBe("player");
    expect(runB.resolved[0]?.resolvedBy).toBe("player");
    expect(runA.resolved[0]?.optionId).toBe("a");
    expect(runB.resolved[0]?.optionId).toBe("b");

    const effectA = runA.effects.find(
      (effect) => effect.countryId === "COL" && effect.metric === "governmentApproval",
    );
    const effectB = runB.effects.find(
      (effect) => effect.countryId === "COL" && effect.metric === "governmentApproval",
    );
    expect(effectA?.delta).toBeCloseTo(5, 6);
    expect(effectB?.delta).toBeCloseTo(-5, 6);
    expect(runA.world.pendingEvents.some((item) => item.instanceId === pending.instanceId)).toBe(
      false,
    );
  });

  it("activa y expira modificadores temporales tras durationWeeks", () => {
    const temporary: DynamicEventTemporaryModifier = {
      id: "boom",
      name: "Auge temporal",
      description: "Impulso de inversión",
      durationWeeks: 2,
      effects: { investmentClimate: 10 },
    };
    const dynamicEvents = catalog([
      event({
        id: "temporary",
        options: [option("a", {}, [temporary]), option("b")],
        cooldownWeeks: 10,
      }),
    ]);

    const pendingWorld = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("temporal"),
    ).world;
    const pending = pendingWorld.pendingEvents.find((candidate) => candidate.eventId === "temporary");
    expect(pending).toBeDefined();
    if (pending === undefined) {
      return;
    }

    const chosen = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "a" }, config: config() },
      createRng("temporal"),
    );
    const colModifiers = chosen.world.activeTemporaryModifiers.filter(
      (modifier) => modifier.countryId === "COL",
    );
    expect(colModifiers).toHaveLength(1);
    const structural = chosen.world.countries.COL?.structuralModifiers.find((modifier) =>
      modifier.id.startsWith("temp:"),
    );
    expect(structural?.effects.investmentClimate).toBe(10);

    const tick1 = stepInteractiveEvents(
      { ...chosen.world, tick: 1 },
      { config: config() },
      createRng("temporal"),
    );
    expect(
      tick1.world.activeTemporaryModifiers.some((modifier) => modifier.countryId === "COL"),
    ).toBe(true);
    expect(
      tick1.world.countries.COL?.structuralModifiers.some(
        (modifier) => modifier.id === structural?.id,
      ),
    ).toBe(true);

    const tick2 = stepInteractiveEvents(
      { ...tick1.world, tick: 2 },
      { config: config() },
      createRng("temporal"),
    );
    expect(
      tick2.world.activeTemporaryModifiers.some((modifier) => modifier.countryId === "COL"),
    ).toBe(false);
    expect(
      tick2.world.countries.COL?.structuralModifiers.some(
        (modifier) => modifier.id === structural?.id,
      ),
    ).toBe(false);
  });

  it("refleja los modificadores temporales en el informe del tick siguiente", () => {
    const temporary: DynamicEventTemporaryModifier = {
      id: "invest",
      name: "Impulso de inversión",
      description: "Mejora temporal del clima",
      durationWeeks: 4,
      effects: { investmentClimate: 10 },
    };
    const dynamicEvents = catalog([
      event({
        id: "invest-event",
        options: [option("a", {}, [temporary]), option("b")],
        cooldownWeeks: 10,
      }),
    ]);

    const pendingWorld = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("informe"),
    ).world;
    const pending = pendingWorld.pendingEvents.find(
      (candidate) => candidate.eventId === "invest-event",
    );
    expect(pending).toBeDefined();
    if (pending === undefined) {
      return;
    }
    const chosen = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "a" }, config: config() },
      createRng("informe"),
    );

    const result = stepWorld(chosen.world, {}, createRng("siguiente"), { config: config() });
    const drivers = result.report.countries.COL?.investmentClimate.drivers ?? [];
    expect(drivers.some((driver) => driver.id.startsWith("structural_modifier:temp:"))).toBe(true);
  });

  it("resuelve automáticamente los eventos IA sin añadirlos a pendientes", () => {
    const dynamicEvents = catalog([
      event({
        id: "ai-event",
        options: [
          option("a", { governmentApprovalDelta: 3 }),
          option("b", { governmentApprovalDelta: -3 }),
        ],
        cooldownWeeks: 10,
      }),
    ]);

    const first = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("ia"),
    );
    const second = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("ia"),
    );

    expect(first.resolved).toEqual(second.resolved);
    const aiResolved = first.resolved.filter((resolved) => resolved.countryId === "USA");
    expect(aiResolved).toHaveLength(1);
    expect(aiResolved[0]?.resolvedBy).toBe("ai");
    expect(first.world.pendingEvents.some((pending) => pending.countryId === "USA")).toBe(false);
    expect(first.resolved.some((resolved) => resolved.countryId === "RDM")).toBe(false);
    expect(first.world.pendingEvents.some((pending) => pending.countryId === "COL")).toBe(true);
  });

  it("ignora elecciones inválidas y acota efectos fuera de rango", () => {
    const extreme = option("extreme", {
      governmentApprovalDelta: 1e9,
      socialStabilityDelta: -1e9,
      debtBillionsUsd: -1e12,
      reservesBillionsUsd: -1e12,
      exchangeRateShock: 1e9,
      inflationShock: 1e9,
      bondYieldShock: 1e9,
      gdpGrowthShock: 1e9,
      energyInfraDelta: 1e9,
    });
    const dynamicEvents = catalog([
      event({
        id: "safety",
        options: [extreme, option("safe")],
        cooldownWeeks: 10,
      }),
    ]);

    const pendingWorld = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("seguridad"),
    ).world;
    const pending = pendingWorld.pendingEvents.find((candidate) => candidate.eventId === "safety");
    expect(pending).toBeDefined();
    if (pending === undefined) {
      return;
    }

    const invalid = stepInteractiveEvents(
      pendingWorld,
      {
        eventChoices: { [pending.instanceId]: "no-existe", "instancia-inexistente": "a" },
        config: config(),
      },
      createRng("seguridad"),
    );
    expect(invalid.resolved).toHaveLength(0);
    expect(invalid.world.pendingEvents.some((item) => item.instanceId === pending.instanceId)).toBe(
      true,
    );
    expect(invalid.world).toEqual(pendingWorld);

    const applied = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "extreme" }, config: config() },
      createRng("seguridad"),
    );
    const country = applied.world.countries.COL;
    expect(country).toBeDefined();
    if (country === undefined) {
      return;
    }
    const runtime = config();
    expect(country.politics.governmentApproval).toBeLessThanOrEqual(runtime.politics.maxIndex);
    expect(country.politics.socialStability).toBeGreaterThanOrEqual(runtime.politics.minIndex);
    expect(country.fiscal.debtBillionsUsd).toBeGreaterThanOrEqual(0);
    expect(country.fiscal.reservesBillionsUsd).toBeGreaterThanOrEqual(0);
    expect(country.economy.exchangeRateIndex).toBeGreaterThanOrEqual(
      runtime.crises.minExchangeRateIndex,
    );
    expect(country.economy.inflationRate).toBeLessThanOrEqual(runtime.inflation.maxRate);
    expect(country.fiscal.bondYield10y).toBeLessThanOrEqual(runtime.crises.maxBondYield);
    for (const value of Object.values(country.economy)) {
      if (typeof value === "number") {
        expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  it("convierte gdpGrowthShock anual a tasa semanal y sincroniza debtToGdpRatio", () => {
    const dynamicEvents = catalog([
      event({
        id: "gdp-annual",
        options: [option("a", { gdpGrowthShock: 0.12 }), option("b")],
        cooldownWeeks: 10,
      }),
    ]);
    const pendingWorld = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("gdp-anual"),
    ).world;
    const before = pendingWorld.countries.COL;
    const pending = pendingWorld.pendingEvents.find(
      (candidate) => candidate.eventId === "gdp-annual",
    );
    expect(before).toBeDefined();
    expect(pending).toBeDefined();
    if (before === undefined || pending === undefined) {
      return;
    }

    const chosen = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "a" }, config: config() },
      createRng("gdp-anual"),
    );
    const after = chosen.world.countries.COL;
    if (after === undefined) throw new Error("COL ausente");

    const applied = after.lastMonthlyGdpGrowth - before.lastMonthlyGdpGrowth;
    expect(applied).toBeCloseTo(annualToWeeklyRate(0.12), 12);
    expect(applied).toBeLessThan(0.01);
    expect(after.fiscal.debtToGdpRatio).toBeCloseTo(
      after.fiscal.debtBillionsUsd / after.economy.gdpBillionsUsd,
      12,
    );
    expect(
      chosen.effects.some(
        (effect) => effect.countryId === "COL" && effect.metric === "debtToGdpRatio",
      ),
    ).toBe(true);
  });

  it("persiste el costo fiscal en la deuda y evita doble conteo", () => {
    const dynamicEvents = catalog([
      event({
        id: "fiscal-shock",
        options: [
          option("only", { fiscalBalanceBillionsUsd: -3 }),
          option("both", { fiscalBalanceBillionsUsd: -3, debtBillionsUsd: 3 }),
        ],
        cooldownWeeks: 10,
      }),
    ]);
    const pendingWorld = stepInteractiveEvents(
      makeWorld("COL"),
      { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
      createRng("fiscal"),
    ).world;
    const before = pendingWorld.countries.COL;
    const pending = pendingWorld.pendingEvents.find(
      (candidate) => candidate.eventId === "fiscal-shock",
    );
    expect(before).toBeDefined();
    expect(pending).toBeDefined();
    if (before === undefined || pending === undefined) {
      return;
    }

    const only = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "only" }, config: config() },
      createRng("fiscal"),
    );
    const onlyCountry = only.world.countries.COL;
    if (onlyCountry === undefined) throw new Error("COL ausente");
    expect(onlyCountry.fiscal.debtBillionsUsd - before.fiscal.debtBillionsUsd).toBeCloseTo(3, 9);
    expect(onlyCountry.fiscal.debtToGdpRatio).toBeCloseTo(
      onlyCountry.fiscal.debtBillionsUsd / onlyCountry.economy.gdpBillionsUsd,
      12,
    );
    expect(
      only.effects.some(
        (effect) => effect.countryId === "COL" && effect.metric === "debtToGdpRatio",
      ),
    ).toBe(true);

    const both = stepInteractiveEvents(
      pendingWorld,
      { eventChoices: { [pending.instanceId]: "both" }, config: config() },
      createRng("fiscal"),
    );
    const bothCountry = both.world.countries.COL;
    if (bothCountry === undefined) throw new Error("COL ausente");
    expect(bothCountry.fiscal.debtBillionsUsd - before.fiscal.debtBillionsUsd).toBeCloseTo(3, 9);
  });

  it("acota el tipo de cambio al piso compartido y consolida range_cap", () => {
    const dynamicEvents = catalog([
      event({
        id: "fx-floor",
        options: [option("a", { exchangeRateShock: -1e9 }), option("b")],
        cooldownWeeks: 10,
      }),
    ]);
    const runtime = config();
    const triggered = stepWorld(makeWorld("COL"), {}, createRng("fx-piso"), {
      config: runtime,
      dynamicEventCatalog: dynamicEvents,
      playerCountryId: "COL",
    });
    const pending = triggered.world.pendingEvents[0];
    expect(pending).toBeDefined();
    if (pending === undefined) {
      return;
    }

    const resolved = stepWorld(triggered.world, {}, createRng("fx-piso"), {
      config: runtime,
      dynamicEventCatalog: dynamicEvents,
      eventChoices: { [pending.instanceId]: "a" },
      playerCountryId: "COL",
    });
    const state = resolved.world.countries.COL;
    const metric = resolved.report.countries.COL?.exchangeRateIndex;
    expect(state).toBeDefined();
    expect(metric).toBeDefined();
    if (state === undefined || metric === undefined) {
      return;
    }
    expect(state.economy.exchangeRateIndex).toBe(runtime.crises.minExchangeRateIndex);
    expect(metric.value).toBe(state.economy.exchangeRateIndex);
    const driverIds = metric.drivers.map((driver) => driver.id);
    expect(new Set(driverIds).size).toBe(driverIds.length);
    expect(driverIds.filter((id) => id === "range_cap").length).toBeLessThanOrEqual(1);
  });

  it("escala los shocks negativos según la dificultad", () => {
    const dynamicEvents = catalog([
      event({
        id: "difficulty-shock",
        options: [option("a", { governmentApprovalDelta: -10 }), option("b")],
        cooldownWeeks: 10,
      }),
    ]);
    const approvalAfter = (difficulty: "easy" | "standard" | "hard"): number => {
      const pendingWorld = stepInteractiveEvents(
        { ...makeWorld("COL"), difficulty },
        { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
        createRng("dificultad"),
      ).world;
      const pending = pendingWorld.pendingEvents.find(
        (candidate) => candidate.eventId === "difficulty-shock",
      );
      if (pending === undefined) throw new Error("Evento no disparado");
      const chosen = stepInteractiveEvents(
        pendingWorld,
        { eventChoices: { [pending.instanceId]: "a" }, config: config() },
        createRng("dificultad"),
      );
      const country = chosen.world.countries.COL;
      if (country === undefined) throw new Error("COL ausente");
      return country.politics.governmentApproval;
    };

    const initialApproval = makeWorld("COL").countries.COL?.politics.governmentApproval ?? 0;
    expect(approvalAfter("standard")).toBeCloseTo(initialApproval - 10, 6);
    expect(approvalAfter("easy")).toBeGreaterThan(approvalAfter("standard"));
    expect(approvalAfter("hard")).toBeLessThan(approvalAfter("standard"));
  });

  it("integra disparo y resolución en stepWorld y en el informe", () => {
    const dynamicEvents = catalog([
      event({
        id: "integrated",
        options: [
          option("a", { governmentApprovalDelta: 4 }),
          option("b", { governmentApprovalDelta: -4 }),
        ],
        cooldownWeeks: 10,
      }),
    ]);
    const runtime = config();
    const initial = makeWorld("COL");

    const triggered = stepWorld(initial, {}, createRng("integracion"), {
      config: runtime,
      dynamicEventCatalog: dynamicEvents,
      playerCountryId: "COL",
    });
    expect(triggered.report.interactiveEvents?.triggered).toHaveLength(1);
    expect(triggered.world.pendingEvents).toHaveLength(1);
    const pending = triggered.world.pendingEvents[0];
    expect(pending).toBeDefined();
    if (pending === undefined) {
      return;
    }

    const resolved = stepWorld(
      triggered.world,
      {},
      createRng("integracion"),
      {
        config: runtime,
        dynamicEventCatalog: dynamicEvents,
        eventChoices: { [pending.instanceId]: "a" },
        playerCountryId: "COL",
      },
    );
    expect(resolved.report.interactiveEvents?.resolved).toHaveLength(1);
    expect(resolved.report.interactiveEvents?.resolved[0]?.optionId).toBe("a");
    expect(resolved.world.pendingEvents).toHaveLength(0);
    const drivers = resolved.report.countries.COL?.governmentApproval.drivers ?? [];
    expect(drivers.some((driver) => driver.id.startsWith("interactive_event:"))).toBe(true);

    const alternative = stepWorld(
      triggered.world,
      {},
      createRng("integracion"),
      {
        config: runtime,
        dynamicEventCatalog: dynamicEvents,
        eventChoices: { [pending.instanceId]: "b" },
        playerCountryId: "COL",
      },
    );
    const approvalA = resolved.report.countries.COL?.governmentApproval.value ?? 0;
    const approvalB = alternative.report.countries.COL?.governmentApproval.value ?? 0;
    expect(approvalA).toBeGreaterThan(approvalB);
    // El reporte debe reflejar exactamente el estado final también con drivers base.
    expect(approvalA).toBeCloseTo(
      resolved.world.countries.COL?.politics.governmentApproval ?? 0,
      10,
    );
    expect(
      alternative.report.countries.COL?.governmentApproval.drivers.some((driver) =>
        driver.id.startsWith("interactive_event:"),
      ),
    ).toBe(true);
  });

  it("mantiene la trayectoria sin catálogo y expone eventos vacíos", () => {
    const runtime = config();
    const withoutCatalog = stepWorld(makeWorld("COL"), {}, createRng("compat"), {
      config: runtime,
      playerCountryId: "COL",
    });
    expect(withoutCatalog.report.interactiveEvents).toEqual({ triggered: [], resolved: [] });
    expect(withoutCatalog.world.pendingEvents).toEqual([]);
    expect(withoutCatalog.world.activeTemporaryModifiers).toEqual([]);
  });
});

describe("cadenas de eventos", () => {
  const modifier = (id: string, investmentClimate: number) => ({
    id,
    name: `Modificador ${id}`,
    description: "Modificador de prueba",
    severity: 1,
    effects: { investmentClimate },
    isRemovable: true,
  });

  const chain = (): DynamicEventCatalog =>
    catalog([
      event({
        id: "chain-start",
        chainId: "reform",
        chainStep: 1,
        cooldownWeeks: 52,
        options: [
          {
            ...option("branch-a"),
            nextEventId: "chain-mid-a",
            chainDelayWeeks: 2,
            setsFlags: ["reform:a"],
            grantsModifier: modifier("buff:a", 5),
          },
          {
            ...option("branch-b"),
            nextEventId: "chain-mid-b",
            chainDelayWeeks: 3,
            setsFlags: ["reform:b"],
            grantsModifier: modifier("buff:b", 3),
          },
        ],
      }),
      event({
        id: "chain-mid-a",
        chainId: "reform",
        chainStep: 2,
        isChainFollowUp: true,
        options: [
          {
            ...option("continue-a"),
            nextEventId: "chain-end",
            chainDelayWeeks: 2,
            setsFlags: ["reform:done"],
            clearsFlags: ["reform:a"],
          },
          option("stop-a"),
        ],
      }),
      event({
        id: "chain-mid-b",
        chainId: "reform",
        chainStep: 2,
        isChainFollowUp: true,
        options: [option("continue-b"), option("stop-b")],
      }),
      event({
        id: "chain-end",
        chainId: "reform",
        chainStep: 3,
        isChainFollowUp: true,
        options: [option("finish"), option("reject")],
      }),
    ]);

  const advance = (world: ReturnType<typeof makeWorld>, ticks: number): ReturnType<typeof makeWorld> => {
    let next = world;
    for (let index = 0; index < ticks; index += 1) {
      next = { ...next, tick: next.tick + 1 };
    }
    return next;
  };

  const step = (
    world: ReturnType<typeof makeWorld>,
    eventChoices?: Record<string, string>,
  ): ReturnType<typeof makeWorld> =>
    stepInteractiveEvents(
      world,
      {
        catalog: chain(),
        ...(eventChoices !== undefined ? { eventChoices } : {}),
        playerCountryId: "COL",
        config: config(),
      },
      createRng(`cadena-${world.tick}`),
    ).world;

  const triggerStart = (world: ReturnType<typeof makeWorld>) => {
    const triggered = step(world);
    const pending = triggered.pendingEvents.find(
      (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-start",
    );
    expect(pending).toBeDefined();
    if (pending === undefined) {
      throw new Error("El evento inicial no se disparó");
    }
    return { world: triggered, pending };
  };

  it("encadena 3 pasos con dos ramas, banderas, modificadores y retardo determinista", () => {
    const initial = makeWorld("COL");
    const snapshot = structuredClone(initial);

    const start = triggerStart(initial);
    const afterChoice = step(start.world, { [start.pending.instanceId]: "branch-a" });

    // No muta el mundo de entrada.
    expect(initial).toEqual(snapshot);

    expect(afterChoice.eventFlags.COL).toEqual(["reform:a"]);
    const colBuff = afterChoice.countries.COL?.structuralModifiers.find(
      (candidate) => candidate.id === "buff:a",
    );
    expect(colBuff?.effects.investmentClimate).toBe(5);
    expect(
      afterChoice.countries.COL?.structuralModifiers.some(
        (candidate) => candidate.id === "buff:b",
      ),
    ).toBe(false);

    const scheduled = afterChoice.scheduledChainEvents.find(
      (candidate) => candidate.countryId === "COL",
    );
    expect(scheduled).toMatchObject({
      eventId: "chain-mid-a",
      countryId: "COL",
      triggerTick: 2,
      chainId: "reform",
    });

    // El paso 2 no aparece antes de su triggerTick.
    const atTick1 = step(advance(afterChoice, 1));
    expect(
      atTick1.pendingEvents.some(
        (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-mid-a",
      ),
    ).toBe(false);

    const atTick2 = step(advance(atTick1, 1));
    const mid = atTick2.pendingEvents.find(
      (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-mid-a",
    );
    expect(mid?.chainId).toBe("reform");
    expect(mid?.chainStep).toBe(2);

    if (mid === undefined) {
      throw new Error("El paso intermedio no se disparó en su tick");
    }
    const afterMid = step(atTick2, { [mid.instanceId]: "continue-a" });
    expect(afterMid.eventFlags.COL).toEqual(["reform:done"]);

    const endScheduled = afterMid.scheduledChainEvents.find(
      (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-end",
    );
    expect(endScheduled?.triggerTick).toBe(4);

    const atTick3 = step(advance(afterMid, 1));
    expect(
      atTick3.pendingEvents.some(
        (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-end",
      ),
    ).toBe(false);

    const atTick4 = step(advance(atTick3, 1));
    const end = atTick4.pendingEvents.find(
      (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-end",
    );
    expect(end?.chainStep).toBe(3);
  });

  it("la rama B otorga otro modificador y usa su propio retardo", () => {
    const start = triggerStart(makeWorld("COL"));
    const afterChoice = step(start.world, { [start.pending.instanceId]: "branch-b" });

    expect(afterChoice.eventFlags.COL).toEqual(["reform:b"]);
    expect(
      afterChoice.countries.COL?.structuralModifiers.find(
        (candidate) => candidate.id === "buff:b",
      )?.effects.investmentClimate,
    ).toBe(3);
    expect(
      afterChoice.scheduledChainEvents.find(
        (candidate) => candidate.countryId === "COL",
      ),
    ).toMatchObject({ eventId: "chain-mid-b", triggerTick: 3 });
  });

  it("respeta requiresFlags, forbidsFlags, onJournalCompleted y onTechUnlocked", () => {
    const guarded = (partial: Partial<DynamicEvent>): DynamicEvent =>
      event({ id: "guarded", options: [option("a"), option("b")], ...partial });

    const run = (eventDef: DynamicEvent, mutate?: (world: ReturnType<typeof makeWorld>) => void) => {
      const world = makeWorld("COL");
      mutate?.(world);
      return stepInteractiveEvents(
        world,
        {
          catalog: catalog([eventDef]),
          playerCountryId: "COL",
          config: config(),
        },
        createRng("guardas"),
      ).world;
    };

    const requires = guarded({ requiresFlags: ["allowed"] });
    expect(
      run(requires).pendingEvents.some((candidate) => candidate.countryId === "COL"),
    ).toBe(false);
    expect(
      run(requires, (world) => {
        world.eventFlags = { ...world.eventFlags, COL: ["allowed"] };
      }).pendingEvents.some((candidate) => candidate.countryId === "COL"),
    ).toBe(true);

    const forbids = guarded({ forbidsFlags: ["blocked"] });
    expect(
      run(forbids).pendingEvents.some((candidate) => candidate.countryId === "COL"),
    ).toBe(true);
    expect(
      run(forbids, (world) => {
        world.eventFlags = { ...world.eventFlags, COL: ["blocked"] };
      }).pendingEvents.some((candidate) => candidate.countryId === "COL"),
    ).toBe(false);

    const journal = JournalEntrySchema.parse({
      id: "j-completed",
      title: "Objetivo cumplido",
      description: "Entrada de prueba",
      category: "economy",
      targetConditions: [{ metric: "inflationRate", operator: "<=", threshold: 0.05 }],
      requiredWeeks: 4,
      status: "completed",
      weeksMet: 4,
      progressPct: 100,
    });
    const requiresJournal = guarded({ onJournalCompleted: "j-completed" });
    expect(
      run(requiresJournal).pendingEvents.some(
        (candidate) => candidate.countryId === "COL",
      ),
    ).toBe(false);
    expect(
      run(requiresJournal, (world) => {
        const country = world.countries.COL;
        if (country === undefined) {
          throw new Error("Falta COL");
        }
        country.journalEntries = [journal];
      }).pendingEvents.some((candidate) => candidate.countryId === "COL"),
    ).toBe(true);

    // Gancho de Fase 5: declarado, todavía no dispara.
    expect(
      run(guarded({ onTechUnlocked: "tech-x" })).pendingEvents.some(
        (candidate) => candidate.countryId === "COL",
      ),
    ).toBe(false);
  });

  it("descarta follow-ups cuyas condiciones métricas ya no se cumplen y mantiene los vacíos", () => {
    const baseWorld = makeWorld("COL");
    const col = baseWorld.countries.COL;
    if (col === undefined) throw new Error("Falta COL");
    const followCatalog = catalog([
      event({
        id: "follow-met-true",
        chainId: "reform",
        chainStep: 2,
        isChainFollowUp: true,
        triggerConditions: [
          {
            metric: "governmentApproval",
            operator: ">=",
            threshold: col.politics.governmentApproval,
          },
        ],
        options: [option("a"), option("b")],
      }),
      event({
        id: "follow-met-false",
        chainId: "reform",
        chainStep: 2,
        isChainFollowUp: true,
        triggerConditions: [{ metric: "socialStability", operator: ">", threshold: 100 }],
        options: [option("a"), option("b")],
      }),
      event({
        id: "follow-no-conditions",
        chainId: "reform",
        chainStep: 2,
        isChainFollowUp: true,
        triggerConditions: [],
        options: [option("a"), option("b")],
      }),
    ]);
    const scheduledWorld = {
      ...baseWorld,
      scheduledChainEvents: followCatalog.events.map((entry) => ({
        eventId: entry.id,
        countryId: "COL" as const,
        triggerTick: baseWorld.tick,
        chainId: "reform",
      })),
    };
    const result = stepInteractiveEvents(
      scheduledWorld,
      { catalog: followCatalog, playerCountryId: "COL", config: config() },
      createRng("follow-conditions"),
    );
    const triggeredIds = result.triggered
      .filter((pending) => pending.countryId === "COL")
      .map((pending) => pending.eventId);
    expect(triggeredIds).toContain("follow-met-true");
    expect(triggeredIds).toContain("follow-no-conditions");
    expect(triggeredIds).not.toContain("follow-met-false");
  });

  it("difiere un follow-up duplicado para IA en el mismo tick y lo resuelve una sola vez por tick", () => {
    const baseWorld = makeWorld();
    const followCatalog = catalog([
      event({
        id: "follow-ai",
        chainId: "reform",
        chainStep: 2,
        isChainFollowUp: true,
        options: [option("a", { governmentApprovalDelta: 1 }), option("b")],
      }),
    ]);
    const scheduled = {
      eventId: "follow-ai",
      countryId: "COL" as const,
      triggerTick: baseWorld.tick,
      chainId: "reform",
    };
    const scheduledWorld = {
      ...baseWorld,
      scheduledChainEvents: [scheduled, { ...scheduled }],
    };
    const first = stepInteractiveEvents(
      scheduledWorld,
      { catalog: followCatalog, config: config() },
      createRng("follow-ia"),
    );
    const colResolved = first.resolved.filter(
      (entry) => entry.countryId === "COL" && entry.eventId === "follow-ai",
    );
    expect(colResolved).toHaveLength(1);
    expect(first.world.scheduledChainEvents).toHaveLength(1);

    const nextTickWorld = { ...first.world, tick: first.world.tick + 1 };
    const second = stepInteractiveEvents(
      nextTickWorld,
      { catalog: followCatalog, config: config() },
      createRng("follow-ia-next"),
    );
    const secondResolved = second.resolved.filter(
      (entry) => entry.countryId === "COL" && entry.eventId === "follow-ai",
    );
    expect(secondResolved).toHaveLength(1);
    expect(secondResolved[0]?.instanceId).not.toBe(colResolved[0]?.instanceId);
    expect(second.world.scheduledChainEvents).toHaveLength(0);
  });

  it("funciona para países IA y no muta la entrada", () => {
    const initial = makeWorld();
    const snapshot = structuredClone(initial);

    const triggered = stepInteractiveEvents(
      initial,
      { catalog: chain(), config: config() },
      createRng("ia-cadena"),
    ).world;

    expect(initial).toEqual(snapshot);
    expect(
      triggered.scheduledChainEvents.find(
        (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-mid-a",
      ),
    ).toBeDefined();

    let world = triggered;
    for (let index = 0; index < 2; index += 1) {
      world = stepInteractiveEvents(
        { ...world, tick: world.tick + 1 },
        { catalog: chain(), config: config() },
        createRng(`ia-cadena-${index}`),
      ).world;
    }

    expect(
      world.resolvedEvents.some(
        (candidate) => candidate.countryId === "COL" && candidate.eventId === "chain-mid-a",
      ),
    ).toBe(true);
    expect(
      world.countries.COL?.structuralModifiers.some(
        (candidate) => candidate.id === "buff:a",
      ),
    ).toBe(true);
  });
});

describe("outcomes probabilísticos y muestreo ponderado", () => {
  const modifier = (id: string) => ({
    id,
    name: `Modificador ${id}`,
    description: "Modificador de prueba",
    severity: 1,
    effects: { investmentClimate: 2 },
    isRemovable: true,
  });

  const outcomeOption = (
    id: string,
    outcomes: NonNullable<DynamicEventOption["outcomes"]>,
    extra: Partial<DynamicEventOption> = {},
  ): DynamicEventOption => ({
    id,
    label: `Opción ${id}`,
    description: "Descripción de prueba",
    tradeoffSummary: "Compromiso cualitativo",
    effects: {},
    temporaryModifiers: [],
    outcomes,
    ...extra,
  });

  const outcome = (
    id: string,
    weight: number,
    narrativeResult: string,
    effects: DynamicEventOption["effects"],
    extra: Record<string, unknown> = {},
  ) => ({ id, weight, narrativeResult, effects, ...extra });

  function findSeedWithFirstDraw(min: number, max: number): string {
    for (let index = 0; index < 20000; index += 1) {
      const seed = `outcome-seed-${index}`;
      const value = createRng(seed).next();
      if (value > min && value < max) {
        return seed;
      }
    }
    throw new Error("No se encontró una semilla en el rango solicitado");
  }

  function worldWithPending(eventOption: DynamicEventOption, eventId = "outcome_event") {
    const def = catalog([
      event({
        id: eventId,
        options: [eventOption, option("alternative")],
        cooldownWeeks: 10,
      }),
    ]).events[0];
    if (def === undefined) {
      throw new Error("No se pudo construir el evento de prueba");
    }
    const pending = {
      instanceId: `${eventId}:COL:0`,
      eventId,
      countryId: "COL",
      tick: 0,
      date: "2000-01",
      title: def.title,
      description: def.description,
      category: def.category,
      options: def.options,
    };
    return { world: { ...makeWorld("COL"), pendingEvents: [pending] }, pending };
  }

  function setMinisterCompetence(value: number) {
    const world = structuredClone(makeWorld("COL"));
    const col = world.countries.COL;
    if (col?.cabinetV2 === undefined) {
      throw new Error("COL debe tener gabinete v2");
    }
    for (const key of Object.keys(col.cabinetV2) as (keyof typeof col.cabinetV2)[]) {
      const slot = col.cabinetV2[key];
      if (slot !== undefined) {
        col.cabinetV2[key] = {
          ...slot,
          minister: { ...slot.minister, competence: value },
        };
      }
    }
    return world;
  }

  function setRegionalOrder(value: number) {
    const world = structuredClone(makeWorld("COL"));
    const col = world.countries.COL;
    if (col?.regions === undefined) {
      throw new Error("COL debe tener regiones");
    }
    col.regions = col.regions.map((region) => ({ ...region, regionalOrder: value }));
    return world;
  }

  it("resuelve outcomes determinista con y sin modifierSource", () => {
    const outcomes = [
      outcome("good", 1, "El resultado favorable se materializa.", { governmentApprovalDelta: 6 }),
      outcome("bad", 1, "El resultado desfavorable golpea al gobierno.", { governmentApprovalDelta: -6 }),
    ];
    const withSource = outcomeOption("act", outcomes, { modifierSource: "ministerCompetence" });
    const withoutSource = outcomeOption("act", outcomes);
    const seed = findSeedWithFirstDraw(0.5, 0.66);
    const configRuntime = config();
    const highCompetence = setMinisterCompetence(5);

    const resolve = (world: ReturnType<typeof makeWorld>, option: DynamicEventOption) => {
      const { world: pendingWorld, pending } = worldWithPending(option);
      return stepInteractiveEvents(
        { ...pendingWorld, ...world, pendingEvents: [pending] },
        {
          eventChoices: { [pending.instanceId]: option.id },
          playerCountryId: "COL",
          config: configRuntime,
        },
        createRng(seed),
      );
    };

    const noBonus = resolve(highCompetence, withoutSource);
    const noBonusAgain = resolve(highCompetence, withoutSource);
    expect(noBonus.resolved[0]?.outcomeId).toBe("bad");
    expect(noBonus.resolved[0]?.narrativeResult).toBe("El resultado desfavorable golpea al gobierno.");
    expect(noBonusAgain.resolved[0]).toEqual(noBonus.resolved[0]);

    const withBonus = resolve(highCompetence, withSource);
    expect(withBonus.resolved[0]?.outcomeId).toBe("good");
    expect(withBonus.resolved[0]?.narrativeResult).toBe("El resultado favorable se materializa.");

    const regionalOption = outcomeOption("act", outcomes, { modifierSource: "regionalOrder" });
    const highOrder = setRegionalOrder(100);
    const lowOrder = setRegionalOrder(0);
    expect(resolve(highOrder, regionalOption).resolved[0]?.outcomeId).toBe("good");
    expect(resolve(lowOrder, regionalOption).resolved[0]?.outcomeId).toBe("bad");
  });

  it("aplica efectos, modificador, cadena y narrativeResult del outcome sin mutar la entrada", () => {
    const followUp = event({
      id: "outcome_followup",
      chainId: "outcome_chain",
      chainStep: 2,
      isChainFollowUp: true,
      options: [option("a"), option("b")],
    });
    const def = catalog([
      event({
        id: "outcome_event",
        chainId: "outcome_chain",
        chainStep: 1,
        cooldownWeeks: 10,
        options: [
          outcomeOption("act", [
            outcome("good", 1, "El plan funciona.", { governmentApprovalDelta: 4 }, {
              grantsModifier: modifier("outcome_buff"),
              nextEventId: "outcome_followup",
              chainDelayWeeks: 2,
            }),
            outcome("bad", 1, "El plan fracasa.", { governmentApprovalDelta: -4 }),
          ]),
          option("alternative"),
        ],
      }),
      followUp,
    ]).events[0];
    if (def === undefined) {
      throw new Error("No se pudo construir el evento de prueba");
    }
    const pending = {
      instanceId: "outcome_event:COL:0",
      eventId: "outcome_event",
      countryId: "COL",
      tick: 0,
      date: "2000-01",
      title: def.title,
      description: def.description,
      category: def.category,
      chainId: "outcome_chain",
      chainStep: 1,
      options: def.options,
    };
    const initial = { ...makeWorld("COL"), pendingEvents: [pending] };
    const snapshot = structuredClone(initial);
    const initialApproval = initial.countries.COL?.politics.governmentApproval ?? 0;
    const seed = findSeedWithFirstDraw(0, 0.4);
    const result = stepInteractiveEvents(
      initial,
      {
        eventChoices: { [pending.instanceId]: "act" },
        playerCountryId: "COL",
        config: config(),
      },
      createRng(seed),
    );

    expect(initial).toEqual(snapshot);
    const resolved = result.resolved.find((entry) => entry.eventId === "outcome_event");
    expect(resolved?.outcomeId).toBe("good");
    expect(resolved?.narrativeResult).toBe("El plan funciona.");
    expect(result.world.countries.COL?.politics.governmentApproval).toBeCloseTo(
      initialApproval + 4,
      6,
    );
    expect(
      result.world.countries.COL?.structuralModifiers.some(
        (candidate) => candidate.id === "outcome_buff",
      ),
    ).toBe(true);
    expect(
      result.world.scheduledChainEvents.some(
        (scheduled) =>
          scheduled.eventId === "outcome_followup" &&
          scheduled.chainId === "outcome_chain" &&
          scheduled.triggerTick === 2,
      ),
    ).toBe(true);
  });

  it("registra el narrativeResult del outcome en el Buzón al resolver con stepWorld", () => {
    const outcomes = [
      outcome("good", 1, "La medida sale bien y se nota en la calle.", { governmentApprovalDelta: 3 }),
      outcome("bad", 1, "La medida sale mal y genera rechazo.", { governmentApprovalDelta: -3 }),
    ];
    const dynamicEvents = catalog([
      event({
        id: "narrative_event",
        cooldownWeeks: 10,
        options: [outcomeOption("act", outcomes), option("alternative")],
      }),
    ]);
    const runtime = config();
    const initial = makeWorld("COL");
    const triggered = stepWorld(initial, {}, createRng("narrativa-1"), {
      config: runtime,
      dynamicEventCatalog: dynamicEvents,
      playerCountryId: "COL",
    });
    const pending = triggered.world.pendingEvents[0];
    expect(pending).toBeDefined();
    if (pending === undefined) return;

    const resolved = stepWorld(
      triggered.world,
      {},
      createRng("narrativa-2"),
      {
        config: runtime,
        dynamicEventCatalog: dynamicEvents,
        eventChoices: { [pending.instanceId]: "act" },
        playerCountryId: "COL",
      },
    );
    const resolvedEvent = resolved.report.interactiveEvents?.resolved.find(
      (entry) => entry.instanceId === pending.instanceId,
    );
    expect(resolvedEvent?.narrativeResult).toBeDefined();
    const message = resolved.world.inbox.find(
      (entry) => entry.linkedEventId === pending.instanceId && entry.body === resolvedEvent?.narrativeResult,
    );
    expect(message).toBeDefined();
    expect(message?.title).toContain("Decisión tomada");
  });

  it("muestrea entre todos los eventos elegibles y penaliza los vistos recientemente", () => {
    const dynamicEvents = catalog([
      event({ id: "alpha", weight: 1, options: [option("a"), option("b")] }),
      event({ id: "beta", weight: 1, options: [option("a"), option("b")] }),
    ]);
    const counts = new Map<string, number>();
    for (let index = 0; index < 40; index += 1) {
      const result = stepInteractiveEvents(
        makeWorld("COL"),
        { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
        createRng(`muestreo-${index}`),
      );
      for (const pending of result.triggered) {
        if (pending.countryId === "COL") {
          counts.set(pending.eventId, (counts.get(pending.eventId) ?? 0) + 1);
        }
      }
    }
    expect(counts.get("alpha") ?? 0).toBeGreaterThan(0);
    expect(counts.get("beta") ?? 0).toBeGreaterThan(0);

    let alphaRecent = 0;
    let betaFresh = 0;
    for (let index = 0; index < 60; index += 1) {
      const world = {
        ...makeWorld("COL"),
        tick: 10,
        interactiveEventCooldowns: { COL: { alpha: 0 } },
      };
      const result = stepInteractiveEvents(
        world,
        { catalog: dynamicEvents, playerCountryId: "COL", config: config() },
        createRng(`reciente-${index}`),
      );
      const id = result.triggered.find((pending) => pending.countryId === "COL")?.eventId;
      if (id === "alpha") alphaRecent += 1;
      if (id === "beta") betaFresh += 1;
    }
    expect(alphaRecent).toBeGreaterThan(0);
    expect(betaFresh).toBeGreaterThan(alphaRecent);
  });

  it("mantiene diversidad en corridas largas: ningún evento supera el 15 % de los disparos", () => {
    const dynamicEvents = DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS);
    let world = makeWorld();
    const rng = createRng("diversidad-eventos");
    const counts = new Map<string, number>();
    let total = 0;
    for (let tick = 0; tick < 2500; tick += 1) {
      const result = stepInteractiveEvents(
        { ...world, tick },
        { catalog: dynamicEvents, config: config() },
        rng,
      );
      world = result.world;
      for (const resolved of result.resolved) {
        if (resolved.countryId === "USA") {
          counts.set(resolved.eventId, (counts.get(resolved.eventId) ?? 0) + 1);
          total += 1;
        }
      }
    }
    expect(total).toBeGreaterThan(100);
    const maxShare = Math.max(...counts.values()) / total;
    expect(maxShare).toBeLessThanOrEqual(0.15);
  });
});
