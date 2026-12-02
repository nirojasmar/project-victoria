import { z } from "zod";
import type {
  RngState,
  SimulationMode,
  WorldHistorySeries,
  WorldMonthlyReport,
  WorldState,
} from "@victoria/engine";
import type { SimulationSavePayload } from "../worker/protocol";

export const SAVE_VERSION = "0.1.0";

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

/** Validación estructural del mundo: suficiente para rechazar archivos corruptos sin duplicar todo el modelo. */
function isWorldState(value: unknown): value is WorldState {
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
    !Array.isArray(value.countryOrder) ||
    !value.countryOrder.every((id) => typeof id === "string")
  ) {
    return false;
  }
  if (!isRecord(value.countries) || !isRecord(value.global)) {
    return false;
  }
  if (!isRecord(value.bilateralTrade) || !isRecord(value.tradeFrictions)) {
    return false;
  }
  if (!isRecord(value.aiMemory) || !Array.isArray(value.triggeredEvents)) {
    return false;
  }
  const countries = value.countries;
  return value.countryOrder.every((id) => isRecord(countries[id as string]));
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

function isCausalLog(value: unknown): value is WorldMonthlyReport[] {
  return (
    Array.isArray(value) &&
    value.every(
      (report) =>
        isRecord(report) &&
        typeof report.tick === "number" &&
        Number.isInteger(report.tick) &&
        report.tick >= 0,
    )
  );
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
