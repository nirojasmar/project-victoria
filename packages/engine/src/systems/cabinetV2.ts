import { z } from "zod";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { historyDate } from "../core/history";
import { assertFinite, clamp, roundTo } from "../core/math";
import type { Rng } from "../core/rng";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import {
  CABINET_PORTFOLIO_IDS,
  CabinetStateV2Schema,
  MinisterV2Schema,
  VALID_MANDATES_BY_PORTFOLIO_V2,
  type CabinetPortfolioId,
  type CabinetSlotV2,
  type CabinetStateV2,
  type MinisterTrait,
  type MinisterV2,
} from "../schema/cabinet";
import {
  BUDGET_BLOCK_IDS,
  BUDGET_LEVELS,
  MONETARY_STANCES,
  TAX_LEVELS,
  TRADE_STANCES,
  type BudgetBlockId,
  type BudgetLevel,
  type DiscretePoliciesState,
  type DiscretePolicyLeverId,
  type DiscretePolicyPatch,
  type MonetaryStance,
  type TaxLevel,
  type TradeStance,
} from "../schema/discretePolicies";
import { InboxMessageSchema, type InboxMessage } from "../schema/inbox";
import type { IdeologyVector } from "../schema/politicsLaws";
import {
  DEFAULT_ENACTED_LAWS,
  type EnactedLaws,
  type PoliticsV2State,
} from "../schema/reforms";
import type { CountryRuntimeState } from "../schema/simulationState";
import {
  applyDiscretePolicyPatch,
  type BlockedDiscretePolicyLever,
  type PartyAffinityDelta,
} from "./discretePolicies";

/** Etiquetas legibles de las 4 carteras v2 de Capa 1. */
export const CABINET_V2_PORTFOLIO_LABELS: Readonly<Record<CabinetPortfolioId, string>> = {
  finance: "Hacienda y Economía",
  infrastructure: "Infraestructura y Desarrollo Regional",
  interior: "Interior, Seguridad y Justicia",
  foreignTrade: "Relaciones Exteriores y Comercio",
};

const TRAIT_LABELS: Readonly<Record<MinisterTrait, string>> = {
  technocrat: "tecnócrata",
  populist: "populista",
  hawk: "halcón",
  reformer: "reformista",
  hidden_corrupt: "corrupto oculto",
  visionary: "visionario",
};

const TAX_LEVEL_LABELS: Readonly<Record<TaxLevel, string>> = {
  minimal: "mínima",
  low: "baja",
  standard: "estándar",
  high: "alta",
  extreme: "extrema",
};

const MONETARY_STANCE_LABELS: Readonly<Record<MonetaryStance, string>> = {
  aggressive_stimulus: "estímulo agresivo",
  expansive: "expansiva",
  neutral: "neutral",
  restrictive: "restrictiva",
  anti_inflation_shock: "choque antiinflacionario",
};

const TRADE_STANCE_LABELS: Readonly<Record<TradeStance, string>> = {
  free_trade: "libre comercio",
  selective_openness: "apertura selectiva",
  protectionism: "proteccionismo",
  autarky: "autarquía",
};

const BUDGET_LEVEL_LABELS: Readonly<Record<BudgetLevel, string>> = {
  austerity: "austeridad",
  maintenance: "mantenimiento",
  expansion: "expansión",
  national_priority: "prioridad nacional",
};

const BUDGET_BLOCK_LABELS: Readonly<Record<BudgetBlockId, string>> = {
  infrastructure: "infraestructura",
  welfare: "bienestar social",
  educationScience: "educación y ciencia",
  securityJustice: "seguridad y justicia",
  defense: "defensa",
};

/** Títulos en español de los 12 mandatos discretos v2. */
export const CABINET_V2_MANDATE_LABELS: Readonly<Record<string, string>> = {
  fiscal_discipline: "Disciplina fiscal",
  balanced_growth: "Crecimiento equilibrado",
  pro_investment: "Fomento de la inversión",
  megaproject_push: "Impulso de megaproyectos",
  regional_cohesion: "Cohesión regional",
  maintenance_focus: "Mantenimiento y contención",
  pacification: "Pacificación",
  rule_of_law: "Estado de derecho",
  iron_order: "Mano dura",
  free_trade_openness: "Apertura comercial",
  selective_balance: "Equilibrio selectivo",
  industrial_protection: "Protección industrial",
};

const MANDATE_REASONS: Readonly<Record<string, string>> = {
  fiscal_discipline: "consolidar las cuentas públicas y contener la inflación",
  balanced_growth: "equilibrar la sostenibilidad fiscal con el crecimiento",
  pro_investment: "mejorar el clima de inversión y aligerar la carga cuando hay margen fiscal",
  megaproject_push: "acelerar la inversión en infraestructura y capital humano",
  regional_cohesion: "cerrar brechas territoriales con educación y obras donde más se necesitan",
  maintenance_focus: "contener el gasto y concentrar esfuerzos en mantener lo existente",
  pacification: "priorizar la estabilidad social y la seguridad ciudadana",
  rule_of_law: "fortalecer la justicia y la seguridad institucional",
  iron_order: "endurecer defensa y seguridad con disciplina en el gasto social",
  free_trade_openness: "reducir barreras comerciales para ganar competitividad",
  selective_balance: "ajustar la postura comercial según el saldo externo",
  industrial_protection: "proteger la producción nacional frente a la competencia externa",
};

/** Mandato por defecto al nombrar a un ministro en cada cartera v2. */
export const DEFAULT_MANDATE_BY_PORTFOLIO_V2 = ENGINE_CONFIG.cabinetV2.defaultMandates;

export function isCabinetPortfolioId(value: unknown): value is CabinetPortfolioId {
  return typeof value === "string" && (CABINET_PORTFOLIO_IDS as readonly string[]).includes(value);
}

function isValidMandateForPortfolioV2(portfolio: CabinetPortfolioId, mandate: string): boolean {
  const valid: readonly string[] = VALID_MANDATES_BY_PORTFOLIO_V2[portfolio];
  return valid.includes(mandate);
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Inicializa el gabinete v2 con el primer ministro de cada cartera en el pool. */
export function createInitialCabinetV2FromPool(pool: readonly MinisterV2[]): CabinetStateV2 {
  const ministers = z.array(MinisterV2Schema).parse(pool);
  const raw: Partial<Record<CabinetPortfolioId, CabinetSlotV2>> = {};
  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const minister = ministers.find((candidate) => candidate.portfolio === portfolio);
    if (!minister) continue;
    raw[portfolio] = {
      minister,
      mandate: DEFAULT_MANDATE_BY_PORTFOLIO_V2[portfolio],
      delegated: false,
      lastActionTick: -1,
    };
  }
  return CabinetStateV2Schema.parse(raw);
}

export interface CabinetV2ActionResult {
  cabinet: CabinetStateV2;
  applied: boolean;
  reason?: string;
}

function rejectCabinetV2Action(cabinet: CabinetStateV2, reason: string): CabinetV2ActionResult {
  return { cabinet, applied: false, reason };
}

function parseNextCabinetV2(
  cabinet: CabinetStateV2,
  next: CabinetStateV2,
  failureReason: string,
): CabinetV2ActionResult {
  const parsed = CabinetStateV2Schema.safeParse(next);
  if (!parsed.success) return rejectCabinetV2Action(cabinet, failureReason);
  return { cabinet: parsed.data, applied: true };
}

export interface AppointMinisterV2Options {
  mandate?: string;
  delegated?: boolean;
}

/** Nombra a un ministro del pool en su cartera, validando cartera, pool y mandato. */
export function appointMinisterV2(
  cabinet: CabinetStateV2,
  portfolio: CabinetPortfolioId,
  ministerId: string,
  pool: readonly MinisterV2[],
  options: AppointMinisterV2Options = {},
): CabinetV2ActionResult {
  const rawPortfolio: unknown = portfolio;
  if (!isCabinetPortfolioId(rawPortfolio)) {
    return rejectCabinetV2Action(cabinet, `Cartera inválida: ${String(rawPortfolio)}`);
  }
  if (typeof ministerId !== "string" || ministerId.length === 0) {
    return rejectCabinetV2Action(cabinet, "Falta el ID del ministro a designar");
  }
  const parsedPool = z.array(MinisterV2Schema).safeParse(pool);
  if (!parsedPool.success) {
    return rejectCabinetV2Action(cabinet, "El pool de ministros no es válido");
  }
  const candidate = parsedPool.data.find((minister) => minister.id === ministerId);
  if (!candidate) {
    return rejectCabinetV2Action(cabinet, `Ministro no encontrado en el pool: ${ministerId}`);
  }
  if (candidate.portfolio !== rawPortfolio) {
    return rejectCabinetV2Action(
      cabinet,
      `El ministro ${candidate.id} pertenece a ${candidate.portfolio}, no a ${rawPortfolio}`,
    );
  }
  const existing = cabinet[rawPortfolio];
  const mandate = options.mandate ?? existing?.mandate ?? DEFAULT_MANDATE_BY_PORTFOLIO_V2[rawPortfolio];
  if (!isValidMandateForPortfolioV2(rawPortfolio, mandate)) {
    return rejectCabinetV2Action(
      cabinet,
      `Mandato inválido para ${rawPortfolio}: ${mandate}`,
    );
  }
  const nextSlot: CabinetSlotV2 = {
    minister: candidate,
    mandate,
    delegated: options.delegated ?? existing?.delegated ?? false,
    lastActionTick: -1,
  };
  const next: CabinetStateV2 = { ...cabinet, [rawPortfolio]: nextSlot };
  return parseNextCabinetV2(cabinet, next, "El estado de gabinete resultante no es válido");
}

/** Cambia el mandato del ministro de una cartera activa. */
export function setMinisterMandateV2(
  cabinet: CabinetStateV2,
  portfolio: CabinetPortfolioId,
  mandate: string,
): CabinetV2ActionResult {
  const rawPortfolio: unknown = portfolio;
  if (!isCabinetPortfolioId(rawPortfolio)) {
    return rejectCabinetV2Action(cabinet, `Cartera inválida: ${String(rawPortfolio)}`);
  }
  if (typeof mandate !== "string" || !isValidMandateForPortfolioV2(rawPortfolio, mandate)) {
    return rejectCabinetV2Action(cabinet, `Mandato inválido para ${rawPortfolio}: ${String(mandate)}`);
  }
  const existing = cabinet[rawPortfolio];
  if (!existing) {
    return rejectCabinetV2Action(cabinet, `La cartera ${rawPortfolio} está vacante`);
  }
  const next: CabinetStateV2 = { ...cabinet, [rawPortfolio]: { ...existing, mandate } };
  return parseNextCabinetV2(cabinet, next, "El estado de gabinete resultante no es válido");
}

/** Activa o revoca la delegación automática de una cartera activa. */
export function setMinisterDelegationV2(
  cabinet: CabinetStateV2,
  portfolio: CabinetPortfolioId,
  delegated: boolean,
): CabinetV2ActionResult {
  const rawPortfolio: unknown = portfolio;
  if (!isCabinetPortfolioId(rawPortfolio)) {
    return rejectCabinetV2Action(cabinet, `Cartera inválida: ${String(rawPortfolio)}`);
  }
  if (typeof delegated !== "boolean") {
    return rejectCabinetV2Action(cabinet, "El valor de delegación debe ser booleano");
  }
  const existing = cabinet[rawPortfolio];
  if (!existing) {
    return rejectCabinetV2Action(cabinet, `La cartera ${rawPortfolio} está vacante`);
  }
  const next: CabinetStateV2 = { ...cabinet, [rawPortfolio]: { ...existing, delegated } };
  return parseNextCabinetV2(cabinet, next, "El estado de gabinete resultante no es válido");
}

export interface DismissMinisterV2Result {
  cabinet: CabinetStateV2;
  applied: boolean;
  reason?: string;
  removedMinister?: MinisterV2;
  partyId?: string;
  /** Variación de afinidad con el partido del ministro (negativa = costo). */
  partyAffinityDelta: number;
  /** Variación inmediata de aprobación del gobierno (negativa = costo). */
  approvalDelta: number;
}

/** Destituye al ministro dejando la cartera vacante y devuelve el costo político. */
export function dismissMinisterV2(
  cabinet: CabinetStateV2,
  portfolio: CabinetPortfolioId,
  politicsV2?: PoliticsV2State,
  config: EngineConfig = ENGINE_CONFIG,
): DismissMinisterV2Result {
  const rawPortfolio: unknown = portfolio;
  if (!isCabinetPortfolioId(rawPortfolio)) {
    return {
      cabinet,
      applied: false,
      reason: `Cartera inválida: ${String(rawPortfolio)}`,
      partyAffinityDelta: 0,
      approvalDelta: 0,
    };
  }
  const slot = cabinet[rawPortfolio];
  if (!slot) {
    return {
      cabinet,
      applied: false,
      reason: `La cartera ${rawPortfolio} está vacante`,
      partyAffinityDelta: 0,
      approvalDelta: 0,
    };
  }
  const next: CabinetStateV2 = { ...cabinet };
  delete next[rawPortfolio];
  const parsed = CabinetStateV2Schema.safeParse(next);
  if (!parsed.success) {
    return {
      cabinet,
      applied: false,
      reason: "El estado de gabinete resultante no es válido",
      partyAffinityDelta: 0,
      approvalDelta: 0,
    };
  }
  const rules = config.cabinetV2.dismissal;
  const decimals = config.cabinetV2.roundingDecimals;
  const minister = slot.minister;
  let partyAffinityDelta = 0;
  let partyId: string | undefined;
  if (minister.partyId !== undefined) {
    partyId = minister.partyId;
    const party = politicsV2?.parties.find((candidate) => candidate.id === minister.partyId);
    const multiplier = party
      ? clamp(
          assertFinite(party.seatShare * rules.seatShareScale, "cabinetV2.dismiss.seatShareScale"),
          rules.seatShareMinMultiplier,
          rules.seatShareMaxMultiplier,
        )
      : 1;
    partyAffinityDelta = roundTo(
      assertFinite(-rules.partyAffinityPenalty * multiplier, "cabinetV2.dismiss.partyAffinityDelta"),
      decimals,
    );
  }
  const approvalDelta = roundTo(
    assertFinite(-rules.approvalPenalty, "cabinetV2.dismiss.approvalDelta"),
    decimals,
  );
  return {
    cabinet: parsed.data,
    applied: true,
    removedMinister: minister,
    partyAffinityDelta,
    approvalDelta,
    ...(partyId !== undefined ? { partyId } : {}),
  };
}

interface BonusRule {
  readonly perCompetencePoint: number;
  readonly perIntegrityPoint?: number;
  readonly perEconomicIdeology?: number;
  readonly perInstitutionalIdeology?: number;
  readonly traitBonuses: Readonly<Record<MinisterTrait, number>>;
}

function buildBonusDrivers(
  minister: MinisterV2,
  portfolio: CabinetPortfolioId,
  rule: BonusRule,
  config: EngineConfig,
): Driver[] {
  const neutral = config.cabinetV2.competence.neutral;
  const context = `${minister.name} (${CABINET_V2_PORTFOLIO_LABELS[portfolio]})`;
  const competence = assertFinite(minister.competence, `cabinetV2.bonus(${minister.id}.competence)`);
  const integrity = assertFinite(minister.integrity, `cabinetV2.bonus(${minister.id}.integrity)`);
  const economic = assertFinite(
    minister.ideology.economic,
    `cabinetV2.bonus(${minister.id}.ideology.economic)`,
  );
  const institutional = assertFinite(
    minister.ideology.institutional,
    `cabinetV2.bonus(${minister.id}.ideology.institutional)`,
  );
  const drivers: Driver[] = [
    {
      id: `competence:${minister.id}`,
      label: `Competencia de ${context}`,
      delta: assertFinite(
        rule.perCompetencePoint * (competence - neutral),
        `cabinetV2.bonus(${minister.id}.competenceDelta)`,
      ),
    },
  ];
  if (rule.perIntegrityPoint !== undefined) {
    drivers.push({
      id: `integrity:${minister.id}`,
      label: `Integridad de ${context}`,
      delta: assertFinite(
        rule.perIntegrityPoint * (integrity - neutral),
        `cabinetV2.bonus(${minister.id}.integrityDelta)`,
      ),
    });
  }
  if (rule.perEconomicIdeology !== undefined) {
    drivers.push({
      id: `ideology_economic:${minister.id}`,
      label: `Ideología económica de ${context}`,
      delta: assertFinite(
        rule.perEconomicIdeology * clamp(economic, -1, 1),
        `cabinetV2.bonus(${minister.id}.economicDelta)`,
      ),
    });
  }
  if (rule.perInstitutionalIdeology !== undefined) {
    drivers.push({
      id: `ideology_institutional:${minister.id}`,
      label: `Ideología institucional de ${context}`,
      delta: assertFinite(
        rule.perInstitutionalIdeology * clamp(institutional, -1, 1),
        `cabinetV2.bonus(${minister.id}.institutionalDelta)`,
      ),
    });
  }
  const traitBonus = assertFinite(
    rule.traitBonuses[minister.trait],
    `cabinetV2.bonus(${minister.id}.traitBonus)`,
  );
  drivers.push({
    id: `trait:${minister.id}`,
    label: `Rasgo ${TRAIT_LABELS[minister.trait]} de ${context}`,
    delta: traitBonus,
  });
  return drivers;
}

export interface CabinetV2Bonuses {
  /** Eficiencia relativa de recaudación fiscal (decimal, ej. 0.04 = +4%). */
  taxEfficiencyDelta: TrackedMetric;
  /** Puntos de índice de clima de inversión. */
  investmentClimateDelta: TrackedMetric;
  /** Multiplicador de velocidad de megaproyectos (1 = neutral, rango 0.90..1.15). */
  megaprojectSpeedMultiplier: TrackedMetric;
  /** Puntos de equilibrio de orden regional. */
  regionalOrderEquilibriumDelta: TrackedMetric;
  /** Puntos de índice de seguridad. */
  securityBonus: TrackedMetric;
  /** Delta de competitividad exportadora (decimal). */
  exportCompetitivenessDelta: TrackedMetric;
  /** Probabilidad semanal de escándalo por cartera (0 = sin riesgo). */
  scandalRiskByPortfolio: Record<CabinetPortfolioId, number>;
}

export interface CabinetV2BonusOptions {
  config?: EngineConfig;
  hasDigitalStatePlatform?: boolean;
}

/** Calcula los bonos/debuffs pasivos de los ministros activos con trazabilidad causal. */
export function computeCabinetV2Bonuses(
  cabinet: CabinetStateV2,
  options: CabinetV2BonusOptions = {},
): CabinetV2Bonuses {
  const config = options.config ?? ENGINE_CONFIG;
  const rules = config.cabinetV2.bonuses;
  const metricFor = (
    portfolio: CabinetPortfolioId,
    rule: BonusRule,
    previous: number,
    range: readonly [number, number],
  ): TrackedMetric => {
    const slot = cabinet[portfolio];
    if (!slot) return createTrackedMetric(previous, [], range);
    return createTrackedMetric(previous, buildBonusDrivers(slot.minister, portfolio, rule, config), range);
  };

  const financeRules = rules.finance;
  const infrastructureRules = rules.infrastructure.speedMultiplier;
  const interiorRules = rules.interior;
  const tradeRules = rules.foreignTrade.exportCompetitiveness;

  return {
    taxEfficiencyDelta: metricFor("finance", financeRules.taxEfficiency, 0, [
      financeRules.taxEfficiency.min,
      financeRules.taxEfficiency.max,
    ]),
    investmentClimateDelta: metricFor("finance", financeRules.investmentClimate, 0, [
      financeRules.investmentClimate.min,
      financeRules.investmentClimate.max,
    ]),
    megaprojectSpeedMultiplier: metricFor(
      "infrastructure",
      infrastructureRules,
      infrastructureRules.neutral,
      [infrastructureRules.min, infrastructureRules.max],
    ),
    regionalOrderEquilibriumDelta: metricFor("interior", interiorRules.regionalOrder, 0, [
      interiorRules.regionalOrder.min,
      interiorRules.regionalOrder.max,
    ]),
    securityBonus: metricFor("interior", interiorRules.security, 0, [
      interiorRules.security.min,
      interiorRules.security.max,
    ]),
    exportCompetitivenessDelta: metricFor("foreignTrade", tradeRules, 0, [
      tradeRules.min,
      tradeRules.max,
    ]),
    scandalRiskByPortfolio: scandalRiskByPortfolio(cabinet, {
      config,
      ...(options.hasDigitalStatePlatform !== undefined
        ? { hasDigitalStatePlatform: options.hasDigitalStatePlatform }
        : {}),
    }),
  };
}

/** Probabilidad semanal de escándalo por cartera; 0 con integridad alta y sin corrupción oculta. */
export function scandalRiskByPortfolio(
  cabinet: CabinetStateV2,
  options: CabinetV2BonusRiskOptions = {},
): Record<CabinetPortfolioId, number> {
  const config = options.config ?? ENGINE_CONFIG;
  const rules = config.cabinetV2.scandal;
  const mitigated = options.hasDigitalStatePlatform === true;
  const risks: Record<CabinetPortfolioId, number> = {
    finance: 0,
    infrastructure: 0,
    interior: 0,
    foreignTrade: 0,
  };
  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const slot = cabinet[portfolio];
    if (!slot) continue;
    const minister = slot.minister;
    const integrity = clamp(Math.trunc(minister.integrity), 1, 5);
    const integrityRisk = rules.integrityWeeklyRiskByIntegrity[integrity] ?? 0;
    const hiddenRisk = minister.trait === "hidden_corrupt" ? rules.hiddenCorruptWeeklyRisk : 0;
    let risk = Math.max(integrityRisk, hiddenRisk);
    if (mitigated) risk *= rules.digitalPlatformMitigationMultiplier;
    risks[portfolio] = assertFinite(
      clamp(risk, 0, 1),
      `cabinetV2.scandalRiskByPortfolio.${portfolio}`,
    );
  }
  return risks;
}

export interface CabinetV2BonusRiskOptions {
  config?: EngineConfig;
  hasDigitalStatePlatform?: boolean;
}

/**
 * Bono/penalización en puntos de apoyo legislativo según la cercanía ideológica
 * de los ministros a la ley objetivo y sus rasgos reformer/populist.
 */
export function reformIdeologySupportBonus(
  cabinet: CabinetStateV2,
  lawIdeologyTarget: IdeologyVector,
  config: EngineConfig = ENGINE_CONFIG,
): TrackedMetric {
  const rules = config.cabinetV2.reform;
  const targetEconomic = clamp(
    assertFinite(lawIdeologyTarget.economic, "cabinetV2.reform.law.economic"),
    -1,
    1,
  );
  const targetInstitutional = clamp(
    assertFinite(lawIdeologyTarget.institutional, "cabinetV2.reform.law.institutional"),
    -1,
    1,
  );
  const economicWeight = assertFinite(
    rules.ideologyEconomicWeight,
    "cabinetV2.reform.ideologyEconomicWeight",
  );
  const institutionalWeight = assertFinite(
    rules.ideologyInstitutionalWeight,
    "cabinetV2.reform.ideologyInstitutionalWeight",
  );
  const maxDistance = 2 * (economicWeight + institutionalWeight);
  const drivers: Driver[] = [];

  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const slot = cabinet[portfolio];
    if (!slot) continue;
    const minister = slot.minister;
    const economic = clamp(
      assertFinite(minister.ideology.economic, `cabinetV2.reform(${minister.id}.economic)`),
      -1,
      1,
    );
    const institutional = clamp(
      assertFinite(
        minister.ideology.institutional,
        `cabinetV2.reform(${minister.id}.institutional)`,
      ),
      -1,
      1,
    );
    const distance = assertFinite(
      economicWeight * Math.abs(economic - targetEconomic) +
        institutionalWeight * Math.abs(institutional - targetInstitutional),
      `cabinetV2.reform(${minister.id}.distance)`,
    );
    const alignment =
      maxDistance > 0 ? clamp(1 - distance / maxDistance, 0, 1) * 2 - 1 : 0;
    const context = `${minister.name} (${CABINET_V2_PORTFOLIO_LABELS[portfolio]})`;
    drivers.push({
      id: `ideology:${minister.id}`,
      label: `Afinidad ideológica de ${context}`,
      delta: assertFinite(
        alignment * rules.perMinisterSupportPct,
        `cabinetV2.reform(${minister.id}.ideologyDelta)`,
      ),
    });
    const traitDelta =
      minister.trait === "reformer"
        ? rules.reformerBonusPct
        : minister.trait === "populist"
          ? -rules.populistPenaltyPct
          : 0;
    if (traitDelta !== 0) {
      drivers.push({
        id: `trait:${minister.id}`,
        label: `Rasgo ${TRAIT_LABELS[minister.trait]} de ${context}`,
        delta: assertFinite(
          traitDelta,
          `cabinetV2.reform(${minister.id}.traitDelta)`,
        ),
      });
    }
  }
  return createTrackedMetric(0, drivers, [rules.minSupportPct, rules.maxSupportPct]);
}

// --- Delegación automática trimestral y escándalos ---

const ZERO_PATCH: DiscretePolicyPatch = {};

function stepOrder<T extends string>(current: T, order: readonly T[], delta: number): T {
  const index = order.indexOf(current);
  if (index < 0) return current;
  const nextIndex = clamp(index + delta, 0, order.length - 1);
  return order[nextIndex] ?? current;
}

function stepToward<T extends string>(current: T, target: T, order: readonly T[]): T {
  const currentIndex = order.indexOf(current);
  const targetIndex = order.indexOf(target);
  if (currentIndex < 0 || targetIndex < 0 || currentIndex === targetIndex) return current;
  return stepOrder(current, order, targetIndex > currentIndex ? 1 : -1);
}

function annualDeficitShare(
  balanceBillions: number,
  gdpBillions: number,
  ticksPerYear: number,
): number {
  if (!Number.isFinite(balanceBillions) || !Number.isFinite(gdpBillions) || gdpBillions <= 0) {
    return 0;
  }
  return assertFinite((-balanceBillions * ticksPerYear) / gdpBillions, "cabinetV2.deficitShare");
}

function annualTradeShare(
  balanceBillions: number,
  gdpBillions: number,
  ticksPerYear: number,
): number {
  if (!Number.isFinite(balanceBillions) || !Number.isFinite(gdpBillions) || gdpBillions <= 0) {
    return 0;
  }
  return assertFinite((balanceBillions * ticksPerYear) / gdpBillions, "cabinetV2.tradeShare");
}

function weightedInfrastructure(
  country: CountryRuntimeState,
  weights: { energy: number; transport: number; telecom: number },
): number {
  const energy = finiteOr(country.infrastructure.energy, 0);
  const transport = finiteOr(country.infrastructure.transport, 0);
  const telecom = finiteOr(country.infrastructure.telecom, 0);
  return assertFinite(
    clamp(energy * weights.energy + transport * weights.transport + telecom * weights.telecom, 0, 100),
    "cabinetV2.infrastructureIndex",
  );
}

type FinanceDelegationRules = EngineConfig["cabinetV2"]["delegation"]["finance"];

function financeMonetaryTarget(
  mandate: string,
  inflation: number,
  unemployment: number,
  rules: FinanceDelegationRules,
): MonetaryStance {
  if (inflation > rules.inflationHigh) return "restrictive";
  if (unemployment > rules.unemploymentHigh || inflation < rules.inflationLow) return "expansive";
  return "neutral";
}

function buildFinancePatch(
  mandate: string,
  country: CountryRuntimeState,
  discrete: DiscretePoliciesState,
  config: EngineConfig,
): DiscretePolicyPatch {
  const rules = config.cabinetV2.delegation.finance;
  const gdp = country.economy.gdpBillionsUsd;
  const deficitShare = annualDeficitShare(
    country.lastFiscalBalanceBillions,
    gdp,
    config.time.ticksPerYear,
  );
  const debt = finiteOr(country.fiscal.debtToGdpRatio, 0);
  const inflation = finiteOr(country.economy.inflationRate, 0);
  const unemployment = finiteOr(country.economy.unemploymentRate, 0);
  let taxTarget: TaxLevel = discrete.taxLevel;

  if (mandate === "fiscal_discipline") {
    if (deficitShare > rules.targetDeficitShare || debt > rules.highDebtToGdp) {
      taxTarget = stepOrder(discrete.taxLevel, TAX_LEVELS, 1);
    } else if (deficitShare < rules.healthyDeficitShare && debt < rules.healthyDebtToGdp) {
      taxTarget = stepOrder(discrete.taxLevel, TAX_LEVELS, -1);
    }
  } else if (mandate === "balanced_growth") {
    if (deficitShare > rules.balancedRaiseDeficitShare) {
      taxTarget = stepOrder(discrete.taxLevel, TAX_LEVELS, 1);
    } else if (deficitShare < 0 && debt < rules.healthyDebtToGdp) {
      taxTarget = stepOrder(discrete.taxLevel, TAX_LEVELS, -1);
    }
  } else if (mandate === "pro_investment") {
    if (debt < rules.proInvestmentMaxDebtToGdp && deficitShare < rules.proInvestmentMaxDeficitShare) {
      taxTarget = stepOrder(discrete.taxLevel, TAX_LEVELS, -1);
    } else if (deficitShare > rules.balancedRaiseDeficitShare) {
      taxTarget = stepOrder(discrete.taxLevel, TAX_LEVELS, 1);
    }
  }

  const patch: DiscretePolicyPatch = {};
  if (taxTarget !== discrete.taxLevel) patch.taxLevel = taxTarget;
  const monetaryTarget = financeMonetaryTarget(mandate, inflation, unemployment, rules);
  if (monetaryTarget !== discrete.monetaryStance) patch.monetaryStance = monetaryTarget;
  return patch;
}

function buildInfrastructurePatch(
  mandate: string,
  country: CountryRuntimeState,
  discrete: DiscretePoliciesState,
  config: EngineConfig,
): DiscretePolicyPatch {
  const rules = config.cabinetV2.delegation.infrastructure;
  const budget = discrete.budgetLevels;
  const infraIndex = weightedInfrastructure(country, rules.infraWeights);
  const stability = finiteOr(country.politics.socialStability, 50);
  let infrastructure: BudgetLevel = budget.infrastructure;
  let educationScience: BudgetLevel = budget.educationScience;

  if (mandate === "megaproject_push") {
    if (infrastructure !== "national_priority") {
      infrastructure = stepOrder(infrastructure, BUDGET_LEVELS, 1);
    }
    if (educationScience === "austerity" || educationScience === "maintenance") {
      educationScience = stepOrder(educationScience, BUDGET_LEVELS, 1);
    }
  } else if (mandate === "regional_cohesion") {
    if (educationScience !== "national_priority") {
      educationScience = stepOrder(educationScience, BUDGET_LEVELS, 1);
    }
    if (infraIndex < rules.infraTargetIndex || stability < rules.stabilityThreshold) {
      if (infrastructure !== "national_priority") {
        infrastructure = stepOrder(infrastructure, BUDGET_LEVELS, 1);
      }
    }
  } else if (mandate === "maintenance_focus") {
    infrastructure = stepToward(infrastructure, "maintenance", BUDGET_LEVELS);
    educationScience = stepToward(educationScience, "maintenance", BUDGET_LEVELS);
  }

  const budgetLevels: Partial<Record<BudgetBlockId, BudgetLevel>> = {};
  if (infrastructure !== budget.infrastructure) budgetLevels.infrastructure = infrastructure;
  if (educationScience !== budget.educationScience) budgetLevels.educationScience = educationScience;
  return Object.keys(budgetLevels).length > 0 ? { budgetLevels } : ZERO_PATCH;
}

function buildInteriorPatch(
  mandate: string,
  country: CountryRuntimeState,
  discrete: DiscretePoliciesState,
  config: EngineConfig,
): DiscretePolicyPatch {
  const rules = config.cabinetV2.delegation.interior;
  const budget = discrete.budgetLevels;
  const securityIndex = finiteOr(country.security.securityIndex, 60);
  const conflict = finiteOr(country.security.internalConflictSeverity, 0);
  const stability = finiteOr(country.politics.socialStability, 50);
  const securityLow =
    securityIndex < rules.securityTargetIndex || conflict > rules.conflictThreshold;
  let securityJustice: BudgetLevel = budget.securityJustice;
  let defense: BudgetLevel = budget.defense;
  let welfare: BudgetLevel = budget.welfare;

  if (mandate === "pacification") {
    if (welfare !== "national_priority" && (welfare !== "expansion" || stability < rules.stabilityThreshold)) {
      welfare = stepOrder(welfare, BUDGET_LEVELS, 1);
    }
    if (securityLow && securityJustice !== "national_priority") {
      securityJustice = stepOrder(securityJustice, BUDGET_LEVELS, 1);
    }
  } else if (mandate === "rule_of_law") {
    if (
      securityJustice !== "national_priority" &&
      (securityLow || securityJustice === "austerity" || securityJustice === "maintenance")
    ) {
      securityJustice = stepOrder(securityJustice, BUDGET_LEVELS, 1);
    }
  } else if (mandate === "iron_order") {
    if (defense !== "national_priority") defense = stepOrder(defense, BUDGET_LEVELS, 1);
    if (securityJustice !== "national_priority") {
      securityJustice = stepOrder(securityJustice, BUDGET_LEVELS, 1);
    }
    if (welfare !== "austerity") welfare = stepOrder(welfare, BUDGET_LEVELS, -1);
  }

  const budgetLevels: Partial<Record<BudgetBlockId, BudgetLevel>> = {};
  if (securityJustice !== budget.securityJustice) budgetLevels.securityJustice = securityJustice;
  if (defense !== budget.defense) budgetLevels.defense = defense;
  if (welfare !== budget.welfare) budgetLevels.welfare = welfare;
  return Object.keys(budgetLevels).length > 0 ? { budgetLevels } : ZERO_PATCH;
}

function buildForeignTradePatch(
  mandate: string,
  country: CountryRuntimeState,
  discrete: DiscretePoliciesState,
  config: EngineConfig,
): DiscretePolicyPatch {
  const rules = config.cabinetV2.delegation.foreignTrade;
  const current = discrete.tradeStance;
  let nextTrade: TradeStance = current;

  if (mandate === "free_trade_openness") {
    nextTrade = stepToward(current, "free_trade", TRADE_STANCES);
  } else if (mandate === "industrial_protection") {
    nextTrade = stepToward(current, "protectionism", TRADE_STANCES);
  } else if (mandate === "selective_balance") {
    const tradeShare = annualTradeShare(
      country.lastTradeBalanceBillions,
      country.economy.gdpBillionsUsd,
      config.time.ticksPerYear,
    );
    if (tradeShare < -rules.tradeDeficitShare) {
      nextTrade = stepToward(current, "protectionism", TRADE_STANCES);
    } else if (tradeShare > rules.tradeSurplusShare) {
      nextTrade = stepToward(current, "free_trade", TRADE_STANCES);
    } else {
      nextTrade = stepToward(current, "selective_openness", TRADE_STANCES);
    }
  }
  return nextTrade !== current ? { tradeStance: nextTrade } : ZERO_PATCH;
}

function buildDelegationPatch(
  portfolio: CabinetPortfolioId,
  mandate: string,
  country: CountryRuntimeState,
  discrete: DiscretePoliciesState,
  config: EngineConfig,
): DiscretePolicyPatch {
  if (portfolio === "finance") return buildFinancePatch(mandate, country, discrete, config);
  if (portfolio === "infrastructure") {
    return buildInfrastructurePatch(mandate, country, discrete, config);
  }
  if (portfolio === "interior") return buildInteriorPatch(mandate, country, discrete, config);
  return buildForeignTradePatch(mandate, country, discrete, config);
}

function isEmptyPatch(patch: DiscretePolicyPatch): boolean {
  if (patch.taxLevel !== undefined) return false;
  if (patch.monetaryStance !== undefined) return false;
  if (patch.tradeStance !== undefined) return false;
  if (patch.budgetLevels) {
    return !Object.values(patch.budgetLevels).some((level) => level !== undefined);
  }
  return true;
}

function isEmergencyForPortfolioV2(
  portfolio: CabinetPortfolioId,
  country: CountryRuntimeState,
  config: EngineConfig,
): boolean {
  const emergencies = config.cabinetV2.delegation.emergencies;
  const gdp = country.economy.gdpBillionsUsd;
  const ticksPerYear = config.time.ticksPerYear;
  const inflation = finiteOr(country.economy.inflationRate, 0);
  const stability = finiteOr(country.politics.socialStability, 50);
  const security = finiteOr(country.security.securityIndex, 60);
  const conflict = finiteOr(country.security.internalConflictSeverity, 0);
  if (portfolio === "finance") {
    const deficit = annualDeficitShare(country.lastFiscalBalanceBillions, gdp, ticksPerYear);
    return deficit > emergencies.deficitToGdpThreshold || inflation > emergencies.inflationThreshold;
  }
  if (portfolio === "infrastructure") {
    const infraIndex = weightedInfrastructure(
      country,
      config.cabinetV2.delegation.infrastructure.infraWeights,
    );
    return (
      infraIndex < emergencies.infrastructureIndexThreshold ||
      stability < emergencies.socialStabilityThreshold
    );
  }
  if (portfolio === "interior") {
    return (
      security < emergencies.securityIndexThreshold ||
      conflict > emergencies.internalConflictThreshold ||
      stability < emergencies.socialStabilityThreshold
    );
  }
  const tradeShare = annualTradeShare(
    country.lastTradeBalanceBillions,
    gdp,
    ticksPerYear,
  );
  return (
    tradeShare < -emergencies.tradeDeficitToGdpThreshold ||
    inflation > emergencies.inflationThreshold
  );
}

function calendarFromTick(
  tick: number,
  config: EngineConfig,
): { year: number; month: number; week: number } {
  const safeTick = Math.max(0, Math.trunc(assertFinite(tick, "cabinetV2.calendar.tick")));
  const ticksPerYear = config.time.ticksPerYear;
  const weeksPerMonth = config.time.weeksPerMonth;
  const year = config.cabinetV2.startYear + Math.floor(safeTick / ticksPerYear);
  const remainder = safeTick % ticksPerYear;
  const month = Math.floor(remainder / weeksPerMonth) + 1;
  const week = (remainder % weeksPerMonth) + 1;
  return { year, month, week };
}

function describeAppliedChanges(
  appliedLevers: readonly DiscretePolicyLeverId[],
  next: DiscretePoliciesState,
): string {
  const parts: string[] = [];
  const has = (lever: DiscretePolicyLeverId): boolean => appliedLevers.includes(lever);
  if (has("taxLevel")) {
    parts.push(`la carga tributaria a «${TAX_LEVEL_LABELS[next.taxLevel]}»`);
  }
  if (has("monetaryStance")) {
    parts.push(`la postura monetaria a «${MONETARY_STANCE_LABELS[next.monetaryStance]}»`);
  }
  if (has("tradeStance")) {
    parts.push(`la postura comercial a «${TRADE_STANCE_LABELS[next.tradeStance]}»`);
  }
  for (const block of BUDGET_BLOCK_IDS) {
    if (has(block)) {
      parts.push(
        `el presupuesto de ${BUDGET_BLOCK_LABELS[block]} a «${BUDGET_LEVEL_LABELS[next.budgetLevels[block]]}»`,
      );
    }
  }
  return parts.length > 0 ? parts.join(", ") : "sin cambios";
}

function describeBlockedLevers(blocked: readonly BlockedDiscretePolicyLever[]): string {
  const notes: string[] = [];
  if (blocked.some((item) => item.reason === "independent_central_bank")) {
    notes.push("La postura monetaria no pudo modificarse porque el Banco Central es independiente.");
  }
  if (blocked.some((item) => item.reason === "cooldown_active")) {
    notes.push("Parte del ajuste quedó pendiente por el período de enfriamiento de las palancas.");
  }
  return notes.length > 0 ? ` ${notes.join(" ")}` : "";
}

export interface CabinetV2Action {
  portfolio: CabinetPortfolioId;
  ministerId: string;
  ministerName: string;
  mandate: string;
  emergency: boolean;
  patch: DiscretePolicyPatch;
  appliedLevers: DiscretePolicyLeverId[];
  blockedLevers: BlockedDiscretePolicyLever[];
  approvalDelta: number;
  memoId: string;
}

export interface CabinetV2ScandalEvent {
  portfolio: CabinetPortfolioId;
  ministerId: string;
  ministerName: string;
  trait: MinisterTrait;
  partyId?: string;
  risk: number;
  roll: number;
  approvalPenalty: number;
  stabilityPenalty: number;
  partyAffinityPenalty: number;
  memo: InboxMessage;
}

export interface CabinetV2BlockedLever {
  portfolio: CabinetPortfolioId;
  lever: DiscretePolicyLeverId;
  reason: BlockedDiscretePolicyLever["reason"];
}

export interface StepCabinetV2Options {
  enactedLaws?: EnactedLaws;
  hasDigitalStatePlatform?: boolean;
  config?: EngineConfig;
}

export interface StepCabinetV2Result {
  cabinet: CabinetStateV2;
  discretePolicies: DiscretePoliciesState;
  messages: InboxMessage[];
  actions: CabinetV2Action[];
  scandalsTriggered: CabinetV2ScandalEvent[];
  bonuses: CabinetV2Bonuses;
  blockedLevers: CabinetV2BlockedLever[];
  partyAffinityDeltas: PartyAffinityDelta[];
  approvalDelta: number;
  stabilityDelta: number;
}

/**
 * Paso semanal puro del gabinete v2: los ministros delegados actúan cada
 * trimestre (o antes en emergencia) solo sobre las palancas de su cartera
 * respetando cooldowns y bloqueos, y se evalúan escándalos en orden fijo.
 */
export function stepCabinetV2(
  country: CountryRuntimeState,
  cabinet: CabinetStateV2,
  discretePolicies: DiscretePoliciesState,
  politicsV2: PoliticsV2State | undefined,
  tick: number,
  rng: Rng,
  options: StepCabinetV2Options = {},
): StepCabinetV2Result {
  const config = options.config ?? ENGINE_CONFIG;
  const safeTick = assertFinite(tick, "stepCabinetV2.tick");
  if (!Number.isInteger(safeTick) || safeTick < 0) {
    throw new RangeError(`stepCabinetV2: tick inválido (${String(tick)})`);
  }
  const enactedLaws = options.enactedLaws ?? politicsV2?.enactedLaws ?? DEFAULT_ENACTED_LAWS;
  const parties = politicsV2?.parties;
  const decimals = config.cabinetV2.roundingDecimals;
  const cadence = config.cabinetV2.cadenceWeeks;
  const calendar = calendarFromTick(safeTick, config);
  const date = historyDate(calendar.year, calendar.month, calendar.week);

  const hasDigitalStatePlatform =
    options.hasDigitalStatePlatform ??
    (country.regions?.some((region) =>
      region.megaprojects.some(
        (project) =>
          project.definitionId === "digital_state_platform" && project.phase === "completed",
      ),
    ) ?? false);
  const bonuses = computeCabinetV2Bonuses(cabinet, { config, hasDigitalStatePlatform });

  let nextCabinet: CabinetStateV2 = { ...cabinet };
  let workingDiscrete = discretePolicies;
  const messages: InboxMessage[] = [];
  const actions: CabinetV2Action[] = [];
  const blockedLevers: CabinetV2BlockedLever[] = [];
  const affinityTotals = new Map<string, number>();
  let approvalDelta = 0;
  let stabilityDelta = 0;

  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const slot = nextCabinet[portfolio];
    if (!slot || slot.delegated !== true) continue;
    const emergency = isEmergencyForPortfolioV2(portfolio, country, config);
    const due =
      slot.lastActionTick !== safeTick &&
      (slot.lastActionTick < 0 || safeTick - slot.lastActionTick >= cadence || emergency);
    if (!due) continue;
    const patch = buildDelegationPatch(portfolio, slot.mandate, country, workingDiscrete, config);
    if (isEmptyPatch(patch)) continue;
    const patchResult = applyDiscretePolicyPatch(
      {
        economy: country.economy,
        crises: country.crises,
        ...(parties ? { parties } : {}),
      },
      workingDiscrete,
      enactedLaws,
      patch,
      { tick: safeTick, ...(parties ? { parties } : {}) },
      config,
    );
    for (const blocked of patchResult.blockedLevers) {
      blockedLevers.push({ portfolio, ...blocked });
    }
    if (patchResult.appliedLevers.length === 0) continue;

    workingDiscrete = patchResult.state;
    nextCabinet = {
      ...nextCabinet,
      [portfolio]: { ...slot, lastActionTick: safeTick },
    };
    approvalDelta += patchResult.approvalImmediateDelta;
    for (const delta of patchResult.partyAffinityDeltas) {
      affinityTotals.set(delta.partyId, (affinityTotals.get(delta.partyId) ?? 0) + delta.delta);
    }

    const memoId = `cabinetV2:${country.id}:${safeTick}:${portfolio}`;
    const portfolioLabel = CABINET_V2_PORTFOLIO_LABELS[portfolio];
    const mandateLabel = CABINET_V2_MANDATE_LABELS[slot.mandate] ?? slot.mandate;
    const changes = describeAppliedChanges(patchResult.appliedLevers, patchResult.state);
    const reason = MANDATE_REASONS[slot.mandate] ?? "aplicar su mandato delegado";
    const blockedNote = describeBlockedLevers(patchResult.blockedLevers);
    const message = InboxMessageSchema.parse({
      id: memoId,
      tick: safeTick,
      date,
      category: "cabinet",
      sender: slot.minister.name,
      title: `${mandateLabel} — ${portfolioLabel}`,
      body: `El ministro ${slot.minister.name} ejecutó el mandato «${mandateLabel}» al frente de ${portfolioLabel}: ajustó ${changes}. Motivo: ${reason}.${blockedNote}`,
      severity: emergency ? "warning" : "info",
      read: false,
    });
    messages.push(message);
    actions.push({
      portfolio,
      ministerId: slot.minister.id,
      ministerName: slot.minister.name,
      mandate: slot.mandate,
      emergency,
      patch,
      appliedLevers: patchResult.appliedLevers,
      blockedLevers: patchResult.blockedLevers,
      approvalDelta: patchResult.approvalImmediateDelta,
      memoId,
    });
  }

  const scandalsTriggered: CabinetV2ScandalEvent[] = [];
  const scandalRules = config.cabinetV2.scandal;
  const risks = bonuses.scandalRiskByPortfolio;
  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const slot = nextCabinet[portfolio];
    if (!slot) continue;
    const risk = risks[portfolio];
    const roll = assertFinite(rng.next(), `stepCabinetV2.rng(${portfolio})`);
    if (risk <= 0 || roll >= risk) continue;
    const minister = slot.minister;
    const portfolioLabel = CABINET_V2_PORTFOLIO_LABELS[portfolio];
    const approvalPenalty = assertFinite(
      scandalRules.approvalPenalty,
      "cabinetV2.scandal.approvalPenalty",
    );
    const stabilityPenalty = assertFinite(
      scandalRules.stabilityPenalty,
      "cabinetV2.scandal.stabilityPenalty",
    );
    const partyAffinityPenalty =
      minister.partyId !== undefined
        ? assertFinite(scandalRules.partyAffinityPenalty, "cabinetV2.scandal.partyAffinityPenalty")
        : 0;
    const memoId = `cabinetV2:scandal:${country.id}:${safeTick}:${portfolio}`;
    const memo = InboxMessageSchema.parse({
      id: memoId,
      tick: safeTick,
      date,
      category: "cabinet",
      sender: minister.name,
      title: `Escándalo en ${portfolioLabel}: ${minister.name}`,
      body: `Estalla un escándalo de corrupción en ${portfolioLabel}: el ministro ${minister.name} (integridad ${minister.integrity}/5, rasgo «${TRAIT_LABELS[minister.trait]}») queda bajo investigación. El gobierno pierde ${approvalPenalty} puntos de aprobación y ${stabilityPenalty} de estabilidad.`,
      severity: "critical",
      read: false,
    });
    messages.push(memo);
    scandalsTriggered.push({
      portfolio,
      ministerId: minister.id,
      ministerName: minister.name,
      trait: minister.trait,
      ...(minister.partyId !== undefined ? { partyId: minister.partyId } : {}),
      risk,
      roll,
      approvalPenalty,
      stabilityPenalty,
      partyAffinityPenalty,
      memo,
    });
    approvalDelta -= approvalPenalty;
    stabilityDelta -= stabilityPenalty;
    if (minister.partyId !== undefined) {
      affinityTotals.set(
        minister.partyId,
        (affinityTotals.get(minister.partyId) ?? 0) - partyAffinityPenalty,
      );
    }
  }

  const partyAffinityDeltas: PartyAffinityDelta[] = [];
  for (const [partyId, rawDelta] of affinityTotals) {
    const delta = roundTo(assertFinite(rawDelta, `cabinetV2.partyAffinity(${partyId})`), decimals);
    partyAffinityDeltas.push({ partyId, delta });
  }

  return {
    cabinet: nextCabinet,
    discretePolicies: workingDiscrete,
    messages,
    actions,
    scandalsTriggered,
    bonuses,
    blockedLevers,
    partyAffinityDeltas,
    approvalDelta: roundTo(assertFinite(approvalDelta, "cabinetV2.approvalDelta"), decimals),
    stabilityDelta: roundTo(assertFinite(stabilityDelta, "cabinetV2.stabilityDelta"), decimals),
  };
}
