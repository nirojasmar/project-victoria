import type { EngineConfig } from "../config/constants";
import { annualToWeeklyRate, assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type TrackedMetric } from "../core/tracked";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
  SectorGdpBillions,
  SectorId,
} from "../schema/simulationState";
import type { InfrastructureId, InfrastructureStepResult } from "./infrastructure";

const SECTOR_IDS: readonly SectorId[] = [
  "agriculture",
  "oilAndMining",
  "industry",
  "services",
  "technology",
];

const INFRASTRUCTURE_IDS: readonly InfrastructureId[] = ["energy", "transport", "telecom"];

/** Resultado del paso mensual de producción. */
export interface EconomyStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  /** PIB total con la contribución de cada componente como driver. */
  gdpMetric: TrackedMetric;
  /** Crecimiento mensual del PIB total, en decimal. */
  monthlyGdpGrowth: number;
  /** Crecimiento mensual aplicado a cada sector, en decimal. */
  sectorGrowthRates: Record<SectorId, number>;
}

/** Señales de recursos y comercio que acoplan la oferta al PIB sectorial. */
export interface EconomyResourceTradeChannel {
  sectorProductivityMultipliers?: Partial<Record<SectorId, number>>;
  importedInputCostIndex?: number;
  importDependencyRatio?: number;
  importContraction?: number;
  exportBarrier?: number;
  sectorExportExposure?: Partial<Record<SectorId, number>>;
}

type SectorConfig = EngineConfig["economy"]["sectors"][SectorId];

type BetaKey =
  | "betaInvestment"
  | "betaInfrastructure"
  | "betaRealRate"
  | "betaOilPrice"
  | "betaInformality"
  | "betaStability"
  | "betaInflation"
  | "betaUnemployment"
  | "betaEducationAndRd";

interface DriverSpec {
  id: string;
  label: string;
  beta: BetaKey;
  /** +1 si el driver impulsa el sector, -1 si lo frena. */
  sign: 1 | -1;
  /** Valor normalizado en torno a 0 (±`signalBound`). */
  signal: number;
}

/** Lleva un valor a su desviación estándar respecto del neutro del modelo. */
function normalize(
  value: number,
  center: number,
  span: number,
  bound: number,
): number {
  const safeSpan = span > 0 ? span : 1;
  return clamp((value - center) / safeSpan, -bound, bound);
}

/**
 * Recalcula el PIB de los cinco sectores para el mes en curso.
 *
 * Cada sector crece con su tendencia base más la suma de sensibilidades
 * (`config.economy.sectors`) multiplicadas por drivers normalizados: clima de
 * inversión, infraestructura ponderada, tasa real, petróleo, informalidad,
 * estabilidad social, inflación, desempleo y gasto en educación + I+D.
 * Función pura: no muta `country` ni `global`. Ver plan Fase 1, Tarea 2.3.
 */
export function stepEconomy(
  country: CountryRuntimeState,
  global: GlobalEnvironmentState,
  infraResult: InfrastructureStepResult,
  investmentMetric: TrackedMetric,
  config: EngineConfig,
  sectorGrowthShocks: Partial<Record<SectorId, number>> = {},
  resourceTradeChannel?: EconomyResourceTradeChannel,
): EconomyStepResult {
  const economy = config.economy;
  const { neutral, span } = economy;
  const bound = economy.signalBound;
  const channelConfig = config.worldResourceTrade.economyChannel;
  const priceBase = config.worldResourceTrade.priceBase;
  const importDependency = clamp(
    assertFinite(
      resourceTradeChannel?.importDependencyRatio ?? 0,
      `economy(${country.id}).importDependencyRatio`,
    ),
    0,
    1,
  );
  const importContraction = clamp(
    assertFinite(
      resourceTradeChannel?.importContraction ?? 0,
      `economy(${country.id}).importContraction`,
    ),
    0,
    1,
  );
  const exportBarrier = Math.max(
    0,
    assertFinite(
      resourceTradeChannel?.exportBarrier ?? 0,
      `economy(${country.id}).exportBarrier`,
    ),
  );
  const importedCostSignal = normalize(
    assertFinite(
      resourceTradeChannel?.importedInputCostIndex ?? priceBase,
      `economy(${country.id}).importedInputCostIndex`,
    ),
    priceBase,
    priceBase,
    bound,
  );
  const importedCostGrowth =
    -channelConfig.inputCostSensitivity * importedCostSignal * importDependency;
  const contractionGrowth =
    -channelConfig.inputContractionSensitivity * importContraction * importDependency;

  const realRate = country.economy.centralBankRate - country.economy.inflationRate;
  const educationAndRd =
    country.fiscal.budgetPctGdp.education + country.fiscal.budgetPctGdp.researchAndDev;

  const commonSpecs: DriverSpec[] = [
    {
      id: "investment_climate",
      label: "Clima de inversión",
      beta: "betaInvestment",
      sign: 1,
      signal: normalize(
        investmentMetric.value,
        neutral.investmentClimate,
        span.investmentClimate,
        bound,
      ),
    },
    {
      id: "real_rate",
      label: "Tasa de interés real",
      beta: "betaRealRate",
      sign: -1,
      signal: normalize(realRate, neutral.realRate, span.realRate, bound),
    },
    {
      id: "oil_price",
      label: "Precio del petróleo",
      beta: "betaOilPrice",
      sign: 1,
      signal: normalize(
        global.globalOilPriceIndex,
        neutral.oilPriceIndex,
        span.oilPriceIndex,
        bound,
      ),
    },
    {
      id: "informality",
      label: "Informalidad",
      beta: "betaInformality",
      sign: -1,
      signal: normalize(
        country.economy.informalityRate,
        neutral.informalityRate,
        span.informalityRate,
        bound,
      ),
    },
    {
      id: "social_stability",
      label: "Estabilidad social",
      beta: "betaStability",
      sign: 1,
      signal: normalize(
        country.politics.socialStability,
        neutral.socialStability,
        span.socialStability,
        bound,
      ),
    },
    {
      id: "inflation",
      label: "Inflación",
      beta: "betaInflation",
      sign: -1,
      signal: normalize(
        country.economy.inflationRate,
        neutral.inflationRate,
        span.inflationRate,
        bound,
      ),
    },
    {
      id: "unemployment",
      label: "Desempleo",
      beta: "betaUnemployment",
      sign: -1,
      signal: normalize(
        country.economy.unemploymentRate,
        neutral.unemploymentRate,
        span.unemploymentRate,
        bound,
      ),
    },
    {
      id: "education_and_rd",
      label: "Educación e I+D",
      beta: "betaEducationAndRd",
      sign: 1,
      signal: normalize(
        educationAndRd,
        neutral.educationAndRd,
        span.educationAndRd,
        bound,
      ),
    },
  ];

  // La seguridad aporta una tasa anual por punto de índice respecto del neutro;
  // los modificadores estructurales ya traen su efecto anual calibrado.
  const securityWeeklyGrowth = annualToWeeklyRate(
    economy.security.growthAnnualSensitivity *
      (assertFinite(
        country.security.securityIndex,
        `economy(${country.id}).securityIndex`,
      ) -
        economy.security.neutralIndex),
  );
  const modifierGrowth = country.structuralModifiers.flatMap((modifier) => {
    const effect = modifier.effects.gdpGrowthAnnual;
    if (effect === undefined) {
      return [];
    }
    const weekly = annualToWeeklyRate(
      assertFinite(effect, `economy(${country.id}).${modifier.id}.gdpGrowthAnnual`),
    );
    return weekly === 0
      ? []
      : [
          {
            id: `structural_modifier:${modifier.id}`,
            label: modifier.name,
            weekly,
          },
        ];
  });

  const previousTotal = assertFinite(
    SECTOR_IDS.reduce((total, id) => total + country.sectorGdpBillions[id], 0),
    `economy(${country.id}).previousGdp`,
  );

  const sectorGdpBillions: SectorGdpBillions = {
    agriculture: 0,
    oilAndMining: 0,
    industry: 0,
    services: 0,
    technology: 0,
  };
  const sectorGrowthRates: Record<SectorId, number> = {
    agriculture: 0,
    oilAndMining: 0,
    industry: 0,
    services: 0,
    technology: 0,
  };
  const driverDeltas = new Map<string, { id: string; label: string; delta: number }>();

  const accumulate = (spec: Pick<DriverSpec, "id" | "label">, delta: number): void => {
    const current = driverDeltas.get(spec.id);
    if (current) {
      current.delta += delta;
    } else {
      driverDeltas.set(spec.id, { id: spec.id, label: spec.label, delta });
    }
  };

  for (const id of SECTOR_IDS) {
    const sectorConfig: SectorConfig = economy.sectors[id];
    const previous = assertFinite(
      country.sectorGdpBillions[id],
      `economy(${country.id}).${id}.previousGdp`,
    );

    const weightedInfrastructure = INFRASTRUCTURE_IDS.reduce(
      (total, key) =>
        total + sectorConfig.infrastructureWeights[key] * infraResult.metrics[key].value,
      0,
    );
    const specs: DriverSpec[] = [
      ...commonSpecs,
      {
        id: "infrastructure",
        label: "Infraestructura",
        beta: "betaInfrastructure",
        sign: 1,
        signal: normalize(
          weightedInfrastructure,
          neutral.infrastructure,
          span.infrastructure,
          bound,
        ),
      },
    ];

    const baseGrowth = annualToWeeklyRate(sectorConfig.baseGrowthAnnual);
    const weeklySensitivity = economy.sensitivityScale / config.time.weeksPerMonth;
    let growth = baseGrowth;
    const sectorDeltas: Array<{ id: string; label: string; delta: number }> = [
      { id: "base_growth", label: "Crecimiento base", delta: previous * baseGrowth },
    ];

    for (const spec of specs) {
      const contribution =
        spec.sign * sectorConfig[spec.beta] * spec.signal * weeklySensitivity;
      growth += contribution;
      sectorDeltas.push({ id: spec.id, label: spec.label, delta: previous * contribution });
    }

    growth += securityWeeklyGrowth;
    sectorDeltas.push({
      id: "security_index",
      label: "Índice de seguridad",
      delta: previous * securityWeeklyGrowth,
    });
    for (const modifier of modifierGrowth) {
      growth += modifier.weekly;
      sectorDeltas.push({
        id: modifier.id,
        label: modifier.label,
        delta: previous * modifier.weekly,
      });
    }

    const sectorProductivity = clamp(
      assertFinite(
        resourceTradeChannel?.sectorProductivityMultipliers?.[id] ?? 1,
        `economy(${country.id}).${id}.sectorProductivity`,
      ),
      config.resources.sectorProductivity.min,
      config.resources.sectorProductivity.max,
    );
    if (sectorProductivity !== 1) {
      const productivityGrowth =
        channelConfig.productivityGrowthSensitivity * (sectorProductivity - 1);
      growth += productivityGrowth;
      sectorDeltas.push({
        id: "resource_productivity",
        label: "Productividad de recursos",
        delta: previous * productivityGrowth,
      });
    }

    if (importedCostGrowth !== 0) {
      growth += importedCostGrowth;
      sectorDeltas.push({
        id: "imported_input_cost",
        label: "Costo de insumos importados",
        delta: previous * importedCostGrowth,
      });
    }
    if (contractionGrowth !== 0) {
      growth += contractionGrowth;
      sectorDeltas.push({
        id: "imported_input_contraction",
        label: "Contracción de insumos importados",
        delta: previous * contractionGrowth,
      });
    }
    if (exportBarrier > 0) {
      const exportExposure = clamp(
        assertFinite(
          resourceTradeChannel?.sectorExportExposure?.[id] ?? 0,
          `economy(${country.id}).${id}.sectorExportExposure`,
        ),
        0,
        channelConfig.maxSectorExportExposure,
      );
      const exportGrowth =
        -channelConfig.exportDemandSensitivity * exportBarrier * exportExposure;
      if (exportGrowth !== 0) {
        growth += exportGrowth;
        sectorDeltas.push({
          id: "resource_export_demand",
          label: "Demanda de exportaciones de recursos",
          delta: previous * exportGrowth,
        });
      }
    }

    const shock = assertFinite(
      sectorGrowthShocks[id] ?? 0,
      `economy(${country.id}).${id}.shock`,
    );
    if (shock !== 0) {
      growth += shock;
      sectorDeltas.push({ id: "sector_shock", label: "Shock exógeno", delta: previous * shock });
    }

    const boundedGrowth = clamp(
      assertFinite(growth, `economy(${country.id}).${id}.growth`),
      economy.minMonthlyGrowth / config.time.weeksPerMonth,
      economy.maxMonthlyGrowth / config.time.weeksPerMonth,
    );

    // Protege contra PIB sectorial no finito o no positivo: conserva el nivel previo.
    const grown = assertFinite(
      previous * (1 + boundedGrowth),
      `economy(${country.id}).${id}.gdp`,
    );
    sectorGdpBillions[id] = grown > 0 ? grown : previous > 0 ? previous : 1e-9;
    sectorGrowthRates[id] = boundedGrowth;

    // Escala las contribuciones al delta realmente aplicado para que la suma de
    // drivers cuadre con el PIB sectorial aunque el crecimiento haya sido acotado.
    const rawDelta = previous * growth;
    const actualDelta = sectorGdpBillions[id] - previous;
    if (rawDelta !== 0) {
      const scale = actualDelta / rawDelta;
      for (const driver of sectorDeltas) accumulate(driver, driver.delta * scale);
    } else {
      accumulate({ id: "growth_cap", label: "Límite de crecimiento" }, actualDelta);
    }
  }

  const total = assertFinite(
    SECTOR_IDS.reduce((sum, id) => sum + sectorGdpBillions[id], 0),
    `economy(${country.id}).gdp`,
  );
  const safeTotal = total > 0 ? total : Math.max(previousTotal, 1e-9);

  const totalShare = SECTOR_IDS.reduce(
    (sum, id) => sum + sectorGdpBillions[id] / safeTotal,
    0,
  );
  const sectors: CountryRuntimeState["economy"]["sectors"] = {
    agriculture: 0,
    oilAndMining: 0,
    industry: 0,
    services: 0,
    technology: 0,
  };
  for (const id of SECTOR_IDS) {
    sectors[id] = sectorGdpBillions[id] / safeTotal / totalShare;
  }

  const gdpMetric = createTrackedMetric(previousTotal, Array.from(driverDeltas.values()));
  const monthlyGdpGrowth =
    previousTotal > 0 ? assertFinite(safeTotal / previousTotal - 1, "monthlyGdpGrowth") : 0;

  const populationWeeklyGrowth = annualToWeeklyRate(
    country.demographics.populationGrowthRate,
  );
  const realPerCapitaGrowth =
    (1 + monthlyGdpGrowth) / Math.max(1 + populationWeeklyGrowth, 1e-9) - 1;
  const gdpPerCapitaPppUsd = assertFinite(
    country.economy.gdpPerCapitaPppUsd * (1 + realPerCapitaGrowth),
    `economy(${country.id}).gdpPerCapitaPppUsd`,
  );

  return {
    country: {
      ...country,
      sectorGdpBillions,
      lastMonthlyGdpGrowth: monthlyGdpGrowth,
      economy: {
        ...country.economy,
        gdpBillionsUsd: safeTotal,
        gdpPerCapitaPppUsd:
          gdpPerCapitaPppUsd > 0 ? gdpPerCapitaPppUsd : country.economy.gdpPerCapitaPppUsd,
        sectors,
      },
    },
    gdpMetric,
    monthlyGdpGrowth,
    sectorGrowthRates,
  };
}
