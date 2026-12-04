import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import USA from "../../data/countries/USA.json";
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_LEVELS,
  DIFFICULTY_PRESETS,
  DifficultyLevelSchema,
  getDifficultyPreset,
  isDifficultyLevel,
  type DifficultyLevel,
} from "../src/config/difficulty";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { runWorldSimulation } from "../src/core/worldRunner";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { WorldEventCatalogSchema } from "../src/schema/worldEvents";
import { stepEvents } from "../src/systems/events";
import { stepFiscal } from "../src/systems/fiscal";
import { stepPolitics } from "../src/systems/politics";
import { sampleGlobalStochastics } from "../src/systems/stochastic";

const PROFILES: CountryProfile[] = [ARG, BRA, COL, RDM, USA].map((raw) =>
  CountryProfileSchema.parse(raw),
);

function assertFiniteTree(value: unknown, path = "root"): void {
  if (typeof value === "number") {
    expect(Number.isFinite(value), `Valor no finito en ${path}: ${value}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertFiniteTree(item, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      assertFiniteTree(entry, `${path}.${key}`);
    }
  }
}

describe("presets de dificultad", () => {
  it("define los 3 niveles con multiplicadores coherentes y standard neutral", () => {
    expect(DIFFICULTY_LEVELS).toEqual(["easy", "standard", "hard"]);
    expect(DEFAULT_DIFFICULTY).toBe("standard");

    const easy = getDifficultyPreset("easy");
    const standard = getDifficultyPreset("standard");
    const hard = getDifficultyPreset("hard");

    expect(standard.crisisThresholdMultiplier).toBe(1);
    expect(standard.shockSeverityMultiplier).toBe(1);
    expect(standard.fiscalToleranceBonus).toBe(0);
    expect(standard.approvalDecayMultiplier).toBe(1);

    expect(easy.crisisThresholdMultiplier).toBeGreaterThan(1);
    expect(hard.crisisThresholdMultiplier).toBeLessThan(1);

    expect(easy.shockSeverityMultiplier).toBeLessThan(1);
    expect(hard.shockSeverityMultiplier).toBeGreaterThan(1);

    expect(easy.fiscalToleranceBonus).toBeGreaterThan(0);
    expect(hard.fiscalToleranceBonus).toBeLessThan(0);

    expect(easy.approvalDecayMultiplier).toBeLessThan(1);
    expect(hard.approvalDecayMultiplier).toBeGreaterThan(1);

    expect(DifficultyLevelSchema.parse("hard")).toBe("hard");
    expect(() => DifficultyLevelSchema.parse("impossible")).toThrow();
    expect(isDifficultyLevel("easy")).toBe(true);
    expect(isDifficultyLevel("unknown")).toBe(false);
    expect(Object.keys(DIFFICULTY_PRESETS)).toEqual(["easy", "standard", "hard"]);
  });

  it("asigna standard por defecto y preserva identidad exacta frente a omitir dificultad", () => {
    const defaultWorld = createInitialWorldState(PROFILES);
    const standardWorld = createInitialWorldState(PROFILES, { difficulty: "standard" });

    expect(defaultWorld.difficulty).toBe("standard");
    expect(standardWorld).toEqual(defaultWorld);

    const defaultRun = runWorldSimulation(PROFILES, {
      months: 12,
      seed: "difficulty-identity",
      playerCountryId: "COL",
    });
    const standardRun = runWorldSimulation(PROFILES, {
      months: 12,
      seed: "difficulty-identity",
      playerCountryId: "COL",
      difficulty: "standard",
    });

    expect(standardRun.finalState).toEqual(defaultRun.finalState);
    expect(standardRun.history).toEqual(defaultRun.history);
    expect(standardRun.lastReport).toEqual(defaultRun.lastReport);
  });

  it("es 100% determinista con la misma semilla en cualquier dificultad", () => {
    for (const difficulty of DIFFICULTY_LEVELS) {
      const a = runWorldSimulation(PROFILES, {
        months: 16,
        seed: 202604,
        difficulty,
        playerCountryId: "COL",
      });
      const b = runWorldSimulation(PROFILES, {
        months: 16,
        seed: 202604,
        difficulty,
        playerCountryId: "COL",
      });
      expect(a.finalState).toEqual(b.finalState);
      expect(a.history).toEqual(b.history);
    }
  });
});

describe("impacto en sistemas", () => {
  it("escala la amplitud de shocks estocásticos según shockSeverityMultiplier", () => {
    const easy = sampleGlobalStochastics(
      createRng("shock-seed"),
      ENGINE_CONFIG,
      DIFFICULTY_PRESETS.easy.shockSeverityMultiplier,
    );
    const standard = sampleGlobalStochastics(
      createRng("shock-seed"),
      ENGINE_CONFIG,
      DIFFICULTY_PRESETS.standard.shockSeverityMultiplier,
    );
    const hard = sampleGlobalStochastics(
      createRng("shock-seed"),
      ENGINE_CONFIG,
      DIFFICULTY_PRESETS.hard.shockSeverityMultiplier,
    );

    expect(Math.abs(easy.oilPriceDelta)).toBeLessThan(Math.abs(standard.oilPriceDelta));
    expect(Math.abs(hard.oilPriceDelta)).toBeGreaterThan(Math.abs(standard.oilPriceDelta));
    expect(Math.abs(easy.sectorGrowthDeltas.industry)).toBeLessThan(
      Math.abs(standard.sectorGrowthDeltas.industry),
    );
    expect(Math.abs(hard.sectorGrowthDeltas.industry)).toBeGreaterThan(
      Math.abs(standard.sectorGrowthDeltas.industry),
    );
  });

  it("escala shocks negativos de eventos históricos en easy y hard", () => {
    const catalog = WorldEventCatalogSchema.parse({
      description: "Catálogo sintético de prueba",
      events: [
        {
          id: "test_shock",
          date: "2022-01",
          title: "Choque externo de prueba",
          affectedCountries: ["COL", "USA"],
          suggestedEffects: {
            globalOilPriceMultiplier: 1.2,
            COL: {
              inflationShock: 0.02,
              governmentApprovalDelta: -4,
              bondYieldShock: 0.01,
              tariffAndSanctionPenalty: 0.2,
            },
          },
        },
      ],
    });

    const easyWorld = createInitialWorldState(PROFILES, {
      mode: "historical_2022",
      difficulty: "easy",
    });
    const stdWorld = createInitialWorldState(PROFILES, {
      mode: "historical_2022",
      difficulty: "standard",
    });
    const hardWorld = createInitialWorldState(PROFILES, {
      mode: "historical_2022",
      difficulty: "hard",
    });

    const easyRes = stepEvents(easyWorld, catalog, ENGINE_CONFIG);
    const stdRes = stepEvents(stdWorld, catalog, ENGINE_CONFIG);
    const hardRes = stepEvents(hardWorld, catalog, ENGINE_CONFIG);

    expect(easyRes.oilPriceShockMultiplier).toBeLessThan(stdRes.oilPriceShockMultiplier);
    expect(hardRes.oilPriceShockMultiplier).toBeGreaterThan(stdRes.oilPriceShockMultiplier);

    const easyCol = easyRes.world.countries.COL!;
    const stdCol = stdRes.world.countries.COL!;
    const hardCol = hardRes.world.countries.COL!;

    expect(easyCol.economy.inflationRate).toBeLessThan(stdCol.economy.inflationRate);
    expect(hardCol.economy.inflationRate).toBeGreaterThan(stdCol.economy.inflationRate);

    expect(easyCol.politics.governmentApproval).toBeGreaterThan(
      stdCol.politics.governmentApproval,
    );
    expect(hardCol.politics.governmentApproval).toBeLessThan(
      stdCol.politics.governmentApproval,
    );

    expect(easyCol.fiscal.bondYield10y).toBeLessThan(stdCol.fiscal.bondYield10y);
    expect(hardCol.fiscal.bondYield10y).toBeGreaterThan(stdCol.fiscal.bondYield10y);

    expect(easyRes.world.tradeFrictions.COL?.USA).toBeLessThan(
      stdRes.world.tradeFrictions.COL?.USA ?? 0,
    );
    expect(hardRes.world.tradeFrictions.COL?.USA).toBeGreaterThan(
      stdRes.world.tradeFrictions.COL?.USA ?? 0,
    );
  });

  it("escala exchangeRateShock positivo (depreciación) y no amplifica el negativo (apreciación)", () => {
    const depreciationCatalog = WorldEventCatalogSchema.parse({
      description: "Catálogo con depreciación",
      events: [
        {
          id: "test_fx_dep",
          date: "2022-01",
          title: "Depreciación cambiaria",
          affectedCountries: ["COL"],
          suggestedEffects: {
            COL: { exchangeRateShock: 10 },
          },
        },
      ],
    });
    const appreciationCatalog = WorldEventCatalogSchema.parse({
      description: "Catálogo con apreciación",
      events: [
        {
          id: "test_fx_app",
          date: "2022-01",
          title: "Apreciación cambiaria",
          affectedCountries: ["COL"],
          suggestedEffects: {
            COL: { exchangeRateShock: -10 },
          },
        },
      ],
    });

    const easyWorld = createInitialWorldState(PROFILES, {
      mode: "historical_2022",
      difficulty: "easy",
    });
    const stdWorld = createInitialWorldState(PROFILES, {
      mode: "historical_2022",
      difficulty: "standard",
    });
    const hardWorld = createInitialWorldState(PROFILES, {
      mode: "historical_2022",
      difficulty: "hard",
    });

    const depEasy = stepEvents(easyWorld, depreciationCatalog, ENGINE_CONFIG);
    const depStd = stepEvents(stdWorld, depreciationCatalog, ENGINE_CONFIG);
    const depHard = stepEvents(hardWorld, depreciationCatalog, ENGINE_CONFIG);

    expect(depEasy.world.countries.COL!.economy.exchangeRateIndex).toBeLessThan(
      depStd.world.countries.COL!.economy.exchangeRateIndex,
    );
    expect(depHard.world.countries.COL!.economy.exchangeRateIndex).toBeGreaterThan(
      depStd.world.countries.COL!.economy.exchangeRateIndex,
    );

    const appEasy = stepEvents(easyWorld, appreciationCatalog, ENGINE_CONFIG);
    const appStd = stepEvents(stdWorld, appreciationCatalog, ENGINE_CONFIG);
    const appHard = stepEvents(hardWorld, appreciationCatalog, ENGINE_CONFIG);

    expect(appHard.world.countries.COL!.economy.exchangeRateIndex).toBe(
      appStd.world.countries.COL!.economy.exchangeRateIndex,
    );
    expect(appEasy.world.countries.COL!.economy.exchangeRateIndex).toBe(
      appStd.world.countries.COL!.economy.exchangeRateIndex,
    );
  });

  it("modula la prima de riesgo soberano con fiscalToleranceBonus y trazabilidad", () => {
    const world = createInitialWorldState(PROFILES);
    const col = world.countries.COL!;
    const tradeInput = { tariffRevenueMonthly: 0.05 };

    const easy = stepFiscal(col, world.global, tradeInput, ENGINE_CONFIG, {
      fiscalToleranceBonus: DIFFICULTY_PRESETS.easy.fiscalToleranceBonus,
    });
    const standard = stepFiscal(col, world.global, tradeInput, ENGINE_CONFIG, {
      fiscalToleranceBonus: DIFFICULTY_PRESETS.standard.fiscalToleranceBonus,
    });
    const hard = stepFiscal(col, world.global, tradeInput, ENGINE_CONFIG, {
      fiscalToleranceBonus: DIFFICULTY_PRESETS.hard.fiscalToleranceBonus,
    });

    expect(easy.country.fiscal.bondYield10y).toBeLessThan(
      standard.country.fiscal.bondYield10y,
    );
    expect(hard.country.fiscal.bondYield10y).toBeGreaterThan(
      standard.country.fiscal.bondYield10y,
    );
    expect(
      standard.bondYield10yMetric.drivers.some((d) => d.id === "difficulty_fiscal_margin"),
    ).toBe(false);
    expect(
      hard.bondYield10yMetric.drivers.some((d) => d.id === "difficulty_fiscal_margin"),
    ).toBe(true);
  });

  it("modula la caída de aprobación ante presiones negativas sin afectar presiones positivas", () => {
    const world = createInitialWorldState(PROFILES);
    const col = world.countries.COL!;
    const negativeInputs = {
      taxChangeDelta: 0.03,
      monthlyGdpPerCapitaGrowth: -0.004,
      inflationRate: 0.12,
      unemploymentRate: 0.15,
    };

    const easy = stepPolitics(col, negativeInputs, ENGINE_CONFIG, {
      approvalDecayMultiplier: DIFFICULTY_PRESETS.easy.approvalDecayMultiplier,
    });
    const standard = stepPolitics(col, negativeInputs, ENGINE_CONFIG, {
      approvalDecayMultiplier: DIFFICULTY_PRESETS.standard.approvalDecayMultiplier,
    });
    const hard = stepPolitics(col, negativeInputs, ENGINE_CONFIG, {
      approvalDecayMultiplier: DIFFICULTY_PRESETS.hard.approvalDecayMultiplier,
    });

    expect(easy.country.politics.governmentApproval).toBeGreaterThan(
      standard.country.politics.governmentApproval,
    );
    expect(hard.country.politics.governmentApproval).toBeLessThan(
      standard.country.politics.governmentApproval,
    );
  });
});

describe("invariantes bajo los 3 niveles de dificultad", () => {
  it.each<DifficultyLevel>(["easy", "standard", "hard"])(
    "mantiene finitud, cotas [0, 100] y conservación comercial en 48 semanas (%s)",
    (difficulty) => {
      const result = runWorldSimulation(PROFILES, {
        months: 48,
        seed: "world-invariants-difficulty",
        difficulty,
        playerCountryId: "COL",
      });

      assertFiniteTree(result.finalState);

      let totalExports = 0;
      let totalImports = 0;
      for (const id of result.finalState.countryOrder) {
        const country = result.finalState.countries[id]!;
        totalExports += country.trade.exportsBillionsUsd;
        totalImports += country.trade.importsBillionsUsd;

        expect(country.investmentClimate).toBeGreaterThanOrEqual(0);
        expect(country.investmentClimate).toBeLessThanOrEqual(100);
        expect(country.politics.governmentApproval).toBeGreaterThanOrEqual(0);
        expect(country.politics.governmentApproval).toBeLessThanOrEqual(100);
        expect(country.politics.socialStability).toBeGreaterThanOrEqual(0);
        expect(country.politics.socialStability).toBeLessThanOrEqual(100);
        expect(country.infrastructure.energy).toBeGreaterThanOrEqual(0);
        expect(country.infrastructure.energy).toBeLessThanOrEqual(100);
        expect(country.infrastructure.transport).toBeGreaterThanOrEqual(0);
        expect(country.infrastructure.transport).toBeLessThanOrEqual(100);
        expect(country.infrastructure.telecom).toBeGreaterThanOrEqual(0);
        expect(country.infrastructure.telecom).toBeLessThanOrEqual(100);
      }

      expect(Math.abs(totalExports - totalImports)).toBeLessThan(1e-6);
    },
  );
});
