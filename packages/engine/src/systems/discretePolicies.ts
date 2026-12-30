import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import type { CountryProfile } from "../schema/countryProfile";
import type { CountryCrisesState } from "../schema/crises";
import {
  BUDGET_BLOCK_IDS,
  type BudgetBlockId,
  type BudgetLevel,
  type BudgetLevels,
  type DiscretePoliciesState,
  type DiscretePolicyLeverId,
  type DiscretePolicyPatch,
  type MonetaryStance,
  type TaxLevel,
  type TradeStance,
} from "../schema/discretePolicies";
import type { EnactedLaws, Party } from "../schema/reforms";
import type { PolicyDecisions } from "../schema/simulationState";
import { POLICY_LIMITS } from "./policies";

type TaxRates = CountryProfile["fiscal"]["taxRates"];
type BudgetPctGdp = CountryProfile["fiscal"]["budgetPctGdp"];

const BUDGET_PCT_GDP_KEYS = [
  "infrastructure",
  "education",
  "healthAndSocial",
  "researchAndDev",
  "defense",
  "adminAndJustice",
] as const satisfies readonly (keyof BudgetPctGdp)[];

export interface DiscretePolicyMacroSource {
  economy: Pick<CountryProfile["economy"], "inflationRate" | "unemploymentRate">;
}

export interface DiscretePolicyPatchContext extends DiscretePolicyMacroSource {
  crises: CountryCrisesState;
  parties?: readonly Party[];
}

export interface ResolvedMonetaryStance {
  effectiveStance: MonetaryStance;
  centralBankRate: number;
  realTargetSpread: number;
  isLockedByIndependentCb: boolean;
}

export interface ResolvedTradeStance {
  avgTariffRate: number;
  competitivenessDelta: number;
  diplomaticFrictionDelta: number;
}

export interface ResolvedBudgetPctGdp {
  budgetPctGdp: BudgetPctGdp;
  totalPctGdp: number;
  wasRescaled: boolean;
}

export interface ResolvedEffectivePolicies extends PolicyDecisions {
  taxRates: TaxRates;
  centralBankRate: number;
  budgetPctGdp: BudgetPctGdp;
  avgTariffRate: number;
  effectiveMonetaryStance: MonetaryStance;
  isMonetaryLocked: boolean;
  megaprojectCapacityFromInfra: number;
  tradeCompetitivenessDelta: number;
  tradeFrictionDelta: number;
}

export interface DiscretePolicyPatchOptions {
  tick: number;
  parties?: readonly Party[];
  bypassCooldown?: boolean;
  postElectionTransition?: boolean;
}

export type DiscretePolicyBlockReason = "independent_central_bank" | "cooldown_active";

export interface BlockedDiscretePolicyLever {
  lever: DiscretePolicyLeverId;
  reason: DiscretePolicyBlockReason;
}

export interface PartyAffinityDelta {
  partyId: string;
  delta: number;
}

export interface DiscretePolicyPatchResult {
  state: DiscretePoliciesState;
  resolved: ResolvedEffectivePolicies;
  taxChangeDelta: number;
  appliedLevers: DiscretePolicyLeverId[];
  blockedLevers: BlockedDiscretePolicyLever[];
  partyAffinityDeltas: PartyAffinityDelta[];
  approvalImmediateDelta: number;
}

type AppliedChange =
  | { lever: "taxLevel"; kind: "tax"; previous: TaxLevel; next: TaxLevel }
  | { lever: "monetaryStance"; kind: "monetary"; previous: MonetaryStance; next: MonetaryStance }
  | { lever: "tradeStance"; kind: "trade"; previous: TradeStance; next: TradeStance }
  | {
      lever: BudgetBlockId;
      kind: "budget";
      block: BudgetBlockId;
      previous: BudgetLevel;
      next: BudgetLevel;
    };

type PartyAffinityRules = EngineConfig["discretePolicies"]["partyAffinityReaction"];
type ApprovalImpactRules = EngineConfig["discretePolicies"]["approvalImpact"];

const ZERO_COOLDOWNS = {
  taxLevel: 0,
  monetaryStance: 0,
  tradeStance: 0,
  infrastructure: 0,
  welfare: 0,
  educationScience: 0,
  securityJustice: 0,
  defense: 0,
} as const;

const DEFAULT_BUDGET_LEVELS: BudgetLevels = {
  infrastructure: "maintenance",
  welfare: "maintenance",
  educationScience: "maintenance",
  securityJustice: "maintenance",
  defense: "maintenance",
};

/** Estado inicial de palancas discretas, usando el perfil si lo declara. */
export function createInitialDiscretePolicies(
  profile?: CountryProfile,
): DiscretePoliciesState {
  const initial = profile?.initialDiscretePolicies;
  return {
    taxLevel: initial?.taxLevel ?? "standard",
    monetaryStance: initial?.monetaryStance ?? "neutral",
    tradeStance: initial?.tradeStance ?? "selective_openness",
    budgetLevels: { ...(initial?.budgetLevels ?? DEFAULT_BUDGET_LEVELS) },
    cooldowns: { ...ZERO_COOLDOWNS },
    lastTaxChangeDelta: 0,
  };
}

function resolveTaxStructureMix(lawId: string, config: EngineConfig) {
  const mixes = config.discretePolicies.taxStructureMixes;
  if (lawId === "tax_indirect_regressive") return mixes.tax_indirect_regressive;
  if (lawId === "tax_progressive_direct") return mixes.tax_progressive_direct;
  if (lawId === "tax_pro_corporate_investment") return mixes.tax_pro_corporate_investment;
  return mixes.tax_mixed_balanced;
}

/** Traduce nivel de carga y ley tributaria a tasas efectivas acotadas. */
export function resolveTaxRates(
  taxLevel: TaxLevel,
  taxStructureLawId: string,
  config: EngineConfig = ENGINE_CONFIG,
): TaxRates {
  const scale = assertFinite(
    config.discretePolicies.taxLevelScales[taxLevel],
    "discretePolicies.taxLevelScales",
  );
  const mix = resolveTaxStructureMix(taxStructureLawId, config);
  const rate = (weight: number, key: keyof TaxRates): number =>
    clamp(
      assertFinite(
        scale * assertFinite(weight, `discretePolicies.taxStructureMixes.${key}`),
        `discretePolicies.taxRates.${key}`,
      ),
      POLICY_LIMITS.taxRateMin,
      POLICY_LIMITS.taxRateMax,
    );

  return {
    income: rate(mix.income, "income"),
    corporate: rate(mix.corporate, "corporate"),
    consumption: rate(mix.consumption, "consumption"),
  };
}

/** Regla de Taylor discreta para banca central independiente. */
export function computeIndependentCbStance(
  country: DiscretePolicyMacroSource,
  config: EngineConfig = ENGINE_CONFIG,
): MonetaryStance {
  const inflation = assertFinite(
    country.economy.inflationRate,
    "discretePolicies.economy.inflationRate",
  );
  const unemployment = assertFinite(
    country.economy.unemploymentRate,
    "discretePolicies.economy.unemploymentRate",
  );
  const rule = config.discretePolicies.taylorRule;

  if (inflation >= rule.shockInflation) return "anti_inflation_shock";
  if (inflation >= rule.highInflation) return "restrictive";
  if (inflation <= rule.deflation || unemployment >= rule.crisisUnemployment) {
    return "aggressive_stimulus";
  }
  if (unemployment >= rule.highUnemployment) return "expansive";
  return "neutral";
}

function isMonetaryStanceLocked(enactedLaws: EnactedLaws, config: EngineConfig): boolean {
  return config.discretePolicies.monetaryStanceLockLaws.some(
    (lawId) => lawId === enactedLaws.monetary_institution,
  );
}

/** Resuelve la postura monetaria efectiva y la tasa nominal objetivo. */
export function resolveMonetaryStance(
  country: DiscretePolicyMacroSource,
  discreteState: DiscretePoliciesState,
  enactedLaws: EnactedLaws,
  config: EngineConfig = ENGINE_CONFIG,
): ResolvedMonetaryStance {
  const isLockedByIndependentCb = isMonetaryStanceLocked(enactedLaws, config);
  const effectiveStance = isLockedByIndependentCb
    ? computeIndependentCbStance(country, config)
    : discreteState.monetaryStance;
  const realTargetSpread = assertFinite(
    config.discretePolicies.monetaryRealSpreads[effectiveStance],
    "discretePolicies.monetaryRealSpreads",
  );
  const inflation = assertFinite(
    country.economy.inflationRate,
    "discretePolicies.economy.inflationRate",
  );
  const centralBankRate = clamp(
    assertFinite(
      inflation + realTargetSpread,
      "discretePolicies.monetaryCentralBankRate",
    ),
    POLICY_LIMITS.centralBankRateMin,
    POLICY_LIMITS.centralBankRateMax,
  );

  return { effectiveStance, centralBankRate, realTargetSpread, isLockedByIndependentCb };
}

/** Resuelve arancel promedio y modificadores comerciales de la postura. */
export function resolveTradeStance(
  tradeStance: TradeStance,
  config: EngineConfig = ENGINE_CONFIG,
): ResolvedTradeStance {
  const stance = config.discretePolicies.tradeStances[tradeStance];
  return {
    avgTariffRate: clamp(
      assertFinite(stance.tariff, "discretePolicies.tradeStances.tariff"),
      POLICY_LIMITS.tariffRateMin,
      POLICY_LIMITS.tariffRateMax,
    ),
    competitivenessDelta: assertFinite(
      stance.competitivenessDelta,
      "discretePolicies.tradeStances.competitivenessDelta",
    ),
    diplomaticFrictionDelta: assertFinite(
      stance.diplomaticFrictionDelta,
      "discretePolicies.tradeStances.diplomaticFrictionDelta",
    ),
  };
}

/** Suma las participaciones de los 5 bloques y reescala si rompe los límites. */
export function resolveBudgetPctGdp(
  budgetLevels: BudgetLevels,
  config: EngineConfig = ENGINE_CONFIG,
): ResolvedBudgetPctGdp {
  const shares = config.discretePolicies.budgetBlockShares;
  const infra = shares.infrastructure[budgetLevels.infrastructure];
  const welfare = shares.welfare[budgetLevels.welfare];
  const education = shares.educationScience[budgetLevels.educationScience];
  const security = shares.securityJustice[budgetLevels.securityJustice];
  const defense = shares.defense[budgetLevels.defense];

  const raw: BudgetPctGdp = {
    infrastructure: assertFinite(infra.infrastructure, "discretePolicies.budget.infrastructure"),
    education: assertFinite(education.education, "discretePolicies.budget.education"),
    healthAndSocial: assertFinite(welfare.healthAndSocial, "discretePolicies.budget.healthAndSocial"),
    researchAndDev: assertFinite(education.researchAndDev, "discretePolicies.budget.researchAndDev"),
    defense: assertFinite(defense.defense, "discretePolicies.budget.defense"),
    adminAndJustice: assertFinite(security.adminAndJustice, "discretePolicies.budget.adminAndJustice"),
  };
  const total = assertFinite(
    BUDGET_PCT_GDP_KEYS.reduce((sum, key) => sum + raw[key], 0),
    "discretePolicies.budgetTotal",
  );

  if (total <= 0) {
    const equal = assertFinite(
      POLICY_LIMITS.budgetTotalMin / BUDGET_PCT_GDP_KEYS.length,
      "discretePolicies.budgetEqualShare",
    );
    const budgetPctGdp: BudgetPctGdp = {
      infrastructure: equal,
      education: equal,
      healthAndSocial: equal,
      researchAndDev: equal,
      defense: equal,
      adminAndJustice: equal,
    };
    return { budgetPctGdp, totalPctGdp: POLICY_LIMITS.budgetTotalMin, wasRescaled: true };
  }

  let factor = 1;
  if (total > POLICY_LIMITS.budgetTotalMax) {
    factor = POLICY_LIMITS.budgetTotalMax / total;
  } else if (total < POLICY_LIMITS.budgetTotalMin) {
    factor = POLICY_LIMITS.budgetTotalMin / total;
  }
  const safeFactor = assertFinite(factor, "discretePolicies.budgetRescaleFactor");
  const scaleValue = (value: number, label: string): number =>
    clamp(
      assertFinite(value * safeFactor, `discretePolicies.budget.${label}`),
      0,
      POLICY_LIMITS.budgetTotalMax,
    );

  const budgetPctGdp: BudgetPctGdp = {
    infrastructure: scaleValue(raw.infrastructure, "infrastructure"),
    education: scaleValue(raw.education, "education"),
    healthAndSocial: scaleValue(raw.healthAndSocial, "healthAndSocial"),
    researchAndDev: scaleValue(raw.researchAndDev, "researchAndDev"),
    defense: scaleValue(raw.defense, "defense"),
    adminAndJustice: scaleValue(raw.adminAndJustice, "adminAndJustice"),
  };
  const totalPctGdp = assertFinite(
    BUDGET_PCT_GDP_KEYS.reduce((sum, key) => sum + budgetPctGdp[key], 0),
    "discretePolicies.budgetFinalTotal",
  );

  return { budgetPctGdp, totalPctGdp, wasRescaled: safeFactor !== 1 };
}

/** Resuelve todas las políticas efectivas y sus metadatos de impacto. */
export function resolveEffectivePolicies(
  country: DiscretePolicyMacroSource,
  discreteState: DiscretePoliciesState,
  enactedLaws: EnactedLaws,
  config: EngineConfig = ENGINE_CONFIG,
): ResolvedEffectivePolicies {
  const taxRates = resolveTaxRates(discreteState.taxLevel, enactedLaws.tax_structure, config);
  const monetary = resolveMonetaryStance(country, discreteState, enactedLaws, config);
  const trade = resolveTradeStance(discreteState.tradeStance, config);
  const budget = resolveBudgetPctGdp(discreteState.budgetLevels, config);
  const megaprojectCapacityFromInfra = assertFinite(
    config.discretePolicies.megaprojectCapacityByInfraLevel[discreteState.budgetLevels.infrastructure],
    "discretePolicies.megaprojectCapacityByInfraLevel",
  );

  return {
    taxRates,
    centralBankRate: monetary.centralBankRate,
    budgetPctGdp: budget.budgetPctGdp,
    avgTariffRate: trade.avgTariffRate,
    effectiveMonetaryStance: monetary.effectiveStance,
    isMonetaryLocked: monetary.isLockedByIndependentCb,
    megaprojectCapacityFromInfra,
    tradeCompetitivenessDelta: trade.competitivenessDelta,
    tradeFrictionDelta: trade.diplomaticFrictionDelta,
  };
}

function hasActiveCrisis(crises: CountryCrisesState): boolean {
  return Object.values(crises).some((crisis) => crisis.status === "active");
}

function affinityScores(
  change: AppliedChange,
  rules: PartyAffinityRules,
): { previous: number; next: number } {
  switch (change.kind) {
    case "tax":
      return {
        previous: rules.levers.taxLevel[change.previous],
        next: rules.levers.taxLevel[change.next],
      };
    case "monetary":
      return {
        previous: rules.levers.monetaryStance[change.previous],
        next: rules.levers.monetaryStance[change.next],
      };
    case "trade":
      return {
        previous: rules.levers.tradeStance[change.previous],
        next: rules.levers.tradeStance[change.next],
      };
    case "budget":
      return {
        previous: rules.levers.budgetLevels[change.previous],
        next: rules.levers.budgetLevels[change.next],
      };
  }
}

function approvalScores(
  change: AppliedChange,
  rules: ApprovalImpactRules,
): { previous: number; next: number } {
  switch (change.kind) {
    case "tax":
      return {
        previous: rules.levers.taxLevel[change.previous],
        next: rules.levers.taxLevel[change.next],
      };
    case "monetary":
      return {
        previous: rules.levers.monetaryStance[change.previous],
        next: rules.levers.monetaryStance[change.next],
      };
    case "trade":
      return {
        previous: rules.levers.tradeStance[change.previous],
        next: rules.levers.tradeStance[change.next],
      };
    case "budget":
      return {
        previous: rules.levers.budgetLevels[change.previous],
        next: rules.levers.budgetLevels[change.next],
      };
  }
}

function partyViolationCount(party: Party, change: AppliedChange): number {
  if (
    change.kind === "budget" &&
    change.next === "austerity" &&
    party.disallowedBudgetAusterity?.includes(change.block)
  ) {
    return 1;
  }
  if (
    change.kind === "tax" &&
    change.next !== undefined &&
    party.disallowedTaxLevels?.includes(change.next)
  ) {
    return 1;
  }
  return 0;
}

function sumTaxRates(rates: TaxRates): number {
  return assertFinite(
    rates.income + rates.corporate + rates.consumption,
    "discretePolicies.taxRatesSum",
  );
}

/** Aplica un patch discreto respetando bloqueos institucionales y cooldowns. */
export function applyDiscretePolicyPatch(
  country: DiscretePolicyPatchContext,
  discreteState: DiscretePoliciesState,
  enactedLaws: EnactedLaws,
  patch: DiscretePolicyPatch,
  options: DiscretePolicyPatchOptions,
  config: EngineConfig = ENGINE_CONFIG,
): DiscretePolicyPatchResult {
  const tick = assertFinite(options.tick, "discretePolicies.tick");
  const cooldownWeeks = assertFinite(
    config.discretePolicies.cooldownWeeks,
    "discretePolicies.cooldownWeeks",
  );
  const bypassCooldown = Boolean(
    options.bypassCooldown ||
      options.postElectionTransition ||
      hasActiveCrisis(country.crises),
  );
  const next: DiscretePoliciesState = {
    ...discreteState,
    budgetLevels: { ...discreteState.budgetLevels },
    cooldowns: { ...discreteState.cooldowns },
  };
  const changes: AppliedChange[] = [];
  const appliedLevers: DiscretePolicyLeverId[] = [];
  const blockedLevers: BlockedDiscretePolicyLever[] = [];

  const attempt = (lever: DiscretePolicyLeverId, change: AppliedChange, assign: () => void) => {
    if (!bypassCooldown && tick < next.cooldowns[lever]) {
      blockedLevers.push({ lever, reason: "cooldown_active" });
      return;
    }
    assign();
    next.cooldowns[lever] = assertFinite(
      tick + cooldownWeeks,
      `discretePolicies.cooldowns.${lever}`,
    );
    appliedLevers.push(lever);
    changes.push(change);
  };

  if (patch.taxLevel !== undefined && patch.taxLevel !== discreteState.taxLevel) {
    const previous = discreteState.taxLevel;
    const taxLevel = patch.taxLevel;
    attempt("taxLevel", { lever: "taxLevel", kind: "tax", previous, next: taxLevel }, () => {
      next.taxLevel = taxLevel;
    });
  }

  if (patch.monetaryStance !== undefined && patch.monetaryStance !== discreteState.monetaryStance) {
    if (isMonetaryStanceLocked(enactedLaws, config)) {
      blockedLevers.push({ lever: "monetaryStance", reason: "independent_central_bank" });
    } else {
      const previous = discreteState.monetaryStance;
      const monetaryStance = patch.monetaryStance;
      attempt(
        "monetaryStance",
        { lever: "monetaryStance", kind: "monetary", previous, next: monetaryStance },
        () => {
          next.monetaryStance = monetaryStance;
        },
      );
    }
  }

  if (patch.tradeStance !== undefined && patch.tradeStance !== discreteState.tradeStance) {
    const previous = discreteState.tradeStance;
    const tradeStance = patch.tradeStance;
    attempt(
      "tradeStance",
      { lever: "tradeStance", kind: "trade", previous, next: tradeStance },
      () => {
        next.tradeStance = tradeStance;
      },
    );
  }

  for (const block of BUDGET_BLOCK_IDS) {
    const requested = patch.budgetLevels?.[block];
    if (requested === undefined || requested === discreteState.budgetLevels[block]) continue;
    const previous = discreteState.budgetLevels[block];
    attempt(
      block,
      { lever: block, kind: "budget", block, previous, next: requested },
      () => {
        next.budgetLevels[block] = requested;
      },
    );
  }

  const previousTaxRates = resolveTaxRates(
    discreteState.taxLevel,
    enactedLaws.tax_structure,
    config,
  );
  const resolved = resolveEffectivePolicies(country, next, enactedLaws, config);
  const taxChangeDelta = assertFinite(
    sumTaxRates(resolved.taxRates) - sumTaxRates(previousTaxRates),
    "discretePolicies.taxChangeDelta",
  );
  if (appliedLevers.includes("taxLevel")) {
    next.lastTaxChangeDelta = taxChangeDelta;
  }

  const parties = options.parties ?? country.parties ?? [];
  const affinityRules = config.discretePolicies.partyAffinityReaction;
  const sensitivity = assertFinite(
    affinityRules.ideologicalSensitivity,
    "discretePolicies.partyAffinityReaction.ideologicalSensitivity",
  );
  const affinityPenalty = assertFinite(
    affinityRules.constraintViolationPenalty,
    "discretePolicies.partyAffinityReaction.constraintViolationPenalty",
  );
  const violatingChangeIndexes = new Set<number>();

  const partyAffinityDeltas: PartyAffinityDelta[] = parties.map((party) => {
    const ideology = clamp(
      assertFinite(party.ideology.economic, `discretePolicies.party(${party.id}).ideology.economic`),
      -1,
      1,
    );
    let delta = 0;
    changes.forEach((change, index) => {
      const scores = affinityScores(change, affinityRules);
      const previousAlignment = 1 - Math.abs(scores.previous - ideology) / 2;
      const nextAlignment = 1 - Math.abs(scores.next - ideology) / 2;
      delta += (nextAlignment - previousAlignment) * sensitivity;
      const violations = partyViolationCount(party, change);
      if (violations > 0) {
        delta -= violations * affinityPenalty;
        violatingChangeIndexes.add(index);
      }
    });
    return {
      partyId: party.id,
      delta: assertFinite(clamp(delta, -100, 100), `discretePolicies.party(${party.id}).delta`),
    };
  });

  const approvalRules = config.discretePolicies.approvalImpact;
  let approvalImmediateDelta = 0;
  for (const change of changes) {
    const scores = approvalScores(change, approvalRules);
    approvalImmediateDelta += scores.next - scores.previous;
  }
  approvalImmediateDelta -= violatingChangeIndexes.size * approvalRules.constraintViolationPenalty;
  approvalImmediateDelta = assertFinite(
    approvalImmediateDelta,
    "discretePolicies.approvalImmediateDelta",
  );

  return {
    state: next,
    resolved,
    taxChangeDelta,
    appliedLevers,
    blockedLevers,
    partyAffinityDeltas,
    approvalImmediateDelta,
  };
}
