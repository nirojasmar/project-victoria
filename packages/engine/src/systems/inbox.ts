import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { CRISIS_IDS, CRISIS_LABELS, type CrisisId } from "../schema/crises";
import type { InboxMessage } from "../schema/inbox";
import type {
  ActiveEventRecord,
  CountryId,
  WorldMonthlyReport,
  WorldState,
} from "../schema/worldState";
import type {
  NewsTemplate,
  NewsTemplateCatalog,
  NewsTemplateSeverity,
  PendingInteractiveEvent,
  ResolvedInteractiveEvent,
} from "../schema/interactiveEvents";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Entradas de `stepInbox`; todo el estado se recibe explícitamente. */
export interface InboxStepOptions {
  /** Estado al inicio del tick simulado. */
  previousWorld: WorldState;
  /** Estado al cierre del tick, con países y agregados ya actualizados. */
  world: WorldState;
  /** Informe del tick recién simulado. */
  report: WorldMonthlyReport;
  /** Eventos históricos disparados en este tick. */
  eventsTriggered: readonly ActiveEventRecord[];
  /** Eventos interactivos nuevos de este tick. */
  interactiveTriggered: readonly PendingInteractiveEvent[];
  /** Eventos interactivos resueltos en este tick. */
  interactiveResolved?: readonly ResolvedInteractiveEvent[];
  playerCountryId?: CountryId;
  /** Catálogo opcional de plantillas; sin él se usan textos fallback. */
  newsTemplates?: NewsTemplateCatalog;
  config?: EngineConfig;
}

/** Resultado de `stepInbox`. */
export interface InboxStepResult {
  inbox: readonly InboxMessage[];
  inboxCooldowns: Record<string, number>;
  generated: readonly InboxMessage[];
}

interface InboxDraft {
  key: string;
  category: InboxMessage["category"];
  sender: string;
  title: string;
  body: string;
  severity: NewsTemplateSeverity;
  cooldownWeeks: number;
  linkedEventId?: string;
}

type TemplateVariables = Partial<
  Record<
    | "country"
    | "value"
    | "partner"
    | "date"
    | "sector"
    | "metric"
    | "change"
    | "commodity"
    | "policy"
    | "region"
    | "year"
    | "week",
    string
  >
>;

const CRISIS_SENDERS: Record<CrisisId, string> = {
  debt: "hacienda",
  reserves: "hacienda",
  hyperinflation: "economia",
  social: "interior_seguridad",
};

/** Formatea un número de forma determinista, sin depender del locale del entorno. */
function formatNumber(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) {
    return (0).toFixed(decimals);
  }
  const rounded = Math.round(value * 10 ** decimals) / 10 ** decimals;
  const text = rounded.toFixed(decimals);
  return text === "-0" || /^-0\.0+$/.test(text) ? text.slice(1) : text;
}

/** Sustituye `{variable}` por su valor; deja intactas las variables desconocidas. */
function interpolate(text: string, variables: TemplateVariables): string {
  return text.replace(/\{([a-z_]+)\}/g, (match, name: string) => variables[name as keyof TemplateVariables] ?? match);
}

function findTemplate(
  catalog: NewsTemplateCatalog | undefined,
  templateId: string,
): NewsTemplate | undefined {
  return catalog?.templates.find((template) => template.id === templateId);
}

function renderTemplate(
  template: NewsTemplate | undefined,
  variables: TemplateVariables,
  fallback: { title: string; body: string },
): { title: string; body: string; cooldownWeeks?: number } {
  if (!template) {
    return {
      title: interpolate(fallback.title, variables),
      body: interpolate(fallback.body, variables),
    };
  }
  return {
    title: interpolate(template.title, variables),
    body: interpolate(template.body, variables),
    ...(template.cooldownWeeks !== undefined ? { cooldownWeeks: template.cooldownWeeks } : {}),
  };
}

function exportDrop(previousWorld: WorldState, world: WorldState, player: string, partner: string): number {
  const previous = previousWorld.bilateralTrade[player]?.[partner] ?? 0;
  const current = world.bilateralTrade[player]?.[partner] ?? 0;
  if (previous <= 1e-9) {
    return 0;
  }
  return (previous - current) / previous;
}

function mainPartners(world: WorldState, player: string, limit: number): readonly string[] {
  const row = world.bilateralTrade[player] ?? {};
  return Object.keys(row)
    .filter((id) => id !== player && (row[id] ?? 0) > 0)
    .sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0) || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, limit);
}

function crisisDrafts(
  previous: CountryRuntimeState,
  next: CountryRuntimeState,
  cooldownWeeks: number,
): InboxDraft[] {
  const drafts: InboxDraft[] = [];
  for (const crisis of CRISIS_IDS) {
    const before = previous.crises[crisis].status;
    const after = next.crises[crisis].status;
    if (after === before) {
      continue;
    }
    if (after !== "active" && !(after === "warning" && before === "inactive")) {
      continue;
    }
    const label = CRISIS_LABELS[crisis];
    const isActive = after === "active";
    drafts.push({
      key: `crisis:${crisis}:${after}`,
      category: "crisis",
      sender: CRISIS_SENDERS[crisis],
      title: isActive ? `Crisis activada: ${label}` : `Advertencia de crisis: ${label}`,
      body: isActive
        ? `La situación de ${label.toLowerCase()} pasó a crisis activa. El gabinete evalúa medidas de contención y el impacto sobre la estabilidad.`
        : `Los indicadores de ${label.toLowerCase()} entraron en zona de advertencia. Conviene anticipar medidas antes de que la crisis se active.`,
      severity: isActive ? "critical" : "warning",
      cooldownWeeks,
    });
  }
  return drafts;
}

/** Genera el Buzón del jugador para el tick cerrado. Función pura y determinista. */
export function stepInbox(options: InboxStepOptions): InboxStepResult {
  const {
    previousWorld,
    world,
    report,
    eventsTriggered,
    interactiveTriggered,
    playerCountryId,
    newsTemplates,
  } = options;
  const config = options.config ?? ENGINE_CONFIG;

  if (playerCountryId === undefined) {
    return {
      inbox: previousWorld.inbox,
      inboxCooldowns: previousWorld.inboxCooldowns,
      generated: [],
    };
  }

  const player = world.countries[playerCountryId];
  const previousPlayer = previousWorld.countries[playerCountryId];
  if (!player || !previousPlayer) {
    return {
      inbox: previousWorld.inbox,
      inboxCooldowns: previousWorld.inboxCooldowns,
      generated: [],
    };
  }

  const date = report.date;
  const drafts: InboxDraft[] = [];
  const inboxConfig = config.inbox;

  // 1. Eventos interactivos nuevos del jugador.
  for (const event of interactiveTriggered) {
    if (event.countryId !== playerCountryId) {
      continue;
    }
    drafts.push({
      key: `event:${event.instanceId}`,
      category: "event",
      sender: "economia",
      title: event.title,
      body: `${event.description} Hay una decisión pendiente en el Buzón.`,
      severity:
        event.category === "security" || event.category === "politics" || event.category === "foreign"
          ? "warning"
          : "info",
      cooldownWeeks: inboxConfig.defaultCooldownWeeks,
      linkedEventId: event.instanceId,
    });
  }

  // 2. Eventos históricos que afectan al jugador o tienen impacto global.
  for (const event of eventsTriggered) {
    const affectsPlayer = event.affectedCountries.includes(playerCountryId);
    const isGlobal = event.affectedCountries.length >= inboxConfig.globalEventMinAffectedCountries;
    if (!affectsPlayer && !isGlobal) {
      continue;
    }
    drafts.push({
      key: `historical:${event.id}`,
      category: affectsPlayer ? "event" : "news",
      sender: affectsPlayer ? "economia" : "prensa_internacional",
      title: affectsPlayer ? `Evento histórico: ${event.title}` : `Noticia internacional: ${event.title}`,
      body: affectsPlayer
        ? `El evento del ${event.date} afecta a ${playerCountryId}. Revisa el impacto sobre la economía y la estabilidad.`
        : `El evento del ${event.date} afecta a ${event.affectedCountries.join(", ")}. El impacto se transmite al comercio y a los mercados internacionales.`,
      severity: affectsPlayer ? "warning" : "info",
      cooldownWeeks: inboxConfig.defaultCooldownWeeks,
    });
  }

  // 3. Activación o escalado de crisis.
  drafts.push(...crisisDrafts(previousPlayer, player, inboxConfig.crisisCooldownWeeks));

  // 4. Objetivos del Journal completados en este tick.
  const completedIds = report.countries[playerCountryId]?.newlyCompletedJournalIds ?? [];
  for (const entryId of completedIds) {
    const entry = player.journalEntries.find((candidate) => candidate.id === entryId);
    if (!entry) {
      continue;
    }
    const reward = entry.rewardModifier;
    const removes = entry.removesModifierId;
    const rewardText =
      reward !== undefined || removes !== undefined
        ? ` Recompensa: ${reward?.name ?? "ninguna"}${
            removes !== undefined ? `; se retira el modificador ${removes}` : ""
          }.`
        : "";
    const rendered = renderTemplate(
      findTemplate(newsTemplates, "journal_objective_completed"),
      { country: playerCountryId, policy: entry.title, date },
      {
        title: `Objetivo cumplido: ${entry.title}`,
        body: `El gobierno completó el objetivo "${entry.title}".`,
      },
    );
    drafts.push({
      key: `journal:${entry.id}`,
      category: "journal",
      sender: "economia",
      title: rendered.title,
      body: `${rendered.body}${rewardText}`,
      severity: "info",
      cooldownWeeks: rendered.cooldownWeeks ?? inboxConfig.journalCooldownWeeks,
    });
  }

  // 5. Contagio externo: socios comerciales principales, emisor de reserva y petróleo.
  for (const partnerId of mainPartners(world, playerCountryId, inboxConfig.mainPartnerCount)) {
    const partner = world.countries[partnerId];
    const previousPartner = previousWorld.countries[partnerId];
    if (!partner || !previousPartner) {
      continue;
    }
    const drop = exportDrop(previousWorld, world, playerCountryId, partnerId);
    if (partner.lastMonthlyGdpGrowth <= -inboxConfig.partnerContractionThreshold) {
      const rendered = renderTemplate(
        findTemplate(newsTemplates, "comercio_partner_recession"),
        {
          country: playerCountryId,
          partner: partnerId,
          value: formatNumber(Math.max(0, drop) * 100, 1),
          date,
        },
        {
          title: `Contracción en ${partnerId}`,
          body: `La economía de ${partnerId} se contrajo y las exportaciones de ${playerCountryId} hacia ese socio cayeron ${formatNumber(
            Math.max(0, drop) * 100,
            1,
          )}%.`,
        },
      );
      drafts.push({
        key: `foreign_impact:partner_recession:${partnerId}`,
        category: "foreign_impact",
        sender: "comercio",
        title: rendered.title,
        body: rendered.body,
        severity: "warning",
        cooldownWeeks: rendered.cooldownWeeks ?? inboxConfig.foreignImpactCooldownWeeks,
      });
    }

    const tariffHike = partner.trade.avgTariffRate - previousPartner.trade.avgTariffRate;
    if (tariffHike >= inboxConfig.tariffHikeThreshold) {
      const value = Math.abs(
        (previousWorld.bilateralTrade[playerCountryId]?.[partnerId] ?? 0) -
          (world.bilateralTrade[playerCountryId]?.[partnerId] ?? 0),
      );
      const rendered = renderTemplate(
        findTemplate(newsTemplates, "comercio_tariff_change"),
        {
          country: playerCountryId,
          partner: partnerId,
          sector: "manufacturas",
          value: formatNumber(value, 2),
          date,
        },
        {
          title: `${partnerId} sube aranceles`,
          body: `${partnerId} elevó su arancel medio. El impacto estimado en las exportaciones de ${playerCountryId} es de ${formatNumber(
            value,
            2,
          )} mil millones de USD.`,
        },
      );
      drafts.push({
        key: `foreign_impact:partner_tariff:${partnerId}`,
        category: "foreign_impact",
        sender: "comercio",
        title: rendered.title,
        body: rendered.body,
        severity: "warning",
        cooldownWeeks: rendered.cooldownWeeks ?? inboxConfig.foreignImpactCooldownWeeks,
      });
    }
  }

  for (const id of world.countryOrder) {
    const issuer = world.countries[id];
    const previousIssuer = previousWorld.countries[id];
    if (!issuer || !previousIssuer || !previousIssuer.fiscal.isReserveCurrency) {
      continue;
    }
    const rateChange = issuer.economy.centralBankRate - previousIssuer.economy.centralBankRate;
    if (rateChange < inboxConfig.reserveRateHikeThreshold) {
      continue;
    }
    const globalChange =
      world.global.globalRiskFreeRate - previousWorld.global.globalRiskFreeRate;
    drafts.push({
      key: `foreign_impact:reserve_rate:${id}`,
      category: "foreign_impact",
      sender: "comercio",
      title: `El emisor de reserva ${id} sube su tasa`,
      body: `${id} elevó su tasa de política en ${formatNumber(rateChange * 100, 2)} puntos porcentuales. La tasa libre de riesgo global se situó en ${formatNumber(
        world.global.globalRiskFreeRate * 100,
        2,
      )}%${
        globalChange >= inboxConfig.riskFreeRateChangeThreshold
          ? " y encarece el financiamiento"
          : ""
      } de ${playerCountryId}.`,
      severity: "warning",
      cooldownWeeks: inboxConfig.foreignImpactCooldownWeeks,
    });
  }

  if (previousWorld.global.globalOilPriceIndex > 1e-9) {
    const oilChange =
      (world.global.globalOilPriceIndex - previousWorld.global.globalOilPriceIndex) /
      previousWorld.global.globalOilPriceIndex;
    if (Math.abs(oilChange) >= inboxConfig.oilShockThreshold) {
      const direction = oilChange >= 0 ? "subió" : "cayó";
      drafts.push({
        key: "foreign_impact:oil_shock",
        category: "foreign_impact",
        sender: "comercio",
        title: "Shock del petróleo en los mercados globales",
        body: `El precio internacional del petróleo ${direction} ${formatNumber(
          Math.abs(oilChange) * 100,
          1,
        )}%. El shock golpea la factura energética y los costos de ${playerCountryId}.`,
        severity: "warning",
        cooldownWeeks: inboxConfig.foreignImpactCooldownWeeks,
      });
    }
  }

  // 6. Resumen mensual de ministros al cierre de la semana 4.
  if (previousWorld.week === config.time.weeksPerMonth) {
    const reportCountry = report.countries[playerCountryId];
    if (reportCountry) {
      const gdp = reportCountry.gdp.value;
      const fiscalBalance = reportCountry.fiscalBalance.value;
      const fiscalPct = gdp > 1e-9 ? (fiscalBalance / gdp) * 100 : 0;
      drafts.push({
        key: "minister:monthly",
        category: "minister",
        sender: "economia",
        title: `Resumen mensual de ministros — ${date}`,
        body: `Cierre de ${date}: PIB de ${formatNumber(gdp, 1)} mil millones de USD, crecimiento de ${formatNumber(
          player.lastMonthlyGdpGrowth * 100,
          2,
        )}%, saldo fiscal de ${formatNumber(fiscalBalance, 2)} mil millones (${formatNumber(
          fiscalPct,
          2,
        )}% del PIB), deuda de ${formatNumber(
          player.fiscal.debtToGdpRatio * 100,
          1,
        )}% del PIB, inflación de ${formatNumber(
          player.economy.inflationRate * 100,
          1,
        )}% y seguridad de ${formatNumber(player.security.securityIndex, 0)}/100.`,
        severity: "info",
        cooldownWeeks: inboxConfig.monthlyReportCooldownWeeks,
      });
    }
  }

  const generated: InboxMessage[] = [];
  const cooldowns: Record<string, number> = { ...previousWorld.inboxCooldowns };
  for (const draft of drafts) {
    const availableAt = cooldowns[draft.key];
    if (availableAt !== undefined && availableAt > report.tick) {
      continue;
    }
    generated.push({
      id: `${report.tick}:${draft.key}`,
      tick: report.tick,
      date,
      category: draft.category,
      sender: draft.sender,
      title: draft.title,
      body: draft.body,
      severity: draft.severity,
      read: false,
      ...(draft.linkedEventId !== undefined ? { linkedEventId: draft.linkedEventId } : {}),
    });
    cooldowns[draft.key] = report.tick + draft.cooldownWeeks;
  }

  const inbox = [...previousWorld.inbox, ...generated].slice(-inboxConfig.maxMessages);

  return { inbox, inboxCooldowns: cooldowns, generated };
}

/** Marca un mensaje como leído sin mutar la bandeja de entrada. */
export function markInboxMessageRead(
  inbox: readonly InboxMessage[],
  messageId: string,
): readonly InboxMessage[] {
  return inbox.map((message) =>
    message.id === messageId && !message.read ? { ...message, read: true } : message,
  );
}
