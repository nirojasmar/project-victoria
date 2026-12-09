import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { createInitialState } from "../src/core/initState";
import { historyDate } from "../src/core/history";
import { runSimulation } from "../src/core/runner";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { PolicyDecisions, SingleCountryWorldState } from "../src/schema/simulationState";

const colProfile = CountryProfileSchema.parse(COL);

describe("historyDate", () => {
  it("formatea año, mes y semana como YYYY-MM-S#", () => {
    expect(historyDate(2022, 1, 1)).toBe("2022-01-S1");
    expect(historyDate(2022, 12, 4)).toBe("2022-12-S4");
    expect(historyDate(5, 3, 2)).toBe("0005-03-S2");
    expect(historyDate(2022, 1)).toBe("2022-01-S1");
  });
});

describe("runSimulation", () => {
  it("genera series de longitud months + 1 con fechas YYYY-MM-S#", () => {
    const { history } = runSimulation(colProfile, { months: 120, seed: "history" });

    expect(history.ticks).toHaveLength(121);
    expect(history.dates).toHaveLength(121);
    expect(history.dates[0]).toBe(`${colProfile.startDate}-S1`);
    expect(history.ticks[0]).toBe(0);
    expect(history.ticks[120]).toBe(120);

    for (const series of Object.values(history)) {
      if (Array.isArray(series)) expect(series).toHaveLength(121);
    }
    for (const series of Object.values(history.sectorGdp)) {
      expect(series).toHaveLength(121);
    }
    for (const date of history.dates) {
      expect(date).toMatch(/^\d{4}-(0[1-9]|1[0-2])-S[1-4]$/);
    }
  });

  it("corre 120 meses en menos de 50 ms", () => {
    const start = Date.now();
    runSimulation(colProfile, { months: 120, seed: "perf" });
    expect(Date.now() - start).toBeLessThan(50);
  });

  it("es determinista para la misma semilla", () => {
    const first = runSimulation(colProfile, { months: 24, seed: "same-seed" });
    const second = runSimulation(colProfile, { months: 24, seed: "same-seed" });
    expect(first).toEqual(second);
  });

  it("no muta el perfil", () => {
    const before = JSON.stringify(colProfile);
    runSimulation(colProfile, { months: 12, seed: "immutability" });
    expect(JSON.stringify(colProfile)).toBe(before);
  });

  it("sin meses devuelve el estado inicial y lastReport null", () => {
    const result = runSimulation(colProfile, { months: 0, seed: 1 });

    expect(result.finalState).toEqual(createInitialState(colProfile));
    expect(result.history.ticks).toEqual([0]);
    expect(result.lastReport).toBeNull();
  });

  it("rechaza meses inválidos", () => {
    expect(() => runSimulation(colProfile, { months: -1, seed: 1 })).toThrow(RangeError);
    expect(() => runSimulation(colProfile, { months: 1.5, seed: 1 })).toThrow(RangeError);
  });

  it("aplica las decisiones del policyProvider en cada tick", () => {
    const seenTicks: number[] = [];
    const provider = (state: SingleCountryWorldState): PolicyDecisions => {
      seenTicks.push(state.tick);
      return { centralBankRate: 0.2 };
    };

    const withPolicy = runSimulation(colProfile, {
      months: 6,
      seed: "policy",
      policyProvider: provider,
    });
    const baseline = runSimulation(colProfile, { months: 6, seed: "policy" });

    expect(seenTicks).toEqual([0, 1, 2, 3, 4, 5]);
    expect(withPolicy.finalState.country.economy.centralBankRate).toBe(0.2);
    expect(withPolicy.history.inflation).not.toEqual(baseline.history.inflation);
    expect(withPolicy.lastReport).not.toBeNull();
  });

  it("registra los valores del estado en el último punto del historial", () => {
    const { finalState, history } = runSimulation(colProfile, { months: 30, seed: "columns" });

    expect(history.gdp.at(-1)).toBe(finalState.country.economy.gdpBillionsUsd);
    expect(history.inflation.at(-1)).toBe(finalState.country.economy.inflationRate);
    expect(history.unemployment.at(-1)).toBe(finalState.country.economy.unemploymentRate);
    expect(history.informality.at(-1)).toBe(finalState.country.economy.informalityRate);
    expect(history.bondYield.at(-1)).toBe(finalState.country.fiscal.bondYield10y);
    expect(history.energyInfra.at(-1)).toBe(finalState.country.infrastructure.energy);
    expect(history.transportInfra.at(-1)).toBe(finalState.country.infrastructure.transport);
    expect(history.telecomInfra.at(-1)).toBe(finalState.country.infrastructure.telecom);
    expect(history.investmentClimate.at(-1)).toBe(finalState.country.investmentClimate);
    expect(history.approval.at(-1)).toBe(finalState.country.politics.governmentApproval);
    expect(history.stability.at(-1)).toBe(finalState.country.politics.socialStability);
    expect(history.debtToGdp.at(-1)).toBeCloseTo(
      finalState.country.fiscal.debtBillionsUsd / finalState.country.economy.gdpBillionsUsd,
      12,
    );
  });
});
