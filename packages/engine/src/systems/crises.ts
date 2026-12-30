import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import {
  DEFAULT_DIFFICULTY,
  getDifficultyPreset,
  type DifficultyLevel,
} from "../config/difficulty";
import { annualToWeeklyRate, assertFinite, clamp } from "../core/math";
import {
  createTrackedMetric,
  type Driver,
  type TrackedMetric,
} from "../core/tracked";
import {
  CRISIS_IDS,
  CRISIS_LABELS,
  type CountryCrisesState,
  type CrisisAlert,
  type CrisisId,
  type CrisisState,
  type CrisisStatus,
} from "../schema/crises";
import type { CountryRuntimeState } from "../schema/simulationState";
import type { GameOverState } from "../schema/worldState";

/** Métricas trazables de los canales que las crisis modifican directamente. */
export interface CrisisEffectMetrics {
  investmentClimate: TrackedMetric;
  socialStability: TrackedMetric;
  governmentApproval: TrackedMetric;
  bondYield10y: TrackedMetric;
  exchangeRateIndex: TrackedMetric;
  monthlyGdpGrowth: TrackedMetric;
  /** PIB real del tick, en miles de millones USD, con la contracción de crisis. */
  gdp: TrackedMetric;
  /** Deuda/PIB tras una reestructuración soberana si ocurre en el tick. */
  debtToGdpRatio: TrackedMetric;
}

/** Entradas opcionales del paso de crisis para evitar reconstrucciones imprecisas. */
export interface CrisesStepOptions {
  /** Interés mensual cargado en el tick fiscal, en miles de millones USD. */
  interestServiceBillions?: number;
  /** Plan de Estabilización de la IA activo: mejora aprobación y estabilidad. */
  stabilizationPlanActive?: boolean;
}

/** Resultado del paso semanal de crisis agudas. */
export interface CrisesStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  /** Estado persistente de las cuatro crisis tras el tick. */
  crises: CountryCrisesState;
  /** Alertas de crisis en aviso o activas, ordenadas por `CRISIS_IDS`. */
  alerts: CrisisAlert[];
  /** Crisis que pasaron a `active` en este tick. */
  activated: CrisisId[];
  /** Crisis que volvieron a `inactive` en este tick. */
  resolved: CrisisId[];
  /** Efectos aplicados este tick, con sus drivers. */
  metrics: CrisisEffectMetrics;
}

type CrisisSignal = "none" | "warning" | "critical";

interface CrisisTransition {
  state: CrisisState;
  activated: boolean;
  resolved: boolean;
}

interface EffectRange {
  warning: number;
  active: number;
}

function scaleUpperThreshold(threshold: number, multiplier: number): number {
  return threshold * multiplier;
}

/** Los umbrales de mínima (cobertura, estabilidad, aprobación) bajan en fácil. */
function scaleLowerThreshold(threshold: number, multiplier: number): number {
  return threshold / (multiplier > 0 ? multiplier : 1);
}

/** En fácil la crisis tarda más semanas en declararse; en difícil, menos. */
function scaledActiveWeeks(config: EngineConfig, multiplier: number): number {
  const safeMultiplier = multiplier > 0 ? multiplier : 1;
  return Math.max(1, Math.round(config.crises.activePersistenceWeeks * safeMultiplier));
}

/** Ventana de derrota de una crisis letal, modulada por dificultad. */
export interface CrisisDefeatWindow {
  /** Semanas consecutivas bajo riesgo crítico antes de declarar la crisis activa. */
  activationWeeks: number;
  /** Semanas que la crisis debe permanecer activa antes de la derrota. */
  defeatWeeks: number;
  /** Semanas desde el primer aviso crítico hasta la derrota. */
  totalWeeks: number;
}

/**
 * Deriva de `ENGINE_CONFIG` y el preset de dificultad la ventana exacta de
 * derrota. La comparten `stepWorld` y la UI para no duplicar calibración.
 */
export function getCrisisDefeatWindow(
  config: EngineConfig = ENGINE_CONFIG,
  difficulty: DifficultyLevel = DEFAULT_DIFFICULTY,
): CrisisDefeatWindow {
  const multiplier = getDifficultyPreset(difficulty).crisisThresholdMultiplier;
  const activationWeeks = scaledActiveWeeks(config, multiplier);
  const defeatWeeks = Math.max(
    1,
    Math.round(config.gameStatus.maxCrisisWeeksBeforeDefeat * (multiplier > 0 ? multiplier : 1)),
  );
  return {
    activationWeeks,
    defeatWeeks,
    totalWeeks: activationWeeks + defeatWeeks - 1,
  };
}

/** Causa de derrota Capa 1 asociada a cada crisis aguda. */
export type AcuteCrisisDefeatCause = "economic_collapse" | "anarchy_civil_war";

/** Cuenta regresiva visible de una crisis en aviso o activa. */
export interface ActiveCrisisCountdown {
  crisis: CrisisId;
  label: string;
  status: Exclude<CrisisStatus, "inactive">;
  severityWeeks: number;
  weeksRemaining: number;
  totalDefeatWeeks: number;
  defeatCause: AcuteCrisisDefeatCause;
}

/** Deuda, reservas e hiperinflación derrotan por colapso económico; lo social, por anarquía. */
export function crisisDefeatCause(crisis: CrisisId): AcuteCrisisDefeatCause {
  return crisis === "social" ? "anarchy_civil_war" : "economic_collapse";
}

/**
 * Temporizadores visibles de las crisis en aviso o activas, ordenados por
 * `CRISIS_IDS`. La ventana de derrota coincide con la usada por `stepWorld`.
 */
export function getActiveCrisisCountdowns(
  crises: CountryCrisesState,
  config: EngineConfig = ENGINE_CONFIG,
  difficulty: DifficultyLevel = DEFAULT_DIFFICULTY,
): ActiveCrisisCountdown[] {
  const window = getCrisisDefeatWindow(config, difficulty);
  const countdowns: ActiveCrisisCountdown[] = [];
  for (const id of CRISIS_IDS) {
    const state = crises[id];
    if (state.status === "inactive") {
      continue;
    }
    const severityWeeks = assertFinite(
      state.severityWeeks,
      `getActiveCrisisCountdowns(${id}).severityWeeks`,
    );
    countdowns.push({
      crisis: id,
      label: CRISIS_LABELS[id],
      status: state.status,
      severityWeeks,
      weeksRemaining: Math.max(0, window.totalWeeks - severityWeeks),
      totalDefeatWeeks: window.totalWeeks,
      defeatCause: crisisDefeatCause(id),
    });
  }
  return countdowns;
}

/**
 * Evalúa la derrota por crisis aguda con las causas estructuradas de Capa 1:
 * `economic_collapse` (deuda/reservas/hiperinflación) o `anarchy_civil_war`
 * (estallido social). Devuelve `undefined` si ninguna alcanzó su ventana.
 */
export function evaluateAcuteCrisisDefeat(
  crises: CountryCrisesState,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
  difficulty: DifficultyLevel = DEFAULT_DIFFICULTY,
): GameOverState | undefined {
  assertFinite(tick, "evaluateAcuteCrisisDefeat(tick)");
  const window = getCrisisDefeatWindow(config, difficulty);
  for (const id of CRISIS_IDS) {
    const state = crises[id];
    if (state.status !== "active") {
      continue;
    }
    const severityWeeks = assertFinite(
      state.severityWeeks,
      `evaluateAcuteCrisisDefeat(${id}).severityWeeks`,
    );
    if (severityWeeks >= window.totalWeeks) {
      const cause = crisisDefeatCause(id);
      return {
        status: cause,
        cause,
        reason: `${CRISIS_LABELS[id]} se mantuvo activa durante ${severityWeeks} semanas consecutivas.`,
        crisisType: id,
        tick,
      };
    }
  }
  return undefined;
}

function effectMagnitude(effect: EffectRange, status: CrisisStatus): number {
  if (status === "active") {
    return effect.active;
  }
  if (status === "warning") {
    return effect.warning;
  }
  return 0;
}

/**
 * Umbrales de deuda: deuda y bono altos a la vez, o deuda elevada con déficit
 * anualizado extremo. El déficit sale del saldo fiscal del último tick.
 */
function debtSignal(
  country: CountryRuntimeState,
  config: EngineConfig,
  thresholdMultiplier: number,
  options: CrisesStepOptions = {},
): CrisisSignal {
  const limits = config.crises.debt;
  const debt = assertFinite(
    country.fiscal.debtToGdpRatio,
    `stepCrises(${country.id}).debtToGdpRatio`,
  );
  const bondYield = assertFinite(
    country.fiscal.bondYield10y,
    `stepCrises(${country.id}).bondYield10y`,
  );
  const gdp = assertFinite(
    country.economy.gdpBillionsUsd,
    `stepCrises(${country.id}).gdp`,
  );
  const balance = assertFinite(
    country.lastFiscalBalanceBillions,
    `stepCrises(${country.id}).lastFiscalBalance`,
  );
  const safeGdp = gdp > 0 ? gdp : 1e-9;
  // Déficit primario anualizado: excluye el servicio de intereses para que una
  // deuda alta no se autodeclare en default solo por el coste financiero.
  const annualInterestShare =
    options.interestServiceBillions === undefined
      ? debt * bondYield
      : (assertFinite(
          options.interestServiceBillions,
          `stepCrises(${country.id}).interestServiceBillions`,
        ) *
          config.time.ticksPerYear) /
        safeGdp;
  const annualDeficitShare = Math.max(
    0,
    (Math.max(0, -balance) * config.time.ticksPerYear) / safeGdp -
      annualInterestShare,
  );

  const debtBondWarning =
    debt >= scaleUpperThreshold(limits.debtToGdpWarningThreshold, thresholdMultiplier) &&
    bondYield >= scaleUpperThreshold(limits.bondYieldWarningThreshold, thresholdMultiplier);
  const debtBondCritical =
    debt >= scaleUpperThreshold(limits.debtToGdpCriticalThreshold, thresholdMultiplier) &&
    bondYield >= scaleUpperThreshold(limits.bondYieldCriticalThreshold, thresholdMultiplier);

  const chronicDebt =
    debt >= scaleUpperThreshold(limits.chronicDeficitDebtThreshold, thresholdMultiplier);
  const deficitWarning =
    annualDeficitShare >=
    scaleUpperThreshold(limits.deficitToGdpWarningThreshold, thresholdMultiplier);
  const deficitCritical =
    annualDeficitShare >=
    scaleUpperThreshold(limits.deficitToGdpCriticalThreshold, thresholdMultiplier);

  if (debtBondCritical || (chronicDebt && deficitCritical)) {
    return "critical";
  }
  if (debtBondWarning || (chronicDebt && deficitWarning)) {
    return "warning";
  }
  return "none";
}

/** Cobertura de reservas en meses de importación (importaciones anualizadas). */
function reservesSignal(
  country: CountryRuntimeState,
  config: EngineConfig,
  thresholdMultiplier: number,
): CrisisSignal {
  const imports = assertFinite(
    country.trade.importsBillionsUsd,
    `stepCrises(${country.id}).imports`,
  );
  const reserves = assertFinite(
    country.fiscal.reservesBillionsUsd,
    `stepCrises(${country.id}).reserves`,
  );
  if (imports <= 0) {
    return "none";
  }

  const monthlyImports = imports / config.time.monthsPerYear;
  if (monthlyImports <= 0) {
    return "none";
  }
  const coverageMonths = Math.max(0, reserves) / monthlyImports;
  const limits = config.crises.reserves;

  if (
    coverageMonths <=
    scaleLowerThreshold(limits.importCoverageCriticalMonths, thresholdMultiplier)
  ) {
    return "critical";
  }
  if (
    coverageMonths <=
    scaleLowerThreshold(limits.importCoverageWarningMonths, thresholdMultiplier)
  ) {
    return "warning";
  }
  return "none";
}

function hyperinflationSignal(
  country: CountryRuntimeState,
  config: EngineConfig,
  thresholdMultiplier: number,
): CrisisSignal {
  const inflation = assertFinite(
    country.economy.inflationRate,
    `stepCrises(${country.id}).inflationRate`,
  );
  const limits = config.crises.hyperinflation;

  if (
    inflation >=
    scaleUpperThreshold(limits.inflationCriticalThreshold, thresholdMultiplier)
  ) {
    return "critical";
  }
  if (
    inflation >=
    scaleUpperThreshold(limits.inflationWarningThreshold, thresholdMultiplier)
  ) {
    return "warning";
  }
  return "none";
}

function socialSignal(
  country: CountryRuntimeState,
  config: EngineConfig,
  thresholdMultiplier: number,
): CrisisSignal {
  const stability = assertFinite(
    country.politics.socialStability,
    `stepCrises(${country.id}).socialStability`,
  );
  const approval = assertFinite(
    country.politics.governmentApproval,
    `stepCrises(${country.id}).governmentApproval`,
  );
  const limits = config.crises.social;

  const critical =
    stability <=
      scaleLowerThreshold(limits.socialStabilityCriticalThreshold, thresholdMultiplier) &&
    approval <=
      scaleLowerThreshold(limits.governmentApprovalCriticalThreshold, thresholdMultiplier);
  if (critical) {
    return "critical";
  }

  const warning =
    stability <=
      scaleLowerThreshold(limits.socialStabilityWarningThreshold, thresholdMultiplier) &&
    approval <=
      scaleLowerThreshold(limits.governmentApprovalWarningThreshold, thresholdMultiplier);
  return warning ? "warning" : "none";
}

/**
 * Avanza el contador persistente. Las condiciones de riesgo suman una semana;
 * la ausencia de condiciones lo reduce hasta cero para permitir la desescalada.
 */
function advanceCrisis(
  previous: CrisisState,
  signal: CrisisSignal,
  activeWeeks: number,
  config: EngineConfig,
): CrisisTransition {
  const previousWeeks = assertFinite(
    previous.severityWeeks,
    "stepCrises(severityWeeks)",
  );
  const inactiveWarningCap = Math.max(0, activeWeeks - 1);
  const severityWeeks =
    signal === "none"
      ? Math.max(0, previousWeeks - config.crises.recoveryStepWeeks)
      : signal === "warning"
        ? previousWeeks > inactiveWarningCap
          ? Math.max(inactiveWarningCap, previousWeeks - config.crises.recoveryStepWeeks)
          : Math.min(previousWeeks + 1, inactiveWarningCap)
        : previousWeeks + 1;

  const status: CrisisStatus =
    severityWeeks === 0
      ? "inactive"
      : signal === "critical" && severityWeeks >= activeWeeks
        ? "active"
        : "warning";

  return {
    state: { status, severityWeeks },
    activated: previous.status !== "active" && status === "active",
    resolved: previous.status !== "inactive" && status === "inactive",
  };
}

function alertFor(id: CrisisId, state: CrisisState): CrisisAlert | undefined {
  if (state.status === "inactive") {
    return undefined;
  }
  const label = CRISIS_LABELS[id];
  const message =
    state.status === "active"
      ? `${label} activa tras ${state.severityWeeks} semanas consecutivas de riesgo.`
      : `${label} en aviso: ${state.severityWeeks} semanas consecutivas bajo umbrales de riesgo.`;
  return {
    crisis: id,
    label,
    status: state.status,
    severityWeeks: state.severityWeeks,
    message,
  };
}

/**
 * Evalúa y aplica las cuatro crisis agudas de Fase 3.5 en escala semanal.
 *
 * Cada crisis tiene umbrales y efectos calibrables en `ENGINE_CONFIG.crises`,
 * modulados por dificultad: el multiplicador de umbrales decide cuándo se
 * enciende y el de shocks cuánto duele. Los efectos se aplican directamente
 * sobre los índices y el crecimiento del último tick, y se devuelven como
 * `TrackedMetric` para que el reporte explique cada cambio.
 *
 * Función pura y determinista: no muta `country`, no usa reloj ni aleatoriedad.
 */
export function stepCrises(
  country: CountryRuntimeState,
  config: EngineConfig = ENGINE_CONFIG,
  difficulty: DifficultyLevel = DEFAULT_DIFFICULTY,
  options: CrisesStepOptions = {},
): CrisesStepResult {
  const preset = getDifficultyPreset(difficulty);
  const thresholdMultiplier = preset.crisisThresholdMultiplier;
  const shockMultiplier = preset.shockSeverityMultiplier;
  const activeWeeks = scaledActiveWeeks(config, thresholdMultiplier);

  const signals: Record<CrisisId, CrisisSignal> = {
    debt: debtSignal(country, config, thresholdMultiplier, options),
    reserves: reservesSignal(country, config, thresholdMultiplier),
    hyperinflation: hyperinflationSignal(country, config, thresholdMultiplier),
    social: socialSignal(country, config, thresholdMultiplier),
  };

  const debtTransition = advanceCrisis(
    country.crises.debt,
    signals.debt,
    activeWeeks,
    config,
  );
  const reservesTransition = advanceCrisis(
    country.crises.reserves,
    signals.reserves,
    activeWeeks,
    config,
  );
  const hyperinflationTransition = advanceCrisis(
    country.crises.hyperinflation,
    signals.hyperinflation,
    activeWeeks,
    config,
  );
  const socialTransition = advanceCrisis(
    country.crises.social,
    signals.social,
    activeWeeks,
    config,
  );

  const crises: CountryCrisesState = {
    debt: debtTransition.state,
    reserves: reservesTransition.state,
    hyperinflation: hyperinflationTransition.state,
    social: socialTransition.state,
  };

  const previousInvestment = assertFinite(
    country.investmentClimate,
    `stepCrises(${country.id}).investmentClimate`,
  );
  const previousStability = assertFinite(
    country.politics.socialStability,
    `stepCrises(${country.id}).socialStability`,
  );
  const previousApproval = assertFinite(
    country.politics.governmentApproval,
    `stepCrises(${country.id}).governmentApproval`,
  );
  const previousBondYield = assertFinite(
    country.fiscal.bondYield10y,
    `stepCrises(${country.id}).bondYield10y`,
  );
  const previousExchangeRate = assertFinite(
    country.economy.exchangeRateIndex,
    `stepCrises(${country.id}).exchangeRateIndex`,
  );
  const previousGrowth = assertFinite(
    country.lastMonthlyGdpGrowth,
    `stepCrises(${country.id}).lastMonthlyGdpGrowth`,
  );
  const previousGdp = assertFinite(
    country.economy.gdpBillionsUsd,
    `stepCrises(${country.id}).gdpBillionsUsd`,
  );
  const previousDebtRatio = assertFinite(
    country.fiscal.debtToGdpRatio,
    `stepCrises(${country.id}).debtToGdpRatio`,
  );
  const previousDebt = assertFinite(
    country.fiscal.debtBillionsUsd,
    `stepCrises(${country.id}).debtBillionsUsd`,
  );
  const restructuringConfig = config.crises.debt.restructuring;
  const restructures =
    crises.debt.status === "active" &&
    crises.debt.severityWeeks >= restructuringConfig.minActiveWeeks &&
    crises.debt.severityWeeks % restructuringConfig.minActiveWeeks === 0 &&
    previousDebtRatio >= restructuringConfig.debtToGdpThreshold;

  const investmentDrivers: Driver[] = [];
  const stabilityDrivers: Driver[] = [];
  const approvalDrivers: Driver[] = [];
  const bondDrivers: Driver[] = [];
  const exchangeDrivers: Driver[] = [];
  const growthDrivers: Driver[] = [];

  const debtStatus = crises.debt.status;
  if (debtStatus !== "inactive") {
    const limits = config.crises.debt.effects;
    investmentDrivers.push({
      id: "crisis_debt_investment",
      label: CRISIS_LABELS.debt,
      delta: -effectMagnitude(limits.investmentClimate, debtStatus) * shockMultiplier,
    });
    stabilityDrivers.push({
      id: "crisis_debt_stability",
      label: CRISIS_LABELS.debt,
      delta: -effectMagnitude(limits.socialStability, debtStatus) * shockMultiplier,
    });
    bondDrivers.push({
      id: "crisis_debt_risk_premium",
      label: CRISIS_LABELS.debt,
      delta:
        effectMagnitude(limits.bondYieldPremium, debtStatus) * shockMultiplier +
        (debtTransition.activated
          ? limits.activationBondYieldJump * shockMultiplier
          : 0),
    });
    growthDrivers.push({
      id: "crisis_debt_growth",
      label: CRISIS_LABELS.debt,
      delta: annualToWeeklyRate(
        effectMagnitude(limits.gdpGrowthAnnual, debtStatus) * shockMultiplier,
      ),
    });
  }

  const reservesStatus = crises.reserves.status;
  if (reservesStatus !== "inactive") {
    const limits = config.crises.reserves.effects;
    const depreciation =
      effectMagnitude(limits.exchangeRateDepreciation, reservesStatus) *
        shockMultiplier +
      (reservesTransition.activated
        ? limits.activationExchangeRateJump * shockMultiplier
        : 0);
    exchangeDrivers.push({
      id: "crisis_reserves_exchange_rate",
      label: CRISIS_LABELS.reserves,
      delta: previousExchangeRate * depreciation,
    });
    investmentDrivers.push({
      id: "crisis_reserves_investment",
      label: CRISIS_LABELS.reserves,
      delta: -effectMagnitude(limits.investmentClimate, reservesStatus) * shockMultiplier,
    });
  }

  const hyperinflationStatus = crises.hyperinflation.status;
  if (hyperinflationStatus !== "inactive") {
    const limits = config.crises.hyperinflation.effects;
    approvalDrivers.push({
      id: "crisis_hyperinflation_approval",
      label: CRISIS_LABELS.hyperinflation,
      delta:
        -effectMagnitude(limits.governmentApproval, hyperinflationStatus) *
        shockMultiplier,
    });
    stabilityDrivers.push({
      id: "crisis_hyperinflation_stability",
      label: CRISIS_LABELS.hyperinflation,
      delta:
        -effectMagnitude(limits.socialStability, hyperinflationStatus) *
        shockMultiplier,
    });
    growthDrivers.push({
      id: "crisis_hyperinflation_growth",
      label: CRISIS_LABELS.hyperinflation,
      delta: annualToWeeklyRate(
        effectMagnitude(limits.gdpGrowthAnnual, hyperinflationStatus) * shockMultiplier,
      ),
    });
  }

  const socialStatus = crises.social.status;
  if (socialStatus !== "inactive") {
    const limits = config.crises.social.effects;
    investmentDrivers.push({
      id: "crisis_social_investment",
      label: CRISIS_LABELS.social,
      delta: -effectMagnitude(limits.investmentClimate, socialStatus) * shockMultiplier,
    });
    approvalDrivers.push({
      id: "crisis_social_approval",
      label: CRISIS_LABELS.social,
      delta:
        -effectMagnitude(limits.governmentApproval, socialStatus) * shockMultiplier,
    });
    growthDrivers.push({
      id: "crisis_social_growth",
      label: CRISIS_LABELS.social,
      delta: annualToWeeklyRate(
        effectMagnitude(limits.gdpGrowthAnnual, socialStatus) * shockMultiplier,
      ),
    });
  }

  if (restructures) {
    approvalDrivers.push({
      id: "crisis_debt_restructuring_approval",
      label: "Reestructuración de deuda soberana",
      delta: -restructuringConfig.approvalPenalty,
    });
    bondDrivers.push({
      id: "crisis_debt_restructuring_relief",
      label: "Reestructuración de deuda soberana",
      delta: -restructuringConfig.bondYieldRelief,
    });
  }

  if (options.stabilizationPlanActive === true) {
    const stabilization = config.ai.discrete.stabilization;
    approvalDrivers.push({
      id: "ai_stabilization_approval",
      label: "Plan de Estabilización de la IA",
      delta: stabilization.approvalRecoveryPerWeek,
    });
    stabilityDrivers.push({
      id: "ai_stabilization_stability",
      label: "Plan de Estabilización de la IA",
      delta: stabilization.stabilityRecoveryPerWeek,
    });
  }

  const investmentClimate = createTrackedMetric(previousInvestment, investmentDrivers, [
    config.investmentClimate.minIndex,
    config.investmentClimate.maxIndex,
  ]);
  const socialStability = createTrackedMetric(previousStability, stabilityDrivers, [
    config.politics.minIndex,
    config.politics.maxIndex,
  ]);
  const governmentApproval = createTrackedMetric(previousApproval, approvalDrivers, [
    config.politics.minIndex,
    config.politics.maxIndex,
  ]);
  const bondYield10y = createTrackedMetric(previousBondYield, bondDrivers, [
    0,
    config.crises.maxBondYield,
  ]);
  const exchangeRateIndex = createTrackedMetric(
    previousExchangeRate,
    exchangeDrivers,
    [config.crises.minExchangeRateIndex, config.crises.maxExchangeRateIndex],
  );
  const rawGrowthDelta = growthDrivers.reduce(
    (total, driver) => total + driver.delta,
    0,
  );
  const crisisGrowthDelta = clamp(rawGrowthDelta, -0.25, 0);
  const actualGrowthDelta = (1 + previousGrowth) * (1 + crisisGrowthDelta) - 1;
  const growthScale =
    rawGrowthDelta !== 0
      ? (actualGrowthDelta - previousGrowth) / rawGrowthDelta
      : 0;
  const monthlyGdpGrowth = createTrackedMetric(
    previousGrowth,
    growthDrivers.map((driver) => ({ ...driver, delta: driver.delta * growthScale })),
  );

  const gdpFactor = 1 + crisisGrowthDelta;
  const nextGdp = previousGdp * gdpFactor;
  const gdpDelta = nextGdp - previousGdp;
  const gdpScale =
    rawGrowthDelta !== 0 && previousGdp > 0
      ? gdpDelta / (previousGdp * rawGrowthDelta)
      : 0;
  const gdp = createTrackedMetric(
    previousGdp,
    growthDrivers.map((driver) => ({
      ...driver,
      delta: previousGdp * driver.delta * gdpScale,
    })),
  );
  const restructuredDebt = restructures
    ? Math.max(
        config.fiscal.minDebtBillions,
        previousDebt * (1 - restructuringConfig.principalHaircutShare),
      )
    : previousDebt;
  const restructuredRatio =
    restructures && gdp.value > 0 ? restructuredDebt / gdp.value : previousDebtRatio;
  const debtToGdpRatio = createTrackedMetric(
    previousDebtRatio,
    restructures
      ? [
          {
            id: "debt_restructuring_haircut",
            label: "Reestructuración de deuda soberana",
            delta: restructuredRatio - previousDebtRatio,
          },
        ]
      : [],
  );
  const sectorGdpBillions: CountryRuntimeState["sectorGdpBillions"] = {
    agriculture: country.sectorGdpBillions.agriculture * gdpFactor,
    oilAndMining: country.sectorGdpBillions.oilAndMining * gdpFactor,
    industry: country.sectorGdpBillions.industry * gdpFactor,
    services: country.sectorGdpBillions.services * gdpFactor,
    technology: country.sectorGdpBillions.technology * gdpFactor,
  };

  const alerts: CrisisAlert[] = [];
  const debtAlert = alertFor("debt", crises.debt);
  if (debtAlert) {
    alerts.push(debtAlert);
  }
  const reservesAlert = alertFor("reserves", crises.reserves);
  if (reservesAlert) {
    alerts.push(reservesAlert);
  }
  const hyperinflationAlert = alertFor("hyperinflation", crises.hyperinflation);
  if (hyperinflationAlert) {
    alerts.push(hyperinflationAlert);
  }
  const socialAlert = alertFor("social", crises.social);
  if (socialAlert) {
    alerts.push(socialAlert);
  }

  const activated: CrisisId[] = [];
  const resolved: CrisisId[] = [];
  if (debtTransition.activated) {
    activated.push("debt");
  }
  if (reservesTransition.activated) {
    activated.push("reserves");
  }
  if (hyperinflationTransition.activated) {
    activated.push("hyperinflation");
  }
  if (socialTransition.activated) {
    activated.push("social");
  }
  if (debtTransition.resolved) {
    resolved.push("debt");
  }
  if (reservesTransition.resolved) {
    resolved.push("reserves");
  }
  if (hyperinflationTransition.resolved) {
    resolved.push("hyperinflation");
  }
  if (socialTransition.resolved) {
    resolved.push("social");
  }

  return {
    country: {
      ...country,
      sectorGdpBillions,
      investmentClimate: investmentClimate.value,
      lastMonthlyGdpGrowth: monthlyGdpGrowth.value,
      economy: {
        ...country.economy,
        gdpBillionsUsd: gdp.value,
        gdpPerCapitaPppUsd: country.economy.gdpPerCapitaPppUsd * gdpFactor,
        exchangeRateIndex: exchangeRateIndex.value,
      },
      fiscal: {
        ...country.fiscal,
        bondYield10y: bondYield10y.value,
        ...(restructures
          ? {
              debtBillionsUsd: restructuredDebt,
              debtToGdpRatio: debtToGdpRatio.value,
            }
          : {}),
      },
      politics: {
        ...country.politics,
        governmentApproval: governmentApproval.value,
        socialStability: socialStability.value,
      },
      crises,
    },
    crises,
    alerts,
    activated,
    resolved,
    metrics: {
      investmentClimate,
      socialStability,
      governmentApproval,
      bondYield10y,
      exchangeRateIndex,
      monthlyGdpGrowth,
      gdp,
      debtToGdpRatio,
    },
  };
}
