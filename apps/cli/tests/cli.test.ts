import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createHistorySeries,
  runWorldSimulation,
  type ActiveEventRecord,
  type WorldSimulationResult,
} from "@victoria/engine";
import {
  assertPlayerCountry,
  buildAnnualRows,
  buildCsv,
  buildWorldCountryRows,
  buildWorldCsv,
  buildWorldJson,
  buildWorldSummary,
  loadEventCatalog,
  loadWorldProfiles,
  main,
  parseArgs,
  renderAnnualTable,
  renderDrivers,
  renderWorldEvents,
  renderWorldSummary,
  renderWorldTable,
} from "../src/index";

function sampleHistory() {
  const history = createHistorySeries();
  for (let i = 0; i < 25; i += 1) {
    const year = 2022 + Math.floor(i / 12);
    const month = (i % 12) + 1;
    history.ticks.push(i);
    history.dates.push(`${year}-${String(month).padStart(2, "0")}`);
    history.gdp.push(100 + i);
    history.inflation.push(0.01);
    history.unemployment.push(0.1);
    history.informality.push(0.5);
    history.debtToGdp.push(0.6);
    history.bondYield.push(0.09);
    history.energyInfra.push(60);
    history.transportInfra.push(55);
    history.telecomInfra.push(70);
    history.investmentClimate.push(65);
    history.approval.push(50);
    history.stability.push(75);
  }
  return history;
}

describe("parseArgs", () => {
  it("usa defaults sin argumentos (480 semanas, dificultad standard)", () => {
    expect(parseArgs([])).toEqual({
      country: "COL",
      weeks: 480,
      seed: 42,
      world: false,
      mode: "sandbox",
      difficulty: "standard",
      help: false,
    });
  });

  it("acepta --weeks y normaliza el país y seed numérica", () => {
    const options = parseArgs([
      "--country", "col", "--weeks", "96", "--seed", "7", "--csv", "out/a.csv", "--json", "out/a.json",
    ]);
    expect(options.country).toBe("COL");
    expect(options.weeks).toBe(96);
    expect(options.seed).toBe(7);
    expect(options.csv).toBe("out/a.csv");
    expect(options.json).toBe("out/a.json");
  });

  it("mantiene --months como alias retrocompatible equivalente a months * 4 semanas", () => {
    const options = parseArgs(["--months", "24"]);
    expect(options.weeks).toBe(96);
    expect(parseArgs(["--months", "0"]).weeks).toBe(0);
  });

  it("rechaza combinar --weeks y --months simultáneamente", () => {
    expect(() => parseArgs(["--weeks", "48", "--months", "12"])).toThrow(
      /No se pueden combinar --weeks y --months/,
    );
  });

  it("rechaza semanas, meses y dificultad inválidos y flags desconocidas", () => {
    expect(() => parseArgs(["--weeks", "-1"])).toThrow(/--weeks debe ser un entero >= 0/);
    expect(() => parseArgs(["--weeks", "1.5"])).toThrow(/--weeks debe ser un entero >= 0/);
    expect(() => parseArgs(["--weeks"])).toThrow(/Falta el valor/);
    expect(() => parseArgs(["--months", "-1"])).toThrow(/--months debe ser un entero >= 0/);
    expect(() => parseArgs(["--months"])).toThrow(/Falta el valor/);
    expect(() => parseArgs(["--world", "--difficulty", "impossible"])).toThrow(/--difficulty inválido/);
    expect(() => parseArgs(["--difficulty", "hard"])).toThrow(/--difficulty solo está disponible en modo --world/);
    expect(() => parseArgs(["--bogus", "x"])).toThrow(/desconocida/);
    expect(() => parseArgs(["--country", "CO"])).toThrow(/inválido/);
  });

  it("no toma una opción como valor y conserva las seeds negativas", () => {
    expect(() => parseArgs(["--csv", "--json"])).toThrow(/Falta el valor de --csv/);
    expect(parseArgs(["--seed", "-5"]).seed).toBe(-5);
  });

  it("parsea el modo mundial, dificultad y normaliza el jugador", () => {
    for (const difficulty of ["easy", "standard", "hard"] as const) {
      const options = parseArgs([
        "--world", "--mode", "historical_2022", "--difficulty", difficulty, "--player", "col", "--weeks", "48",
      ]);
      expect(options.world).toBe(true);
      expect(options.mode).toBe("historical_2022");
      expect(options.difficulty).toBe(difficulty);
      expect(options.player).toBe("COL");
      expect(options.weeks).toBe(48);
    }
  });

  it("no consume la siguiente opción como valor de --world", () => {
    const options = parseArgs(["--world", "--seed", "7"]);
    expect(options.world).toBe(true);
    expect(options.seed).toBe(7);
  });

  it("rechaza modo y jugador inválidos", () => {
    expect(() => parseArgs(["--mode", "futuro"])).toThrow(/--mode inválido/);
    expect(() => parseArgs(["--player", "CO"])).toThrow(/inválido/);
  });
});

describe("modo mundial", () => {
  const profiles = loadWorldProfiles();
  const result = runWorldSimulation(profiles, { months: 2, seed: 42 });

  it("carga 13 perfiles y el catálogo de eventos", () => {
    expect(profiles).toHaveLength(13);
    expect(profiles.filter((profile) => profile.playable)).toHaveLength(12);
    expect(loadEventCatalog().events).toHaveLength(8);
  });

  it("valida que el jugador exista y sea jugable", () => {
    expect(() => assertPlayerCountry(profiles, "COL")).not.toThrow();
    expect(() => assertPlayerCountry(profiles, "RDM")).toThrow(/no es jugable/);
    expect(() => assertPlayerCountry(profiles, "XXX")).toThrow(/no existe/);
  });

  it("resume el mundo con balanzas netas cercanas a cero", () => {
    const summary = buildWorldSummary(result);
    expect(summary.netTradeBalance).toBeCloseTo(0, 6);
    expect(summary.initialGdp).toBeGreaterThan(0);
    expect(summary.cagr).not.toBeNull();
  });

  it("ordena los 12 jugables por PIB final y renderiza la tabla", () => {
    const rows = buildWorldCountryRows(result, profiles);
    expect(rows).toHaveLength(12);
    expect(rows.every((row) => !row.id.includes("RDM"))).toBe(true);
    for (let i = 1; i < rows.length; i += 1) {
      expect((rows[i - 1]?.finalGdp ?? 0) >= (rows[i]?.finalGdp ?? 0)).toBe(true);
    }
    const lines = renderWorldTable(rows).split("\n");
    expect(lines).toHaveLength(13);
    expect(lines[0]).toMatch(/País.*PIB ini.*PIB fin.*CAGR.*T\. Cambio.*Aprobación/);
    expect(lines[1]).toMatch(/\(\w{3}\)/);
  });

  it("renderiza el resumen y los eventos históricos", () => {
    const summary = renderWorldSummary(buildWorldSummary(result), {
      weeks: 2,
      mode: "sandbox",
      difficulty: "hard",
      seed: 42,
    });
    expect(summary[0]).toMatch(
      /Simulación mundial · 2 semanas · modo sandbox · dificultad hard · seed 42/,
    );
    expect(summary.join("\n")).toMatch(/Suma de balanzas comerciales netas: 0\.00/);

    const event: ActiveEventRecord = {
      id: "demo",
      date: "2022-02",
      title: "Evento de prueba",
      affectedCountries: ["COL"],
    };
    expect(renderWorldEvents([event])[1]).toContain("2022-02 · demo · Evento de prueba");
    expect(renderWorldEvents([])[1]).toBe("  (ninguno)");
  });

  it("exporta CSV mundial con fila WORLD y filas por país", () => {
    const lines = buildWorldCsv(result).trimEnd().split("\n");
    expect(lines).toHaveLength(1 + 3 * (1 + 13));
    expect(lines[0]).toContain("country_id");
    expect(lines[0]).toContain("world_trade_billions_usd");
    expect(lines[1]?.startsWith("0,2022-01-S1,WORLD,")).toBe(true);
    expect(lines[2]?.startsWith("0,2022-01-S1,")).toBe(true);
  });

  it("exporta JSON mundial estructurado", () => {
    const payload = buildWorldJson(
      result,
      { weeks: 2, mode: "sandbox", difficulty: "easy", seed: 42 },
      profiles,
    );
    expect(payload.world).toBe(true);
    expect(payload.weeks).toBe(2);
    expect(payload.difficulty).toBe("easy");
    expect(payload.player).toBeNull();
    expect(payload.countries).toHaveLength(12);
    expect(JSON.parse(JSON.stringify(payload)).world).toBe(true);
  });
});

function isWorldResult(value: ReturnType<typeof main>): value is WorldSimulationResult {
  return value !== null && "countryOrder" in value.finalState;
}

describe("main", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("conserva el modo de un solo país con --weeks", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const result = main(["--country", "COL", "--weeks", "0"]);
    expect(result).not.toBeNull();
    expect(result && "history" in result && result.history.ticks).toHaveLength(1);
    expect(log).toHaveBeenCalled();
  });

  it("ejecuta el modo mundial sin semanas y respeta --difficulty", () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const result = main(["--world", "--weeks", "0", "--difficulty", "hard"]);
    if (!isWorldResult(result)) {
      throw new Error("se esperaba un WorldSimulationResult");
    }
    expect(result.finalState.countryOrder).toHaveLength(13);
    expect(result.finalState.difficulty).toBe("hard");
  });

  it("convierte --months a ticks semanales en main", () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const result = main(["--world", "--months", "2"]);
    if (!isWorldResult(result)) {
      throw new Error("se esperaba un WorldSimulationResult");
    }
    expect(result.finalState.tick).toBe(8);
  });

  it("simula el mundo histórico con jugador COL y eventos de febrero 2022", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const result = main([
      "--world", "--mode", "historical_2022", "--player", "COL", "--months", "5", "--seed", "42",
    ]);
    if (!isWorldResult(result)) {
      throw new Error("se esperaba un WorldSimulationResult");
    }
    expect(result.finalState.mode).toBe("historical_2022");
    expect(result.finalState.triggeredEvents.length).toBeGreaterThan(0);
    expect(result.finalState.triggeredEvents.map((event) => event.date)).toContain("2022-02");
    expect(result.lastReport?.aiActions.COL?.applied).toBe(false);
    expect(log.mock.calls.map((call) => call.join(" ")).join("\n")).toContain(
      "Eventos históricos disparados:",
    );
  });

  it("falla con un jugador no jugable", () => {
    expect(() => main(["--world", "--player", "RDM"])).toThrow(/no es jugable/);
  });
});

describe("buildAnnualRows", () => {
  it("toma cada enero y calcula crecimiento contra 12 meses antes en fixtures mensuales", () => {
    const rows = buildAnnualRows(sampleHistory());
    expect(rows.map((row) => row.year)).toEqual([2022, 2023, 2024]);
    expect(rows[0]?.growth).toBeNull();
    expect(rows[1]?.growth).toBeCloseTo(0.12);
    expect(rows[1]?.inflation).toBeCloseTo(0.01);
  });

  it("toma cada enero S1 y calcula crecimiento contra 48 semanas antes en historial semanal", () => {
    const history = createHistorySeries();
    for (let i = 0; i <= 48; i += 1) {
      const year = 2022 + Math.floor(i / 48);
      const month = Math.floor((i % 48) / 4) + 1;
      const week = (i % 4) + 1;
      history.ticks.push(i);
      history.dates.push(`${year}-${String(month).padStart(2, "0")}-S${week}`);
      history.gdp.push(100 + i);
      history.inflation.push(0.02);
      history.unemployment.push(0.08);
      history.informality.push(0.4);
      history.debtToGdp.push(0.5);
      history.bondYield.push(0.04);
      history.energyInfra.push(60);
      history.transportInfra.push(55);
      history.telecomInfra.push(70);
      history.investmentClimate.push(65);
      history.approval.push(50);
      history.stability.push(75);
    }
    const rows = buildAnnualRows(history);
    expect(rows.map((row) => row.year)).toEqual([2022, 2023]);
    expect(rows[0]?.growth).toBeNull();
    expect(rows[1]?.growth).toBeCloseTo(0.48);
  });
});

describe("renderAnnualTable", () => {
  it("incluye cabecera y una fila por año", () => {
    const lines = renderAnnualTable(buildAnnualRows(sampleHistory())).split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/Año.*PIB.*Inflación.*Aprobación/);
    expect(lines[1]).toMatch(/^2022/);
  });
});

describe("buildCsv", () => {
  it("exporta el historial mensual con cabecera", () => {
    const lines = buildCsv(sampleHistory()).trimEnd().split("\n");
    expect(lines).toHaveLength(26);
    expect(lines[0]).toBe(
      "tick,date,gdp_billions_usd,inflation,unemployment,informality,debt_to_gdp,bond_yield_10y,energy_infra,transport_infra,telecom_infra,investment_climate,approval,stability",
    );
    expect(lines[1]).toBe("0,2022-01,100,0.01,0.1,0.5,0.6,0.09,60,55,70,65,50,75");
  });
});

describe("renderDrivers", () => {
  it("escala los deltas de inflación de decimal a puntos porcentuales", () => {
    const lines = renderDrivers("Top inflación", [{ label: "monetario", delta: -0.0125 }], 2, "pp", 100);
    expect(lines[1]).toBe("  1. monetario: -1.25 pp");
  });

  it("no escala los deltas de PIB", () => {
    const lines = renderDrivers("Top PIB", [{ label: "consumo", delta: 0.5 }], 2, "MM USD");
    expect(lines[1]).toBe("  1. consumo: +0.50 MM USD");
  });
});
