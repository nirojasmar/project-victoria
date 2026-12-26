import { RAW_MACRO_REFORMS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import {
  DEFAULT_DIFFICULTY,
  getDifficultyPreset,
  type DifficultyLevel,
} from "../config/difficulty";
import { annualToWeeklyRate, assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { EnactedLaws, Party, PoliticsV2State, RegimeType } from "../schema/reforms";
import type { CountryRuntimeState } from "../schema/simulationState";
import type { GameOverState } from "../schema/worldState";

/** Trade-off calibrado de un régimen (Capa 1). */
export interface RegimeModifiers {
  regimeType: RegimeType;
  privateDevMultiplier: number;
  corruptionDelta: number;
  legislativeSpeedMultiplier: number;
  reformSpeedMultiplier: number;
  externalFrictionPenalty: number;
}

export interface RegimeModifierContext {
  enactedLaws?: EnactedLaws;
  autocraticDrift?: number;
}

const LAW_DRIFT_BY_ID: ReadonlyMap<string, number> = new Map(
  RAW_MACRO_REFORMS.map((law) => [law.id, law.autocraticDriftDelta]),
);

/** Cuenta leyes vigentes con `autocraticDriftDelta > 0`. */
function countAuthoritarianLaws(enactedLaws: EnactedLaws | undefined): number {
  if (enactedLaws === undefined) {
    return 0;
  }
  let count = 0;
  for (const lawId of Object.values(enactedLaws)) {
    const drift = LAW_DRIFT_BY_ID.get(lawId) ?? 0;
    if (drift > 0) {
      count += 1;
    }
  }
  return count;
}

/**
 * Devuelve los modificadores del régimen. La fricción externa crece con leyes
 * autoritarias vigentes y con deriva autocrática alta.
 */
export function getRegimeModifiers(
  regimeType: RegimeType,
  context: RegimeModifierContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): RegimeModifiers {
  const block = config.regimeAndCivilWar;
  const base = block.regimeModifiers[regimeType];
  const authoritarianLaws = countAuthoritarianLaws(context.enactedLaws);
  const drift = context.autocraticDrift ?? 0;
  assertFinite(drift, "getRegimeModifiers(autocraticDrift)");
  const highDrift =
    drift >= block.externalFriction.highDriftThreshold
      ? block.externalFriction.highDriftSurcharge
      : 0;
  const externalFrictionPenalty = clamp(
    base.externalFrictionPenalty +
      authoritarianLaws * base.authoritarianLawFriction +
      highDrift,
    0,
    1,
  );
  return {
    regimeType,
    privateDevMultiplier: base.privateDevMultiplier,
    corruptionDelta: base.corruptionDelta,
    legislativeSpeedMultiplier: base.legislativeSpeedMultiplier,
    reformSpeedMultiplier: base.reformSpeedMultiplier,
    externalFrictionPenalty,
  };
}

/** Polarización partidaria determinista en [0, 100]. */
function computePolarization(parties: readonly Party[], config: EngineConfig): number {
  const block = config.regimeAndCivilWar.polarization;
  if (parties.length === 0) {
    return 0;
  }
  const totalSeats = parties.reduce((sum, party) => sum + party.seatShare, 0);
  if (!Number.isFinite(totalSeats) || totalSeats <= 0) {
    return 0;
  }
  let meanEconomic = 0;
  let meanInstitutional = 0;
  for (const party of parties) {
    const weight = party.seatShare / totalSeats;
    meanEconomic += weight * party.ideology.economic;
    meanInstitutional += weight * party.ideology.institutional;
  }
  let dispersion = 0;
  let alienation = 0;
  for (const party of parties) {
    const weight = party.seatShare / totalSeats;
    const economic = party.ideology.economic - meanEconomic;
    const institutional = party.ideology.institutional - meanInstitutional;
    dispersion += weight * Math.hypot(economic, institutional);
    if (!party.inGovernment) {
      alienation += weight * (config.politics.maxIndex - party.affinity);
    }
  }
  const normalizedDispersion =
    (dispersion / block.maxIdeologyDistance) * config.politics.maxIndex;
  return clamp(
    normalizedDispersion * block.dispersionWeight +
      alienation * block.alienationWeight,
    config.politics.minIndex,
    config.politics.maxIndex,
  );
}

export interface RegimeAndCivilWarOptions {
  /** Deriva inmediata por la ley recién promulgada (o revertida si es negativa). */
  enactedLawDelta?: number;
  config?: EngineConfig;
  difficulty?: DifficultyLevel;
  /** Concesiones de emergencia: contienen la Guerra Civil. */
  emergencyConcessions?: boolean;
  /** Retroceso institucional: baja la deriva, contiene la guerra y desescala el régimen. */
  rollbackAutocraticMeasures?: boolean;
  /** Acción explícita de consolidación de régimen. */
  consolidateRegimeTransition?: boolean;
}

export interface RegimeAndCivilWarMetrics {
  autocraticDrift: TrackedMetric;
  socialStability: TrackedMetric;
  investmentClimate: TrackedMetric;
  securityIndex: TrackedMetric;
  monthlyGdpGrowth: TrackedMetric;
  gdp: TrackedMetric;
}

/** Resultado semanal puro del régimen, la deriva y la Guerra Civil. */
export interface RegimeAndCivilWarResult {
  country: CountryRuntimeState;
  politicsV2: PoliticsV2State;
  regimeModifiers: RegimeModifiers;
  autocraticDrift: TrackedMetric;
  polarization: number;
  /** `true` si la deriva alcanza el umbral para consolidar explícitamente. */
  canConsolidateAutocracy: boolean;
  /** Régimen resultante tras la transición/desescalada de este tick. */
  regimeType: RegimeType;
  regimeTransitioned: boolean;
  /** `true` si la transición de este tick fue automática por deriva sostenida. */
  autoConsolidated: boolean;
  /** `true` si esta acción de consolidación fue bloqueada por deriva insuficiente. */
  consolidationBlocked: boolean;
  civilWarStarted: boolean;
  civilWarContained: boolean;
  civilWarActive: boolean;
  civilWarCountdownWeeks?: number;
  /** Presente cuando la Guerra Civil llega a cero semanas. */
  defeatState?: GameOverState;
  metrics: RegimeAndCivilWarMetrics;
}

interface DriftComputation {
  metric: TrackedMetric;
  canConsolidateAutocracy: boolean;
}

function computeDrift(
  previousDrift: number,
  politicsV2: PoliticsV2State,
  options: RegimeAndCivilWarOptions,
  config: EngineConfig,
): TrackedMetric {
  const block = config.regimeAndCivilWar;
  const drivers: Driver[] = [];
  if (options.enactedLawDelta !== undefined) {
    const delta = assertFinite(options.enactedLawDelta, "stepRegimeAndCivilWar(enactedLawDelta)");
    if (delta !== 0) {
      drivers.push({
        id: "law_promulgation",
        label:
          delta > 0
            ? "Promulgación de ley concentradora de poder"
            : "Promulgación de ley de contrapeso institucional",
        delta,
      });
    }
  }

  let authoritarianPressure = 0;
  let counterweightPressure = 0;
  for (const lawId of Object.values(politicsV2.enactedLaws)) {
    const drift = LAW_DRIFT_BY_ID.get(lawId) ?? 0;
    if (drift > 0) {
      authoritarianPressure += drift;
    } else if (drift < 0) {
      counterweightPressure += drift;
    }
  }
  if (authoritarianPressure > 0) {
    drivers.push({
      id: "authoritarian_laws_pressure",
      label: "Leyes concentradoras vigentes",
      delta: authoritarianPressure * block.drift.lawWeeklyScale,
    });
  }
  if (counterweightPressure < 0) {
    drivers.push({
      id: "counterweight_laws_pressure",
      label: "Contrapesos institucionales vigentes",
      delta: counterweightPressure * block.drift.lawWeeklyScale,
    });
  }
  if (options.rollbackAutocraticMeasures === true) {
    drivers.push({
      id: "rollback_autocratic_measures",
      label: "Retroceso institucional",
      delta: -block.drift.rollbackDelta,
    });
  }

  return createTrackedMetric(previousDrift, drivers, [
    block.drift.min,
    block.drift.max,
  ]);
}

function advanceRegime(
  from: RegimeType,
  drift: number,
  previousDrift: number,
  options: RegimeAndCivilWarOptions,
  config: EngineConfig,
): {
  regimeType: RegimeType;
  transitioned: boolean;
  consolidated: boolean;
  restored: boolean;
  blocked: boolean;
} {
  const thresholds = config.regimeAndCivilWar.thresholds;
  let regimeType: RegimeType = from;
  let consolidated = false;
  let restored = false;
  let blocked = false;

  if (options.consolidateRegimeTransition === true) {
    if (drift >= thresholds.consolidateAutocracy) {
      if (regimeType === "democracy") {
        regimeType = "hybrid";
        consolidated = true;
      } else if (regimeType === "hybrid") {
        regimeType = "autocracy";
        consolidated = true;
      }
    } else {
      blocked = true;
    }
  } else if (
    drift >= thresholds.autoConsolidateAutocracy &&
    regimeType !== "autocracy"
  ) {
    regimeType = regimeType === "democracy" ? "hybrid" : "autocracy";
    consolidated = true;
  }

  if (options.rollbackAutocraticMeasures === true) {
    if (regimeType === "autocracy") {
      regimeType = "hybrid";
      restored = true;
    } else if (regimeType === "hybrid") {
      regimeType = "democracy";
      restored = true;
    }
  } else if (
    regimeType !== "democracy" &&
    previousDrift >= thresholds.restoreDemocracy &&
    drift < thresholds.restoreDemocracy
  ) {
    regimeType = regimeType === "autocracy" ? "hybrid" : "democracy";
    restored = true;
  }

  return {
    regimeType,
    transitioned: regimeType !== from,
    consolidated,
    restored,
    blocked,
  };
}

/**
 * Avanza una semana la deriva autocrática, la transición de régimen y, si
 * estalla, la Crisis de Guerra Civil. Función 100 % pura y determinista.
 */
export function stepRegimeAndCivilWar(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  tick: number,
  options: RegimeAndCivilWarOptions = {},
): RegimeAndCivilWarResult {
  assertFinite(tick, "stepRegimeAndCivilWar(tick)");
  if (tick < 0) {
    throw new RangeError(`stepRegimeAndCivilWar(tick) debe ser >= 0, recibido ${tick}`);
  }
  const config = options.config ?? ENGINE_CONFIG;
  const difficulty = options.difficulty ?? DEFAULT_DIFFICULTY;
  const shockMultiplier = getDifficultyPreset(difficulty).shockSeverityMultiplier;
  const block = config.regimeAndCivilWar;
  const thresholds = block.thresholds;

  const previousDrift = assertFinite(
    politicsV2.autocraticDrift,
    `stepRegimeAndCivilWar(${country.id}).autocraticDrift`,
  );
  const previousStability = assertFinite(
    country.politics.socialStability,
    `stepRegimeAndCivilWar(${country.id}).socialStability`,
  );
  const previousInvestment = assertFinite(
    country.investmentClimate,
    `stepRegimeAndCivilWar(${country.id}).investmentClimate`,
  );
  const previousSecurity = assertFinite(
    country.security.securityIndex,
    `stepRegimeAndCivilWar(${country.id}).securityIndex`,
  );
  const previousGrowth = assertFinite(
    country.lastMonthlyGdpGrowth,
    `stepRegimeAndCivilWar(${country.id}).lastMonthlyGdpGrowth`,
  );
  const previousGdp = assertFinite(
    country.economy.gdpBillionsUsd,
    `stepRegimeAndCivilWar(${country.id}).gdpBillionsUsd`,
  );

  const driftMetric = computeDrift(previousDrift, politicsV2, options, config);
  const drift = driftMetric.value;
  const canConsolidateAutocracy =
    drift >= thresholds.consolidateAutocracy && politicsV2.regimeType !== "autocracy";
  const transition = advanceRegime(
    politicsV2.regimeType,
    drift,
    previousDrift,
    options,
    config,
  );
  const regimeType = transition.regimeType;
  const polarization = computePolarization(politicsV2.parties, config);

  const wasActive = politicsV2.civilWarActive;
  const inTransitionRisk =
    drift >= thresholds.civilWarTriggerDrift ||
    options.consolidateRegimeTransition === true ||
    (transition.consolidated && regimeType !== "democracy");

  let civilWarActive = wasActive;
  let countdown = wasActive
    ? (politicsV2.civilWarCountdownWeeks ?? block.civilWar.initialCountdownWeeks)
    : undefined;
  let civilWarStarted = false;
  let civilWarContained = false;

  if (!wasActive && inTransitionRisk) {
    const severeInstability = previousStability < thresholds.civilWarStability;
    const criticalPolarization =
      polarization >= thresholds.civilWarPolarization &&
      previousStability < thresholds.civilWarPolarizationStability;
    if (severeInstability || criticalPolarization) {
      civilWarActive = true;
      countdown = block.civilWar.initialCountdownWeeks;
      civilWarStarted = true;
    }
  }

  let defeatState: GameOverState | undefined;
  if (wasActive && civilWarActive) {
    const containedByMetrics =
      previousStability >= thresholds.containmentStability &&
      previousSecurity >= thresholds.containmentSecurity;
    const containedByAction =
      options.emergencyConcessions === true ||
      options.rollbackAutocraticMeasures === true;
    if (containedByMetrics || containedByAction) {
      civilWarActive = false;
      countdown = undefined;
      civilWarContained = true;
    } else {
      countdown = Math.max(0, (countdown ?? block.civilWar.initialCountdownWeeks) - 1);
      if (countdown === 0) {
        defeatState = {
          status: "anarchy_civil_war",
          cause: "anarchy_civil_war",
          reason: `La Guerra Civil se prolongó ${block.civilWar.initialCountdownWeeks} semanas sin contención y el Estado colapsó en anarquía.`,
          crisisType: "social",
          tick,
        };
      }
    }
  }

  const stabilityDrivers: Driver[] = [];
  const investmentDrivers: Driver[] = [];
  const securityDrivers: Driver[] = [];
  const growthDrivers: Driver[] = [];
  if (civilWarActive) {
    stabilityDrivers.push({
      id: "civil_war_stability",
      label: "Guerra Civil",
      delta: -block.civilWar.stabilityWeeklyDelta * shockMultiplier,
    });
    investmentDrivers.push({
      id: "civil_war_investment",
      label: "Guerra Civil",
      delta: -block.civilWar.investmentClimateWeeklyDelta * shockMultiplier,
    });
    securityDrivers.push({
      id: "civil_war_security",
      label: "Guerra Civil",
      delta: -block.civilWar.securityWeeklyDelta * shockMultiplier,
    });
    const rawWeeklyGrowth = annualToWeeklyRate(block.civilWar.gdpGrowthAnnual);
    growthDrivers.push({
      id: "civil_war_growth",
      label: "Guerra Civil",
      delta: clamp(
        rawWeeklyGrowth * shockMultiplier,
        block.civilWar.minWeeklyGrowthDelta,
        0,
      ),
    });
  }

  const socialStability = createTrackedMetric(
    previousStability,
    stabilityDrivers,
    [config.politics.minIndex, config.politics.maxIndex],
  );
  const investmentClimate = createTrackedMetric(
    previousInvestment,
    investmentDrivers,
    [config.investmentClimate.minIndex, config.investmentClimate.maxIndex],
  );
  const securityIndex = createTrackedMetric(previousSecurity, securityDrivers, [
    config.security.minIndex,
    config.security.maxIndex,
  ]);
  const monthlyGdpGrowth = createTrackedMetric(previousGrowth, growthDrivers, [
    config.economy.minMonthlyGrowth,
    config.economy.maxMonthlyGrowth,
  ]);
  const rawGrowthDelta = growthDrivers.reduce((total, driver) => total + driver.delta, 0);
  const actualGrowthDelta = monthlyGdpGrowth.value - previousGrowth;
  const growthScale = rawGrowthDelta !== 0 ? actualGrowthDelta / rawGrowthDelta : 0;
  const gdpFactor = 1 + actualGrowthDelta;
  const gdp = createTrackedMetric(
    previousGdp,
    growthDrivers.map((driver) => ({
      ...driver,
      delta: previousGdp * driver.delta * growthScale,
    })),
  );
  const sectorGdpBillions: CountryRuntimeState["sectorGdpBillions"] = {
    agriculture: country.sectorGdpBillions.agriculture * gdpFactor,
    oilAndMining: country.sectorGdpBillions.oilAndMining * gdpFactor,
    industry: country.sectorGdpBillions.industry * gdpFactor,
    services: country.sectorGdpBillions.services * gdpFactor,
    technology: country.sectorGdpBillions.technology * gdpFactor,
  };

  const nextPoliticsV2: PoliticsV2State = {
    ...politicsV2,
    regimeType,
    parties: politicsV2.parties.map((party) => ({
      ...party,
      ideology: { ...party.ideology },
    })),
    enactedLaws: { ...politicsV2.enactedLaws },
    mandatePromises: politicsV2.mandatePromises.map((promise) => ({ ...promise })),
    autocraticDrift: drift,
    civilWarActive,
    ...(countdown === undefined
      ? { civilWarCountdownWeeks: undefined }
      : { civilWarCountdownWeeks: countdown }),
  };
  if (countdown === undefined) {
    delete nextPoliticsV2.civilWarCountdownWeeks;
  }

  const nextCountry: CountryRuntimeState = {
    ...country,
    sectorGdpBillions,
    investmentClimate: investmentClimate.value,
    lastMonthlyGdpGrowth: monthlyGdpGrowth.value,
    economy: {
      ...country.economy,
      gdpBillionsUsd: gdp.value,
      gdpPerCapitaPppUsd:
        previousGdp > 0
          ? country.economy.gdpPerCapitaPppUsd * gdpFactor
          : country.economy.gdpPerCapitaPppUsd,
    },
    politics: {
      ...country.politics,
      socialStability: socialStability.value,
    },
    security: {
      ...country.security,
      securityIndex: securityIndex.value,
    },
    politicsV2: nextPoliticsV2,
  };

  const regimeModifiers = getRegimeModifiers(
    regimeType,
    { enactedLaws: nextPoliticsV2.enactedLaws, autocraticDrift: drift },
    config,
  );

  return {
    country: nextCountry,
    politicsV2: nextPoliticsV2,
    regimeModifiers,
    autocraticDrift: driftMetric,
    polarization,
    canConsolidateAutocracy,
    regimeType,
    regimeTransitioned: transition.transitioned,
    autoConsolidated: transition.consolidated && options.consolidateRegimeTransition !== true,
    consolidationBlocked: transition.blocked,
    civilWarStarted,
    civilWarContained,
    civilWarActive,
    ...(countdown === undefined ? {} : { civilWarCountdownWeeks: countdown }),
    ...(defeatState === undefined ? {} : { defeatState }),
    metrics: {
      autocraticDrift: driftMetric,
      socialStability,
      investmentClimate,
      securityIndex,
      monthlyGdpGrowth,
      gdp,
    },
  };
}

/** Acción explícita de consolidación de régimen (requiere deriva >= umbral). */
export function consolidateAutocracy(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  tick: number,
  options: Omit<RegimeAndCivilWarOptions, "consolidateRegimeTransition"> = {},
): RegimeAndCivilWarResult {
  return stepRegimeAndCivilWar(country, politicsV2, tick, {
    ...options,
    consolidateRegimeTransition: true,
  });
}

/** Acción explícita de retroceso institucional y retorno democrático. */
export function restoreDemocracy(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  tick: number,
  options: Omit<RegimeAndCivilWarOptions, "rollbackAutocraticMeasures"> = {},
): RegimeAndCivilWarResult {
  return stepRegimeAndCivilWar(country, politicsV2, tick, {
    ...options,
    rollbackAutocraticMeasures: true,
  });
}
