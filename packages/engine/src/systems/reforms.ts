import { RAW_MACRO_REFORMS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp, roundTo } from "../core/math";
import type { Rng } from "../core/rng";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import { CABINET_PORTFOLIO_IDS, type CabinetStateV2 } from "../schema/cabinet";
import type { BudgetBlockId, BudgetLevel } from "../schema/discretePolicies";
import type { InboxMessage } from "../schema/inbox";
import type { StructuralModifier, StructuralModifierEffects } from "../schema/journal";
import {
  MACRO_REFORM_CATEGORIES,
  MacroReformLawSchema,
  type ActiveReform,
  type ActiveReformConcession,
  type EnactedLaws,
  type IdeologyVector,
  type MacroReformCategory,
  type MacroReformLaw,
  type Party,
  type PoliticsV2State,
  type RegimeType,
} from "../schema/reforms";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Catálogo de Reformas Macro indexado por ID, validado e inyectable. */
export type MacroReformCatalog = Readonly<Record<string, MacroReformLaw>>;

/** Bandera narrativa lista para disparar la cadena de escándalo de reforma. */
export const REFORM_SCANDAL_FLAG = "macro_reform_corruption_scandal";

const EFFECT_KEYS: readonly (keyof StructuralModifierEffects)[] = [
  "investmentClimate",
  "gdpGrowthAnnual",
  "inflationAnnual",
  "securityIndex",
  "taxCollection",
  "stability",
  "transport",
];

const EFFECT_LABELS: Record<keyof StructuralModifierEffects, string> = {
  investmentClimate: "Clima de inversión",
  gdpGrowthAnnual: "Crecimiento anual del PIB",
  inflationAnnual: "Inflación anual",
  securityIndex: "Índice de seguridad",
  taxCollection: "Recaudación tributaria",
  stability: "Estabilidad social",
  transport: "Infraestructura de transporte",
};

/** Valida e indexa un catálogo de Reformas Macro por ID; rechaza duplicados. */
export function indexMacroReformCatalog(laws: readonly unknown[]): MacroReformCatalog {
  const catalog: Record<string, MacroReformLaw> = Object.create(null);
  for (const raw of laws) {
    const law = MacroReformLawSchema.parse(raw);
    if (Object.hasOwn(catalog, law.id)) {
      throw new RangeError(`Catálogo de Reformas Macro con ID duplicado: ${law.id}`);
    }
    catalog[law.id] = law;
  }
  return Object.freeze(catalog);
}

/** Catálogo por defecto a partir de `RAW_MACRO_REFORMS` validado con Zod. */
export function createDefaultMacroReformCatalog(): MacroReformCatalog {
  return indexMacroReformCatalog(RAW_MACRO_REFORMS);
}

const DEFAULT_MACRO_REFORM_CATALOG = createDefaultMacroReformCatalog();

function lookupLaw(catalog: MacroReformCatalog, lawId: string): MacroReformLaw | undefined {
  return Object.hasOwn(catalog, lawId) ? catalog[lawId] : undefined;
}

function copyConcession(concession: ActiveReformConcession): ActiveReformConcession {
  return { ...concession };
}

function copyActiveReform(reform: ActiveReform): ActiveReform {
  return {
    ...reform,
    concessions: reform.concessions.map(copyConcession),
  };
}

function copyParty(party: Party): Party {
  return {
    ...party,
    ideology: { ...party.ideology },
    ...(party.disallowedBudgetAusterity === undefined
      ? {}
      : { disallowedBudgetAusterity: [...party.disallowedBudgetAusterity] }),
    ...(party.disallowedTaxLevels === undefined
      ? {}
      : { disallowedTaxLevels: [...party.disallowedTaxLevels] }),
  };
}

function copyPoliticsV2(politics: PoliticsV2State): PoliticsV2State {
  return {
    ...politics,
    parties: politics.parties.map(copyParty),
    mandatePromises: politics.mandatePromises.map((promise) => ({ ...promise })),
    enactedLaws: { ...politics.enactedLaws },
    ...(politics.activeReform === undefined
      ? {}
      : { activeReform: copyActiveReform(politics.activeReform) }),
  };
}

function withoutActiveReform(politics: PoliticsV2State): PoliticsV2State {
  const { activeReform: _ignored, ...rest } = politics;
  return rest;
}

function copyStructuralModifier(modifier: StructuralModifier): StructuralModifier {
  return { ...modifier, effects: { ...modifier.effects } };
}

function copyCountry(country: CountryRuntimeState): CountryRuntimeState {
  return {
    ...country,
    politics: { ...country.politics },
    structuralModifiers: country.structuralModifiers.map(copyStructuralModifier),
  };
}

function assertTick(tick: number, label: string): number {
  const value = assertFinite(tick, label);
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} debe ser un entero no negativo`);
  }
  return value;
}

function phaseWeeksForRegime(
  baseWeeks: number,
  regimeType: RegimeType,
  minWeeks: number,
  maxWeeks: number,
  config: EngineConfig,
): number {
  const rules = config.reforms;
  const base = assertFinite(baseWeeks, "law.baseWeeks");
  if (regimeType === "autocracy") {
    const speed = assertFinite(
      rules.autocraticSpeedMultiplier,
      "reforms.autocraticSpeedMultiplier",
    );
    return Math.max(
      rules.autocraticMinPhaseWeeks,
      Math.round(base * speed),
    );
  }
  return Math.trunc(clamp(Math.round(base), minWeeks, maxWeeks));
}

function studyTargetWeeks(
  law: MacroReformLaw,
  regimeType: RegimeType,
  config: EngineConfig,
): number {
  return phaseWeeksForRegime(
    law.baseStudyWeeks,
    regimeType,
    config.reforms.democracyStudyMinWeeks,
    config.reforms.democracyStudyMaxWeeks,
    config,
  );
}

function debateTargetWeeks(
  law: MacroReformLaw,
  regimeType: RegimeType,
  config: EngineConfig,
): number {
  return phaseWeeksForRegime(
    law.baseDebateWeeks,
    regimeType,
    config.reforms.democracyDebateMinWeeks,
    config.reforms.democracyDebateMaxWeeks,
    config,
  );
}

function weightedIdeologicalDistance(
  a: IdeologyVector,
  b: IdeologyVector,
  config: EngineConfig,
): number {
  const economicWeight = assertFinite(
    config.reforms.ideologyEconomicWeight,
    "reforms.ideologyEconomicWeight",
  );
  const institutionalWeight = assertFinite(
    config.reforms.ideologyInstitutionalWeight,
    "reforms.ideologyInstitutionalWeight",
  );
  const totalWeight = economicWeight + institutionalWeight;
  const safeTotal = totalWeight > 0 ? totalWeight : 1;
  const distance =
    (Math.abs(assertFinite(a.economic, "ideology.economic") - assertFinite(b.economic, "law.ideologyTarget.economic")) * economicWeight +
      Math.abs(
        assertFinite(a.institutional, "ideology.institutional") -
          assertFinite(b.institutional, "law.ideologyTarget.institutional"),
      ) *
        institutionalWeight) /
    safeTotal;
  return assertFinite(distance, "reforms.weightedIdeologicalDistance");
}

function averageCabinetIdeology(cabinet?: CabinetStateV2): IdeologyVector | undefined {
  if (cabinet === undefined) return undefined;
  let count = 0;
  let economic = 0;
  let institutional = 0;
  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const slot = cabinet[portfolio];
    if (slot === undefined) continue;
    economic += assertFinite(slot.minister.ideology.economic, "cabinet.ideology.economic");
    institutional += assertFinite(
      slot.minister.ideology.institutional,
      "cabinet.ideology.institutional",
    );
    count += 1;
  }
  if (count === 0) return undefined;
  return { economic: economic / count, institutional: institutional / count };
}

function averageCabinetIntegrity(cabinet?: CabinetStateV2): number | undefined {
  if (cabinet === undefined) return undefined;
  let count = 0;
  let total = 0;
  for (const portfolio of CABINET_PORTFOLIO_IDS) {
    const slot = cabinet[portfolio];
    if (slot === undefined) continue;
    const rating = clamp(assertFinite(slot.minister.integrity, "cabinet.integrity"), 1, 5);
    total += ((rating - 1) / 4) * 100;
    count += 1;
  }
  if (count === 0) return undefined;
  return total / count;
}

function hasDigitalStatePlatform(country: CountryRuntimeState): boolean {
  return (
    country.regions?.some((region) =>
      region.megaprojects.some((project) => project.definitionId === "digital_state_platform"),
    ) ?? false
  );
}

// --- Proyección de voto ---

export interface PartyVoteProjection {
  partyId: string;
  partyName: string;
  seatShare: number;
  /** Apoyo estimado del partido en 0-100. */
  supportPct: number;
  /** Aporte del partido al apoyo total: `seatShare * supportPct / 100`. */
  votesInFavorShare: number;
  /** Drivers en español que explican exactamente `supportPct`. */
  drivers: Driver[];
  supportMetric: TrackedMetric;
}

export type MacroReformThresholdKind = "simple_majority" | "supermajority" | "autocratic_cohesion";

export interface MacroReformVoteProjection {
  regimeType: RegimeType;
  lawId: string;
  parties: PartyVoteProjection[];
  /** Share ponderado de escaños a favor, en [0, 1]. */
  votesInFavorShare: number;
  /** Umbral que debe superarse/alcanzarse según el régimen. */
  thresholdShare: number;
  requiresSupermajority: boolean;
  thresholdKind: MacroReformThresholdKind;
  /** Cohesión ponderada de facciones (equivalente a `votesInFavorShare` en autocracia). */
  cohesionShare: number;
  passes: boolean;
}

export interface MacroReformVoteOptions {
  cabinetV2?: CabinetStateV2;
  config?: EngineConfig;
}

function projectPartyVote(
  party: Party,
  law: MacroReformLaw,
  politicsV2: PoliticsV2State,
  approval: number,
  cabinetIdeology: IdeologyVector | undefined,
  config: EngineConfig,
): PartyVoteProjection {
  const rules = config.reforms;
  const affinityValue = assertFinite(party.affinity, `party(${party.id}).affinity`);
  const distance = weightedIdeologicalDistance(party.ideology, law.ideologyTarget, config);
  const ideologicalAffinity = clamp(1 - 2 * distance, -1, 1);
  const affinitySpan = rules.affinityNeutral > 0 ? rules.affinityNeutral : 50;
  const approvalSpan = rules.approvalNeutral > 0 ? rules.approvalNeutral : 50;
  const activeReform = politicsV2.activeReform;
  const supportBonus = assertFinite(
    activeReform?.supportBonus ?? 0,
    `activeReform(${law.id}).supportBonus`,
  );
  const targetedConcessions = (activeReform?.concessions ?? [])
    .filter((concession) => concession.partyId === party.id)
    .reduce((sum, concession) => sum + assertFinite(concession.voteBonus, "concession.voteBonus"), 0);

  const drivers: Driver[] = [
    {
      id: "party_base",
      label: "Apoyo base del partido",
      delta: assertFinite(rules.basePartySupportPct, "reforms.basePartySupportPct"),
    },
    {
      id: "ideology_alignment",
      label: "Alineamiento ideológico con la reforma",
      delta:
        ideologicalAffinity *
        assertFinite(rules.ideologyWeightPct, "reforms.ideologyWeightPct"),
    },
    {
      id: "party_affinity",
      label: "Afinidad del partido con el gobierno",
      delta:
        ((affinityValue - rules.affinityNeutral) / affinitySpan) *
        assertFinite(rules.affinityWeightPct, "reforms.affinityWeightPct"),
    },
    {
      id: "government_approval",
      label: "Aprobación del gobierno",
      delta:
        (approval - rules.approvalNeutral) *
        assertFinite(rules.approvalWeightPerPointPct, "reforms.approvalWeightPerPointPct"),
    },
  ];

  if (party.inGovernment) {
    drivers.push({
      id: "in_government",
      label: "Pertenencia al gobierno",
      delta: assertFinite(rules.coalitionBonusPct, "reforms.coalitionBonusPct"),
    });
  }

  if (cabinetIdeology !== undefined) {
    const cabinetDistance = weightedIdeologicalDistance(cabinetIdeology, law.ideologyTarget, config);
    const cabinetAffinity = clamp(1 - 2 * cabinetDistance, -1, 1);
    drivers.push({
      id: "cabinet_alignment",
      label: "Afinidad ideológica de ministros afines",
      delta:
        cabinetAffinity *
        assertFinite(rules.cabinetAlignmentWeightPct, "reforms.cabinetAlignmentWeightPct"),
    });
  }

  if (supportBonus !== 0) {
    drivers.push({
      id: "support_bonus",
      label: "Concesiones y sobornos acumulados",
      delta:
        supportBonus * assertFinite(rules.supportBonusWeightPct, "reforms.supportBonusWeightPct"),
    });
  }

  if (targetedConcessions !== 0) {
    drivers.push({
      id: "targeted_concessions",
      label: "Concesiones políticas dirigidas al partido",
      delta:
        targetedConcessions *
        assertFinite(rules.supportBonusWeightPct, "reforms.supportBonusWeightPct"),
    });
  }

  const supportMetric = createTrackedMetric(
    0,
    drivers,
    [rules.minSupportPct, rules.maxSupportPct] as const,
  );
  const seatShare = clamp(assertFinite(party.seatShare, `party(${party.id}).seatShare`), 0, 1);
  return {
    partyId: party.id,
    partyName: party.name,
    seatShare,
    supportPct: supportMetric.value,
    votesInFavorShare: seatShare * (supportMetric.value / 100),
    drivers: supportMetric.drivers,
    supportMetric,
  };
}

/**
 * Proyecta el resultado de la votación de una Reforma Macro.
 *
 * En `democracy`/`hybrid` cada partido aporta `seatShare * supportPct / 100` y
 * se exige mayoría simple estricta (`> 0.50`) o calificada (`> 0.60` tipada).
 * En `autocracy` se compara la cohesión ponderada de facciones contra
 * `ENGINE_CONFIG.reforms.autocraticCohesionThreshold`. Puro y determinista.
 */
export function projectMacroReformVote(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  law: MacroReformLaw,
  options: MacroReformVoteOptions = {},
): MacroReformVoteProjection {
  const config = options.config ?? ENGINE_CONFIG;
  const rules = config.reforms;
  const cabinet = options.cabinetV2 ?? country.cabinetV2;
  const cabinetIdeology = averageCabinetIdeology(cabinet);
  const approval = assertFinite(
    country.politics.governmentApproval,
    `country(${country.id}).politics.governmentApproval`,
  );

  const parties = politicsV2.parties.map((party) =>
    projectPartyVote(party, law, politicsV2, approval, cabinetIdeology, config),
  );
  const votesInFavorShare = assertFinite(
    parties.reduce((sum, party) => sum + party.votesInFavorShare, 0),
    "reforms.votesInFavorShare",
  );

  let thresholdShare: number;
  let thresholdKind: MacroReformThresholdKind;
  if (politicsV2.regimeType === "autocracy") {
    thresholdShare = assertFinite(
      rules.autocraticCohesionThreshold,
      "reforms.autocraticCohesionThreshold",
    );
    thresholdKind = "autocratic_cohesion";
  } else if (law.requiresSupermajority) {
    thresholdShare = assertFinite(
      rules.supermajorityThresholdShare,
      "reforms.supermajorityThresholdShare",
    );
    thresholdKind = "supermajority";
  } else {
    thresholdShare = assertFinite(rules.majorityThresholdShare, "reforms.majorityThresholdShare");
    thresholdKind = "simple_majority";
  }

  const passes =
    thresholdKind === "autocratic_cohesion"
      ? votesInFavorShare >= thresholdShare - 1e-9
      : votesInFavorShare > thresholdShare;

  return {
    regimeType: politicsV2.regimeType,
    lawId: law.id,
    parties,
    votesInFavorShare,
    thresholdShare,
    requiresSupermajority: law.requiresSupermajority,
    thresholdKind,
    cohesionShare: votesInFavorShare,
    passes,
  };
}

// --- Acciones del jugador / IA ---

export interface MacroReformActionResult {
  politicsV2: PoliticsV2State;
  applied: boolean;
  reason?: string;
  activeReform?: ActiveReform;
  concession?: ActiveReformConcession;
  fiscalCostBillionsUsd?: number;
  bribeScandalRiskIncrement?: number;
  approvalPenalty?: number;
}

function rejectedAction(
  politicsV2: PoliticsV2State,
  reason: string,
): MacroReformActionResult {
  return { politicsV2, applied: false, reason };
}

/** Inicia el trámite de una Reforma Macro (máximo 1 activa a la vez). */
export function startMacroReform(
  politicsV2: PoliticsV2State,
  lawId: string,
  tick: number,
  catalog: MacroReformCatalog = DEFAULT_MACRO_REFORM_CATALOG,
  config: EngineConfig = ENGINE_CONFIG,
): MacroReformActionResult {
  assertTick(tick, "reforms.startMacroReform.tick");
  const nextPolitics = copyPoliticsV2(politicsV2);
  if (politicsV2.activeReform !== undefined) {
    return rejectedAction(nextPolitics, "active_reform_exists");
  }
  const law = lookupLaw(catalog, lawId);
  if (law === undefined) {
    return rejectedAction(nextPolitics, "unknown_law");
  }
  if (politicsV2.enactedLaws[law.category] === law.id) {
    return rejectedAction(nextPolitics, "law_already_enacted");
  }
  const activeReform: ActiveReform = {
    lawId: law.id,
    category: law.category,
    phase: "study",
    weeksInPhase: 0,
    targetPhaseWeeks: studyTargetWeeks(law, politicsV2.regimeType, config),
    supportBonus: 0,
    concessions: [],
    bribeCount: 0,
    scandalRisk: 0,
  };
  nextPolitics.activeReform = activeReform;
  return { politicsV2: nextPolitics, applied: true, activeReform: copyActiveReform(activeReform) };
}

/** Ofrece una concesión política a un partido durante la fase de debate. */
export function offerReformConcession(
  politicsV2: PoliticsV2State,
  partyId: string,
  budgetBlock: BudgetBlockId,
  minBudgetLevel: BudgetLevel,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
): MacroReformActionResult {
  const safeTick = assertTick(tick, "reforms.offerReformConcession.tick");
  const nextPolitics = copyPoliticsV2(politicsV2);
  if (politicsV2.activeReform === undefined) {
    return rejectedAction(nextPolitics, "no_active_reform");
  }
  if (politicsV2.activeReform.phase !== "debate") {
    return rejectedAction(nextPolitics, "reform_not_in_debate");
  }
  const party = nextPolitics.parties.find((candidate) => candidate.id === partyId);
  if (party === undefined) {
    return rejectedAction(nextPolitics, "unknown_party");
  }
  if (
    politicsV2.activeReform.concessions.some(
      (concession) => concession.partyId === partyId && concession.budgetBlock === budgetBlock,
    )
  ) {
    return rejectedAction(nextPolitics, "concession_already_offered");
  }

  const voteBonus = assertFinite(
    config.reforms.concessionVoteBonus,
    "reforms.concessionVoteBonus",
  );
  const durationWeeks = assertFinite(
    config.reforms.concessionDurationWeeks,
    "reforms.concessionDurationWeeks",
  );
  const concession: ActiveReformConcession = {
    partyId,
    description: `Compromiso presupuestario: ${budgetBlock} en nivel ${minBudgetLevel} durante ${durationWeeks} semanas.`,
    voteBonus,
    budgetBlock,
    minBudgetLevel,
    expiresTick: safeTick + durationWeeks,
  };
  const activeReform = copyActiveReform(nextPolitics.activeReform ?? politicsV2.activeReform);
  activeReform.supportBonus = assertFinite(
    activeReform.supportBonus + voteBonus,
    `activeReform(${activeReform.lawId}).supportBonus`,
  );
  activeReform.concessions = [...activeReform.concessions, concession];
  nextPolitics.activeReform = activeReform;

  const affinityBonus = assertFinite(
    config.reforms.concessionAffinityBonus,
    "reforms.concessionAffinityBonus",
  );
  nextPolitics.parties = nextPolitics.parties.map((candidate) =>
    candidate.id === partyId
      ? { ...candidate, affinity: clamp(candidate.affinity + affinityBonus, 0, 100) }
      : candidate,
  );

  return {
    politicsV2: nextPolitics,
    applied: true,
    activeReform: copyActiveReform(activeReform),
    concession: copyConcession(concession),
  };
}

export interface MacroReformBribeOptions {
  hasDigitalStatePlatform?: boolean;
  /** Integridad media del gabinete en 0-100; sustituye a `cabinetV2` si se pasa. */
  cabinetIntegrity?: number;
}

/**
 * Incremento de riesgo de escándalo por un soborno, atenuado por integridad
 * alta del gabinete y por la Plataforma de Estado Digital.
 */
export function computeBribeScandalRiskIncrement(
  country: CountryRuntimeState,
  config: EngineConfig = ENGINE_CONFIG,
  options: MacroReformBribeOptions = {},
): number {
  const rules = config.reforms;
  const riskIncrement = assertFinite(
    rules.bribeScandalRiskIncrement,
    "reforms.bribeScandalRiskIncrement",
  );
  const neutral = assertFinite(
    rules.bribeCabinetIntegrityNeutral,
    "reforms.bribeCabinetIntegrityNeutral",
  );
  const integrity = clamp(
    assertFinite(
      options.cabinetIntegrity ??
        averageCabinetIntegrity(country.cabinetV2) ??
        neutral,
      "reforms.cabinetIntegrity",
    ),
    config.politics.minIndex,
    config.politics.maxIndex,
  );
  let integrityFactor = 1;
  if (integrity < neutral) {
    const lowSpan = neutral > 0 ? neutral : 1;
    integrityFactor =
      1 +
      ((neutral - integrity) / lowSpan) *
        assertFinite(rules.bribeLowIntegrityRiskMultiplier, "reforms.bribeLowIntegrityRiskMultiplier");
  } else if (integrity > neutral) {
    const highReduction = assertFinite(
      rules.bribeHighIntegrityRiskReduction,
      "reforms.bribeHighIntegrityRiskReduction",
    );
    const minMultiplier = assertFinite(
      rules.bribeMinIntegrityRiskMultiplier,
      "reforms.bribeMinIntegrityRiskMultiplier",
    );
    const highSpan = config.politics.maxIndex - neutral;
    const fraction = highSpan > 0 ? clamp((integrity - neutral) / highSpan, 0, 1) : 0;
    integrityFactor = Math.max(minMultiplier, 1 - fraction * highReduction);
  }

  const digital = options.hasDigitalStatePlatform ?? hasDigitalStatePlatform(country);
  const digitalReduction = digital
    ? clamp(
        assertFinite(
          rules.digitalStatePlatformScandalRiskReduction,
          "reforms.digitalStatePlatformScandalRiskReduction",
        ),
        0,
        1,
      )
    : 0;

  return assertFinite(riskIncrement * integrityFactor * (1 - digitalReduction), "reforms.bribeRisk");
}

/** Soborna la votación durante el debate: cuesta fondos fiscales y suma riesgo de escándalo. */
export function bribeForReform(
  politicsV2: PoliticsV2State,
  country: CountryRuntimeState,
  tick: number,
  config: EngineConfig = ENGINE_CONFIG,
  options: MacroReformBribeOptions = {},
): MacroReformActionResult {
  assertTick(tick, "reforms.bribeForReform.tick");
  const nextPolitics = copyPoliticsV2(politicsV2);
  if (politicsV2.activeReform === undefined) {
    return rejectedAction(nextPolitics, "no_active_reform");
  }
  if (politicsV2.activeReform.phase !== "debate") {
    return rejectedAction(nextPolitics, "reform_not_in_debate");
  }
  const maxBribes = assertFinite(config.reforms.maxBribesPerReform, "reforms.maxBribesPerReform");
  if (politicsV2.activeReform.bribeCount >= maxBribes) {
    return rejectedAction(nextPolitics, "max_bribes_reached");
  }

  const activeReform = copyActiveReform(nextPolitics.activeReform ?? politicsV2.activeReform);
  const supportBonus = assertFinite(config.reforms.bribeSupportBonus, "reforms.bribeSupportBonus");
  activeReform.supportBonus = assertFinite(
    activeReform.supportBonus + supportBonus,
    `activeReform(${activeReform.lawId}).supportBonus`,
  );
  activeReform.bribeCount += 1;
  const riskIncrement = computeBribeScandalRiskIncrement(country, config, options);
  activeReform.scandalRisk = clamp(
    assertFinite(activeReform.scandalRisk, "reforms.scandalRisk") + riskIncrement,
    0,
    1,
  );
  nextPolitics.activeReform = activeReform;

  const gdp = assertFinite(
    country.economy.gdpBillionsUsd,
    `country(${country.id}).economy.gdpBillionsUsd`,
  );
  const cost = roundTo(
    Math.max(
      assertFinite(config.reforms.bribeMinCostBillionsUsd, "reforms.bribeMinCostBillionsUsd"),
      Math.max(0, gdp) *
        assertFinite(config.reforms.bribeCostGdpShare, "reforms.bribeCostGdpShare"),
    ),
    6,
  );

  return {
    politicsV2: nextPolitics,
    applied: true,
    activeReform: copyActiveReform(activeReform),
    fiscalCostBillionsUsd: cost,
    bribeScandalRiskIncrement: riskIncrement,
  };
}

/** Retira la reforma en trámite; devuelve la penalización de aprobación a aplicar. */
export function withdrawMacroReform(
  politicsV2: PoliticsV2State,
  config: EngineConfig = ENGINE_CONFIG,
): MacroReformActionResult {
  const nextPolitics = copyPoliticsV2(politicsV2);
  if (politicsV2.activeReform === undefined) {
    return rejectedAction(nextPolitics, "no_active_reform");
  }
  return {
    politicsV2: withoutActiveReform(nextPolitics),
    applied: true,
    approvalPenalty: assertFinite(
      config.reforms.withdrawApprovalPenalty,
      "reforms.withdrawApprovalPenalty",
    ),
  };
}

// --- Avance semanal ---

export interface MacroReformScandal {
  flag: string;
  message: InboxMessage;
  approvalMetric: TrackedMetric;
  stabilityMetric: TrackedMetric;
}

export interface MacroReformStepOptions {
  catalog?: MacroReformCatalog;
  cabinetV2?: CabinetStateV2;
  config?: EngineConfig;
  hasDigitalStatePlatform?: boolean;
  date?: string;
}

export type MacroReformStepStatus = "idle" | "in_progress" | "promulgated" | "rejected";

export interface MacroReformStepResult {
  country: CountryRuntimeState;
  politicsV2: PoliticsV2State;
  activeReform?: ActiveReform;
  status: MacroReformStepStatus;
  vote?: MacroReformVoteProjection;
  scandalTriggered: boolean;
  scandal?: MacroReformScandal;
  message?: InboxMessage;
  enactedLaw?: MacroReformLaw;
  immediateEffects?: StructuralModifierEffects;
  autocraticDriftDelta?: number;
  appliedEffectsMetric?: TrackedMetric;
  approvalMetric?: TrackedMetric;
  stabilityMetric?: TrackedMetric;
}

function buildAppliedEffectsMetric(law: MacroReformLaw): TrackedMetric {
  const drivers: Driver[] = [];
  for (const key of EFFECT_KEYS) {
    const value = law.effects[key];
    if (value === undefined) continue;
    drivers.push({
      id: `effect:${key}`,
      label: EFFECT_LABELS[key],
      delta: assertFinite(value, `law(${law.id}).effects.${key}`),
    });
  }
  return createTrackedMetric(0, drivers);
}

function replaceMacroReformModifier(
  modifiers: readonly StructuralModifier[],
  previousLawId: string,
  law: MacroReformLaw,
): StructuralModifier[] {
  const previousModifierId = `macro_reform:${previousLawId}`;
  const nextModifierId = `macro_reform:${law.id}`;
  const next = modifiers
    .filter(
      (modifier) => modifier.id !== previousModifierId && modifier.id !== nextModifierId,
    )
    .map(copyStructuralModifier);
  next.push({
    id: nextModifierId,
    name: law.name,
    description: law.description,
    severity: 1,
    effects: { ...law.effects },
    isRemovable: false,
  });
  return next;
}

function evaluateDebateScandal(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  activeReform: ActiveReform,
  law: MacroReformLaw,
  tick: number,
  rng: Rng,
  options: MacroReformStepOptions,
  config: EngineConfig,
): {
  country: CountryRuntimeState;
  politicsV2: PoliticsV2State;
  activeReform: ActiveReform;
  scandal?: MacroReformScandal;
} {
  const risk = assertFinite(activeReform.scandalRisk, "reforms.scandalRisk");
  if (risk <= 0) {
    return { country, politicsV2, activeReform };
  }
  const digital =
    options.hasDigitalStatePlatform === true ||
    (options.hasDigitalStatePlatform === undefined && hasDigitalStatePlatform(country));
  const digitalReduction = digital
    ? clamp(
        assertFinite(
          config.reforms.digitalStatePlatformScandalRiskReduction,
          "reforms.digitalStatePlatformScandalRiskReduction",
        ),
        0,
        1,
      )
    : 0;
  const probability = clamp(
    risk *
      (1 - digitalReduction) *
      assertFinite(
        config.reforms.scandalWeeklyProbabilityScale,
        "reforms.scandalWeeklyProbabilityScale",
      ),
    0,
    1,
  );
  const roll = assertFinite(rng.next(), "stepMacroReform.rng.next()");
  if (roll >= probability) {
    return { country, politicsV2, activeReform };
  }

  const approvalPenalty = assertFinite(
    config.reforms.scandalApprovalPenalty,
    "reforms.scandalApprovalPenalty",
  );
  const stabilityPenalty = assertFinite(
    config.reforms.scandalStabilityPenalty,
    "reforms.scandalStabilityPenalty",
  );
  const approvalMetric = createTrackedMetric(
    assertFinite(
      country.politics.governmentApproval,
      `country(${country.id}).politics.governmentApproval`,
    ),
    [
      {
        id: REFORM_SCANDAL_FLAG,
        label: "Escándalo de corrupción en Reforma Macro",
        delta: -approvalPenalty,
      },
    ],
    [config.politics.minIndex, config.politics.maxIndex] as const,
  );
  const stabilityMetric = createTrackedMetric(
    assertFinite(
      country.politics.socialStability,
      `country(${country.id}).politics.socialStability`,
    ),
    [
      {
        id: `${REFORM_SCANDAL_FLAG}_stability`,
        label: "Escándalo de corrupción en Reforma Macro",
        delta: -stabilityPenalty,
      },
    ],
    [config.politics.minIndex, config.politics.maxIndex] as const,
  );
  const nextCountry: CountryRuntimeState = {
    ...country,
    politics: {
      ...country.politics,
      governmentApproval: approvalMetric.value,
      socialStability: stabilityMetric.value,
    },
  };
  const affinityPenalty = assertFinite(
    config.reforms.scandalPartyAffinityPenalty,
    "reforms.scandalPartyAffinityPenalty",
  );
  const nextPolitics: PoliticsV2State = {
    ...politicsV2,
    recentScandals: politicsV2.recentScandals + 1,
    parties: politicsV2.parties.map((party) => ({
      ...copyParty(party),
      affinity: clamp(party.affinity - affinityPenalty, 0, 100),
    })),
  };
  const nextActive = copyActiveReform(activeReform);
  nextActive.scandalRisk = clamp(
    assertFinite(config.reforms.scandalRiskAfterEruption, "reforms.scandalRiskAfterEruption"),
    0,
    1,
  );
  const message: InboxMessage = {
    id: `${REFORM_SCANDAL_FLAG}:${law.id}:${tick}`,
    tick,
    date: options.date ?? "Sesión legislativa",
    category: "crisis",
    sender: "interior_seguridad",
    title: "Escándalo de corrupción en Reforma Macro",
    body: `Una investigación revela fondos reservados usados para asegurar votos a la reforma "${law.name}". El gobierno pierde ${approvalPenalty} puntos de aprobación y la estabilidad cae ${stabilityPenalty} puntos.`,
    severity: "critical",
    read: false,
  };
  return {
    country: nextCountry,
    politicsV2: nextPolitics,
    activeReform: nextActive,
    scandal: {
      flag: REFORM_SCANDAL_FLAG,
      message,
      approvalMetric,
      stabilityMetric,
    },
  };
}

/**
 * Avanza una semana la tramitación de la Reforma Macro activa.
 *
 * `study` → `debate` → `vote`. En `debate` se evalúa semanalmente el riesgo
 * de escándalo con el `rng` inyectado si `scandalRisk > 0`. En `vote` se
 * proyecta la votación: si se aprueba se actualizan `enactedLaws`, la deriva
 * autocrática y los modificadores estructurales; si se rechaza se aplica la
 * penalización de aprobación. Función pura e inmutable.
 */
export function stepMacroReform(
  country: CountryRuntimeState,
  politicsV2: PoliticsV2State,
  tick: number,
  rng: Rng,
  options: MacroReformStepOptions = {},
): MacroReformStepResult {
  const safeTick = assertTick(tick, "stepMacroReform.tick");
  const config = options.config ?? ENGINE_CONFIG;
  const catalog = options.catalog ?? DEFAULT_MACRO_REFORM_CATALOG;
  let nextCountry = copyCountry(country);
  let nextPolitics = copyPoliticsV2(politicsV2);

  if (nextPolitics.activeReform === undefined) {
    return {
      country: nextCountry,
      politicsV2: nextPolitics,
      status: "idle",
      scandalTriggered: false,
    };
  }

  let activeReform = copyActiveReform(nextPolitics.activeReform);
  const law = lookupLaw(catalog, activeReform.lawId);
  if (law === undefined) {
    throw new RangeError(`Reforma Macro desconocida en activeReform: ${activeReform.lawId}`);
  }
  if (law.category !== activeReform.category) {
    throw new RangeError(
      `La categoría de la reforma "${activeReform.category}" no coincide con la ley "${law.category}"`,
    );
  }

  if (activeReform.phase === "study") {
    const weeksAfter = activeReform.weeksInPhase + 1;
    if (weeksAfter < activeReform.targetPhaseWeeks) {
      activeReform.weeksInPhase = weeksAfter;
      nextPolitics.activeReform = activeReform;
      return {
        country: nextCountry,
        politicsV2: nextPolitics,
        activeReform: copyActiveReform(activeReform),
        status: "in_progress",
        scandalTriggered: false,
      };
    }
    activeReform.phase = "debate";
    activeReform.weeksInPhase = 0;
    activeReform.targetPhaseWeeks = debateTargetWeeks(law, politicsV2.regimeType, config);
    nextPolitics.activeReform = activeReform;
    return {
      country: nextCountry,
      politicsV2: nextPolitics,
      activeReform: copyActiveReform(activeReform),
      status: "in_progress",
      scandalTriggered: false,
    };
  }

  if (activeReform.phase === "debate") {
    const scandalResult = evaluateDebateScandal(
      nextCountry,
      nextPolitics,
      activeReform,
      law,
      safeTick,
      rng,
      options,
      config,
    );
    nextCountry = scandalResult.country;
    nextPolitics = scandalResult.politicsV2;
    activeReform = scandalResult.activeReform;
    const scandal = scandalResult.scandal;
    const weeksAfter = activeReform.weeksInPhase + 1;
    if (weeksAfter < activeReform.targetPhaseWeeks) {
      activeReform.weeksInPhase = weeksAfter;
      nextPolitics.activeReform = activeReform;
      return {
        country: nextCountry,
        politicsV2: nextPolitics,
        activeReform: copyActiveReform(activeReform),
        status: "in_progress",
        scandalTriggered: scandal !== undefined,
        ...(scandal === undefined ? {} : { scandal, message: scandal.message }),
      };
    }
    activeReform.phase = "vote";
    activeReform.weeksInPhase = 0;
    activeReform.targetPhaseWeeks = Math.max(1, Math.trunc(config.reforms.votePhaseWeeks));
    nextPolitics.activeReform = activeReform;
    return {
      country: nextCountry,
      politicsV2: nextPolitics,
      activeReform: copyActiveReform(activeReform),
      status: "in_progress",
      scandalTriggered: scandal !== undefined,
      ...(scandal === undefined ? {} : { scandal, message: scandal.message }),
    };
  }

  // phase === "vote"
  const vote = projectMacroReformVote(nextCountry, nextPolitics, law, {
    ...(options.cabinetV2 === undefined ? {} : { cabinetV2: options.cabinetV2 }),
    config,
  });
  nextPolitics = withoutActiveReform(nextPolitics);

  if (!vote.passes) {
    const penalty = assertFinite(
      config.reforms.rejectionApprovalPenalty,
      "reforms.rejectionApprovalPenalty",
    );
    const approvalMetric = createTrackedMetric(
      assertFinite(
        nextCountry.politics.governmentApproval,
        `country(${nextCountry.id}).politics.governmentApproval`,
      ),
      [
        {
          id: "reform_rejected",
          label: "Rechazo de la Reforma Macro",
          delta: -penalty,
        },
      ],
      [config.politics.minIndex, config.politics.maxIndex] as const,
    );
    nextCountry = {
      ...nextCountry,
      politics: { ...nextCountry.politics, governmentApproval: approvalMetric.value },
    };
    const message: InboxMessage = {
      id: `reform_rejected:${law.id}:${safeTick}`,
      tick: safeTick,
      date: options.date ?? "Sesión legislativa",
      category: "news",
      sender: "interior_seguridad",
      title: "Reforma Macro rechazada",
      body: `La reforma "${law.name}" no alcanzó el umbral de votación (${(vote.votesInFavorShare * 100).toFixed(1)}% frente a ${(vote.thresholdShare * 100).toFixed(1)}%). La aprobación del gobierno cae ${penalty} puntos.`,
      severity: "warning",
      read: false,
    };
    return {
      country: nextCountry,
      politicsV2: nextPolitics,
      status: "rejected",
      vote,
      scandalTriggered: false,
      message,
      approvalMetric,
    };
  }

  const previousLawId = politicsV2.enactedLaws[law.category];
  nextPolitics.enactedLaws = { ...nextPolitics.enactedLaws, [law.category]: law.id };
  const autocraticDriftDelta = assertFinite(
    law.autocraticDriftDelta,
    `law(${law.id}).autocraticDriftDelta`,
  );
  nextPolitics.autocraticDrift = clamp(
    assertFinite(politicsV2.autocraticDrift, "politicsV2.autocraticDrift") + autocraticDriftDelta,
    0,
    100,
  );
  nextCountry = {
    ...nextCountry,
    structuralModifiers: replaceMacroReformModifier(
      nextCountry.structuralModifiers,
      previousLawId,
      law,
    ),
  };

  let approvalMetric: TrackedMetric | undefined;
  let stabilityMetric: TrackedMetric | undefined;
  if (politicsV2.regimeType === "autocracy") {
    const stabilityPenalty = assertFinite(
      config.reforms.autocraticDecreeStabilityPenalty,
      "reforms.autocraticDecreeStabilityPenalty",
    );
    const approvalPenalty = assertFinite(
      config.reforms.autocraticDecreeApprovalPenalty,
      "reforms.autocraticDecreeApprovalPenalty",
    );
    stabilityMetric = createTrackedMetric(
      assertFinite(
        nextCountry.politics.socialStability,
        `country(${nextCountry.id}).politics.socialStability`,
      ),
      [
        {
          id: "autocratic_decree_wear",
          label: "Desgaste de estabilidad por decreto",
          delta: -stabilityPenalty,
        },
      ],
      [config.politics.minIndex, config.politics.maxIndex] as const,
    );
    approvalMetric = createTrackedMetric(
      assertFinite(
        nextCountry.politics.governmentApproval,
        `country(${nextCountry.id}).politics.governmentApproval`,
      ),
      [
        {
          id: "autocratic_decree_wear",
          label: "Desgaste de aprobación por decreto",
          delta: -approvalPenalty,
        },
      ],
      [config.politics.minIndex, config.politics.maxIndex] as const,
    );
    nextCountry = {
      ...nextCountry,
      politics: {
        ...nextCountry.politics,
        socialStability: stabilityMetric.value,
        governmentApproval: approvalMetric.value,
      },
    };
  }

  const appliedEffectsMetric = buildAppliedEffectsMetric(law);
  const immediateEffects: StructuralModifierEffects = { ...law.effects };
  const message: InboxMessage = {
    id: `reform_enacted:${law.id}:${safeTick}`,
    tick: safeTick,
    date: options.date ?? "Sesión legislativa",
    category: "news",
    sender: "interior_seguridad",
    title: "Reforma Macro promulgada",
    body: `La reforma "${law.name}" fue aprobada con ${(vote.votesInFavorShare * 100).toFixed(1)}% de apoyo y queda vigente en la categoría ${law.category}.`,
    severity: "info",
    read: false,
  };

  return {
    country: nextCountry,
    politicsV2: nextPolitics,
    status: "promulgated",
    vote,
    scandalTriggered: false,
    message,
    enactedLaw: law,
    immediateEffects,
    autocraticDriftDelta,
    appliedEffectsMetric,
    ...(approvalMetric === undefined ? {} : { approvalMetric }),
    ...(stabilityMetric === undefined ? {} : { stabilityMetric }),
  };
}

// --- Resumen de leyes vigentes ---

export interface EnactedLawsSummary {
  /** Efectos agregados de las 6 leyes vigentes (suma de `StructuralModifierEffects`). */
  effects: StructuralModifierEffects;
  locksMonetaryStance: boolean;
  unlocksNuclearMegaprojects: boolean;
  privateDevSpeedMultiplier: number;
  megaprojectCostMultiplier: number;
  laws: MacroReformLaw[];
}

/**
 * Agrega los efectos de las 6 leyes vigentes. Los multiplicadores de desarrollo
 * privado y coste de megaproyectos provienen de la ley de `market_framework`
 * (coherente con `regions.ts` y `megaprojects.ts`).
 */
export function computeEnactedLawsSummary(
  enactedLaws: EnactedLaws,
  catalog: MacroReformCatalog = DEFAULT_MACRO_REFORM_CATALOG,
): EnactedLawsSummary {
  const laws: MacroReformLaw[] = [];
  const effects: StructuralModifierEffects = {};
  const totals: Record<keyof StructuralModifierEffects, number> = {
    investmentClimate: 0,
    gdpGrowthAnnual: 0,
    inflationAnnual: 0,
    securityIndex: 0,
    taxCollection: 0,
    stability: 0,
    transport: 0,
  };
  const present: Record<keyof StructuralModifierEffects, boolean> = {
    investmentClimate: false,
    gdpGrowthAnnual: false,
    inflationAnnual: false,
    securityIndex: false,
    taxCollection: false,
    stability: false,
    transport: false,
  };
  let locksMonetaryStance = false;
  let unlocksNuclearMegaprojects = false;

  for (const category of MACRO_REFORM_CATEGORIES) {
    const lawId = enactedLaws[category as MacroReformCategory];
    const law =
      lookupLaw(catalog, lawId) ?? lookupLaw(DEFAULT_MACRO_REFORM_CATALOG, lawId);
    if (law === undefined) {
      throw new RangeError(`Ley vigente desconocida en enactedLaws.${category}: ${lawId}`);
    }
    laws.push(law);
    locksMonetaryStance = locksMonetaryStance || law.locksMonetaryStance;
    unlocksNuclearMegaprojects = unlocksNuclearMegaprojects || law.unlocksNuclearMegaprojects;
    for (const key of EFFECT_KEYS) {
      const value = law.effects[key];
      if (value === undefined) continue;
      present[key] = true;
      totals[key] += assertFinite(value, `law(${law.id}).effects.${key}`);
    }
  }
  for (const key of EFFECT_KEYS) {
    if (present[key]) effects[key] = totals[key];
  }

  const marketLaw = laws.find((law) => law.category === "market_framework");
  return {
    effects,
    locksMonetaryStance,
    unlocksNuclearMegaprojects,
    privateDevSpeedMultiplier: marketLaw?.privateDevSpeedMultiplier ?? 1,
    megaprojectCostMultiplier: marketLaw?.megaprojectCostMultiplier ?? 1,
    laws,
  };
}
