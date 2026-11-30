import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import COL from "../../data/countries/COL.json";
import DEU from "../../data/countries/DEU.json";
import USA from "../../data/countries/USA.json";
import { runSimulation } from "../src/core/runner";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { PolicyDecisions, SingleCountryWorldState } from "../src/schema/simulationState";

const MONTHS = 120;
const SEED = 42;

const profiles = new Map<string, CountryProfile>(
  [USA, DEU, COL, ARG].map((raw) => {
    const profile = CountryProfileSchema.parse(raw);
    return [profile.id, profile];
  }),
);

function run(id: string, policyProvider?: (state: SingleCountryWorldState) => PolicyDecisions) {
  const profile = profiles.get(id);
  if (!profile) {
    throw new Error(`Perfil ausente: ${id}`);
  }
  const result = runSimulation(profile, { months: MONTHS, seed: SEED, policyProvider });
  const final = result.history.gdp.length - 1;
  return {
    result,
    final,
    cagr: (result.history.gdp[final]! / result.history.gdp[0]!) ** (12 / MONTHS) - 1,
  };
}

describe("calibración de arquetipos — Tarea 5.3", () => {
  it("USA y DEU crecen moderadamente sin explosión de deuda ni hiperinflación", () => {
    for (const id of ["USA", "DEU"]) {
      const { result, final, cagr } = run(id);
      expect(cagr, `${id} crecimiento`).toBeGreaterThanOrEqual(0.005);
      expect(cagr, `${id} crecimiento`).toBeLessThanOrEqual(0.03);
      expect(result.history.inflation[final]!, `${id} inflación`).toBeLessThan(0.15);
      expect(result.history.debtToGdp[final]!, `${id} deuda/PIB`).toBeLessThan(2);
    }
  });

  it("COL conserva informalidad alta e infraestructura atrasada, pero es estable", () => {
    const { result, final, cagr } = run("COL");
    expect(cagr).toBeGreaterThan(0);
    expect(result.history.informality[final]!).toBeGreaterThan(0.5);
    expect(result.history.transportInfra[final]!).toBeLessThan(70);
    expect(result.history.debtToGdp[final]!).toBeLessThan(1);
  });

  it("ARG sin ajuste acumula inflación, deuda y depreciación cambiaria", () => {
    const { result, final } = run("ARG");
    expect(result.history.inflation[final]!).toBeGreaterThan(0.2);
    expect(result.history.debtToGdp[final]!).toBeGreaterThan(1);
    expect(result.finalState.country.economy.exchangeRateIndex).toBeGreaterThan(150);
  });

  it("el plan de estabilización mejora deuda, tasa y tipo de cambio de ARG", () => {
    const baseline = run("ARG");
    const stabilized = run("ARG", () => ({
      centralBankRate: 0.45,
      budgetPctGdp: {
        infrastructure: 0.012 * 0.9,
        education: 0.0465 * 0.9,
        healthAndSocial: 0.1435 * 0.9,
        researchAndDev: 0.002 * 0.9,
        defense: 0.0063 * 0.9,
        adminAndJustice: 0.055 * 0.9,
      },
    }));

    expect(stabilized.result.history.debtToGdp[stabilized.final]!).toBeLessThan(
      baseline.result.history.debtToGdp[baseline.final]!,
    );
    expect(stabilized.result.history.bondYield[stabilized.final]!).toBeLessThan(
      baseline.result.history.bondYield[baseline.final]!,
    );
    expect(stabilized.result.finalState.country.economy.exchangeRateIndex).toBeLessThan(
      baseline.result.finalState.country.economy.exchangeRateIndex,
    );
  });
});
