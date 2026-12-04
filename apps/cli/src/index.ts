import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import {
  CountryProfileSchema,
  DEFAULT_DIFFICULTY,
  DIFFICULTY_LEVELS,
  DifficultyLevelSchema,
  ENGINE_CONFIG,
  runSimulation,
  runWorldSimulation,
  WorldEventCatalogSchema,
  type ActiveEventRecord,
  type CountryProfile,
  type DifficultyLevel,
  type HistorySeries,
  type SimulationMode,
  type SimulationResult,
  type WorldEventCatalog,
  type WorldSimulationResult,
} from "@victoria/engine";

const DEFAULT_COUNTRY = "COL";
const DEFAULT_WEEKS = 480;
const WEEKS_PER_MONTH = ENGINE_CONFIG.time.weeksPerMonth;
const DEFAULT_SEED = 42;
const COUNTRY_ID_PATTERN = /^[A-Za-z]{3}$/;
const WORLD_MODES = ["sandbox", "historical_2022"] as const;

/** `true` si `value` es un modo de simulación soportado por el motor. */
function isSimulationMode(value: string): value is SimulationMode {
  return WORLD_MODES.some((mode) => mode === value);
}
const COUNTRIES_URL = new URL("../../../packages/data/countries/", import.meta.url);
const EVENTS_URL = new URL("../../../packages/data/events_2022.json", import.meta.url);

const USAGE = `Uso: pnpm sim -- [opciones]

Opciones:
  --country <ID>      Código ISO de 3 letras (default: ${DEFAULT_COUNTRY})
  --world             Simular los 13 perfiles acoplados (12 jugables + RDM)
  --mode <modo>       sandbox | historical_2022 (default: sandbox; solo con --world)
  --difficulty <lvl>  ${DIFFICULTY_LEVELS.join(" | ")} (default: ${DEFAULT_DIFFICULTY}; solo con --world)
  --player <ID>       País jugable sin IA; el resto de jugables usan IA
  --weeks <n>         Semanas a simular, entero >= 0 (default: ${DEFAULT_WEEKS})
  --months <n>        Alias retrocompatible de --weeks (equivale a n * ${WEEKS_PER_MONTH} semanas)
  --seed <valor>      Semilla reproducible (default: ${DEFAULT_SEED})
  --csv <ruta>        Exportar el historial semanal a CSV (en --world: filas por
                      (tick, país) más una fila WORLD por tick)
  --json <ruta>       Exportar el resultado completo a JSON
  --help, -h          Mostrar esta ayuda`;

export interface CliOptions {
  country: string;
  weeks: number;
  seed: string | number;
  world: boolean;
  mode: SimulationMode;
  difficulty: DifficultyLevel;
  player?: string;
  csv?: string;
  json?: string;
  help: boolean;
}

/** Parsea los argumentos simples del runner. Lanza un `Error` con mensaje claro si son inválidos. */
export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    country: DEFAULT_COUNTRY,
    weeks: DEFAULT_WEEKS,
    seed: DEFAULT_SEED,
    world: false,
    mode: "sandbox",
    difficulty: DEFAULT_DIFFICULTY,
    help: false,
  };
  let hasWeeksFlag = false;
  let hasMonthsFlag = false;
  let hasDifficultyFlag = false;

  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--help" || flag === "-h") {
      return { ...options, help: true };
    }
    if (flag === undefined) {
      continue;
    }
    // pnpm reenvía el separador `--` tal cual al script.
    if (flag === "--") {
      continue;
    }
    if (flag === "--world") {
      options.world = true;
      continue;
    }

    const value = argv[i + 1];
    // Un guion inicial indica otra opción, salvo que sea un número negativo (seed).
    if (value === undefined || (value.startsWith("-") && !Number.isFinite(Number(value)))) {
      throw new Error(`Falta el valor de ${flag}`);
    }
    i += 1;

    switch (flag) {
      case "--country": {
        if (!COUNTRY_ID_PATTERN.test(value)) {
          throw new Error(`Código de país inválido "${value}": se esperan 3 letras (p. ej. COL)`);
        }
        options.country = value.toUpperCase();
        break;
      }
      case "--weeks": {
        const weeks = Number(value);
        if (!Number.isInteger(weeks) || weeks < 0) {
          throw new Error(`--weeks debe ser un entero >= 0, recibido "${value}"`);
        }
        options.weeks = weeks;
        hasWeeksFlag = true;
        break;
      }
      case "--months": {
        const months = Number(value);
        if (!Number.isInteger(months) || months < 0) {
          throw new Error(`--months debe ser un entero >= 0, recibido "${value}"`);
        }
        options.weeks = months * WEEKS_PER_MONTH;
        hasMonthsFlag = true;
        break;
      }
      case "--seed": {
        const numeric = Number(value);
        options.seed = value.trim() !== "" && Number.isFinite(numeric) ? numeric : value;
        break;
      }
      case "--mode": {
        if (!isSimulationMode(value)) {
          throw new Error(`--mode inválido "${value}": usa sandbox o historical_2022`);
        }
        options.mode = value;
        break;
      }
      case "--difficulty": {
        const parsed = DifficultyLevelSchema.safeParse(value);
        if (!parsed.success) {
          throw new Error(
            `--difficulty inválido "${value}": usa ${DIFFICULTY_LEVELS.join(", ")}`,
          );
        }
        options.difficulty = parsed.data;
        hasDifficultyFlag = true;
        break;
      }
      case "--player": {
        if (!COUNTRY_ID_PATTERN.test(value)) {
          throw new Error(`Código de país inválido "${value}": se esperan 3 letras (p. ej. COL)`);
        }
        options.player = value.toUpperCase();
        break;
      }
      case "--csv":
        options.csv = value;
        break;
      case "--json":
        options.json = value;
        break;
      default:
        throw new Error(`Opción desconocida "${flag}"`);
    }
  }

  if (hasWeeksFlag && hasMonthsFlag) {
    throw new Error("No se pueden combinar --weeks y --months a la vez");
  }
  if (hasDifficultyFlag && !options.world) {
    throw new Error("--difficulty solo está disponible en modo --world");
  }

  return options;
}

/** Carga y valida el perfil del país. La ruta se resuelve desde este módulo, no desde el `cwd`. */
export function loadProfile(countryId: string): CountryProfile {
  const url = new URL(`${countryId}.json`, COUNTRIES_URL);
  let raw: string;
  try {
    raw = readFileSync(url, "utf8");
  } catch {
    throw new Error(
      `No se encontró el perfil de país "${countryId}" en packages/data/countries/${countryId}.json`,
    );
  }
  return CountryProfileSchema.parse(JSON.parse(raw));
}

/** Carga y valida todos los perfiles de `packages/data/countries/` ordenados por nombre. */
export function loadWorldProfiles(): CountryProfile[] {
  let files: string[];
  try {
    files = readdirSync(COUNTRIES_URL)
      .filter((file) => file.endsWith(".json"))
      .sort();
  } catch {
    throw new Error("No se pudo leer packages/data/countries/");
  }
  if (files.length === 0) {
    throw new Error("No hay perfiles de país en packages/data/countries/");
  }
  return files.map((file) =>
    CountryProfileSchema.parse(
      JSON.parse(readFileSync(new URL(file, COUNTRIES_URL), "utf8")),
    ),
  );
}

/** Carga y valida el catálogo de eventos históricos de 2022. */
export function loadEventCatalog(): WorldEventCatalog {
  let raw: string;
  try {
    raw = readFileSync(EVENTS_URL, "utf8");
  } catch {
    throw new Error("No se encontró packages/data/events_2022.json");
  }
  return WorldEventCatalogSchema.parse(JSON.parse(raw));
}

/** Valida que el país del jugador exista y sea jugable; lanza un error claro si no. */
export function assertPlayerCountry(
  profiles: readonly CountryProfile[],
  playerId: string,
): void {
  const selected = profiles.find((profile) => profile.id === playerId);
  if (selected === undefined) {
    throw new Error(`El país "${playerId}" no existe en packages/data/countries/`);
  }
  if (!selected.playable) {
    const playable = profiles
      .filter((profile) => profile.playable)
      .map((profile) => profile.id)
      .sort()
      .join(", ");
    throw new Error(`El país "${playerId}" no es jugable; usa uno de: ${playable}`);
  }
}

export interface AnnualRow {
  year: number;
  /** PIB en miles de millones USD. */
  gdp: number;
  /** Crecimiento interanual en decimal; `null` en el primer año sin referencia. */
  growth: number | null;
  /** Inflación interanual en decimal, tal como la reporta el motor. */
  inflation: number;
  unemployment: number;
  informality: number;
  debtToGdp: number;
  bondYield: number;
  approval: number;
}

/** Extrae una fila por enero del historial, con crecimiento contra 1 año antes. */
export function buildAnnualRows(history: HistorySeries): AnnualRow[] {
  const rows: AnnualRow[] = [];
  history.gdp.forEach((gdp, index) => {
    const date = history.dates[index];
    if (date === undefined) {
      return;
    }
    const isWeeklyJan = date.endsWith("-01-S1");
    const isMonthlyJan = /^\d{4}-01$/.test(date);
    if (!isWeeklyJan && !isMonthlyJan) {
      return;
    }
    const lookback = isWeeklyJan ? ENGINE_CONFIG.time.ticksPerYear : 12;
    const previousGdp = history.gdp[index - lookback];
    const inflation = history.inflation[index] ?? 0;
    rows.push({
      year: Number(date.slice(0, 4)),
      gdp,
      growth: previousGdp === undefined || previousGdp <= 0 ? null : gdp / previousGdp - 1,
      inflation,
      unemployment: history.unemployment[index] ?? 0,
      informality: history.informality[index] ?? 0,
      debtToGdp: history.debtToGdp[index] ?? 0,
      bondYield: history.bondYield[index] ?? 0,
      approval: history.approval[index] ?? 0,
    });
  });
  return rows;
}

const TABLE_HEADERS = [
  "Año",
  "PIB (MM USD)",
  "Crec. YoY",
  "Inflación",
  "Desempleo",
  "Informalidad",
  "Deuda/PIB",
  "Bono 10a",
  "Aprobación",
] as const;

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function signed(value: number, digits: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function annualRowValues(row: AnnualRow): string[] {
  return [
    String(row.year),
    row.gdp.toFixed(1),
    row.growth === null ? "—" : percent(row.growth),
    percent(row.inflation),
    percent(row.unemployment),
    percent(row.informality),
    percent(row.debtToGdp),
    percent(row.bondYield),
    row.approval.toFixed(1),
  ];
}

/** Renderiza una tabla alineada a la derecha salvo la primera columna. */
function renderTable(headers: readonly string[], body: readonly string[][]): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...body.map((values) => values[column]?.length ?? 0)),
  );

  const line = (values: readonly string[]): string =>
    values
      .map((value, column) =>
        column === 0 ? value.padEnd(widths[column] ?? 0) : value.padStart(widths[column] ?? 0),
      )
      .join("  ");

  return [line(headers), ...body.map(line)].join("\n");
}

/** Renderiza la tabla anual alineada a la derecha salvo la primera columna. */
export function renderAnnualTable(rows: readonly AnnualRow[]): string {
  return renderTable(TABLE_HEADERS, rows.map(annualRowValues));
}

/** Renderiza los drivers escalando sus deltas (inflación viene en decimal, el resto ya en su unidad). */
export function renderDrivers(
  title: string,
  drivers: { label: string; delta: number }[],
  digits: number,
  unit: string,
  scale = 1,
): string[] {
  const lines = [`${title} (última semana):`];
  if (drivers.length === 0) {
    lines.push("  (sin drivers)");
    return lines;
  }
  drivers.slice(0, 3).forEach((driver, index) => {
    lines.push(`  ${index + 1}. ${driver.label}: ${signed(driver.delta * scale, digits)} ${unit}`);
  });
  return lines;
}

export interface WorldGlobalSummary {
  initialGdp: number;
  finalGdp: number;
  /** CAGR anual compuesto del PIB mundial; `null` si no hay meses o el inicial no es positivo. */
  cagr: number | null;
  initialTrade: number;
  finalTrade: number;
  oilPriceIndex: number;
  riskFreeRate: number;
  /** Suma de exportaciones menos importaciones; debe rondar 0 por conservación. */
  netTradeBalance: number;
}

export interface WorldCountryRow {
  id: string;
  name: string;
  initialGdp: number;
  finalGdp: number;
  cagr: number | null;
  inflation: number;
  unemployment: number;
  informality: number;
  debtToGdp: number;
  bondYield: number;
  exchangeRateIndex: number;
  approval: number;
}

/** CAGR anual compuesto; `null` sin horizonte o con valores no positivos. */
function compoundGrowth(initial: number, final: number, ticks: number): number | null {
  if (ticks <= 0 || initial <= 0 || final <= 0) {
    return null;
  }
  return Math.pow(final / initial, ENGINE_CONFIG.time.ticksPerYear / ticks) - 1;
}

function lastValue(series: readonly number[]): number {
  return series.at(-1) ?? 0;
}

/** Construye el resumen global inicial -> final del mundo simulado. */
export function buildWorldSummary(result: WorldSimulationResult): WorldGlobalSummary {
  const { worldGdp, worldTrade } = result.history.global;
  const initialGdp = worldGdp[0] ?? 0;
  const finalGdp = lastValue(worldGdp);
  const months = result.history.ticks.length - 1;

  let netTradeBalance = 0;
  for (const id of result.finalState.countryOrder) {
    const country = result.finalState.countries[id];
    if (country !== undefined) {
      netTradeBalance += country.trade.exportsBillionsUsd - country.trade.importsBillionsUsd;
    }
  }

  return {
    initialGdp,
    finalGdp,
    cagr: compoundGrowth(initialGdp, finalGdp, months),
    initialTrade: worldTrade[0] ?? 0,
    finalTrade: lastValue(worldTrade),
    oilPriceIndex: result.finalState.global.globalOilPriceIndex,
    riskFreeRate: result.finalState.global.globalRiskFreeRate,
    netTradeBalance,
  };
}

/** Filas comparativas de los países jugables, ordenadas por PIB final descendente. */
export function buildWorldCountryRows(
  result: WorldSimulationResult,
  profiles: readonly CountryProfile[],
): WorldCountryRow[] {
  const rows: WorldCountryRow[] = [];
  for (const profile of profiles) {
    if (!profile.playable) {
      continue;
    }
    const series = result.history.countries[profile.id];
    if (series === undefined) {
      continue;
    }
    const initialGdp = series.gdp[0] ?? 0;
    const finalGdp = lastValue(series.gdp);
    const finalCountry = result.finalState.countries[profile.id];
    rows.push({
      id: profile.id,
      name: profile.name,
      initialGdp,
      finalGdp,
      cagr: compoundGrowth(initialGdp, finalGdp, series.ticks.length - 1),
      inflation: lastValue(series.inflation),
      unemployment: lastValue(series.unemployment),
      informality: lastValue(series.informality),
      debtToGdp: lastValue(series.debtToGdp),
      bondYield: lastValue(series.bondYield),
      exchangeRateIndex: finalCountry?.economy.exchangeRateIndex ?? 0,
      approval: lastValue(series.approval),
    });
  }
  return rows.sort((a, b) => b.finalGdp - a.finalGdp);
}

/** Resumen global y tabla comparativa listos para imprimir. */
export function renderWorldSummary(
  summary: WorldGlobalSummary,
  context: Pick<CliOptions, "weeks" | "mode" | "difficulty" | "seed" | "player">,
): string[] {
  const player = context.player === undefined ? "" : ` · jugador ${context.player}`;
  const cagr = summary.cagr === null ? "—" : percent(summary.cagr);
  return [
    `Simulación mundial · ${context.weeks} semanas · modo ${context.mode} · dificultad ${context.difficulty} · seed ${context.seed}${player}`,
    "",
    `PIB mundial: ${summary.initialGdp.toFixed(1)} → ${summary.finalGdp.toFixed(1)} MM USD · CAGR ${cagr}`,
    `Comercio mundial: ${summary.initialTrade.toFixed(1)} → ${summary.finalTrade.toFixed(1)} MM USD`,
    `Petróleo (índice): ${summary.oilPriceIndex.toFixed(1)} · Tasa libre de riesgo: ${percent(summary.riskFreeRate)}`,
    `Suma de balanzas comerciales netas: ${(
      Math.abs(summary.netTradeBalance) < 0.005 ? 0 : summary.netTradeBalance
    ).toFixed(2)} MM USD`,
  ];
}

const WORLD_TABLE_HEADERS = [
  "País",
  "PIB ini",
  "PIB fin",
  "CAGR",
  "Inflación",
  "Desempleo",
  "Informalidad",
  "Deuda/PIB",
  "Bono 10a",
  "T. Cambio",
  "Aprobación",
] as const;

/** Renderiza la tabla comparativa de países jugables. */
export function renderWorldTable(rows: readonly WorldCountryRow[]): string {
  const body = rows.map((row) => [
    `${row.name} (${row.id})`,
    row.initialGdp.toFixed(1),
    row.finalGdp.toFixed(1),
    row.cagr === null ? "—" : percent(row.cagr),
    percent(row.inflation),
    percent(row.unemployment),
    percent(row.informality),
    percent(row.debtToGdp),
    percent(row.bondYield),
    row.exchangeRateIndex.toFixed(1),
    row.approval.toFixed(1),
  ]);
  return renderTable(WORLD_TABLE_HEADERS, body);
}

/** Lista los eventos históricos ya disparados. */
export function renderWorldEvents(events: readonly ActiveEventRecord[]): string[] {
  const lines = ["Eventos históricos disparados:"];
  if (events.length === 0) {
    lines.push("  (ninguno)");
    return lines;
  }
  for (const event of events) {
    lines.push(
      `  ${event.date} · ${event.id} · ${event.title} [${event.affectedCountries.join(", ")}]`,
    );
  }
  return lines;
}

const CSV_HEADER =
  "tick,date,gdp_billions_usd,inflation,unemployment,informality,debt_to_gdp,bond_yield_10y,energy_infra,transport_infra,telecom_infra,investment_climate,approval,stability";

/** Serializa el historial mensual completo a CSV. */
export function buildCsv(history: HistorySeries): string {
  const lines = [CSV_HEADER];
  history.ticks.forEach((tick, index) => {
    lines.push(
      [
        String(tick),
        history.dates[index] ?? "",
        String(history.gdp[index] ?? ""),
        String(history.inflation[index] ?? ""),
        String(history.unemployment[index] ?? ""),
        String(history.informality[index] ?? ""),
        String(history.debtToGdp[index] ?? ""),
        String(history.bondYield[index] ?? ""),
        String(history.energyInfra[index] ?? ""),
        String(history.transportInfra[index] ?? ""),
        String(history.telecomInfra[index] ?? ""),
        String(history.investmentClimate[index] ?? ""),
        String(history.approval[index] ?? ""),
        String(history.stability[index] ?? ""),
      ].join(","),
    );
  });
  return `${lines.join("\n")}\n`;
}

const WORLD_CSV_HEADER =
  "tick,date,country_id,gdp_billions_usd,inflation,unemployment,informality,debt_to_gdp,bond_yield_10y,approval,stability,world_trade_billions_usd,oil_price_index,risk_free_rate";

/**
 * Serializa el historial mundial a CSV: por cada tick una fila `WORLD` con los
 * agregados globales y una fila por país con sus métricas. Las columnas que no
 * aplican a una fila quedan vacías.
 */
export function buildWorldCsv(result: WorldSimulationResult): string {
  const { history } = result;
  const lines = [WORLD_CSV_HEADER];
  history.ticks.forEach((tick, index) => {
    lines.push(
      [
        String(tick),
        history.dates[index] ?? "",
        "WORLD",
        String(history.global.worldGdp[index] ?? ""),
        String(history.global.worldInflation[index] ?? ""),
        "",
        "",
        "",
        "",
        "",
        "",
        String(history.global.worldTrade[index] ?? ""),
        String(history.global.oilPriceIndex[index] ?? ""),
        String(history.global.riskFreeRate[index] ?? ""),
      ].join(","),
    );
    for (const id of result.finalState.countryOrder) {
      const series = history.countries[id];
      if (series === undefined) {
        continue;
      }
      lines.push(
        [
          String(tick),
          series.dates[index] ?? "",
          id,
          String(series.gdp[index] ?? ""),
          String(series.inflation[index] ?? ""),
          String(series.unemployment[index] ?? ""),
          String(series.informality[index] ?? ""),
          String(series.debtToGdp[index] ?? ""),
          String(series.bondYield[index] ?? ""),
          String(series.approval[index] ?? ""),
          String(series.stability[index] ?? ""),
          "",
          "",
          "",
        ].join(","),
      );
    }
  });
  return `${lines.join("\n")}\n`;
}

/** Payload JSON estructurado de una simulación mundial. */
export function buildWorldJson(
  result: WorldSimulationResult,
  options: Pick<CliOptions, "weeks" | "mode" | "difficulty" | "seed" | "player">,
  profiles: readonly CountryProfile[],
): Record<string, unknown> {
  return {
    world: true,
    mode: options.mode,
    difficulty: options.difficulty,
    weeks: options.weeks,
    seed: options.seed,
    player: options.player ?? null,
    summary: buildWorldSummary(result),
    countries: buildWorldCountryRows(result, profiles),
    events: result.finalState.triggeredEvents,
    history: result.history,
  };
}

function writeFileWithParents(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

function printSummary(profile: CountryProfile, options: CliOptions, result: SimulationResult): void {
  console.log(`Simulación: ${profile.name} (${profile.id}) · ${options.weeks} semanas · seed ${options.seed}`);
  console.log("");
  console.log(renderAnnualTable(buildAnnualRows(result.history)));

  const { lastReport } = result;
  if (lastReport === null) {
    console.log("");
    console.log("Sin semanas simuladas: no hay drivers de la última semana.");
    return;
  }

  console.log("");
  console.log(`Drivers de la última semana (${result.history.dates.at(-1) ?? ""}):`);
  console.log("");
  console.log(
    renderDrivers("Top inflación", lastReport.inflationRate.drivers, 2, "pp", 100).join("\n"),
  );
  console.log("");
  console.log(renderDrivers("Top PIB", lastReport.gdp.drivers, 2, "MM USD").join("\n"));
}

function printWorldSummary(
  profiles: readonly CountryProfile[],
  options: CliOptions,
  result: WorldSimulationResult,
): void {
  console.log(renderWorldSummary(buildWorldSummary(result), options).join("\n"));
  console.log("");
  console.log("Países jugables (ordenados por PIB final):");
  console.log(renderWorldTable(buildWorldCountryRows(result, profiles)));
  if (options.mode === "historical_2022") {
    console.log("");
    console.log(renderWorldEvents(result.finalState.triggeredEvents).join("\n"));
  }
}

/** Ejecuta el runner completo. Devuelve el resultado simulado (útil para pruebas/inspección). */
export function main(
  argv: readonly string[] = process.argv.slice(2),
): SimulationResult | WorldSimulationResult | null {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return null;
  }

  if (options.world) {
    const profiles = loadWorldProfiles();
    if (options.player !== undefined) {
      assertPlayerCountry(profiles, options.player);
    }
    const eventCatalog = options.mode === "historical_2022" ? loadEventCatalog() : undefined;
    const result = runWorldSimulation(profiles, {
      months: options.weeks,
      seed: options.seed,
      mode: options.mode,
      difficulty: options.difficulty,
      playerCountryId: options.player,
      eventCatalog,
    });

    printWorldSummary(profiles, options, result);

    if (options.csv !== undefined) {
      writeFileWithParents(options.csv, buildWorldCsv(result));
      console.log(`\nCSV exportado en ${options.csv}`);
    }
    if (options.json !== undefined) {
      writeFileWithParents(
        options.json,
        `${JSON.stringify(buildWorldJson(result, options, profiles), null, 2)}\n`,
      );
      console.log(`JSON exportado en ${options.json}`);
    }

    return result;
  }

  const profile = loadProfile(options.country);
  const result = runSimulation(profile, {
    months: options.weeks,
    seed: options.seed,
  });

  printSummary(profile, options, result);

  if (options.csv !== undefined) {
    writeFileWithParents(options.csv, buildCsv(result.history));
    console.log(`\nCSV exportado en ${options.csv}`);
  }
  if (options.json !== undefined) {
    const payload = { country: profile.id, weeks: options.weeks, seed: options.seed, ...result };
    writeFileWithParents(options.json, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`JSON exportado en ${options.json}`);
  }

  return result;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && import.meta.url === pathToFileURL(entryPoint).href) {
  try {
    main();
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    console.error("");
    console.error(USAGE);
    process.exitCode = 1;
  }
}
