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
  /** Eventos interactivos resueltos en este tick (para registrar narrativeResult). */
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

/** Nombre legible del país, con el identificador como respaldo para estados antiguos. */
function countryName(country: CountryRuntimeState | undefined, fallbackId: string): string {
  return country?.name ?? fallbackId;
}

/**
 * Socios comerciales principales según el comercio del tick anterior (pre-shock),
 * para no perder un socio cuyo flujo con el jugador colapsa en el tick actual.
 */
function mainPartners(
  previousWorld: WorldState,
  player: string,
  limit: number,
): readonly string[] {
  const row = previousWorld.bilateralTrade[player] ?? {};
  return Object.keys(row)
    .filter((id) => id !== player && (row[id] ?? 0) > 0)
    .sort((a, b) => (row[b] ?? 0) - (row[a] ?? 0) || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, limit);
}

const CRISIS_TEMPLATES: Record<CrisisId, string> = {
  debt: "hacienda_debt_warning",
  reserves: "hacienda_bond_pressure",
  hyperinflation: "economia_inflation_alert",
  social: "interior_conflict_escalation",
};

function crisisDrafts(
  previous: CountryRuntimeState,
  next: CountryRuntimeState,
  cooldownWeeks: number,
  playerName: string,
  year: number,
  newsTemplates: NewsTemplateCatalog | undefined,
  config: EngineConfig,
): InboxDraft[] {
  const drafts: InboxDraft[] = [];
  const inflationAnnual =
    Math.pow(Math.max(1 + next.economy.inflationRate, 0), config.time.ticksPerYear) - 1;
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
    const variables: TemplateVariables = {
      country: playerName,
      value: formatNumber(
        crisis === "debt"
          ? next.fiscal.debtToGdpRatio * 100
          : crisis === "reserves"
            ? next.fiscal.bondYield10y * 100
            : crisis === "hyperinflation"
              ? inflationAnnual * 100
              : Math.min(next.politics.socialStability, next.politics.governmentApproval),
        1,
      ),
      year: String(year),
      region: next.region,
    };
    const rendered = renderTemplate(findTemplate(newsTemplates, CRISIS_TEMPLATES[crisis]), variables, {
      title: isActive ? `Crisis activada: ${label}` : `Advertencia de crisis: ${label}`,
      body: isActive
        ? `La situación de ${label.toLowerCase()} pasó a crisis activa. El gabinete evalúa medidas de contención y el impacto sobre la estabilidad.`
        : `Los indicadores de ${label.toLowerCase()} entraron en zona de advertencia. Conviene anticipar medidas antes de que la crisis se active.`,
    });
    drafts.push({
      key: `crisis:${crisis}:${after}`,
      category: "crisis",
      sender: CRISIS_SENDERS[crisis],
      title: rendered.title,
      body: rendered.body,
      severity: isActive ? "critical" : "warning",
      cooldownWeeks: rendered.cooldownWeeks ?? cooldownWeeks,
    });
  }
  return drafts;
}

/**
 * Recorta el Buzón a `maxMessages` conservando los mensajes enlazados a eventos
 * aún pendientes: sin ellos sus opciones serían inalcanzables y bloquearían el avance.
 */
export function trimInboxPreservingPending(
  messages: readonly InboxMessage[],
  pendingEvents: readonly PendingInteractiveEvent[],
  maxMessages: number,
): InboxMessage[] {
  const pendingEventIds = new Set(pendingEvents.map((event) => event.instanceId));
  const cutoff = Math.max(0, messages.length - maxMessages);
  return messages.filter(
    (messageItem, index) =>
      index >= cutoff ||
      (messageItem.linkedEventId !== undefined && pendingEventIds.has(messageItem.linkedEventId)),
  );
}

/** Genera el Buzón del jugador para el tick cerrado. Función pura y determinista. */
export function stepInbox(options: InboxStepOptions): InboxStepResult {
  const {
    previousWorld,
    world,
    report,
    eventsTriggered,
    interactiveTriggered,
    interactiveResolved,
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
  const playerName = countryName(player, playerCountryId);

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

  // 1b. Resultado narrativo de eventos interactivos resueltos con outcome.
  for (const resolved of interactiveResolved ?? []) {
    if (resolved.countryId !== playerCountryId || resolved.narrativeResult === undefined) {
      continue;
    }
    drafts.push({
      key: `event_resolved:${resolved.instanceId}`,
      category: "event",
      sender: "economia",
      title: `Decisión tomada: ${resolved.optionLabel}`,
      body: resolved.narrativeResult,
      severity: "info",
      cooldownWeeks: inboxConfig.defaultCooldownWeeks,
      linkedEventId: resolved.instanceId,
    });
  }

  // 2. Eventos históricos que afectan al jugador o tienen impacto global.
  for (const event of eventsTriggered) {
    const affectsPlayer = event.affectedCountries.includes(playerCountryId);
    const isGlobal = event.affectedCountries.length >= inboxConfig.globalEventMinAffectedCountries;
    if (!affectsPlayer && !isGlobal) {
      continue;
    }
    const affectedNames = event.affectedCountries
      .map((id) => countryName(world.countries[id], id))
      .join(", ");
    const rendered = renderTemplate(
      affectsPlayer ? findTemplate(newsTemplates, "event_generic") : undefined,
      { country: playerName, policy: event.title, date: event.date },
      {
        title: affectsPlayer
          ? `Evento histórico: ${event.title}`
          : `Noticia internacional: ${event.title}`,
        body: affectsPlayer
          ? `El evento del ${event.date} afecta a ${playerName}. Revisa el impacto sobre la economía y la estabilidad.`
          : `El evento del ${event.date} afecta a ${affectedNames}. El impacto se transmite al comercio y a los mercados internacionales.`,
      },
    );
    drafts.push({
      key: `historical:${event.id}`,
      category: affectsPlayer ? "event" : "news",
      sender: affectsPlayer ? "economia" : "prensa_internacional",
      title: rendered.title,
      body: rendered.body,
      severity: affectsPlayer ? "warning" : "info",
      cooldownWeeks: rendered.cooldownWeeks ?? inboxConfig.defaultCooldownWeeks,
    });
  }

  // 3. Activación o escalado de crisis.
  drafts.push(
    ...crisisDrafts(
      previousPlayer,
      player,
      inboxConfig.crisisCooldownWeeks,
      playerName,
      world.year,
      newsTemplates,
      config,
    ),
  );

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
      { country: playerName, policy: entry.title, date },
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
  for (const partnerId of mainPartners(previousWorld, playerCountryId, inboxConfig.mainPartnerCount)) {
    const partner = world.countries[partnerId];
    const previousPartner = previousWorld.countries[partnerId];
    if (!partner || !previousPartner) {
      continue;
    }
    const partnerName = countryName(partner, partnerId);
    const drop = exportDrop(previousWorld, world, playerCountryId, partnerId);
    // `lastMonthlyGdpGrowth` es semanal: se anualiza antes de comparar con el umbral anual.
    const partnerGrowthAnnual =
      Math.pow(Math.max(1 + partner.lastMonthlyGdpGrowth, 0), config.time.ticksPerYear) - 1;
    const contraction = partnerGrowthAnnual <= -inboxConfig.partnerContractionThreshold;
    const tradeDrop = drop >= inboxConfig.exportDropThreshold;
    if (contraction || tradeDrop) {
      const rendered = renderTemplate(
        findTemplate(newsTemplates, contraction ? "comercio_partner_recession" : "foreign_impact_contagion"),
        {
          country: playerName,
          partner: partnerName,
          value: formatNumber(Math.max(0, drop) * 100, 1),
          date,
        },
        contraction
          ? {
              title: `Contracción en ${partnerName}`,
              body: `La economía de ${partnerName} se contrajo y las exportaciones de ${playerName} hacia ese socio cayeron ${formatNumber(
                Math.max(0, drop) * 100,
                1,
              )}%.`,
            }
          : {
              title: `Caída comercial con ${partnerName}`,
              body: `Las exportaciones de ${playerName} hacia ${partnerName} cayeron ${formatNumber(
                Math.max(0, drop) * 100,
                1,
              )}% en el último tick.`,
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
          country: playerName,
          partner: partnerName,
          sector: "manufacturas",
          value: formatNumber(value, 2),
          date,
        },
        {
          title: `${partnerName} sube aranceles`,
          body: `${partnerName} elevó su arancel medio. El impacto estimado en las exportaciones de ${playerName} es de ${formatNumber(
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
    if (id === playerCountryId) {
      continue;
    }
    const issuer = world.countries[id];
    const previousIssuer = previousWorld.countries[id];
    if (!issuer || !previousIssuer || !previousIssuer.fiscal.isReserveCurrency) {
      continue;
    }
    const rateChange = issuer.economy.centralBankRate - previousIssuer.economy.centralBankRate;
    if (rateChange < inboxConfig.reserveRateHikeThreshold) {
      continue;
    }
    const issuerName = countryName(issuer, id);
    const issuerText = `${issuerName} elevó su tasa de política en ${formatNumber(
      rateChange * 100,
      2,
    )} puntos porcentuales.`;
    const globalChange =
      world.global.globalRiskFreeRate - previousWorld.global.globalRiskFreeRate;
    const rendered = renderTemplate(
      findTemplate(newsTemplates, "prensa_global_rates"),
      { country: playerName, value: formatNumber(rateChange * 100, 2), date },
      {
        title: `El emisor de reserva ${issuerName} sube su tasa`,
        body: `El cambio encarece el financiamiento de ${playerName}.`,
      },
    );
    const riskFreeText = ` La tasa libre de riesgo global se situó en ${formatNumber(
      world.global.globalRiskFreeRate * 100,
      2,
    )}%${
      globalChange >= inboxConfig.riskFreeRateChangeThreshold
        ? " y encarece el financiamiento"
        : ""
    } de ${playerName}.`;
    drafts.push({
      key: `foreign_impact:reserve_rate:${id}`,
      category: "foreign_impact",
      sender: "comercio",
      title: rendered.title,
      body: `${issuerText} ${rendered.body}${riskFreeText}`,
      severity: "warning",
      cooldownWeeks: rendered.cooldownWeeks ?? inboxConfig.foreignImpactCooldownWeeks,
    });
  }

  if (previousWorld.global.globalOilPriceIndex > 1e-9) {
    const oilChange =
      (world.global.globalOilPriceIndex - previousWorld.global.globalOilPriceIndex) /
      previousWorld.global.globalOilPriceIndex;
    if (Math.abs(oilChange) >= inboxConfig.oilShockThreshold) {
      const value = formatNumber(Math.abs(oilChange) * 100, 1);
      const rendered =
        oilChange >= 0
          ? renderTemplate(
              findTemplate(newsTemplates, "prensa_oil_shock"),
              { commodity: "petróleo", value, country: playerName },
              {
                title: `El precio del petróleo sube ${value}%`,
                body: `El precio internacional del petróleo subió ${value}%. El shock golpea la factura energética y los costos de ${playerName}.`,
              },
            )
          : {
              title: "Shock del petróleo en los mercados globales",
              body: `El precio internacional del petróleo cayó ${value}%. El shock golpea la factura energética y los costos de ${playerName}.`,
            };
      drafts.push({
        key: "foreign_impact:oil_shock",
        category: "foreign_impact",
        sender: "comercio",
        title: rendered.title,
        body: rendered.body,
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
      // Tasas anualizadas y saldo fiscal anualizado sobre PIB, igual que `journal.ts`.
      const gdpGrowthAnnual =
        Math.pow(Math.max(1 + player.lastMonthlyGdpGrowth, 0), config.time.ticksPerYear) - 1;
      const fiscalPct =
        gdp > 1e-9 ? ((fiscalBalance * config.time.ticksPerYear) / gdp) * 100 : 0;
      const growthText = formatNumber(gdpGrowthAnnual * 100, 2);
      const detail = ` PIB de ${formatNumber(gdp, 1)} mil millones de USD, saldo fiscal de ${formatNumber(
        fiscalBalance,
        2,
      )} mil millones (${formatNumber(fiscalPct, 2)}% anual del PIB), deuda de ${formatNumber(
        player.fiscal.debtToGdpRatio * 100,
        1,
      )}% del PIB, inflación de ${formatNumber(
        player.economy.inflationRate * 100,
        1,
      )}% y seguridad de ${formatNumber(player.security.securityIndex, 0)}/100.`;
      const rendered = renderTemplate(
        findTemplate(newsTemplates, "minister_monthly_summary"),
        { country: playerName, date, value: growthText },
        {
          title: `Resumen mensual de ministros — ${date}`,
          body: `Cierre de ${date}: crecimiento anual de ${growthText}%.`,
        },
      );
      drafts.push({
        key: "minister:monthly",
        category: "minister",
        sender: "economia",
        title: rendered.title,
        body: `${rendered.body}${detail}`,
        severity: "info",
        cooldownWeeks: rendered.cooldownWeeks ?? inboxConfig.monthlyReportCooldownWeeks,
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

  for (const key of Object.keys(cooldowns)) {
    if ((cooldowns[key] ?? 0) <= report.tick) {
      delete cooldowns[key];
    }
  }

  const combined = [...previousWorld.inbox, ...generated];
  const inbox = trimInboxPreservingPending(
    combined,
    world.pendingEvents,
    inboxConfig.maxMessages,
  );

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
