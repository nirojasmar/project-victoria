import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { getDifficultyPreset } from "../config/difficulty";
import { historyDate } from "../core/history";
import { annualToWeeklyRate, assertFinite, clamp } from "../core/math";
import type { Rng } from "../core/rng";
import {
  type ActiveTemporaryModifier,
  type DynamicEvent,
  type DynamicEventCatalog,
  type DynamicEventEffects,
  type DynamicEventMetricKey,
  type DynamicEventOption,
  type DynamicEventOutcome,
  type DynamicEventTriggerCondition,
  type PendingInteractiveEvent,
  type ResolvedInteractiveEvent,
  type ScheduledChainEvent,
} from "../schema/interactiveEvents";
import type { StructuralModifier } from "../schema/journal";
import type { CountryRuntimeState } from "../schema/simulationState";
import type { CountryId, GlobalMarketState, WorldState } from "../schema/worldState";
import {
  LEGISLATIVE_CORRUPTION_FLAG,
  LEGISLATIVE_SCANDAL_EVENT_ID,
} from "./legislation";

/** Métricas del informe mensual que un evento interactivo puede alterar. */
export type InteractiveReportMetric =
  | "gdp"
  | "inflationRate"
  | "unemploymentRate"
  | "debtToGdpRatio"
  | "investmentClimate"
  | "governmentApproval"
  | "socialStability"
  | "fiscalBalance"
  | "exchangeRateIndex"
  | "bondYield10y"
  | "securityIndex"
  | "infrastructureEnergy"
  | "infrastructureTransport"
  | "infrastructureTelecom";

/** Delta trazable que el orquestador debe reflejar en `WorldMonthlyReport`. */
export interface InteractiveMetricEffect {
  countryId: CountryId;
  metric: InteractiveReportMetric;
  driverId: string;
  label: string;
  delta: number;
}

/** Opciones del paso de eventos interactivos. */
export interface InteractiveEventsOptions {
  /** Catálogo de eventos dinámicos; sin él no se disparan eventos nuevos. */
  catalog?: DynamicEventCatalog;
  /** Elecciones del jugador: `instanceId -> optionId`. */
  eventChoices?: Record<string, string>;
  playerCountryId?: CountryId;
  config?: EngineConfig;
}

/** Resultado del paso semanal de eventos interactivos. */
export interface InteractiveEventsStepResult {
  world: WorldState;
  /** Eventos nuevos puestos a la espera del jugador en este tick. */
  triggered: readonly PendingInteractiveEvent[];
  /** Eventos resueltos en este tick (jugador o IA). */
  resolved: readonly ResolvedInteractiveEvent[];
  /** Deltas trazables para incorporar al informe del tick. */
  effects: readonly InteractiveMetricEffect[];
}

function finite(value: number | undefined, label: string): number {
  return value === undefined ? 0 : assertFinite(value, label);
}

function cloneCountry(country: CountryRuntimeState): CountryRuntimeState {
  return {
    ...country,
    economy: { ...country.economy },
    fiscal: { ...country.fiscal },
    politics: { ...country.politics },
    security: { ...country.security },
    infrastructure: { ...country.infrastructure },
    structuralModifiers: [...country.structuralModifiers],
    sectorGdpBillions: { ...country.sectorGdpBillions },
  };
}

function safeRatio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

/** Escala un shock negativo por el multiplicador de dificultad (neutro si es positivo o 1). */
function scaleNegativeShock(value: number, multiplier: number, isNegativeWhenPositive = false): number {
  if (multiplier === 1) {
    return value;
  }
  const isNegative = isNegativeWhenPositive ? value > 0 : value < 0;
  return isNegative ? value * multiplier : value;
}

/** Resuelve una métrica del catálogo con la misma semántica que el Journal. */
function resolveMetric(
  country: CountryRuntimeState,
  global: GlobalMarketState,
  metric: DynamicEventMetricKey,
  config: EngineConfig,
): number {
  switch (metric) {
    case "securityIndex":
      return country.security.securityIndex;
    case "internalConflictSeverity":
      return country.security.internalConflictSeverity;
    case "transport":
      return country.infrastructure.transport;
    case "energy":
      return country.infrastructure.energy;
    case "telecom":
      return country.infrastructure.telecom;
    case "infrastructureAverage":
      return (
        (country.infrastructure.energy +
          country.infrastructure.transport +
          country.infrastructure.telecom) /
        3
      );
    case "inflationRate":
      return country.economy.inflationRate;
    case "unemploymentRate":
      return country.economy.unemploymentRate;
    case "informalityRate":
      return country.economy.informalityRate;
    case "debtToGdpRatio":
      return country.fiscal.debtToGdpRatio;
    case "reservesBillionsUsd":
      return country.fiscal.reservesBillionsUsd;
    case "bondYield10y":
      return country.fiscal.bondYield10y;
    case "socialStability":
      return country.politics.socialStability;
    case "governmentApproval":
      return country.politics.governmentApproval;
    case "investmentClimate":
      return country.investmentClimate;
    case "gdpGrowthAnnual":
      return Math.pow(Math.max(1 + country.lastMonthlyGdpGrowth, 0), config.time.ticksPerYear) - 1;
    case "fiscalBalancePctGdp":
      return (country.lastFiscalBalanceBillions * config.time.ticksPerYear) /
        Math.max(country.economy.gdpBillionsUsd, 1e-9);
    case "agricultureShare":
      return country.economy.sectors.agriculture;
    case "oilMiningShare":
      return country.economy.sectors.oilAndMining;
    case "industryShare":
      return country.economy.sectors.industry;
    case "servicesShare":
      return country.economy.sectors.services;
    case "technologyShare":
      return country.economy.sectors.technology;
    case "globalOilPriceIndex":
      return global.globalOilPriceIndex;
    case "globalRiskFreeRate":
      return global.globalRiskFreeRate;
    case "globalDemandGrowthAnnual":
      return global.globalDemandGrowthAnnual;
    default: {
      const exhaustive: never = metric;
      throw new Error(`Métrica de evento no contemplada: ${String(exhaustive)}`);
    }
  }
}

function meetsCondition(
  country: CountryRuntimeState,
  global: GlobalMarketState,
  condition: DynamicEventTriggerCondition,
  config: EngineConfig,
): boolean {
  const current = assertFinite(
    resolveMetric(country, global, condition.metric, config),
    `stepInteractiveEvents(${country.id}).${condition.metric}`,
  );
  const threshold = assertFinite(
    condition.threshold,
    `stepInteractiveEvents(${country.id}).${condition.metric}.threshold`,
  );

  switch (condition.operator) {
    case ">=":
      return current >= threshold;
    case "<=":
      return current <= threshold;
    case ">":
      return current > threshold;
    case "<":
      return current < threshold;
    default: {
      const exhaustive: never = condition.operator;
      throw new Error(`Operador de condición no contemplado: ${String(exhaustive)}`);
    }
  }
}

function meetsAllConditions(
  country: CountryRuntimeState,
  global: GlobalMarketState,
  event: DynamicEvent,
  config: EngineConfig,
): boolean {
  return event.triggerConditions.every((condition) =>
    meetsCondition(country, global, condition, config),
  );
}

interface EffectApplication {
  country: CountryRuntimeState;
  effects: InteractiveMetricEffect[];
}

/** Aplica los efectos inmediatos de una opción con límites del motor. */
function applyOptionEffects(
  country: CountryRuntimeState,
  option: DynamicEventOption,
  instanceId: string,
  config: EngineConfig,
  shockMultiplier: number,
  outcome?: DynamicEventOutcome,
): EffectApplication {
  const next = cloneCountry(country);
  const effects: InteractiveMetricEffect[] = [];
  const label =
    outcome === undefined
      ? `Evento interactivo: ${option.label}`
      : `Evento interactivo: ${option.label} (${outcome.id})`;
  const sourceId =
    outcome === undefined
      ? `interactive_event:${instanceId}:${option.id}`
      : `interactive_event:${instanceId}:${option.id}:${outcome.id}`;

  const record = (metric: InteractiveReportMetric, before: number, after: number, field: string): void => {
    const delta = after - before;
    if (Math.abs(delta) > 1e-9) {
      effects.push({
        countryId: country.id,
        metric,
        driverId: `${sourceId}:${field}`,
        label,
        delta,
      });
    }
  };

  const e = outcome?.effects ?? option.effects;
  const approvalDelta = scaleNegativeShock(
    finite(e.governmentApprovalDelta, `${sourceId}.governmentApprovalDelta`),
    shockMultiplier,
  );
  if (approvalDelta !== 0) {
    const before = next.politics.governmentApproval;
    const after = clamp(before + approvalDelta, config.politics.minIndex, config.politics.maxIndex);
    next.politics = { ...next.politics, governmentApproval: after };
    record("governmentApproval", before, after, "governmentApproval");
  }

  const stabilityDelta = scaleNegativeShock(
    finite(e.socialStabilityDelta, `${sourceId}.socialStabilityDelta`),
    shockMultiplier,
  );
  if (stabilityDelta !== 0) {
    const before = next.politics.socialStability;
    const after = clamp(before + stabilityDelta, config.politics.minIndex, config.politics.maxIndex);
    next.politics = { ...next.politics, socialStability: after };
    record("socialStability", before, after, "socialStability");
  }

  const securityDelta = scaleNegativeShock(
    finite(e.securityIndexDelta, `${sourceId}.securityIndexDelta`),
    shockMultiplier,
  );
  if (securityDelta !== 0) {
    const before = next.security.securityIndex;
    const after = clamp(before + securityDelta, config.security.minIndex, config.security.maxIndex);
    next.security = { ...next.security, securityIndex: after };
    record("securityIndex", before, after, "securityIndex");
  }

  const investmentDelta = scaleNegativeShock(
    finite(e.investmentClimateDelta, `${sourceId}.investmentClimateDelta`),
    shockMultiplier,
  );
  if (investmentDelta !== 0) {
    const before = next.investmentClimate;
    const after = clamp(
      before + investmentDelta,
      config.investmentClimate.minIndex,
      config.investmentClimate.maxIndex,
    );
    next.investmentClimate = after;
    record("investmentClimate", before, after, "investmentClimate");
  }

  const inflationShock = scaleNegativeShock(
    finite(e.inflationShock, `${sourceId}.inflationShock`),
    shockMultiplier,
    true,
  );
  if (inflationShock !== 0) {
    const before = next.economy.inflationRate;
    const after = clamp(before + inflationShock, config.inflation.minRate, config.inflation.maxRate);
    next.economy = { ...next.economy, inflationRate: after };
    record("inflationRate", before, after, "inflationRate");
  }

  const unemploymentDelta = scaleNegativeShock(
    finite(e.unemploymentDelta, `${sourceId}.unemploymentDelta`),
    shockMultiplier,
    true,
  );
  if (unemploymentDelta !== 0) {
    const before = next.economy.unemploymentRate;
    const after = clamp(
      before + unemploymentDelta,
      config.labor.unemploymentMin,
      config.labor.unemploymentMax,
    );
    next.economy = { ...next.economy, unemploymentRate: after };
    record("unemploymentRate", before, after, "unemploymentRate");
  }

  const exchangeShock = scaleNegativeShock(
    finite(e.exchangeRateShock, `${sourceId}.exchangeRateShock`),
    shockMultiplier,
  );
  if (exchangeShock !== 0) {
    const before = next.economy.exchangeRateIndex;
    const after = clamp(
      before + exchangeShock,
      config.crises.minExchangeRateIndex,
      config.crises.maxExchangeRateIndex,
    );
    next.economy = { ...next.economy, exchangeRateIndex: after };
    record("exchangeRateIndex", before, after, "exchangeRateIndex");
  }

  const bondShock = scaleNegativeShock(
    finite(e.bondYieldShock, `${sourceId}.bondYieldShock`),
    shockMultiplier,
    true,
  );
  if (bondShock !== 0) {
    const before = next.fiscal.bondYield10y;
    const after = clamp(
      before + bondShock,
      config.events.minBondYield,
      config.crises.maxBondYield,
    );
    next.fiscal = { ...next.fiscal, bondYield10y: after };
    record("bondYield10y", before, after, "bondYield10y");
  }

  const fiscalDelta = scaleNegativeShock(
    finite(e.fiscalBalanceBillionsUsd, `${sourceId}.fiscalBalanceBillionsUsd`),
    shockMultiplier,
  );
  if (fiscalDelta !== 0) {
    const before = next.lastFiscalBalanceBillions;
    const after = assertFinite(
      before + fiscalDelta,
      `stepInteractiveEvents(${country.id}).lastFiscalBalanceBillions`,
    );
    next.lastFiscalBalanceBillions = after;
    record("fiscalBalance", before, after, "fiscalBalance");
    // Un flujo fiscal sin deuda explícita se financia con deuda; `stepFiscal` reemplaza
    // `lastFiscalBalanceBillions` cada tick, así que el costo desaparecería sin este asiento.
    if (e.debtBillionsUsd === undefined) {
      const beforeRatio = next.fiscal.debtToGdpRatio;
      const debt = Math.max(config.fiscal.minDebtBillions, next.fiscal.debtBillionsUsd - fiscalDelta);
      const ratio = assertFinite(
        safeRatio(debt, next.economy.gdpBillionsUsd),
        `stepInteractiveEvents(${country.id}).debtToGdpRatio`,
      );
      next.fiscal = { ...next.fiscal, debtBillionsUsd: debt, debtToGdpRatio: ratio };
      record("debtToGdpRatio", beforeRatio, ratio, "debtToGdpRatio");
    }
  }

  const debtDelta = scaleNegativeShock(
    finite(e.debtBillionsUsd, `${sourceId}.debtBillionsUsd`),
    shockMultiplier,
    true,
  );
  if (debtDelta !== 0) {
    const beforeRatio = next.fiscal.debtToGdpRatio;
    const debt = Math.max(config.fiscal.minDebtBillions, next.fiscal.debtBillionsUsd + debtDelta);
    const ratio = assertFinite(
      safeRatio(debt, next.economy.gdpBillionsUsd),
      `stepInteractiveEvents(${country.id}).debtToGdpRatio`,
    );
    next.fiscal = { ...next.fiscal, debtBillionsUsd: debt, debtToGdpRatio: ratio };
    record("debtToGdpRatio", beforeRatio, ratio, "debtToGdpRatio");
  }

  const reservesDelta = scaleNegativeShock(
    finite(e.reservesBillionsUsd, `${sourceId}.reservesBillionsUsd`),
    shockMultiplier,
  );
  if (reservesDelta !== 0) {
    const reserves = Math.max(0, next.fiscal.reservesBillionsUsd + reservesDelta);
    next.fiscal = { ...next.fiscal, reservesBillionsUsd: reserves };
  }

  const gdpShock = scaleNegativeShock(
    finite(e.gdpGrowthShock, `${sourceId}.gdpGrowthShock`),
    shockMultiplier,
  );
  if (gdpShock !== 0) {
    const growthBefore = next.lastMonthlyGdpGrowth;
    const growthAfter = clamp(
      growthBefore + annualToWeeklyRate(gdpShock),
      config.economy.minMonthlyGrowth,
      config.economy.maxMonthlyGrowth,
    );
    next.lastMonthlyGdpGrowth = growthAfter;
    const factor = 1 + (growthAfter - growthBefore);
    const gdpBefore = next.economy.gdpBillionsUsd;
    const gdpAfter = assertFinite(
      gdpBefore * factor,
      `stepInteractiveEvents(${country.id}).gdpBillionsUsd`,
    );
    next.economy = { ...next.economy, gdpBillionsUsd: gdpAfter };
    next.sectorGdpBillions = Object.fromEntries(
      Object.entries(next.sectorGdpBillions).map(([sector, value]) => [sector, value * factor]),
    ) as CountryRuntimeState["sectorGdpBillions"];
    record("gdp", gdpBefore, gdpAfter, "gdp");
    // El shock de PIB altera el denominador del ratio: se re-sincroniza el invariante
    // `debtToGdpRatio === debtBillionsUsd / gdpBillionsUsd` en el mismo tick.
    const beforeRatio = next.fiscal.debtToGdpRatio;
    const ratio = assertFinite(
      safeRatio(next.fiscal.debtBillionsUsd, gdpAfter),
      `stepInteractiveEvents(${country.id}).debtToGdpRatio`,
    );
    next.fiscal = { ...next.fiscal, debtToGdpRatio: ratio };
    record("debtToGdpRatio", beforeRatio, ratio, "debtToGdpRatio");
  }

  const infraFields: {
    field: keyof DynamicEventEffects;
    key: "energy" | "transport" | "telecom";
    metric: InteractiveReportMetric;
  }[] = [
    { field: "energyInfraDelta", key: "energy", metric: "infrastructureEnergy" },
    { field: "transportInfraDelta", key: "transport", metric: "infrastructureTransport" },
    { field: "telecomInfraDelta", key: "telecom", metric: "infrastructureTelecom" },
  ];
  for (const entry of infraFields) {
    const delta = scaleNegativeShock(
      finite(e[entry.field], `${sourceId}.${entry.field}`),
      shockMultiplier,
    );
    if (delta === 0) {
      continue;
    }
    const before = next.infrastructure[entry.key];
    const after = clamp(before + delta, config.infrastructure.minIndex, config.infrastructure.maxIndex);
    next.infrastructure = { ...next.infrastructure, [entry.key]: after };
    record(entry.metric, before, after, entry.field);
  }

  return { country: next, effects };
}

/** El evento raíz de escándalo consume la bandera que habilita su propia cadena. */
function clearScandalRootFlag(
  flags: readonly string[],
  event: DynamicEvent,
): readonly string[] {
  return event.id === LEGISLATIVE_SCANDAL_EVENT_ID
    ? flags.filter((flag) => flag !== LEGISLATIVE_CORRUPTION_FLAG)
    : flags;
}

/**
 * Reemplaza los temporizadores activos que comparten `(countryId, modifierId)`
 * con las concesiones nuevas; si hay varias nuevas para la misma clave gana la última.
 */
export function mergeActiveTemporaryModifiers(
  existing: readonly ActiveTemporaryModifier[],
  additions: readonly ActiveTemporaryModifier[],
): ActiveTemporaryModifier[] {
  const keyOf = (modifier: ActiveTemporaryModifier): string =>
    `${modifier.countryId}:${modifier.modifierId}`;
  const lastAdditionByKey = new Map<string, ActiveTemporaryModifier>();
  for (const addition of additions) {
    lastAdditionByKey.set(keyOf(addition), addition);
  }
  return [
    ...existing.filter((current) => !lastAdditionByKey.has(keyOf(current))),
    ...lastAdditionByKey.values(),
  ];
}

/** Convierte los modificadores temporales de la opción en estructurales reales. */
function applyTemporaryModifiers(
  active: readonly ActiveTemporaryModifier[],
  country: CountryRuntimeState,
  option: DynamicEventOption,
  instanceId: string,
  tick: number,
): { active: ActiveTemporaryModifier[]; country: CountryRuntimeState } {
  if (option.temporaryModifiers.length === 0) {
    return { active: [...active], country };
  }

  const nextActive = [...active];
  const nextCountry = cloneCountry(country);
  for (const temporary of option.temporaryModifiers) {
    const modifier: StructuralModifier = {
      id: `temp:${instanceId}:${temporary.id}`,
      name: temporary.name,
      description: temporary.description,
      severity: 1,
      effects: { ...temporary.effects },
      isRemovable: false,
    };
    nextActive.push({
      instanceId,
      countryId: country.id,
      modifierId: temporary.id,
      expiresTick: tick + temporary.durationWeeks,
      modifier,
    });
    if (!nextCountry.structuralModifiers.some((current) => current.id === modifier.id)) {
      nextCountry.structuralModifiers = [...nextCountry.structuralModifiers, modifier];
    }
  }
  return { active: nextActive, country: nextCountry };
}

/** Pesos y umbrales de la puntuación IA, centralizados para calibrar sin tocar la lógica. */
const SCORE_WEIGHTS = {
  approval: 1,
  stability: 1,
  security: 1,
  investmentClimate: 1,
  fiscalBalancePct: 1,
  debtPct: 1,
  inflationPct: 1,
  unemploymentPct: 1,
  exchangeRate: 0.1,
  bondYield: 10,
  gdpGrowth: 100,
  reservesPct: 1,
  temporaryStability: 1,
  temporaryInvestmentClimate: 1,
  temporarySecurity: 1,
  temporaryGdpAnnual: 20,
  temporaryInflationAnnual: 20,
  debtPressureMax: 2,
  inflationPressureBase: 0.15,
  inflationPressureMax: 2,
  stabilityComfort: 60,
  securityComfort: 60,
  investmentComfort: 55,
  approvalComfort: 50,
} as const;

/** Puntúa una opción para la IA con el estado del país; determinista y sin azar. */
function scoreOption(option: DynamicEventOption, country: CountryRuntimeState): number {
  if (option.outcomes !== undefined && option.outcomes.length > 0) {
    let totalWeight = 0;
    let weightedScore = 0;
    for (const outcome of option.outcomes) {
      const weight = assertFinite(outcome.weight, "ai.outcome.weight");
      totalWeight += weight;
      weightedScore += weight * scoreEffectsOnly(outcome.effects, country);
    }
    return assertFinite(weightedScore / totalWeight, `stepInteractiveEvents(${country.id}).aiScore`);
  }
  const e = option.effects;
  const gdp = Math.max(country.economy.gdpBillionsUsd, 1e-9);
  const w = SCORE_WEIGHTS;
  const debtPressure = clamp(country.fiscal.debtToGdpRatio, 0, w.debtPressureMax);
  const inflationPressure = clamp(
    country.economy.inflationRate / w.inflationPressureBase,
    0,
    w.inflationPressureMax,
  );
  const stabilityGap = clamp((w.stabilityComfort - country.politics.socialStability) / w.stabilityComfort, 0, 1);
  const securityGap = clamp((w.securityComfort - country.security.securityIndex) / w.securityComfort, 0, 1);
  const investmentGap = clamp((w.investmentComfort - country.investmentClimate) / w.investmentComfort, 0, 1);
  const approvalGap = clamp((w.approvalComfort - country.politics.governmentApproval) / w.approvalComfort, 0, 1);

  let score = 0;
  score += finite(e.governmentApprovalDelta, "ai.governmentApprovalDelta") * w.approval * (1 + approvalGap);
  score += finite(e.socialStabilityDelta, "ai.socialStabilityDelta") * w.stability * (1 + stabilityGap);
  score += finite(e.securityIndexDelta, "ai.securityIndexDelta") * w.security * (1 + securityGap);
  score += finite(e.investmentClimateDelta, "ai.investmentClimateDelta") * w.investmentClimate * (1 + investmentGap);
  score += (finite(e.fiscalBalanceBillionsUsd, "ai.fiscalBalance") / gdp) * 100 * w.fiscalBalancePct * (1 + debtPressure);
  score -= (finite(e.debtBillionsUsd, "ai.debt") / gdp) * 100 * w.debtPct;
  score -= finite(e.inflationShock, "ai.inflationShock") * 100 * w.inflationPct * (1 + inflationPressure);
  score -= finite(e.unemploymentDelta, "ai.unemployment") * 100 * w.unemploymentPct;
  score += finite(e.exchangeRateShock, "ai.exchangeRateShock") * w.exchangeRate;
  score -= finite(e.bondYieldShock, "ai.bondYieldShock") * w.bondYield;
  score += finite(e.gdpGrowthShock, "ai.gdpGrowthShock") * w.gdpGrowth;
  score += (finite(e.reservesBillionsUsd, "ai.reserves") / gdp) * 100 * w.reservesPct;

  for (const temporary of option.temporaryModifiers) {
    const me = temporary.effects;
    score +=
      finite(me.stability, "ai.temp.stability") *
      w.temporaryStability *
      (1 + stabilityGap) *
      temporary.durationWeeks;
    score +=
      finite(me.investmentClimate, "ai.temp.investmentClimate") *
      w.temporaryInvestmentClimate *
      (1 + investmentGap) *
      temporary.durationWeeks;
    score +=
      finite(me.securityIndex, "ai.temp.securityIndex") *
      w.temporarySecurity *
      (1 + securityGap) *
      temporary.durationWeeks;
    score +=
      finite(me.gdpGrowthAnnual, "ai.temp.gdpGrowthAnnual") *
      w.temporaryGdpAnnual *
      temporary.durationWeeks;
    score -=
      finite(me.inflationAnnual, "ai.temp.inflationAnnual") *
      w.temporaryInflationAnnual *
      (1 + inflationPressure) *
      temporary.durationWeeks;
  }

  return assertFinite(score, `stepInteractiveEvents(${country.id}).aiScore`);
}

function scoreEffectsOnly(effects: DynamicEventEffects, country: CountryRuntimeState): number {
  return scoreOption(
    {
      id: "outcome",
      label: "outcome",
      description: "outcome",
      tradeoffSummary: "outcome",
      effects,
      temporaryModifiers: [],
    },
    country,
  );
}

/** Normaliza la fuente del modificador a [0, 1]; 0.5 si no hay datos de gabinete o regiones. */
function modifierSourceNormalized(
  world: WorldState,
  country: CountryRuntimeState,
  source: NonNullable<DynamicEventOption["modifierSource"]>,
): number {
  if (source === "ministerCompetence") {
    const cabinet = country.cabinetV2 ?? world.cabinetV2?.[country.id];
    const competences = cabinet
      ? Object.values(cabinet).flatMap((slot) => (slot ? [slot.minister.competence] : []))
      : [];
    if (competences.length > 0) {
      const average = competences.reduce((sum, value) => sum + value, 0) / competences.length;
      return clamp((average - 1) / 4, 0, 1);
    }
    const legacy = world.cabinet?.[country.id];
    const legacyCompetences = legacy
      ? Object.values(legacy).flatMap((slot) => (slot ? [slot.minister.competence] : []))
      : [];
    if (legacyCompetences.length > 0) {
      const average =
        legacyCompetences.reduce((sum, value) => sum + value, 0) / legacyCompetences.length;
      return clamp(average / 100, 0, 1);
    }
    return 0.5;
  }
  const regions = country.regions ?? [];
  if (regions.length === 0) {
    return 0.5;
  }
  const averageOrder = regions.reduce((sum, region) => sum + region.regionalOrder, 0) / regions.length;
  return clamp(averageOrder / 100, 0, 1);
}

/** Sortea un outcome determinista con `rng`, aplicando el bono de `modifierSource` a los favorables. */
function pickOutcome(
  option: DynamicEventOption,
  country: CountryRuntimeState,
  world: WorldState,
  config: EngineConfig,
  rng: Rng,
): DynamicEventOutcome | undefined {
  const outcomes = option.outcomes;
  if (outcomes === undefined || outcomes.length === 0) {
    return undefined;
  }
  const normalized =
    option.modifierSource === undefined
      ? 0
      : modifierSourceNormalized(world, country, option.modifierSource);
  const bonusFactor = 1 + config.interactiveEvents.outcomeModifierBonusMax * normalized;
  const weights = outcomes.map((outcome) => {
    const base = assertFinite(outcome.weight, "stepInteractiveEvents.outcome.weight");
    const favorable = scoreEffectsOnly(outcome.effects, country) > 0;
    return favorable ? base * bonusFactor : base;
  });
  const total = assertFinite(
    weights.reduce((sum, weight) => sum + weight, 0),
    "stepInteractiveEvents.outcome.totalWeight",
  );
  const roll = assertFinite(rng.next(), "stepInteractiveEvents.outcome.roll") * total;
  let cumulative = 0;
  for (let index = 0; index < outcomes.length; index += 1) {
    const outcome = outcomes[index];
    const weight = weights[index];
    if (outcome === undefined || weight === undefined) continue;
    cumulative += weight;
    if (roll < cumulative) {
      return outcome;
    }
  }
  return outcomes[outcomes.length - 1];
}

/** Construye la opción efectiva con la cadena/modificador del outcome sorteado. */
function withOutcome(option: DynamicEventOption, outcome: DynamicEventOutcome | undefined): DynamicEventOption {
  if (outcome === undefined) {
    return option;
  }
  const nextEventId = outcome.nextEventId ?? option.nextEventId;
  const chainDelayWeeks = outcome.chainDelayWeeks ?? option.chainDelayWeeks;
  const grantsModifier = outcome.grantsModifier ?? option.grantsModifier;
  return {
    ...option,
    effects: outcome.effects,
    ...(nextEventId !== undefined ? { nextEventId } : {}),
    ...(chainDelayWeeks !== undefined ? { chainDelayWeeks } : {}),
    ...(grantsModifier !== undefined ? { grantsModifier } : {}),
  };
}

/** Elige la opción de mayor puntuación; la primera gana los empates. */
function chooseAiOption(event: DynamicEvent, country: CountryRuntimeState): DynamicEventOption {
  let best = event.options[0];
  if (best === undefined) {
    throw new Error(`El evento "${event.id}" no tiene opciones`);
  }
  let bestScore = scoreOption(best, country);
  for (let index = 1; index < event.options.length; index += 1) {
    const candidate = event.options[index];
    if (candidate === undefined) {
      continue;
    }
    const score = scoreOption(candidate, country);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

function setCooldown(
  cooldowns: Record<CountryId, Record<string, number>>,
  countryId: CountryId,
  eventId: string,
  expiresTick: number,
): void {
  cooldowns[countryId] = { ...(cooldowns[countryId] ?? {}), [eventId]: expiresTick };
}

/**
 * Último tick en que se disparó un evento para el país, derivado de los
 * cooldowns por evento ya persistidos (`expiración - cooldownWeeks`). Sin
 * estado nuevo: los guardados existentes ya contienen esos cooldowns.
 */
function lastEventTriggerTick(
  cooldownsForCountry: Record<string, number> | undefined,
  events: readonly DynamicEvent[],
): number | null {
  if (!cooldownsForCountry) {
    return null;
  }
  let last: number | null = null;
  for (const event of events) {
    const expiresTick = cooldownsForCountry[event.id];
    if (expiresTick !== undefined) {
      const triggeredTick = expiresTick - event.cooldownWeeks;
      last = last === null ? triggeredTick : Math.max(last, triggeredTick);
    }
  }
  return last;
}

function copyCooldowns(
  cooldowns: WorldState["interactiveEventCooldowns"],
): Record<CountryId, Record<string, number>> {
  return Object.fromEntries(
    Object.entries(cooldowns).map(([countryId, events]) => [countryId, { ...events }]),
  );
}

/** Retardo por defecto entre pasos de una cadena, en ticks semanales. */
const DEFAULT_CHAIN_DELAY_WEEKS = 4;

/** Copia profunda de las opciones del evento para congelarlas en el pendiente. */
function copyEventOptions(event: DynamicEvent): PendingInteractiveEvent["options"] {
  return event.options.map((option) => ({
    ...option,
    effects: { ...option.effects },
    temporaryModifiers: option.temporaryModifiers.map((modifier) => ({
      ...modifier,
      effects: { ...modifier.effects },
    })),
    ...(option.outcomes !== undefined
      ? {
          outcomes: option.outcomes.map((outcome) => ({
            ...outcome,
            effects: { ...outcome.effects },
            ...(outcome.grantsModifier !== undefined
              ? {
                  grantsModifier: {
                    ...outcome.grantsModifier,
                    effects: { ...outcome.grantsModifier.effects },
                  },
                }
              : {}),
          })),
        }
      : {}),
    ...(option.setsFlags !== undefined ? { setsFlags: [...option.setsFlags] } : {}),
    ...(option.clearsFlags !== undefined ? { clearsFlags: [...option.clearsFlags] } : {}),
    ...(option.grantsModifier !== undefined
      ? {
          grantsModifier: {
            ...option.grantsModifier,
            effects: { ...option.grantsModifier.effects },
          },
        }
      : {}),
  }));
}

/** Aplica banderas, modificador otorgado y encolado de cadena de una opción. */
function applyOptionState(
  currentFlags: readonly string[],
  country: CountryRuntimeState,
  option: DynamicEventOption,
  tick: number,
  chainId: string,
  scheduled: readonly ScheduledChainEvent[],
): {
  flags: string[];
  country: CountryRuntimeState;
  scheduled: ScheduledChainEvent[];
} {
  const flags = [...currentFlags];
  for (const flag of option.setsFlags ?? []) {
    if (!flags.includes(flag)) {
      flags.push(flag);
    }
  }
  if (option.clearsFlags !== undefined) {
    const clears = new Set(option.clearsFlags);
    for (let index = flags.length - 1; index >= 0; index -= 1) {
      const flag = flags[index];
      if (flag !== undefined && clears.has(flag)) {
        flags.splice(index, 1);
      }
    }
  }

  let nextCountry = country;
  if (option.grantsModifier !== undefined) {
    const modifier: StructuralModifier = {
      ...option.grantsModifier,
      effects: { ...option.grantsModifier.effects },
    };
    nextCountry = cloneCountry(country);
    const exists = nextCountry.structuralModifiers.some(
      (current) => current.id === modifier.id,
    );
    nextCountry.structuralModifiers = exists
      ? nextCountry.structuralModifiers.map((current) =>
          current.id === modifier.id ? modifier : current,
        )
      : [...nextCountry.structuralModifiers, modifier];
  }

  const nextScheduled = [...scheduled];
  if (option.nextEventId !== undefined) {
    nextScheduled.push({
      eventId: option.nextEventId,
      countryId: country.id,
      triggerTick: tick + (option.chainDelayWeeks ?? DEFAULT_CHAIN_DELAY_WEEKS),
      chainId,
    });
  }

  return { flags, country: nextCountry, scheduled: nextScheduled };
}

/** Condiciones no métricas del template: banderas, Journal y tecnología. */
function meetsEventGuards(
  flags: readonly string[],
  country: CountryRuntimeState,
  event: DynamicEvent,
): boolean {
  for (const flag of event.requiresFlags ?? []) {
    if (!flags.includes(flag)) {
      return false;
    }
  }
  for (const flag of event.forbidsFlags ?? []) {
    if (flags.includes(flag)) {
      return false;
    }
  }
  if (event.onJournalCompleted !== undefined) {
    const entry = country.journalEntries.find(
      (candidate) => candidate.id === event.onJournalCompleted,
    );
    if (entry?.status !== "completed") {
      return false;
    }
  }
  // Fase 5: mientras no exista sistema de tecnologías, el gancho no dispara.
  if (event.onTechUnlocked !== undefined) {
    return false;
  }
  return true;
}

/** Los pasos 2+ de una cadena solo se disparan desde `scheduledChainEvents`. */
function isChainFollowUp(event: DynamicEvent): boolean {
  return (
    event.isChainFollowUp === true ||
    (event.chainStep !== undefined && event.chainStep > 1)
  );
}

/**
 * Avanza los eventos interactivos de un tick: expira modificadores temporales,
 * resuelve las elecciones del jugador, dispara nuevos eventos y resuelve
 * automáticamente los de países IA. Función pura: no muta `world`.
 */
export function stepInteractiveEvents(
  world: WorldState,
  options: InteractiveEventsOptions,
  rng: Rng,
): InteractiveEventsStepResult {
  const config = options.config ?? ENGINE_CONFIG;
  const tick = world.tick;
  const difficultyShockMultiplier =
    getDifficultyPreset(world.difficulty).shockSeverityMultiplier;
  const date = historyDate(world.year, world.month, world.week);
  const playerCountryId = options.playerCountryId ?? world.playerCountryId;
  const shockMultiplierFor = (countryId: CountryId): number =>
    playerCountryId !== undefined && countryId === playerCountryId
      ? difficultyShockMultiplier
      : 1;

  const drafts: Record<CountryId, CountryRuntimeState> = {};
  const getCountry = (countryId: CountryId): CountryRuntimeState => {
    const existing = drafts[countryId];
    if (existing !== undefined) {
      return existing;
    }
    const current = world.countries[countryId];
    if (current === undefined) {
      throw new RangeError(`stepInteractiveEvents: país desconocido "${countryId}"`);
    }
    const clone = cloneCountry(current);
    drafts[countryId] = clone;
    return clone;
  };

  const effects: InteractiveMetricEffect[] = [];
  let activeModifiers: ActiveTemporaryModifier[] = [];
  let eventFlags: Record<CountryId, readonly string[]> = { ...world.eventFlags };
  let scheduledChainEvents: ScheduledChainEvent[] = [...world.scheduledChainEvents];

  // 1) Expira los modificadores temporales cuyo plazo ya concluyó.
  for (const active of world.activeTemporaryModifiers) {
    if (tick >= active.expiresTick) {
      const country = getCountry(active.countryId);
      country.structuralModifiers = country.structuralModifiers.filter(
        (modifier) => modifier.id !== active.modifier.id,
      );
    } else {
      activeModifiers.push(active);
    }
  }

  // 2) Resuelve las elecciones del jugador contra los eventos pendientes.
  const choices = options.eventChoices ?? {};
  const remainingPending: PendingInteractiveEvent[] = [];
  const resolved: ResolvedInteractiveEvent[] = [];
  for (const pending of world.pendingEvents) {
    const optionId = choices[pending.instanceId];
    if (optionId === undefined) {
      remainingPending.push(pending);
      continue;
    }
    const option = pending.options.find((candidate) => candidate.id === optionId);
    if (option === undefined) {
      // Elección inválida: se ignora y el evento sigue pendiente.
      remainingPending.push(pending);
      continue;
    }
    const outcome = pickOutcome(
      option,
      getCountry(pending.countryId),
      world,
      config,
      rng,
    );
    const effectiveOption = withOutcome(option, outcome);
    const country = applyOptionEffects(
      getCountry(pending.countryId),
      option,
      pending.instanceId,
      config,
      shockMultiplierFor(pending.countryId),
      outcome,
    );
    drafts[pending.countryId] = country.country;
    effects.push(...country.effects);

    const temporary = applyTemporaryModifiers(
      activeModifiers,
      country.country,
      option,
      pending.instanceId,
      tick,
    );
    activeModifiers = temporary.active;
    drafts[pending.countryId] = temporary.country;

    const optionState = applyOptionState(
      eventFlags[pending.countryId] ?? [],
      temporary.country,
      effectiveOption,
      tick,
      pending.chainId ?? pending.eventId,
      scheduledChainEvents,
    );
    eventFlags = { ...eventFlags, [pending.countryId]: optionState.flags };
    drafts[pending.countryId] = optionState.country;
    scheduledChainEvents = optionState.scheduled;

    resolved.push({
      instanceId: pending.instanceId,
      eventId: pending.eventId,
      countryId: pending.countryId,
      optionId: option.id,
      optionLabel: option.label,
      ...(outcome !== undefined
        ? { outcomeId: outcome.id, narrativeResult: outcome.narrativeResult }
        : {}),
      resolvedBy: "player",
      tick,
      date,
    });
  }

  const triggered: PendingInteractiveEvent[] = [];
  const cooldowns = copyCooldowns(world.interactiveEventCooldowns);

  // 3) Dispara los pasos de cadena encolados cuyo tick ya venció.
  if (options.catalog !== undefined) {
    const remainingScheduled: ScheduledChainEvent[] = [];
    let chained: ScheduledChainEvent[] = [];
    const dispatchedKeys = new Set<string>();
    for (const scheduled of scheduledChainEvents) {
      if (scheduled.triggerTick > tick) {
        remainingScheduled.push(scheduled);
        continue;
      }
      const event = options.catalog.events.find(
        (candidate) => candidate.id === scheduled.eventId,
      );
      if (event === undefined) {
        // Sin el template destino no se puede disparar: se conserva la cadena.
        remainingScheduled.push(scheduled);
        continue;
      }
      const countryId = scheduled.countryId;
      const isPlayer = playerCountryId !== undefined && countryId === playerCountryId;
      if (
        !meetsEventGuards(eventFlags[countryId] ?? [], getCountry(countryId), event) ||
        !meetsAllConditions(getCountry(countryId), world.global, event, config)
      ) {
        // El destino ya no aplica (banderas o condiciones métricas): la cadena se descarta.
        continue;
      }
      const dispatchKey = `${countryId}:${event.id}`;
      if (
        dispatchedKeys.has(dispatchKey) ||
        remainingPending.some(
          (pending) => pending.countryId === countryId && pending.eventId === event.id,
        )
      ) {
        remainingScheduled.push(scheduled);
        continue;
      }
      // Los pasos de cadena ya decididos por el jugador no se bloquean por el cupo de eventos aleatorios.
      const instanceId = `${event.id}:${countryId}:${tick}`;
      if (isPlayer) {
        eventFlags = {
          ...eventFlags,
          [countryId]: clearScandalRootFlag(eventFlags[countryId] ?? [], event),
        };
        const pending: PendingInteractiveEvent = {
          instanceId,
          eventId: event.id,
          countryId,
          tick,
          date,
          title: event.title,
          description: event.description,
          category: event.category,
          chainId: scheduled.chainId,
          ...(event.chainStep !== undefined ? { chainStep: event.chainStep } : {}),
          options: copyEventOptions(event),
        };
        remainingPending.push(pending);
        triggered.push(pending);
        dispatchedKeys.add(dispatchKey);
        continue;
      }

      const option = chooseAiOption(event, getCountry(countryId));
      const outcome = pickOutcome(option, getCountry(countryId), world, config, rng);
      const effectiveOption = withOutcome(option, outcome);
      const applied = applyOptionEffects(
        getCountry(countryId),
        option,
        instanceId,
        config,
        shockMultiplierFor(countryId),
        outcome,
      );
      drafts[countryId] = applied.country;
      effects.push(...applied.effects);

      const temporary = applyTemporaryModifiers(
        activeModifiers,
        applied.country,
        option,
        instanceId,
        tick,
      );
      activeModifiers = temporary.active;
      drafts[countryId] = temporary.country;

      const optionState = applyOptionState(
        eventFlags[countryId] ?? [],
        temporary.country,
        effectiveOption,
        tick,
        scheduled.chainId,
        chained,
      );
      eventFlags = {
        ...eventFlags,
        [countryId]: clearScandalRootFlag(optionState.flags, event),
      };
      drafts[countryId] = optionState.country;
      chained = optionState.scheduled;

      resolved.push({
        instanceId,
        eventId: event.id,
        countryId,
        optionId: option.id,
        optionLabel: option.label,
        ...(outcome !== undefined
          ? { outcomeId: outcome.id, narrativeResult: outcome.narrativeResult }
          : {}),
        resolvedBy: "ai",
        tick,
        date,
      });
      dispatchedKeys.add(dispatchKey);
    }
    scheduledChainEvents = [...remainingScheduled, ...chained];
  }

  // 4) Dispara eventos nuevos o los resuelve automáticamente para la IA.
  if (options.catalog !== undefined) {
    for (const countryId of world.countryOrder) {
      const initial = getCountry(countryId);
      if (!initial.playable) {
        continue;
      }
      const isPlayer = playerCountryId !== undefined && countryId === playerCountryId;

      const lastTriggerTick = lastEventTriggerTick(
        cooldowns[countryId],
        options.catalog.events,
      );
      if (
        lastTriggerTick !== null &&
        tick - lastTriggerTick < config.interactiveEvents.minWeeksBetweenEvents
      ) {
        continue;
      }
      const interactiveConfig = config.interactiveEvents;
      let newEventsThisTick = 0;
      let playerCapacity = isPlayer
        ? interactiveConfig.maxPendingEvents -
          remainingPending.filter((pending) => pending.countryId === countryId).length
        : Number.POSITIVE_INFINITY;
      if (playerCapacity <= 0) {
        continue;
      }

      const cooldownsForCountry = cooldowns[countryId];
      const pool: { event: DynamicEvent; gateWeight: number; weight: number }[] = [];
      for (const event of options.catalog.events) {
        if (isChainFollowUp(event)) {
          continue;
        }
        if (!meetsEventGuards(eventFlags[countryId] ?? [], getCountry(countryId), event)) {
          continue;
        }
        if (!meetsAllConditions(getCountry(countryId), world.global, event, config)) {
          continue;
        }
        if (tick < (cooldownsForCountry?.[event.id] ?? 0)) {
          continue;
        }
        if (
          remainingPending.some(
            (pending) => pending.countryId === countryId && pending.eventId === event.id,
          )
        ) {
          continue;
        }
        const baseWeight = assertFinite(
          event.weight ?? interactiveConfig.defaultEventWeight,
          `stepInteractiveEvents(${countryId}).${event.id}.weight`,
        );
        const gateWeight =
          baseWeight *
          assertFinite(
            event.weeklyProbability,
            `stepInteractiveEvents(${countryId}).${event.id}.weeklyProbability`,
          );
        let weight = gateWeight;
        const expiresTick = cooldownsForCountry?.[event.id];
        if (expiresTick !== undefined) {
          const lastForEvent = expiresTick - event.cooldownWeeks;
          if (tick - lastForEvent < interactiveConfig.recencyWindowWeeks) {
            weight *= interactiveConfig.recencyPenaltyFactor;
          }
        }
        pool.push({ event, gateWeight, weight });
      }

      while (
        newEventsThisTick < interactiveConfig.maxNewEventsPerCountryPerTick &&
        pool.length > 0 &&
        (!isPlayer || playerCapacity > 0)
      ) {
        const totalGate = assertFinite(
          pool.reduce((sum, entry) => sum + entry.gateWeight, 0),
          `stepInteractiveEvents(${countryId}).totalGate`,
        );
        const totalWeight = assertFinite(
          pool.reduce((sum, entry) => sum + entry.weight, 0),
          `stepInteractiveEvents(${countryId}).totalWeight`,
        );
        const triggerRoll = assertFinite(rng.next(), `stepInteractiveEvents(${countryId}).roll`);
        if (triggerRoll >= Math.min(1, totalGate)) {
          break;
        }
        const selectionRoll =
          (totalGate >= 1
            ? triggerRoll
            : assertFinite(rng.next(), `stepInteractiveEvents(${countryId}).selection`)) *
          totalWeight;
        let cumulative = 0;
        let chosenIndex = pool.length - 1;
        for (let index = 0; index < pool.length; index += 1) {
          const entry = pool[index];
          if (entry === undefined) continue;
          cumulative += entry.weight;
          if (selectionRoll < cumulative) {
            chosenIndex = index;
            break;
          }
        }
        const chosen = pool[chosenIndex];
        if (chosen === undefined) break;
        pool.splice(chosenIndex, 1);
        const event = chosen.event;

        setCooldown(cooldowns, countryId, event.id, tick + event.cooldownWeeks);
        newEventsThisTick += 1;

        if (isPlayer) {
          playerCapacity -= 1;
          eventFlags = {
            ...eventFlags,
            [countryId]: clearScandalRootFlag(eventFlags[countryId] ?? [], event),
          };
          const instanceId = `${event.id}:${countryId}:${tick}`;
          const pending: PendingInteractiveEvent = {
            instanceId,
            eventId: event.id,
            countryId,
            tick,
            date,
            title: event.title,
            description: event.description,
            category: event.category,
            ...(event.chainId !== undefined ? { chainId: event.chainId } : {}),
            ...(event.chainStep !== undefined ? { chainStep: event.chainStep } : {}),
            options: copyEventOptions(event),
          };
          remainingPending.push(pending);
          triggered.push(pending);
          continue;
        }

        const option = chooseAiOption(event, getCountry(countryId));
        const instanceId = `${event.id}:${countryId}:${tick}`;
        const outcome = pickOutcome(option, getCountry(countryId), world, config, rng);
        const effectiveOption = withOutcome(option, outcome);
        const country = applyOptionEffects(
          getCountry(countryId),
          option,
          instanceId,
          config,
          shockMultiplierFor(countryId),
          outcome,
        );
        drafts[countryId] = country.country;
        effects.push(...country.effects);

        const temporary = applyTemporaryModifiers(
          activeModifiers,
          country.country,
          option,
          instanceId,
          tick,
        );
        activeModifiers = temporary.active;
        drafts[countryId] = temporary.country;

        const optionState = applyOptionState(
          eventFlags[countryId] ?? [],
          temporary.country,
          effectiveOption,
          tick,
          event.chainId ?? event.id,
          scheduledChainEvents,
        );
        eventFlags = {
          ...eventFlags,
          [countryId]: clearScandalRootFlag(optionState.flags, event),
        };
        drafts[countryId] = optionState.country;
        scheduledChainEvents = optionState.scheduled;

        resolved.push({
          instanceId,
          eventId: event.id,
          countryId,
          optionId: option.id,
          optionLabel: option.label,
          ...(outcome !== undefined
            ? { outcomeId: outcome.id, narrativeResult: outcome.narrativeResult }
            : {}),
          resolvedBy: "ai",
          tick,
          date,
        });
      }
    }
  }

  // 5) Reconstruye el mundo sin mutar la entrada.
  const countries: Record<CountryId, CountryRuntimeState> = {};
  for (const countryId of world.countryOrder) {
    const country = drafts[countryId] ?? world.countries[countryId];
    if (country === undefined) {
      throw new RangeError(`stepInteractiveEvents: país desconocido "${countryId}"`);
    }
    countries[countryId] = country;
  }
  const resolvedEvents = [...world.resolvedEvents, ...resolved].slice(
    -config.interactiveEvents.maxResolvedEvents,
  );

  return {
    world: {
      ...world,
      countries,
      pendingEvents: remainingPending,
      resolvedEvents,
      interactiveEventCooldowns: cooldowns,
      activeTemporaryModifiers: activeModifiers,
      eventFlags,
      scheduledChainEvents,
    },
    triggered,
    resolved,
    effects,
  };
}
