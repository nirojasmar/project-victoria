import {
  appendHistoryPoint,
  createHistorySeries,
  historyDate,
  type HistorySeries,
} from "./history";
import { assertCountryId, type CountryId, type WorldState } from "../schema/worldState";

/** Series globales del mundo, alineadas por índice con `ticks` y `dates`. */
export interface WorldGlobalHistorySeries {
  /** PIB mundial en miles de millones USD. */
  worldGdp: number[];
  /** Inflación mundial ponderada por PIB en decimal. */
  worldInflation: number[];
  /** Volumen comercial mundial anualizado en miles de millones USD. */
  worldTrade: number[];
  /** Índice global del precio del petróleo con base 100 (enero 2022 = 100). */
  oilPriceIndex: number[];
  /** Tasa libre de riesgo global en decimal. */
  riskFreeRate: number[];
}

/**
 * Historial columnar del mundo acoplado: un punto global por tick más una
 * `HistorySeries` independiente por país.
 */
export interface WorldHistorySeries {
  ticks: number[];
  dates: string[];
  global: WorldGlobalHistorySeries;
  countries: Record<CountryId, HistorySeries>;
}

/**
 * Crea el historial mundial vacío con una serie por país.
 * Valida que los IDs sean ISO3 únicos para que las series no colisionen.
 */
export function createWorldHistorySeries(
  countryIds: readonly CountryId[],
): WorldHistorySeries {
  const seen = new Set<CountryId>();
  const countries: Record<CountryId, HistorySeries> = {};
  for (const id of countryIds) {
    assertCountryId(id);
    if (seen.has(id)) {
      throw new RangeError(`countryIds contiene el ID duplicado "${id}".`);
    }
    seen.add(id);
    countries[id] = createHistorySeries();
  }

  return {
    ticks: [],
    dates: [],
    global: {
      worldGdp: [],
      worldInflation: [],
      worldTrade: [],
      oilPriceIndex: [],
      riskFreeRate: [],
    },
    countries,
  };
}

/**
 * Añade el punto del estado mundial al historial y lo devuelve. Muta las series
 * recibidas, igual que `appendHistoryPoint`: el historial es un acumulador
 * propiedad del llamador. No modifica `worldState`.
 */
export function appendWorldHistoryPoint(
  history: WorldHistorySeries,
  worldState: WorldState,
): WorldHistorySeries {
  // Valida todos los países antes de mutar: un estado incompleto debe fallar
  // sin dejar las series globales y por país desalineadas.
  for (const id of worldState.countryOrder) {
    if (!worldState.countries[id]) {
      throw new RangeError(`worldState.countries no contiene el país "${id}".`);
    }
  }

  history.ticks.push(worldState.tick);
  history.dates.push(historyDate(worldState.year, worldState.month, worldState.week));
  history.global.worldGdp.push(worldState.global.worldGdpBillionsUsd);
  history.global.worldInflation.push(worldState.global.worldInflationWeighted);
  history.global.worldTrade.push(worldState.global.worldTradeBillionsUsd);
  history.global.oilPriceIndex.push(worldState.global.globalOilPriceIndex);
  history.global.riskFreeRate.push(worldState.global.globalRiskFreeRate);

  for (const id of worldState.countryOrder) {
    // Ya validado arriba; el chequeo mantiene el tipo estrecho.
    const country = worldState.countries[id];
    if (!country) {
      throw new RangeError(`worldState.countries no contiene el país "${id}".`);
    }
    let series = history.countries[id];
    if (!series) {
      series = createHistorySeries();
      history.countries[id] = series;
    }
    appendHistoryPoint(series, {
      tick: worldState.tick,
      year: worldState.year,
      month: worldState.month,
      week: worldState.week,
      country,
      global: worldState.global,
    });
  }

  return history;
}
