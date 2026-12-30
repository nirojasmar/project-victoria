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
import RDM from "../../data/countries/RDM.json";
import RUS from "../../data/countries/RUS.json";
import SAU from "../../data/countries/SAU.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { DiscretePoliciesState } from "../src/schema/discretePolicies";
import type { MegaprojectId, RegionRuntimeState, RegionTrait } from "../src/schema/regions";
import { MegaprojectInstanceSchema } from "../src/schema/regions";
import { PoliticsV2StateSchema, type EnactedLaws } from "../src/schema/reforms";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import type { CountryId, WorldState } from "../src/schema/worldState";
import {
  decideAiPolicies,
  decideDiscreteAiPolicies,
} from "../src/systems/ai";
import { createInitialDiscretePolicies } from "../src/systems/discretePolicies";
import { applyPolicies, POLICY_LIMITS } from "../src/systems/policies";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const world = createInitialWorldState(profiles);

const getCountry = (state: WorldState, id: CountryId): CountryRuntimeState => {
  const country = state.countries[id];
  if (country === undefined) throw new Error(`País ausente: ${id}`);
  return country;
};

const withCountry = (
  state: WorldState,
  id: CountryId,
  patch: (country: CountryRuntimeState) => CountryRuntimeState,
): WorldState => ({
  ...state,
  countries: { ...state.countries, [id]: patch(getCountry(state, id)) },
});

const atTick = (state: WorldState, tick: number): WorldState => ({ ...state, tick });

describe("decideAiPolicies — regla monetaria", () => {
  it("sube la tasa de ARG en pasos de emergencia hasta terreno real positivo", () => {
    let state = withCountry(world, "ARG", (country) => ({
      ...country,
      economy: { ...country.economy, inflationRate: 0.48, centralBankRate: 0.35 },
    }));
    let rate = getCountry(state, "ARG").economy.centralBankRate;
    const inflation = getCountry(state, "ARG").economy.inflationRate;

    expect(inflation).toBeGreaterThan(ENGINE_CONFIG.ai.emergencyInflationThreshold);
    expect(rate - inflation).toBeLessThan(0);

    let steps = 0;
    while (rate - inflation <= 0 && steps < 20) {
      const result = decideAiPolicies(state, "ARG");
      expect(result.applied).toBe(true);
      const next = result.decisions.centralBankRate;
      expect(next).toBeDefined();
      // Emergencia: step cap ampliado, no un salto directo al objetivo.
      expect(next! - rate).toBeCloseTo(ENGINE_CONFIG.ai.maxRateStepEmergency, 10);
      rate = next!;

      state = {
        ...atTick(state, state.tick + ENGINE_CONFIG.ai.emergencyIntervalTicks),
        aiMemory: {
          ...state.aiMemory,
          ARG: { lastActionTick: state.tick, lastReasons: result.reasons },
        },
        countries: {
          ...state.countries,
          ARG: {
            ...getCountry(state, "ARG"),
            economy: { ...getCountry(state, "ARG").economy, centralBankRate: rate },
          },
        },
      };
      steps += 1;
    }

    expect(steps).toBeGreaterThan(1);
    expect(rate).toBeGreaterThan(inflation);
  });

  it("mueve la tasa hacia la regla de Taylor en revisión ordinaria", () => {
    const result = decideAiPolicies(atTick(world, 10), "CHN");
    const country = getCountry(world, "CHN");
    const next = result.decisions.centralBankRate;
    expect(next).toBeDefined();

    const ai = ENGINE_CONFIG.ai;
    const inflation = country.economy.inflationRate;
    const unemploymentGap = Math.max(
      0,
      country.economy.unemploymentRate - ai.neutralUnemploymentRate,
    );
    const taylorTarget =
      ai.neutralRealRate +
      inflation +
      ai.taylorInflationWeight * (inflation - ai.inflationTarget) -
      ai.taylorUnemploymentWeight * unemploymentGap;

    const current = country.economy.centralBankRate;
    // El signo del ajuste apunta al objetivo de Taylor.
    expect(Math.sign(next! - current)).toBe(Math.sign(taylorTarget - current));
    expect(Math.abs(next! - current)).toBeLessThanOrEqual(
      ENGINE_CONFIG.ai.maxRateStepPerReview + 1e-12,
    );
  });
});

describe("decideAiPolicies — infraestructura", () => {
  it("aumenta el gasto en infraestructura ante cuello de botella con déficit moderado", () => {
    const state = withCountry(atTick(world, 10), "CHN", (country) => ({
      ...country,
      infrastructure: { ...country.infrastructure, transport: 40 },
      lastFiscalBalanceBillions: -0.5,
    }));

    const result = decideAiPolicies(state, "CHN");

    expect(result.applied).toBe(true);
    expect(result.decisions.budgetPctGdp?.infrastructure).toBeCloseTo(
      getCountry(state, "CHN").fiscal.budgetPctGdp.infrastructure +
        ENGINE_CONFIG.ai.infrastructureBudgetStep,
      10,
    );
    expect(result.reasons.some((reason) => reason.includes("infraestructura"))).toBe(true);
  });

  it("no aumenta infraestructura si el déficit no está controlado", () => {
    const state = withCountry(atTick(world, 1), "CHN", (country) => ({
      ...country,
      infrastructure: { ...country.infrastructure, energy: 40 },
      lastFiscalBalanceBillions: -600,
    }));

    const result = decideAiPolicies(state, "CHN");
    expect(result.decisions.budgetPctGdp?.infrastructure).toBeUndefined();
  });
});

describe("decideAiPolicies — países no jugables e inexistentes", () => {
  it("RDM nunca recibe decisiones de IA", () => {
    expect(decideAiPolicies(world, "RDM")).toEqual({
      applied: false,
      decisions: {},
      reasons: [],
    });
  });

  it("un país inexistente devuelve una decisión vacía sin lanzar", () => {
    expect(decideAiPolicies(world, "XXX")).toEqual({
      applied: false,
      decisions: {},
      reasons: [],
    });
  });
});

describe("decideAiPolicies — regla fiscal", () => {
  it("consolida con deuda alta y evita impuestos directos si la informalidad es alta", () => {
    const state = withCountry(atTick(world, 9), "COL", (country) => ({
      ...country,
      fiscal: { ...country.fiscal, debtToGdpRatio: 1.2 },
    }));
    const before = getCountry(state, "COL");

    const result = decideAiPolicies(state, "COL");

    expect(result.applied).toBe(true);
    expect(result.decisions.taxRates?.consumption).toBeCloseTo(
      before.fiscal.taxRates.consumption + ENGINE_CONFIG.ai.taxHikeStep,
      10,
    );
    expect(result.decisions.taxRates?.income).toBeUndefined();
    expect(result.decisions.budgetPctGdp?.adminAndJustice).toBeCloseTo(
      before.fiscal.budgetPctGdp.adminAndJustice -
        ENGINE_CONFIG.ai.nonPriorityBudgetCutStep,
      10,
    );
  });

  it("consolida con impuesto directo cuando la informalidad es baja", () => {
    const state = withCountry(atTick(world, 7), "ESP", (country) => ({
      ...country,
      fiscal: { ...country.fiscal, debtToGdpRatio: 1.15 },
    }));
    const before = getCountry(state, "ESP");

    const result = decideAiPolicies(state, "ESP");

    expect(before.fiscal.debtToGdpRatio).toBeGreaterThan(
      ENGINE_CONFIG.ai.solvencyDebtThreshold,
    );
    expect(result.decisions.taxRates?.income).toBeCloseTo(
      before.fiscal.taxRates.income + ENGINE_CONFIG.ai.taxHikeStep,
      10,
    );
    expect(result.decisions.taxRates?.consumption).toBeUndefined();
  });

  it("aplica estímulo corporativo con deuda baja y recesión", () => {
    const state = withCountry(atTick(world, 2), "RUS", (country) => ({
      ...country,
      fiscal: { ...country.fiscal, debtToGdpRatio: 0.2 },
      lastMonthlyGdpGrowth: -0.01,
    }));
    const before = getCountry(state, "RUS");

    const result = decideAiPolicies(state, "RUS");

    expect(before.fiscal.debtToGdpRatio).toBeLessThan(
      ENGINE_CONFIG.ai.stimulusDebtThreshold,
    );
    expect(result.decisions.taxRates?.corporate).toBeCloseTo(
      before.fiscal.taxRates.corporate - ENGINE_CONFIG.ai.stimulusCorporateTaxCutStep,
      10,
    );
    expect(result.reasons.some((reason) => reason.includes("estímulo"))).toBe(true);
  });
});

describe("decideAiPolicies — regla comercial", () => {
  it("sube aranceles ante déficit comercial crónico y arancel bajo", () => {
    const state = withCountry(atTick(world, 10), "CHN", (country) => ({
      ...country,
      trade: { ...country.trade, avgTariffRate: 0.02 },
      lastTradeBalanceBillions: -50,
    }));
    const before = getCountry(state, "CHN");

    const result = decideAiPolicies(state, "CHN");

    expect(before.trade.avgTariffRate).toBeLessThan(ENGINE_CONFIG.ai.lowTariffThreshold);
    expect(result.decisions.avgTariffRate).toBeCloseTo(
      before.trade.avgTariffRate + ENGINE_CONFIG.ai.tariffStep,
      10,
    );
    expect(result.reasons.some((reason) => reason.includes("arancel"))).toBe(true);
  });

  it("no sube aranceles con déficit comercial si la inflación es alta", () => {
    const state = withCountry(atTick(world, 1), "CHN", (country) => ({
      ...country,
      economy: { ...country.economy, inflationRate: 0.25 },
      trade: { ...country.trade, avgTariffRate: 0.02 },
      lastTradeBalanceBillions: -50,
    }));

    const result = decideAiPolicies(state, "CHN");
    expect(result.decisions.avgTariffRate).toBeUndefined();
  });

  it("sube aranceles con déficit comercial si la inflación está contenida", () => {
    const state = withCountry(atTick(world, 10), "CHN", (country) => ({
      ...country,
      economy: { ...country.economy, inflationRate: 0.08 },
      trade: { ...country.trade, avgTariffRate: 0.02 },
      lastTradeBalanceBillions: -50,
    }));

    const result = decideAiPolicies(state, "CHN");
    expect(result.decisions.avgTariffRate).toBeCloseTo(
      0.02 + ENGINE_CONFIG.ai.tariffStep,
      10,
    );
  });

  it("reduce aranceles altos cuando la inflación es alta", () => {
    const state = withCountry(world, "BRA", (country) => ({
      ...country,
      economy: { ...country.economy, inflationRate: 0.25 },
      trade: { ...country.trade, avgTariffRate: 0.15 },
    }));
    const before = getCountry(state, "BRA");

    const result = decideAiPolicies(state, "BRA");

    expect(result.decisions.avgTariffRate).toBeCloseTo(
      before.trade.avgTariffRate - ENGINE_CONFIG.ai.tariffCutStep,
      10,
    );
    expect(result.reasons.some((reason) => reason.includes("precios"))).toBe(true);
  });
});

describe("decideAiPolicies — cadencia", () => {
  it("escalona la revisión por índice en countryOrder", () => {
    // CHN ocupa el índice 2: actúa cuando (tick + 2) % 12 === 0.
    expect(decideAiPolicies(atTick(world, 0), "CHN")).toEqual({
      applied: false,
      decisions: {},
      reasons: [],
    });
    expect(decideAiPolicies(atTick(world, 10), "CHN").applied).toBe(true);
  });

  it("respeta el cooldown de lastActionTick", () => {
    const state: WorldState = {
      ...atTick(world, 10),
      aiMemory: {
        ...world.aiMemory,
        CHN: { lastActionTick: 0, lastReasons: [] },
      },
    };
    expect(decideAiPolicies(state, "CHN")).toEqual({
      applied: false,
      decisions: {},
      reasons: [],
    });
  });

  it("la emergencia habilita revisión cada 4 semanas sin esperar el escalonado", () => {
    // ARG (índice 0) no toca revisión escalonada en el tick 4, pero está en
    // emergencia por inflación y ya pasaron 4 semanas desde la última acción.
    const emergencyWorld = withCountry(world, "ARG", (country) => ({
      ...country,
      economy: { ...country.economy, inflationRate: 0.48, centralBankRate: 0.35 },
    }));
    const tooSoon: WorldState = {
      ...atTick(emergencyWorld, 1),
      aiMemory: {
        ...emergencyWorld.aiMemory,
        ARG: { lastActionTick: 0, lastReasons: [] },
      },
    };
    expect(decideAiPolicies(tooSoon, "ARG").applied).toBe(false);

    const state: WorldState = {
      ...atTick(emergencyWorld, 4),
      aiMemory: {
        ...emergencyWorld.aiMemory,
        ARG: { lastActionTick: 0, lastReasons: [] },
      },
    };
    expect(decideAiPolicies(state, "ARG").applied).toBe(true);
  });
});

describe("decideAiPolicies — recorte presupuestario acotado", () => {
  it("no deja la suma bajo budgetTotalMin ni la partida bajo su piso", () => {
    const state = withCountry(atTick(world, 9), "COL", (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        debtToGdpRatio: 1.2,
        budgetPctGdp: {
          infrastructure: 0.01,
          education: 0.01,
          healthAndSocial: 0.005,
          researchAndDev: 0.002,
          defense: 0.003,
          adminAndJustice: 0.022,
        },
      },
    }));

    const result = decideAiPolicies(state, "COL");
    const current = getCountry(state, "COL").fiscal.budgetPctGdp;
    const next = { ...current, ...result.decisions.budgetPctGdp };
    const total = Object.values(next).reduce((sum, value) => sum + value, 0);

    expect(result.decisions.budgetPctGdp?.adminAndJustice).toBeCloseTo(0.02, 10);
    expect(next.adminAndJustice).toBeGreaterThanOrEqual(
      ENGINE_CONFIG.ai.minNonPriorityBudgetPctGdp - 1e-12,
    );
    expect(total).toBeGreaterThanOrEqual(POLICY_LIMITS.budgetTotalMin - 1e-12);
  });

  it("no recorta gasto si la partida ya está en su piso", () => {
    const state = withCountry(world, "COL", (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        debtToGdpRatio: 1.2,
        budgetPctGdp: { ...country.fiscal.budgetPctGdp, adminAndJustice: 0.015 },
      },
    }));

    const result = decideAiPolicies(state, "COL");
    expect(result.decisions.budgetPctGdp).toBeUndefined();
  });
});

describe("decideAiPolicies — causas fiscales y techos", () => {
  it("consolida por déficit y bono altos sin deuda elevada y lo explica", () => {
    const state = withCountry(atTick(world, 2), "BRA", (country) => ({
      ...country,
      fiscal: { ...country.fiscal, bondYield10y: 0.13 },
      lastFiscalBalanceBillions: -10,
    }));
    const result = decideAiPolicies(state, "BRA");

    expect(getCountry(state, "BRA").fiscal.debtToGdpRatio).toBeLessThanOrEqual(
      ENGINE_CONFIG.ai.solvencyDebtThreshold,
    );
    expect(result.applied).toBe(true);
    expect(result.reasons.some((reason) => reason.includes("financiamiento"))).toBe(
      true,
    );
    expect(result.reasons.some((reason) => reason.includes("Deuda elevada"))).toBe(
      false,
    );
  });

  it("respeta el techo de impuestos en consolidación", () => {
    const state = withCountry(atTick(world, 7), "ESP", (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        debtToGdpRatio: 1.15,
        taxRates: { ...country.fiscal.taxRates, income: 0.348 },
      },
    }));
    const result = decideAiPolicies(state, "ESP");

    expect(result.decisions.taxRates?.income).toBeCloseTo(
      ENGINE_CONFIG.ai.maxConsolidationTaxRate,
      10,
    );
    expect(result.decisions.taxRates?.income).toBeLessThanOrEqual(
      POLICY_LIMITS.taxRateMax,
    );
  });

  it("no sube la tasa si ya supera el techo y describe solo el gasto recortado", () => {
    const state = withCountry(atTick(world, 7), "ESP", (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        debtToGdpRatio: 1.15,
        taxRates: { ...country.fiscal.taxRates, income: 0.4 },
      },
    }));
    const result = decideAiPolicies(state, "ESP");

    expect(result.decisions.taxRates).toBeUndefined();
    expect(result.reasons.some((reason) => reason.includes("recorta gasto"))).toBe(
      true,
    );
    expect(result.reasons.some((reason) => reason.includes("impuesto"))).toBe(false);
  });

  it("describe solo el impuesto cuando no hay margen para recortar gasto", () => {
    const state = withCountry(atTick(world, 7), "ESP", (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        debtToGdpRatio: 1.15,
        budgetPctGdp: { ...country.fiscal.budgetPctGdp, adminAndJustice: 0.01 },
      },
    }));
    const result = decideAiPolicies(state, "ESP");

    expect(result.decisions.taxRates?.income).toBeDefined();
    expect(result.decisions.budgetPctGdp).toBeUndefined();
    expect(result.reasons.some((reason) => reason.includes("impuesto"))).toBe(true);
    expect(result.reasons.some((reason) => reason.includes("recorta gasto"))).toBe(
      false,
    );
  });

  it("respeta el piso del impuesto corporativo en estímulo", () => {
    const state = withCountry(atTick(world, 2), "RUS", (country) => ({
      ...country,
      lastMonthlyGdpGrowth: -0.01,
      fiscal: {
        ...country.fiscal,
        debtToGdpRatio: 0.2,
        taxRates: { ...country.fiscal.taxRates, corporate: 0.105 },
      },
    }));
    const result = decideAiPolicies(state, "RUS");

    expect(result.decisions.taxRates?.corporate).toBeCloseTo(
      ENGINE_CONFIG.ai.minStimulusCorporateTaxRate,
      10,
    );
  });

  it("no recorta el corporativo si ya está en el piso", () => {
    const state = withCountry(atTick(world, 2), "RUS", (country) => ({
      ...country,
      lastMonthlyGdpGrowth: -0.01,
      fiscal: {
        ...country.fiscal,
        debtToGdpRatio: 0.2,
        taxRates: { ...country.fiscal.taxRates, corporate: 0.08 },
      },
    }));
    const result = decideAiPolicies(state, "RUS");
    expect(result.decisions.taxRates).toBeUndefined();
  });

  it("estimula por desempleo alto sin recesión y no menciona recesión", () => {
    const state = withCountry(atTick(world, 2), "RUS", (country) => ({
      ...country,
      lastMonthlyGdpGrowth: 0.01,
      fiscal: { ...country.fiscal, debtToGdpRatio: 0.2 },
      economy: { ...country.economy, unemploymentRate: 0.2 },
    }));
    const result = decideAiPolicies(state, "RUS");

    expect(result.decisions.taxRates?.corporate).toBeDefined();
    expect(result.reasons.some((reason) => reason.includes("desempleo"))).toBe(true);
    expect(result.reasons.some((reason) => reason.includes("recesión"))).toBe(false);
  });
});

describe("decideAiPolicies — emergencias", () => {
  it("actúa fuera de cadencia por déficit anualizado mayor al 8 %", () => {
    const state = withCountry(world, "CHN", (country) => ({
      ...country,
      lastFiscalBalanceBillions: -200,
    }));
    expect(decideAiPolicies(state, "CHN").applied).toBe(true);
  });

  it("actúa fuera de cadencia por reservas críticas bajo 2 meses", () => {
    const state = withCountry(world, "BRA", (country) => ({
      ...country,
      trade: { ...country.trade, importsBillionsUsd: 1200 },
      fiscal: { ...country.fiscal, reservesBillionsUsd: 10 },
    }));
    expect(decideAiPolicies(state, "BRA").applied).toBe(true);
  });

  it("un emisor de divisa de reserva no entra en emergencia por reservas bajas", () => {
    const base = withCountry(atTick(world, 1), "USA", (country) => ({
      ...country,
      trade: { ...country.trade, importsBillionsUsd: 1200 },
      fiscal: { ...country.fiscal, reservesBillionsUsd: 10 },
    }));

    expect(getCountry(base, "USA").fiscal.isReserveCurrency).toBe(true);
    expect(decideAiPolicies(base, "USA")).toEqual({
      applied: false,
      decisions: {},
      reasons: [],
    });

    const nonReserve = withCountry(base, "USA", (country) => ({
      ...country,
      fiscal: { ...country.fiscal, isReserveCurrency: false },
    }));
    expect(decideAiPolicies(nonReserve, "USA").applied).toBe(true);
  });
});

describe("decideAiPolicies — razones fieles", () => {
  const chnState = (patch: {
    energy?: number;
    transport?: number;
  }): WorldState =>
    withCountry(atTick(world, 10), "CHN", (country) => ({
      ...country,
      infrastructure: {
        ...country.infrastructure,
        ...(patch.energy === undefined ? {} : { energy: patch.energy }),
        ...(patch.transport === undefined
          ? {}
          : { transport: patch.transport }),
      },
      lastFiscalBalanceBillions: -0.5,
    }));

  it("distingue cuello de botella energético", () => {
    const result = decideAiPolicies(chnState({ energy: 40 }), "CHN");
    expect(result.reasons.some((reason) => reason.includes("energético"))).toBe(
      true,
    );
    expect(result.reasons.some((reason) => reason.includes("logístico"))).toBe(
      false,
    );
  });

  it("distingue cuello de botella logístico", () => {
    const result = decideAiPolicies(chnState({ transport: 40 }), "CHN");
    expect(result.reasons.some((reason) => reason.includes("logístico"))).toBe(
      true,
    );
    expect(result.reasons.some((reason) => reason.includes("energético"))).toBe(
      false,
    );
  });

  it("menciona ambos cuellos de botella sin perder infraestructura", () => {
    const result = decideAiPolicies(chnState({ energy: 40, transport: 40 }), "CHN");
    const reason = result.reasons.find((entry) =>
      entry.includes("infraestructura"),
    );
    expect(reason).toBeDefined();
    expect(reason).toContain("energético");
    expect(reason).toContain("logístico");
  });

  it("baja la tasa con inflación baja y desempleo bajo sin decir desempleo alto", () => {
    const state = atTick(world, 5);
    const current = getCountry(state, "JPN").economy.centralBankRate;
    const result = decideAiPolicies(state, "JPN");

    expect(getCountry(state, "JPN").economy.unemploymentRate).toBeLessThan(
      ENGINE_CONFIG.ai.neutralUnemploymentRate,
    );
    expect(getCountry(state, "JPN").economy.inflationRate).toBeLessThan(
      ENGINE_CONFIG.ai.inflationTarget,
    );
    expect(result.decisions.centralBankRate).toBeDefined();
    expect(result.decisions.centralBankRate!).toBeLessThan(current);
    expect(result.reasons.some((reason) => reason.includes("Desempleo alto"))).toBe(
      false,
    );
    expect(
      result.reasons.some((reason) => reason.includes("holgura monetaria")),
    ).toBe(true);
  });
});

describe("decideAiPolicies — integración con applyPolicies", () => {
  it("aplicar las decisiones de la IA no reescala ni recorta el presupuesto", () => {
    for (let tick = 0; tick < 3; tick += 1) {
      const state = atTick(world, tick);
      for (const id of state.countryOrder) {
        const country = getCountry(state, id);
        if (!country.playable) continue;

        const result = decideAiPolicies(state, id);
        if (!result.applied) continue;

        const expectedBudget = {
          ...country.fiscal.budgetPctGdp,
          ...result.decisions.budgetPctGdp,
        };
        const expectedTotal = Object.values(expectedBudget).reduce(
          (sum, value) => sum + value,
          0,
        );
        expect(expectedTotal).toBeGreaterThanOrEqual(
          POLICY_LIMITS.budgetTotalMin - 1e-12,
        );
        expect(expectedTotal).toBeLessThanOrEqual(
          POLICY_LIMITS.budgetTotalMax + 1e-12,
        );

        const applied = applyPolicies(country, result.decisions);
        for (const key of Object.keys(expectedBudget) as Array<
          keyof typeof expectedBudget
        >) {
          expect(applied.country.fiscal.budgetPctGdp[key]).toBeCloseTo(
            expectedBudget[key],
            12,
          );
        }
      }
    }
  });
});

describe("decideAiPolicies — garantías del motor", () => {
  it("respeta POLICY_LIMITS y no muta el mundo", () => {
    const snapshot = structuredClone(world);
    const result = decideAiPolicies(world, "ARG");

    expect(world).toEqual(snapshot);

    const rate = result.decisions.centralBankRate;
    if (rate !== undefined) {
      expect(rate).toBeGreaterThanOrEqual(POLICY_LIMITS.centralBankRateMin);
      expect(rate).toBeLessThanOrEqual(POLICY_LIMITS.centralBankRateMax);
    }
    const tariff = result.decisions.avgTariffRate;
    if (tariff !== undefined) {
      expect(tariff).toBeGreaterThanOrEqual(POLICY_LIMITS.tariffRateMin);
      expect(tariff).toBeLessThanOrEqual(POLICY_LIMITS.tariffRateMax);
    }
    for (const value of Object.values(result.decisions.taxRates ?? {})) {
      expect(value).toBeGreaterThanOrEqual(POLICY_LIMITS.taxRateMin);
      expect(value).toBeLessThanOrEqual(POLICY_LIMITS.taxRateMax);
    }
  });

  it("no deja que la suma de gasto supere budgetTotalMax al invertir en infraestructura", () => {
    const state = withCountry(atTick(world, 10), "CHN", (country) => ({
      ...country,
      infrastructure: { ...country.infrastructure, energy: 40 },
      fiscal: {
        ...country.fiscal,
        budgetPctGdp: {
          ...country.fiscal.budgetPctGdp,
          adminAndJustice: 0.16,
          defense: 0.16,
          education: 0.16,
          healthAndSocial: 0.16,
          researchAndDev: 0.159,
          infrastructure: 0.05,
        },
      },
    }));

    const result = decideAiPolicies(state, "CHN");
    expect(result.decisions.budgetPctGdp?.infrastructure).toBeCloseTo(0.051, 10);
    const nextBudget = {
      ...getCountry(state, "CHN").fiscal.budgetPctGdp,
      ...result.decisions.budgetPctGdp,
    };
    const total = Object.values(nextBudget).reduce((sum, value) => sum + value, 0);
    expect(total).toBeLessThanOrEqual(POLICY_LIMITS.budgetTotalMax + 1e-12);
  });

  it("es determinista: la misma entrada produce la misma salida", () => {
    const first = decideAiPolicies(world, "ARG");
    const second = decideAiPolicies(world, "ARG");
    expect(second).toEqual(first);
    expect(decideAiPolicies(world, "RDM")).toEqual(decideAiPolicies(world, "RDM"));
  });

  it("funciona sobre los 13 países reales y los no jugables quedan vacíos", () => {
    for (const id of world.countryOrder) {
      const country = getCountry(world, id);
      const result = decideAiPolicies(atTick(world, 1), id);

      if (!country.playable) {
        expect(result).toEqual({ applied: false, decisions: {}, reasons: [] });
        continue;
      }

      expect(typeof result.applied).toBe("boolean");
      for (const value of [
        result.decisions.centralBankRate,
        result.decisions.avgTariffRate,
        ...Object.values(result.decisions.taxRates ?? {}),
        ...Object.values(result.decisions.budgetPctGdp ?? {}),
      ]) {
        if (value !== undefined) expect(Number.isFinite(value)).toBe(true);
      }
      if (result.applied) expect(result.reasons.length).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// IA sobre palancas discretas (Capa 1)
// ---------------------------------------------------------------------------

const profileById = new Map(profiles.map((profile) => [profile.id, profile]));

const FALLBACK_LAWS: EnactedLaws = {
  tax_structure: "tax_mixed_balanced",
  labor_regime: "labor_standard_protection",
  monetary_institution: "monetary_executive_subordinated",
  energy_doctrine: "energy_mixed_transition",
  security_rule_of_law: "security_rights_based",
  market_framework: "market_mixed_economy",
};

interface AttachDiscreteOptions {
  discrete?: Partial<DiscretePoliciesState>;
  budgetLevels?: Partial<DiscretePoliciesState["budgetLevels"]>;
  regions?: RegionRuntimeState[];
}

const attachDiscrete = (
  state: WorldState,
  id: CountryId,
  options: AttachDiscreteOptions = {},
): WorldState => {
  const profile = profileById.get(id);
  if (profile === undefined) throw new Error(`Perfil ausente: ${id}`);
  const country = getCountry(state, id);
  const initial = createInitialDiscretePolicies(profile);
  const discrete: DiscretePoliciesState = {
    ...initial,
    ...options.discrete,
    budgetLevels: {
      ...initial.budgetLevels,
      ...options.discrete?.budgetLevels,
      ...options.budgetLevels,
    },
    cooldowns: { ...initial.cooldowns, ...options.discrete?.cooldowns },
  };
  const regions: RegionRuntimeState[] =
    options.regions ??
    (profile.regions ?? []).map((region) => ({
      ...region,
      countryId: id,
      tierProgressWeeks: 0,
      megaprojects: region.megaprojects.map((project) => ({ ...project })),
    }));
  const politicsV2 = PoliticsV2StateSchema.parse({
    regimeType: profile.regimeType,
    parties: profile.parties ?? [],
    enactedLaws: profile.initialEnactedLaws ?? FALLBACK_LAWS,
    weeksUntilElection: 96,
  });
  const nextCountry: CountryRuntimeState = {
    ...country,
    regions,
    discretePolicies: discrete,
    politicsV2,
  };
  return {
    ...state,
    discretePolicies: { ...state.discretePolicies, [id]: discrete },
    countries: { ...state.countries, [id]: nextCountry },
  };
};

const getDiscreteState = (
  state: WorldState,
  id: CountryId,
): DiscretePoliciesState => {
  const discrete = state.discretePolicies?.[id] ?? getCountry(state, id).discretePolicies;
  if (discrete === undefined) throw new Error(`Estado discreto ausente: ${id}`);
  return discrete;
};

const setDiscreteState = (
  state: WorldState,
  id: CountryId,
  nextDiscrete: DiscretePoliciesState,
): WorldState => ({
  ...state,
  discretePolicies: { ...state.discretePolicies, [id]: nextDiscrete },
  countries: {
    ...state.countries,
    [id]: {
      ...getCountry(state, id),
      discretePolicies: nextDiscrete,
    },
  },
});

interface MacroPatch {
  debt?: number;
  fiscalBalanceShare?: number;
  tradeDeficitShare?: number;
  inflation?: number;
  unemployment?: number;
  growth?: number;
  reservesMonths?: number;
}

const withMacro = (
  state: WorldState,
  id: CountryId,
  patch: MacroPatch,
): WorldState =>
  withCountry(state, id, (country) => {
    const gdp = country.economy.gdpBillionsUsd;
    const ticksPerYear = ENGINE_CONFIG.time.ticksPerYear;
    const monthlyImports = country.trade.importsBillionsUsd / ENGINE_CONFIG.time.monthsPerYear;
    return {
      ...country,
      economy: {
        ...country.economy,
        ...(patch.inflation !== undefined ? { inflationRate: patch.inflation } : {}),
        ...(patch.unemployment !== undefined
          ? { unemploymentRate: patch.unemployment }
          : {}),
      },
      fiscal: {
        ...country.fiscal,
        ...(patch.debt !== undefined ? { debtToGdpRatio: patch.debt } : {}),
        ...(patch.reservesMonths !== undefined
          ? {
              reservesBillionsUsd: patch.reservesMonths * monthlyImports,
              isReserveCurrency: false,
            }
          : {}),
      },
      ...(patch.fiscalBalanceShare !== undefined
        ? { lastFiscalBalanceBillions: (gdp * patch.fiscalBalanceShare) / ticksPerYear }
        : {}),
      ...(patch.tradeDeficitShare !== undefined
        ? { lastTradeBalanceBillions: (-gdp * patch.tradeDeficitShare) / ticksPerYear }
        : {}),
      ...(patch.growth !== undefined ? { lastMonthlyGdpGrowth: patch.growth } : {}),
    };
  });

const activateDebtCrisis = (state: WorldState, id: CountryId): WorldState =>
  withCountry(state, id, (country) => ({
    ...country,
    crises: {
      ...country.crises,
      debt: { ...country.crises.debt, status: "active" },
    },
  }));

// Métricas dentro de las bandas muertas: no deben disparar ningún cambio.
const DEADBAND: MacroPatch = {
  debt: 0.7,
  fiscalBalanceShare: 0.015,
  tradeDeficitShare: 0.02,
  inflation: 0.035,
  unemployment: 0.09,
  growth: 0.01,
  reservesMonths: 8,
};

const makeRegion = (
  id: string,
  name: string,
  traits: RegionTrait[],
  overrides: Partial<RegionRuntimeState> = {},
): RegionRuntimeState => ({
  id,
  name,
  countryId: "CHN",
  isCapital: false,
  coordinates: [0, 0],
  populationWeight: 1,
  traits,
  tier: 2,
  privateDevelopment: 50,
  regionalOrder: 50,
  megaprojects: [],
  tierProgressWeeks: 0,
  ...overrides,
});

const makeMegaproject = (
  definitionId: MegaprojectId,
  regionId: string,
  options: { instanceId?: string; phase?: "phase_1_licensing" | "phase_2_construction" | "phase_3_commissioning" | "completed" } = {},
) =>
  MegaprojectInstanceSchema.parse({
    instanceId: options.instanceId ?? `${definitionId}-${regionId}`,
    definitionId,
    regionId,
    variant: "standard",
    phase: options.phase ?? "phase_1_licensing",
    progressPct: 0,
    weeksElapsed: 0,
    totalWeeks: 52,
    costOverrunMultiplier: 1,
    startedTick: 0,
    hasIdealTraitBonus: false,
  });

const discreteWorldChn = (macro: MacroPatch = DEADBAND, options: AttachDiscreteOptions = {}) =>
  withMacro(attachDiscrete(atTick(world, 0), "CHN", options), "CHN", macro);

describe("decideDiscreteAiPolicies — transiciones discretas y razones", () => {
  it("sube la carga tributaria ante deuda alta con razón legible en español", () => {
    const state = discreteWorldChn(
      { ...DEADBAND, debt: 0.9, fiscalBalanceShare: -0.03 },
      { discrete: { taxLevel: "standard" } },
    );
    const result = decideDiscreteAiPolicies(state, "CHN");
    expect(result.applied).toBe(true);
    expect(result.patch.taxLevel).toBe("high");
    expect(result.nextDiscretePolicies.taxLevel).toBe("high");
    expect(result.reasons.some((reason) => /carga tributaria/i.test(reason))).toBe(true);
  });

  it("baja la carga tributaria solo con cuentas sanas y estímulo justificado", () => {
    const state = discreteWorldChn(
      {
        ...DEADBAND,
        debt: 0.4,
        fiscalBalanceShare: -0.01,
        growth: -0.02,
      },
      { discrete: { taxLevel: "high" } },
    );
    const result = decideDiscreteAiPolicies(state, "CHN");
    expect(result.patch.taxLevel).toBe("standard");
    expect(result.reasons.some((reason) => /baja la carga tributaria/i.test(reason))).toBe(true);
  });

  it("endurece la postura monetaria con inflación alta y la relaja con desempleo alto", () => {
    const tightWorld = discreteWorldChn(
      { ...DEADBAND, inflation: 0.08, unemployment: 0.05 },
      { discrete: { monetaryStance: "neutral" } },
    );
    const tight = decideDiscreteAiPolicies(tightWorld, "CHN");
    expect(tight.patch.monetaryStance).toBe("restrictive");
    expect(tight.reasons.some((reason) => /endurece la postura monetaria/i.test(reason))).toBe(true);

    const looseWorld = discreteWorldChn(
      { ...DEADBAND, inflation: 0.01, unemployment: 0.15 },
      { discrete: { monetaryStance: "restrictive" } },
    );
    const loose = decideDiscreteAiPolicies(looseWorld, "CHN");
    expect(loose.patch.monetaryStance).toBe("neutral");
    expect(loose.reasons.some((reason) => /relaja la postura monetaria/i.test(reason))).toBe(true);
  });

  it("nunca intenta mover la postura monetaria con banca central independiente", () => {
    const state = withMacro(
      attachDiscrete(atTick(world, 0), "COL", {
        discrete: { monetaryStance: "neutral" },
      }),
      "COL",
      { ...DEADBAND, inflation: 0.3, unemployment: 0.05 },
    );
    expect(getCountry(state, "COL").politicsV2?.enactedLaws.monetary_institution).toBe(
      "monetary_independent_cb",
    );
    const result = decideDiscreteAiPolicies(state, "COL");
    expect(result.patch.monetaryStance).toBeUndefined();
    expect(result.nextDiscretePolicies.monetaryStance).toBe("neutral");
    expect(result.reasons.some((reason) => /postura monetaria/i.test(reason))).toBe(false);
  });

  it("sube la postura comercial ante déficit crónico y la abre con inflación alta", () => {
    const protectWorld = discreteWorldChn(
      { ...DEADBAND, tradeDeficitShare: 0.05, inflation: 0.04 },
      { discrete: { tradeStance: "selective_openness" } },
    );
    const protect = decideDiscreteAiPolicies(protectWorld, "CHN");
    expect(protect.patch.tradeStance).toBe("protectionism");
    expect(protect.reasons.some((reason) => /Déficit comercial/i.test(reason))).toBe(true);

    const openWorld = discreteWorldChn(
      { ...DEADBAND, tradeDeficitShare: 0.05, inflation: 0.18 },
      { discrete: { tradeStance: "protectionism" } },
    );
    const open = decideDiscreteAiPolicies(openWorld, "CHN");
    expect(open.patch.tradeStance).toBe("selective_openness");
    expect(open.reasons.some((reason) => /abre el comercio/i.test(reason))).toBe(true);
  });

  it("expande bloques con holgura fiscal y necesidad alta, y recorta con estrés fiscal", () => {
    const headroom = withCountry(
      discreteWorldChn(
        {
          ...DEADBAND,
          debt: 0.5,
          fiscalBalanceShare: 0.01,
          inflation: 0.035,
          unemployment: 0.05,
        },
        { budgetLevels: { infrastructure: "maintenance" } },
      ),
      "CHN",
      (country) => ({
        ...country,
        infrastructure: { ...country.infrastructure, energy: 20, transport: 20, telecom: 20 },
      }),
    );
    const expand = decideDiscreteAiPolicies(headroom, "CHN");
    expect(expand.patch.budgetLevels?.infrastructure).toBe("expansion");
    expect(expand.nextDiscretePolicies.budgetLevels.infrastructure).toBe("expansion");
    expect(expand.reasons.some((reason) => /Infraestructura y Energía/i.test(reason))).toBe(true);

    const stress = discreteWorldChn(
      { ...DEADBAND, debt: 0.95, fiscalBalanceShare: -0.03 },
      { budgetLevels: { welfare: "expansion" } },
    );
    const cut = decideDiscreteAiPolicies(stress, "CHN");
    expect(cut.patch.budgetLevels?.welfare).toBe("maintenance");
    expect(cut.reasons.some((reason) => /Bienestar y Salud/i.test(reason))).toBe(true);
  });

  it("no introduce violaciones ideológicas del gobierno vigente", () => {
    const stress = withMacro(
      attachDiscrete(atTick(world, 0), "DEU", {
        budgetLevels: { welfare: "maintenance" },
      }),
      "DEU",
      { ...DEADBAND, debt: 0.95, fiscalBalanceShare: -0.03 },
    );
    const result = decideDiscreteAiPolicies(stress, "DEU");
    expect(result.patch.budgetLevels?.welfare).toBeUndefined();
    expect(result.nextDiscretePolicies.budgetLevels.welfare).toBe("maintenance");
  });
});

describe("decideDiscreteAiPolicies — cooldowns y anti-oscilación", () => {
  it("respeta el cooldown de 24 semanas y lo omite ante crisis activa", () => {
    let state = discreteWorldChn(
      {
        ...DEADBAND,
        debt: 0.95,
        fiscalBalanceShare: -0.06,
        inflation: 0.04,
        unemployment: 0.05,
      },
      { discrete: { taxLevel: "standard" } },
    );
    const first = decideDiscreteAiPolicies(state, "CHN");
    expect(first.patch.taxLevel).toBe("high");
    expect(first.nextDiscretePolicies.cooldowns.taxLevel).toBe(
      ENGINE_CONFIG.discretePolicies.cooldownWeeks,
    );

    state = atTick(setDiscreteState(state, "CHN", first.nextDiscretePolicies), 5);
    const blocked = decideDiscreteAiPolicies(state, "CHN");
    expect(blocked.patch.taxLevel).toBeUndefined();
    expect(blocked.nextDiscretePolicies.taxLevel).toBe("high");

    const crisisState = activateDebtCrisis(state, "CHN");
    const bypassed = decideDiscreteAiPolicies(crisisState, "CHN");
    expect(bypassed.patch.taxLevel).toBe("extreme");
    expect(bypassed.nextDiscretePolicies.taxLevel).toBe("extreme");

    const later = atTick(state, ENGINE_CONFIG.discretePolicies.cooldownWeeks);
    const allowed = decideDiscreteAiPolicies(later, "CHN");
    expect(allowed.patch.taxLevel).toBe("extreme");
  });

  it("no alterna palancas al simular decenas de ticks dentro de las bandas muertas", () => {
    let state = discreteWorldChn(DEADBAND, {
      discrete: { taxLevel: "standard" },
      regions: [],
    });
    const initial = getDiscreteState(state, "CHN");
    let changes = 0;
    let previous = initial;
    for (let tick = 1; tick <= 72; tick += 1) {
      const jitter = tick % 2 === 0 ? 0.003 : -0.003;
      state = withMacro(state, "CHN", {
        debt: 0.7 + jitter,
        fiscalBalanceShare: 0.015 + jitter / 10,
        tradeDeficitShare: 0.02 + jitter / 10,
        inflation: 0.035 + jitter / 10,
        unemployment: 0.09 + jitter / 10,
        growth: 0.01,
        reservesMonths: 8,
      });
      state = atTick(state, tick);
      const result = decideDiscreteAiPolicies(state, "CHN");
      expect(result.applied).toBe(false);
      expect(result.patch).toEqual({});
      state = setDiscreteState(state, "CHN", result.nextDiscretePolicies);
      const next = result.nextDiscretePolicies;
      if (JSON.stringify(next) !== JSON.stringify(previous)) changes += 1;
      previous = next;
    }
    expect(changes).toBe(0);
  });

  it("sube una vez por estrés y no revierte al volver a métricas en banda muerta", () => {
    let state = discreteWorldChn(
      { ...DEADBAND, debt: 0.9, fiscalBalanceShare: -0.03 },
      { discrete: { taxLevel: "standard" } },
    );
    const trigger = decideDiscreteAiPolicies(state, "CHN");
    expect(trigger.nextDiscretePolicies.taxLevel).toBe("high");
    state = setDiscreteState(state, "CHN", trigger.nextDiscretePolicies);
    let taxChanges = 0;
    let previousLevel = getDiscreteState(state, "CHN").taxLevel;
    for (let tick = 1; tick <= 60; tick += 1) {
      state = atTick(withMacro(state, "CHN", DEADBAND), tick);
      const result = decideDiscreteAiPolicies(state, "CHN");
      state = setDiscreteState(state, "CHN", result.nextDiscretePolicies);
      const level = result.nextDiscretePolicies.taxLevel;
      if (level !== previousLevel) taxChanges += 1;
      previousLevel = level;
    }
    expect(taxChanges).toBe(0);
    expect(getDiscreteState(state, "CHN").taxLevel).toBe("high");
  });
});

describe("decideDiscreteAiPolicies — plan de estabilización de la IA", () => {
  const withCrisis = (
    worldState: WorldState,
    crisis: { debt: number; social: number },
    politics?: { approval: number; stability: number },
  ) =>
    withCountry(worldState, "CHN", (country) => ({
      ...country,
      crises: {
        ...country.crises,
        debt: { status: crisis.debt > 0 ? "active" : "inactive", severityWeeks: crisis.debt },
        social: {
          status: crisis.social > 0 ? "active" : "inactive",
          severityWeeks: crisis.social,
        },
      },
      ...(politics
        ? {
            politics: {
              ...country.politics,
              governmentApproval: politics.approval,
              socialStability: politics.stability,
            },
          }
        : {}),
    }));

  const allMaintenance = {
    infrastructure: "maintenance" as const,
    welfare: "maintenance" as const,
    educationScience: "maintenance" as const,
    securityJustice: "maintenance" as const,
    defense: "maintenance" as const,
  };

  it("reorienta el presupuesto a Seguridad y Bienestar ante crisis social prolongada y evita el impuesto extremo", () => {
    const crisisWorld = withCrisis(
      discreteWorldChn(
        { ...DEADBAND, debt: 0.7, fiscalBalanceShare: -0.01 },
        {
          discrete: { taxLevel: "extreme", budgetLevels: allMaintenance },
          regions: [makeRegion("r_conflict", "Zona Conflicto", ["conflict_zone"])],
        },
      ),
      { debt: 0, social: 4 },
    );
    const snapshot = JSON.stringify(crisisWorld);
    const result = decideDiscreteAiPolicies(crisisWorld, "CHN");

    expect(JSON.stringify(crisisWorld)).toBe(snapshot);
    expect(result).toEqual(decideDiscreteAiPolicies(crisisWorld, "CHN"));
    expect(result.stabilizationPlanActive).toBe(true);
    expect(result.patch.taxLevel).toBe("standard");
    expect(result.patch.budgetLevels?.welfare).toBe("national_priority");
    expect(result.patch.budgetLevels?.securityJustice).toBe("national_priority");
    expect(result.patch.budgetLevels?.infrastructure).toBeUndefined();
    expect(result.nextDiscretePolicies.taxLevel).toBe("standard");
    expect(result.nextDiscretePolicies.budgetLevels.welfare).toBe("national_priority");
    expect(result.nextDiscretePolicies.stabilizationPlanActive).toBe(true);
    expect(result.megaprojectProposal).toEqual({
      definitionId: "territorial_control_center",
      regionId: "r_conflict",
      reason: expect.stringMatching(/conflicto/i),
    });
  });

  it("consolida prudentemente ante crisis de deuda prolongada", () => {
    const crisisWorld = withCrisis(
      discreteWorldChn(
        { ...DEADBAND, debt: 1.9, fiscalBalanceShare: -0.03 },
        {
          discrete: {
            taxLevel: "extreme",
            budgetLevels: {
              infrastructure: "national_priority",
              welfare: "national_priority",
              educationScience: "national_priority",
              securityJustice: "national_priority",
              defense: "national_priority",
            },
          },
          regions: [makeRegion("r_port", "Puerto Norte", ["deep_water_port"])],
        },
      ),
      { debt: 4, social: 0 },
      { approval: 70, stability: 70 },
    );
    const result = decideDiscreteAiPolicies(crisisWorld, "CHN");

    expect(result.stabilizationPlanActive).toBe(true);
    expect(result.patch.taxLevel).toBe("high");
    expect(result.patch.budgetLevels).toEqual({
      infrastructure: "maintenance",
      welfare: "maintenance",
      educationScience: "maintenance",
      securityJustice: "maintenance",
      defense: "maintenance",
    });
    for (const level of Object.values(result.nextDiscretePolicies.budgetLevels)) {
      expect(level).toBe("maintenance");
    }
    expect(result.megaprojectProposal).toBeUndefined();
  });

  it("mantiene el plan hasta recuperar fundamentos y lo desactiva al sanearse", () => {
    const trigger = withCrisis(
      discreteWorldChn(
        { ...DEADBAND, debt: 0.8, fiscalBalanceShare: 0.01 },
        { discrete: { taxLevel: "extreme", budgetLevels: allMaintenance } },
      ),
      { debt: 0, social: 4 },
    );
    const first = decideDiscreteAiPolicies(trigger, "CHN");
    expect(first.stabilizationPlanActive).toBe(true);
    expect(first.nextDiscretePolicies.stabilizationPlanActive).toBe(true);

    const latching = withCrisis(
      withMacro(
        setDiscreteState(trigger, "CHN", {
          ...first.nextDiscretePolicies,
          taxLevel: "extreme",
          budgetLevels: allMaintenance,
        }),
        "CHN",
        { ...DEADBAND, debt: 0.8, fiscalBalanceShare: 0.01 },
      ),
      { debt: 0, social: 0 },
      { approval: 30, stability: 30 },
    );
    const second = decideDiscreteAiPolicies(atTick(latching, 30), "CHN");
    expect(second.stabilizationPlanActive).toBe(true);
    expect(second.patch.taxLevel).toBe("standard");
    expect(second.patch.budgetLevels?.welfare).toBe("national_priority");

    const recovered = withCrisis(
      withMacro(
        setDiscreteState(trigger, "CHN", {
          ...first.nextDiscretePolicies,
          taxLevel: "standard",
          budgetLevels: {
            ...allMaintenance,
            welfare: "national_priority",
            securityJustice: "national_priority",
          },
        }),
        "CHN",
        { ...DEADBAND, debt: 0.7, fiscalBalanceShare: 0.01 },
      ),
      { debt: 0, social: 0 },
      { approval: 70, stability: 70 },
    );
    const third = decideDiscreteAiPolicies(recovered, "CHN");
    expect(third.stabilizationPlanActive).toBeUndefined();
    expect(third.nextDiscretePolicies.stabilizationPlanActive).toBeUndefined();
    expect(third.applied).toBe(true);
  });
});

describe("decideDiscreteAiPolicies — propuesta de megaproyecto", () => {
  const proposalWorld = (region: RegionRuntimeState, macro: MacroPatch = DEADBAND) =>
    discreteWorldChn(macro, { regions: [region] });

  it("prioriza rasgos ideales: conflicto, puerto profundo y cuenca energética", () => {
    const conflict = decideDiscreteAiPolicies(
      proposalWorld(
        makeRegion("r_conflict", "Región Conflicto", ["conflict_zone"], {
          regionalOrder: 20,
          privateDevelopment: 30,
        }),
      ),
      "CHN",
    );
    expect(conflict.megaprojectProposal?.definitionId).toBe("territorial_control_center");
    expect(conflict.megaprojectProposal?.regionId).toBe("r_conflict");
    expect(conflict.megaprojectProposal?.reason).toMatch(/conflicto|zona en conflicto/i);
    expect(conflict.patch).toEqual({});
    expect(conflict.applied).toBe(true);
    expect(conflict.reasons.some((reason) => /Propone .* en Región Conflicto/.test(reason))).toBe(
      true,
    );

    const port = decideDiscreteAiPolicies(
      proposalWorld(makeRegion("r_port", "Puerto Norte", ["deep_water_port"])),
      "CHN",
    );
    expect(port.megaprojectProposal?.definitionId).toBe("megaport_hub");

    const energy = decideDiscreteAiPolicies(
      proposalWorld(makeRegion("r_energy", "Cuenca Sur", ["energy_basin"])),
      "CHN",
    );
    expect(energy.megaprojectProposal?.definitionId).toBe("strategic_power_plant");
  });

  it("es determinista y no propone si la salud fiscal o la capacidad no alcanzan", () => {
    const worldOk = proposalWorld(
      makeRegion("r_conflict", "Región Conflicto", ["conflict_zone"]),
    );
    expect(decideDiscreteAiPolicies(worldOk, "CHN")).toEqual(
      decideDiscreteAiPolicies(worldOk, "CHN"),
    );

    const highDeficit = proposalWorld(
      makeRegion("r_conflict", "Región Conflicto", ["conflict_zone"]),
      { ...DEADBAND, fiscalBalanceShare: -0.05 },
    );
    expect(
      decideDiscreteAiPolicies(highDeficit, "CHN").megaprojectProposal,
    ).toBeUndefined();

    const highDebt = proposalWorld(
      makeRegion("r_conflict", "Región Conflicto", ["conflict_zone"]),
      { ...DEADBAND, debt: 0.8 },
    );
    expect(decideDiscreteAiPolicies(highDebt, "CHN").megaprojectProposal).toBeUndefined();

    const noCapacity = discreteWorldChn(DEADBAND, {
      budgetLevels: { infrastructure: "maintenance" },
      regions: [
        makeRegion("r_cap", "Región Llena", ["conflict_zone"], {
          megaprojects: [makeMegaproject("rail_corridor", "r_cap")],
        }),
      ],
    });
    expect(decideDiscreteAiPolicies(noCapacity, "CHN").megaprojectProposal).toBeUndefined();
  });

  it("omite la propuesta cuando todas las regiones tienen sus slots ocupados", () => {
    const fullSlots = discreteWorldChn(DEADBAND, {
      budgetLevels: { infrastructure: "expansion" },
      regions: [
        makeRegion("r_slots", "Región Saturada", ["conflict_zone"], {
          tier: 1,
          megaprojects: [
            makeMegaproject("rail_corridor", "r_slots", {
              instanceId: "inst-1",
              phase: "completed",
            }),
            makeMegaproject("megaport_hub", "r_slots", {
              instanceId: "inst-2",
              phase: "completed",
            }),
          ],
        }),
      ],
    });
    const result = decideDiscreteAiPolicies(fullSlots, "CHN");
    expect(result.megaprojectProposal).toBeUndefined();
  });
});

describe("decideDiscreteAiPolicies — pureza, determinismo y compatibilidad", () => {
  it("no muta el mundo, ignora países no jugables y es independiente del ID", () => {
    const base = proposalWorldForPureza();
    const snapshot = JSON.stringify(base);
    const originalState = base.discretePolicies?.CHN;
    const result = decideDiscreteAiPolicies(base, "CHN");
    expect(JSON.stringify(base)).toBe(snapshot);
    expect(result.nextDiscretePolicies).not.toBe(originalState);
    expect(result.nextDiscretePolicies.budgetLevels).not.toBe(originalState?.budgetLevels);

    expect(decideDiscreteAiPolicies(world, "RDM")).toMatchObject({
      applied: false,
      patch: {},
      reasons: [],
    });
    expect(decideDiscreteAiPolicies(world, "XXX" as CountryId)).toMatchObject({
      applied: false,
      patch: {},
      reasons: [],
    });

    const country = getCountry(base, "CHN");
    const baseDiscrete = getDiscreteState(base, "CHN");
    const stateFor = (_id: CountryId) => ({
      ...baseDiscrete,
      cooldowns: { ...baseDiscrete.cooldowns },
      budgetLevels: { ...baseDiscrete.budgetLevels },
    });
    const cloneCountry = (id: CountryId): CountryRuntimeState => ({
      ...country,
      id,
      discretePolicies: stateFor(id),
    });
    const symmetric: WorldState = {
      ...base,
      countries: {
        ...base.countries,
        AAA: cloneCountry("AAA" as CountryId),
        ZZZ: cloneCountry("ZZZ" as CountryId),
      },
      discretePolicies: {
        ...base.discretePolicies,
        AAA: stateFor("AAA" as CountryId),
        ZZZ: stateFor("ZZZ" as CountryId),
      },
    };
    expect(decideDiscreteAiPolicies(symmetric, "AAA" as CountryId)).toEqual(
      decideDiscreteAiPolicies(symmetric, "ZZZ" as CountryId),
    );
  });

  it("decideAiPolicies enruta a la IA discreta cuando el país tiene palancas Capa 1", () => {
    const state = discreteWorldChn(
      { ...DEADBAND, debt: 0.95, fiscalBalanceShare: -0.03 },
      { discrete: { taxLevel: "standard" } },
    );
    const direct = decideDiscreteAiPolicies(state, "CHN");
    const routed = decideAiPolicies(state, "CHN");
    expect(direct.applied).toBe(true);
    expect(routed.applied).toBe(true);
    expect(routed.decisions.discretePolicyPatch).toEqual(direct.patch);
    expect(routed.decisions.centralBankRate).toBeUndefined();
    expect(routed.reasons).toEqual(direct.reasons);
  });
});

function proposalWorldForPureza() {
  return discreteWorldChn(
    { ...DEADBAND, debt: 0.9, fiscalBalanceShare: -0.03 },
    {
      discrete: { taxLevel: "standard" },
      regions: [makeRegion("r_pure", "Región Pura", ["conflict_zone"])],
    },
  );
}
