import { describe, expect, it } from "vitest";
import { createHistorySeries } from "@victoria/engine";
import { buildAnnualRows, buildCsv, parseArgs, renderAnnualTable, renderDrivers } from "../src/index";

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
  it("usa defaults sin argumentos", () => {
    expect(parseArgs([])).toEqual({ country: "COL", months: 120, seed: 42, help: false });
  });

  it("normaliza el país y convierte seed numérica", () => {
    const options = parseArgs([
      "--country", "col", "--months", "24", "--seed", "7", "--csv", "out/a.csv", "--json", "out/a.json",
    ]);
    expect(options.country).toBe("COL");
    expect(options.months).toBe(24);
    expect(options.seed).toBe(7);
    expect(options.csv).toBe("out/a.csv");
    expect(options.json).toBe("out/a.json");
  });

  it("rechaza meses inválidos y flags desconocidas", () => {
    expect(() => parseArgs(["--months", "-1"])).toThrow(/entero >= 0/);
    expect(() => parseArgs(["--months"])).toThrow(/Falta el valor/);
    expect(() => parseArgs(["--bogus", "x"])).toThrow(/desconocida/);
    expect(() => parseArgs(["--country", "CO"])).toThrow(/inválido/);
  });

  it("no toma una opción como valor y conserva las seeds negativas", () => {
    expect(() => parseArgs(["--csv", "--json"])).toThrow(/Falta el valor de --csv/);
    expect(parseArgs(["--seed", "-5"]).seed).toBe(-5);
  });
});

describe("buildAnnualRows", () => {
  it("toma cada enero y calcula crecimiento contra 12 meses antes", () => {
    const rows = buildAnnualRows(sampleHistory());
    expect(rows.map((row) => row.year)).toEqual([2022, 2023, 2024]);
    expect(rows[0]?.growth).toBeNull();
    expect(rows[1]?.growth).toBeCloseTo(0.12);
    expect(rows[1]?.inflation).toBeCloseTo(0.01);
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
