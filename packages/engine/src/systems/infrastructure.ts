import type { EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CountryRuntimeState } from "../schema/simulationState";
import { aggregateRegionsToCountry } from "./regions";

/** Índices físicos de infraestructura, en `[0, 100]`. */
export type InfrastructureId = keyof CountryRuntimeState["infrastructure"];

/** Resultado del paso mensual de infraestructura. */
export interface InfrastructureStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  /** Los tres índices con su trazabilidad mes a mes. */
  metrics: Record<InfrastructureId, TrackedMetric>;
  /**
   * Cuellos de botella en `[0, 1]`: 0 = holgura, 1 = saturación total.
   * `logistics` resume el transporte, que es la restricción logística.
   */
  bottlenecks: { energy: number; logistics: number };
}

interface IndexStep {
  value: number;
  metric: TrackedMetric;
}

/**
 * Un índice crece con el gasto público en infraestructura, penalizado por la
 * corrupción y con rendimientos decrecientes cerca del techo físico, y decae
 * por desgaste mensual. Ver `docs/outline_tecnico_y_esquema_de_datos.md` §7.1.
 */
function stepIndex(
  id: InfrastructureId,
  previous: number,
  country: CountryRuntimeState,
  config: EngineConfig,
  structuralDrivers: Driver[] = [],
): IndexStep {
  const { infrastructure, time } = config;
  const weeksPerMonth = time.weeksPerMonth;
  const spendingShare = country.fiscal.budgetPctGdp.infrastructure;

  // shortcut: sin índice de corrupción en el perfil se usa la informalidad como
  // proxy de capacidad institucional; sustituir cuando el perfil lo incluya.
  const corruptionEfficiency = clamp(
    1 - (country.economy.informalityRate * infrastructure.maxIndex) / infrastructure.corruptionPenaltyDivisor,
    0,
    1,
  );
  const diminishingReturns = clamp(
    1 - previous / infrastructure.diminishingReturnsScale,
    0,
    1,
  );

  const investmentDelta = assertFinite(
    (infrastructure.spendingEfficiency[id] / weeksPerMonth) *
      spendingShare *
      corruptionEfficiency *
      diminishingReturns,
    `infrastructure.${id}.publicInvestment`,
  );

  const metric = createTrackedMetric(
    previous,
    [
      {
        id: "depreciation",
        label: "Depreciación",
        delta: -infrastructure.monthlyDepreciation[id] / weeksPerMonth,
      },
      { id: "public_investment", label: "Inversión pública", delta: investmentDelta },
      ...structuralDrivers,
    ],
    [infrastructure.minIndex, infrastructure.maxIndex],
  );

  return { value: metric.value, metric };
}

/** Severidad del cuello de botella: cuánto falta para alcanzar el umbral sano. */
function bottleneckSeverity(index: number, config: EngineConfig): number {
  const { bottleneckThreshold } = config.infrastructure;
  return clamp(1 - index / bottleneckThreshold, 0, 1);
}

/**
 * Aplica desgaste y gasto público al stock de infraestructura del país.
 * Función pura: devuelve un país nuevo con los tres índices actualizados.
 */
export function stepInfrastructure(
  country: CountryRuntimeState,
  config: EngineConfig,
): InfrastructureStepResult {
  // El efecto `transport` de un modificador es un lastre anual en puntos de
  // índice; se aplica en cuarentaiochoavos para no destruir el stock de golpe.
  const transportStructural: Driver[] = country.structuralModifiers.flatMap((modifier) => {
    const effect = modifier.effects.transport;
    if (effect === undefined) {
      return [];
    }
    return [
      {
        id: `structural_modifier:${modifier.id}`,
        label: modifier.name,
        delta:
          assertFinite(effect, `infrastructure.${modifier.id}.transport`) /
          config.time.ticksPerYear,
      },
    ];
  });

  const regions = country.regions;
  const regionalAggregates =
    regions !== undefined && regions.length > 0
      ? aggregateRegionsToCountry(regions, config)
      : undefined;

  const regionalDrivers = (id: InfrastructureId): Driver[] => {
    if (regionalAggregates === undefined) {
      return [];
    }
    const { aggregation } = config.regions;
    const megaprojectDelta = assertFinite(
      regionalAggregates[id] / config.time.ticksPerYear,
      `infrastructure.${id}.regionalMegaprojects`,
    );
    const developmentScore =
      regionalAggregates.weightedPrivateDevelopment +
      (regionalAggregates.averageTier - 1) * aggregation.tierInfrastructureBonusPerTier;
    const developmentSignal = clamp(
      (developmentScore - aggregation.infrastructureDevelopmentNeutral) /
        aggregation.infrastructureDevelopmentSpan,
      -aggregation.infrastructureDevelopmentSignalBound,
      aggregation.infrastructureDevelopmentSignalBound,
    );
    const developmentDelta = assertFinite(
      aggregation.infrastructureDevelopmentWeeklySensitivity[id] * developmentSignal,
      `infrastructure.${id}.regionalDevelopment`,
    );
    return [
      {
        id: "regional_megaprojects",
        label: "Megaproyectos regionales completados",
        delta: megaprojectDelta,
      },
      {
        id: "regional_development",
        label: "Desarrollo regional ponderado",
        delta: developmentDelta,
      },
    ];
  };

  const energy = stepIndex(
    "energy",
    country.infrastructure.energy,
    country,
    config,
    regionalDrivers("energy"),
  );
  const transport = stepIndex(
    "transport",
    country.infrastructure.transport,
    country,
    config,
    [...transportStructural, ...regionalDrivers("transport")],
  );
  const telecom = stepIndex(
    "telecom",
    country.infrastructure.telecom,
    country,
    config,
    regionalDrivers("telecom"),
  );

  return {
    country: {
      ...country,
      infrastructure: { energy: energy.value, transport: transport.value, telecom: telecom.value },
    },
    metrics: { energy: energy.metric, transport: transport.metric, telecom: telecom.metric },
    bottlenecks: {
      energy: bottleneckSeverity(energy.value, config),
      logistics: bottleneckSeverity(transport.value, config),
    },
  };
}
