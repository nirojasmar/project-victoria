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
import type { CountryRuntimeState } from "../src/schema/simulationState";
import type { CountryId, WorldState } from "../src/schema/worldState";
import { decideAiPolicies } from "../src/systems/ai";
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
