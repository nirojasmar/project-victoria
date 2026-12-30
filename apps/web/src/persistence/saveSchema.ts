import { z } from "zod";
import {
  ActiveBillSchema,
  CabinetStateSchema,
  CabinetStateV2Schema,
  CountryCrisesStateSchema,
  CountryResourcesStateSchema,
  CountrySecuritySchema,
  CountryTechnologyStateSchema,
  DifficultyLevelSchema,
  WorldCyberStateSchema,
  WorldDiplomacyStateSchema,
  WorldStrategicResourcesStateSchema,
  DiscretePoliciesStateSchema,
  ENGINE_CONFIG,
  GameOverStateSchema,
  InboxMessageSchema,
  JournalEntrySchema,
  MINISTRY_IDS,
  ParliamentStateSchema,
  PendingInteractiveEventSchema,
  PoliticsV2StateSchema,
  RESOURCE_IDS,
  RegionsRuntimeListSchema,
  ResourceEndowmentMapSchema,
  ResourcePolicyMapSchema,
  ResourcePriceMapSchema,
  ResourceStateMapSchema,
  ScheduledChainEventSchema,
  StructuralModifierSchema,
  applyActiveLawModifiers,
  createDefaultReformCatalog,
  createDefaultTechCatalog,
  createInitialCountryTechnologyState,
  createInitialCyberState,
  createInitialDiplomacyState,
  createInitialStrategicResourcesState,
  createRng,
  type CountryRuntimeState,
  type HistorySeries,
  type MonthlyReport,
  type RngState,
  type SimulationMode,
  type TrackedMetric,
  type WorldGlobalHistorySeries,
  type WorldHistorySeries,
  type WorldMonthlyReport,
  type WorldState,
} from "@victoria/engine";
import type { SimulationSavePayload } from "../worker/protocol";

export const SAVE_VERSION = "2.1.0";

/** Versión inmediatamente anterior con migración automática limpia. */
export const PREVIOUS_SAVE_VERSION = "2.0.0";

const LAYER2_BLOCK_KEYS = [
  "technology",
  "strategicResources",
  "diplomacy",
  "cyber",
] as const;

/** Guardados del prototipo 2022 (0.1.x–0.4.x), incompatibles con NeoWorld v2. */
const LEGACY_PROTOTYPE_VERSION_PATTERN = /^0\.[1-4]\./;

/** Cifras significativas a las que se cuantifican las series históricas (4 mantiene el guardado de 120 meses bajo 350 KB). */
const QUANTIZE_DIGITS = 4;

/** Meses recientes de `causalLog` que conservan el desglose completo por país. */
const CAUSAL_DETAIL_MONTHS = 4;

/** Informes de resumen (acciones IA y eventos) que conserva el guardado. */
const CAUSAL_SUMMARY_MONTHS = 12;

const MODES = ["sandbox", "historical_2022"] as const;

const COUNTRY_HISTORY_KEYS = [
  "ticks",
  "dates",
  "gdp",
  "inflation",
  "unemployment",
  "informality",
  "debtToGdp",
  "bondYield",
  "energyInfra",
  "transportInfra",
  "telecomInfra",
  "investmentClimate",
  "approval",
  "stability",
] as const;

const SECTOR_HISTORY_KEYS = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
] as const;

const GLOBAL_HISTORY_KEYS = [
  "worldGdp",
  "worldInflation",
  "worldTrade",
  "oilPriceIndex",
  "riskFreeRate",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumberArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((item) => typeof item === "number" && Number.isFinite(item))
  );
}

function isNumberArrayOfLength(value: unknown, length: number): boolean {
  return isNumberArray(value) && value.length === length;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

const GLOBAL_METRIC_KEYS = [
  "worldGdpBillionsUsd",
  "globalOilPriceIndex",
  "globalRiskFreeRate",
  "oilDemandIndex",
  "oilSupplyIndex",
  "globalDemandGrowthAnnual",
] as const;

/** Los seis agregados que `stepGlobalMarkets` necesita finitos para poder avanzar. */
export function hasValidGlobalMetrics(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return GLOBAL_METRIC_KEYS.every((key) => isFiniteNumber(value[key]));
}

const RESOURCE_POLICY_KEYS = ["subsidyPctGdp", "regulatoryStance", "tariffRate"] as const;

const ACTIVE_BILL_KEYS = [
  "lawId",
  "category",
  "stage",
  "weeksInStage",
  "supportBonus",
  "concessionsApplied",
  "bribeCount",
  "scandalRisk",
] as const;

const MINISTER_MANDATE_KEYS = ["delegated", "lastActionTick"] as const;

// Los esquemas del motor usan `.default(...)`; en guardados 0.4.0 las claves
// deben existir explícitamente para no aceptar archivos incompletos.
function isCountryResourcesEntry(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  const { policies } = value;
  if (
    !isRecord(policies) ||
    !RESOURCE_IDS.every((id) => Object.hasOwn(policies, id))
  ) {
    return false;
  }
  for (const id of RESOURCE_IDS) {
    const policy = policies[id];
    if (
      !isRecord(policy) ||
      !RESOURCE_POLICY_KEYS.every((key) => Object.hasOwn(policy, key))
    ) {
      return false;
    }
  }
  if (
    !Object.hasOwn(value, "endowments") ||
    !ResourceEndowmentMapSchema.safeParse(value.endowments).success
  ) {
    return false;
  }
  if (
    !Object.hasOwn(value, "states") ||
    !ResourceStateMapSchema.safeParse(value.states).success
  ) {
    return false;
  }
  return (
    ResourcePolicyMapSchema.safeParse(policies).success &&
    CountryResourcesStateSchema.safeParse(value).success
  );
}

function isParliamentEntry(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (
    !Object.hasOwn(value, "factions") ||
    !Object.hasOwn(value, "activeLaws") ||
    !Array.isArray(value.factions) ||
    !isRecord(value.activeLaws)
  ) {
    return false;
  }
  return ParliamentStateSchema.safeParse(value).success;
}

function isActiveBillEntry(value: unknown, parliament: unknown): boolean {
  if (
    !isRecord(value) ||
    !ACTIVE_BILL_KEYS.every((key) => Object.hasOwn(value, key)) ||
    !ActiveBillSchema.safeParse(value).success
  ) {
    return false;
  }
  const bill = value as { lawId: string; category: string; stage: string };
  const catalog = createDefaultReformCatalog();
  if (!Object.hasOwn(catalog, bill.lawId)) {
    return false;
  }
  if (catalog[bill.lawId]!.category !== bill.category) {
    return false;
  }
  if (
    bill.stage === "upper_chamber" &&
    !(isRecord(parliament) && parliament.hasUpperChamber === true)
  ) {
    return false;
  }
  return true;
}

function isCabinetEntry(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  for (const ministry of MINISTRY_IDS) {
    const mandate = value[ministry];
    if (mandate === undefined) {
      continue;
    }
    if (
      !isRecord(mandate) ||
      !MINISTER_MANDATE_KEYS.every((key) => Object.hasOwn(mandate, key))
    ) {
      return false;
    }
  }
  return CabinetStateSchema.safeParse(value).success;
}

/** Bloques v2 opcionales de Capa 1: ausentes en Ola 0, estrictos si aparecen. */
function hasValidCountryV2Blocks(country: Record<string, unknown>, countryId: string): boolean {
  if (country.regions !== undefined) {
    if (
      !Array.isArray(country.regions) ||
      !RegionsRuntimeListSchema.safeParse(country.regions).success
    ) {
      return false;
    }
    for (const region of country.regions) {
      if (!isRecord(region) || region.countryId !== countryId) {
        return false;
      }
    }
  }
  if (
    country.discretePolicies !== undefined &&
    !DiscretePoliciesStateSchema.safeParse(country.discretePolicies).success
  ) {
    return false;
  }
  if (
    country.politicsV2 !== undefined &&
    !PoliticsV2StateSchema.safeParse(country.politicsV2).success
  ) {
    return false;
  }
  if (
    country.cabinetV2 !== undefined &&
    !CabinetStateV2Schema.safeParse(country.cabinetV2).success
  ) {
    return false;
  }
  return true;
}

/** Validación estructural del mundo: suficiente para rechazar archivos corruptos sin duplicar todo el modelo. */
export function isWorldState(value: unknown): value is WorldState {
  if (!isRecord(value)) {
    return false;
  }
  if (!Number.isInteger(value.tick) || (value.tick as number) < 0) {
    return false;
  }
  if (!Number.isInteger(value.year) || !Number.isInteger(value.month)) {
    return false;
  }
  if (value.mode !== "sandbox" && value.mode !== "historical_2022") {
    return false;
  }
  if (
    !Number.isInteger(value.week) ||
    (value.week as number) < 1 ||
    (value.week as number) > ENGINE_CONFIG.time.weeksPerMonth
  ) {
    return false;
  }
  if (!DifficultyLevelSchema.safeParse(value.difficulty).success) {
    return false;
  }
  if (
    !Array.isArray(value.countryOrder) ||
    !value.countryOrder.every((id) => typeof id === "string")
  ) {
    return false;
  }
  if (
    !isRecord(value.countries) ||
    !isRecord(value.global) ||
    !hasValidGlobalMetrics(value.global)
  ) {
    return false;
  }
  const resourcePrices = value.global.resourcePrices;
  if (
    !isRecord(resourcePrices) ||
    !RESOURCE_IDS.every((id) => Object.hasOwn(resourcePrices, id)) ||
    !ResourcePriceMapSchema.safeParse(resourcePrices).success
  ) {
    return false;
  }
  if (
    !isRecord(value.resources) ||
    !isRecord(value.parliament) ||
    !isRecord(value.activeBill) ||
    !isRecord(value.cabinet)
  ) {
    return false;
  }
  if (!isRecord(value.bilateralTrade) || !isRecord(value.tradeFrictions)) {
    return false;
  }
  if (!isRecord(value.aiMemory) || !Array.isArray(value.triggeredEvents)) {
    return false;
  }
  if (
    !Array.isArray(value.pendingEvents) ||
    !value.pendingEvents.every(
      (event) => PendingInteractiveEventSchema.safeParse(event).success,
    )
  ) {
    return false;
  }
  if (
    !isRecord(value.eventFlags) ||
    !Object.values(value.eventFlags).every(
      (flags) => Array.isArray(flags) && flags.every((flag) => typeof flag === "string"),
    )
  ) {
    return false;
  }
  if (
    !Array.isArray(value.scheduledChainEvents) ||
    !value.scheduledChainEvents.every(
      (event) => ScheduledChainEventSchema.safeParse(event).success,
    )
  ) {
    return false;
  }
  if (
    !Array.isArray(value.inbox) ||
    !value.inbox.every((message) => InboxMessageSchema.safeParse(message).success)
  ) {
    return false;
  }
  if (!GameOverStateSchema.safeParse(value.gameStatus).success) {
    return false;
  }
  const countries = value.countries;
  const orderValid = value.countryOrder.every((id) => {
    const country = countries[id as string];
    return (
      isRecord(country) &&
      CountrySecuritySchema.safeParse(country.security).success &&
      CountryCrisesStateSchema.safeParse(country.crises).success &&
      Array.isArray(country.structuralModifiers) &&
      country.structuralModifiers.every(
        (modifier) => StructuralModifierSchema.safeParse(modifier).success,
      ) &&
      Array.isArray(country.journalEntries) &&
      country.journalEntries.every(
        (entry) => JournalEntrySchema.safeParse(entry).success,
      ) &&
      hasValidCountryV2Blocks(country, id as string)
    );
  });
  if (!orderValid) {
    return false;
  }
  for (const key of ["milestoneTick", "endTick"] as const) {
    const tick = value[key];
    if (tick !== undefined && (!Number.isInteger(tick) || (tick as number) <= 0)) {
      return false;
    }
  }
  const knownCountryIds = new Set(value.countryOrder as string[]);
  const isKnownCountry = (countryId: unknown): boolean =>
    typeof countryId === "string" &&
    knownCountryIds.has(countryId) &&
    isRecord(countries[countryId]);
  const isCountryScopedRecord = (
    record: unknown,
    validate: (entry: unknown) => boolean,
  ): boolean =>
    record === undefined ||
    (isRecord(record) &&
      Object.entries(record).every(
        ([countryId, entry]) => isKnownCountry(countryId) && validate(entry),
      ));
  if (
    !isCountryScopedRecord(
      value.discretePolicies,
      (entry) => DiscretePoliciesStateSchema.safeParse(entry).success,
    ) ||
    !isCountryScopedRecord(
      value.politicsV2,
      (entry) => PoliticsV2StateSchema.safeParse(entry).success,
    ) ||
    !isCountryScopedRecord(
      value.cabinetV2,
      (entry) => CabinetStateV2Schema.safeParse(entry).success,
    )
  ) {
    return false;
  }
  const resources = value.resources;
  const parliament = value.parliament;
  const activeBill = value.activeBill;
  const cabinet = value.cabinet;
  if (
    !value.countryOrder.every(
      (id) =>
        isCountryResourcesEntry(resources[id]) &&
        isParliamentEntry(parliament[id]) &&
        isCabinetEntry(cabinet[id]),
    ) ||
    !Object.keys(resources).every((countryId) => isKnownCountry(countryId)) ||
    !Object.keys(parliament).every((countryId) => isKnownCountry(countryId)) ||
    !Object.keys(cabinet).every((countryId) => isKnownCountry(countryId)) ||
    !Object.entries(activeBill).every(
      ([countryId, bill]) =>
        isKnownCountry(countryId) && isActiveBillEntry(bill, parliament[countryId]),
    )
  ) {
    return false;
  }
  if (
    !value.scheduledChainEvents.every((event) =>
      isKnownCountry((event as { countryId?: unknown }).countryId),
    ) ||
    !value.pendingEvents.every((event) =>
      isKnownCountry((event as { countryId?: unknown }).countryId),
    ) ||
    !Object.keys(value.eventFlags).every((countryId) => isKnownCountry(countryId))
  ) {
    return false;
  }
  if (value.technology !== undefined) {
    if (!isRecord(value.technology)) return false;
    if (!Object.keys(value.technology).every((countryId) => isKnownCountry(countryId))) {
      return false;
    }
    if (
      !value.countryOrder.every((countryId) =>
        CountryTechnologyStateSchema.safeParse(
          (value.technology as Record<string, unknown>)[countryId as string],
        ).success,
      )
    ) {
      return false;
    }
  }
  if (value.strategicResources !== undefined) {
    if (!WorldStrategicResourcesStateSchema.safeParse(value.strategicResources).success) {
      return false;
    }
    const balances = (value.strategicResources as { balancesByCountry: Record<string, unknown> })
      .balancesByCountry;
    if (
      !Object.keys(balances).every((countryId) => isKnownCountry(countryId)) ||
      !value.countryOrder.every((countryId) => Object.hasOwn(balances, countryId as string))
    ) {
      return false;
    }
  }
  if (value.diplomacy !== undefined) {
    if (!WorldDiplomacyStateSchema.safeParse(value.diplomacy).success) {
      return false;
    }
    const diplomacy = value.diplomacy as {
      overlordsByVassal: Record<string, unknown>;
      lastAiReviewTickByCountry: Record<string, unknown>;
    };
    if (
      !Object.keys(diplomacy.overlordsByVassal).every((countryId) => isKnownCountry(countryId)) ||
      !Object.values(diplomacy.overlordsByVassal).every((countryId) => isKnownCountry(countryId)) ||
      !Object.keys(diplomacy.lastAiReviewTickByCountry).every((countryId) =>
        isKnownCountry(countryId),
      )
    ) {
      return false;
    }
  }
  if (value.cyber !== undefined) {
    if (!WorldCyberStateSchema.safeParse(value.cyber).success) {
      return false;
    }
    const byCountry = (value.cyber as { byCountry: Record<string, unknown> }).byCountry;
    if (
      !Object.keys(byCountry).every((countryId) => isKnownCountry(countryId)) ||
      !value.countryOrder.every((countryId) => Object.hasOwn(byCountry, countryId as string))
    ) {
      return false;
    }
  }
  return true;
}

function isHistorySeries(value: unknown, expectedPoints: number): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (!isNumberArrayOfLength(value.ticks, expectedPoints)) {
    return false;
  }
  if (!Array.isArray(value.dates) || value.dates.length !== expectedPoints) {
    return false;
  }
  if (!value.dates.every((date) => typeof date === "string")) {
    return false;
  }
  for (const key of COUNTRY_HISTORY_KEYS) {
    if (key === "ticks" || key === "dates") {
      continue;
    }
    if (!isNumberArrayOfLength(value[key], expectedPoints)) {
      return false;
    }
  }
  if (!isRecord(value.sectorGdp)) {
    return false;
  }
  const sectorGdp = value.sectorGdp;
  return SECTOR_HISTORY_KEYS.every((key) =>
    isNumberArrayOfLength(sectorGdp[key], expectedPoints),
  );
}

function isWorldHistorySeries(value: unknown): value is WorldHistorySeries {
  if (!isRecord(value)) {
    return false;
  }
  if (!isNumberArray(value.ticks)) {
    return false;
  }
  const expectedPoints = value.ticks.length;
  if (!Array.isArray(value.dates) || value.dates.length !== expectedPoints) {
    return false;
  }
  if (!value.dates.every((date) => typeof date === "string")) {
    return false;
  }
  if (!isRecord(value.global)) {
    return false;
  }
  for (const key of GLOBAL_HISTORY_KEYS) {
    if (!isNumberArrayOfLength(value.global[key], expectedPoints)) {
      return false;
    }
  }
  if (!isRecord(value.countries)) {
    return false;
  }
  return Object.values(value.countries).every((series) =>
    isHistorySeries(series, expectedPoints),
  );
}

const GLOBAL_REPORT_METRIC_KEYS = [
  "worldGdp",
  "globalOilPriceIndex",
  "globalRiskFreeRate",
  "worldTradeVolume",
] as const;

const COUNTRY_REPORT_METRIC_KEYS = [
  "gdp",
  "inflationRate",
  "unemploymentRate",
  "informalityRate",
  "debtToGdpRatio",
  "investmentClimate",
  "governmentApproval",
  "socialStability",
  "fiscalBalance",
  "infrastructure",
  "tradeBalance",
  "exchangeRateIndex",
  "bondYield10y",
] as const;

const INFRASTRUCTURE_METRIC_KEYS = ["energy", "transport", "telecom"] as const;

function isTrackedMetric(value: unknown): boolean {
  return (
    isRecord(value) &&
    isFiniteNumber(value.value) &&
    isFiniteNumber(value.previous) &&
    Array.isArray(value.drivers) &&
    value.drivers.every(
      (driver) =>
        isRecord(driver) &&
        typeof driver.id === "string" &&
        typeof driver.label === "string" &&
        isFiniteNumber(driver.delta),
    )
  );
}

function isMetricRecord(value: unknown, keys: readonly string[]): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return keys.every((key) => isTrackedMetric(value[key]));
}

function isOptionalNumberRecord(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.values(value).every((entry) => entry === undefined || isFiniteNumber(entry))
  );
}

function isPolicyDecisions(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  for (const key of ["centralBankRate", "avgTariffRate"] as const) {
    if (value[key] !== undefined && !isFiniteNumber(value[key])) {
      return false;
    }
  }
  for (const key of ["taxRates", "budgetPctGdp"] as const) {
    if (value[key] !== undefined && !isOptionalNumberRecord(value[key])) {
      return false;
    }
  }
  if (value.resourcePolicies !== undefined) {
    if (!isRecord(value.resourcePolicies)) return false;
    for (const [resourceId, policy] of Object.entries(value.resourcePolicies)) {
      if (!(RESOURCE_IDS as readonly string[]).includes(resourceId) || !isRecord(policy)) {
        return false;
      }
      for (const key of ["subsidyPctGdp", "tariffRate"] as const) {
        if (policy[key] !== undefined && !isFiniteNumber(policy[key])) return false;
      }
      if (
        policy.regulatoryStance !== undefined &&
        policy.regulatoryStance !== "restrict" &&
        policy.regulatoryStance !== "neutral" &&
        policy.regulatoryStance !== "promote"
      ) {
        return false;
      }
    }
  }
  if (value.legislativeActions !== undefined) {
    if (!Array.isArray(value.legislativeActions)) return false;
    for (const action of value.legislativeActions) {
      if (!isRecord(action) || typeof action.type !== "string") return false;
      if (action.type === "propose_law" && typeof action.lawId !== "string") return false;
      if (action.type === "withdraw_bill") continue;
      if (action.type === "offer_concession" || action.type === "bribe_faction") {
        if (typeof action.factionId !== "string") return false;
        continue;
      }
      if (action.type !== "propose_law") return false;
    }
  }
  if (value.cabinetActions !== undefined) {
    if (!Array.isArray(value.cabinetActions)) return false;
    for (const action of value.cabinetActions) {
      if (!isRecord(action) || typeof action.type !== "string") return false;
      if (!(MINISTRY_IDS as readonly string[]).includes(String(action.ministry))) return false;
      if (action.type === "appoint_minister" && typeof action.ministerId !== "string") return false;
      if (action.type === "set_mandate" && typeof action.mandate !== "string") return false;
      if (action.type === "set_delegated" && typeof action.delegated !== "boolean") return false;
      if (
        action.type !== "appoint_minister" &&
        action.type !== "set_mandate" &&
        action.type !== "set_delegated"
      ) {
        return false;
      }
    }
  }
  return true;
}

function isActiveEventRecord(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.date === "string" &&
    typeof value.title === "string" &&
    Array.isArray(value.affectedCountries) &&
    value.affectedCountries.every((id) => typeof id === "string")
  );
}

function isMonthlyReport(value: unknown): boolean {
  if (!isMetricRecord(value, COUNTRY_REPORT_METRIC_KEYS)) {
    return false;
  }
  return isMetricRecord(
    (value as Record<string, unknown>).infrastructureBreakdown,
    INFRASTRUCTURE_METRIC_KEYS,
  );
}

function isWorldMonthlyReport(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  if (!Number.isInteger(value.tick) || (value.tick as number) < 0) {
    return false;
  }
  if (typeof value.date !== "string") {
    return false;
  }
  if (!isMetricRecord(value.global, GLOBAL_REPORT_METRIC_KEYS)) {
    return false;
  }
  if (!isRecord(value.countries)) {
    return false;
  }
  for (const report of Object.values(value.countries)) {
    if (!isMonthlyReport(report)) {
      return false;
    }
  }
  if (!isRecord(value.aiActions)) {
    return false;
  }
  for (const action of Object.values(value.aiActions)) {
    if (
      !isRecord(action) ||
      typeof action.applied !== "boolean" ||
      (action.decisions !== undefined && !isPolicyDecisions(action.decisions)) ||
      !Array.isArray(action.reasons) ||
      !action.reasons.every((reason) => typeof reason === "string")
    ) {
      return false;
    }
  }
  return (
    Array.isArray(value.eventsTriggered) &&
    value.eventsTriggered.every(isActiveEventRecord)
  );
}

/** Valida un registro causal completo con la forma real que produce `stepWorld`. */
export function isCausalLog(value: unknown): value is WorldMonthlyReport[] {
  return Array.isArray(value) && value.every(isWorldMonthlyReport);
}

const RngStateSchema = z.object({
  i: z.number().int().min(0).max(255),
  j: z.number().int().min(0).max(255),
  S: z.array(z.number().int().min(0).max(255)).length(256),
});

/**
 * Envelope de guardado. El mundo, el histórico y el registro causal se validan
 * estructuralmente aquí y por completo en el motor al cargar.
 */
function refineSaveGameFields(
  save: {
    playerCountryId: string;
    mode: SimulationMode;
    world: WorldState;
    history: WorldHistorySeries;
  },
  ctx: z.RefinementCtx,
  requireLayer2: boolean,
): void {
  if (!isRecord(save.world) || !isRecord(save.history)) {
    return;
  }
  const expectedPoints = save.world.tick + 1;
  const historyTicks = save.history.ticks as number[];
  if (historyTicks.length !== expectedPoints) {
    ctx.addIssue({
      code: "custom",
      path: ["history", "ticks"],
      message: "El histórico no coincide con el mes de la partida.",
    });
  }
  if (historyTicks.at(-1) !== save.world.tick) {
    ctx.addIssue({
      code: "custom",
      path: ["history", "ticks"],
      message: "El último punto del histórico no coincide con el mes de la partida.",
    });
  }
  if (save.mode !== save.world.mode) {
    ctx.addIssue({
      code: "custom",
      path: ["mode"],
      message: "El modo del guardado no coincide con el mundo.",
    });
  }
  const countries = save.world.countries as Record<string, unknown>;
  const playerCountry = countries[save.playerCountryId];
  if (!isRecord(playerCountry)) {
    ctx.addIssue({
      code: "custom",
      path: ["playerCountryId"],
      message: "El país del jugador no existe en la partida.",
    });
  } else if (playerCountry.playable !== true) {
    ctx.addIssue({
      code: "custom",
      path: ["playerCountryId"],
      message: "El país del jugador no es jugable.",
    });
  }
  const historyCountries = save.history.countries as Record<string, unknown>;
  for (const countryId of save.world.countryOrder) {
    if (!isRecord(historyCountries[countryId])) {
      ctx.addIssue({
        code: "custom",
        path: ["history", "countries", countryId],
        message: `Falta el histórico de ${countryId}.`,
      });
    }
  }
  if (requireLayer2) {
    const worldRecord = save.world as unknown as Record<string, unknown>;
    for (const key of LAYER2_BLOCK_KEYS) {
      if (worldRecord[key] === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["world", key],
          message: `Falta el bloque de Capa 2 "${key}" en el guardado v${SAVE_VERSION}.`,
        });
      }
    }
  }
}

const saveGameBaseShape = {
  savedAt: z.string().min(1),
  playerCountryId: z.string().min(1),
  seed: z.union([z.string(), z.number().finite()]),
  mode: z.enum(MODES),
  world: z.custom<WorldState>(isWorldState, {
    message: "El mundo de la partida no es válido.",
  }),
  history: z.custom<WorldHistorySeries>(isWorldHistorySeries, {
    message: "El histórico de la partida no es válido.",
  }),
  causalLog: z.custom<WorldMonthlyReport[]>(isCausalLog, {
    message: "El registro causal de la partida no es válido.",
  }),
  rngState: RngStateSchema,
};

export const SaveGameSchema = z
  .object({
    saveVersion: z.literal(SAVE_VERSION),
    ...saveGameBaseShape,
  })
  .superRefine((save, ctx) => refineSaveGameFields(save, ctx, true));

const LegacySaveGameV20Schema = z
  .object({
    saveVersion: z.literal(PREVIOUS_SAVE_VERSION),
    ...saveGameBaseShape,
  })
  .superRefine((save, ctx) => refineSaveGameFields(save, ctx, false));

export type SaveGame = z.infer<typeof SaveGameSchema>;
type LegacySaveGameV20 = z.infer<typeof LegacySaveGameV20Schema>;

export interface SaveGameMeta {
  playerCountryId: string;
  seed: string | number;
  mode: SimulationMode;
}

/** Construye un guardado listo para validar y serializar. */
export function createSaveGame(
  snapshot: SimulationSavePayload,
  meta: SaveGameMeta,
  savedAt = new Date().toISOString(),
): SaveGame {
  return {
    saveVersion: SAVE_VERSION,
    savedAt,
    playerCountryId: meta.playerCountryId,
    seed: meta.seed,
    mode: meta.mode,
    world: snapshot.world,
    history: snapshot.history,
    causalLog: snapshot.causalLog,
    rngState: {
      i: snapshot.rngState.i,
      j: snapshot.rngState.j,
      S: [...snapshot.rngState.S],
    },
  };
}

export function isRngState(value: unknown): value is RngState {
  return RngStateSchema.safeParse(value).success;
}

/** Serie histórica compacta: sin `ticks`/`dates` duplicados por país. */
type CompactHistorySeries = Omit<HistorySeries, "ticks" | "dates">;

interface CompactWorldHistorySeries {
  ticks: number[];
  dates: string[];
  global: WorldGlobalHistorySeries;
  countries: Record<string, CompactHistorySeries>;
}

interface CompactAiAction {
  applied: boolean;
  reasons: readonly string[];
}

interface CompactMonthlyReport {
  tick: number;
  date: string;
  global: WorldMonthlyReport["global"];
  countries: Record<string, MonthlyReport>;
  aiActions: Record<string, CompactAiAction>;
  eventsTriggered: WorldMonthlyReport["eventsTriggered"];
  interactiveEvents?: WorldMonthlyReport["interactiveEvents"];
}

function quantizeValue(value: number): number {
  return Number.isFinite(value) ? Number(value.toPrecision(QUANTIZE_DIGITS)) : value;
}

function quantizeArray(values: readonly number[]): number[] {
  return values.map(quantizeValue);
}

function compactHistorySeries(series: HistorySeries): CompactHistorySeries {
  return {
    gdp: quantizeArray(series.gdp),
    sectorGdp: {
      agriculture: quantizeArray(series.sectorGdp.agriculture),
      oilAndMining: quantizeArray(series.sectorGdp.oilAndMining),
      industry: quantizeArray(series.sectorGdp.industry),
      services: quantizeArray(series.sectorGdp.services),
      technology: quantizeArray(series.sectorGdp.technology),
    },
    inflation: quantizeArray(series.inflation),
    unemployment: quantizeArray(series.unemployment),
    informality: quantizeArray(series.informality),
    debtToGdp: quantizeArray(series.debtToGdp),
    bondYield: quantizeArray(series.bondYield),
    energyInfra: quantizeArray(series.energyInfra),
    transportInfra: quantizeArray(series.transportInfra),
    telecomInfra: quantizeArray(series.telecomInfra),
    investmentClimate: quantizeArray(series.investmentClimate),
    approval: quantizeArray(series.approval),
    stability: quantizeArray(series.stability),
  };
}

function compactHistory(history: WorldHistorySeries): CompactWorldHistorySeries {
  const countries: Record<string, CompactHistorySeries> = {};
  for (const [countryId, series] of Object.entries(history.countries)) {
    countries[countryId] = compactHistorySeries(series);
  }
  return {
    ticks: history.ticks,
    dates: history.dates,
    global: {
      worldGdp: quantizeArray(history.global.worldGdp),
      worldInflation: quantizeArray(history.global.worldInflation),
      worldTrade: quantizeArray(history.global.worldTrade),
      oilPriceIndex: quantizeArray(history.global.oilPriceIndex),
      riskFreeRate: quantizeArray(history.global.riskFreeRate),
    },
    countries,
  };
}

/**
 * Reduce el registro causal: conserva los últimos 12 meses como resumen para
 * el feed (acciones IA, eventos y global sin drivers) y solo los 4 más
 * recientes mantienen el desglose completo del país jugador. Los meses
 * anteriores al último pierden los drivers, que la interfaz solo lee del
 * informe más reciente, para mantener el guardado por debajo de 350 KB.
 */
function compactCausalLog(
  reports: readonly WorldMonthlyReport[],
  playerCountryId: string,
): CompactMonthlyReport[] {
  const lastTick = reports.at(-1)?.tick ?? -1;
  return reports
    .filter((report) => report.tick > lastTick - CAUSAL_SUMMARY_MONTHS)
    .map((report) => {
      const detailed = report.tick > lastTick - CAUSAL_DETAIL_MONTHS;
      const playerReport = detailed ? report.countries[playerCountryId] : undefined;
      const aiActions: Record<string, CompactAiAction> = {};
      for (const [countryId, action] of Object.entries(report.aiActions)) {
        // Los resúmenes antiguos solo alimentan el feed (acciones aplicadas).
        if (!detailed && !action.applied && action.reasons.length === 0) {
          continue;
        }
        aiActions[countryId] = { applied: action.applied, reasons: action.reasons };
      }
      const compact: CompactMonthlyReport = {
        tick: report.tick,
        date: report.date,
        global: compactGlobal(report.global, report.tick === lastTick),
        countries: playerReport
          ? { [playerCountryId]: compactMonthlyReport(playerReport, report.tick === lastTick) }
          : {},
        aiActions,
        eventsTriggered: report.eventsTriggered,
      };
      if (report.interactiveEvents) {
        compact.interactiveEvents = report.interactiveEvents;
      }
      return compact;
    });
}

function compactDriver(driver: TrackedMetric["drivers"][number]): TrackedMetric["drivers"][number] {
  return { id: driver.id, label: driver.label, delta: quantizeValue(driver.delta) };
}

function compactMetric(metric: TrackedMetric, withDrivers: boolean): TrackedMetric {
  return {
    value: quantizeValue(metric.value),
    previous: quantizeValue(metric.previous),
    drivers: withDrivers ? metric.drivers.map(compactDriver) : [],
  };
}

function compactGlobal(
  global: WorldMonthlyReport["global"],
  withDrivers: boolean,
): WorldMonthlyReport["global"] {
  return {
    worldGdp: compactMetric(global.worldGdp, withDrivers),
    globalOilPriceIndex: compactMetric(global.globalOilPriceIndex, withDrivers),
    globalRiskFreeRate: compactMetric(global.globalRiskFreeRate, withDrivers),
    worldTradeVolume: compactMetric(global.worldTradeVolume, withDrivers),
  };
}

function compactMonthlyReport(report: MonthlyReport, withDrivers: boolean): MonthlyReport {
  const compact: MonthlyReport = {
    gdp: compactMetric(report.gdp, withDrivers),
    inflationRate: compactMetric(report.inflationRate, withDrivers),
    unemploymentRate: compactMetric(report.unemploymentRate, withDrivers),
    informalityRate: compactMetric(report.informalityRate, withDrivers),
    debtToGdpRatio: compactMetric(report.debtToGdpRatio, withDrivers),
    investmentClimate: compactMetric(report.investmentClimate, withDrivers),
    governmentApproval: compactMetric(report.governmentApproval, withDrivers),
    socialStability: compactMetric(report.socialStability, withDrivers),
    fiscalBalance: compactMetric(report.fiscalBalance, withDrivers),
    infrastructure: compactMetric(report.infrastructure, withDrivers),
    infrastructureBreakdown: {
      energy: compactMetric(report.infrastructureBreakdown.energy, withDrivers),
      transport: compactMetric(report.infrastructureBreakdown.transport, withDrivers),
      telecom: compactMetric(report.infrastructureBreakdown.telecom, withDrivers),
    },
    tradeBalance: compactMetric(report.tradeBalance, withDrivers),
    exchangeRateIndex: compactMetric(report.exchangeRateIndex, withDrivers),
    bondYield10y: compactMetric(report.bondYield10y, withDrivers),
  };
  if (report.securityIndex) {
    compact.securityIndex = compactMetric(report.securityIndex, withDrivers);
  }
  if (report.crisisAlerts) {
    compact.crisisAlerts = report.crisisAlerts;
  }
  if (report.newlyCompletedJournalIds) {
    compact.newlyCompletedJournalIds = [...report.newlyCompletedJournalIds];
  }
  return compact;
}

function sameEffects(actual: unknown, expected: unknown): boolean {
  if (!isRecord(actual) || !isRecord(expected)) {
    return false;
  }
  const actualKeys = Object.keys(actual);
  if (actualKeys.length !== Object.keys(expected).length) {
    return false;
  }
  return actualKeys.every(
    (key) => Object.hasOwn(expected, key) && actual[key] === expected[key],
  );
}

function isCanonicalActiveLawModifier(modifier: unknown, activeLaws: unknown): boolean {
  if (
    !isRecord(modifier) ||
    !isRecord(activeLaws) ||
    typeof modifier.id !== "string" ||
    !modifier.id.startsWith("law:")
  ) {
    return false;
  }
  const category = modifier.id.slice("law:".length);
  if (!Object.hasOwn(activeLaws, category)) {
    return false;
  }
  const lawId = activeLaws[category];
  if (typeof lawId !== "string") {
    return false;
  }
  const catalog = createDefaultReformCatalog();
  if (!Object.hasOwn(catalog, lawId)) {
    return false;
  }
  const law = catalog[lawId]!;
  return (
    law.category === category &&
    modifier.name === law.name &&
    modifier.description === law.description &&
    modifier.severity === 1 &&
    modifier.isRemovable === false &&
    sameEffects(modifier.effects, law.effects)
  );
}

/**
 * Omite los modificadores `law:<category>` derivables de `parliament[id].activeLaws`
 * y del catálogo estático. El resto de modificadores (y concesiones) se conservan;
 * `lawModifierLayout` guarda solo las posiciones y categorías omitidas para
 * reconstruir el orden original sin almacenar los modificadores completos.
 */
function compactWorldLawModifiers(world: unknown): unknown {
  if (!isRecord(world) || !isRecord(world.countries) || !isRecord(world.parliament)) {
    return world;
  }
  let changed = false;
  const countries: Record<string, unknown> = {};
  const lawModifierLayout: Record<string, Array<[number, string]>> = {};
  for (const [id, country] of Object.entries(world.countries)) {
    const parliament = world.parliament[id];
    if (!isRecord(country) || !Array.isArray(country.structuralModifiers)) {
      countries[id] = country;
      continue;
    }
    const activeLaws = isRecord(parliament) ? parliament.activeLaws : undefined;
    const kept: unknown[] = [];
    const omitted: Array<[number, string]> = [];
    country.structuralModifiers.forEach((modifier, index) => {
      if (isCanonicalActiveLawModifier(modifier, activeLaws)) {
        omitted.push([index, (modifier as { id: string }).id.slice("law:".length)]);
      } else {
        kept.push(modifier);
      }
    });
    if (omitted.length === 0) {
      countries[id] = country;
    } else {
      changed = true;
      countries[id] = { ...country, structuralModifiers: kept };
      lawModifierLayout[id] = omitted;
    }
  }
  return changed ? { ...world, countries, lawModifierLayout } : world;
}

function isLawModifierLayout(value: unknown): value is Array<[number, string]> {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        Array.isArray(entry) &&
        entry.length === 2 &&
        typeof entry[0] === "number" &&
        Number.isInteger(entry[0]) &&
        entry[0] >= 0 &&
        typeof entry[1] === "string" &&
        entry[1].length > 0,
    )
  );
}

/** Rehidrata en orden determinista los modificadores de leyes activas compactados. */
function expandCompactWorldLawModifiers(world: unknown): unknown {
  if (!isRecord(world) || !isRecord(world.lawModifierLayout)) {
    return world;
  }
  const { lawModifierLayout, ...baseWorld } = world;
  if (!isRecord(baseWorld.countries) || !isRecord(baseWorld.parliament)) {
    return baseWorld;
  }
  const catalog = createDefaultReformCatalog();
  const countries: Record<string, unknown> = { ...baseWorld.countries };
  for (const [id, rawLayout] of Object.entries(lawModifierLayout)) {
    const country = baseWorld.countries[id];
    const parliament = baseWorld.parliament[id];
    if (
      !isRecord(country) ||
      !isRecord(parliament) ||
      !isRecord(parliament.activeLaws)
    ) {
      continue;
    }
    try {
      const expanded = applyActiveLawModifiers(
        country as unknown as CountryRuntimeState,
        parliament.activeLaws as Record<string, string>,
        catalog,
      );
      if (!isLawModifierLayout(rawLayout)) {
        countries[id] = expanded;
        continue;
      }
      const layout = rawLayout;
      const originalModifiers = Array.isArray(country.structuralModifiers)
        ? country.structuralModifiers
        : [];
      const total = originalModifiers.length + layout.length;
      const validLayout =
        new Set(layout.map((entry) => entry[1])).size === layout.length &&
        total === expanded.structuralModifiers.length &&
        layout.every(
          (entry, index) =>
            entry[0] < total && (index === 0 || entry[0] > layout[index - 1]![0]),
        );
      if (!validLayout) {
        countries[id] = expanded;
        continue;
      }
      const canonicalById = new Map(
        expanded.structuralModifiers
          .filter((modifier) => isCanonicalActiveLawModifier(modifier, parliament.activeLaws))
          .map((modifier) => [(modifier as { id: string }).id, modifier]),
      );
      const reconstructed: unknown[] = [];
      let keptIndex = 0;
      let layoutIndex = 0;
      for (let position = 0; position < total; position += 1) {
        const slot = layout[layoutIndex];
        if (slot && slot[0] === position) {
          const modifier = canonicalById.get(`law:${slot[1]}`);
          if (modifier === undefined) {
            reconstructed.length = 0;
            break;
          }
          reconstructed.push(modifier);
          layoutIndex += 1;
        } else {
          reconstructed.push(originalModifiers[keptIndex]);
          keptIndex += 1;
        }
      }
      countries[id] =
        reconstructed.length === total
          ? { ...expanded, structuralModifiers: reconstructed }
          : expanded;
    } catch {
      countries[id] = country;
    }
  }
  return { ...baseWorld, countries };
}

/**
 * Serializa un guardado en formato compacto v2.0.0. Se cuantifican las series
 * históricas y se omiten los modificadores de leyes activas derivables del
 * catálogo; `rngState` se mantiene intacto.
 */
export function serializeSaveFile(save: SaveGame): string {
  return JSON.stringify({
    ...save,
    world: compactLayer2World(compactWorldLawModifiers(save.world)),
    history: compactHistory(save.history),
    causalLog: compactCausalLog(save.causalLog, save.playerCountryId),
  });
}

const STRATEGIC_BALANCE_IDS = [
  "energy",
  "critical_minerals",
  "semiconductors",
  "strategic_food",
  "advanced_tech",
] as const;

const STRATEGIC_BALANCE_FIELDS = [
  "production",
  "demand",
  "netBalanceBeforeAgreements",
  "agreementExports",
  "agreementImports",
  "autoMarketImports",
  "netBalance",
  "uncoveredDeficit",
] as const;

/** Compacta bloques de Capa 2 repetitivos (pares bilaterales y balanzas) sin pérdida. */
function compactLayer2World(world: unknown): unknown {
  if (!isRecord(world)) return world;
  let next = world;
  if (
    isRecord(world.strategicResources) &&
    isRecord(world.strategicResources.balancesByCountry)
  ) {
    const compactBalances: Record<string, unknown> = {};
    for (const [countryId, balances] of Object.entries(
      world.strategicResources.balancesByCountry,
    )) {
      if (!isRecord(balances)) {
        compactBalances[countryId] = balances;
        continue;
      }
      compactBalances[countryId] = STRATEGIC_BALANCE_IDS.map((resourceId) => {
        const balance = balances[resourceId];
        return isRecord(balance)
          ? STRATEGIC_BALANCE_FIELDS.map((field) => balance[field])
          : balance;
      });
    }
    next = {
      ...next,
      strategicResources: {
        ...world.strategicResources,
        balancesByCountry: compactBalances,
      },
    };
  }
  if (isRecord(world.diplomacy) && isRecord(world.diplomacy.relations)) {
    const compactRelations: Record<string, unknown> = {};
    for (const [key, relation] of Object.entries(world.diplomacy.relations)) {
      if (!isRecord(relation)) {
        compactRelations[key] = relation;
        continue;
      }
      const { countryA: _countryA, countryB: _countryB, ...rest } = relation;
      compactRelations[key] = rest;
    }
    next = {
      ...next,
      diplomacy: { ...world.diplomacy, relations: compactRelations },
    };
  }
  return next;
}

/** Restaura los bloques de Capa 2 compactados por `compactLayer2World`. */
function expandCompactLayer2World(world: unknown): unknown {
  if (!isRecord(world)) return world;
  let next = world;
  if (
    isRecord(world.strategicResources) &&
    isRecord(world.strategicResources.balancesByCountry)
  ) {
    const expandedBalances: Record<string, unknown> = {};
    for (const [countryId, balances] of Object.entries(
      world.strategicResources.balancesByCountry,
    )) {
      if (!Array.isArray(balances)) {
        expandedBalances[countryId] = balances;
        continue;
      }
      const byResource: Record<string, unknown> = {};
      STRATEGIC_BALANCE_IDS.forEach((resourceId, resourceIndex) => {
        const entry = balances[resourceIndex];
        if (!Array.isArray(entry)) {
          byResource[resourceId] = entry;
          return;
        }
        const balance: Record<string, unknown> = {};
        STRATEGIC_BALANCE_FIELDS.forEach((field, fieldIndex) => {
          balance[field] = entry[fieldIndex];
        });
        byResource[resourceId] = balance;
      });
      expandedBalances[countryId] = byResource;
    }
    next = {
      ...next,
      strategicResources: {
        ...world.strategicResources,
        balancesByCountry: expandedBalances,
      },
    };
  }
  if (isRecord(world.diplomacy) && isRecord(world.diplomacy.relations)) {
    const expandedRelations: Record<string, unknown> = {};
    for (const [key, relation] of Object.entries(world.diplomacy.relations)) {
      if (!isRecord(relation) || relation.countryA !== undefined) {
        expandedRelations[key] = relation;
        continue;
      }
      const [countryA, countryB] = key.split(":");
      expandedRelations[key] = { countryA, countryB, ...relation };
    }
    next = {
      ...next,
      diplomacy: { ...world.diplomacy, relations: expandedRelations },
    };
  }
  return next;
}

/** Recupera `ticks`/`dates` por país, el desglose vacío de decisiones y leyes. */
function expandCompactSave(save: Record<string, unknown>): Record<string, unknown> {
  const world = expandCompactLayer2World(expandCompactWorldLawModifiers(save.world));
  const history = expandCompactHistory(save.history);
  const causalLog = expandCompactCausalLog(save.causalLog);
  return { ...save, world, history, causalLog };
}

function expandCompactHistory(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.ticks) || !Array.isArray(value.dates)) {
    return value;
  }
  if (!isRecord(value.countries)) {
    return value;
  }
  const { ticks, dates } = value;
  const countries: Record<string, unknown> = {};
  for (const [countryId, series] of Object.entries(value.countries)) {
    // Cada país debe tener sus propias series: el motor muta ticks/dates con push.
    countries[countryId] = isRecord(series)
      ? { ticks: [...ticks], dates: [...dates], ...series }
      : series;
  }
  return { ...value, countries };
}

function expandCompactCausalLog(value: unknown): unknown {
  if (!Array.isArray(value)) {
    return value;
  }
  return value.map((report) => {
    if (!isRecord(report) || !isRecord(report.aiActions)) {
      return report;
    }
    const aiActions: Record<string, unknown> = {};
    for (const [countryId, action] of Object.entries(report.aiActions)) {
      aiActions[countryId] =
        isRecord(action) && action.decisions === undefined
          ? { ...action, decisions: {} }
          : action;
    }
    return { ...report, aiActions };
  });
}

export type SaveFileResult =
  | { ok: true; value: SaveGame }
  | { ok: false; error: string };

/** Inicializa de forma determinista los bloques de Capa 2 ausentes en un guardado 2.0.0. */
function migrateSaveV20ToV21(save: LegacySaveGameV20): SaveGame | null {
  const baseWorld = save.world;
  const migrationSeed = [
    "migrate-v210",
    String(save.seed),
    save.playerCountryId,
    save.savedAt,
    baseWorld.tick,
    save.rngState.i,
    save.rngState.j,
  ].join(":");
  const techCatalog = createDefaultTechCatalog();
  const technology: WorldState["technology"] = { ...(baseWorld.technology ?? {}) };
  const countries = { ...baseWorld.countries };
  for (const countryId of baseWorld.countryOrder) {
    const country = countries[countryId];
    if (country === undefined) continue;
    let techState = technology[countryId];
    if (techState === undefined) {
      techState = createInitialCountryTechnologyState(
        country,
        createRng(`${migrationSeed}:tech:${countryId}`),
        { catalog: techCatalog },
      );
      technology[countryId] = techState;
    }
    countries[countryId] = { ...country, unlockedTechIds: techState.unlockedTechIds };
  }
  const worldWithTech: WorldState = { ...baseWorld, countries, technology };
  const strategicResources =
    baseWorld.strategicResources ??
    createInitialStrategicResourcesState(worldWithTech, undefined, ENGINE_CONFIG);
  const diplomacy =
    baseWorld.diplomacy ?? createInitialDiplomacyState(worldWithTech, ENGINE_CONFIG);
  const cyber =
    baseWorld.cyber ??
    createInitialCyberState(worldWithTech, { catalog: techCatalog }, ENGINE_CONFIG);
  const candidate = {
    ...save,
    saveVersion: SAVE_VERSION,
    world: { ...worldWithTech, strategicResources, diplomacy, cyber },
  };
  const result = SaveGameSchema.safeParse(candidate);
  return result.success ? result.data : null;
}

/** Parsea y valida JSON de archivo sin tocar la partida en curso. */
export function parseSaveFile(text: string): SaveFileResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      error: "El archivo no es un guardado válido: el JSON está malformado.",
    };
  }
  const rawVersion =
    isRecord(parsed) && "saveVersion" in parsed ? parsed.saveVersion : undefined;
  if (
    isRecord(parsed) &&
    "saveVersion" in parsed &&
    rawVersion !== SAVE_VERSION &&
    rawVersion !== PREVIOUS_SAVE_VERSION
  ) {
    if (typeof rawVersion === "string" && LEGACY_PROTOTYPE_VERSION_PATTERN.test(rawVersion)) {
      return {
        ok: false,
        error: `El guardado usa la versión ${rawVersion} del prototipo 2022, incompatible con NeoWorld v${SAVE_VERSION}.`,
      };
    }
    return {
      ok: false,
      error: `El guardado usa la versión ${String(
        rawVersion,
      )}; esta app requiere NeoWorld v${SAVE_VERSION}. Los guardados de versiones anteriores no son compatibles.`,
    };
  }
  if (isRecord(parsed)) {
    parsed = expandCompactSave(parsed);
  }
  if (rawVersion === PREVIOUS_SAVE_VERSION) {
    const legacy = LegacySaveGameV20Schema.safeParse(parsed);
    if (!legacy.success) {
      return {
        ok: false,
        error: "El archivo no es un guardado válido o está dañado.",
      };
    }
    const migrated = migrateSaveV20ToV21(legacy.data);
    if (migrated === null) {
      return {
        ok: false,
        error: "El archivo no es un guardado válido o está dañado.",
      };
    }
    return { ok: true, value: migrated };
  }
  const result = SaveGameSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      error: "El archivo no es un guardado válido o está dañado.",
    };
  }
  return { ok: true, value: result.data };
}
