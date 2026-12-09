import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import BRA from "../../data/countries/BRA.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { stepInflation, type InflationInputs } from "../src/systems/inflation";
import { monthlyInertiaToWeekly } from "../src/core/math";
import { structuralWeeklyGrowth } from "../src/systems/labor";

const argCountry = createInitialState(CountryProfileSchema.parse(ARG)).country;
const braCountry = createInitialState(CountryProfileSchema.parse(BRA)).country;

const { neutral } = ENGINE_CONFIG.economy;

function withInflation(country: CountryRuntimeState, rate: number): CountryRuntimeState {
  return { ...country, economy: { ...country.economy, inflationRate: rate } };
}

function withCentralBankRate(country: CountryRuntimeState, rate: number): CountryRuntimeState {
  return { ...country, economy: { ...country.economy, centralBankRate: rate } };
}

function withUnemployment(country: CountryRuntimeState, rate: number): CountryRuntimeState {
  return { ...country, economy: { ...country.economy, unemploymentRate: rate } };
}

/** Entradas sin presiones: crecimiento en tendencia, sin shocks. */
function neutralInputs(country: CountryRuntimeState): InflationInputs {
  return {
    monthlyGdpGrowth: structuralWeeklyGrowth(country, ENGINE_CONFIG),
    energyBottleneck: 0,
    globalOilPriceIndex: 100,
    exchangeRateDelta: 0,
  };
}

/** Corre `months` ticks manteniendo las mismas entradas. */
function runInflation(
  country: CountryRuntimeState,
  inputs: InflationInputs,
  months: number,
): CountryRuntimeState {
  let current = country;
  for (let month = 0; month < months; month += 1) {
    current = stepInflation(current, inputs, ENGINE_CONFIG).country;
  }
  return current;
}

describe("stepInflation — inercia", () => {
  it("sin presiones, retiene la fracción de inercia configurada y la explica como inercia", () => {
    const country: CountryRuntimeState = {
      ...withUnemployment(
        withCentralBankRate(withInflation(argCountry, 0.1), 0.1),
        neutral.unemploymentRate,
      ),
      structuralModifiers: [],
    };

    const { inflationMetric } = stepInflation(country, neutralInputs(country), ENGINE_CONFIG);
    const weeklyInertia = monthlyInertiaToWeekly(ENGINE_CONFIG.inflation.inertiaWeight);

    expect(inflationMetric.value).toBeCloseTo(weeklyInertia * 0.1, 12);
    expect(inflationMetric.drivers).toHaveLength(1);
    expect(inflationMetric.drivers[0]?.id).toBe("inertia");
    expect(inflationMetric.drivers[0]?.delta).toBeCloseTo(
      (weeklyInertia - 1) * 0.1,
      12,
    );
  });

  it("los drivers suman exactamente el cambio de la inflación", () => {
    const { inflationMetric } = stepInflation(
      braCountry,
      {
        monthlyGdpGrowth: 0.01,
        energyBottleneck: 0.5,
        globalOilPriceIndex: 150,
        exchangeRateDelta: 0.05,
      },
      ENGINE_CONFIG,
    );

    const sum = inflationMetric.drivers.reduce((total, driver) => total + driver.delta, 0);
    expect(Math.abs(sum - (inflationMetric.value - inflationMetric.previous))).toBeLessThan(1e-12);
  });
});

describe("stepInflation — presiones", () => {
  it("el crecimiento por encima de tendencia y el desempleo bajo presionan la demanda", () => {
    const calm = withCentralBankRate(withInflation(argCountry, 0.05), 0.05);
    const trendInputs = neutralInputs(calm);

    const slack = stepInflation(calm, trendInputs, ENGINE_CONFIG);
    const booming = stepInflation(
      calm,
      { ...trendInputs, monthlyGdpGrowth: trendInputs.monthlyGdpGrowth + 0.02 },
      ENGINE_CONFIG,
    );
    const tightLabor = stepInflation(
      withUnemployment(calm, neutral.unemploymentRate / 4),
      trendInputs,
      ENGINE_CONFIG,
    );

    const demand = (result: typeof slack): number =>
      result.inflationMetric.drivers.find((driver) => driver.id === "demand_pressure")?.delta ?? 0;

    expect(demand(booming)).toBeGreaterThan(demand(slack));
    expect(demand(tightLabor)).toBeGreaterThan(demand(slack));
    expect(demand(booming)).toBeGreaterThan(0);
  });

  it("el cuello de botella energético y el petróleo caro elevan el costo energético", () => {
    const calm = withCentralBankRate(withInflation(argCountry, 0.05), 0.05);
    const inputs = neutralInputs(calm);

    const bottlenecked = stepInflation(
      calm,
      { ...inputs, energyBottleneck: 1, globalOilPriceIndex: 200 },
      ENGINE_CONFIG,
    );
    const energyDriver = bottlenecked.inflationMetric.drivers.find(
      (driver) => driver.id === "energy_bottleneck",
    );

    expect(energyDriver?.delta).toBeGreaterThan(0);
    expect(bottlenecked.inflationMetric.value).toBeGreaterThan(
      stepInflation(calm, inputs, ENGINE_CONFIG).inflationMetric.value,
    );
    expect(
      stepInflation(calm, inputs, ENGINE_CONFIG).inflationMetric.drivers.find(
        (driver) => driver.id === "energy_bottleneck",
      ),
    ).toBeUndefined();
  });

  it("la depreciación cambiaria se transmite a precios", () => {
    const calm = withCentralBankRate(withInflation(braCountry, 0.05), 0.05);
    const inputs = neutralInputs(calm);

    const devalued = stepInflation(
      calm,
      { ...inputs, exchangeRateDelta: 0.1 },
      ENGINE_CONFIG,
    );
    const exchangeDriver = devalued.inflationMetric.drivers.find(
      (driver) => driver.id === "exchange_pass_through",
    );

    const weeklyPressure = 1 - monthlyInertiaToWeekly(ENGINE_CONFIG.inflation.inertiaWeight);
    expect(exchangeDriver?.delta).toBeCloseTo(
      ENGINE_CONFIG.inflation.exchangePassThrough *
        weeklyPressure *
        0.1 *
        ENGINE_CONFIG.time.weeksPerMonth,
      12,
    );
    expect(
      stepInflation(calm, { ...inputs, exchangeRateDelta: -0.05 }, ENGINE_CONFIG).inflationMetric
        .drivers.find((driver) => driver.id === "exchange_pass_through")?.delta,
    ).toBeLessThan(0);
  });

  it("una tasa real negativa presiona al alza en vez de frenar", () => {
    const country = withCentralBankRate(withInflation(braCountry, 0.2), 0.05);
    const { inflationMetric } = stepInflation(country, neutralInputs(country), ENGINE_CONFIG);
    const brake = inflationMetric.drivers.find((driver) => driver.id === "monetary_brake");

    expect(brake?.delta).toBeGreaterThan(0);
  });
});

describe("stepInflation — choque de petróleo", () => {
  it("un petróleo en 135 eleva la inflación entre 0.5 y 2.5 pp en doce meses (48 semanas)", () => {
    // Tasa neutral (real = 0) para aislar el canal energético del freno monetario.
    const calm = withCentralBankRate(withInflation(braCountry, 0.05), 0.05);
    const inputs = neutralInputs(calm);
    const shock: InflationInputs = { ...inputs, globalOilPriceIndex: 135 };

    let baseline = calm;
    let shocked = calm;
    for (let week = 0; week < 48; week += 1) {
      baseline = stepInflation(baseline, inputs, ENGINE_CONFIG).country;
      const result = stepInflation(shocked, shock, ENGINE_CONFIG);
      shocked = result.country;

      const energy = result.inflationMetric.drivers.find(
        (driver) => driver.id === "energy_bottleneck",
      );
      expect(energy?.delta).toBeGreaterThan(0);
    }

    const impact = shocked.economy.inflationRate - baseline.economy.inflationRate;
    expect(impact).toBeGreaterThanOrEqual(0.005);
    expect(impact).toBeLessThanOrEqual(0.025);
  });
});

describe("stepInflation — multi-tick con perfiles reales", () => {
  it("una tasa real positiva reduce progresivamente la inflación de ARG", () => {
    const country = withCentralBankRate(argCountry, 0.6);
    const inputs = neutralInputs(country);

    let current = country;
    for (let month = 0; month < 12; month += 1) {
      const { country: next, inflationMetric } = stepInflation(current, inputs, ENGINE_CONFIG);
      const brake = inflationMetric.drivers.find((driver) => driver.id === "monetary_brake");

      expect(brake?.delta).toBeLessThan(0);
      // Se permite tocar el piso de deflación sin volver a subir.
      expect(inflationMetric.value).toBeLessThanOrEqual(inflationMetric.previous);
      current = next;
    }

    expect(current.economy.inflationRate).toBeLessThan(country.economy.inflationRate);
  });

  it("una tasa real muy negativa con depreciación acelera la inflación de BRA", () => {
    const country = withCentralBankRate(braCountry, 0.02);
    const inputs: InflationInputs = {
      ...neutralInputs(country),
      exchangeRateDelta: 0.25,
    };

    let current = country;
    for (let month = 0; month < 6; month += 1) {
      const { country: next, inflationMetric } = stepInflation(current, inputs, ENGINE_CONFIG);
      expect(inflationMetric.value).toBeGreaterThan(inflationMetric.previous);
      current = next;
    }

    expect(current.economy.inflationRate).toBeGreaterThan(country.economy.inflationRate);
  });
});

describe("stepInflation — rango y seguridad numérica", () => {
  it("acota la inflación a [minRate, maxRate] y registra el recorte", () => {
    const deflating = withCentralBankRate(withInflation(braCountry, -0.0499), 1);
    const floor = stepInflation(deflating, neutralInputs(deflating), ENGINE_CONFIG);

    expect(floor.inflationMetric.value).toBe(ENGINE_CONFIG.inflation.minRate);
    expect(floor.inflationMetric.drivers.some((driver) => driver.id === "range_cap")).toBe(true);
    const floorSum = floor.inflationMetric.drivers.reduce((total, driver) => total + driver.delta, 0);
    expect(Math.abs(floorSum - (floor.inflationMetric.value - floor.inflationMetric.previous))).toBeLessThan(1e-12);

    const surging = withCentralBankRate(withInflation(braCountry, ENGINE_CONFIG.inflation.maxRate), 0);
    const ceiling = stepInflation(
      surging,
      {
        monthlyGdpGrowth: 0.5,
        energyBottleneck: 1,
        globalOilPriceIndex: 500,
        exchangeRateDelta: 10,
      },
      ENGINE_CONFIG,
    );

    expect(ceiling.inflationMetric.value).toBe(ENGINE_CONFIG.inflation.maxRate);
    expect(ceiling.inflationMetric.drivers.some((driver) => driver.id === "range_cap")).toBe(true);
  });

  it("no muta el país de entrada y es determinista", () => {
    const snapshot = JSON.parse(JSON.stringify(braCountry)) as CountryRuntimeState;
    const inputs = neutralInputs(braCountry);

    const first = stepInflation(braCountry, inputs, ENGINE_CONFIG);
    const second = stepInflation(braCountry, inputs, ENGINE_CONFIG);

    expect(braCountry).toEqual(snapshot);
    expect(first.country).not.toBe(braCountry);
    expect(first.country.economy).not.toBe(braCountry.economy);
    expect(first).toEqual(second);
    expect(first.country.economy.inflationRate).toBe(first.inflationMetric.value);
  });

  it("rechaza entradas no finitas", () => {
    const inputs = neutralInputs(braCountry);
    const nonFinite: InflationInputs[] = [
      { ...inputs, monthlyGdpGrowth: Number.NaN },
      { ...inputs, energyBottleneck: Number.POSITIVE_INFINITY },
      { ...inputs, globalOilPriceIndex: Number.NaN },
      { ...inputs, exchangeRateDelta: Number.NEGATIVE_INFINITY },
    ];

    for (const entry of nonFinite) {
      expect(() => stepInflation(braCountry, entry, ENGINE_CONFIG)).toThrow(RangeError);
    }
  });
});
