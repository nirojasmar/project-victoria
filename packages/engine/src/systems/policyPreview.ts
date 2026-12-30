import { RAW_MACRO_REFORMS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { getDifficultyPreset } from "../config/difficulty";
import { assertFinite } from "../core/math";
import type { MonetaryPosture, PreviewDirection } from "../core/previewPolicy";
import {
  BUDGET_BLOCK_IDS,
  type BudgetBlockId,
  type DiscretePoliciesState,
  type DiscretePolicyLeverId,
  type DiscretePolicyPatch,
} from "../schema/discretePolicies";
import type { StructuralModifier } from "../schema/journal";
import {
  DEFAULT_ENACTED_LAWS,
  MacroReformLawSchema,
  type EnactedLaws,
  type MacroReformLaw,
  type Party,
} from "../schema/reforms";
import {
  RESOURCE_IDS,
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createDefaultResourceStateMap,
  type CountryResourcesState,
} from "../schema/resources";
import type { CountryRuntimeState, PolicyDecisions } from "../schema/simulationState";
import type { CountryId, WorldState } from "../schema/worldState";
import { stepDemographics } from "./demographics";
import {
  applyDiscretePolicyPatch,
  createInitialDiscretePolicies,
  resolveEffectivePolicies,
  type BlockedDiscretePolicyLever,
  type ResolvedEffectivePolicies,
} from "./discretePolicies";
import { stepEconomy } from "./economy";
import { type FiscalDifficultyOptions, stepFiscal } from "./fiscal";
import { stepInflation } from "./inflation";
import { stepInfrastructure } from "./infrastructure";
import { stepInvestmentClimate } from "./investment";
import { applyPolicies } from "./policies";
import {
  createDefaultResourceCatalogMap,
  stepResources,
} from "./resources";
import { computeSecurityEquilibrium } from "./security";
import { stepTrade } from "./trade";

/** Tasa real proyectada (`r_BC - π`) antes y después del cambio. */
export interface RealInterestRateDelta {
  current: number;
  projected: number;
  delta: number;
  stance: MonetaryPosture;
}

/** Reacción esperada de afinidad de un partido ante el paquete discreto. */
export interface PartyAffinityPreviewDelta {
  partyId: string;
  partyName: string;
  delta: number;
}

/** Previsión causal completa de un cambio discreto o reforma macro. */
export interface DiscretePolicyPreviewResult {
  /** Delta anualizado del saldo fiscal, en miles de millones USD. */
  fiscalBalanceBillionsUsd: number;
  realInterestRate: RealInterestRateDelta;
  inflationDirection: PreviewDirection;
  /** Delta a un año de la tasa de inflación (decimal, anual). */
  inflationAnnualDelta: number;
  /** Cambio del índice de clima de inversión en el próximo tick. */
  investmentClimateDelta: number;
  approvalImmediateDelta: number;
  securityEquilibriumDelta: number;
  megaprojectCapacityDelta: number;
  partyAffinityDeltas: PartyAffinityPreviewDelta[];
  blockedLevers: BlockedDiscretePolicyLever[];
  effectivePolicies: ResolvedEffectivePolicies;
  warnings: string[];
}

const LEVER_LABELS: Record<DiscretePolicyLeverId, string> = {
  taxLevel: "nivel de impuestos",
  monetaryStance: "postura monetaria",
  tradeStance: "postura comercial",
  infrastructure: "infraestructura",
  welfare: "bienestar",
  educationScience: "educación y ciencia",
  securityJustice: "seguridad y justicia",
  defense: "defensa",
};

const BUDGET_BLOCK_LABELS: Record<BudgetBlockId, string> = {
  infrastructure: "infraestructura",
  welfare: "bienestar",
  educationScience: "educación y ciencia",
  securityJustice: "seguridad y justicia",
  defense: "defensa",
};

const DIRECTION_EPSILON = 1e-12;
const NEUTRAL_REAL_RATE_BAND = 0.01;
const DEFAULT_RESOURCE_CATALOG = createDefaultResourceCatalogMap();

function fallbackResources(): CountryResourcesState {
  const endowments = {} as Record<(typeof RESOURCE_IDS)[number], number>;
  for (const id of RESOURCE_IDS) endowments[id] = 0;
  return {
    policies: createDefaultResourcePolicyMap(),
    endowments,
    states: createDefaultResourceStateMap(),
  };
}

function decideStance(realRate: number, neutralRealRate: number): MonetaryPosture {
  if (realRate > neutralRealRate + NEUTRAL_REAL_RATE_BAND) return "restrictive";
  if (realRate < neutralRealRate - NEUTRAL_REAL_RATE_BAND) return "accommodative";
  return "neutral";
}

function findMacroReformLaw(lawId: string): MacroReformLaw {
  const raw = RAW_MACRO_REFORMS.find((law) => law.id === lawId);
  if (!raw) {
    throw new RangeError(`previewDiscretePolicyImpact: ley macro inexistente "${lawId}"`);
  }
  return MacroReformLawSchema.parse(raw);
}

function withMacroReformModifier(
  country: CountryRuntimeState,
  previousLawId: string,
  law: MacroReformLaw,
): CountryRuntimeState {
  const previousModifierId = `macro_reform:${previousLawId}`;
  const nextModifierId = `macro_reform:${law.id}`;
  const modifier: StructuralModifier = {
    id: nextModifierId,
    name: law.name,
    description: law.description,
    severity: 1,
    effects: { ...law.effects },
    isRemovable: false,
  };
  return {
    ...country,
    structuralModifiers: [
      ...country.structuralModifiers.filter(
        (item) => item.id !== previousModifierId && item.id !== nextModifierId,
      ),
      modifier,
    ],
  };
}

function decisionsFromResolved(resolved: ResolvedEffectivePolicies): PolicyDecisions {
  return {
    taxRates: resolved.taxRates,
    centralBankRate: resolved.centralBankRate,
    budgetPctGdp: resolved.budgetPctGdp,
    avgTariffRate: resolved.avgTariffRate,
  };
}

interface PipelineOutcome {
  fiscalBalanceMonthly: number;
  inflationRate: number;
  inflationRateAfterYear: number;
  investmentClimate: number;
  securityEquilibrium: number;
}

function runPolicyTickPipeline(
  world: WorldState,
  countryId: CountryId,
  country: CountryRuntimeState,
  config: EngineConfig,
): PipelineOutcome {
  const difficulty =
    countryId === world.playerCountryId
      ? getDifficultyPreset(world.difficulty)
      : getDifficultyPreset("standard");
  const fiscalDifficultyOptions: FiscalDifficultyOptions = {
    fiscalToleranceBonus: -difficulty.riskPremiumDelta,
  };
  const trade = stepTrade(country, world.global, config);
  const resourcePrices = world.global.resourcePrices ?? createDefaultResourcePriceMap();
  const resources = world.resources?.[countryId] ?? fallbackResources();
  const resourceStep = stepResources(
    country,
    resources,
    resourcePrices,
    DEFAULT_RESOURCE_CATALOG,
    config,
  );
  const tariffRevenueMonthly =
    (country.trade.importsBillionsUsd / config.time.ticksPerYear) * country.trade.avgTariffRate;
  const fiscal = stepFiscal(
    country,
    world.global,
    {
      tariffRevenueMonthly,
      resourceSubsidiesPctGdp: resourceStep.totalSubsidyPctGdp,
    },
    config,
    fiscalDifficultyOptions,
  );

  const demographics = stepDemographics(country);
  const infrastructure = stepInfrastructure(demographics, config);
  const investment = stepInvestmentClimate(infrastructure.country, infrastructure, config);
  const economy = stepEconomy(
    investment.country,
    world.global,
    infrastructure,
    investment.metric,
    config,
    {},
    { sectorProductivityMultipliers: resourceStep.sectorProductivityMultipliers },
  );
  const inflationInputs = {
    monthlyGdpGrowth: economy.monthlyGdpGrowth,
    energyBottleneck: infrastructure.bottlenecks.energy,
    globalOilPriceIndex: world.global.globalOilPriceIndex,
    exchangeRateDelta: trade.exchangeRateDelta,
  };
  const inflation = stepInflation(country, inflationInputs, config);
  // Convergencia semanal pura durante un año con las mismas entradas del tick.
  let annualCountry = country;
  for (let week = 0; week < config.time.ticksPerYear; week += 1) {
    annualCountry = stepInflation(annualCountry, inflationInputs, config).country;
  }

  return {
    fiscalBalanceMonthly: fiscal.fiscalBalanceMetric.value,
    inflationRate: inflation.inflationMetric.value,
    inflationRateAfterYear: annualCountry.economy.inflationRate,
    investmentClimate: investment.metric.value,
    securityEquilibrium: computeSecurityEquilibrium(country, config),
  };
}

function readCountryPolicyContext(
  world: WorldState,
  country: CountryRuntimeState,
  countryId: CountryId,
): {
  discreteState: DiscretePoliciesState;
  enactedLaws: EnactedLaws;
  parties: readonly Party[];
} {
  const politics = world.politicsV2?.[countryId] ?? country.politicsV2;
  return {
    discreteState:
      world.discretePolicies?.[countryId] ??
      country.discretePolicies ??
      createInitialDiscretePolicies(),
    enactedLaws: politics?.enactedLaws ?? DEFAULT_ENACTED_LAWS,
    parties: politics?.parties ?? [],
  };
}

/**
 * Previsión pura del impacto de un patch discreto (y opcionalmente una reforma
 * macro) sobre un país. No avanza ticks ni muta `world` ni `proposedPatch`.
 */
export function previewDiscretePolicyImpact(
  world: WorldState,
  countryId: CountryId,
  proposedPatch: DiscretePolicyPatch,
  config: EngineConfig = ENGINE_CONFIG,
  proposedLawId?: string,
): DiscretePolicyPreviewResult {
  const current = world.countries[countryId];
  if (!current) {
    throw new RangeError(`previewDiscretePolicyImpact: país inexistente "${countryId}"`);
  }

  const { discreteState, enactedLaws, parties } = readCountryPolicyContext(
    world,
    current,
    countryId,
  );
  const proposedLaw = proposedLawId === undefined ? undefined : findMacroReformLaw(proposedLawId);
  const lawChanged =
    proposedLaw !== undefined && proposedLaw.id !== enactedLaws[proposedLaw.category];
  const projectedLaws: EnactedLaws =
    proposedLaw === undefined
      ? enactedLaws
      : { ...enactedLaws, [proposedLaw.category]: proposedLaw.id };

  const baseResolved = resolveEffectivePolicies(current, discreteState, enactedLaws, config);
  const patchResult = applyDiscretePolicyPatch(
    current,
    discreteState,
    proposedLawsForPatch(projectedLaws, proposedLaw),
    proposedPatch,
    { tick: world.tick, parties },
    config,
  );

  const baseApplied = applyPolicies(current, decisionsFromResolved(baseResolved)).country;
  const projectedApplied = applyPolicies(
    current,
    decisionsFromResolved(patchResult.resolved),
  ).country;
  const projectedCountry =
    proposedLaw !== undefined && lawChanged
      ? withMacroReformModifier(projectedApplied, enactedLaws[proposedLaw.category], proposedLaw)
      : projectedApplied;

  const baseOutcome = runPolicyTickPipeline(world, countryId, baseApplied, config);
  const projectedOutcome = runPolicyTickPipeline(world, countryId, projectedCountry, config);

  const annualize = (monthlyDelta: number, label: string) =>
    assertFinite(monthlyDelta * config.time.ticksPerYear, label);

  const fiscalBalanceBillionsUsd = annualize(
    projectedOutcome.fiscalBalanceMonthly - baseOutcome.fiscalBalanceMonthly,
    "previewDiscretePolicyImpact.fiscalBalanceBillionsUsd",
  );
  const inflationAnnualDelta = assertFinite(
    projectedOutcome.inflationRateAfterYear - baseOutcome.inflationRateAfterYear,
    "previewDiscretePolicyImpact.inflationAnnualDelta",
  );
  const inflationDirection: PreviewDirection =
    Math.abs(inflationAnnualDelta) <= DIRECTION_EPSILON
      ? "neutral"
      : inflationAnnualDelta > 0
        ? "up"
        : "down";

  const realCurrent = assertFinite(
    baseApplied.economy.centralBankRate - baseOutcome.inflationRate,
    "previewDiscretePolicyImpact.realInterestRate.current",
  );
  const realProjected = assertFinite(
    patchResult.resolved.centralBankRate - projectedOutcome.inflationRate,
    "previewDiscretePolicyImpact.realInterestRate.projected",
  );
  const realDelta = assertFinite(
    realProjected - realCurrent,
    "previewDiscretePolicyImpact.realInterestRate.delta",
  );

  const partyAffinityDeltas = patchResult.partyAffinityDeltas.map((entry) => {
    const party = parties.find((candidate) => candidate.id === entry.partyId);
    return {
      partyId: entry.partyId,
      partyName: party?.name ?? entry.partyId,
      delta: assertFinite(entry.delta, `previewDiscretePolicyImpact.partyAffinity.${entry.partyId}`),
    };
  });

  const warnings: string[] = [];
  for (const blocked of patchResult.blockedLevers) {
    if (blocked.reason === "independent_central_bank") {
      warnings.push(
        `Banco Central independiente: no se puede cambiar la ${LEVER_LABELS[blocked.lever]}; la tasa se fija automáticamente por regla de Taylor.`,
      );
    } else {
      const until = discreteState.cooldowns[blocked.lever];
      warnings.push(
        `La palanca de ${LEVER_LABELS[blocked.lever]} está en enfriamiento hasta la semana ${until}; el cambio se omitirá.`,
      );
    }
  }

  for (const party of parties) {
    if (!party.inGovernment) continue;
    for (const block of BUDGET_BLOCK_IDS) {
      const nextLevel = patchResult.state.budgetLevels[block];
      if (
        nextLevel !== discreteState.budgetLevels[block] &&
        nextLevel === "austerity" &&
        party.disallowedBudgetAusterity?.includes(block)
      ) {
        warnings.push(
          `El partido de gobierno «${party.name}» rechaza la austeridad en ${BUDGET_BLOCK_LABELS[block]}; habrá penalización de afinidad y aprobación.`,
        );
      }
    }
    if (patchResult.state.taxLevel !== discreteState.taxLevel) {
      if (party.disallowedTaxLevels?.includes(patchResult.state.taxLevel)) {
        warnings.push(
          `El partido de gobierno «${party.name}» rechaza el nivel tributario «${patchResult.state.taxLevel}»; habrá penalización de afinidad y aprobación.`,
        );
      }
    }
  }

  return {
    fiscalBalanceBillionsUsd,
    realInterestRate: {
      current: realCurrent,
      projected: realProjected,
      delta: realDelta,
      stance: decideStance(realProjected, config.ai.neutralRealRate),
    },
    inflationDirection,
    inflationAnnualDelta,
    investmentClimateDelta: assertFinite(
      projectedOutcome.investmentClimate - baseOutcome.investmentClimate,
      "previewDiscretePolicyImpact.investmentClimateDelta",
    ),
    approvalImmediateDelta: assertFinite(
      patchResult.approvalImmediateDelta,
      "previewDiscretePolicyImpact.approvalImmediateDelta",
    ),
    securityEquilibriumDelta: assertFinite(
      projectedOutcome.securityEquilibrium - baseOutcome.securityEquilibrium,
      "previewDiscretePolicyImpact.securityEquilibriumDelta",
    ),
    megaprojectCapacityDelta: assertFinite(
      patchResult.resolved.megaprojectCapacityFromInfra -
        baseResolved.megaprojectCapacityFromInfra,
      "previewDiscretePolicyImpact.megaprojectCapacityDelta",
    ),
    partyAffinityDeltas,
    blockedLevers: patchResult.blockedLevers,
    effectivePolicies: patchResult.resolved,
    warnings,
  };
}

/**
 * Si la reforma sustituye la ley monetaria por una que bloquea cambios, el
 * bloqueo debe evaluarse contra el marco ya reformado. Para el resto de leyes
 * el marco proyectado también resuelve tasas y modificadores coherentes.
 */
function proposedLawsForPatch(
  projectedLaws: EnactedLaws,
  proposedLaw: MacroReformLaw | undefined,
): EnactedLaws {
  if (proposedLaw === undefined) return projectedLaws;
  if (proposedLaw.locksMonetaryStance) {
    return { ...projectedLaws, monetary_institution: proposedLaw.id };
  }
  return projectedLaws;
}
