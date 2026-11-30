import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import CHN from "../../data/countries/CHN.json";
import COL from "../../data/countries/COL.json";
import DEU from "../../data/countries/DEU.json";
import ESP from "../../data/countries/ESP.json";
import GBR from "../../data/countries/GBR.json";
import JPN from "../../data/countries/JPN.json";
import MEX from "../../data/countries/MEX.json";
import RUS from "../../data/countries/RUS.json";
import SAU from "../../data/countries/SAU.json";
import USA from "../../data/countries/USA.json";
import { runSimulation } from "../src/core/runner";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { PolicyDecisions, SingleCountryWorldState } from "../src/schema/simulationState";

const MONTHS = 120;
const SEED = 42;

const profiles = new Map<string, CountryProfile>(
  [USA, DEU, COL, ARG, BRA, CHN, ESP, GBR, JPN, MEX, RUS, SAU].map((raw) => {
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
      // Cota 0.031: el clima de 5 pilares y la recuperación de estabilidad
      // elevan marginalmente el crecimiento de USA (0.0304).
      expect(cagr, `${id} crecimiento`).toBeLessThanOrEqual(0.031);
      expect(result.history.inflation[final]!, `${id} inflación`).toBeLessThan(0.15);
      // Con la recaudación realista de la Tarea 0.2 (déficits ~10% del PIB en
      // 2021 y sin crecimiento nominal en el modelo) la deuda sube más que con
      // los pesos inflados de Fase 1; la cota sigue detectando una espiral.
      expect(result.history.debtToGdp[final]!, `${id} deuda/PIB`).toBeLessThan(3);
      // Ancla cambiaria de la Tarea 0.3: ni deriva del USD ni apreciación extrema.
      expect(
        result.finalState.country.economy.exchangeRateIndex,
        `${id} tipo de cambio`,
      ).toBeGreaterThanOrEqual(75);
      expect(
        result.finalState.country.economy.exchangeRateIndex,
        `${id} tipo de cambio`,
      ).toBeLessThanOrEqual(130);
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
    // La recaudación realista de la Tarea 0.2 reduce el déficit: la deuda sigue
    // creciendo desde el 81% del PIB inicial, pero menos que con los pesos previos.
    expect(result.history.debtToGdp[final]!).toBeGreaterThan(
      profiles.get("ARG")!.fiscal.debtToGdpRatio,
    );
    expect(result.finalState.country.economy.exchangeRateIndex).toBeGreaterThan(150);
  });

  it("el plan de estabilización mejora inflación, deuda, tasa y tipo de cambio de ARG", () => {
    const baseline = run("ARG");
    const argBudget = profiles.get("ARG")!.fiscal.budgetPctGdp;
    const cut = 0.9;
    const stabilized = run("ARG", () => ({
      // Tasa real positiva: 60% > inflación de partida (48%) y de régimen.
      centralBankRate: 0.6,
      budgetPctGdp: {
        infrastructure: argBudget.infrastructure * cut,
        education: argBudget.education * cut,
        healthAndSocial: argBudget.healthAndSocial * cut,
        researchAndDev: argBudget.researchAndDev * cut,
        defense: argBudget.defense * cut,
        adminAndJustice: argBudget.adminAndJustice * cut,
      },
    }));

    expect(stabilized.result.history.inflation[stabilized.final]!).toBeLessThan(
      baseline.result.history.inflation[baseline.final]! - 0.1,
    );
    expect(stabilized.result.history.debtToGdp[stabilized.final]!).toBeLessThan(
      baseline.result.history.debtToGdp[baseline.final]!,
    );
    expect(stabilized.result.history.bondYield[stabilized.final]!).toBeLessThan(
      baseline.result.history.bondYield[baseline.final]!,
    );
    expect(stabilized.result.finalState.country.economy.exchangeRateIndex).toBeLessThan(
      baseline.result.finalState.country.economy.exchangeRateIndex,
    );
    // Ancla PPP + cuenta de capital de la Tarea 0.3: la estabilización no
    // colapsa el índice a 6.4 ni deja las reservas en cero.
    expect(
      stabilized.result.finalState.country.economy.exchangeRateIndex,
    ).toBeGreaterThan(35);
    expect(
      stabilized.result.finalState.country.fiscal.reservesBillionsUsd,
    ).toBeGreaterThan(0);
  });

  it("la estabilidad social evoluciona diferenciada sin saturar a casi todos los perfiles", () => {
    const values = [...profiles.keys()].map(
      (id) => run(id).result.finalState.country.politics.socialStability,
    );
    const saturated = values.filter((value) => value >= 99.999).length;

    expect(saturated).toBeLessThanOrEqual(Math.floor(values.length / 2));
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(30);
  });
});
