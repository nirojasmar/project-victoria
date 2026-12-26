import { z } from "zod";
import { RAW_MINISTERS_POOL } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { historyDate } from "../core/history";
import { assertFinite, clamp, roundTo } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import {
  CabinetStateSchema,
  MINISTRY_IDS,
  MinisterSchema,
  type CabinetState,
  type Minister,
  type MinisterMandate,
  type MinistryId,
} from "../schema/cabinet";
import { InboxMessageSchema, type InboxMessage } from "../schema/inbox";
import {
  RESOURCE_IDS,
  ResourcePolicyMapSchema,
  createDefaultResourcePolicyMap,
  type CountryResourcesState,
  type ResourceId,
  type ResourcePolicy,
  type ResourcePolicyMap,
} from "../schema/resources";
import type { CountryRuntimeState, PolicyDecisions } from "../schema/simulationState";
import type { WorldState } from "../schema/worldState";
import { POLICY_LIMITS, applyPolicies } from "./policies";

export type CabinetLever =
  | "fiscal.taxRates.income"
  | "fiscal.taxRates.corporate"
  | "fiscal.taxRates.consumption"
  | "economy.centralBankRate"
  | "trade.avgTariffRate"
  | "resources.policies"
  | "fiscal.budgetPctGdp.infrastructure"
  | "fiscal.budgetPctGdp.education"
  | "fiscal.budgetPctGdp.healthAndSocial"
  | "fiscal.budgetPctGdp.researchAndDev"
  | "fiscal.budgetPctGdp.defense"
  | "fiscal.budgetPctGdp.adminAndJustice";

export type CabinetMandateId =
  | "austerity"
  | "balanced_budget"
  | "growth_stimulus"
  | "anti_inflation"
  | "balanced_monetary"
  | "pro_growth"
  | "free_trade"
  | "industrial_promotion"
  | "strategic_protection"
  | "infrastructure_push"
  | "social_welfare"
  | "balanced_social"
  | "security_priority"
  | "defense_deterrence"
  | "civic_order";

export interface CabinetMandateDefinition {
  id: CabinetMandateId;
  ministry: MinistryId;
  title: string;
  description: string;
  levers: readonly CabinetLever[];
}

const FINANCE_LEVERS: readonly CabinetLever[] = [
  "fiscal.taxRates.income",
  "fiscal.taxRates.corporate",
  "fiscal.taxRates.consumption",
];
const MONETARY_LEVERS: readonly CabinetLever[] = ["economy.centralBankRate"];
const TRADE_LEVERS: readonly CabinetLever[] = ["trade.avgTariffRate", "resources.policies"];
const SOCIAL_LEVERS: readonly CabinetLever[] = [
  "fiscal.budgetPctGdp.infrastructure",
  "fiscal.budgetPctGdp.education",
  "fiscal.budgetPctGdp.healthAndSocial",
  "fiscal.budgetPctGdp.researchAndDev",
];
const SECURITY_LEVERS: readonly CabinetLever[] = [
  "fiscal.budgetPctGdp.defense",
  "fiscal.budgetPctGdp.adminAndJustice",
];

/** Catálogo data-driven de mandatos: tres opciones por cartera con palancas acotadas. */
export const CABINET_MANDATES = {
  finance: [
    {
      id: "austerity",
      ministry: "finance",
      title: "Austeridad fiscal",
      description:
        "Consolida déficit y deuda subiendo el impuesto al consumo o a la renta; solo usa tasas impositivas.",
      levers: FINANCE_LEVERS,
    },
    {
      id: "balanced_budget",
      ministry: "finance",
      title: "Presupuesto equilibrado",
      description:
        "Ajusta las tasas impositivas hacia el equilibrio fiscal y recorta el corporativo si hay superávit y deuda baja.",
      levers: FINANCE_LEVERS,
    },
    {
      id: "growth_stimulus",
      ministry: "finance",
      title: "Estímulo al crecimiento",
      description:
        "Recorta el impuesto corporativo o a la renta cuando el crecimiento se debilita o el desempleo es alto.",
      levers: FINANCE_LEVERS,
    },
  ],
  central_bank: [
    {
      id: "anti_inflation",
      ministry: "central_bank",
      title: "Estabilidad de precios",
      description:
        "Sube la tasa de política monetaria con fuerza cuando la inflación supera la meta; solo usa la tasa del banco central.",
      levers: MONETARY_LEVERS,
    },
    {
      id: "balanced_monetary",
      ministry: "central_bank",
      title: "Política monetaria equilibrada",
      description:
        "Conduce la tasa de política monetaria con una regla de Taylor moderada que pondera inflación y desempleo.",
      levers: MONETARY_LEVERS,
    },
    {
      id: "pro_growth",
      ministry: "central_bank",
      title: "Impulso al crecimiento",
      description:
        "Prioriza bajar la tasa de política monetaria cuando hay holgura y desempleo alto, sin descuidar la inflación.",
      levers: MONETARY_LEVERS,
    },
  ],
  industry_trade: [
    {
      id: "free_trade",
      ministry: "industry_trade",
      title: "Libre comercio",
      description:
        "Reduce el arancel medio y retira aranceles, subsidios y restricciones a los recursos; solo usa comercio y políticas de recursos.",
      levers: TRADE_LEVERS,
    },
    {
      id: "industrial_promotion",
      ministry: "industry_trade",
      title: "Promoción industrial",
      description:
        "Lleva el arancel medio a un nivel moderado y promueve con subsidios y postura regulatoria los recursos industriales.",
      levers: TRADE_LEVERS,
    },
    {
      id: "strategic_protection",
      ministry: "industry_trade",
      title: "Protección estratégica",
      description:
        "Eleva el arancel medio y protege con aranceles y subsidios los recursos estratégicos de seguridad y consumo.",
      levers: TRADE_LEVERS,
    },
  ],
  infra_social: [
    {
      id: "infrastructure_push",
      ministry: "infra_social",
      title: "Impulso de infraestructura",
      description:
        "Aumenta el gasto en infraestructura e investigación cuando los índices físicos están rezagados; solo usa gasto social e infraestructura.",
      levers: SOCIAL_LEVERS,
    },
    {
      id: "social_welfare",
      ministry: "infra_social",
      title: "Bienestar social",
      description:
        "Refuerza educación y salud cuando cae la estabilidad social o el gasto social está bajo; solo usa gasto social e infraestructura.",
      levers: SOCIAL_LEVERS,
    },
    {
      id: "balanced_social",
      ministry: "infra_social",
      title: "Equilibrio social",
      description:
        "Cierra gradualmente la mayor brecha de gasto entre infraestructura, educación, salud e investigación.",
      levers: SOCIAL_LEVERS,
    },
  ],
  security_defense: [
    {
      id: "security_priority",
      ministry: "security_defense",
      title: "Prioridad de seguridad",
      description:
        "Refuerza defensa y administración de justicia cuando la seguridad es baja o hay conflicto interno.",
      levers: SECURITY_LEVERS,
    },
    {
      id: "defense_deterrence",
      ministry: "security_defense",
      title: "Disuasión defensiva",
      description:
        "Concentra el refuerzo presupuestario en defensa ante amenazas a la seguridad o conflicto interno.",
      levers: SECURITY_LEVERS,
    },
    {
      id: "civic_order",
      ministry: "security_defense",
      title: "Orden cívico",
      description:
        "Concentra el refuerzo presupuestario en administración y justicia cuando la seguridad es baja o hay conflicto interno.",
      levers: SECURITY_LEVERS,
    },
  ],
} as const satisfies Record<MinistryId, readonly CabinetMandateDefinition[]>;

export const CABINET_MANDATE_CATALOG = CABINET_MANDATES;

export const DEFAULT_MANDATE_BY_MINISTRY = {
  finance: "balanced_budget",
  central_bank: "balanced_monetary",
  industry_trade: "industrial_promotion",
  infra_social: "balanced_social",
  security_defense: "defense_deterrence",
} as const satisfies Record<MinistryId, CabinetMandateId>;

export const MINISTRY_LABELS: Readonly<Record<MinistryId, string>> = {
  finance: "Hacienda",
  central_bank: "Banco Central",
  industry_trade: "Industria y Comercio",
  infra_social: "Infraestructura y Asuntos Sociales",
  security_defense: "Seguridad y Defensa",
};

export function isMinistryId(value: unknown): value is MinistryId {
  return typeof value === "string" && (MINISTRY_IDS as readonly string[]).includes(value);
}

export function getMandatesForMinistry(
  ministry: MinistryId,
): readonly CabinetMandateDefinition[] {
  return CABINET_MANDATES[ministry];
}

export function findMandateDefinition(
  ministry: MinistryId,
  mandate: string,
): CabinetMandateDefinition | undefined {
  const definitions: readonly CabinetMandateDefinition[] = CABINET_MANDATES[ministry];
  return definitions.find((definition) => definition.id === mandate);
}

export function isValidMandateForMinistry(ministry: MinistryId, mandate: string): boolean {
  return findMandateDefinition(ministry, mandate) !== undefined;
}

export type CabinetAction =
  | { type: "appoint_minister"; ministry: MinistryId; ministerId: string }
  | { type: "set_mandate"; ministry: MinistryId; mandate: string }
  | { type: "set_delegated"; ministry: MinistryId; delegated: boolean };

/** Valida la forma externa de una acción de gabinete antes de avanzar el tick. */
export function isCabinetAction(value: unknown): value is CabinetAction {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  if (!isMinistryId(candidate.ministry)) return false;
  switch (candidate.type) {
    case "appoint_minister":
      return typeof candidate.ministerId === "string" && candidate.ministerId.length > 0;
    case "set_mandate":
      return typeof candidate.mandate === "string" && candidate.mandate.length > 0;
    case "set_delegated":
      return typeof candidate.delegated === "boolean";
    default:
      return false;
  }
}

export interface CabinetActionOptions {
  pool?: readonly Minister[];
}

export interface CabinetActionResult {
  cabinet: CabinetState;
  applied: boolean;
  reason?: string;
}

export function createDefaultMinistersPool(pool: unknown = RAW_MINISTERS_POOL): Minister[] {
  return z.array(MinisterSchema).parse(pool);
}

export function createDefaultCabinetFromPool(pool: unknown = RAW_MINISTERS_POOL): CabinetState {
  const ministers = createDefaultMinistersPool(pool);
  const cabinet: Record<string, MinisterMandate> = {};
  for (const ministry of MINISTRY_IDS) {
    const minister = ministers.find((candidate) => candidate.ministry === ministry);
    if (!minister) continue;
    cabinet[ministry] = {
      minister,
      mandate: DEFAULT_MANDATE_BY_MINISTRY[ministry],
      delegated: false,
      lastActionTick: -1,
    };
  }
  return CabinetStateSchema.parse(cabinet);
}

function rejectAction(cabinet: CabinetState, reason: string): CabinetActionResult {
  return { cabinet, applied: false, reason };
}

/** Aplica una acción discreta de gabinete sobre una copia, validando cartera, ministro y mandato. */
export function applyCabinetAction(
  cabinet: CabinetState,
  action: CabinetAction,
  options: CabinetActionOptions = {},
): CabinetActionResult {
  const raw = action as unknown as Record<string, unknown>;
  const rawMinistry = raw.ministry;
  if (!isMinistryId(rawMinistry)) {
    return rejectAction(cabinet, `Cartera inválida: ${String(rawMinistry)}`);
  }
  const ministry = rawMinistry;

  if (raw.type === "appoint_minister") {
    const ministerId = raw.ministerId;
    if (typeof ministerId !== "string" || ministerId.length === 0) {
      return rejectAction(cabinet, "Falta el ID del ministro a designar");
    }
    const parsedPool = z
      .array(MinisterSchema)
      .safeParse(options.pool ?? RAW_MINISTERS_POOL);
    if (!parsedPool.success) {
      return rejectAction(cabinet, "El pool de ministros no es válido");
    }
    const candidate = parsedPool.data.find((minister) => minister.id === ministerId);
    if (!candidate) {
      return rejectAction(cabinet, `Ministro no encontrado en el pool: ${ministerId}`);
    }
    if (candidate.ministry !== ministry) {
      return rejectAction(
        cabinet,
        `El ministro ${candidate.id} pertenece a ${candidate.ministry}, no a ${ministry}`,
      );
    }
    const existing = cabinet[ministry];
    const nextSlot: MinisterMandate = existing
      ? { ...existing, minister: candidate }
      : {
          minister: candidate,
          mandate: DEFAULT_MANDATE_BY_MINISTRY[ministry],
          delegated: false,
          lastActionTick: -1,
        };
    const next = { ...cabinet, [ministry]: nextSlot };
    const parsed = CabinetStateSchema.safeParse(next);
    if (!parsed.success) {
      return rejectAction(cabinet, "El estado de gabinete resultante no es válido");
    }
    return { cabinet: parsed.data, applied: true };
  }

  if (raw.type === "set_mandate") {
    const mandate = raw.mandate;
    if (typeof mandate !== "string" || !isValidMandateForMinistry(ministry, mandate)) {
      return rejectAction(cabinet, `Mandato inválido para ${ministry}: ${String(mandate)}`);
    }
    const existing = cabinet[ministry];
    if (!existing) {
      return rejectAction(cabinet, `La cartera ${ministry} está vacante`);
    }
    const next = { ...cabinet, [ministry]: { ...existing, mandate } };
    const parsed = CabinetStateSchema.safeParse(next);
    if (!parsed.success) {
      return rejectAction(cabinet, "El estado de gabinete resultante no es válido");
    }
    return { cabinet: parsed.data, applied: true };
  }

  if (raw.type === "set_delegated") {
    const delegated = raw.delegated;
    if (typeof delegated !== "boolean") {
      return rejectAction(cabinet, "El valor de delegación debe ser booleano");
    }
    const existing = cabinet[ministry];
    if (!existing) {
      return rejectAction(cabinet, `La cartera ${ministry} está vacante`);
    }
    const next = { ...cabinet, [ministry]: { ...existing, delegated } };
    const parsed = CabinetStateSchema.safeParse(next);
    if (!parsed.success) {
      return rejectAction(cabinet, "El estado de gabinete resultante no es válido");
    }
    return { cabinet: parsed.data, applied: true };
  }

  return rejectAction(cabinet, "Acción de gabinete inválida");
}

export interface CabinetIdeologyPassives {
  economic: TrackedMetric;
  institutional: TrackedMetric;
}

export interface CabinetPassives {
  averageIntegrity: TrackedMetric;
  averageCompetence: TrackedMetric;
  ideology: CabinetIdeologyPassives;
}

export function computeCabinetPassives(
  cabinet: CabinetState,
  config: EngineConfig = ENGINE_CONFIG,
): CabinetPassives {
  const passives = config.cabinet.passives;
  const indexRange = [config.politics.minIndex, config.politics.maxIndex] as const;
  const ideologyRange = [passives.ideologyMin, passives.ideologyMax] as const;
  const present: Array<{ ministry: MinistryId; mandate: MinisterMandate }> = [];
  for (const ministry of MINISTRY_IDS) {
    const slot = cabinet[ministry];
    if (slot) present.push({ ministry, mandate: slot });
  }

  const count = present.length;
  const integrityDrivers: Driver[] = [];
  const competenceDrivers: Driver[] = [];
  const economicDrivers: Driver[] = [];
  const institutionalDrivers: Driver[] = [];

  if (count > 0) {
    for (const { ministry, mandate } of present) {
      const minister = mandate.minister;
      const label = `${minister.name} (${MINISTRY_LABELS[ministry]})`;
      assertFinite(minister.integrity, `cabinetPassives(${minister.id}.integrity)`);
      assertFinite(minister.competence, `cabinetPassives(${minister.id}.competence)`);
      assertFinite(minister.ideology.economic, `cabinetPassives(${minister.id}.ideology.economic)`);
      assertFinite(
        minister.ideology.institutional,
        `cabinetPassives(${minister.id}.ideology.institutional)`,
      );
      integrityDrivers.push({
        id: `integrity:${minister.id}`,
        label,
        delta: (minister.integrity - passives.neutralIntegrity) / count,
      });
      competenceDrivers.push({
        id: `competence:${minister.id}`,
        label,
        delta: (minister.competence - passives.neutralCompetence) / count,
      });
      economicDrivers.push({
        id: `ideology_economic:${minister.id}`,
        label,
        delta: (minister.ideology.economic - passives.neutralIdeology) / count,
      });
      institutionalDrivers.push({
        id: `ideology_institutional:${minister.id}`,
        label,
        delta: (minister.ideology.institutional - passives.neutralIdeology) / count,
      });
    }
  }

  return {
    averageIntegrity: createTrackedMetric(
      passives.neutralIntegrity,
      integrityDrivers,
      indexRange,
    ),
    averageCompetence: createTrackedMetric(
      passives.neutralCompetence,
      competenceDrivers,
      indexRange,
    ),
    ideology: {
      economic: createTrackedMetric(
        passives.neutralIdeology,
        economicDrivers,
        ideologyRange,
      ),
      institutional: createTrackedMetric(
        passives.neutralIdeology,
        institutionalDrivers,
        ideologyRange,
      ),
    },
  };
}

export interface CabinetMinisterAction {
  ministry: MinistryId;
  ministerId: string;
  ministerName: string;
  mandate: string;
  emergency: boolean;
  decisions: PolicyDecisions;
  resourcePolicies?: ResourcePolicyMap;
  memoId: string;
}

export interface CabinetStepResult {
  cabinet: CabinetState;
  country: CountryRuntimeState;
  decisions: PolicyDecisions;
  resourcePolicies?: ResourcePolicyMap;
  resources?: CountryResourcesState;
  messages: InboxMessage[];
  actions: CabinetMinisterAction[];
  cabinetPassives: CabinetPassives;
}

type TaxRateKey = keyof CountryRuntimeState["fiscal"]["taxRates"];
type BudgetKey = keyof CountryRuntimeState["fiscal"]["budgetPctGdp"];

const BUDGET_KEYS: readonly BudgetKey[] = [
  "infrastructure",
  "education",
  "healthAndSocial",
  "researchAndDev",
  "defense",
  "adminAndJustice",
];

const TAX_CANDIDATES: readonly TaxRateKey[] = ["income", "corporate", "consumption"];

interface MandateProposal {
  decisions: PolicyDecisions;
  resourcePolicies?: ResourcePolicyMap;
}

function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

function annualDeficitShare(country: CountryRuntimeState, ticksPerYear: number): number | null {
  const balance = finiteOrNull(country.lastFiscalBalanceBillions);
  const gdp = finiteOrNull(country.economy.gdpBillionsUsd);
  if (balance === null || gdp === null || gdp <= 0) return null;
  const share = (-balance * ticksPerYear) / gdp;
  return Number.isFinite(share) ? share : null;
}

function competenceFactor(minister: Minister, config: EngineConfig): number {
  const competence = clamp(
    Number.isFinite(minister.competence) ? minister.competence : config.cabinet.competence.min,
    config.cabinet.competence.min,
    config.cabinet.competence.max,
  );
  const span = config.cabinet.competence.max - config.cabinet.competence.min;
  if (span <= 0) return config.cabinet.competence.minFactor;
  const normalized = (competence - config.cabinet.competence.min) / span;
  return assertFinite(
    config.cabinet.competence.minFactor + config.cabinet.competence.factorSpan * normalized,
    "cabinet(competenceFactor)",
  );
}

function scaledStep(baseStep: number, factor: number, config: EngineConfig): number {
  const step = assertFinite(baseStep * factor, "cabinet(scaledStep)");
  return roundTo(step, config.cabinet.roundingDecimals);
}

function sumBudgetSafe(budget: CountryRuntimeState["fiscal"]["budgetPctGdp"]): number | null {
  let total = 0;
  for (const key of BUDGET_KEYS) {
    const value = finiteOrNull(budget[key]);
    if (value === null) return null;
    total += value;
  }
  return Number.isFinite(total) ? total : null;
}

function weightedInfrastructure(country: CountryRuntimeState, config: EngineConfig): number | null {
  const infra = country.infrastructure;
  const energy = finiteOrNull(infra.energy);
  const transport = finiteOrNull(infra.transport);
  const telecom = finiteOrNull(infra.telecom);
  if (energy === null || transport === null || telecom === null) return null;
  const weights = config.cabinet.social.infraWeights;
  const weighted =
    energy * weights.energy + transport * weights.transport + telecom * weights.telecom;
  return Number.isFinite(weighted) ? weighted : null;
}

function isEmergency(
  ministry: MinistryId,
  country: CountryRuntimeState,
  world: WorldState,
  countryId: string,
  config: EngineConfig,
): boolean {
  const emergencies = config.cabinet.emergencies;
  if (ministry === "finance") {
    const deficit = annualDeficitShare(country, config.time.ticksPerYear);
    return deficit !== null && deficit > emergencies.deficitToGdpThreshold;
  }
  if (ministry === "central_bank") {
    const inflation = finiteOrNull(country.economy.inflationRate);
    return inflation !== null && inflation > emergencies.inflationThreshold;
  }
  if (ministry === "industry_trade") {
    const resources = world.resources?.[countryId];
    if (!resources) return false;
    for (const resourceId of RESOURCE_IDS) {
      const shortage = finiteOrNull(resources.states[resourceId].inputShortage);
      if (shortage !== null && shortage >= emergencies.resourceShortageThreshold) return true;
    }
    return false;
  }
  if (ministry === "infra_social") {
    const stability = finiteOrNull(country.politics.socialStability);
    return stability !== null && stability <= emergencies.socialStabilityThreshold;
  }
  const securityIndex = finiteOrNull(country.security.securityIndex);
  const conflict = finiteOrNull(country.security.internalConflictSeverity);
  return (
    (securityIndex !== null && securityIndex <= emergencies.securityIndexThreshold) ||
    (conflict !== null && conflict >= emergencies.internalConflictThreshold)
  );
}

function buildMonetaryProposal(
  mandate: string,
  country: CountryRuntimeState,
  factor: number,
  config: EngineConfig,
): MandateProposal {
  const index = finiteOrNull(country.economy.inflationRate);
  const unemployment = finiteOrNull(country.economy.unemploymentRate);
  const current = finiteOrNull(country.economy.centralBankRate);
  if (index === null || unemployment === null || current === null) return { decisions: {} };

  const monetary = config.cabinet.monetary;
  let inflationWeight: number;
  let unemploymentWeight: number;
  let baseStep: number;
  if (mandate === "anti_inflation") {
    inflationWeight = monetary.antiInflationInflationWeight;
    unemploymentWeight = monetary.antiInflationUnemploymentWeight;
    baseStep = monetary.antiInflationStep;
  } else if (mandate === "balanced_monetary") {
    inflationWeight = monetary.balancedInflationWeight;
    unemploymentWeight = monetary.balancedUnemploymentWeight;
    baseStep = monetary.balancedStep;
  } else if (mandate === "pro_growth") {
    inflationWeight = monetary.proGrowthInflationWeight;
    unemploymentWeight = monetary.proGrowthUnemploymentWeight;
    baseStep = monetary.proGrowthStep;
  } else {
    return { decisions: {} };
  }

  const inflationGap = index - monetary.inflationTarget;
  const unemploymentGap = Math.max(0, unemployment - monetary.neutralUnemploymentRate);
  const rawTarget =
    monetary.neutralRealRate +
    index +
    inflationWeight * inflationGap -
    unemploymentWeight * unemploymentGap;
  if (!Number.isFinite(rawTarget)) return { decisions: {} };

  const target = clamp(
    rawTarget,
    POLICY_LIMITS.centralBankRateMin,
    POLICY_LIMITS.centralBankRateMax,
  );
  const maxStep = scaledStep(baseStep, factor, config);
  const next = clamp(
    roundTo(
      current + clamp(target - current, -maxStep, maxStep),
      config.cabinet.roundingDecimals,
    ),
    POLICY_LIMITS.centralBankRateMin,
    POLICY_LIMITS.centralBankRateMax,
  );
  if (Math.abs(next - current) <= config.cabinet.changeEpsilon) return { decisions: {} };
  return { decisions: { centralBankRate: assertFinite(next, "cabinet(centralBankRate)") } };
}

function taxPreferenceCandidates(country: CountryRuntimeState, config: EngineConfig): TaxRateKey[] {
  const informality = finiteOrNull(country.economy.informalityRate);
  const highInformality =
    informality !== null && informality > config.cabinet.finance.informalityThreshold;
  const preferred: TaxRateKey = highInformality ? "consumption" : "income";
  return [preferred, ...TAX_CANDIDATES.filter((key) => key !== preferred)];
}

function raiseSelectedTax(
  country: CountryRuntimeState,
  candidates: readonly TaxRateKey[],
  step: number,
  ceiling: number,
  config: EngineConfig,
): Partial<Record<TaxRateKey, number>> | undefined {
  const effectiveCeiling = Math.min(ceiling, POLICY_LIMITS.taxRateMax);
  for (const key of candidates) {
    const current = finiteOrNull(country.fiscal.taxRates[key]);
    if (current === null) continue;
    if (current >= effectiveCeiling - config.cabinet.changeEpsilon) continue;
    const next = clamp(
      roundTo(
        Math.min(effectiveCeiling, current + step),
        config.cabinet.roundingDecimals,
      ),
      POLICY_LIMITS.taxRateMin,
      POLICY_LIMITS.taxRateMax,
    );
    if (next - current > config.cabinet.changeEpsilon) {
      return { [key]: assertFinite(next, `cabinet(taxRates.${key})`) };
    }
  }
  return undefined;
}

function cutSelectedTax(
  country: CountryRuntimeState,
  candidates: readonly TaxRateKey[],
  step: number,
  floors: Partial<Record<TaxRateKey, number>>,
  config: EngineConfig,
): Partial<Record<TaxRateKey, number>> | undefined {
  for (const key of candidates) {
    const current = finiteOrNull(country.fiscal.taxRates[key]);
    if (current === null) continue;
    const rawFloor = floors[key] ?? POLICY_LIMITS.taxRateMin;
    const floor = clamp(rawFloor, POLICY_LIMITS.taxRateMin, POLICY_LIMITS.taxRateMax);
    if (current <= floor + config.cabinet.changeEpsilon) continue;
    const next = clamp(
      roundTo(
        Math.max(floor, current - step),
        config.cabinet.roundingDecimals,
      ),
      POLICY_LIMITS.taxRateMin,
      POLICY_LIMITS.taxRateMax,
    );
    if (current - next > config.cabinet.changeEpsilon) {
      return { [key]: assertFinite(next, `cabinet(taxRates.${key})`) };
    }
  }
  return undefined;
}

function buildFinanceProposal(
  mandate: string,
  country: CountryRuntimeState,
  factor: number,
  config: EngineConfig,
): MandateProposal {
  const finance = config.cabinet.finance;
  const deficit = annualDeficitShare(country, config.time.ticksPerYear);
  if (deficit === null) return { decisions: {} };
  const debt = finiteOrNull(country.fiscal.debtToGdpRatio);
  const candidates = taxPreferenceCandidates(country, config);
  let taxRates: Partial<Record<TaxRateKey, number>> | undefined;

  if (mandate === "austerity") {
    const triggered =
      deficit > finance.targetDeficitShare ||
      (debt !== null && debt > finance.austerityDebtTrigger);
    if (triggered) {
      taxRates = raiseSelectedTax(
        country,
        candidates,
        scaledStep(finance.austerityTaxStep, factor, config),
        finance.maxTaxRate,
        config,
      );
    }
  } else if (mandate === "balanced_budget") {
    if (deficit > finance.targetDeficitShare) {
      taxRates = raiseSelectedTax(
        country,
        candidates,
        scaledStep(finance.balancedTaxStep, factor, config),
        finance.maxTaxRate,
        config,
      );
    } else if (
      deficit < 0 &&
      debt !== null &&
      debt < finance.balancedDebtCutThreshold
    ) {
      taxRates = cutSelectedTax(
        country,
        ["corporate", "income"],
        scaledStep(finance.balancedTaxCutStep, factor, config),
        { corporate: finance.minCorporateTaxRate, income: finance.minIncomeTaxRate },
        config,
      );
    }
  } else if (mandate === "growth_stimulus") {
    const growth = finiteOrNull(country.lastMonthlyGdpGrowth);
    const unemployment = finiteOrNull(country.economy.unemploymentRate);
    const weakGrowth = growth !== null && growth < finance.growthStimulusGrowthThreshold;
    const highUnemployment =
      unemployment !== null && unemployment > finance.growthStimulusUnemploymentThreshold;
    if (weakGrowth || highUnemployment) {
      taxRates = cutSelectedTax(
        country,
        ["corporate", "income"],
        scaledStep(finance.growthStimulusStep, factor, config),
        { corporate: finance.minCorporateTaxRate, income: finance.minIncomeTaxRate },
        config,
      );
    }
  }

  if (!taxRates) return { decisions: {} };
  return { decisions: { taxRates } };
}

function clonePolicyMap(map: ResourcePolicyMap): ResourcePolicyMap {
  const next: ResourcePolicyMap = { ...map };
  for (const resourceId of RESOURCE_IDS) {
    const policy = finiteOrNull(map[resourceId].subsidyPctGdp);
    const tariff = finiteOrNull(map[resourceId].tariffRate);
    if (policy === null || tariff === null) continue;
    next[resourceId] = { ...map[resourceId] };
  }
  return next;
}

function policyMapEquals(a: ResourcePolicyMap, b: ResourcePolicyMap): boolean {
  for (const resourceId of RESOURCE_IDS) {
    const pa = a[resourceId];
    const pb = b[resourceId];
    if (
      pa.subsidyPctGdp !== pb.subsidyPctGdp ||
      pa.regulatoryStance !== pb.regulatoryStance ||
      pa.tariffRate !== pb.tariffRate
    ) {
      return false;
    }
  }
  return true;
}

function buildTradeProposal(
  mandate: string,
  country: CountryRuntimeState,
  basePolicies: ResourcePolicyMap,
  factor: number,
  config: EngineConfig,
): MandateProposal {
  const trade = config.cabinet.trade;
  const decisions: PolicyDecisions = {};
  const currentTariff = finiteOrNull(country.trade.avgTariffRate);
  const policies = clonePolicyMap(basePolicies);

  if (currentTariff !== null) {
    let nextTariff: number = currentTariff;
    let target: number | null = null;
    let baseStep = 0;
    if (mandate === "free_trade") {
      target = trade.freeTradeTargetTariff;
      baseStep = trade.freeTradeStep;
    } else if (mandate === "industrial_promotion") {
      target = trade.industrialTargetTariff;
      baseStep = trade.industrialStep;
    } else if (mandate === "strategic_protection") {
      target = trade.protectionTargetTariff;
      baseStep = trade.protectionStep;
    }
    if (target !== null && baseStep > 0) {
      const step = scaledStep(baseStep, factor, config);
      const boundedTarget = clamp(target, POLICY_LIMITS.tariffRateMin, POLICY_LIMITS.tariffRateMax);
      if (mandate === "free_trade") {
        nextTariff =
          currentTariff > boundedTarget
            ? Math.max(boundedTarget, currentTariff - step)
            : currentTariff;
      } else if (currentTariff < boundedTarget) {
        nextTariff = Math.min(boundedTarget, currentTariff + step);
      }
      nextTariff = clamp(
        roundTo(nextTariff, config.cabinet.roundingDecimals),
        POLICY_LIMITS.tariffRateMin,
        POLICY_LIMITS.tariffRateMax,
      );
      if (Math.abs(nextTariff - currentTariff) > config.cabinet.changeEpsilon) {
        decisions.avgTariffRate = assertFinite(nextTariff, "cabinet(avgTariffRate)");
      } else {
        nextTariff = currentTariff;
      }
    }
  }

  const decimals = config.cabinet.roundingDecimals;
  const eps = config.cabinet.changeEpsilon;
  const tariffStep = scaledStep(trade.resourceTariffStep, factor, config);
  const subsidyStep = scaledStep(trade.resourceSubsidyStep, factor, config);
  const subsidyCutStep = scaledStep(trade.resourceSubsidyCutStep, factor, config);

  const applyResourceChange = (
    resourceId: ResourceId,
    change: (
      current: ResourcePolicyMap[ResourceId],
    ) => ResourcePolicyMap[ResourceId] | null,
  ): void => {
    const current = policies[resourceId];
    if (
      finiteOrNull(current.subsidyPctGdp) === null ||
      finiteOrNull(current.tariffRate) === null
    ) {
      return;
    }
    const changed = change(current);
    if (!changed) return;
    if (
      finiteOrNull(changed.subsidyPctGdp) === null ||
      finiteOrNull(changed.tariffRate) === null
    ) {
      return;
    }
    policies[resourceId] = {
      subsidyPctGdp: clamp(changed.subsidyPctGdp, 0, 1),
      regulatoryStance: changed.regulatoryStance,
      tariffRate: clamp(changed.tariffRate, 0, 1),
    };
  };

  if (mandate === "free_trade") {
    for (const resourceId of RESOURCE_IDS) {
      applyResourceChange(resourceId, (current) => {
        const nextTariffRate = clamp(
          roundTo(Math.max(0, current.tariffRate - tariffStep), decimals),
          0,
          1,
        );
        const nextSubsidy = clamp(
          roundTo(Math.max(0, current.subsidyPctGdp - subsidyCutStep), decimals),
          0,
          1,
        );
        const nextStance = "neutral" as const;
        if (
          nextTariffRate === current.tariffRate &&
          nextSubsidy === current.subsidyPctGdp &&
          nextStance === current.regulatoryStance
        ) {
          return null;
        }
        return {
          subsidyPctGdp: nextSubsidy,
          regulatoryStance: nextStance,
          tariffRate: nextTariffRate,
        };
      });
    }
  } else if (mandate === "industrial_promotion") {
    const industrialIds = new Set<ResourceId>(trade.industrialResources);
    for (const resourceId of RESOURCE_IDS) {
      if (!industrialIds.has(resourceId)) continue;
      applyResourceChange(resourceId, (current) => {
        const nextSubsidy = clamp(
          roundTo(
            Math.max(
              current.subsidyPctGdp,
              Math.min(trade.maxResourceSubsidy, current.subsidyPctGdp + subsidyStep),
            ),
            decimals,
          ),
          0,
          1,
        );
        const nextStance = "promote" as const;
        if (
          Math.abs(nextSubsidy - current.subsidyPctGdp) <= eps &&
          nextStance === current.regulatoryStance
        ) {
          return null;
        }
        return {
          subsidyPctGdp: nextSubsidy,
          regulatoryStance: nextStance,
          tariffRate: current.tariffRate,
        };
      });
    }
  } else if (mandate === "strategic_protection") {
    const strategicIds = new Set<ResourceId>(trade.strategicResources);
    for (const resourceId of RESOURCE_IDS) {
      if (!strategicIds.has(resourceId)) continue;
      applyResourceChange(resourceId, (current) => {
        const nextTariffRate = clamp(
          roundTo(
            Math.max(
              current.tariffRate,
              Math.min(trade.maxResourceTariff, current.tariffRate + tariffStep),
            ),
            decimals,
          ),
          0,
          1,
        );
        const nextSubsidy = clamp(
          roundTo(
            Math.max(
              current.subsidyPctGdp,
              Math.min(trade.maxResourceSubsidy, current.subsidyPctGdp + subsidyStep),
            ),
            decimals,
          ),
          0,
          1,
        );
        const nextStance = "promote" as const;
        if (
          Math.abs(nextTariffRate - current.tariffRate) <= eps &&
          Math.abs(nextSubsidy - current.subsidyPctGdp) <= eps &&
          nextStance === current.regulatoryStance
        ) {
          return null;
        }
        return {
          subsidyPctGdp: nextSubsidy,
          regulatoryStance: nextStance,
          tariffRate: nextTariffRate,
        };
      });
    }
  } else {
    return { decisions: {} };
  }

  let resourcePolicies: ResourcePolicyMap | undefined;
  if (!policyMapEquals(policies, basePolicies)) {
    const parsedPolicies = ResourcePolicyMapSchema.safeParse(policies);
    if (parsedPolicies.success) resourcePolicies = parsedPolicies.data;
  }
  if (decisions.avgTariffRate === undefined && !resourcePolicies) {
    return { decisions: {} };
  }
  return resourcePolicies
    ? { decisions, resourcePolicies }
    : { decisions };
}

interface BudgetIncrement {
  key: BudgetKey;
  increment: number;
}

function buildBudgetIncrementDecision(
  budget: CountryRuntimeState["fiscal"]["budgetPctGdp"],
  entries: readonly BudgetIncrement[],
  maxTotalShare: number,
  config: EngineConfig,
): Partial<Record<BudgetKey, number>> | undefined {
  const maxTotal = Math.min(maxTotalShare, POLICY_LIMITS.budgetTotalMax);
  const total = sumBudgetSafe(budget);
  if (total === null) return undefined;
  if (total < POLICY_LIMITS.budgetTotalMin || total > maxTotal) return undefined;
  const decimals = config.cabinet.roundingDecimals;
  const eps = config.cabinet.changeEpsilon;
  const factor = 10 ** decimals;
  const downTo = (value: number): number =>
    Number.isFinite(value) && value > 0 ? Math.floor(value * factor + 1e-12) / factor : 0;
  // Reserva un módulo mínimo para que el redondeo nunca fuerce a applyPolicies a escalar todo el gasto.
  let available = Math.max(0, maxTotal - total - 1 / factor);
  const decision: Partial<Record<BudgetKey, number>> = {};
  let changed = false;

  for (const entry of entries) {
    if (available <= eps) break;
    const current = finiteOrNull(budget[entry.key]);
    if (current === null) continue;
    const desired = downTo(entry.increment);
    if (desired <= eps) continue;
    const allowed = downTo(Math.min(desired, available));
    if (allowed <= eps) continue;
    const next = current + allowed;
    if (!Number.isFinite(next) || next > POLICY_LIMITS.budgetTotalMax) continue;
    if (next - current <= eps) continue;
    decision[entry.key] = assertFinite(
      roundTo(next, decimals),
      `cabinet(budgetPctGdp.${entry.key})`,
    );
    available -= allowed;
    changed = true;
  }
  return changed ? decision : undefined;
}

function buildSocialProposal(
  mandate: string,
  country: CountryRuntimeState,
  factor: number,
  config: EngineConfig,
  playerBudget?: PolicyDecisions["budgetPctGdp"],
): MandateProposal {
  const social = config.cabinet.social;
  const budget = country.fiscal.budgetPctGdp;
  let entries: BudgetIncrement[] = [];

  if (mandate === "infrastructure_push") {
    const weighted = weightedInfrastructure(country, config);
    const infraShare = finiteOrNull(budget.infrastructure);
    const infraTrigger =
      (weighted !== null && weighted < social.infrastructureTargetIndex) ||
      (infraShare !== null && infraShare < social.targetBudgetShares.infrastructure);
    if (infraTrigger) {
      entries = [
        {
          key: "infrastructure",
          increment: scaledStep(social.infrastructurePushStep, factor, config),
        },
        {
          key: "researchAndDev",
          increment: scaledStep(social.researchPushStep, factor, config),
        },
      ];
    }
  } else if (mandate === "social_welfare") {
    const stability = finiteOrNull(country.politics.socialStability);
    const education = finiteOrNull(budget.education);
    const health = finiteOrNull(budget.healthAndSocial);
    const triggered =
      (stability !== null && stability < social.socialStabilityTargetIndex) ||
      (education !== null && education < social.targetBudgetShares.education) ||
      (health !== null && health < social.targetBudgetShares.healthAndSocial);
    if (triggered) {
      entries = [
        { key: "education", increment: scaledStep(social.educationStep, factor, config) },
        {
          key: "healthAndSocial",
          increment: scaledStep(social.healthStep, factor, config),
        },
      ];
    }
  } else if (mandate === "balanced_social") {
    type SocialBudgetKey =
      | "infrastructure"
      | "education"
      | "healthAndSocial"
      | "researchAndDev";
    const allowed: readonly SocialBudgetKey[] = [
      "infrastructure",
      "education",
      "healthAndSocial",
      "researchAndDev",
    ];
    let selected: SocialBudgetKey | null = null;
    let largestGap = 0;
    for (const key of allowed) {
      const current = finiteOrNull(budget[key]);
      if (current === null) continue;
      const gap = social.targetBudgetShares[key] - current;
      if (gap > largestGap + config.cabinet.changeEpsilon) {
        largestGap = gap;
        selected = key;
      }
    }
    if (selected) {
      entries = [
        {
          key: selected,
          increment: scaledStep(social.balancedStep, factor, config),
        },
      ];
    }
  } else {
    return { decisions: {} };
  }

  if (playerBudget) {
    entries = entries.filter((entry) => playerBudget[entry.key] === undefined);
  }
  if (entries.length === 0) return { decisions: {} };
  const budgetPctGdp = buildBudgetIncrementDecision(
    budget,
    entries,
    social.maxBudgetTotalShare,
    config,
  );
  if (!budgetPctGdp) return { decisions: {} };
  return { decisions: { budgetPctGdp } };
}

function buildSecurityProposal(
  mandate: string,
  country: CountryRuntimeState,
  factor: number,
  config: EngineConfig,
  playerBudget?: PolicyDecisions["budgetPctGdp"],
): MandateProposal {
  const security = config.cabinet.security;
  const securityIndex = finiteOrNull(country.security.securityIndex);
  const conflict = finiteOrNull(country.security.internalConflictSeverity);
  const triggered =
    (securityIndex !== null && securityIndex < security.securityTargetIndex) ||
    (conflict !== null && conflict > security.conflictThreshold);
  if (!triggered) return { decisions: {} };

  let entries: BudgetIncrement[] = [];
  if (mandate === "security_priority") {
    entries = [
      { key: "defense", increment: scaledStep(security.defenseStep, factor, config) },
      {
        key: "adminAndJustice",
        increment: scaledStep(security.adminJusticeStep, factor, config),
      },
    ];
  } else if (mandate === "defense_deterrence") {
    entries = [
      {
        key: "defense",
        increment: scaledStep(security.deterrenceStep, factor, config),
      },
    ];
  } else if (mandate === "civic_order") {
    entries = [
      {
        key: "adminAndJustice",
        increment: scaledStep(security.civicOrderStep, factor, config),
      },
    ];
  } else {
    return { decisions: {} };
  }

  if (playerBudget) {
    entries = entries.filter((entry) => playerBudget[entry.key] === undefined);
  }
  if (entries.length === 0) return { decisions: {} };
  const budgetPctGdp = buildBudgetIncrementDecision(
    country.fiscal.budgetPctGdp,
    entries,
    security.maxBudgetTotalShare,
    config,
  );
  if (!budgetPctGdp) return { decisions: {} };
  return { decisions: { budgetPctGdp } };
}

function buildProposal(
  ministry: MinistryId,
  mandate: string,
  country: CountryRuntimeState,
  basePolicies: ResourcePolicyMap,
  minister: Minister,
  config: EngineConfig,
  playerDecision: PolicyDecisions,
): MandateProposal {
  const factor = competenceFactor(minister, config);
  if (ministry === "central_bank") {
    return buildMonetaryProposal(mandate, country, factor, config);
  }
  if (ministry === "finance") {
    return buildFinanceProposal(mandate, country, factor, config);
  }
  if (ministry === "industry_trade") {
    return buildTradeProposal(mandate, country, basePolicies, factor, config);
  }
  if (ministry === "infra_social") {
    return buildSocialProposal(
      mandate,
      country,
      factor,
      config,
      playerDecision.budgetPctGdp,
    );
  }
  return buildSecurityProposal(
    mandate,
    country,
    factor,
    config,
    playerDecision.budgetPctGdp,
  );
}

function hasDecisionChanges(decisions: PolicyDecisions): boolean {
  if (decisions.centralBankRate !== undefined) return true;
  if (decisions.avgTariffRate !== undefined) return true;
  if (decisions.taxRates && Object.keys(decisions.taxRates).length > 0) return true;
  if (decisions.budgetPctGdp && Object.keys(decisions.budgetPctGdp).length > 0) return true;
  return false;
}

function mergeDecisions(target: PolicyDecisions, source: PolicyDecisions): PolicyDecisions {
  const merged: PolicyDecisions = { ...target };
  if (source.centralBankRate !== undefined) {
    merged.centralBankRate = source.centralBankRate;
  }
  if (source.avgTariffRate !== undefined) merged.avgTariffRate = source.avgTariffRate;
  if (source.taxRates) {
    merged.taxRates = { ...target.taxRates, ...source.taxRates };
  }
  if (source.budgetPctGdp) {
    merged.budgetPctGdp = { ...target.budgetPctGdp, ...source.budgetPctGdp };
  }
  return merged;
}

type ResourcePolicyChanges = NonNullable<PolicyDecisions["resourcePolicies"]>;

function diffResourcePolicies(
  basePolicies: ResourcePolicyMap,
  nextPolicies: ResourcePolicyMap,
): ResourcePolicyChanges {
  const changes: ResourcePolicyChanges = {};
  for (const resourceId of RESOURCE_IDS) {
    const base = basePolicies[resourceId];
    const next = nextPolicies[resourceId];
    const fields: Partial<ResourcePolicy> = {};
    if (next.subsidyPctGdp !== base.subsidyPctGdp) {
      fields.subsidyPctGdp = next.subsidyPctGdp;
    }
    if (next.regulatoryStance !== base.regulatoryStance) {
      fields.regulatoryStance = next.regulatoryStance;
    }
    if (next.tariffRate !== base.tariffRate) {
      fields.tariffRate = next.tariffRate;
    }
    if (Object.keys(fields).length > 0) changes[resourceId] = fields;
  }
  return changes;
}

function filterResourceChanges(
  changes: ResourcePolicyChanges,
  playerPolicies: PolicyDecisions["resourcePolicies"],
): ResourcePolicyChanges {
  const filtered: ResourcePolicyChanges = {};
  for (const resourceId of RESOURCE_IDS) {
    const fields = changes[resourceId];
    if (!fields) continue;
    const overrides = playerPolicies?.[resourceId];
    const surviving: Partial<ResourcePolicy> = {};
    if (fields.subsidyPctGdp !== undefined && overrides?.subsidyPctGdp === undefined) {
      surviving.subsidyPctGdp = fields.subsidyPctGdp;
    }
    if (
      fields.regulatoryStance !== undefined &&
      overrides?.regulatoryStance === undefined
    ) {
      surviving.regulatoryStance = fields.regulatoryStance;
    }
    if (fields.tariffRate !== undefined && overrides?.tariffRate === undefined) {
      surviving.tariffRate = fields.tariffRate;
    }
    if (Object.keys(surviving).length > 0) filtered[resourceId] = surviving;
  }
  return filtered;
}

function mergeResourceChanges(
  target: ResourcePolicyChanges | undefined,
  source: ResourcePolicyChanges,
): ResourcePolicyChanges {
  const merged: ResourcePolicyChanges = {};
  for (const resourceId of RESOURCE_IDS) {
    const a = target?.[resourceId];
    const b = source[resourceId];
    if (!a && !b) continue;
    merged[resourceId] = { ...a, ...b };
  }
  return merged;
}

function rebuildResourcePolicies(
  basePolicies: ResourcePolicyMap,
  changes: ResourcePolicyChanges,
): ResourcePolicyMap | undefined {
  const next: ResourcePolicyMap = { ...basePolicies };
  for (const resourceId of RESOURCE_IDS) {
    const fields = changes[resourceId];
    if (fields) next[resourceId] = { ...basePolicies[resourceId], ...fields };
  }
  const parsed = ResourcePolicyMapSchema.safeParse(next);
  return parsed.success ? parsed.data : undefined;
}

function filterProposalAgainstPlayer(
  proposal: MandateProposal,
  basePolicies: ResourcePolicyMap,
  playerDecision: PolicyDecisions,
): { proposal: MandateProposal; resourceChanges?: ResourcePolicyChanges } {
  const decisions: PolicyDecisions = {};
  if (
    proposal.decisions.centralBankRate !== undefined &&
    playerDecision.centralBankRate === undefined
  ) {
    decisions.centralBankRate = proposal.decisions.centralBankRate;
  }
  if (
    proposal.decisions.avgTariffRate !== undefined &&
    playerDecision.avgTariffRate === undefined
  ) {
    decisions.avgTariffRate = proposal.decisions.avgTariffRate;
  }
  if (proposal.decisions.taxRates) {
    const taxRates: NonNullable<PolicyDecisions["taxRates"]> = {};
    for (const key of TAX_CANDIDATES) {
      const value = proposal.decisions.taxRates[key];
      if (value !== undefined && playerDecision.taxRates?.[key] === undefined) {
        taxRates[key] = value;
      }
    }
    if (Object.keys(taxRates).length > 0) decisions.taxRates = taxRates;
  }
  if (proposal.decisions.budgetPctGdp) {
    const budgetPctGdp: NonNullable<PolicyDecisions["budgetPctGdp"]> = {};
    for (const key of BUDGET_KEYS) {
      const value = proposal.decisions.budgetPctGdp[key];
      if (value !== undefined && playerDecision.budgetPctGdp?.[key] === undefined) {
        budgetPctGdp[key] = value;
      }
    }
    if (Object.keys(budgetPctGdp).length > 0) decisions.budgetPctGdp = budgetPctGdp;
  }

  let resourcePolicies: ResourcePolicyMap | undefined;
  let resourceChanges: ResourcePolicyChanges | undefined;
  if (proposal.resourcePolicies) {
    const changes = filterResourceChanges(
      diffResourcePolicies(basePolicies, proposal.resourcePolicies),
      playerDecision.resourcePolicies,
    );
    if (Object.keys(changes).length > 0) {
      const rebuilt = rebuildResourcePolicies(basePolicies, changes);
      if (rebuilt) {
        resourcePolicies = rebuilt;
        resourceChanges = changes;
      }
    }
  }

  return {
    proposal: {
      decisions,
      ...(resourcePolicies ? { resourcePolicies } : {}),
    },
    ...(resourceChanges ? { resourceChanges } : {}),
  };
}

function describeProposal(proposal: MandateProposal): string {
  const parts: string[] = [];
  const { decisions } = proposal;
  if (decisions.centralBankRate !== undefined) {
    parts.push(`tasa de política monetaria a ${(decisions.centralBankRate * 100).toFixed(2)}%`);
  }
  if (decisions.avgTariffRate !== undefined) {
    parts.push(`arancel medio a ${(decisions.avgTariffRate * 100).toFixed(2)}%`);
  }
  if (decisions.taxRates) {
    for (const key of Object.keys(decisions.taxRates) as TaxRateKey[]) {
      const value = decisions.taxRates[key];
      if (value !== undefined) parts.push(`impuesto ${key} a ${(value * 100).toFixed(2)}%`);
    }
  }
  if (decisions.budgetPctGdp) {
    for (const key of Object.keys(decisions.budgetPctGdp) as BudgetKey[]) {
      const value = decisions.budgetPctGdp[key];
      if (value !== undefined) {
        parts.push(`gasto en ${key} a ${(value * 100).toFixed(2)}% del PIB`);
      }
    }
  }
  if (proposal.resourcePolicies) parts.push("ajuste de políticas de recursos");
  return parts.join("; ");
}

/**
 * Ejecuta un paso de gabinete para un país: los ministros delegados proponen
 * ajustes graduales solo sobre sus palancas, respetando cadencia y emergencias.
 */
export function stepCabinet(
  world: WorldState,
  countryId: string,
  config: EngineConfig = ENGINE_CONFIG,
  playerDecision: PolicyDecisions = {},
): CabinetStepResult {
  const country = world.countries[countryId];
  if (!country) throw new RangeError(`País inexistente en stepCabinet: ${countryId}`);

  const currentCabinet: CabinetState = world.cabinet?.[countryId] ?? {};
  let nextCabinet: CabinetState = { ...currentCabinet };
  let workingCountry = country;
  if (
    playerDecision.budgetPctGdp &&
    Object.keys(playerDecision.budgetPctGdp).length > 0
  ) {
    // Reserva el margen del jugador antes de que los ministros calculen sus incrementos.
    workingCountry = applyPolicies(workingCountry, {
      budgetPctGdp: playerDecision.budgetPctGdp,
    }).country;
  }
  let workingResources = world.resources?.[countryId];
  let aggregateDecisions: PolicyDecisions = {};
  let aggregateResourcePolicies: ResourcePolicyMap | undefined;
  const actions: CabinetMinisterAction[] = [];
  const messages: InboxMessage[] = [];
  const cadence = config.cabinet.cadenceWeeks;
  const basePolicies =
    workingResources?.policies ?? createDefaultResourcePolicyMap();

  for (const ministry of MINISTRY_IDS) {
    const slot = currentCabinet[ministry];
    if (!slot || slot.delegated !== true) continue;
    const mandateDefinition = findMandateDefinition(ministry, slot.mandate);
    if (!mandateDefinition) continue;

    const emergency = isEmergency(ministry, workingCountry, world, countryId, config);
    const due =
      slot.lastActionTick !== world.tick &&
      (slot.lastActionTick < 0 ||
        world.tick - slot.lastActionTick >= cadence ||
        emergency);
    if (!due) continue;

    const resourceBase = workingResources?.policies ?? basePolicies;
    const rawProposal = buildProposal(
      ministry,
      slot.mandate,
      workingCountry,
      resourceBase,
      slot.minister,
      config,
      playerDecision,
    );
    const { proposal, resourceChanges } = filterProposalAgainstPlayer(
      rawProposal,
      resourceBase,
      playerDecision,
    );
    const decisionsChanged = hasDecisionChanges(proposal.decisions);
    if (!decisionsChanged && !proposal.resourcePolicies) continue;

    nextCabinet = {
      ...nextCabinet,
      [ministry]: { ...slot, lastActionTick: world.tick },
    };

    if (decisionsChanged) {
      aggregateDecisions = mergeDecisions(aggregateDecisions, proposal.decisions);
      workingCountry = applyPolicies(workingCountry, proposal.decisions).country;
    }
    if (resourceChanges) {
      aggregateDecisions = {
        ...aggregateDecisions,
        resourcePolicies: mergeResourceChanges(
          aggregateDecisions.resourcePolicies,
          resourceChanges,
        ),
      };
    }
    if (proposal.resourcePolicies) {
      aggregateResourcePolicies = proposal.resourcePolicies;
      if (workingResources) {
        workingResources = { ...workingResources, policies: proposal.resourcePolicies };
      }
    }

    const memoId = `cabinet:${countryId}:${world.tick}:${ministry}`;
    const summary = describeProposal(proposal);
    const emergencyNote = emergency ? " Se activó el protocolo de emergencia." : "";
    const message = InboxMessageSchema.parse({
      id: memoId,
      tick: world.tick,
      date: historyDate(world.year, world.month, world.week),
      category: "minister",
      sender: slot.minister.name,
      title: `${mandateDefinition.title} — ${MINISTRY_LABELS[ministry]}`,
      body: `El ministro ${slot.minister.name} ejecutó el mandato «${mandateDefinition.title}»: ${summary}.${emergencyNote}`,
      severity: emergency ? "warning" : "info",
      read: false,
    });
    messages.push(message);
    const action: CabinetMinisterAction = {
      ministry,
      ministerId: slot.minister.id,
      ministerName: slot.minister.name,
      mandate: slot.mandate,
      emergency,
      decisions: proposal.decisions,
      memoId,
      ...(proposal.resourcePolicies ? { resourcePolicies: proposal.resourcePolicies } : {}),
    };
    actions.push(action);
  }

  const cabinetPassives = computeCabinetPassives(currentCabinet, config);
  const result: CabinetStepResult = {
    cabinet: nextCabinet,
    country: workingCountry,
    decisions: aggregateDecisions,
    messages,
    actions,
    cabinetPassives,
    ...(aggregateResourcePolicies ? { resourcePolicies: aggregateResourcePolicies } : {}),
    ...(workingResources &&
    aggregateResourcePolicies &&
    world.resources?.[countryId] !== undefined
      ? { resources: workingResources }
      : {}),
  };
  return result;
}

export * from "./cabinetV2";
