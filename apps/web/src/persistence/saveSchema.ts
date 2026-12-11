import { z } from "zod";
import {
  CountryCrisesStateSchema,
  CountrySecuritySchema,
  DifficultyLevelSchema,
  ENGINE_CONFIG,
  GameOverStateSchema,
  InboxMessageSchema,
  JournalEntrySchema,
  PendingInteractiveEventSchema,
  StructuralModifierSchema,
  type RngState,
  type SimulationMode,
  type WorldHistorySeries,
  type WorldMonthlyReport,
  type WorldState,
} from "@victoria/engine";
import type { SimulationSavePayload } from "../worker/protocol";

export const SAVE_VERSION = "0.2.0";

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
  if (!isRecord(value.countries) || !hasValidGlobalMetrics(value.global)) {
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
    !Array.isArray(value.inbox) ||
    !value.inbox.every((message) => InboxMessageSchema.safeParse(message).success)
  ) {
    return false;
  }
  if (!GameOverStateSchema.safeParse(value.gameStatus).success) {
    return false;
  }
  const countries = value.countries;
  return value.countryOrder.every((id) => {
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
      )
    );
  });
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
      !isPolicyDecisions(action.decisions) ||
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
export const SaveGameSchema = z
  .object({
    saveVersion: z.literal(SAVE_VERSION),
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
  })
  .superRefine((save, ctx) => {
    if (!isRecord(save.world) || !isRecord(save.history)) {
      return;
    }
    const expectedPoints = (save.world.tick as number) + 1;
    if ((save.history.ticks as unknown[]).length !== expectedPoints) {
      ctx.addIssue({
        code: "custom",
        path: ["history", "ticks"],
        message: "El histórico no coincide con el mes de la partida.",
      });
    }
    if ((save.history.ticks as number[]).at(-1) !== save.world.tick) {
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
    for (const countryId of save.world.countryOrder as string[]) {
      if (!isRecord(historyCountries[countryId])) {
        ctx.addIssue({
          code: "custom",
          path: ["history", "countries", countryId],
          message: `Falta el histórico de ${countryId}.`,
        });
      }
    }
  });

export type SaveGame = z.infer<typeof SaveGameSchema>;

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

export type SaveFileResult =
  | { ok: true; value: SaveGame }
  | { ok: false; error: string };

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
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "saveVersion" in parsed &&
    (parsed as { saveVersion?: unknown }).saveVersion !== SAVE_VERSION
  ) {
    return {
      ok: false,
      error: `El guardado usa la versión ${String(
        (parsed as { saveVersion?: unknown }).saveVersion,
      )}; esta app requiere ${SAVE_VERSION}. Los guardados de versiones anteriores, como v0.1.0, no son compatibles.`,
    };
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
