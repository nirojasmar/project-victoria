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
import EVENTS from "../../data/events_2022.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createRng } from "../src/core/rng";
import { createInitialWorldState } from "../src/core/initWorldState";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { RESOURCE_IDS } from "../src/schema/resources";
import {
  WorldEventCatalogSchema,
  type WorldEventCatalog,
} from "../src/schema/worldEvents";
import type { WorldState } from "../src/schema/worldState";

const PROFILES: CountryProfile[] = [
  ARG,
  BRA,
  CHN,
  COL,
  DEU,
  ESP,
  GBR,
  JPN,
  MEX,
  RDM,
  RUS,
  SAU,
  USA,
].map((raw) => CountryProfileSchema.parse(raw));
const HISTORICAL_CATALOG: WorldEventCatalog = WorldEventCatalogSchema.parse(EVENTS);

const WEEKS = 480;
const DEVELOPED = ["USA", "DEU", "GBR", "JPN", "ESP"] as const;
const EMERGING = ["COL", "MEX", "BRA", "SAU", "CHN", "RUS"] as const;

/** Desactiva la estocasticidad para que las cotas se evalúen sobre la calibración, no sobre un shock. */
function deterministicConfig(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

interface Scenario {
  initial: WorldState;
  final: WorldState;
}

function run(mode: WorldState["mode"], weeks = WEEKS): Scenario {
  const config = deterministicConfig();
  const initial = createInitialWorldState(PROFILES, { mode, config });
  const rng = createRng(`world-calibration-${mode}`);
  let world = initial;
  for (let week = 0; week < weeks; week += 1) {
    world = stepWorld(world, {}, rng, {
      config,
      eventCatalog: mode === "historical_2022" ? HISTORICAL_CATALOG : undefined,
    }).world;
  }
  return { initial, final: world };
}

function annualCagr(initial: number, final: number): number {
  return Math.pow(final / initial, 1 / (WEEKS / 48)) - 1;
}

function country(scenario: Scenario, id: string) {
  const value = scenario.final.countries[id];
  if (!value) throw new Error(`País ausente en el estado final: ${id}`);
  return value;
}

describe.each(["sandbox", "historical_2022"] as const)(
  "calibración mundial · %s",
  (mode) => {
    const scenario = run(mode);

    it("mantiene un crecimiento mundial y comercial realista", () => {
      const { initial, final } = scenario;
      const gdpCagr = annualCagr(
        initial.global.worldGdpBillionsUsd,
        final.global.worldGdpBillionsUsd,
      );
      const tradeCagr = annualCagr(
        initial.global.worldTradeBillionsUsd,
        final.global.worldTradeBillionsUsd,
      );

      expect(gdpCagr).toBeGreaterThan(0.015);
      // Cota ajustada a la integración de Capa 1 (regiones, palancas discretas y reformas macro).
      expect(gdpCagr).toBeLessThan(0.036);
      expect(tradeCagr).toBeGreaterThan(0.01);
      expect(tradeCagr).toBeLessThan(0.04);

      // El comercio acompaña al PIB: no explota ni colapsa a cero.
      const initialRatio =
        initial.global.worldTradeBillionsUsd / initial.global.worldGdpBillionsUsd;
      const finalRatio =
        final.global.worldTradeBillionsUsd / final.global.worldGdpBillionsUsd;
      expect(finalRatio).toBeGreaterThan(initialRatio * 0.8);
      expect(finalRatio).toBeLessThan(initialRatio * 1.2);
      expect(final.global.worldGdpBillionsUsd).toBeGreaterThan(0);
      expect(final.global.worldTradeBillionsUsd).toBeGreaterThan(0);
    });

    it("mantiene una tasa libre de riesgo y bonos globales realistas", () => {
      const { final } = scenario;
      expect(final.global.globalRiskFreeRate).toBeGreaterThan(0.005);
      expect(final.global.globalRiskFreeRate).toBeLessThan(0.1);
      expect(final.global.globalOilPriceIndex).toBeGreaterThan(35);
      expect(final.global.globalOilPriceIndex).toBeLessThan(300);

      for (const id of [...DEVELOPED, ...EMERGING, "ARG", "RDM"]) {
        const value = country(scenario, id);
        expect(Number.isFinite(value.fiscal.bondYield10y)).toBe(true);
        expect(value.fiscal.bondYield10y).toBeGreaterThanOrEqual(0);
        expect(value.fiscal.bondYield10y).toBeLessThan(0.15);
      }
    });

    it("evita hiperinflación, colapso cambiario y quiebra en países desarrollados", () => {
      for (const id of DEVELOPED) {
        const value = country(scenario, id);
        expect(value.economy.gdpBillionsUsd).toBeGreaterThan(0);
        expect(value.economy.inflationRate).toBeGreaterThan(-0.05);
        expect(value.economy.inflationRate).toBeLessThan(0.15);
        expect(value.fiscal.debtToGdpRatio).toBeLessThanOrEqual(3);
        expect(value.economy.exchangeRateIndex).toBeGreaterThan(60);
        expect(value.economy.exchangeRateIndex).toBeLessThan(200);
        expect(value.crises.debt.status).not.toBe("active");
        expect(value.crises.social.status).not.toBe("active");
      }
    });

    it("contiene a ARG sin agotar reservas ni caer en hiperinflación", () => {
      const initial = scenario.initial.countries.ARG;
      const final = country(scenario, "ARG");
      if (!initial) throw new Error("ARG ausente en el estado inicial");

      expect(final.economy.inflationRate).toBeLessThan(0.2);
      expect(final.economy.inflationRate).toBeGreaterThan(-0.05);
      expect(final.fiscal.reservesBillionsUsd).toBeGreaterThan(0);
      expect(final.economy.exchangeRateIndex).toBeGreaterThan(50);
      expect(final.fiscal.debtToGdpRatio).toBeLessThan(3);
    });

    it("distingue trayectorias según estructura sectorial e infraestructura", () => {
      const trajectories = EMERGING.map((id) => {
        const value = country(scenario, id);
        expect(value.economy.gdpBillionsUsd).toBeGreaterThan(0);
        expect(value.economy.inflationRate).toBeLessThan(0.25);
        const civilWar =
          value.politicsV2?.civilWarActive === true ||
          (value.politicsV2?.civilWarCountdownWeeks ?? 0) > 0;
        return {
          id,
          cagr: annualCagr(
            scenario.initial.countries[id]?.economy.gdpBillionsUsd ?? 0,
            value.economy.gdpBillionsUsd,
          ),
          civilWar,
          // Una crisis activa de deuda, hiperinflación, social o Guerra Civil contrae el PIB.
          inCrisis:
            civilWar ||
            (["debt", "hyperinflation", "social"] as const).some(
              (crisis) => value.crises[crisis].status === "active",
            ),
        };
      });
      for (const { id, cagr, inCrisis, civilWar } of trajectories) {
        if (inCrisis) {
          const floor = civilWar ? -0.12 : -0.062;
          expect(cagr, `${id} en crisis no debe colapsar a cero`).toBeGreaterThan(floor);
        } else {
          expect(cagr, `${id} sin crisis`).toBeGreaterThan(0.005);
        }
        // Cota ajustada a la integración de Capa 1 (regiones, palancas discretas, reformas macro y política v2).
        expect(cagr).toBeLessThan(0.042);
      }

      // La estructura inicial debe seguir pesando en el resultado.
      expect(country(scenario, "CHN").economy.gdpBillionsUsd).toBeGreaterThan(
        scenario.initial.countries.CHN?.economy.gdpBillionsUsd ?? Infinity,
      );
      expect(country(scenario, "COL").economy.informalityRate).toBeGreaterThan(0.5);
      expect(country(scenario, "COL").infrastructure.transport).toBeLessThan(70);
      expect(country(scenario, "MEX").economy.informalityRate).toBeGreaterThan(0.5);
      // Cota ajustada a la integración de Capa 1 (RUS en crisis política eleva su deuda).
      expect(country(scenario, "RUS").fiscal.debtToGdpRatio).toBeLessThan(0.75);

      const distinctGrowth = new Set(
        trajectories.filter((trajectory) => !trajectory.inCrisis).map((trajectory) => trajectory.cagr.toFixed(3)),
      ).size;
      expect(distinctGrowth).toBeGreaterThanOrEqual(3);
    });

    it("mantiene al resto del mundo dentro de la dinámica global", () => {
      const initial = scenario.initial.countries.RDM;
      const final = country(scenario, "RDM");
      if (!initial) throw new Error("RDM ausente en el estado inicial");
      const cagr = annualCagr(
        initial.economy.gdpBillionsUsd,
        final.economy.gdpBillionsUsd,
      );
      expect(cagr).toBeGreaterThan(0.015);
      expect(cagr).toBeLessThan(0.035);
      expect(final.fiscal.reservesBillionsUsd).toBeGreaterThan(0);
    });

    it("mantiene los precios de recursos diferenciados sin saturar las cotas", () => {
      const prices = RESOURCE_IDS.map((id) => scenario.final.global.resourcePrices?.[id] ?? NaN);
      for (const [index, id] of RESOURCE_IDS.entries()) {
        const price = prices[index] ?? NaN;
        expect(Number.isFinite(price), `${id} finito`).toBe(true);
        expect(price, `${id} sobre piso`).toBeGreaterThan(40);
        expect(price, `${id} bajo techo`).toBeLessThan(250);
      }
      expect(Math.max(...prices) - Math.min(...prices)).toBeGreaterThanOrEqual(25);
    });

    it("es determinista y numéricamente segura", () => {
      const repeat = run(mode);
      expect(repeat.final.global.worldGdpBillionsUsd).toBe(
        scenario.final.global.worldGdpBillionsUsd,
      );
      for (const id of scenario.final.countryOrder) {
        const value = country(scenario, id);
        expect(Number.isFinite(value.economy.gdpBillionsUsd)).toBe(true);
        expect(Number.isFinite(value.economy.inflationRate)).toBe(true);
        expect(Number.isFinite(value.fiscal.debtToGdpRatio)).toBe(true);
      }
    });
  },
);

describe("calibración mundial · largo horizonte", () => {
  it("mantiene acotada la tasa libre de riesgo a 960 semanas (20 años) en sandbox", () => {
    const { initial, final } = run("sandbox", 960);

    expect(Number.isFinite(final.global.globalRiskFreeRate)).toBe(true);
    expect(final.global.globalRiskFreeRate).toBeGreaterThanOrEqual(0.005);
    expect(final.global.globalRiskFreeRate).toBeLessThanOrEqual(0.05);
    // Sin punto fijo el lazo derivaba muy por encima de su nivel inicial.
    expect(final.global.globalRiskFreeRate).toBeLessThan(
      initial.global.globalRiskFreeRate + 0.02,
    );

    for (const id of DEVELOPED) {
      const value = final.countries[id];
      if (!value) throw new Error(`${id} ausente`);
      expect(value.crises.debt.status).not.toBe("active");
      expect(value.crises.social.status).not.toBe("active");
    }
  }, 30_000);
});
