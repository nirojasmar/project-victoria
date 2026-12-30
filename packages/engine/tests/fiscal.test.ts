import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
} from "../src/schema/simulationState";
import {
  annualizeFiscalBalanceMetric,
  stepFiscal,
  type FiscalStepResult,
  type FiscalTradeInput,
} from "../src/systems/fiscal";

const colProfile = CountryProfileSchema.parse(COL);
const baseCountry = createInitialState(colProfile).country;
const baseGlobal = createInitialState(colProfile).global;

const NO_TARIFFS: FiscalTradeInput = { tariffRevenueMonthly: 0 };
const TICKS_PER_YEAR = ENGINE_CONFIG.time.ticksPerYear;

/** Copia el país con otras tasas de impuestos. */
function withTaxRates(
  country: CountryRuntimeState,
  income: number,
  corporate: number,
  consumption: number,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      taxRates: { ...country.fiscal.taxRates, income, corporate, consumption },
    },
  };
}

/** Copia el país con el mismo gasto en todas las partidas del presupuesto. */
function withBudget(country: CountryRuntimeState, share: number): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      budgetPctGdp: {
        infrastructure: share,
        education: share,
        healthAndSocial: share,
        researchAndDev: share,
        defense: share,
        adminAndJustice: share,
      },
    },
  };
}

/** Copia el país con otro nivel de deuda y su ratio coherente con el PIB. */
function withDebt(
  country: CountryRuntimeState,
  debtBillionsUsd: number,
  debtToGdpRatio: number,
): CountryRuntimeState {
  return {
    ...country,
    fiscal: {
      ...country.fiscal,
      debtBillionsUsd,
      debtToGdpRatio,
    },
  };
}

/** Copia el país con otra informalidad. */
function withInformality(
  country: CountryRuntimeState,
  informalityRate: number,
): CountryRuntimeState {
  return {
    ...country,
    economy: { ...country.economy, informalityRate },
  };
}

/** Copia el país con otra inflación anual. */
function withInflation(
  country: CountryRuntimeState,
  inflationRate: number,
): CountryRuntimeState {
  return {
    ...country,
    economy: { ...country.economy, inflationRate },
  };
}

/** Copia el país como emisor de la divisa de reserva. */
function withReserveCurrency(country: CountryRuntimeState): CountryRuntimeState {
  return {
    ...country,
    fiscal: { ...country.fiscal, isReserveCurrency: true },
  };
}

/** Copia el país sin deuda y con la tasa libre de riesgo como rendimiento. */
function withZeroDebt(country: CountryRuntimeState): CountryRuntimeState {
  return {
    ...country,
    fiscal: { ...country.fiscal, debtBillionsUsd: 0, debtToGdpRatio: 0, bondYield10y: 0.015 },
  };
}

/** Corre `months` ticks fiscales sobre el mismo país. */
function runFiscal(
  country: CountryRuntimeState,
  months: number,
  global: GlobalEnvironmentState = baseGlobal,
  tradeResult: FiscalTradeInput = NO_TARIFFS,
): FiscalStepResult {
  let result = stepFiscal(country, global, tradeResult, ENGINE_CONFIG);
  for (let month = 1; month < months; month += 1) {
    result = stepFiscal(result.country, global, tradeResult, ENGINE_CONFIG);
  }
  return result;
}

/** Suma de los drivers de una métrica. */
function driverSum(metric: { drivers: ReadonlyArray<{ delta: number }> }): number {
  return metric.drivers.reduce((total, driver) => total + driver.delta, 0);
}

describe("stepFiscal — flujos y deuda", () => {
  it("actualiza saldo, deuda, ratio, rendimiento y calificación con trazabilidad", () => {
    const result = stepFiscal(
      baseCountry,
      baseGlobal,
      { tariffRevenueMonthly: 0.5 },
      ENGINE_CONFIG,
    );
    const { country } = result;

    expect(country.lastFiscalBalanceBillions).toBe(result.fiscalBalanceMetric.value);
    expect(country.fiscal.debtToGdpRatio).toBe(result.debtToGdpRatioMetric.value);
    expect(country.fiscal.bondYield10y).toBe(result.bondYield10yMetric.value);

    expect(country.fiscal.debtBillionsUsd).toBeCloseTo(
      Math.max(
        ENGINE_CONFIG.fiscal.minDebtBillions,
        baseCountry.fiscal.debtBillionsUsd - country.lastFiscalBalanceBillions,
      ),
      9,
    );
    expect(country.fiscal.debtToGdpRatio).toBeCloseTo(
      country.fiscal.debtBillionsUsd / country.economy.gdpBillionsUsd,
      9,
    );

    expect(Number.isInteger(country.fiscal.creditRatingScore)).toBe(true);
    expect(country.fiscal.creditRatingScore).toBeGreaterThanOrEqual(1);
    expect(country.fiscal.creditRatingScore).toBeLessThanOrEqual(18);
    expect(country.fiscal.creditRating.length).toBeGreaterThan(0);

    const tariffDriver = result.fiscalBalanceMetric.drivers.find(
      (driver) => driver.id === "tariff_revenue",
    );
    expect(tariffDriver?.delta).toBe(0.5);
  });

  it("los aranceles se suman al saldo y no pueden ser negativos", () => {
    const without = runFiscal(baseCountry, 1);
    const withTariff = runFiscal(baseCountry, 1, baseGlobal, {
      tariffRevenueMonthly: 2,
    });
    const withNegative = runFiscal(baseCountry, 1, baseGlobal, {
      tariffRevenueMonthly: -2,
    });

    expect(withTariff.fiscalBalanceMetric.value - without.fiscalBalanceMetric.value).toBeCloseTo(
      2,
      9,
    );
    expect(withNegative.fiscalBalanceMetric.value).toBe(without.fiscalBalanceMetric.value);
  });

  it("el gasto presupuestado y el servicio de intereses restan del saldo", () => {
    const noBudget = runFiscal(withBudget(baseCountry, 0), 1);
    const withFullBudget = runFiscal(baseCountry, 1);

    const budgetShare =
      baseCountry.fiscal.budgetPctGdp.infrastructure +
      baseCountry.fiscal.budgetPctGdp.education +
      baseCountry.fiscal.budgetPctGdp.healthAndSocial +
      baseCountry.fiscal.budgetPctGdp.researchAndDev +
      baseCountry.fiscal.budgetPctGdp.defense +
      baseCountry.fiscal.budgetPctGdp.adminAndJustice;
    const expectedSpending =
      (baseCountry.economy.gdpBillionsUsd * budgetShare) / TICKS_PER_YEAR;
    expect(
      noBudget.fiscalBalanceMetric.value - withFullBudget.fiscalBalanceMetric.value,
    ).toBeCloseTo(expectedSpending, 9);

    const interestDriver = withFullBudget.fiscalBalanceMetric.drivers.find(
      (driver) => driver.id === "interest_service",
    );
    expect(interestDriver?.delta).toBeCloseTo(
      -(baseCountry.fiscal.debtBillionsUsd * baseCountry.fiscal.bondYield10y) /
        TICKS_PER_YEAR,
      9,
    );
  });
});

describe("stepFiscal — informalidad y riesgo", () => {
  it("menos informalidad recauda más sin cambiar las tasas", () => {
    const formal = runFiscal(withInformality(baseCountry, 0.1), 1);
    const informal = runFiscal(withInformality(baseCountry, 0.8), 1);

    expect(formal.fiscalBalanceMetric.value).toBeGreaterThan(
      informal.fiscalBalanceMetric.value,
    );
    expect(formal.country.fiscal.taxRates).toEqual(baseCountry.fiscal.taxRates);

    const revenueOf = (metric: FiscalStepResult["fiscalBalanceMetric"]): number =>
      metric.drivers
        .filter(
          (driver) =>
            driver.id === "income_tax" ||
            driver.id === "corporate_tax" ||
            driver.id === "consumption_tax" ||
            driver.id === "extractive_revenue" ||
            driver.id === "other_revenue" ||
            driver.id === "tariff_revenue",
        )
        .reduce((total, driver) => total + driver.delta, 0);

    expect(revenueOf(formal.fiscalBalanceMetric)).toBeGreaterThan(
      revenueOf(informal.fiscalBalanceMetric),
    );
  });

  it("un déficit crónico eleva deuda/PIB y rendimiento y empeora la calificación", () => {
    const stressed = withTaxRates(withBudget(baseCountry, 0.1), 0, 0, 0);
    const initialRatio = stressed.fiscal.debtToGdpRatio;
    const initialYield = stressed.fiscal.bondYield10y;
    const initialScore = stressed.fiscal.creditRatingScore;

    const result = runFiscal(stressed, 240);
    const { fiscal } = result.country;

    expect(fiscal.debtToGdpRatio).toBeGreaterThan(initialRatio);
    expect(fiscal.bondYield10y).toBeGreaterThan(initialYield);
    expect(fiscal.creditRatingScore).toBeGreaterThan(initialScore);
    expect(fiscal.creditRatingScore).toBeLessThanOrEqual(18);
    expect(Number.isFinite(fiscal.debtBillionsUsd)).toBe(true);
  });

  it("más deuda eleva de forma monótona la prima de riesgo y la nota", () => {
    const gdp = baseCountry.economy.gdpBillionsUsd;
    const lowYieldBase = {
      ...baseCountry,
      fiscal: { ...baseCountry.fiscal, bondYield10y: 0.04, creditRatingScore: 5 },
    };
    const ratios = [0.3, 0.8, 1.2, 1.8, 2.6];
    const scores = ratios.map((ratio) => {
      const result = runFiscal(withDebt(lowYieldBase, ratio * gdp, ratio), 48);
      return result.country.fiscal.creditRatingScore;
    });

    for (let index = 1; index < scores.length; index += 1) {
      expect(scores[index]).toBeGreaterThanOrEqual(scores[index - 1] as number);
    }
    expect(scores[scores.length - 1]).toBeGreaterThan(scores[0] as number);
  });

  it("un emisor de reserva no alimenta una espiral aunque la tasa global siga su bono", () => {
    const gdp = baseCountry.economy.gdpBillionsUsd;
    let country = withReserveCurrency(withDebt(baseCountry, 0.8 * gdp, 0.8));
    let global = baseGlobal;

    // Peor caso: la tasa global se copia del bono del propio emisor cada mes.
    for (let month = 0; month < 240; month += 1) {
      const result = stepFiscal(country, global, NO_TARIFFS, ENGINE_CONFIG);
      country = result.country;
      global = { ...global, globalRiskFreeRate: country.fiscal.bondYield10y };
    }

    expect(Number.isFinite(country.fiscal.bondYield10y)).toBe(true);
    expect(country.fiscal.bondYield10y).toBeLessThan(0.1);

    // La base fija no elimina la sensibilidad a deuda ni a inflación.
    const feedbackGlobal = { ...baseGlobal, globalRiskFreeRate: 0.5 };
    const lowDebt = stepFiscal(
      withReserveCurrency(withDebt(baseCountry, 0.3 * gdp, 0.3)),
      feedbackGlobal,
      NO_TARIFFS,
      ENGINE_CONFIG,
    );
    const highDebt = stepFiscal(
      withReserveCurrency(withDebt(baseCountry, 2.6 * gdp, 2.6)),
      feedbackGlobal,
      NO_TARIFFS,
      ENGINE_CONFIG,
    );
    const lowInflation = stepFiscal(
      withReserveCurrency(withInflation(baseCountry, 0.02)),
      feedbackGlobal,
      NO_TARIFFS,
      ENGINE_CONFIG,
    );
    const highInflation = stepFiscal(
      withReserveCurrency(withInflation(baseCountry, 0.2)),
      feedbackGlobal,
      NO_TARIFFS,
      ENGINE_CONFIG,
    );

    expect(highDebt.country.fiscal.bondYield10y).toBeGreaterThan(
      lowDebt.country.fiscal.bondYield10y,
    );
    expect(highInflation.country.fiscal.bondYield10y).toBeGreaterThan(
      lowInflation.country.fiscal.bondYield10y,
    );

    // El emisor de reserva ignora el benchmark externo: solo cuenta su base fija.
    const benchmarkCountry = withReserveCurrency(withDebt(baseCountry, 0.8 * gdp, 0.8));
    const lowBenchmark = stepFiscal(
      benchmarkCountry,
      { ...baseGlobal, globalRiskFreeRate: 0.05 },
      NO_TARIFFS,
      ENGINE_CONFIG,
    );
    const highBenchmark = stepFiscal(
      benchmarkCountry,
      { ...baseGlobal, globalRiskFreeRate: 0.5 },
      NO_TARIFFS,
      ENGINE_CONFIG,
    );
    expect(highBenchmark.country.fiscal.bondYield10y).toBe(
      lowBenchmark.country.fiscal.bondYield10y,
    );

    expect(
      Math.abs(
        driverSum(highDebt.bondYield10yMetric) -
          (highDebt.bondYield10yMetric.value - highDebt.bondYield10yMetric.previous),
      ),
    ).toBeLessThan(1e-6);
  });

  it("sin deuda y con riesgo bajo la calificación es AAA", () => {
    const safe = withInflation(withZeroDebt(baseCountry), 0);
    const result = runFiscal(safe, 1);

    expect(result.country.fiscal.creditRatingScore).toBe(1);
    expect(result.country.fiscal.creditRating).toBe("AAA");
    // El stock arranca en 0; un solo mes de gasto deja un déficit pequeño.
    expect(result.country.fiscal.debtToGdpRatio).toBeLessThan(0.01);
  });
});

describe("stepFiscal — ingresos data-driven", () => {
  it("suma los ingresos estructurales del perfil como driver other_revenue", () => {
    const result = stepFiscal(baseCountry, baseGlobal, NO_TARIFFS, ENGINE_CONFIG);
    const otherDriver = result.fiscalBalanceMetric.drivers.find(
      (driver) => driver.id === "other_revenue",
    );

    expect(otherDriver?.delta).toBeCloseTo(
      (baseCountry.economy.gdpBillionsUsd * baseCountry.fiscal.otherRevenuePctGdp) /
        TICKS_PER_YEAR,
      9,
    );
    expect(otherDriver?.label).toBe("Contribuciones sociales y otros ingresos");
  });

  it("subir el IVA de 0.10 a 0.20 eleva de forma trazable la recaudación", () => {
    const taxes = baseCountry.fiscal.taxRates;
    const low = runFiscal(withTaxRates(baseCountry, taxes.income, taxes.corporate, 0.1), 1);
    const high = runFiscal(withTaxRates(baseCountry, taxes.income, taxes.corporate, 0.2), 1);

    const consumptionDelta = (metric: FiscalStepResult["fiscalBalanceMetric"]): number =>
      metric.drivers.find((driver) => driver.id === "consumption_tax")?.delta ?? 0;

    const expectedIncrease =
      (baseCountry.economy.gdpBillionsUsd *
        0.1 *
        ENGINE_CONFIG.fiscal.revenueWeights.consumption) /
      TICKS_PER_YEAR;

    expect(consumptionDelta(high.fiscalBalanceMetric)).toBeCloseTo(
      consumptionDelta(low.fiscalBalanceMetric) + expectedIncrease,
      9,
    );
    expect(high.fiscalBalanceMetric.value).toBeGreaterThan(
      low.fiscalBalanceMetric.value + expectedIncrease * 0.99,
    );
  });
});

describe("stepFiscal — bordes y propiedades del motor", () => {
  it("un superávit amortiza la deuda y la deja en el piso 0 sin NaN", () => {
    const rich = withTaxRates(withBudget(withDebt(baseCountry, 5, 5 / 318.52), 0), 0.6, 0.6, 0.6);
    const initialScore = rich.fiscal.creditRatingScore;
    const initialYield = rich.fiscal.bondYield10y;

    const result = runFiscal(rich, 240);
    const { fiscal } = result.country;

    expect(fiscal.debtBillionsUsd).toBe(0);
    expect(fiscal.debtToGdpRatio).toBe(0);
    expect(fiscal.bondYield10y).toBeLessThan(initialYield);
    expect(fiscal.creditRatingScore).toBeLessThan(initialScore);
    expect(Number.isFinite(fiscal.bondYield10y)).toBe(true);
  });

  it("acota el rendimiento y sobrevive a estrés extremo sin Infinity", () => {
    const stressed = withTaxRates(withBudget(baseCountry, 0.1), 0, 0, 0);
    const result = runFiscal(stressed, 480);
    const { fiscal } = result.country;

    expect(Number.isFinite(fiscal.debtBillionsUsd)).toBe(true);
    expect(Number.isFinite(fiscal.debtToGdpRatio)).toBe(true);
    expect(Number.isFinite(fiscal.bondYield10y)).toBe(true);
    expect(fiscal.bondYield10y).toBeLessThanOrEqual(1);
    expect(fiscal.creditRatingScore).toBe(18);
  });

  it("acota debtToGdpRatio al techo soberano con driver debt_restructuring_cap trazable", () => {
    const gdp = baseCountry.economy.gdpBillionsUsd;
    const cappedRatio = ENGINE_CONFIG.fiscal.maxDebtToGdpRatio;
    const atCap = withTaxRates(withBudget(baseCountry, 0.1), 0, 0, 0);
    let country = withDebt(atCap, cappedRatio * gdp, cappedRatio);
    let result = stepFiscal(country, baseGlobal, NO_TARIFFS, ENGINE_CONFIG);

    // Un mes de déficit intenta superar el techo: debe quedar acotado a 5× PIB.
    const capDriver = result.debtToGdpRatioMetric.drivers.find(
      (driver) => driver.id === "debt_restructuring_cap",
    );
    expect(capDriver).toBeDefined();
    expect(capDriver?.delta).toBeLessThan(0);
    expect(result.country.fiscal.debtToGdpRatio).toBeLessThanOrEqual(cappedRatio);
    expect(result.country.fiscal.debtToGdpRatio).toBeCloseTo(cappedRatio, 9);
    expect(
      Math.abs(
        driverSum(result.debtToGdpRatioMetric) -
          (result.debtToGdpRatioMetric.value - result.debtToGdpRatioMetric.previous),
      ),
    ).toBeLessThan(1e-6);

    // Bajo el techo el driver no aparece y el ratio se comporta como siempre.
    country = withDebt(baseCountry, 0.5 * gdp, 0.5);
    result = stepFiscal(country, baseGlobal, NO_TARIFFS, ENGINE_CONFIG);
    expect(
      result.debtToGdpRatioMetric.drivers.some((driver) => driver.id === "debt_restructuring_cap"),
    ).toBe(false);
    expect(result.country.fiscal.debtToGdpRatio).toBeLessThan(cappedRatio);
  });

  it("un PIB no positivo no produce NaN ni Infinity", () => {
    const collapsed: CountryRuntimeState = {
      ...baseCountry,
      economy: { ...baseCountry.economy, gdpBillionsUsd: 0 },
    };
    const result = runFiscal(collapsed, 1);

    expect(Number.isFinite(result.country.fiscal.debtBillionsUsd)).toBe(true);
    expect(Number.isFinite(result.country.fiscal.debtToGdpRatio)).toBe(true);
    expect(Number.isFinite(result.country.fiscal.bondYield10y)).toBe(true);
    expect(Number.isFinite(result.fiscalBalanceMetric.value)).toBe(true);
  });

  it("rechaza entradas no finitas en lugar de propagar NaN", () => {
    const brokenGdp: CountryRuntimeState = {
      ...baseCountry,
      economy: { ...baseCountry.economy, gdpBillionsUsd: Number.NaN },
    };
    expect(() => stepFiscal(brokenGdp, baseGlobal, NO_TARIFFS, ENGINE_CONFIG)).toThrow(
      RangeError,
    );

    expect(() =>
      stepFiscal(
        baseCountry,
        baseGlobal,
        { tariffRevenueMonthly: Number.POSITIVE_INFINITY },
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
  });

  it("no muta las entradas y es determinista", () => {
    const countrySnapshot = JSON.parse(JSON.stringify(baseCountry)) as CountryRuntimeState;
    const globalSnapshot = JSON.parse(JSON.stringify(baseGlobal)) as GlobalEnvironmentState;

    const first = stepFiscal(baseCountry, baseGlobal, { tariffRevenueMonthly: 1 }, ENGINE_CONFIG);
    const second = stepFiscal(baseCountry, baseGlobal, { tariffRevenueMonthly: 1 }, ENGINE_CONFIG);

    expect(baseCountry).toEqual(countrySnapshot);
    expect(baseGlobal).toEqual(globalSnapshot);
    expect(first.country).not.toBe(baseCountry);
    expect(first.country.fiscal).not.toBe(baseCountry.fiscal);
    expect(first).toEqual(second);
  });

  it("los drivers suman exactamente el cambio de las tres métricas", () => {
    const result = stepFiscal(
      withTaxRates(withBudget(baseCountry, 0.1), 0, 0, 0),
      baseGlobal,
      { tariffRevenueMonthly: 1 },
      ENGINE_CONFIG,
    );

    for (const metric of [
      result.fiscalBalanceMetric,
      result.debtToGdpRatioMetric,
      result.bondYield10yMetric,
    ]) {
      expect(Math.abs(driverSum(metric) - (metric.value - metric.previous))).toBeLessThan(1e-6);
    }
  });

  it("annualizeFiscalBalanceMetric escala la métrica semanal por ticksPerYear preservando la suma de drivers", () => {
    const result = stepFiscal(baseCountry, baseGlobal, { tariffRevenueMonthly: 0.2 }, ENGINE_CONFIG);
    const annualized = annualizeFiscalBalanceMetric(result.fiscalBalanceMetric, ENGINE_CONFIG);
    const factor = ENGINE_CONFIG.time.ticksPerYear;

    expect(annualized.value).toBeCloseTo(result.fiscalBalanceMetric.value * factor, 6);
    expect(annualized.previous).toBeCloseTo(result.fiscalBalanceMetric.previous * factor, 6);
    expect(annualized.drivers).toHaveLength(result.fiscalBalanceMetric.drivers.length);
    expect(Math.abs(driverSum(annualized) - (annualized.value - annualized.previous))).toBeLessThan(
      1e-6,
    );
  });
});
