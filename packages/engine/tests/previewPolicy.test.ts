import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import {
  type DirectionalEffect,
  type PolicyImpactPreview,
  type PreviewMetric,
  computeInfrastructureEquilibrium,
  previewPolicyImpact,
} from "../src/core/previewPolicy";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type { CountryRuntimeState, PolicyDecisions } from "../src/schema/simulationState";
import type { DifficultyLevel } from "../src/config/difficulty";
import { stepInfrastructure } from "../src/systems/infrastructure";
import { applyPolicies } from "../src/systems/policies";

const PROFILES: CountryProfile[] = [ARG, BRA, COL, RDM, USA].map((raw) =>
  CountryProfileSchema.parse(raw),
);

const SEED = "preview-policy-seed";
const WEEKLY_STEPS = 4;

function deterministicConfig(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

function makeWorld(difficulty: DifficultyLevel = "standard") {
  return createInitialWorldState(PROFILES, {
    mode: "historical_2022",
    difficulty,
    playerCountryId: "COL",
  });
}

function advance(world: ReturnType<typeof makeWorld>, staged: PolicyDecisions): CountryRuntimeState {
  const rng = createRng(SEED);
  let current = world;
  for (let week = 0; week < WEEKLY_STEPS; week += 1) {
    current = stepWorld(current, { COL: staged }, rng, { config: deterministicConfig() }).world;
  }
  const country = current.countries.COL;
  if (!country) throw new Error("COL ausente tras avanzar");
  return country;
}

interface Comparison {
  preview: PolicyImpactPreview;
  base: CountryRuntimeState;
  scenario: CountryRuntimeState;
}

function compare(staged: PolicyDecisions): Comparison {
  const world = makeWorld();
  return {
    preview: previewPolicyImpact(world, "COL", staged),
    base: advance(world, {}),
    scenario: advance(world, staged),
  };
}

function effectOf(preview: PolicyImpactPreview, metric: PreviewMetric): DirectionalEffect {
  const effect = preview.directionalEffects.find((item) => item.metric === metric);
  if (!effect) throw new Error(`Efecto ausente: ${metric}`);
  return effect;
}

function expectedSign(effect: DirectionalEffect): number {
  return effect.direction === "up" ? 1 : effect.direction === "down" ? -1 : 0;
}

function expectSignMatches(effect: DirectionalEffect, delta: number, label: string): void {
  expect(Math.sign(delta), `${label} (${effect.summary})`).toBe(expectedSign(effect));
}

function averageInfrastructure(country: CountryRuntimeState): number {
  return (
    (country.infrastructure.energy +
      country.infrastructure.transport +
      country.infrastructure.telecom) /
    3
  );
}

describe("previewPolicyImpact", () => {
  it("incluye costo fiscal y efecto direccional de políticas de recursos", () => {
    const world = makeWorld();
    const staged: PolicyDecisions = {
      resourcePolicies: {
        electronics: {
          subsidyPctGdp: 0.02,
          regulatoryStance: "promote",
          tariffRate: 0.15,
        },
      },
    };
    const worldSnapshot = structuredClone(world);
    const stagedSnapshot = structuredClone(staged);
    const preview = previewPolicyImpact(world, "COL", staged);

    expect(preview.fiscalDeltaAnnualBillions.spending).toBeGreaterThan(0);
    expect(preview.fiscalDeltaAnnualBillions.balance).toBeLessThan(0);
    expect(effectOf(preview, "resourceProduction").direction).toBe("up");
    expect(effectOf(preview, "resourceTrade").direction).toBe("down");
    expect(world).toEqual(worldSnapshot);
    expect(staged).toEqual(stagedSnapshot);
  });

  it("refleja subsidios minúsculos en gasto y saldo aunque el driver quede bajo el umbral", () => {
    const preview = previewPolicyImpact(makeWorld(), "COL", {
      resourcePolicies: { electronics: { subsidyPctGdp: 1e-9 } },
    });

    expect(preview.fiscalDeltaAnnualBillions.spending).toBeGreaterThan(0);
    expect(preview.fiscalDeltaAnnualBillions.spending).toBeLessThan(1e-6);
    expect(preview.fiscalDeltaAnnualBillions.balance).toBeLessThan(0);
    expect(
      preview.fiscalDeltaAnnualBillions.spending + preview.fiscalDeltaAnnualBillions.balance,
    ).toBeCloseTo(0, 12);
  });

  it("traslada los multiplicadores de productividad sectorial al cálculo económico", () => {
    const { preview, base, scenario } = compare({
      resourcePolicies: { electronics: { regulatoryStance: "restrict" } },
    });

    expect(effectOf(preview, "resourceProduction").direction).toBe("down");
    expect(effectOf(preview, "informalityRate").direction).toBe("up");
    expect(effectOf(preview, "inflationRate").direction).toBe("down");
    expectSignMatches(
      effectOf(preview, "informalityRate"),
      scenario.economy.informalityRate - base.economy.informalityRate,
      "informalidad",
    );
    expectSignMatches(
      effectOf(preview, "inflationRate"),
      scenario.economy.inflationRate - base.economy.inflationRate,
      "inflación",
    );
  });

  it("no reporta baja de comercio para un arancel sobre un recurso sin demanda", () => {
    const world = makeWorld();
    const states = world.resources?.COL?.states;
    if (!states) throw new Error("Faltan recursos de COL");
    states.armaments = { capacity: 0, production: 0, demand: 0, netTrade: 0, inputShortage: 0 };

    const preview = previewPolicyImpact(world, "COL", {
      resourcePolicies: { armaments: { tariffRate: 0.15 } },
    });
    const resourceTrade = effectOf(preview, "resourceTrade");

    expect(resourceTrade.direction).toBe("neutral");
    expect(resourceTrade.summary).toContain("Comercio de recursos");
    expect(resourceTrade.summary).toContain("se mantiene estable");
  });

  it("no muta el mundo ni el paquete de políticas", () => {
    const world = makeWorld();
    const staged: PolicyDecisions = { taxRates: { corporate: 0.45 }, centralBankRate: 0.06 };
    const worldSnapshot = structuredClone(world);
    const stagedSnapshot = structuredClone(staged);

    previewPolicyImpact(world, "COL", staged);

    expect(world).toEqual(worldSnapshot);
    expect(staged).toEqual(stagedSnapshot);
  });

  it("sin cambios no reporta impactos ni advertencias", () => {
    const preview = previewPolicyImpact(makeWorld(), "COL", {});

    expect(preview.fiscalDeltaAnnualBillions.revenue).toBe(0);
    expect(preview.fiscalDeltaAnnualBillions.spending).toBe(0);
    expect(preview.fiscalDeltaAnnualBillions.balance).toBe(0);
    expect(preview.immediateApprovalDelta).toBe(0);
    expect(preview.warnings).toEqual([]);
    expect(preview.securityEquilibrium.current).toBe(preview.securityEquilibrium.projected);
    expect(preview.infrastructureEquilibrium.current).toBe(
      preview.infrastructureEquilibrium.projected,
    );
    for (const effect of preview.directionalEffects) {
      expect(effect.direction, effect.metric).toBe("neutral");
      expect(effect.magnitude, effect.metric).toBe("none");
    }
  });

  it("redacta los resúmenes en español sin magnitudes en inglés", () => {
    const preview = previewPolicyImpact(makeWorld(), "COL", {
      budgetPctGdp: { defense: 0.082, education: 0.06 },
      taxRates: { corporate: 0.45 },
    });

    const assessed = preview.directionalEffects.filter((effect) => effect.direction !== "neutral");
    expect(assessed.length).toBeGreaterThan(0);
    for (const effect of preview.directionalEffects) {
      expect(effect.summary, effect.metric).not.toMatch(/\b(low|medium|high|none)\b/i);
    }
    for (const effect of assessed) {
      expect(effect.summary, effect.metric).toMatch(/\(impacto (bajo|medio|alto)\)/);
    }
    expect(effectOf(preview, "securityIndex").summary).toContain("educación");
  });

  it("advierte reescalado del presupuesto y tasas fuera de rango", () => {
    const preview = previewPolicyImpact(makeWorld(), "COL", {
      budgetPctGdp: { infrastructure: 0.6, defense: 0.4 },
      taxRates: { corporate: 0.9 },
      centralBankRate: 5,
      avgTariffRate: 0.9,
    });

    const text = preview.warnings.join(" ");
    expect(text).toContain("85.0 %");
    expect(text).toContain("reescalado");
    expect(text).toContain("impuesto corporativo");
    expect(text).toContain("Banco Central");
    expect(text).toContain("Arancel medio");
  });

  it("rechaza valores no finitos y países inexistentes", () => {
    const world = makeWorld();
    expect(() => previewPolicyImpact(world, "COL", { centralBankRate: Number.NaN })).toThrow(
      RangeError,
    );
    expect(() => previewPolicyImpact(world, "COL", { avgTariffRate: Infinity })).toThrow(
      RangeError,
    );
    expect(() =>
      previewPolicyImpact(world, "COL", { taxRates: { income: Number.NEGATIVE_INFINITY } }),
    ).toThrow(RangeError);
    expect(() => previewPolicyImpact(world, "ZZZ", {})).toThrow(RangeError);
  });

  it("coincide con 4 semanas al subir impuestos corporativos e IVA", () => {
    const { preview, base, scenario } = compare({
      taxRates: { corporate: 0.42, consumption: 0.25 },
    });

    expect(preview.fiscalDeltaAnnualBillions.balance).toBeGreaterThan(0);
    expect(preview.immediateApprovalDelta).toBeLessThan(0);
    expect(scenario.lastFiscalBalanceBillions).toBeGreaterThan(base.lastFiscalBalanceBillions);
    expect(scenario.politics.governmentApproval).toBeLessThan(base.politics.governmentApproval);

    expect(effectOf(preview, "investmentClimate").direction).toBe("down");
    expectSignMatches(
      effectOf(preview, "investmentClimate"),
      scenario.investmentClimate - base.investmentClimate,
      "clima de inversión",
    );

    expect(effectOf(preview, "informalityRate").direction).toBe("up");
    expectSignMatches(
      effectOf(preview, "informalityRate"),
      scenario.economy.informalityRate - base.economy.informalityRate,
      "informalidad",
    );
  });

  it("coincide con 4 semanas al subir la tasa del Banco Central", () => {
    const { preview, base, scenario } = compare({ centralBankRate: 0.08 });

    expect(preview.realInterestRate.value).toBeCloseTo(0.08 - COL.economy.inflationRate, 10);
    expect(preview.realInterestRate.posture).toBe("restrictive");

    expect(effectOf(preview, "inflationRate").direction).toBe("down");
    expectSignMatches(
      effectOf(preview, "inflationRate"),
      scenario.economy.inflationRate - base.economy.inflationRate,
      "inflación",
    );
  });

  it("coincide con 4 semanas al subir defensa y justicia", () => {
    const { preview, base, scenario } = compare({
      budgetPctGdp: { defense: 0.082, adminAndJustice: 0.085 },
    });

    expect(preview.securityEquilibrium.projected).toBeGreaterThan(
      preview.securityEquilibrium.current,
    );
    expect(preview.fiscalDeltaAnnualBillions.balance).toBeLessThan(0);
    expect(effectOf(preview, "securityIndex").direction).toBe("up");
    expectSignMatches(
      effectOf(preview, "securityIndex"),
      scenario.security.securityIndex - base.security.securityIndex,
      "seguridad",
    );
    expect(scenario.lastFiscalBalanceBillions).toBeLessThan(base.lastFiscalBalanceBillions);
  });

  it("coincide con 4 semanas al subir inversión en infraestructura", () => {
    const { preview, base, scenario } = compare({
      budgetPctGdp: { infrastructure: 0.065 },
    });

    expect(preview.infrastructureEquilibrium.projected).toBeGreaterThan(
      preview.infrastructureEquilibrium.current,
    );
    expect(preview.fiscalDeltaAnnualBillions.balance).toBeLessThan(0);
    expect(effectOf(preview, "infrastructure").direction).toBe("up");
    expectSignMatches(
      effectOf(preview, "infrastructure"),
      averageInfrastructure(scenario) - averageInfrastructure(base),
      "infraestructura",
    );
    expect(scenario.lastFiscalBalanceBillions).toBeLessThan(base.lastFiscalBalanceBillions);
  });

  it("mejora el clima de inversión al aumentar solo gasto en infraestructura", () => {
    const { preview } = compare({ budgetPctGdp: { infrastructure: 0.065 } });

    expect(effectOf(preview, "investmentClimate").direction).toBe("up");
  });

  it("coincide con 4 semanas al subir aranceles", () => {
    const { preview, base, scenario } = compare({ avgTariffRate: 0.15 });

    expect(effectOf(preview, "tradeBalance").direction).toBe("up");
    expectSignMatches(
      effectOf(preview, "tradeBalance"),
      scenario.lastTradeBalanceBillions - base.lastTradeBalanceBillions,
      "balanza comercial",
    );

    expect(effectOf(preview, "inflationRate").direction).toBe("down");
    expectSignMatches(
      effectOf(preview, "inflationRate"),
      scenario.economy.inflationRate - base.economy.inflationRate,
      "inflación",
    );
  });

  it("aplica los multiplicadores de dificultad solo al país jugador", () => {
    const staged: PolicyDecisions = { taxRates: { corporate: 0.45 } };
    const easy = previewPolicyImpact(makeWorld("easy"), "COL", staged).immediateApprovalDelta;
    const standard = previewPolicyImpact(makeWorld(), "COL", staged).immediateApprovalDelta;
    const hard = previewPolicyImpact(makeWorld("hard"), "COL", staged).immediateApprovalDelta;

    expect(Math.abs(easy)).toBeLessThan(Math.abs(standard));
    expect(Math.abs(standard)).toBeLessThan(Math.abs(hard));
    expect(
      previewPolicyImpact(makeWorld("hard"), "ARG", staged).immediateApprovalDelta,
    ).toBeCloseTo(
      previewPolicyImpact(makeWorld("standard"), "ARG", staged).immediateApprovalDelta,
      10,
    );
  });

  it("incluye el crecimiento estructural en el equilibrio con gasto cero", () => {
    const world = makeWorld();
    const base = world.countries.COL;
    if (!base) throw new Error("COL ausente");
    const country: CountryRuntimeState = {
      ...base,
      fiscal: {
        ...base.fiscal,
        budgetPctGdp: { ...base.fiscal.budgetPctGdp, infrastructure: 0 },
      },
      structuralModifiers: [
        {
          id: "test-transport-growth",
          name: "Mejora logística",
          description: "Prueba de crecimiento estructural del transporte",
          severity: 1,
          effects: { transport: 2 },
          isRemovable: false,
        },
      ],
    };
    const equilibrium = computeInfrastructureEquilibrium(country);
    const stepped = stepInfrastructure(country, ENGINE_CONFIG);

    expect(equilibrium.transport).toBe(ENGINE_CONFIG.infrastructure.maxIndex);
    expect(equilibrium.energy).toBe(ENGINE_CONFIG.infrastructure.minIndex);
    expect(stepped.country.infrastructure.transport).toBeGreaterThan(
      country.infrastructure.transport,
    );
  });

  it("el equilibrio de infraestructura es punto fijo de stepInfrastructure", () => {
    const world = makeWorld();
    const country = world.countries.COL;
    if (!country) throw new Error("COL ausente");
    const equilibrium = computeInfrastructureEquilibrium(country);
    const atEquilibrium: CountryRuntimeState = {
      ...applyPolicies(country, {}).country,
      infrastructure: equilibrium,
    };

    const stepped = stepInfrastructure(atEquilibrium, ENGINE_CONFIG);

    for (const id of ["energy", "transport", "telecom"] as const) {
      expect(stepped.metrics[id].value, id).toBeCloseTo(equilibrium[id], 6);
    }
  });
});
