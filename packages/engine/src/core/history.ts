import type { SectorId, SingleCountryWorldState, WeekOfMonth } from "../schema/simulationState";

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

/**
 * Historial columnar de la simulación: un arreglo paralelo por serie, con un
 * punto por tick registrado. `dates` usa el formato `YYYY-MM`.
 */
export interface HistorySeries {
  ticks: number[];
  dates: string[];
  /** PIB en miles de millones USD. */
  gdp: number[];
  /** PIB absoluto mensual de cada sector, en miles de millones USD. */
  sectorGdp: Record<SectorId, number[]>;
  /** Inflación interanual en decimal. */
  inflation: number[];
  unemployment: number[];
  informality: number[];
  debtToGdp: number[];
  /** Rendimiento del bono a 10 años en decimal. */
  bondYield: number[];
  /** Índices de infraestructura en [0, 100]. */
  energyInfra: number[];
  transportInfra: number[];
  telecomInfra: number[];
  investmentClimate: number[];
  /** Aprobación del gobierno en [0, 100]. */
  approval: number[];
  /** Estabilidad social en [0, 100]. */
  stability: number[];
}

/** Crea un historial vacío listo para recibir puntos. */
export function createHistorySeries(): HistorySeries {
  return {
    ticks: [],
    dates: [],
    gdp: [],
    sectorGdp: {
      agriculture: [],
      oilAndMining: [],
      industry: [],
      services: [],
      technology: [],
    },
    inflation: [],
    unemployment: [],
    informality: [],
    debtToGdp: [],
    bondYield: [],
    energyInfra: [],
    transportInfra: [],
    telecomInfra: [],
    investmentClimate: [],
    approval: [],
    stability: [],
  };
}

/** Fecha `YYYY-MM-S#` a partir del año, el mes y la semana del estado. */
export function historyDate(
  year: number,
  month: number,
  week: WeekOfMonth | number = 1,
): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-S${week}`;
}

/**
 * Añade el punto del estado al historial y lo devuelve. Muta las series que
 * recibe: el historial es un acumulador propiedad del llamador, no estado
 * compartido de la simulación.
 */
export function appendHistoryPoint(
  history: HistorySeries,
  state: SingleCountryWorldState,
): HistorySeries {
  const { country } = state;
  const gdp = country.economy.gdpBillionsUsd;

  history.ticks.push(state.tick);
  history.dates.push(historyDate(state.year, state.month, state.week));
  history.gdp.push(gdp);
  for (const id of SECTOR_IDS) {
    history.sectorGdp[id].push(country.sectorGdpBillions[id]);
  }
  history.inflation.push(country.economy.inflationRate);
  history.unemployment.push(country.economy.unemploymentRate);
  history.informality.push(country.economy.informalityRate);
  history.debtToGdp.push(gdp > 0 ? country.fiscal.debtBillionsUsd / gdp : 0);
  history.bondYield.push(country.fiscal.bondYield10y);
  history.energyInfra.push(country.infrastructure.energy);
  history.transportInfra.push(country.infrastructure.transport);
  history.telecomInfra.push(country.infrastructure.telecom);
  history.investmentClimate.push(country.investmentClimate);
  history.approval.push(country.politics.governmentApproval);
  history.stability.push(country.politics.socialStability);

  return history;
}
