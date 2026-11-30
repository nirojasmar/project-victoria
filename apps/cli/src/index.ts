import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import {
  CountryProfileSchema,
  runSimulation,
  type CountryProfile,
  type HistorySeries,
  type SimulationResult,
} from "@victoria/engine";

const DEFAULT_COUNTRY = "COL";
const DEFAULT_MONTHS = 120;
const DEFAULT_SEED = 42;
const COUNTRY_ID_PATTERN = /^[A-Za-z]{3}$/;
const COUNTRIES_URL = new URL("../../../packages/data/countries/", import.meta.url);

const USAGE = `Uso: pnpm sim -- [opciones]

Opciones:
  --country <ID>   Código ISO de 3 letras (default: ${DEFAULT_COUNTRY})
  --months <n>     Meses a simular, entero >= 0 (default: ${DEFAULT_MONTHS})
  --seed <valor>   Semilla reproducible (default: ${DEFAULT_SEED})
  --csv <ruta>     Exportar el historial mensual a CSV
  --json <ruta>    Exportar el resultado completo a JSON
  --help, -h       Mostrar esta ayuda`;

export interface CliOptions {
  country: string;
  months: number;
  seed: string | number;
  csv?: string;
  json?: string;
  help: boolean;
}

/** Parsea los argumentos simples del runner. Lanza un `Error` con mensaje claro si son inválidos. */
export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    country: DEFAULT_COUNTRY,
    months: DEFAULT_MONTHS,
    seed: DEFAULT_SEED,
    help: false,
  };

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
      case "--months": {
        const months = Number(value);
        if (!Number.isInteger(months) || months < 0) {
          throw new Error(`--months debe ser un entero >= 0, recibido "${value}"`);
        }
        options.months = months;
        break;
      }
      case "--seed": {
        const numeric = Number(value);
        options.seed = value.trim() !== "" && Number.isFinite(numeric) ? numeric : value;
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

/** Extrae una fila por enero del historial, con crecimiento contra 12 meses antes. */
export function buildAnnualRows(history: HistorySeries): AnnualRow[] {
  const rows: AnnualRow[] = [];
  history.gdp.forEach((gdp, index) => {
    const date = history.dates[index];
    if (date === undefined || !date.endsWith("-01")) {
      return;
    }
    const previousGdp = history.gdp[index - 12];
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

/** Renderiza la tabla anual alineada a la derecha salvo la primera columna. */
export function renderAnnualTable(rows: readonly AnnualRow[]): string {
  const body = rows.map(annualRowValues);
  const widths = TABLE_HEADERS.map((header, column) =>
    Math.max(header.length, ...body.map((values) => values[column]?.length ?? 0)),
  );

  const line = (values: readonly string[]): string =>
    values
      .map((value, column) =>
        column === 0 ? value.padEnd(widths[column] ?? 0) : value.padStart(widths[column] ?? 0),
      )
      .join("  ");

  return [line(TABLE_HEADERS), ...body.map(line)].join("\n");
}

/** Renderiza los drivers escalando sus deltas (inflación viene en decimal, el resto ya en su unidad). */
export function renderDrivers(
  title: string,
  drivers: { label: string; delta: number }[],
  digits: number,
  unit: string,
  scale = 1,
): string[] {
  const lines = [`${title} (último mes):`];
  if (drivers.length === 0) {
    lines.push("  (sin drivers)");
    return lines;
  }
  drivers.slice(0, 3).forEach((driver, index) => {
    lines.push(`  ${index + 1}. ${driver.label}: ${signed(driver.delta * scale, digits)} ${unit}`);
  });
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

function writeFileWithParents(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

function printSummary(profile: CountryProfile, options: CliOptions, result: SimulationResult): void {
  console.log(`Simulación: ${profile.name} (${profile.id}) · ${options.months} meses · seed ${options.seed}`);
  console.log("");
  console.log(renderAnnualTable(buildAnnualRows(result.history)));

  const { lastReport } = result;
  if (lastReport === null) {
    console.log("");
    console.log("Sin meses simulados: no hay drivers del último mes.");
    return;
  }

  console.log("");
  console.log(`Drivers del último mes (${result.history.dates.at(-1) ?? ""}):`);
  console.log("");
  console.log(
    renderDrivers("Top inflación", lastReport.inflationRate.drivers, 2, "pp", 100).join("\n"),
  );
  console.log("");
  console.log(renderDrivers("Top PIB", lastReport.gdp.drivers, 2, "MM USD").join("\n"));
}

/** Ejecuta el runner completo. Devuelve el resultado simulado (útil para pruebas/inspección). */
export function main(argv: readonly string[] = process.argv.slice(2)): SimulationResult | null {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return null;
  }

  const profile = loadProfile(options.country);
  const result = runSimulation(profile, {
    months: options.months,
    seed: options.seed,
  });

  printSummary(profile, options, result);

  if (options.csv !== undefined) {
    writeFileWithParents(options.csv, buildCsv(result.history));
    console.log(`\nCSV exportado en ${options.csv}`);
  }
  if (options.json !== undefined) {
    const payload = { country: profile.id, months: options.months, seed: options.seed, ...result };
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
