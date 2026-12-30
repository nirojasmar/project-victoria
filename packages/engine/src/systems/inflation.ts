import type { EngineConfig } from "../config/constants";
import { assertFinite, clamp, monthlyInertiaToWeekly } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";
import { structuralWeeklyGrowth } from "./labor";

/**
 * Entradas externas del paso de inflación. Tasas en decimales
 * (`0.05` = 5%) e índices con base 100.
 */
export interface InflationInputs {
  /** Crecimiento real del PIB del tick, mensual (0.006 = +0.6% en el mes). */
  monthlyGdpGrowth: number;
  /** Cuello de botella energético en `[0, 1]`: 0 = holgura, 1 = saturación. */
  energyBottleneck: number;
  /** Índice global de precio del petróleo, 100 = neutro. */
  globalOilPriceIndex: number;
  /**
   * Índice del tick anterior. Si se informa, el pass-through se aplica a la
   * variación relativa (choque) y no al nivel, evitando deriva secular.
   */
  previousGlobalOilPriceIndex?: number;
  /**
   * Variación mensual del índice de tipo de cambio en decimal
   * (0.10 = depreciación del 10%; negativo = apreciación).
   */
  exchangeRateDelta: number;
}

/** Resultado del paso mensual de inflación. */
export interface InflationStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  /** Inflación interanual resultante, en decimal, con sus drivers. */
  inflationMetric: TrackedMetric;
}

/**
 * Aplica la ecuación de inflación del outline §7.6:
 * `π_t = w·π_{t-1} + (1-w)·(demanda + energía + cambiaria + freno monetario)`,
 * con `w` y las sensibilidades en `ENGINE_CONFIG.inflation`. La inflación se
 * expresa como tasa interanual (la misma unidad que el perfil). El freno es
 * `-θ·(r_BC - π_{t-1})`: enfría solo con tasa real positiva y presiona al alza
 * cuando es negativa. Función pura.
 */
export function stepInflation(
  country: CountryRuntimeState,
  inputs: InflationInputs,
  config: EngineConfig,
): InflationStepResult {
  const { inflation, economy, time } = config;
  const weeksPerMonth = time.weeksPerMonth;
  const weeklyInertia = monthlyInertiaToWeekly(inflation.inertiaWeight);
  const weeklyPressureWeight = 1 - weeklyInertia;
  const previous = assertFinite(
    country.economy.inflationRate,
    `stepInflation(${country.id}).previousInflation`,
  );
  const monthlyGdpGrowth = assertFinite(
    inputs.monthlyGdpGrowth,
    `stepInflation(${country.id}).monthlyGdpGrowth`,
  );
  const energyBottleneck = clamp(
    assertFinite(inputs.energyBottleneck, `stepInflation(${country.id}).energyBottleneck`),
    0,
    1,
  );
  const oilIndex = Math.max(
    0,
    assertFinite(
      inputs.globalOilPriceIndex,
      `stepInflation(${country.id}).globalOilPriceIndex`,
    ),
  );
  // Una caída de -100% del índice es el mínimo con sentido económico.
  const exchangeRateDelta = clamp(
    assertFinite(
      inputs.exchangeRateDelta,
      `stepInflation(${country.id}).exchangeRateDelta`,
    ),
    -1,
    10,
  );

  // Demanda: brecha de crecimiento frente a la tendencia estructural y
  // desempleo por debajo del neutro (mercado de trabajo tensionado).
  const growthGap = monthlyGdpGrowth - structuralWeeklyGrowth(country, config);
  const unemploymentGap = Math.max(
    0,
    economy.neutral.unemploymentRate - country.economy.unemploymentRate,
  );
  const demandPressure =
    inflation.demandGdpSensitivity * growthGap * weeksPerMonth +
    inflation.demandUnemploymentSensitivity * unemploymentGap;

  // Costos energéticos: saturación de infraestructura e índice de petróleo
  // respecto de su base neutra (o variación relativa si hay tick previo).
  const previousOilIndex =
    inputs.previousGlobalOilPriceIndex === undefined
      ? undefined
      : Math.max(
          1,
          assertFinite(
            inputs.previousGlobalOilPriceIndex,
            `stepInflation(${country.id}).previousGlobalOilPriceIndex`,
          ),
        );
  const oilShock =
    previousOilIndex === undefined ? oilIndex / 100 - 1 : oilIndex / previousOilIndex - 1;
  const energyPressure =
    inflation.energyBottleneckSensitivity * energyBottleneck +
    inflation.oilPricePassThrough * oilShock;

  const exchangePressure = inflation.exchangePassThrough * exchangeRateDelta * weeksPerMonth;

  const monetaryBrake =
    inflation.monetaryBrake * (previous - country.economy.centralBankRate);

  const drivers: Driver[] = [
    {
      id: "inertia",
      label: "Inercia inflacionaria",
      delta: (weeklyInertia - 1) * previous,
    },
    {
      id: "demand_pressure",
      label: "Presión de demanda",
      delta: weeklyPressureWeight * demandPressure,
    },
    {
      id: "energy_bottleneck",
      label: "Presión de costos energéticos",
      delta: weeklyPressureWeight * energyPressure,
    },
    {
      id: "exchange_pass_through",
      label: "Pass-through cambiario",
      delta: weeklyPressureWeight * exchangePressure,
    },
    {
      id: "monetary_brake",
      label: "Freno monetario",
      delta: weeklyPressureWeight * monetaryBrake,
    },
    ...country.structuralModifiers.flatMap((modifier) => {
      const effect = modifier.effects.inflationAnnual;
      if (effect === undefined) {
        return [];
      }
      return [
        {
          id: `structural_modifier:${modifier.id}`,
          label: modifier.name,
          delta:
            weeklyPressureWeight *
            assertFinite(effect, `stepInflation(${country.id}).${modifier.id}`),
        },
      ];
    }),
  ];

  // Se calcula la métrica con los drivers de presión y el recorte de rango se
  // aplica sobre el resultado: así el valor devuelto es exactamente el acotado
  // en vez de re-sumar un driver de corrección.
  const baseMetric = createTrackedMetric(previous, drivers);
  const boundedValue = clamp(baseMetric.value, inflation.minRate, inflation.maxRate);
  const inflationMetric: TrackedMetric =
    boundedValue === baseMetric.value
      ? baseMetric
      : {
          ...baseMetric,
          value: boundedValue,
          drivers: [
            ...baseMetric.drivers,
            {
              id: "range_cap",
              label: "Límite de rango",
              delta: boundedValue - baseMetric.value,
            },
          ],
        };

  return {
    country: {
      ...country,
      economy: {
        ...country.economy,
        inflationRate: inflationMetric.value,
      },
    },
    inflationMetric,
  };
}
