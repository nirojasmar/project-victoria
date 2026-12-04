import { describe, expect, it } from "vitest";
import events2022 from "../../data/events_2022.json";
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
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { WorldEventCatalogSchema } from "../src/schema/worldEvents";
import {
  getBilateralValue,
  validateTradeFrictionMatrix,
  type WorldState,
} from "../src/schema/worldState";
import { stepEvents } from "../src/systems/events";
import { sampleGlobalStochastics } from "../src/systems/stochastic";

const REAL_PROFILES = { ARG, BRA, CHN, COL, DEU, ESP, GBR, JPN, MEX, RDM, RUS, SAU, USA };

const profiles: CountryProfile[] = Object.values(REAL_PROFILES).map((raw) =>
  CountryProfileSchema.parse(raw),
);
const catalog = WorldEventCatalogSchema.parse(events2022);

function worldAt(mode: "sandbox" | "historical_2022"): WorldState {
  return createInitialWorldState(profiles, { mode });
}

function at(world: WorldState, year: number, month: number): WorldState {
  return { ...world, year, month };
}

function country(world: WorldState, id: string) {
  const value = world.countries[id];
  if (!value) throw new Error(`País ausente: ${id}`);
  return value;
}

describe("stepEvents", () => {
  it("dispara los eventos de febrero de 2022 y aplica sus efectos", () => {
    const base = worldAt("historical_2022");
    const result = stepEvents(at(base, 2022, 2), catalog);

    expect(result.triggered.map((event) => event.id).sort()).toEqual([
      "deu_zeitenwende_2022",
      "rus_ukr_invasion_2022",
    ]);
    expect(result.oilPriceShockMultiplier).toBeCloseTo(1.35, 10);

    const rusBefore = country(base, "RUS");
    const rusAfter = country(result.world, "RUS");
    expect(rusAfter.economy.exchangeRateIndex).toBeGreaterThan(
      rusBefore.economy.exchangeRateIndex,
    );
    expect(getBilateralValue(result.world.tradeFrictions, "RUS", "DEU")).toBeGreaterThanOrEqual(
      0.25,
    );
    expect(getBilateralValue(result.world.tradeFrictions, "DEU", "RUS")).toBeGreaterThanOrEqual(
      0.25,
    );

    const deuBefore = country(base, "DEU");
    const deuAfter = country(result.world, "DEU");
    expect(deuAfter.infrastructure.energy).toBeLessThan(deuBefore.infrastructure.energy);
    expect(deuAfter.economy.inflationRate).toBeGreaterThan(deuBefore.economy.inflationRate);
    expect(deuAfter.fiscal.budgetPctGdp.defense).toBeGreaterThan(
      deuBefore.fiscal.budgetPctGdp.defense,
    );
    expect(deuAfter.fiscal.debtBillionsUsd).toBeGreaterThan(deuBefore.fiscal.debtBillionsUsd);
    expect(deuAfter.fiscal.debtToGdpRatio).toBeCloseTo(
      deuAfter.fiscal.debtBillionsUsd / deuAfter.economy.gdpBillionsUsd,
      10,
    );

    expect(validateTradeFrictionMatrix(result.world.tradeFrictions, base.countryOrder)).toEqual(
      [],
    );
    expect(result.world.triggeredEvents).toHaveLength(result.triggered.length);
  });

  it("es idempotente: un evento registrado no vuelve a dispararse", () => {
    const base = at(worldAt("historical_2022"), 2022, 2);
    const first = stepEvents(base, catalog);
    const second = stepEvents(first.world, catalog);

    expect(second.world).toBe(first.world);
    expect(second.triggered).toEqual([]);
    expect(second.oilPriceShockMultiplier).toBe(1);
    expect(second.world.triggeredEvents).toHaveLength(first.triggered.length);
  });

  it("dispara eventos mensuales (YYYY-MM) solo en la semana 1 y no los duplica en semanas 2..4", () => {
    const base = at(worldAt("historical_2022"), 2022, 2);
    const week2Only = stepEvents({ ...base, week: 2 }, catalog);
    expect(week2Only.triggered).toEqual([]);

    const week1 = stepEvents({ ...base, week: 1 }, catalog);
    expect(week1.triggered.length).toBeGreaterThan(0);

    const week2After = stepEvents({ ...week1.world, week: 2 }, catalog);
    const week3After = stepEvents({ ...week2After.world, week: 3 }, catalog);
    const week4After = stepEvents({ ...week3After.world, week: 4 }, catalog);
    expect(week2After.triggered).toEqual([]);
    expect(week3After.triggered).toEqual([]);
    expect(week4After.triggered).toEqual([]);
    expect(week4After.world.triggeredEvents).toHaveLength(week1.triggered.length);
  });

  it("no dispara eventos en modo sandbox", () => {
    const base = at(worldAt("sandbox"), 2022, 2);
    const result = stepEvents(base, catalog);

    expect(result.triggered).toEqual([]);
    expect(result.oilPriceShockMultiplier).toBe(1);
    expect(result.world).toBe(base);
  });

  it("no muta el mundo recibido", () => {
    const base = at(worldAt("historical_2022"), 2022, 2);
    const snapshot = JSON.stringify(base);
    stepEvents(base, catalog);
    expect(JSON.stringify(base)).toBe(snapshot);
  });

  it("no crea filas fantasma al sancionar un país ausente del mundo parcial", () => {
    const partialProfiles = profiles.filter((profile) => profile.id !== "RUS");
    const partial = at(
      createInitialWorldState(partialProfiles, { mode: "historical_2022" }),
      2022,
      2,
    );
    const result = stepEvents(partial, catalog);

    expect(validateTradeFrictionMatrix(result.world.tradeFrictions, partial.countryOrder)).toEqual(
      [],
    );
  });

  it("traduce los shocks sectoriales y electorales de otros meses", () => {
    const april = stepEvents(at(worldAt("historical_2022"), 2022, 4), catalog);
    expect(april.triggered.map((event) => event.id)).toEqual(["chn_covid_zero_2022"]);
    expect(april.sectorGrowthShocks.CHN?.services).toBeCloseTo(-0.015, 10);
    expect(april.sectorGrowthShocks.CHN?.industry).toBeCloseTo(-0.01, 10);

    const june = stepEvents(at(worldAt("historical_2022"), 2022, 6), catalog);
    const col = country(june.world, "COL");
    expect(col.politics.governmentApproval).toBeCloseTo(52, 10);

    const july = stepEvents(at(worldAt("historical_2022"), 2022, 7), catalog);
    expect(july.triggered.map((event) => event.id).sort()).toEqual([
      "gbr_exec_turbulence_2022",
      "jpn_defense_shift_2022",
    ]);
    expect(country(july.world, "GBR").fiscal.bondYield10y).toBeGreaterThan(
      country(worldAt("historical_2022"), "GBR").fiscal.bondYield10y,
    );
  });
});

describe("sampleGlobalStochastics", () => {
  it("es determinista para la misma semilla y cambia con otra", () => {
    const first = sampleGlobalStochastics(createRng("victoria"));
    const second = sampleGlobalStochastics(createRng("victoria"));
    const other = sampleGlobalStochastics(createRng("otra-semilla"));

    expect(second).toEqual(first);
    expect(other.oilPriceDelta).not.toBe(first.oilPriceDelta);
  });

  it("mantiene las perturbaciones acotadas y centradas en cero", () => {
    const draws = 500;
    let oilSum = 0;
    for (let index = 0; index < draws; index += 1) {
      const sample = sampleGlobalStochastics(createRng(`seed-${index}`));
      expect(Math.abs(sample.oilPriceDelta)).toBeLessThanOrEqual(
        ENGINE_CONFIG.stochastic.oilPriceAmplitude,
      );
      expect(Math.abs(sample.globalDemandGrowthDelta)).toBeLessThanOrEqual(
        ENGINE_CONFIG.stochastic.demandGrowthAmplitude,
      );
      for (const delta of Object.values(sample.sectorGrowthDeltas)) {
        expect(Math.abs(delta)).toBeLessThanOrEqual(
          ENGINE_CONFIG.stochastic.sectorGrowthAmplitude,
        );
      }
      oilSum += sample.oilPriceDelta;
    }
    expect(Math.abs(oilSum / draws)).toBeLessThan(0.002);
  });

  it("respeta las amplitudes configuradas", () => {
    const amplitude: number = 0.1;
    const wide = {
      ...ENGINE_CONFIG,
      stochastic: { ...ENGINE_CONFIG.stochastic, oilPriceAmplitude: amplitude },
    } as unknown as EngineConfig;

    let maxAbs = 0;
    for (let index = 0; index < 200; index += 1) {
      const delta = Math.abs(sampleGlobalStochastics(createRng(`wide-${index}`), wide).oilPriceDelta);
      maxAbs = Math.max(maxAbs, delta);
    }
    expect(maxAbs).toBeGreaterThan(ENGINE_CONFIG.stochastic.oilPriceAmplitude);
    expect(maxAbs).toBeLessThanOrEqual(0.1);
  });

  it("rechaza amplitudes negativas", () => {
    for (const key of [
      "oilPriceAmplitude",
      "sectorGrowthAmplitude",
      "demandGrowthAmplitude",
    ] as const) {
      const negative = {
        ...ENGINE_CONFIG,
        stochastic: { ...ENGINE_CONFIG.stochastic, [key]: -0.01 },
      } as unknown as EngineConfig;
      expect(() => sampleGlobalStochastics(createRng("amplitud-negativa"), negative)).toThrow(
        RangeError,
      );
    }
  });

  it("devuelve ceros y no consume el rng cuando está desactivado", () => {
    const enabled: boolean = false;
    const disabled = {
      ...ENGINE_CONFIG,
      stochastic: { ...ENGINE_CONFIG.stochastic, enabled },
    } as unknown as EngineConfig;

    const base = createRng("sin-consumo");
    let calls = 0;
    const countingRng = {
      next: () => {
        calls += 1;
        return base.next();
      },
      range: (min: number, max: number) => {
        calls += 1;
        return base.range(min, max);
      },
      getState: () => base.getState(),
    };

    const sample = sampleGlobalStochastics(countingRng, disabled);
    expect(calls).toBe(0);
    expect(sample.oilPriceDelta).toBe(0);
    expect(sample.globalDemandGrowthDelta).toBe(0);
    for (const delta of Object.values(sample.sectorGrowthDeltas)) {
      expect(delta).toBe(0);
    }
  });
});
