import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, roundTo } from "../core/math";
import type {
  BilateralRelation,
  DiplomaticAction,
  WorldDiplomacyState,
} from "../schema/diplomacy";
import { STRATEGIC_RESOURCE_IDS, type StrategicResourceId } from "../schema/uniqueMegaprojects";
import type {
  CountryStrategicResourceBalance,
  ResourceAgreement,
  WorldStrategicResourcesState,
} from "../schema/strategicResources";
import {
  MAX_TRADE_FRICTION,
  type CountryId,
  type TradeFrictionMatrix,
  type WorldState,
} from "../schema/worldState";
import type { RegimeType } from "../schema/politicsLaws";
import {
  cancelResourceAgreement,
  createResourceAgreement,
  type ResourceAgreementProposal,
} from "./strategicResources";

type DiplomacyConfig = EngineConfig["diplomacy"];

export interface DiplomaticEvaluationFactor {
  id: string;
  label: string;
  delta: number;
}

export interface DiplomaticEvaluation {
  accepted: boolean;
  score: number;
  threshold: number;
  factors: DiplomaticEvaluationFactor[];
}

export type DiplomaticProposal =
  | {
      type: "proposeResourceAgreement";
      actorId: CountryId;
      supplierId: CountryId;
      buyerId: CountryId;
      resourceId: StrategicResourceId;
      volume: number;
      durationWeeks: number;
      pricePremium: number;
    }
  | {
      type: "proposeAlliance";
      actorId: CountryId;
      targetId: CountryId;
      allianceType: "economic_alliance" | "defense_pact";
    }
  | {
      type: "requestIndependence";
      vassalId: CountryId;
      overlordId: CountryId;
    };

export interface EvaluateDiplomaticProposalContext {
  strategicResourcesState?: WorldStrategicResourcesState;
  evaluatorCountryId?: CountryId;
}

export interface ApplyDiplomaticActionResult {
  diplomacyState: WorldDiplomacyState;
  strategicResourcesState: WorldStrategicResourcesState;
  applied: boolean;
  accepted?: boolean;
  evaluation?: DiplomaticEvaluation;
  agreement?: ResourceAgreement;
  reason?: string;
}

export interface StepDiplomacyContext {
  diplomaticAffinityByPair?: Readonly<Record<string, number>>;
}

export interface StepDiplomacyResult {
  diplomacyState: WorldDiplomacyState;
  strategicResourcesState: WorldStrategicResourcesState;
  vassalTributeBillionsByCountry: Record<CountryId, number>;
  tradeFrictionOverrides: TradeFrictionMatrix;
}

const ISO3_PATTERN = /^[A-Z]{3}$/;

function canonicalPair(a: CountryId, b: CountryId): [CountryId, CountryId] {
  return a < b ? [a, b] : [b, a];
}

export function diplomaticPairKey(a: CountryId, b: CountryId): string {
  const [countryA, countryB] = canonicalPair(a, b);
  return `${countryA}:${countryB}`;
}

function cloneRelation(relation: BilateralRelation): BilateralRelation {
  return {
    ...relation,
    ...(relation.embargoedBy ? { embargoedBy: [...relation.embargoedBy] } : {}),
  };
}

function cloneDiplomacyState(state: WorldDiplomacyState): WorldDiplomacyState {
  const relations: Record<string, BilateralRelation> = {};
  for (const [key, relation] of Object.entries(state.relations)) {
    relations[key] = cloneRelation(relation);
  }
  return {
    relations,
    overlordsByVassal: { ...state.overlordsByVassal },
    lastAiReviewTickByCountry: { ...state.lastAiReviewTickByCountry },
  };
}

function getCountryRegime(world: WorldState, countryId: CountryId): RegimeType {
  const candidate =
    world.parliament?.[countryId]?.regimeType ?? world.countries[countryId]?.politicsV2?.regimeType;
  if (candidate === "hybrid" || candidate === "autocracy") return candidate;
  return "democracy";
}

function getRegimeCompatibility(
  config: EngineConfig,
  regimeA: RegimeType,
  regimeB: RegimeType,
): number {
  const row: Partial<Record<RegimeType, number>> = config.diplomacy.regimeCompatibility[regimeA];
  return row[regimeB] ?? 0;
}

function isAiCountry(world: WorldState, countryId: CountryId): boolean {
  return world.playerCountryId === undefined || world.playerCountryId !== countryId;
}

function moveToward(value: number, target: number, maxStep: number): number {
  if (value < target) return Math.min(target, value + maxStep);
  if (value > target) return Math.max(target, value - maxStep);
  return value;
}

function ensureRelation(
  draft: WorldDiplomacyState,
  a: CountryId,
  b: CountryId,
  config: EngineConfig,
): BilateralRelation {
  const key = diplomaticPairKey(a, b);
  const existing = draft.relations[key];
  if (existing) return cloneRelation(existing);
  const [countryA, countryB] = canonicalPair(a, b);
  return {
    countryA,
    countryB,
    score: config.diplomacy.initialScore,
    trust: config.diplomacy.neutralTrust,
    status: "neutral",
    lastUpdatedTick: 0,
  };
}

function saveRelation(draft: WorldDiplomacyState, relation: BilateralRelation): void {
  draft.relations[diplomaticPairKey(relation.countryA, relation.countryB)] = relation;
}

function clampRelation(relation: BilateralRelation): void {
  relation.score = clamp(relation.score, -100, 100);
  relation.trust = clamp(relation.trust, 0, 100);
}

export function createInitialDiplomacyState(
  world: WorldState,
  config: EngineConfig = ENGINE_CONFIG,
): WorldDiplomacyState {
  const relations: Record<string, BilateralRelation> = {};
  const orderedIds = [...world.countryOrder].sort();
  const initial = config.diplomacy;
  const decimals = initial.roundingDecimals;
  const epsilon = initial.conditionEpsilon;

  for (let i = 0; i < orderedIds.length; i += 1) {
    const idA = orderedIds[i];
    if (!idA) continue;
    for (let j = i + 1; j < orderedIds.length; j += 1) {
      const idB = orderedIds[j];
      if (!idB) continue;
      const [countryA, countryB] = canonicalPair(idA, idB);
      const countryAState = world.countries[countryA];
      const countryBState = world.countries[countryB];
      if (!countryAState || !countryBState) continue;

      const flowAB = world.bilateralTrade[countryA]?.[countryB] ?? 0;
      const flowBA = world.bilateralTrade[countryB]?.[countryA] ?? 0;
      const bilateralTrade = flowAB + flowBA;
      const totalTrade =
        countryAState.trade.exportsBillionsUsd +
        countryAState.trade.importsBillionsUsd +
        countryBState.trade.exportsBillionsUsd +
        countryBState.trade.importsBillionsUsd;
      const tradeIntensity = clamp((2 * bilateralTrade) / Math.max(totalTrade, epsilon), 0, 1);
      const compatibility = getRegimeCompatibility(
        config,
        getCountryRegime(world, countryA),
        getCountryRegime(world, countryB),
      );

      const score = roundTo(
        assertFinite(
          clamp(
            initial.initialScore +
              tradeIntensity * initial.initialTradeWeight +
              compatibility * initial.initialRegimeWeight,
            -100,
            100,
          ),
          "diplomacy.initialScore",
        ),
        decimals,
      );
      const trust = roundTo(
        assertFinite(
          clamp(
            initial.neutralTrust +
              tradeIntensity * initial.initialTradeTrustWeight +
              compatibility * initial.initialRegimeTrustWeight,
            0,
            100,
          ),
          "diplomacy.initialTrust",
        ),
        decimals,
      );

      const key = diplomaticPairKey(countryA, countryB);
      relations[key] = {
        countryA,
        countryB,
        score,
        trust,
        status: "neutral",
        lastUpdatedTick: 0,
      };
    }
  }

  const lastAiReviewTickByCountry: Record<CountryId, number> = {};
  const interval = config.diplomacy.ai.reviewIntervalWeeks;
  world.countryOrder.forEach((countryId, index) => {
    const offset = index % interval;
    lastAiReviewTickByCountry[countryId] = offset === 0 ? 0 : -offset;
  });

  return {
    relations,
    overlordsByVassal: {},
    lastAiReviewTickByCountry,
  };
}

export function getBilateralRelation(
  state: WorldDiplomacyState,
  a: CountryId,
  b: CountryId,
  config: EngineConfig = ENGINE_CONFIG,
): BilateralRelation {
  const key = diplomaticPairKey(a, b);
  const existing = state.relations[key];
  if (existing) return cloneRelation(existing);
  const [countryA, countryB] = canonicalPair(a, b);
  return {
    countryA,
    countryB,
    score: config.diplomacy.initialScore,
    trust: config.diplomacy.neutralTrust,
    status: "neutral",
    lastUpdatedTick: 0,
  };
}

export function getEmbargoedPairs(state: WorldDiplomacyState): Set<string> {
  const embargoed = new Set<string>();
  for (const relation of Object.values(state.relations)) {
    if (relation.status !== "embargoed") continue;
    embargoed.add(`${relation.countryA}:${relation.countryB}`);
    embargoed.add(`${relation.countryB}:${relation.countryA}`);
  }
  return embargoed;
}

function resolveEvaluatorId(
  proposal: DiplomaticProposal,
  context: EvaluateDiplomaticProposalContext,
): CountryId {
  if (context.evaluatorCountryId) return context.evaluatorCountryId;
  if (proposal.type === "proposeResourceAgreement") {
    return proposal.actorId === proposal.supplierId ? proposal.buyerId : proposal.supplierId;
  }
  if (proposal.type === "proposeAlliance") return proposal.targetId;
  return proposal.overlordId;
}

function resolveProposalCounterparty(proposal: DiplomaticProposal): CountryId {
  if (proposal.type === "proposeResourceAgreement" || proposal.type === "proposeAlliance") {
    return proposal.actorId;
  }
  return proposal.vassalId;
}

function getProposalThreshold(proposal: DiplomaticProposal, config: EngineConfig): number {
  const thresholds = config.diplomacy.thresholds;
  if (proposal.type === "proposeResourceAgreement") return thresholds.resourceAgreement;
  if (proposal.type === "proposeAlliance") {
    return proposal.allianceType === "defense_pact"
      ? thresholds.defensePact
      : thresholds.economicAlliance;
  }
  return thresholds.independence;
}

export function evaluateAiDiplomaticProposal(
  world: WorldState,
  diplomacyState: WorldDiplomacyState,
  proposal: DiplomaticProposal,
  context: EvaluateDiplomaticProposalContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): DiplomaticEvaluation {
  const cfg = config.diplomacy;
  const decimals = cfg.roundingDecimals;
  const epsilon = cfg.conditionEpsilon;
  const evaluatorId = resolveEvaluatorId(proposal, context);
  const counterpartyId = resolveProposalCounterparty(proposal);
  const relation = getBilateralRelation(diplomacyState, evaluatorId, counterpartyId, config);
  const factors: DiplomaticEvaluationFactor[] = [];

  const pushFactor = (id: string, label: string, rawDelta: number): void => {
    const delta = roundTo(assertFinite(rawDelta, `diplomacy.factor.${id}`), decimals);
    factors.push({ id, label, delta });
  };

  pushFactor("relation", "Relación bilateral", relation.score * cfg.evaluation.relationWeight);
  pushFactor(
    "trust",
    "Confianza bilateral",
    (relation.trust - cfg.neutralTrust) * cfg.evaluation.trustWeight,
  );
  pushFactor(
    "regime_compatibility",
    "Compatibilidad de régimen",
    getRegimeCompatibility(
      config,
      getCountryRegime(world, evaluatorId),
      getCountryRegime(world, counterpartyId),
    ) * cfg.evaluation.regimeWeight,
  );

  if (proposal.type === "proposeResourceAgreement") {
    const evaluatorIsSupplier = evaluatorId === proposal.supplierId;
    const balance: CountryStrategicResourceBalance | undefined =
      context.strategicResourcesState?.balancesByCountry[evaluatorId]?.[proposal.resourceId];
    if (evaluatorIsSupplier) {
      const surplusRatio = balance
        ? clamp((balance.production - balance.demand) / Math.max(balance.production, epsilon), -1, 1)
        : 0;
      pushFactor(
        "resource_balance",
        "Superávit del recurso del proveedor",
        surplusRatio * cfg.evaluation.resourceBalanceWeight,
      );
      pushFactor(
        "price_premium",
        "Prima de precio",
        proposal.pricePremium * cfg.evaluation.pricePremiumWeight,
      );
    } else {
      const deficitRatio = balance
        ? clamp((balance.demand - balance.production) / Math.max(balance.demand, epsilon), -1, 1)
        : 0;
      pushFactor(
        "resource_balance",
        "Déficit del recurso del comprador",
        deficitRatio * cfg.evaluation.resourceBalanceWeight,
      );
      pushFactor(
        "price_premium",
        "Prima de precio",
        -proposal.pricePremium * cfg.evaluation.pricePremiumWeight,
      );
    }
  }

  if (proposal.type === "requestIndependence") {
    const vassal = world.countries[proposal.vassalId];
    const overlord = world.countries[proposal.overlordId];
    const vassalGdp = Math.max(0, vassal?.economy.gdpBillionsUsd ?? 0);
    const overlordGdp = Math.max(0, overlord?.economy.gdpBillionsUsd ?? 0);
    const gdpRatio = clamp(
      vassalGdp / Math.max(overlordGdp, epsilon),
      0,
      cfg.evaluation.vassalGdpRatioCap,
    );
    const stability = clamp((vassal?.politics.socialStability ?? 0) / 100, 0, 1);
    const security = clamp((vassal?.security.securityIndex ?? 0) / 100, 0, 1);
    const strength =
      gdpRatio * cfg.evaluation.vassalGdpWeight +
      stability * cfg.evaluation.vassalStabilityWeight +
      security * cfg.evaluation.vassalSecurityWeight;
    pushFactor(
      "vassal_strength",
      "Fuerza y estabilidad del vasallo",
      strength * cfg.evaluation.vassalStrengthWeight,
    );
  }

  const hostile =
    relation.status === "embargoed" ||
    relation.status === "rival" ||
    (relation.embargoedBy?.includes(counterpartyId) ?? false);
  pushFactor(
    "embargo_rivalry",
    "Embargo o rivalidad",
    hostile ? -cfg.evaluation.embargoPenalty : 0,
  );

  const threshold = getProposalThreshold(proposal, config);
  const score = factors.reduce((sum, factor) => sum + factor.delta, 0);
  return {
    accepted: score >= threshold,
    score,
    threshold,
    factors,
  };
}

function uniqueSortedIds(ids: readonly CountryId[]): CountryId[] {
  return [...new Set(ids)].sort();
}

function cancelPairAgreements(
  state: WorldStrategicResourcesState,
  a: CountryId,
  b: CountryId,
): { state: WorldStrategicResourcesState; cancelled: number } {
  let current = state;
  let cancelled = 0;
  const matchingIds = current.agreements
    .filter(
      (agreement) =>
        agreement.status === "active" &&
        ((agreement.supplierId === a && agreement.buyerId === b) ||
          (agreement.supplierId === b && agreement.buyerId === a)),
    )
    .map((agreement) => agreement.id);
  for (const agreementId of matchingIds) {
    const result = cancelResourceAgreement(current, agreementId, "cancelled_embargo");
    if (result.cancelled) {
      current = result.state;
      cancelled += 1;
    }
  }
  return { state: current, cancelled };
}

export function establishVassalage(
  diplomacyState: WorldDiplomacyState,
  overlordId: CountryId,
  vassalId: CountryId,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
): WorldDiplomacyState {
  if (!ISO3_PATTERN.test(overlordId) || !ISO3_PATTERN.test(vassalId)) {
    throw new Error("Los identificadores de soberano y vasallo deben ser códigos ISO3 válidos");
  }
  if (overlordId === vassalId) {
    throw new Error("Un país no puede ser vasallo de sí mismo");
  }
  const draft = cloneDiplomacyState(diplomacyState);
  const relation = ensureRelation(draft, overlordId, vassalId, config);
  relation.overlordId = overlordId;
  relation.lastUpdatedTick = Math.max(0, Math.trunc(tick));
  saveRelation(draft, relation);
  draft.overlordsByVassal[vassalId] = overlordId;
  return draft;
}

export function applyCyberAttributionPenalty(
  diplomacyState: WorldDiplomacyState,
  attackerId: CountryId,
  victimId: CountryId,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
): WorldDiplomacyState {
  if (attackerId === victimId) return cloneDiplomacyState(diplomacyState);
  const cfg = config.diplomacy;
  const draft = cloneDiplomacyState(diplomacyState);
  const relation = ensureRelation(draft, attackerId, victimId, config);
  relation.score -= cfg.actions.cyberScorePenalty;
  relation.trust -= cfg.actions.cyberTrustPenalty;
  clampRelation(relation);
  relation.lastUpdatedTick = Math.max(0, Math.trunc(tick));

  if (relation.score <= cfg.actions.cyberEmbargoScoreThreshold) {
    relation.embargoedBy = uniqueSortedIds([...(relation.embargoedBy ?? []), victimId]);
    relation.status = "embargoed";
  } else if (relation.score <= cfg.weekly.rivalScoreThreshold && relation.status !== "embargoed") {
    relation.status = "rival";
  }

  saveRelation(draft, relation);
  return draft;
}

export function applyDiplomaticAction(
  world: WorldState,
  diplomacyState: WorldDiplomacyState,
  strategicResourcesState: WorldStrategicResourcesState,
  action: DiplomaticAction,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
): ApplyDiplomaticActionResult {
  const cfg = config.diplomacy;
  const draft = cloneDiplomacyState(diplomacyState);
  let resources = strategicResourcesState;
  const safeTick = Math.max(0, Math.trunc(tick));

  const fail = (reason: string): ApplyDiplomaticActionResult => ({
    diplomacyState: cloneDiplomacyState(diplomacyState),
    strategicResourcesState,
    applied: false,
    reason,
  });

  const hasCountry = (id: CountryId): boolean => world.countries[id] !== undefined;

  if (action.type === "setDiplomaticMission") {
    if (!hasCountry(action.actorId) || !hasCountry(action.targetId) || action.actorId === action.targetId) {
      return fail("invalid_country");
    }
    const relation = ensureRelation(draft, action.actorId, action.targetId, config);
    if (action.mission === null) {
      delete relation.activeMission;
    } else {
      relation.activeMission = action.mission;
    }
    relation.lastUpdatedTick = safeTick;
    saveRelation(draft, relation);
    return { diplomacyState: draft, strategicResourcesState: resources, applied: true };
  }

  if (action.type === "proposeResourceAgreement") {
    if (
      !hasCountry(action.actorId) ||
      !hasCountry(action.supplierId) ||
      !hasCountry(action.buyerId) ||
      action.supplierId === action.buyerId ||
      (action.actorId !== action.supplierId && action.actorId !== action.buyerId)
    ) {
      return fail("invalid_country");
    }
    const relation = ensureRelation(draft, action.supplierId, action.buyerId, config);
    const embargoed =
      relation.status === "embargoed" || (relation.embargoedBy?.length ?? 0) > 0;
    if (embargoed) {
      relation.lastUpdatedTick = safeTick;
      saveRelation(draft, relation);
      return {
        diplomacyState: draft,
        strategicResourcesState: resources,
        applied: false,
        accepted: false,
        reason: "embargo_active",
      };
    }

    const evaluatorId = action.actorId === action.supplierId ? action.buyerId : action.supplierId;
    const proposal: DiplomaticProposal = {
      type: "proposeResourceAgreement",
      actorId: action.actorId,
      supplierId: action.supplierId,
      buyerId: action.buyerId,
      resourceId: action.resourceId,
      volume: action.volume,
      durationWeeks: action.durationWeeks,
      pricePremium: action.pricePremium,
    };
    let evaluation: DiplomaticEvaluation | undefined;
    let accepted = true;
    if (isAiCountry(world, evaluatorId)) {
      evaluation = evaluateAiDiplomaticProposal(
        world,
        draft,
        proposal,
        { strategicResourcesState: resources, evaluatorCountryId: evaluatorId },
        config,
      );
      accepted = evaluation.accepted;
    }
    relation.lastUpdatedTick = safeTick;
    saveRelation(draft, relation);

    if (!accepted) {
      return {
        diplomacyState: draft,
        strategicResourcesState: resources,
        applied: true,
        accepted: false,
        evaluation,
        reason: "rejected_by_ai",
      };
    }

    const agreementProposal: ResourceAgreementProposal = {
      supplierId: action.supplierId,
      buyerId: action.buyerId,
      resourceId: action.resourceId,
      volume: action.volume,
      durationWeeks: action.durationWeeks,
      pricePremium: action.pricePremium,
    };
    const created = createResourceAgreement(resources, agreementProposal, safeTick);
    resources = created.state;
    return {
      diplomacyState: draft,
      strategicResourcesState: resources,
      applied: true,
      accepted: true,
      ...(evaluation ? { evaluation } : {}),
      agreement: created.agreement,
    };
  }

  if (action.type === "proposeAlliance") {
    if (
      !hasCountry(action.actorId) ||
      !hasCountry(action.targetId) ||
      action.actorId === action.targetId
    ) {
      return fail("invalid_country");
    }
    const relation = ensureRelation(draft, action.actorId, action.targetId, config);
    const embargoed =
      relation.status === "embargoed" || (relation.embargoedBy?.length ?? 0) > 0;
    if (embargoed) {
      relation.lastUpdatedTick = safeTick;
      saveRelation(draft, relation);
      return {
        diplomacyState: draft,
        strategicResourcesState: resources,
        applied: false,
        accepted: false,
        reason: "embargo_active",
      };
    }

    const proposal: DiplomaticProposal = {
      type: "proposeAlliance",
      actorId: action.actorId,
      targetId: action.targetId,
      allianceType: action.allianceType,
    };
    let evaluation: DiplomaticEvaluation | undefined;
    let accepted = true;
    if (isAiCountry(world, action.targetId)) {
      evaluation = evaluateAiDiplomaticProposal(
        world,
        draft,
        proposal,
        { strategicResourcesState: resources, evaluatorCountryId: action.targetId },
        config,
      );
      accepted = evaluation.accepted;
    }

    if (accepted) {
      relation.status = action.allianceType;
      relation.score += cfg.actions.allianceScoreBonus;
      relation.trust += cfg.actions.allianceTrustBonus;
      clampRelation(relation);
    }
    relation.lastUpdatedTick = safeTick;
    saveRelation(draft, relation);
    return {
      diplomacyState: draft,
      strategicResourcesState: resources,
      applied: true,
      accepted,
      ...(evaluation ? { evaluation } : {}),
      ...(accepted ? {} : { reason: "rejected_by_ai" }),
    };
  }

  if (action.type === "imposeEmbargo") {
    if (
      !hasCountry(action.actorId) ||
      !hasCountry(action.targetId) ||
      action.actorId === action.targetId
    ) {
      return fail("invalid_country");
    }
    const relation = ensureRelation(draft, action.actorId, action.targetId, config);
    relation.embargoedBy = uniqueSortedIds([...(relation.embargoedBy ?? []), action.actorId]);
    relation.status = "embargoed";
    relation.score -= cfg.actions.embargoScorePenalty;
    relation.trust -= cfg.actions.embargoTrustPenalty;
    clampRelation(relation);
    relation.lastUpdatedTick = safeTick;
    saveRelation(draft, relation);
    resources = cancelPairAgreements(resources, action.actorId, action.targetId).state;
    return { diplomacyState: draft, strategicResourcesState: resources, applied: true };
  }

  if (action.type === "liftEmbargo") {
    if (
      !hasCountry(action.actorId) ||
      !hasCountry(action.targetId) ||
      action.actorId === action.targetId
    ) {
      return fail("invalid_country");
    }
    const relation = ensureRelation(draft, action.actorId, action.targetId, config);
    const remaining = uniqueSortedIds(
      (relation.embargoedBy ?? []).filter((id) => id !== action.actorId),
    );
    if (remaining.length === (relation.embargoedBy?.length ?? 0)) {
      return {
        diplomacyState: cloneDiplomacyState(diplomacyState),
        strategicResourcesState: resources,
        applied: false,
        reason: "embargo_not_active",
      };
    }
    if (remaining.length > 0) {
      relation.embargoedBy = remaining;
      relation.status = "embargoed";
    } else {
      delete relation.embargoedBy;
      relation.status =
        relation.score <= cfg.weekly.rivalScoreThreshold ? "rival" : "neutral";
    }
    relation.score += cfg.actions.liftEmbargoScoreBonus;
    relation.trust += cfg.actions.liftEmbargoTrustBonus;
    clampRelation(relation);
    relation.lastUpdatedTick = safeTick;
    saveRelation(draft, relation);
    return { diplomacyState: draft, strategicResourcesState: resources, applied: true };
  }

  if (action.type === "requestIndependence") {
    if (
      !hasCountry(action.vassalId) ||
      !hasCountry(action.overlordId) ||
      action.vassalId === action.overlordId
    ) {
      return fail("invalid_country");
    }
    if (draft.overlordsByVassal[action.vassalId] !== action.overlordId) {
      return fail("not_a_vassal");
    }
    const relation = ensureRelation(draft, action.vassalId, action.overlordId, config);
    const proposal: DiplomaticProposal = {
      type: "requestIndependence",
      vassalId: action.vassalId,
      overlordId: action.overlordId,
    };
    let evaluation: DiplomaticEvaluation | undefined;
    let accepted = true;
    if (isAiCountry(world, action.overlordId)) {
      evaluation = evaluateAiDiplomaticProposal(
        world,
        draft,
        proposal,
        { strategicResourcesState: resources, evaluatorCountryId: action.overlordId },
        config,
      );
      accepted = evaluation.accepted;
    }
    relation.lastUpdatedTick = safeTick;
    if (accepted) {
      delete draft.overlordsByVassal[action.vassalId];
      delete relation.overlordId;
      if (relation.status !== "embargoed") {
        relation.status =
          relation.score + cfg.actions.independenceScoreBonus <= cfg.weekly.rivalScoreThreshold
            ? "rival"
            : "neutral";
      }
      relation.score += cfg.actions.independenceScoreBonus;
      relation.trust += cfg.actions.independenceTrustBonus;
      clampRelation(relation);
    }
    saveRelation(draft, relation);
    return {
      diplomacyState: draft,
      strategicResourcesState: resources,
      applied: true,
      accepted,
      ...(evaluation ? { evaluation } : {}),
      ...(accepted ? {} : { reason: "rejected_by_ai" }),
    };
  }

  return fail("unsupported_action");
}

function updateStatusFromScore(
  relation: BilateralRelation,
  config: EngineConfig,
): void {
  const weekly = config.diplomacy.weekly;
  if (relation.status === "embargoed") {
    if ((relation.embargoedBy?.length ?? 0) > 0) return;
    relation.status = relation.score <= weekly.rivalScoreThreshold ? "rival" : "neutral";
    return;
  }
  if (
    (relation.status === "economic_alliance" || relation.status === "defense_pact") &&
    relation.score < weekly.allianceBreakScoreThreshold
  ) {
    relation.status = "neutral";
    return;
  }
  if (relation.status === "neutral" && relation.score <= weekly.rivalScoreThreshold) {
    relation.status = "rival";
    return;
  }
  if (relation.status === "rival" && relation.score >= weekly.rivalRecoverScoreThreshold) {
    relation.status = "neutral";
  }
}

export function computeVassalTribute(
  world: WorldState,
  vassalId: CountryId,
  config: EngineConfig,
): number {
  const vassal = world.countries[vassalId];
  if (!vassal) return 0;
  const cfg = config.diplomacy.weekly;
  const decimals = config.diplomacy.roundingDecimals;
  const ticksPerYear = config.time.ticksPerYear;
  const gdp = Math.max(0, vassal.economy.gdpBillionsUsd);
  const taxRates = vassal.fiscal.taxRates;
  const revenueRate = clamp(
    taxRates.income + taxRates.corporate + taxRates.consumption + vassal.fiscal.otherRevenuePctGdp,
    0,
    1,
  );
  const annualTribute = gdp * cfg.vassalTributeAnnualGdpShare;
  const maxAnnualTribute = gdp * revenueRate * cfg.vassalTributeMaxRevenueShare;
  const weekly = Math.min(annualTribute, maxAnnualTribute) / ticksPerYear;
  return roundTo(assertFinite(clamp(weekly, 0, Number.POSITIVE_INFINITY), "diplomacy.tribute"), decimals);
}

function isPairEmbargoed(relation: BilateralRelation): boolean {
  return relation.status === "embargoed" || (relation.embargoedBy?.length ?? 0) > 0;
}

function runAiReview(
  world: WorldState,
  diplomacyState: WorldDiplomacyState,
  strategicResourcesState: WorldStrategicResourcesState,
  countryId: CountryId,
  tick: number,
  config: EngineConfig,
): { diplomacyState: WorldDiplomacyState; strategicResourcesState: WorldStrategicResourcesState } {
  const cfg = config.diplomacy;
  const epsilon = cfg.conditionEpsilon;
  const decimals = cfg.roundingDecimals;
  let diplomacy = diplomacyState;
  let resources = strategicResourcesState;
  let budget = cfg.ai.maxActionsPerReview;

  // 1. Cubrir déficits de recursos estratégicos con acuerdos bilaterales.
  for (const resourceId of STRATEGIC_RESOURCE_IDS) {
    if (budget <= 0) break;
    const balance = resources.balancesByCountry[countryId]?.[resourceId];
    if (!balance) continue;
    const deficit =
      balance.uncoveredDeficit > epsilon
        ? balance.uncoveredDeficit
        : Math.max(0, balance.demand - balance.production);
    if (deficit <= epsilon) continue;

    for (const supplierId of world.countryOrder) {
      if (budget <= 0) break;
      if (supplierId === countryId || supplierId === world.playerCountryId) continue;
      if (world.countries[supplierId]?.playable !== true) continue;
      const supplierBalance = resources.balancesByCountry[supplierId]?.[resourceId];
      if (!supplierBalance) continue;
      const usableSurplus = Math.max(0, supplierBalance.production - supplierBalance.demand);
      if (usableSurplus <= epsilon) continue;
      const relation = getBilateralRelation(diplomacy, countryId, supplierId, config);
      if (isPairEmbargoed(relation)) continue;
      const alreadyAgreed = resources.agreements.some(
        (agreement) =>
          agreement.status === "active" &&
          agreement.supplierId === supplierId &&
          agreement.buyerId === countryId &&
          agreement.resourceId === resourceId,
      );
      if (alreadyAgreed) continue;
      const volume = roundTo(
        Math.min(
          deficit * cfg.ai.maxVolumeShareOfDeficit,
          usableSurplus * cfg.ai.maxVolumeShareOfSurplus,
        ),
        decimals,
      );
      if (volume <= epsilon) continue;
      const action: DiplomaticProposal = {
        type: "proposeResourceAgreement",
        actorId: countryId,
        supplierId,
        buyerId: countryId,
        resourceId,
        volume,
        durationWeeks: cfg.ai.resourceAgreementDurationWeeks,
        pricePremium: cfg.ai.resourceAgreementPricePremium,
      };
      budget -= 1;
      const result = applyDiplomaticAction(world, diplomacy, resources, action, tick, config);
      diplomacy = result.diplomacyState;
      resources = result.strategicResourcesState;
      if (result.accepted) break;
    }
  }

  // 2. Responder a embargos o relaciones de confianza baja.
  const relationKeys = Object.keys(diplomacy.relations).sort();
  for (const key of relationKeys) {
    if (budget <= 0) break;
    const snapshot = diplomacy.relations[key];
    if (!snapshot) continue;
    if (snapshot.countryA !== countryId && snapshot.countryB !== countryId) continue;
    const otherId =
      snapshot.countryA === countryId ? snapshot.countryB : snapshot.countryA;
    const relation = getBilateralRelation(diplomacy, countryId, otherId, config);
    if (isPairEmbargoed(relation)) {
      const embargoedByOther = relation.embargoedBy?.includes(otherId) ?? false;
      const selfEmbargoesOther = relation.embargoedBy?.includes(countryId) ?? false;
      if (
        embargoedByOther &&
        !selfEmbargoesOther &&
        relation.score <= cfg.ai.embargoResponseScoreThreshold
      ) {
        budget -= 1;
        const next = applyDiplomaticAction(
          world,
          diplomacy,
          resources,
          { type: "imposeEmbargo", actorId: countryId, targetId: otherId },
          tick,
          config,
        );
        diplomacy = next.diplomacyState;
        resources = next.strategicResourcesState;
      }
      continue;
    }
    if (relation.trust <= cfg.ai.lowTrustThreshold && relation.score <= cfg.ai.lowTrustScoreThreshold) {
      budget -= 1;
      const next = applyDiplomaticAction(
        world,
        diplomacy,
        resources,
        { type: "imposeEmbargo", actorId: countryId, targetId: otherId },
        tick,
        config,
      );
      diplomacy = next.diplomacyState;
      resources = next.strategicResourcesState;
    }
  }

  // 3. Proponer alianzas económicas cuando relación y confianza son altas.
  for (const otherId of world.countryOrder) {
    if (budget <= 0) break;
    if (otherId === countryId || otherId === world.playerCountryId) continue;
    if (world.countries[otherId]?.playable !== true) continue;
    const relation = getBilateralRelation(diplomacy, countryId, otherId, config);
    if (relation.status !== "neutral" || isPairEmbargoed(relation)) continue;
    if (
      relation.score < cfg.ai.allianceProposalMinScore ||
      relation.trust < cfg.ai.allianceProposalMinTrust
    ) {
      continue;
    }
    budget -= 1;
    const next = applyDiplomaticAction(
      world,
      diplomacy,
      resources,
      {
        type: "proposeAlliance",
        actorId: countryId,
        targetId: otherId,
        allianceType: "economic_alliance",
      },
      tick,
      config,
    );
    diplomacy = next.diplomacyState;
    resources = next.strategicResourcesState;
  }

  return { diplomacyState: diplomacy, strategicResourcesState: resources };
}

export function stepDiplomacy(
  world: WorldState,
  diplomacyState: WorldDiplomacyState,
  strategicResourcesState: WorldStrategicResourcesState,
  context: StepDiplomacyContext = {},
  config: EngineConfig = ENGINE_CONFIG,
): StepDiplomacyResult {
  const cfg = config.diplomacy;
  const weekly = cfg.weekly;
  const decimals = cfg.roundingDecimals;
  const tick = world.tick;
  const draft = cloneDiplomacyState(diplomacyState);
  let resources = strategicResourcesState;

  for (const key of Object.keys(draft.relations).sort()) {
    const existing = draft.relations[key];
    if (!existing) continue;
    const relation = cloneRelation(existing);
    const pairForward = `${relation.countryA}:${relation.countryB}`;
    const pairBackward = `${relation.countryB}:${relation.countryA}`;
    const affinity =
      context.diplomaticAffinityByPair?.[pairForward] ??
      context.diplomaticAffinityByPair?.[pairBackward] ??
      0;

    let score = relation.score + affinity * weekly.agreementAffinityScoreWeight;
    let trust = relation.trust;

    if (relation.activeMission === "improve") {
      score += weekly.missionScorePerWeek;
      trust += weekly.missionTrustPerWeek;
    } else if (relation.activeMission === "deteriorate") {
      score -= weekly.missionScorePerWeek;
      trust -= weekly.missionTrustPerWeek;
    }

    score = moveToward(score, 0, weekly.scoreDriftPerWeek);
    trust = moveToward(trust, cfg.neutralTrust, weekly.trustDriftPerWeek);

    relation.score = roundTo(assertFinite(clamp(score, -100, 100), "diplomacy.score"), decimals);
    relation.trust = roundTo(assertFinite(clamp(trust, 0, 100), "diplomacy.trust"), decimals);
    updateStatusFromScore(relation, config);
    relation.lastUpdatedTick = tick;
    draft.relations[key] = relation;
  }

  const vassalTributeBillionsByCountry: Record<CountryId, number> = {};
  for (const countryId of world.countryOrder) {
    vassalTributeBillionsByCountry[countryId] = 0;
  }
  for (const vassalId of Object.keys(draft.overlordsByVassal).sort()) {
    vassalTributeBillionsByCountry[vassalId] = computeVassalTribute(world, vassalId, config);
  }

  const tradeFrictionOverrides: TradeFrictionMatrix = {};
  for (const from of world.countryOrder) {
    const row: Record<CountryId, number> = {};
    for (const to of world.countryOrder) row[to] = 0;
    tradeFrictionOverrides[from] = row;
  }
  for (const relation of Object.values(draft.relations)) {
    if (relation.status !== "embargoed") continue;
    const rowA = tradeFrictionOverrides[relation.countryA];
    const rowB = tradeFrictionOverrides[relation.countryB];
    if (rowA) {
      rowA[relation.countryB] = roundTo(
        clamp(weekly.embargoTradeFrictionDelta, 0, MAX_TRADE_FRICTION),
        decimals,
      );
    }
    if (rowB) {
      rowB[relation.countryA] = roundTo(
        clamp(weekly.embargoTradeFrictionDelta, 0, MAX_TRADE_FRICTION),
        decimals,
      );
    }
  }

  const interval = cfg.ai.reviewIntervalWeeks;
  for (const countryId of world.countryOrder) {
    if (!isAiCountry(world, countryId)) continue;
    if (world.countries[countryId]?.playable !== true) continue;
    const lastReview = draft.lastAiReviewTickByCountry[countryId] ?? 0;
    if (tick - lastReview < interval) continue;
    draft.lastAiReviewTickByCountry[countryId] = tick;
    const reviewed = runAiReview(world, draft, resources, countryId, tick, config);
    // Se reasignan las relaciones actualizadas manteniendo el borrador sincronizado.
    for (const [key, relation] of Object.entries(reviewed.diplomacyState.relations)) {
      draft.relations[key] = relation;
    }
    Object.assign(draft.overlordsByVassal, reviewed.diplomacyState.overlordsByVassal);
    Object.assign(
      draft.lastAiReviewTickByCountry,
      reviewed.diplomacyState.lastAiReviewTickByCountry,
    );
    draft.lastAiReviewTickByCountry[countryId] = tick;
    resources = reviewed.strategicResourcesState;
  }

  return {
    diplomacyState: draft,
    strategicResourcesState: resources,
    vassalTributeBillionsByCountry,
    tradeFrictionOverrides,
  };
}
