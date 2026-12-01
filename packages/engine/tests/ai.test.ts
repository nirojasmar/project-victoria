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
import { POLICY_LIMITS } from "../src/systems/policies";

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
    let state = world;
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
        ...atTick(state, state.tick + 1),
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
    const result = decideAiPolicies(atTick(world, 1), "CHN");
    const country = getCountry(world, "CHN");
    const next = result.decisions.centralBankRate;
    expect(next).toBeDefined();
    expect(Math.abs(next! - country.economy.centralBankRate)).toBeLessThanOrEqual(
      ENGINE_CONFIG.ai.maxRateStepPerReview + 1e-12,
    );
  });
});

describe("decideAiPolicies — infraestructura", () => {
  it("aumenta el gasto en infraestructura ante cuello de botella con déficit moderado", () => {
    const state = withCountry(atTick(world, 1), "CHN", (country) => ({
      ...country,
      infrastructure: { ...country.infrastructure, transport: 40 },
      lastFiscalBalanceBillions: -10,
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
    const state = withCountry(world, "COL", (country) => ({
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
    const state = atTick(world, 1);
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
    const state = withCountry(atTick(world, 1), "CHN", (country) => ({
      ...country,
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
    // CHN ocupa el índice 2: actúa cuando (tick + 2) % 3 === 0.
    expect(decideAiPolicies(atTick(world, 0), "CHN")).toEqual({
      applied: false,
      decisions: {},
      reasons: [],
    });
    expect(decideAiPolicies(atTick(world, 1), "CHN").applied).toBe(true);
  });

  it("respeta el cooldown de lastActionTick", () => {
    const state: WorldState = {
      ...atTick(world, 1),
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

  it("la emergencia habilita revisión mensual sin esperar el escalonado", () => {
    // ARG (índice 0) no toca revisión escalonada en el tick 1, pero está en
    // emergencia por inflación y ya actuó el mes anterior.
    const state: WorldState = {
      ...atTick(world, 1),
      aiMemory: {
        ...world.aiMemory,
        ARG: { lastActionTick: 1, lastReasons: [] },
      },
    };
    expect(decideAiPolicies(state, "ARG").applied).toBe(true);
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
    const state = withCountry(atTick(world, 1), "CHN", (country) => ({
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
