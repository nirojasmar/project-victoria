import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import DEU from "../../data/countries/DEU.json";
import JPN from "../../data/countries/JPN.json";
import SAU from "../../data/countries/SAU.json";
import ARG from "../../data/countries/ARG.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { INITIAL_GLOBAL_ENVIRONMENT, createInitialState } from "../src/core/initState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
} from "../src/schema/simulationState";
import {
  stepReservesAndExchangeRate,
  stepTrade,
  type TradeStepResult,
} from "../src/systems/trade";

function loadCountry(facts: unknown): CountryRuntimeState {
  return createInitialState(CountryProfileSchema.parse(facts)).country;
}

function runTrade(
  country: CountryRuntimeState,
  global: GlobalEnvironmentState = INITIAL_GLOBAL_ENVIRONMENT,
  months = 1,
): TradeStepResult {
  let result = stepTrade(country, global, ENGINE_CONFIG);
  for (let month = 1; month < months; month += 1) {
    result = stepTrade(result.country, global, ENGINE_CONFIG);
  }
  return result;
}

function withTariffRate(country: CountryRuntimeState, rate: number): CountryRuntimeState {
  return { ...country, trade: { ...country.trade, avgTariffRate: rate } };
}

function withExchangeRate(country: CountryRuntimeState, index: number): CountryRuntimeState {
  return { ...country, economy: { ...country.economy, exchangeRateIndex: index } };
}

function withReserves(country: CountryRuntimeState, reserves: number): CountryRuntimeState {
  return { ...country, fiscal: { ...country.fiscal, reservesBillionsUsd: reserves } };
}

function withImports(country: CountryRuntimeState, imports: number): CountryRuntimeState {
  return { ...country, trade: { ...country.trade, importsBillionsUsd: imports } };
}

function withGlobal(
  overrides: Partial<GlobalEnvironmentState>,
): GlobalEnvironmentState {
  return { ...INITIAL_GLOBAL_ENVIRONMENT, ...overrides };
}

function withCentralBankRate(country: CountryRuntimeState, rate: number): CountryRuntimeState {
  return { ...country, economy: { ...country.economy, centralBankRate: rate } };
}

const COL_COUNTRY = loadCountry(COL);

describe("stepTrade — flujos y trazabilidad", () => {
  it("no muta el país, es determinista y actualiza el saldo del último tick", () => {
    const snapshot = JSON.parse(JSON.stringify(COL_COUNTRY)) as CountryRuntimeState;

    const first = stepTrade(COL_COUNTRY, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);
    const second = stepTrade(COL_COUNTRY, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);

    expect(COL_COUNTRY).toEqual(snapshot);
    expect(first).toEqual(second);
    expect(first.country).not.toBe(COL_COUNTRY);
    expect(first.country.trade).not.toBe(COL_COUNTRY.trade);
    expect(first.country.economy).not.toBe(COL_COUNTRY.economy);
    expect(first.country.fiscal).not.toBe(COL_COUNTRY.fiscal);

    expect(first.country.lastTradeBalanceBillions).toBe(first.tradeBalanceMonthly);
    expect(first.country.trade.exportsBillionsUsd).toBeGreaterThanOrEqual(0);
    expect(first.country.trade.importsBillionsUsd).toBeGreaterThanOrEqual(0);
    expect(first.country.economy.exchangeRateIndex).toBeGreaterThan(0);
  });

  it("la recaudación arancelaria es el flujo importado semanal por el arancel", () => {
    const result = stepTrade(COL_COUNTRY, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);
    const expected =
      (result.country.trade.importsBillionsUsd / ENGINE_CONFIG.time.ticksPerYear) *
      COL_COUNTRY.trade.avgTariffRate;

    expect(result.tariffRevenueMonthly).toBeCloseTo(expected, 12);
  });

  it("los drivers explican exactamente el cambio de las tres métricas", () => {
    const result = stepTrade(COL_COUNTRY, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);

    for (const metric of [
      result.tradeBalanceMetric,
      result.tariffRevenueMetric,
      result.exchangeRateMetric,
    ]) {
      const sum = metric.drivers.reduce((total, driver) => total + driver.delta, 0);
      expect(Math.abs(sum - (metric.value - metric.previous))).toBeLessThan(1e-9);
    }
  });
});

describe("stepTrade — exportaciones e importaciones", () => {
  it("una subida del petróleo mejora las exportaciones de SAU y COL mucho más que las de JPN o DEU", () => {
    const shock = withGlobal({ globalOilPriceIndex: 150 });
    // Crecimiento exportador atribuible solo al petróleo, aislado del resto de drivers.
    const oilGrowthFor = (facts: unknown): number => {
      const country = loadCountry(facts);
      const result = stepTrade(country, shock, ENGINE_CONFIG);
      const driver = result.tradeBalanceMetric.drivers.find((entry) => entry.id === "oil_price");
      return (driver?.delta ?? 0) / (country.trade.exportsBillionsUsd / 12);
    };
    const sau = oilGrowthFor(SAU);
    const col = oilGrowthFor(COL);
    const jpn = oilGrowthFor(JPN);
    const deu = oilGrowthFor(DEU);

    expect(sau).toBeGreaterThan(deu * 5);
    expect(sau).toBeGreaterThan(jpn * 5);
    expect(col).toBeGreaterThan(deu * 5);
    expect(col).toBeGreaterThan(jpn * 5);
    expect(sau).toBeGreaterThan(col);

    for (const facts of [SAU, COL]) {
      const baseline = stepTrade(loadCountry(facts), INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);
      const shocked = stepTrade(loadCountry(facts), shock, ENGINE_CONFIG);
      expect(shocked.tradeBalanceMonthly).toBeGreaterThan(baseline.tradeBalanceMonthly);
    }
  });

  it("un petróleo alto sostenido converge a un nivel finito en vez de crecer sin límite", () => {
    const shock = withGlobal({ globalOilPriceIndex: 1000 });
    const result = runTrade(COL_COUNTRY, shock, 240);
    const anchor =
      COL_COUNTRY.economy.gdpBillionsUsd * COL_COUNTRY.baselineExportGdpShare;

    expect(Number.isFinite(result.country.trade.exportsBillionsUsd)).toBe(true);
    expect(result.country.trade.exportsBillionsUsd).toBeLessThan(anchor * 1.6);
  });

  it("un arancel alto reduce las importaciones y aumenta la recaudación arancelaria", () => {
    const low = stepTrade(withTariffRate(COL_COUNTRY, 0.02), INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);
    const high = stepTrade(withTariffRate(COL_COUNTRY, 0.2), INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);

    expect(high.country.trade.importsBillionsUsd).toBeLessThan(
      low.country.trade.importsBillionsUsd,
    );
    expect(high.tariffRevenueMonthly).toBeGreaterThan(low.tariffRevenueMonthly);

    const lowDriver = low.tradeBalanceMetric.drivers.find((driver) => driver.id === "tariffs");
    const highDriver = high.tradeBalanceMetric.drivers.find((driver) => driver.id === "tariffs");
    expect(lowDriver?.delta).toBeLessThan(0);
    expect(highDriver?.delta).toBeGreaterThan(0);
  });

  it("una moneda depreciada abarata las exportaciones y encarece las importaciones", () => {
    const base = stepTrade(COL_COUNTRY, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);
    const depreciated = stepTrade(
      withExchangeRate(COL_COUNTRY, 150),
      INITIAL_GLOBAL_ENVIRONMENT,
      ENGINE_CONFIG,
    );

    expect(depreciated.country.trade.exportsBillionsUsd).toBeGreaterThan(
      base.country.trade.exportsBillionsUsd,
    );
    expect(depreciated.country.trade.importsBillionsUsd).toBeLessThan(
      base.country.trade.importsBillionsUsd,
    );
    expect(depreciated.tradeBalanceMonthly).toBeGreaterThan(base.tradeBalanceMonthly);

    const exchangeDriver = depreciated.tradeBalanceMetric.drivers.find(
      (driver) => driver.id === "exchange_competitiveness",
    );
    expect(exchangeDriver?.delta).toBeGreaterThan(0);
  });
  it("cuando el piso en 0 recorta un flujo, el saldo y sus drivers siguen cuadrando", () => {
    const collapsed: CountryRuntimeState = { ...COL_COUNTRY, lastMonthlyGdpGrowth: -5 };
    const result = stepTrade(collapsed, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);

    expect(result.country.trade.importsBillionsUsd).toBe(0);
    const floor = result.tradeBalanceMetric.drivers.find((driver) => driver.id === "floor_cap");
    expect(floor).toBeDefined();
    expect(result.tradeBalanceMetric.value).toBeCloseTo(result.tradeBalanceMonthly, 12);
    const sum = result.tradeBalanceMetric.drivers.reduce(
      (total, driver) => total + driver.delta,
      0,
    );
    expect(
      Math.abs(sum - (result.tradeBalanceMetric.value - result.tradeBalanceMetric.previous)),
    ).toBeLessThan(1e-9);
    expect(Number.isFinite(result.tradeBalanceMonthly)).toBe(true);
  });
});

describe("stepTrade — tipo de cambio y reservas", () => {
  it("un déficit comercial persistente deprecia el índice mes a mes", () => {
    let country = {
      ...COL_COUNTRY,
      trade: { ...COL_COUNTRY.trade, exportsBillionsUsd: 12, importsBillionsUsd: 24 },
      baselineExportGdpShare: 12 / COL_COUNTRY.economy.gdpBillionsUsd,
      baselineImportGdpShare: 24 / COL_COUNTRY.economy.gdpBillionsUsd,
    };
    const initialIndex = country.economy.exchangeRateIndex;
    let result = stepTrade(country, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);

    for (let month = 0; month < 24; month += 1) {
      expect(result.tradeBalanceMonthly).toBeLessThan(0);
      expect(result.exchangeRateDelta).toBeGreaterThan(0);
      expect(result.exchangeRateMetric.value).toBeGreaterThan(
        result.exchangeRateMetric.previous,
      );

      const balanceDriver = result.exchangeRateMetric.drivers.find(
        (driver) => driver.id === "trade_balance",
      );
      expect(balanceDriver?.delta).toBeGreaterThan(0);

      country = result.country;
      result = stepTrade(country, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);
    }

    expect(result.country.economy.exchangeRateIndex).toBeGreaterThan(initialIndex);
  });

  it("con reservas casi agotadas la depreciación se acelera y las reservas no son negativas", () => {
    const deficitCountry = {
      ...COL_COUNTRY,
      trade: { ...COL_COUNTRY.trade, exportsBillionsUsd: 12, importsBillionsUsd: 24 },
      baselineExportGdpShare: 12 / COL_COUNTRY.economy.gdpBillionsUsd,
      baselineImportGdpShare: 24 / COL_COUNTRY.economy.gdpBillionsUsd,
    };
    const scarce = stepTrade(withReserves(deficitCountry, 0.05), INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);
    const ample = stepTrade(withReserves(deficitCountry, 100), INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG);

    expect(scarce.exchangeRateDelta).toBeGreaterThan(ample.exchangeRateDelta);
    expect(scarce.country.fiscal.reservesBillionsUsd).toBe(0);
    expect(scarce.country.fiscal.reservesBillionsUsd).toBeGreaterThanOrEqual(0);

    const warning = scarce.exchangeRateMetric.drivers.find(
      (driver) => driver.id === "reserves_warning",
    );
    expect(warning?.delta).toBeGreaterThan(0);
    const ampleWarning = ample.exchangeRateMetric.drivers.find(
      (driver) => driver.id === "reserves_warning",
    );
    expect(ampleWarning).toBeUndefined();
  });

  it("el umbral de reservas escala con el tamaño de las importaciones", () => {
    const small = stepTrade(
      withImports(withReserves(COL_COUNTRY, 8), 60),
      INITIAL_GLOBAL_ENVIRONMENT,
      ENGINE_CONFIG,
    );
    const large = stepTrade(
      withImports(withReserves(COL_COUNTRY, 8), 100),
      INITIAL_GLOBAL_ENVIRONMENT,
      ENGINE_CONFIG,
    );

    expect(
      small.exchangeRateMetric.drivers.find((driver) => driver.id === "reserves_warning"),
    ).toBeUndefined();
    const warning = large.exchangeRateMetric.drivers.find(
      (driver) => driver.id === "reserves_warning",
    );
    expect(warning?.delta).toBeGreaterThan(0);
  });

  it("mantiene índices y flujos finitos y positivos con entradas extremas", () => {
    let country = withReserves(
      withExchangeRate(COL_COUNTRY, 1e6),
      0,
    );
    country = { ...country, lastMonthlyGdpGrowth: 0.15 };

    let result = stepTrade(
      country,
      withGlobal({ globalOilPriceIndex: 1e6, globalDemandGrowthAnnual: 5 }),
      ENGINE_CONFIG,
    );

    for (let month = 0; month < 24; month += 1) {
      result = stepTrade(
        result.country,
        withGlobal({ globalOilPriceIndex: 1e6, globalDemandGrowthAnnual: 5 }),
        ENGINE_CONFIG,
      );
    }

    expect(Number.isFinite(result.country.trade.exportsBillionsUsd)).toBe(true);
    expect(Number.isFinite(result.country.trade.importsBillionsUsd)).toBe(true);
    expect(Number.isFinite(result.country.economy.exchangeRateIndex)).toBe(true);
    expect(Number.isFinite(result.country.fiscal.reservesBillionsUsd)).toBe(true);
    expect(Number.isFinite(result.tradeBalanceMonthly)).toBe(true);
    expect(Number.isFinite(result.tariffRevenueMonthly)).toBe(true);
    expect(result.country.economy.exchangeRateIndex).toBeGreaterThan(0);
    expect(result.country.fiscal.reservesBillionsUsd).toBeGreaterThanOrEqual(0);
  });

  it("una divisa de reserva con déficit persistente no deriva de su ancla", () => {
    const usa = loadCountry(USA);
    const result = runTrade(usa, INITIAL_GLOBAL_ENVIRONMENT, 120);

    expect(result.country.economy.exchangeRateIndex).toBeGreaterThanOrEqual(75);
    expect(result.country.economy.exchangeRateIndex).toBeLessThanOrEqual(130);
    expect(
      result.exchangeRateMetric.drivers.some(
        (driver) => driver.id === "reserve_currency_buffer",
      ),
    ).toBe(true);
  });

  it("la reversión PPP empuja el índice hacia su paridad con traza propia", () => {
    const pppDriver = (result: TradeStepResult): number | undefined =>
      result.exchangeRateMetric.drivers.find((driver) => driver.id === "ppp_reversion")
        ?.delta;

    const overvalued = stepTrade(
      withExchangeRate(COL_COUNTRY, 50),
      INITIAL_GLOBAL_ENVIRONMENT,
      ENGINE_CONFIG,
    );
    const undervalued = stepTrade(
      withExchangeRate(COL_COUNTRY, 500),
      INITIAL_GLOBAL_ENVIRONMENT,
      ENGINE_CONFIG,
    );

    // Por debajo de la paridad el índice debe depreciarse; por encima, apreciarse.
    expect(pppDriver(overvalued)).toBeGreaterThan(0);
    expect(pppDriver(undervalued)).toBeLessThan(0);
    expect(undervalued.country.economy.exchangeRateIndex).toBeLessThan(
      withExchangeRate(COL_COUNTRY, 500).economy.exchangeRateIndex,
    );
    // En el ancla (100) no hay fuerza de reversión.
    expect(
      pppDriver(stepTrade(COL_COUNTRY, INITIAL_GLOBAL_ENVIRONMENT, ENGINE_CONFIG)),
    ).toBeUndefined();
  });

  it("conserva la traza de drivers cuando el ajuste neto es cero", () => {
    const base = withExchangeRate(COL_COUNTRY, 100);
    const inflationRate = ENGINE_CONFIG.trade.globalInflationAnchor;
    const country: CountryRuntimeState = {
      ...base,
      economy: {
        ...base.economy,
        gdpBillionsUsd: 1,
        inflationRate,
        centralBankRate: inflationRate + 0.5,
      },
    };

    const result = stepReservesAndExchangeRate({
      country,
      exportsBillionsUsd: 0,
      importsBillionsUsd: 0.5,
      globalRiskFreeRate: 0,
      config: ENGINE_CONFIG,
      context: "prueba.offsettingDrivers",
    });

    expect(result.exchangeRateDelta).toBe(0);
    expect(result.exchangeRateIndex).toBe(100);

    const tradeBalance = result.exchangeRateDrivers.find(
      (driver) => driver.id === "trade_balance",
    );
    const rateDifferential = result.exchangeRateDrivers.find(
      (driver) => driver.id === "real_rate_differential",
    );
    expect(tradeBalance?.delta).not.toBe(0);
    expect(rateDifferential?.delta).not.toBe(0);
    expect((tradeBalance?.delta ?? 0) + (rateDifferential?.delta ?? 0)).toBeCloseTo(
      0,
      10,
    );
  });

  it("el diferencial de tasa real atrae capital y sostiene las reservas", () => {
    const highRate = stepTrade(
      withCentralBankRate(loadCountry(ARG), 0.6),
      INITIAL_GLOBAL_ENVIRONMENT,
      ENGINE_CONFIG,
    );
    const lowRate = stepTrade(
      withCentralBankRate(loadCountry(ARG), 0.05),
      INITIAL_GLOBAL_ENVIRONMENT,
      ENGINE_CONFIG,
    );

    expect(highRate.country.fiscal.reservesBillionsUsd).toBeGreaterThan(
      lowRate.country.fiscal.reservesBillionsUsd,
    );
  });

  it("acota la variación cambiaria extrema al límite semanal (±0.5 / weeksPerMonth) con trazabilidad", () => {
    const weeklyLimit = 0.5 / ENGINE_CONFIG.time.weeksPerMonth;

    const extremeDepreciation = stepReservesAndExchangeRate({
      country: withReserves(withExchangeRate(COL_COUNTRY, 100), 0),
      exportsBillionsUsd: 0,
      importsBillionsUsd: 10000,
      globalRiskFreeRate: 1,
      config: ENGINE_CONFIG,
      context: "prueba.extremeDepreciation",
    });

    expect(extremeDepreciation.exchangeRateDelta).toBeCloseTo(weeklyLimit, 12);
    expect(extremeDepreciation.exchangeRateIndex).toBeCloseTo(100 * (1 + weeklyLimit), 12);
    const depDriverSum = extremeDepreciation.exchangeRateMetric.drivers.reduce(
      (total, driver) => total + driver.delta,
      0,
    );
    expect(depDriverSum).toBeCloseTo(
      extremeDepreciation.exchangeRateMetric.value -
        extremeDepreciation.exchangeRateMetric.previous,
      9,
    );

    const extremeAppreciation = stepReservesAndExchangeRate({
      country: withCentralBankRate(withExchangeRate(COL_COUNTRY, 100), 10),
      exportsBillionsUsd: 10000,
      importsBillionsUsd: 0,
      globalRiskFreeRate: 0,
      config: ENGINE_CONFIG,
      context: "prueba.extremeAppreciation",
    });

    expect(extremeAppreciation.exchangeRateDelta).toBeCloseTo(-weeklyLimit, 12);
    expect(extremeAppreciation.exchangeRateIndex).toBeCloseTo(100 * (1 - weeklyLimit), 12);
    const appDriverSum = extremeAppreciation.exchangeRateMetric.drivers.reduce(
      (total, driver) => total + driver.delta,
      0,
    );
    expect(appDriverSum).toBeCloseTo(
      extremeAppreciation.exchangeRateMetric.value -
        extremeAppreciation.exchangeRateMetric.previous,
      9,
    );
  });
});
