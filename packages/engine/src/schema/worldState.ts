import { z } from "zod";
import { assertFinite } from "../core/math";
import type { TrackedMetric } from "../core/tracked";
import type { DifficultyLevel } from "../config/difficulty";
import type { CabinetState, CabinetStateV2 } from "./cabinet";
import { CrisisIdSchema, type CrisisId } from "./crises";
import type { DiscretePoliciesState } from "./discretePolicies";
import type { InboxMessage } from "./inbox";
import type { ActiveBill, ParliamentState } from "./politicsLaws";
import type { PoliticsV2State } from "./reforms";
import type { CountryResourcesState, ResourcePriceMap } from "./resources";
import type { CountryTechnologyState } from "./technology";
import type { WorldStrategicResourcesState } from "./strategicResources";
import type { WorldDiplomacyState } from "./diplomacy";
import type { WorldCyberState } from "./cyber";
import type {
  ActiveTemporaryModifier,
  PendingInteractiveEvent,
  ResolvedInteractiveEvent,
  ScheduledChainEvent,
} from "./interactiveEvents";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
  MonthlyReport,
  PolicyDecisions,
  WeekOfMonth,
} from "./simulationState";

/** Código ISO3 en mayúsculas que identifica a un actor del mundo (ej. "COL", "RDM"). */
export type CountryId = string;

/** Modo de simulación: libre o anclado a los eventos históricos de 2022. */
export type SimulationMode = "sandbox" | "historical_2022";

/**
 * Flujo comercial anualizado en miles de millones USD.
 * `matrix[exporter][importer]` es lo que exporta `exporter` hacia `importer`;
 * la diagonal es 0 porque un país no comercia consigo mismo.
 */
export type BilateralTradeMatrix = Record<CountryId, Record<CountryId, number>>;

/**
 * Penalización bilateral adicional a los aranceles (sanciones, embargos parciales)
 * en `[0, MAX_TRADE_FRICTION]`; 0 por defecto.
 */
export type TradeFrictionMatrix = Record<CountryId, Record<CountryId, number>>;

/** Fricción bilateral máxima admitida (90%). */
export const MAX_TRADE_FRICTION = 0.9;

/** Entorno global de Fase 1 ampliado con los agregados del mundo acoplado. */
export interface GlobalMarketState extends GlobalEnvironmentState {
  /** PIB mundial del mes, en miles de millones USD. */
  worldGdpBillionsUsd: number;
  /** Inflación interanual mundial ponderada por PIB, en decimal. */
  worldInflationWeighted: number;
  /** Volumen de comercio mundial anualizado, en miles de millones USD. */
  worldTradeBillionsUsd: number;
  /** Índice de oferta energética global con base 100. */
  oilSupplyIndex: number;
  /** Índice de demanda energética global con base 100. */
  oilDemandIndex: number;
  /** Precios globales de los ocho recursos (índice base 100). */
  resourcePrices?: ResourcePriceMap;
  /** Trazabilidad del precio global del petróleo cuando la produce un sistema. */
  globalOilPriceMetric?: TrackedMetric;
}

/** Evento histórico ya disparado, registrado para garantizar idempotencia. */
export interface ActiveEventRecord {
  id: string;
  /** Fecha del evento en formato `YYYY-MM`. */
  date: string;
  title: string;
  affectedCountries: CountryId[];
}

/** Memoria de la IA de un país: cooldown de revisión y explicación de su última acción. */
export interface AiCountryMemory {
  lastActionTick: number;
  lastReasons: string[];
}

/** Año final por defecto de la simulación (horizonte 2000–2200). */
export const DEFAULT_END_YEAR = 2200;

/** Tick final por defecto: 200 años × 48 ticks/año. */
export const DEFAULT_END_TICK = 9600;

/** Situación global de la partida. */
export type GameStatus =
  | "playing"
  | "defeat"
  | "milestone_reached"
  | "anarchy_civil_war"
  | "economic_collapse";

export const GameOverCauseSchema = z.enum([
  "anarchy_civil_war",
  "economic_collapse",
  "milestone_reached",
  "end_of_era_2200",
]);
export type GameOverCause = z.infer<typeof GameOverCauseSchema>;

/** Desenlace de la partida: derrota por colapso, hito o fin de era 2200. */
export interface GameOverState {
  status: GameStatus;
  /** Causa estructurada del desenlace. */
  cause?: GameOverCause;
  /** Explicación legible del desenlace, en español. */
  reason?: string;
  /** Crisis que provocó la derrota, si la hubo. */
  crisisType?: CrisisId;
  /** Tick en el que se alcanzó el desenlace. */
  tick?: number;
  /** Tick del hito intermedio configurable. */
  milestoneTick?: number;
  /** Tick final de la era (por defecto año 2200 = 9600). */
  endTick?: number;
}

/** Validación estricta del estado de la partida. */
export const GameStatusSchema = z.enum([
  "playing",
  "defeat",
  "milestone_reached",
  "anarchy_civil_war",
  "economic_collapse",
]);

/** Validación estricta del desenlace de la partida. */
export const GameOverStateSchema = z
  .object({
    status: GameStatusSchema,
    cause: GameOverCauseSchema.optional(),
    reason: z.string().optional(),
    crisisType: CrisisIdSchema.optional(),
    tick: z.number().int().nonnegative().optional(),
    milestoneTick: z.number().int().nonnegative().optional(),
    endTick: z.number().int().positive().default(DEFAULT_END_TICK),
  })
  .strict();

/** Estado completo del mundo acoplado en el tick semanal en curso. */
export interface WorldState {
  tick: number;
  year: number;
  month: number;
  week: WeekOfMonth;
  mode: SimulationMode;
  difficulty: DifficultyLevel;
  /** Orden canónico de países para determinismo total. */
  countryOrder: readonly CountryId[];
  countries: Record<CountryId, CountryRuntimeState>;
  global: GlobalMarketState;
  bilateralTrade: BilateralTradeMatrix;
  tradeFrictions: TradeFrictionMatrix;
  aiMemory: Record<CountryId, AiCountryMemory>;
  triggeredEvents: readonly ActiveEventRecord[];
  /** Eventos interactivos esperando una decisión del jugador. */
  pendingEvents: readonly PendingInteractiveEvent[];
  /** Historial acotado de eventos interactivos resueltos (jugador o IA). */
  resolvedEvents: readonly ResolvedInteractiveEvent[];
  /**
   * Tick de expiración del cooldown por país y evento (`tick >= valor` vuelve a
   * estar elegible). Determinista y serializable.
   */
  interactiveEventCooldowns: Record<CountryId, Record<string, number>>;
  /** Modificadores estructurales temporales con expiración automática. */
  activeTemporaryModifiers: readonly ActiveTemporaryModifier[];
  /** Banderas narrativas activas por país, sin duplicados. */
  eventFlags: Record<CountryId, readonly string[]>;
  /** Pasos de cadena encolados que se dispararán al alcanzar su tick. */
  scheduledChainEvents: readonly ScheduledChainEvent[];
  /** Buzón del jugador, acotado a los mensajes más recientes. */
  inbox: readonly InboxMessage[];
  /** Tick de expiración por clave de aviso (`tick >= valor` vuelve a ser elegible). */
  inboxCooldowns: Record<string, number>;
  /** Desenlace de la partida; `playing` mientras no haya derrota ni hito. */
  gameStatus: GameOverState;
  /** Estado de recursos y políticas indirectas por país. */
  resources?: Record<CountryId, CountryResourcesState>;
  /** Estado parlamentario y facciones por país. */
  parliament?: Record<CountryId, ParliamentState>;
  /** Proyecto de ley activo por país; la ausencia de clave significa sin trámite activo. */
  activeBill?: Partial<Record<CountryId, ActiveBill>>;
  /** Gabinete de ministros por país. */
  cabinet?: Record<CountryId, CabinetState>;
  /** Palancas discretas de Capa 1 por país. */
  discretePolicies?: Record<CountryId, DiscretePoliciesState>;
  /** Estado político v2 (partidos, promesas, reformas) por país. */
  politicsV2?: Record<CountryId, PoliticsV2State>;
  /** Gabinete v2 de 4 carteras de Capa 1 por país. */
  cabinetV2?: Record<CountryId, CabinetStateV2>;
  /** Tick del hito intermedio configurable. */
  milestoneTick?: number;
  /** Tick final de la era (por defecto 2200 = 9600). */
  endTick?: number;
  /** País controlado por el jugador; su colapso decide la derrota. */
  playerCountryId?: CountryId;
  /** Estado tecnológico por país (Capa 2). */
  technology?: Record<CountryId, CountryTechnologyState>;
  /** Estado mundial de los cinco recursos estratégicos (Capa 2). */
  strategicResources?: WorldStrategicResourcesState;
  /** Relaciones bilaterales, vasallajes y revisión diplomática IA (Capa 2). */
  diplomacy?: WorldDiplomacyState;
  /** Dominio cibernético por país y operaciones activas (Capa 2). */
  cyber?: WorldCyberState;
}

/**
 * Decisiones de política por país. Omitir un país deja que `stepWorld` invoque
 * `decideAiPolicies` para él; una entrada `{}` explícita salta la selección de
 * políticas de IA de ese país ese mes.
 */
export type WorldDecisions = Partial<Record<CountryId, PolicyDecisions>>;

/** Informe mensual del mundo: métricas globales, por país y acciones de la IA. */
export interface WorldMonthlyReport {
  tick: number;
  date: string;
  global: {
    worldGdp: TrackedMetric;
    globalOilPriceIndex: TrackedMetric;
    globalRiskFreeRate: TrackedMetric;
    worldTradeVolume: TrackedMetric;
  };
  countries: Record<CountryId, MonthlyReport>;
  aiActions: Record<
    CountryId,
    { applied: boolean; decisions: PolicyDecisions; reasons: string[] }
  >;
  eventsTriggered: readonly ActiveEventRecord[];
  /** Eventos interactivos disparados o resueltos en este tick. */
  interactiveEvents?: {
    triggered: readonly PendingInteractiveEvent[];
    resolved: readonly ResolvedInteractiveEvent[];
  };
}

const ISO3_PATTERN = /^[A-Z]{3}$/;

/** `true` si el valor es un código ISO3 en mayúsculas (ej. "COL"). */
export function isCountryId(value: string): boolean {
  return ISO3_PATTERN.test(value);
}

/** Devuelve el código validado o lanza `RangeError` si no es un ISO3 en mayúsculas. */
export function assertCountryId(value: string, label = "CountryId"): CountryId {
  if (!isCountryId(value)) {
    throw new RangeError(`${label} debe ser un código ISO3 en mayúsculas, recibido "${value}"`);
  }
  return value;
}

function assertUniqueCountryIds(countryIds: readonly CountryId[]): void {
  const seen = new Set<CountryId>();
  for (const id of countryIds) {
    if (seen.has(id)) {
      throw new RangeError(`countryIds contiene el ID duplicado "${id}"`);
    }
    seen.add(id);
  }
}

/**
 * Matriz cuadrada completa con todas las celdas a 0 y filas propias.
 * Valida que los IDs sean ISO3 únicos.
 */
export function createZeroBilateralMatrix(
  countryIds: readonly CountryId[],
): BilateralTradeMatrix {
  assertUniqueCountryIds(countryIds);

  const matrix: BilateralTradeMatrix = {};
  for (const from of countryIds) {
    assertCountryId(from);
    const row: Record<CountryId, number> = {};
    for (const to of countryIds) {
      row[to] = 0;
    }
    matrix[from] = row;
  }
  return matrix;
}

/**
 * Lee `matrix[from][to]` sin asumir que las claves existen.
 * Devuelve `fallback` si falta la fila o la celda y lanza `RangeError` si el
 * valor guardado no es finito, para no propagar `NaN` al motor.
 */
export function getBilateralValue(
  matrix: BilateralTradeMatrix,
  from: CountryId,
  to: CountryId,
  fallback = 0,
): number {
  const row = Object.hasOwn(matrix, from) ? matrix[from] : undefined;
  const value = row !== undefined && Object.hasOwn(row, to) ? row[to] : undefined;
  if (value === undefined) {
    return assertFinite(fallback, `getBilateralValue(${from} -> ${to}) fallback`);
  }
  return assertFinite(value, `getBilateralValue(${from} -> ${to})`);
}

/**
 * Comprueba que la matriz tenga exactamente las filas y celdas de `countryIds`.
 * Devuelve una lista de errores legibles; vacía significa que las claves cuadran.
 */
export function validateBilateralMatrixKeys(
  matrix: BilateralTradeMatrix,
  countryIds: readonly CountryId[],
): string[] {
  const errors: string[] = [];
  const expected = new Set(countryIds);
  if (expected.size !== countryIds.length) {
    errors.push("countryIds contiene IDs duplicados");
  }

  for (const id of Object.keys(matrix)) {
    if (!expected.has(id)) errors.push(`fila inesperada "${id}"`);
  }

  for (const id of countryIds) {
    const row = Object.hasOwn(matrix, id) ? matrix[id] : undefined;
    if (row === undefined) {
      errors.push(`falta la fila "${id}"`);
      continue;
    }
    for (const partner of countryIds) {
      if (!Object.hasOwn(row, partner)) {
        errors.push(`falta la celda "${id}" -> "${partner}"`);
      }
    }
    for (const partner of Object.keys(row)) {
      if (!expected.has(partner)) {
        errors.push(`celda inesperada "${id}" -> "${partner}"`);
      }
    }
  }

  return errors;
}

/**
 * Valida claves, finitud, no negatividad y diagonal 0 de una matriz comercial.
 * Devuelve una lista de errores legibles; vacía significa matriz válida.
 */
export function validateBilateralTradeMatrix(
  matrix: BilateralTradeMatrix,
  countryIds: readonly CountryId[],
): string[] {
  const errors = validateBilateralMatrixKeys(matrix, countryIds);

  for (const from of countryIds) {
    const row = matrix[from];
    if (row === undefined) continue;
    for (const to of countryIds) {
      const value = row[to];
      if (value === undefined) continue;
      if (!Number.isFinite(value)) {
        errors.push(`flujo no finito "${from}" -> "${to}": ${value}`);
      } else if (value < 0) {
        errors.push(`flujo negativo "${from}" -> "${to}": ${value}`);
      } else if (from === to && value !== 0) {
        errors.push(`diagonal distinta de 0 en "${from}": ${value}`);
      }
    }
  }

  return errors;
}

/**
 * Valida claves, finitud, rango `[0, MAX_TRADE_FRICTION]` y diagonal 0 de una
 * matriz de fricciones comerciales.
 */
export function validateTradeFrictionMatrix(
  matrix: TradeFrictionMatrix,
  countryIds: readonly CountryId[],
): string[] {
  const errors = validateBilateralMatrixKeys(matrix, countryIds);

  for (const from of countryIds) {
    const row = matrix[from];
    if (row === undefined) continue;
    for (const to of countryIds) {
      const value = row[to];
      if (value === undefined) continue;
      if (!Number.isFinite(value)) {
        errors.push(`fricción no finita "${from}" -> "${to}": ${value}`);
      } else if (from === to && value !== 0) {
        errors.push(`diagonal distinta de 0 en "${from}": ${value}`);
      } else if (value < 0 || value > MAX_TRADE_FRICTION) {
        errors.push(
          `fricción fuera de [0, ${MAX_TRADE_FRICTION}] "${from}" -> "${to}": ${value}`,
        );
      }
    }
  }

  return errors;
}
