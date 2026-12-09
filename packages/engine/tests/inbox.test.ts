import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import USA from "../../data/countries/USA.json";
import { RAW_NEWS_TEMPLATES } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import type { TrackedMetric } from "../src/core/tracked";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { InboxMessageSchema, type InboxMessage } from "../src/schema/inbox";
import {
  NewsTemplateCatalogSchema,
  PendingInteractiveEventSchema,
  type PendingInteractiveEvent,
} from "../src/schema/interactiveEvents";
import { JournalEntrySchema } from "../src/schema/journal";
import type { MonthlyReport } from "../src/schema/simulationState";
import type { ActiveEventRecord, WorldMonthlyReport, WorldState } from "../src/schema/worldState";
import { markInboxMessageRead, stepInbox } from "../src/systems/inbox";

const PROFILES: CountryProfile[] = [COL, RDM, USA].map((raw) => CountryProfileSchema.parse(raw));
const TEMPLATES = NewsTemplateCatalogSchema.parse(RAW_NEWS_TEMPLATES);

function config(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

function makeWorld(): WorldState {
  return createInitialWorldState(PROFILES, { config: config(), playerCountryId: "COL" });
}

function country(world: WorldState, id: string) {
  const value = world.countries[id];
  if (!value) throw new Error(`País ausente: ${id}`);
  return value;
}

function tracked(value: number): TrackedMetric {
  return { value, previous: value, drivers: [] };
}

function reportFor(tick = 0, overrides: Partial<MonthlyReport> = {}): WorldMonthlyReport {
  const countryReport: MonthlyReport = {
    gdp: tracked(100),
    inflationRate: tracked(0.05),
    unemploymentRate: tracked(0.1),
    informalityRate: tracked(0.3),
    debtToGdpRatio: tracked(0.6),
    investmentClimate: tracked(60),
    governmentApproval: tracked(50),
    socialStability: tracked(60),
    fiscalBalance: tracked(-2),
    infrastructure: tracked(55),
    infrastructureBreakdown: { energy: tracked(55), transport: tracked(55), telecom: tracked(55) },
    tradeBalance: tracked(1),
    exchangeRateIndex: tracked(100),
    bondYield10y: tracked(0.1),
    ...overrides,
  };
  return {
    tick,
    date: "2022-01-S4",
    global: {
      worldGdp: tracked(1000),
      globalOilPriceIndex: tracked(100),
      globalRiskFreeRate: tracked(0.02),
      worldTradeVolume: tracked(500),
    },
    countries: { COL: countryReport },
    aiActions: {},
    eventsTriggered: [],
  };
}

function pendingEvent(instanceId = "evt:COL:0"): PendingInteractiveEvent {
  return PendingInteractiveEventSchema.parse({
    instanceId,
    eventId: "evt",
    countryId: "COL",
    tick: 0,
    date: "2022-01-S1",
    title: "Decisión energética",
    description: "El gabinete debe elegir entre dos reformas.",
    category: "economy",
    options: [
      { id: "a", label: "A", description: "A", tradeoffSummary: "A", effects: {}, temporaryModifiers: [] },
      { id: "b", label: "B", description: "B", tradeoffSummary: "B", effects: {}, temporaryModifiers: [] },
    ],
  });
}

function cloneWithChanges(world: WorldState): WorldState {
  return structuredClone(world);
}

function message(index: number): InboxMessage {
  return {
    id: `old:${index}`,
    tick: index,
    date: "2022-01-S1",
    category: "news",
    sender: "economia",
    title: `Mensaje ${index}`,
    body: "Contenido",
    severity: "info",
    read: false,
  };
}

describe("stepInbox", () => {
  it("genera un mensaje por evento dinámico pendiente con linkedEventId", () => {
    const world = makeWorld();
    const result = stepInbox({
      previousWorld: world,
      world,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [pendingEvent()],
      playerCountryId: "COL",
    });

    expect(result.generated).toHaveLength(1);
    expect(result.generated[0]).toMatchObject({
      category: "event",
      linkedEventId: "evt:COL:0",
      severity: "info",
      read: false,
    });
    InboxMessageSchema.parse(result.generated[0]);
  });

  it("genera mensajes por eventos históricos locales y globales", () => {
    const world = makeWorld();
    const local: ActiveEventRecord = {
      id: "local",
      date: "2022-01",
      title: "Evento local",
      affectedCountries: ["COL"],
    };
    const global: ActiveEventRecord = {
      id: "global",
      date: "2022-01",
      title: "Evento global",
      affectedCountries: ["USA", "RDM", "DEU"],
    };
    const result = stepInbox({
      previousWorld: world,
      world,
      report: reportFor(),
      eventsTriggered: [local, global],
      interactiveTriggered: [],
      playerCountryId: "COL",
    });

    expect(result.generated.map((item) => item.category)).toEqual(["event", "news"]);
    expect(result.generated[0]?.severity).toBe("warning");
    expect(result.generated[1]?.body).toContain("Estados Unidos, Resto del Mundo, DEU");
  });

  it("avisa de crisis activadas o en advertencia y de objetivos completados", () => {
    const previous = makeWorld();
    const next = cloneWithChanges(previous);
    country(next, "COL").crises.debt.status = "active";
    country(next, "COL").crises.social.status = "warning";
    const entry = JournalEntrySchema.parse({
      id: "debt-objective",
      title: "Reducir la deuda",
      description: "Bajar la deuda por debajo del umbral.",
      category: "fiscal",
      targetConditions: [{ metric: "debtToGdpRatio", operator: "<=", threshold: 0.5 }],
      requiredWeeks: 1,
      rewardModifier: {
        id: "reward",
        name: "Confianza fiscal",
        description: "Mejora la confianza",
        severity: 0.1,
        effects: { stability: 1 },
        isRemovable: true,
      },
    });
    country(next, "COL").journalEntries.push(entry);

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(0, { newlyCompletedJournalIds: [entry.id] }),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
    });

    const crisis = result.generated.filter((item) => item.category === "crisis");
    expect(crisis).toHaveLength(2);
    expect(crisis.some((item) => item.severity === "critical")).toBe(true);
    expect(crisis.some((item) => item.severity === "warning")).toBe(true);
    const journal = result.generated.find((item) => item.category === "journal");
    expect(journal?.body).toContain("Reducir la deuda");
    expect(journal?.body).toContain("Confianza fiscal");
  });

  it("genera contagio externo legible al contraerse un socio comercial principal", () => {
    const previous = makeWorld();
    const next = cloneWithChanges(previous);
    const row = previous.bilateralTrade.COL;
    if (!row) throw new Error("Fila COL ausente");
    row.USA = 100;
    row.RDM = 1;
    next.bilateralTrade.COL = { ...row, USA: 80 };
    country(next, "USA").lastMonthlyGdpGrowth = -0.05;

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
      newsTemplates: TEMPLATES,
    });

    const message = result.generated.find((item) => item.category === "foreign_impact");
    expect(message?.title).toBe("Contracción en Estados Unidos");
    expect(message?.body).toContain("La economía de Estados Unidos entró en recesión");
    expect(message?.body).toContain("exportaciones de Colombia");
    expect(message?.body).toContain("20.0%");
  });

  it("reacciona a una subida brusca de aranceles del socio", () => {
    const previous = makeWorld();
    const next = cloneWithChanges(previous);
    country(previous, "USA").trade.avgTariffRate = 0.03;
    country(next, "USA").trade.avgTariffRate = 0.08;
    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
      newsTemplates: TEMPLATES,
    });

    const message = result.generated.find(
      (item) => item.category === "foreign_impact" && item.title.includes("aranceles"),
    );
    expect(message?.body).toContain("Estados Unidos modificó sus aranceles");
  });

  it("detecta al socio principal con el comercio previo aunque su comercio se desplome", () => {
    const previous = makeWorld();
    const next = cloneWithChanges(previous);
    const row = previous.bilateralTrade.COL;
    if (!row) throw new Error("Fila COL ausente");
    row.USA = 100;
    row.RDM = 1;
    next.bilateralTrade.COL = { ...row, USA: 0 };
    country(next, "USA").lastMonthlyGdpGrowth = 0;

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
      newsTemplates: TEMPLATES,
    });

    const message = result.generated.find(
      (item) => item.category === "foreign_impact" && item.title.includes("Contagio externo"),
    );
    expect(message?.title).toBe("Contagio externo desde Estados Unidos");
    expect(message?.body).toContain("canal comercial");
    expect(message?.body).toContain("Colombia");
    expect(message?.body).toContain("100.0%");
  });

  it("anualiza la contracción del socio antes de compararla con el umbral", () => {
    const previous = makeWorld();
    const next = cloneWithChanges(previous);
    const row = previous.bilateralTrade.COL;
    if (!row) throw new Error("Fila COL ausente");
    row.USA = 100;
    row.RDM = 1;
    next.bilateralTrade.COL = { ...row };
    country(next, "USA").lastMonthlyGdpGrowth = -0.001;

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
      newsTemplates: TEMPLATES,
    });

    const message = result.generated.find(
      (item) => item.category === "foreign_impact" && item.title.includes("Contracción"),
    );
    expect(message?.title).toBe("Contracción en Estados Unidos");
    expect(message?.body).toContain("La economía de Estados Unidos entró en recesión");
  });

  it("no se auto-alerta cuando el jugador controla al emisor de reserva", () => {
    const previous = createInitialWorldState(PROFILES, {
      config: config(),
      playerCountryId: "USA",
    });
    const next = cloneWithChanges(previous);
    country(next, "USA").economy.centralBankRate =
      country(previous, "USA").economy.centralBankRate + 0.01;
    next.global.globalRiskFreeRate = previous.global.globalRiskFreeRate + 0.01;

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "USA",
      newsTemplates: TEMPLATES,
    });

    expect(result.generated.filter((item) => item.category === "foreign_impact")).toHaveLength(0);
  });

  it("reporta el resumen mensual con tasas anualizadas", () => {
    const previous = makeWorld();
    previous.week = 4;
    const next = cloneWithChanges(previous);
    next.week = 1;
    country(next, "COL").lastMonthlyGdpGrowth = 0.001;

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(3),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
      newsTemplates: TEMPLATES,
    });

    const summary = result.generated.find((item) => item.category === "minister");
    expect(summary?.body).toContain("4.91%");
    expect(summary?.body).toContain("-96.00% anual del PIB");
  });

  it("detecta una subida de tasa del emisor de reserva y un shock petrolero", () => {
    const previous = makeWorld();
    const next = cloneWithChanges(previous);
    country(next, "USA").economy.centralBankRate =
      country(previous, "USA").economy.centralBankRate + 0.01;
    next.global.globalRiskFreeRate = previous.global.globalRiskFreeRate + 0.01;
    next.global.globalOilPriceIndex = previous.global.globalOilPriceIndex * 1.5;

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
    });

    const foreign = result.generated.filter((item) => item.category === "foreign_impact");
    expect(foreign.some((item) => item.body.includes("tasa libre de riesgo"))).toBe(true);
    expect(foreign.some((item) => item.body.includes("petróleo"))).toBe(true);
  });

  it("emite el resumen de ministros solo al cerrar la semana 4", () => {
    const previous = makeWorld();
    previous.week = 4;
    const next = cloneWithChanges(previous);
    next.week = 1;

    const monthEnd = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(3),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
    });
    expect(monthEnd.generated.some((item) => item.category === "minister")).toBe(true);

    previous.week = 3;
    const midMonth = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(2),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
    });
    expect(midMonth.generated.some((item) => item.category === "minister")).toBe(false);
  });

  it("respeta cooldowns y conserva solo los últimos 60 mensajes", () => {
    const previous = makeWorld();
    const first = stepInbox({
      previousWorld: previous,
      world: previous,
      report: reportFor(0),
      eventsTriggered: [],
      interactiveTriggered: [pendingEvent()],
      playerCountryId: "COL",
    });
    expect(first.generated).toHaveLength(1);

    const secondPrevious = { ...previous, inbox: first.inbox, inboxCooldowns: first.inboxCooldowns, tick: 1 };
    const second = stepInbox({
      previousWorld: secondPrevious,
      world: secondPrevious,
      report: reportFor(1),
      eventsTriggered: [],
      interactiveTriggered: [pendingEvent()],
      playerCountryId: "COL",
    });
    expect(second.generated).toHaveLength(0);

    const full = { ...previous, inbox: Array.from({ length: 60 }, (_, index) => message(index)) };
    const bounded = stepInbox({
      previousWorld: full,
      world: full,
      report: reportFor(60),
      eventsTriggered: [],
      interactiveTriggered: [pendingEvent("evt:COL:60")],
      playerCountryId: "COL",
    });
    expect(bounded.inbox).toHaveLength(60);
    expect(bounded.inbox.at(-1)?.linkedEventId).toBe("evt:COL:60");
  });

  it("conserva mensajes de eventos pendientes aunque superen el límite; los resueltos se podan", () => {
    const previous = makeWorld();
    const linkedOld = { ...message(0), linkedEventId: "evt:COL:pending" };
    const inbox = [linkedOld, ...Array.from({ length: 59 }, (_, index) => message(index + 1))];
    const call = (pendingEvents: PendingInteractiveEvent[]) =>
      stepInbox({
        previousWorld: { ...previous, inbox, pendingEvents },
        world: { ...previous, inbox, pendingEvents },
        report: reportFor(60),
        eventsTriggered: [],
        interactiveTriggered: [pendingEvent("evt:COL:60")],
        playerCountryId: "COL",
      });

    const withPending = call([pendingEvent("evt:COL:pending")]);
    expect(withPending.inbox).toHaveLength(61);
    expect(withPending.inbox[0]?.linkedEventId).toBe("evt:COL:pending");
    expect(withPending.inbox.at(-1)?.linkedEventId).toBe("evt:COL:60");

    const resolved = call([]);
    expect(resolved.inbox).toHaveLength(60);
    expect(resolved.inbox.some((item) => item.linkedEventId === "evt:COL:pending")).toBe(false);
  });

  it("es determinista, inmutable y no-op sin playerCountryId", () => {
    const previous = makeWorld();
    const snapshot = structuredClone(previous);
    const options = {
      previousWorld: previous,
      world: previous,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [pendingEvent()],
      playerCountryId: "COL",
    } as const;
    const first = stepInbox(options);
    const second = stepInbox(options);

    expect(first).toEqual(second);
    expect(previous).toEqual(snapshot);

    const noPlayer = stepInbox({
      previousWorld: previous,
      world: previous,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [pendingEvent()],
    });
    expect(noPlayer.generated).toEqual([]);
    expect(noPlayer.inbox).toBe(previous.inbox);
    expect(noPlayer.inboxCooldowns).toBe(previous.inboxCooldowns);
  });

  it("valida estrictamente los mensajes y permite marcarlos como leídos", () => {
    const world = makeWorld();
    const result = stepInbox({
      previousWorld: world,
      world,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [pendingEvent()],
      playerCountryId: "COL",
    });
    const generated = result.generated[0];
    if (!generated) throw new Error("Mensaje ausente");
    expect(() => InboxMessageSchema.parse({ ...generated, extra: true })).toThrow();

    const read = markInboxMessageRead(result.inbox, generated.id);
    expect(read[0]?.read).toBe(true);
    expect(result.inbox[0]?.read).toBe(false);
  });

  it("se integra en stepWorld sin alterar la trayectoria económica", () => {
    const first = createInitialWorldState(PROFILES, { config: config(), playerCountryId: "COL" });
    const second = structuredClone(first);
    let withInbox = first;
    let withoutInbox = second;
    for (let index = 0; index < 4; index += 1) {
      withInbox = stepWorld(withInbox, {}, createRng("inbox"), {
        config: config(),
        playerCountryId: "COL",
        newsTemplates: TEMPLATES,
      }).world;
      withoutInbox = stepWorld(withoutInbox, {}, createRng("inbox"), {
        config: config(),
        playerCountryId: "COL",
      }).world;
    }

    expect(withInbox.countries).toEqual(withoutInbox.countries);
    expect(withInbox.global).toEqual(withoutInbox.global);
    expect(withInbox.inbox.some((item) => item.category === "minister")).toBe(true);
  });

  it("reporta estabilidad/aprobación en crisis social en lugar del índice de seguridad", () => {
    const previous = makeWorld();
    const next = cloneWithChanges(previous);
    const col = country(next, "COL");
    col.security.securityIndex = 75;
    col.politics.socialStability = 18;
    col.politics.governmentApproval = 14.5;
    col.crises.social = { status: "active", severityWeeks: 4 };

    const result = stepInbox({
      previousWorld: previous,
      world: next,
      report: reportFor(),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
      newsTemplates: TEMPLATES,
    });

    const socialMessage = result.generated.find((item) => item.id.endsWith("crisis:social:active"));
    expect(socialMessage).toBeDefined();
    expect(socialMessage?.body).toContain("14.5");
    expect(socialMessage?.body).not.toContain("75.0");
  });

  it("poda cooldowns expirados de inboxCooldowns al cerrar el tick", () => {
    const previous = makeWorld();
    previous.inboxCooldowns = {
      "stale:past": 3,
      "stale:exact": 5,
      "active:future": 9,
    };

    const result = stepInbox({
      previousWorld: previous,
      world: previous,
      report: reportFor(5),
      eventsTriggered: [],
      interactiveTriggered: [],
      playerCountryId: "COL",
    });

    expect(result.inboxCooldowns["stale:past"]).toBeUndefined();
    expect(result.inboxCooldowns["stale:exact"]).toBeUndefined();
    expect(result.inboxCooldowns["active:future"]).toBe(9);
  });
});
