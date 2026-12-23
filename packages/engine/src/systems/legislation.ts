import { RAW_REFORM_LAWS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import type { Rng } from "../core/rng";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CabinetState } from "../schema/cabinet";
import type { InboxMessage } from "../schema/inbox";
import type { StructuralModifier } from "../schema/journal";
import {
  ReformLawSchema,
  type ActiveBill,
  type IdeologyVector,
  type ParliamentState,
  type PoliticalFaction,
  type ReformCategoryId,
  type ReformLaw,
} from "../schema/politicsLaws";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Catálogo de leyes indexado por ID, validado e inyectable. */
export type ReformCatalog = Readonly<Record<string, ReformLaw>>;

/** Desglose de apoyo estimado de una facción en una cámara. */
export interface FactionSupportEstimate {
  factionId: string;
  factionName: string;
  inCoalition: boolean;
  seatShare: number;
  /** Apoyo estimado de la facción en 0-100 con sus drivers. */
  supportProbability: TrackedMetric;
  /** Aporte de la facción al apoyo de la cámara (escaños × apoyo). */
  weightedContribution: number;
}

/** Apoyo agregado estimado en una cámara. */
export interface ChamberSupportEstimate {
  /** Apoyo ponderado por escaños en 0-100 con sus drivers. */
  supportProbability: TrackedMetric;
  /** Mayoría simple estricta: `supportProbability.value > thresholdPct`. */
  passes: boolean;
  thresholdPct: number;
  factions: FactionSupportEstimate[];
}

/** Estimación de apoyo del proyecto en ambas cámaras. */
export interface BillSupportEstimate {
  lowerChamber: ChamberSupportEstimate;
  upperChamber?: ChamberSupportEstimate;
}

export type LegislationStepStatus = "idle" | "in_progress" | "promulgated" | "rejected";

/** Resultado del avance semanal de la tramitación legislativa. */
export interface LegislationStepResult {
  country: CountryRuntimeState;
  parliament: ParliamentState;
  activeBill?: ActiveBill;
  status: LegislationStepStatus;
  support?: BillSupportEstimate;
  promulgatedLaw?: ReformLaw;
  approvalMetric?: TrackedMetric;
  scandal?: LegislativeScandal;
}

/** Acción discreta del jugador o de la IA sobre la tramitación en curso. */
export type LegislativeAction =
  | { type: "propose_law"; lawId: string }
  | { type: "withdraw_bill" }
  | { type: "offer_concession"; factionId: string }
  | { type: "bribe_faction"; factionId: string };

export interface LegislativeActionOptions {
  catalog?: ReformCatalog;
  config?: EngineConfig;
  /** Integridad media del gabinete en 0-100; agrava el riesgo de soborno. */
  cabinetIntegrity?: number;
}

/** Compromiso temporal que el llamador debe materializar en el mundo. */
export interface ConcessionGrant {
  factionId: string;
  durationWeeks: number;
  modifier: StructuralModifier;
}

/** Bandera narrativa y métricas del escándalo legislativo. */
export interface LegislativeScandal {
  flag: string;
  message: InboxMessage;
  approvalMetric: TrackedMetric;
  stabilityMetric: TrackedMetric;
}

export interface LegislativeActionResult {
  country: CountryRuntimeState;
  parliament: ParliamentState;
  activeBill?: ActiveBill;
  action: LegislativeAction;
  applied: boolean;
  reason?: string;
  approvalMetric?: TrackedMetric;
  /** Desembolso fiscal directo que el llamador debe aplicar (miles de millones USD). */
  bribeCostBillionsUsd?: number;
  concession?: ConcessionGrant;
}

export interface LegislativeScandalContext {
  tick?: number;
  date?: string;
}

/** Bandera que habilita la cadena interactiva de escándalo en `dynamic_events`. */
export const LEGISLATIVE_CORRUPTION_FLAG = "legislative_corruption_scandal";
/** Marca pendiente que penaliza la próxima elección y se consume al celebrarse. */
export const LEGISLATIVE_CORRUPTION_ELECTION_FLAG =
  "legislative_corruption_election_penalty";
export const LEGISLATIVE_SCANDAL_EVENT_ID = "legislative_corruption_scandal";

/** Valida la forma externa de una acción legislativa antes de consumir RNG. */
export function isLegislativeAction(value: unknown): value is LegislativeAction {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  switch (candidate.type) {
    case "propose_law":
      return typeof candidate.lawId === "string" && candidate.lawId.length > 0;
    case "withdraw_bill":
      return true;
    case "offer_concession":
    case "bribe_faction":
      return typeof candidate.factionId === "string" && candidate.factionId.length > 0;
    default:
      return false;
  }
}

/** Prefijo estable del modificador estructural de una ley vigente. */
export function lawModifierId(category: ReformCategoryId): string {
  return `law:${category}`;
}

/** Valida e indexa un catálogo de leyes por ID; rechaza IDs duplicados. */
export function indexReformCatalog(laws: readonly unknown[]): ReformCatalog {
  const catalog: Record<string, ReformLaw> = Object.create(null);
  for (const raw of laws) {
    const law = ReformLawSchema.parse(raw);
    if (Object.hasOwn(catalog, law.id)) {
      throw new RangeError(`Catálogo de reformas con ID duplicado: ${law.id}`);
    }
    catalog[law.id] = law;
  }
  return Object.freeze(catalog);
}

function lookupLaw(catalog: ReformCatalog, lawId: string): ReformLaw | undefined {
  return Object.hasOwn(catalog, lawId) ? catalog[lawId] : undefined;
}

/** Catálogo por defecto a partir de `RAW_REFORM_LAWS` validado con Zod. */
export function createDefaultReformCatalog(): ReformCatalog {
  return indexReformCatalog(RAW_REFORM_LAWS);
}

const DEFAULT_REFORM_CATALOG = createDefaultReformCatalog();

function copyStructuralModifier(modifier: StructuralModifier): StructuralModifier {
  return {
    ...modifier,
    effects: { ...modifier.effects },
  };
}

function copyParliament(parliament: ParliamentState): ParliamentState {
  return {
    ...parliament,
    factions: parliament.factions.map((faction) => ({
      ...faction,
      ideology: { ...faction.ideology },
    })),
    activeLaws: { ...parliament.activeLaws },
  };
}

function copyCountry(country: CountryRuntimeState): CountryRuntimeState {
  return {
    ...country,
    politics: { ...country.politics },
    structuralModifiers: country.structuralModifiers.map(copyStructuralModifier),
  };
}

function copyBill(bill: ActiveBill): ActiveBill {
  return {
    ...bill,
    concessionsApplied: [...bill.concessionsApplied],
  };
}

function assertSeatShare(value: number, label: string): number {
  const share = assertFinite(value, label);
  if (share < 0 || share > 1) {
    throw new RangeError(`${label} debe estar en [0, 1], recibido ${share}`);
  }
  return share;
}

function weightedIdeologicalDistance(
  a: IdeologyVector,
  b: IdeologyVector,
  config: EngineConfig,
): number {
  const economicWeight = assertFinite(
    config.legislation.ideologyEconomicWeight,
    "ENGINE_CONFIG.legislation.ideologyEconomicWeight",
  );
  const institutionalWeight = assertFinite(
    config.legislation.ideologyInstitutionalWeight,
    "ENGINE_CONFIG.legislation.ideologyInstitutionalWeight",
  );
  const totalWeight = economicWeight + institutionalWeight;
  const safeTotal = totalWeight > 0 ? totalWeight : 1;
  const economicA = assertFinite(a.economic, "ideology.economic");
  const institutionalA = assertFinite(a.institutional, "ideology.institutional");
  const economicB = assertFinite(b.economic, "law.ideologyTarget.economic");
  const institutionalB = assertFinite(b.institutional, "law.ideologyTarget.institutional");
  return assertFinite(
    (Math.abs(economicA - economicB) * economicWeight +
      Math.abs(institutionalA - institutionalB) * institutionalWeight) /
      safeTotal,
    "weightedIdeologicalDistance",
  );
}

function averageCabinetIdeology(cabinet?: CabinetState): IdeologyVector | undefined {
  if (cabinet === undefined) return undefined;
  const ministers = Object.values(cabinet)
    .filter((mandate): mandate is NonNullable<typeof mandate> => mandate !== undefined)
    .map((mandate) => mandate.minister.ideology);
  if (ministers.length === 0) return undefined;
  let economic = 0;
  let institutional = 0;
  for (const ideology of ministers) {
    economic += assertFinite(ideology.economic, "cabinet.ideology.economic");
    institutional += assertFinite(ideology.institutional, "cabinet.ideology.institutional");
  }
  return {
    economic: economic / ministers.length,
    institutional: institutional / ministers.length,
  };
}

function estimateFactionSupport(
  faction: PoliticalFaction,
  country: CountryRuntimeState,
  bill: ActiveBill,
  law: ReformLaw,
  config: EngineConfig,
  cabinetIdeology: IdeologyVector | undefined,
): TrackedMetric {
  const label = `faction(${faction.id})`;
  const loyalty = assertFinite(faction.loyalty, `${label}.loyalty`);
  const approval = assertFinite(
    country.politics.governmentApproval,
    `country(${country.id}).politics.governmentApproval`,
  );
  const supportBonus = assertFinite(bill.supportBonus, `activeBill(${bill.lawId}).supportBonus`);
  const distance = weightedIdeologicalDistance(faction.ideology, law.ideologyTarget, config);
  const affinity = clamp(1 - 2 * distance, -1, 1);
  const rules = config.legislation;

  const drivers: Driver[] = [
    {
      id: "faction_base",
      label: "Apoyo base de la facción",
      delta: assertFinite(rules.baseFactionSupportPct, "legislation.baseFactionSupportPct"),
    },
    {
      id: "ideology_distance",
      label: "Afinidad ideológica con la ley",
      delta: affinity * assertFinite(rules.ideologyWeightPct, "legislation.ideologyWeightPct"),
    },
    {
      id: "loyalty",
      label: "Lealtad partidaria",
      delta:
        (loyalty - rules.loyaltyNeutral) *
        assertFinite(rules.loyaltyWeightPct, "legislation.loyaltyWeightPct"),
    },
    {
      id: "government_approval",
      label: "Aprobación del gobierno",
      delta:
        (approval - rules.approvalNeutral) *
        assertFinite(rules.approvalWeightPct, "legislation.approvalWeightPct"),
    },
    {
      id: "support_bonus",
      label: "Concesiones y sobornos",
      delta:
        supportBonus * assertFinite(rules.supportBonusWeightPct, "legislation.supportBonusWeightPct"),
    },
  ];

  if (faction.inCoalition) {
    drivers.push({
      id: "coalition",
      label: "Coalición de gobierno",
      delta: assertFinite(rules.coalitionBonusPct, "legislation.coalitionBonusPct"),
    });
  }

  if (cabinetIdeology !== undefined) {
    const cabinetDistance = weightedIdeologicalDistance(cabinetIdeology, law.ideologyTarget, config);
    const cabinetAffinity = clamp(1 - 2 * cabinetDistance, -1, 1);
    drivers.push({
      id: "cabinet_alignment",
      label: "Afinidad ideológica del gabinete",
      delta:
        cabinetAffinity *
        assertFinite(rules.cabinetAlignmentWeightPct, "legislation.cabinetAlignmentWeightPct"),
    });
  }

  return createTrackedMetric(
    0,
    drivers,
    [rules.minSupportPct, rules.maxSupportPct] as const,
  );
}

function estimateChamberSupport(
  chamber: "lower_chamber" | "upper_chamber",
  country: CountryRuntimeState,
  parliament: ParliamentState,
  bill: ActiveBill,
  law: ReformLaw,
  config: EngineConfig,
  cabinetIdeology: IdeologyVector | undefined,
): ChamberSupportEstimate {
  const coalitionFactions = parliament.factions;
  const cabinet = cabinetIdeology;
  const aggregatedDrivers = new Map<string, Driver>();
  const factions: FactionSupportEstimate[] = [];

  for (const faction of coalitionFactions) {
    const seatShare = assertSeatShare(
      chamber === "lower_chamber" ? faction.lowerSeatsShare : faction.upperSeatsShare,
      `faction(${faction.id}).${
        chamber === "lower_chamber" ? "lowerSeatsShare" : "upperSeatsShare"
      }`,
    );
    const supportProbability = estimateFactionSupport(
      faction,
      country,
      bill,
      law,
      config,
      cabinet,
    );
    const weightedContribution = seatShare * supportProbability.value;
    let weightedDriverSum = 0;
    for (const driver of supportProbability.drivers) {
      const delta = driver.delta * seatShare;
      weightedDriverSum += delta;
      const existing = aggregatedDrivers.get(driver.id);
      if (existing === undefined) {
        aggregatedDrivers.set(driver.id, { ...driver, delta });
      } else {
        existing.delta += delta;
      }
    }
    // El recorte de la facción (incluido `range_cap`) debe sumar exactamente
    // `seatShare * supportProbability.value`, aunque se hayan filtrado ruidos.
    const clampAdjustment = weightedContribution - weightedDriverSum;
    if (clampAdjustment !== 0) {
      const existing = aggregatedDrivers.get("range_cap");
      if (existing === undefined) {
        aggregatedDrivers.set("range_cap", {
          id: "range_cap",
          label: "Límite de rango",
          delta: clampAdjustment,
        });
      } else {
        existing.delta += clampAdjustment;
      }
    }
    factions.push({
      factionId: faction.id,
      factionName: faction.name,
      inCoalition: faction.inCoalition,
      seatShare,
      supportProbability,
      weightedContribution,
    });
  }

  const minSupportPct = config.legislation.minSupportPct;
  const maxSupportPct = config.legislation.maxSupportPct;
  const weightedTotal = clamp(
    factions.reduce((sum, faction) => sum + faction.weightedContribution, 0),
    minSupportPct,
    maxSupportPct,
  );
  const rawSupportProbability = createTrackedMetric(
    0,
    [...aggregatedDrivers.values()],
    [minSupportPct, maxSupportPct] as const,
  );
  const supportProbability =
    rawSupportProbability.value === weightedTotal
      ? rawSupportProbability
      : { ...rawSupportProbability, value: weightedTotal };
  const thresholdPct =
    assertFinite(
      config.legislation.majorityThresholdShare,
      "legislation.majorityThresholdShare",
    ) * 100;

  return {
    supportProbability,
    passes: weightedTotal > thresholdPct,
    thresholdPct,
    factions,
  };
}

/**
 * Estima el apoyo de cada facción y de cada cámara a un proyecto de ley.
 * Puro y determinista: la postura depende de la distancia ideológica entre
 * facción y ley, lealtad, coalición, aprobación de gobierno, bono del proyecto
 * y, si se pasa, afinidad pasiva del gabinete.
 */
export function estimateBillSupport(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  bill: ActiveBill,
  law: ReformLaw,
  config: EngineConfig = ENGINE_CONFIG,
  cabinet?: CabinetState,
): BillSupportEstimate {
  const cabinetIdeology = averageCabinetIdeology(cabinet);
  const lowerChamber = estimateChamberSupport(
    "lower_chamber",
    country,
    parliament,
    bill,
    law,
    config,
    cabinetIdeology,
  );
  const upperChamber = parliament.hasUpperChamber
    ? estimateChamberSupport(
        "upper_chamber",
        country,
        parliament,
        bill,
        law,
        config,
        cabinetIdeology,
      )
    : undefined;
  return upperChamber === undefined ? { lowerChamber } : { lowerChamber, upperChamber };
}

function rejectBill(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  support: BillSupportEstimate,
  config: EngineConfig,
): LegislationStepResult {
  const approval = assertFinite(
    country.politics.governmentApproval,
    `country(${country.id}).politics.governmentApproval`,
  );
  const penalty = assertFinite(
    config.legislation.rejectionApprovalPenalty,
    "legislation.rejectionApprovalPenalty",
  );
  const approvalMetric = createTrackedMetric(
    approval,
    [
      {
        id: "bill_rejected",
        label: "Rechazo parlamentario del proyecto",
        delta: -penalty,
      },
    ],
    [config.politics.minIndex, config.politics.maxIndex] as const,
  );
  return {
    country: {
      ...country,
      politics: {
        ...country.politics,
        governmentApproval: approvalMetric.value,
      },
    },
    parliament,
    status: "rejected",
    support,
    approvalMetric,
  };
}

function replaceLawModifier(
  modifiers: readonly StructuralModifier[],
  law: ReformLaw,
): StructuralModifier[] {
  const modifierId = lawModifierId(law.category);
  const modifierPrefix = `${modifierId}:`;
  const nextModifiers = modifiers
    .filter(
      (modifier) => modifier.id !== modifierId && !modifier.id.startsWith(modifierPrefix),
    )
    .map(copyStructuralModifier);
  nextModifiers.push({
    id: modifierId,
    name: law.name,
    description: law.description,
    severity: 1,
    effects: { ...law.effects },
    isRemovable: false,
  });
  return nextModifiers;
}

/**
 * Instala en un país los modificadores estructurales de sus leyes vigentes,
 * reemplazando los de la misma categoría sin duplicarlos y preservando el resto.
 * Función pura: no muta `country` ni `activeLaws`.
 */
export function applyActiveLawModifiers(
  country: CountryRuntimeState,
  activeLaws: ParliamentState["activeLaws"],
  catalog: ReformCatalog = DEFAULT_REFORM_CATALOG,
): CountryRuntimeState {
  let structuralModifiers = country.structuralModifiers.map(copyStructuralModifier);
  const entries = Object.entries(activeLaws)
    .filter((entry): entry is [string, string] => entry[1] !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [category, lawId] of entries) {
    const law = lookupLaw(catalog, lawId);
    if (law === undefined) {
      throw new RangeError(`Ley desconocida en activeLaws: ${lawId}`);
    }
    if (law.category !== category) {
      throw new RangeError(
        `La categoría "${category}" no coincide con la ley "${law.id}" de categoría "${law.category}"`,
      );
    }
    structuralModifiers = replaceLawModifier(structuralModifiers, law);
  }
  return { ...country, structuralModifiers };
}

function promulgateLaw(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  law: ReformLaw,
  support: BillSupportEstimate,
): LegislationStepResult {
  const nextModifiers = replaceLawModifier(country.structuralModifiers, law);

  return {
    country: {
      ...country,
      structuralModifiers: nextModifiers,
    },
    parliament: {
      ...parliament,
      activeLaws: {
        ...parliament.activeLaws,
        [law.category]: law.id,
      },
    },
    status: "promulgated",
    support,
    promulgatedLaw: law,
  };
}

function noOpAction(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  activeBill: ActiveBill | undefined,
  action: LegislativeAction,
  reason: string,
): LegislativeActionResult {
  return {
    country,
    parliament,
    action,
    applied: false,
    reason,
    ...(activeBill === undefined ? {} : { activeBill: copyBill(activeBill) }),
  };
}

/**
 * Incremento estimado de riesgo de escándalo por soborno según la integridad
 * media del gabinete (0-100; usa el valor neutro si falta).
 */
export function estimateBribeScandalRiskIncrement(
  cabinetIntegrity?: number,
  config: EngineConfig = ENGINE_CONFIG,
): number {
  const riskIncrement = assertFinite(
    config.legislation.bribeScandalRiskIncrement,
    "legislation.bribeScandalRiskIncrement",
  );
  const neutralIntegrity = assertFinite(
    config.legislation.bribeCabinetIntegrityNeutral,
    "legislation.bribeCabinetIntegrityNeutral",
  );
  const lowIntegrityMultiplier = assertFinite(
    config.legislation.bribeLowIntegrityRiskMultiplier,
    "legislation.bribeLowIntegrityRiskMultiplier",
  );
  const clampedIntegrity = clamp(
    assertFinite(cabinetIntegrity ?? neutralIntegrity, "legislation.cabinetIntegrity"),
    config.politics.minIndex,
    config.politics.maxIndex,
  );
  let integrityFactor = 1;
  if (clampedIntegrity < neutralIntegrity) {
    const lowSpan = neutralIntegrity > 0 ? neutralIntegrity : 1;
    integrityFactor =
      1 + ((neutralIntegrity - clampedIntegrity) / lowSpan) * lowIntegrityMultiplier;
  } else if (clampedIntegrity > neutralIntegrity) {
    const highReduction = assertFinite(
      config.legislation.bribeHighIntegrityRiskReduction,
      "legislation.bribeHighIntegrityRiskReduction",
    );
    const minMultiplier = assertFinite(
      config.legislation.bribeMinIntegrityRiskMultiplier,
      "legislation.bribeMinIntegrityRiskMultiplier",
    );
    const maxIntegrity = assertFinite(config.politics.maxIndex, "politics.maxIndex");
    const highSpan = maxIntegrity - neutralIntegrity;
    const fraction =
      highSpan > 0 ? clamp((clampedIntegrity - neutralIntegrity) / highSpan, 0, 1) : 0;
    integrityFactor = Math.max(minMultiplier, 1 - fraction * highReduction);
  }
  return riskIncrement * integrityFactor;
}

/**
 * Aplica una acción legislativa puntual sin avanzar la semana.
 *
 * `propose_law` y `withdraw_bill` operan sobre el proyecto; las concesiones
 * compran apoyo limpio y los sobornos compran más apoyo a cambio de riesgo de
 * escándalo y un desembolso fiscal que el llamador debe registrar.
 */
export function applyLegislativeAction(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  activeBill: ActiveBill | undefined,
  action: LegislativeAction,
  options: LegislativeActionOptions = {},
): LegislativeActionResult {
  const config = options.config ?? ENGINE_CONFIG;
  const catalog = options.catalog ?? DEFAULT_REFORM_CATALOG;
  const nextCountry = copyCountry(country);
  const nextParliament = copyParliament(parliament);

  switch (action.type) {
    case "propose_law": {
      if (activeBill !== undefined) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "active_bill_exists");
      }
      const law = lookupLaw(catalog, action.lawId);
      if (law === undefined) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "unknown_law");
      }
      if (nextParliament.activeLaws[law.category] === law.id) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "law_already_active");
      }
      return {
        country: nextCountry,
        parliament: nextParliament,
        activeBill: {
          lawId: law.id,
          category: law.category,
          stage: "study",
          weeksInStage: 0,
          supportBonus: 0,
          concessionsApplied: [],
          bribeCount: 0,
          scandalRisk: 0,
        },
        action,
        applied: true,
      };
    }

    case "withdraw_bill": {
      if (activeBill === undefined) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "no_active_bill");
      }
      const penalty = assertFinite(
        config.legislation.withdrawApprovalPenalty,
        "legislation.withdrawApprovalPenalty",
      );
      const approval = assertFinite(
        nextCountry.politics.governmentApproval,
        `country(${nextCountry.id}).politics.governmentApproval`,
      );
      const approvalMetric = createTrackedMetric(
        approval,
        [{ id: "bill_withdrawn", label: "Retirada voluntaria del proyecto", delta: -penalty }],
        [config.politics.minIndex, config.politics.maxIndex] as const,
      );
      return {
        country: {
          ...nextCountry,
          politics: { ...nextCountry.politics, governmentApproval: approvalMetric.value },
        },
        parliament: nextParliament,
        action,
        applied: true,
        approvalMetric,
      };
    }

    case "offer_concession": {
      if (activeBill === undefined) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "no_active_bill");
      }
      if (!nextParliament.factions.some((faction) => faction.id === action.factionId)) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "unknown_faction");
      }
      if (activeBill.concessionsApplied.includes(action.factionId)) {
        return noOpAction(
          nextCountry,
          nextParliament,
          activeBill,
          action,
          "concession_already_applied",
        );
      }
      const supportBonus = assertFinite(
        config.legislation.concessionSupportBonus,
        "legislation.concessionSupportBonus",
      );
      const durationWeeks = assertFinite(
        config.legislation.concessionDurationWeeks,
        "legislation.concessionDurationWeeks",
      );
      const stabilityEffect = assertFinite(
        config.legislation.concessionStabilityEffect,
        "legislation.concessionStabilityEffect",
      );
      const bill = copyBill(activeBill);
      bill.supportBonus = assertFinite(
        bill.supportBonus + supportBonus,
        `activeBill(${bill.lawId}).supportBonus`,
      );
      bill.concessionsApplied.push(action.factionId);
      return {
        country: nextCountry,
        parliament: nextParliament,
        activeBill: bill,
        action,
        applied: true,
        concession: {
          factionId: action.factionId,
          durationWeeks,
          modifier: {
            id: `concession:${action.factionId}`,
            name: "Concesión parlamentaria",
            description: "Compromiso temporal de gasto social a cambio de apoyo legislativo.",
            severity: 1,
            effects: { stability: stabilityEffect },
            isRemovable: true,
          },
        },
      };
    }

    case "bribe_faction": {
      if (activeBill === undefined) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "no_active_bill");
      }
      if (!nextParliament.factions.some((faction) => faction.id === action.factionId)) {
        return noOpAction(nextCountry, nextParliament, activeBill, action, "unknown_faction");
      }
      const supportBonus = assertFinite(
        config.legislation.bribeSupportBonus,
        "legislation.bribeSupportBonus",
      );
      const cost = assertFinite(
        config.legislation.bribeCostBillionsUsd,
        "legislation.bribeCostBillionsUsd",
      );
      const riskIncrement = estimateBribeScandalRiskIncrement(
        options.cabinetIntegrity,
        config,
      );
      const bill = copyBill(activeBill);
      bill.supportBonus = assertFinite(
        bill.supportBonus + supportBonus,
        `activeBill(${bill.lawId}).supportBonus`,
      );
      bill.bribeCount = assertFinite(
        bill.bribeCount + 1,
        `activeBill(${bill.lawId}).bribeCount`,
      );
      bill.scandalRisk = clamp(
        assertFinite(activeBill.scandalRisk, `activeBill(${bill.lawId}).scandalRisk`) +
          riskIncrement,
        0,
        1,
      );
      return {
        country: nextCountry,
        parliament: nextParliament,
        activeBill: bill,
        action,
        applied: true,
        bribeCostBillionsUsd: cost,
      };
    }

    default: {
      const exhaustive: never = action;
      throw new RangeError(`Acción legislativa desconocida: ${JSON.stringify(exhaustive)}`);
    }
  }
}

function evaluateLegislativeScandal(
  country: CountryRuntimeState,
  bill: ActiveBill,
  config: EngineConfig,
  rng: Rng | undefined,
  context: LegislativeScandalContext | undefined,
): { country: CountryRuntimeState; bill: ActiveBill; scandal?: LegislativeScandal } {
  const eligibleStage =
    bill.stage === "debate" || bill.stage === "lower_chamber" || bill.stage === "upper_chamber";
  if (rng === undefined || !eligibleStage) {
    return { country, bill };
  }
  const risk = assertFinite(bill.scandalRisk, `activeBill(${bill.lawId}).scandalRisk`);
  if (risk <= 0) {
    return { country, bill };
  }
  const scale = assertFinite(
    config.legislation.scandalWeeklyProbabilityScale,
    "legislation.scandalWeeklyProbabilityScale",
  );
  const probability = clamp(risk * scale, 0, 1);
  const roll = assertFinite(rng.next(), "stepLegislation.rng.next()");
  if (roll >= probability) {
    return { country, bill };
  }

  const approvalPenalty = assertFinite(
    config.legislation.scandalApprovalPenalty,
    "legislation.scandalApprovalPenalty",
  );
  const stabilityPenalty = assertFinite(
    config.legislation.scandalStabilityPenalty,
    "legislation.scandalStabilityPenalty",
  );
  const approvalMetric = createTrackedMetric(
    assertFinite(
      country.politics.governmentApproval,
      `country(${country.id}).politics.governmentApproval`,
    ),
    [
      {
        id: LEGISLATIVE_CORRUPTION_FLAG,
        label: "Escándalo de corrupción legislativa",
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
        id: `${LEGISLATIVE_CORRUPTION_FLAG}_stability`,
        label: "Escándalo de corrupción legislativa",
        delta: -stabilityPenalty,
      },
    ],
    [config.politics.minIndex, config.politics.maxIndex] as const,
  );
  const tick = context?.tick ?? 0;
  if (!Number.isInteger(tick) || tick < 0) {
    throw new RangeError("legislation.scandal.tick debe ser un entero no negativo");
  }
  const message: InboxMessage = {
    id: `${LEGISLATIVE_SCANDAL_EVENT_ID}:${bill.lawId}:${tick}`,
    tick,
    date: context?.date ?? "Sesión parlamentaria",
    category: "crisis",
    sender: "interior_seguridad",
    title: "Escándalo de corrupción legislativa",
    body: `Una investigación revela pagos para asegurar apoyo al proyecto "${bill.lawId}". El gobierno pierde ${approvalPenalty} puntos de aprobación y la calle eleva la tensión.`,
    severity: "critical",
    read: false,
  };
  const nextBill = copyBill(bill);
  nextBill.scandalRisk = clamp(
    assertFinite(
      config.legislation.scandalRiskAfterEruption,
      "legislation.scandalRiskAfterEruption",
    ),
    0,
    1,
  );
  return {
    country: {
      ...country,
      politics: {
        ...country.politics,
        governmentApproval: approvalMetric.value,
        socialStability: stabilityMetric.value,
      },
    },
    bill: nextBill,
    scandal: {
      flag: LEGISLATIVE_CORRUPTION_FLAG,
      message,
      approvalMetric,
      stabilityMetric,
    },
  };
}

function attachScandal(
  result: LegislationStepResult,
  scandal: LegislativeScandal | undefined,
): LegislationStepResult {
  return scandal === undefined ? result : { ...result, scandal };
}

/**
 * Avanza un tick semanal la tramitación legislativa de un país.
 *
 * Flujo: `study` → `debate` → `lower_chamber` → `upper_chamber` (omitida si
 * `parliament.hasUpperChamber === false`). Cada etapa dura
 * `law.baseWeeksPerStage` semanas. La votación requiere mayoría simple
 * estricta; si el proyecto cae se elimina el `activeBill` y se aplica una
 * penalización moderada de aprobación. Al promulgar, la ley reemplaza la
 * anterior de su categoría en `activeLaws` y en `structuralModifiers`.
 *
 * Función pura: no muta las entradas ni usa reloj o aleatoriedad.
 */
export function stepLegislation(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  activeBill: ActiveBill | undefined,
  catalog: ReformCatalog = DEFAULT_REFORM_CATALOG,
  config: EngineConfig = ENGINE_CONFIG,
  cabinet?: CabinetState,
  rng?: Rng,
  scandalContext?: LegislativeScandalContext,
): LegislationStepResult {
  let nextCountry = copyCountry(country);
  const nextParliament = copyParliament(parliament);

  if (activeBill === undefined) {
    return {
      country: nextCountry,
      parliament: nextParliament,
      status: "idle",
    };
  }

  let bill = copyBill(activeBill);
  const law = lookupLaw(catalog, bill.lawId);
  if (law === undefined) {
    throw new RangeError(`Ley desconocida en activeBill: ${bill.lawId}`);
  }
  if (bill.category !== law.category) {
    throw new RangeError(
      `La categoría del proyecto "${bill.category}" no coincide con la ley "${law.category}"`,
    );
  }
  if (bill.stage === "upper_chamber" && !parliament.hasUpperChamber) {
    throw new RangeError(
      `El parlamento unicameral no tiene Cámara Alta para el proyecto "${bill.lawId}"`,
    );
  }

  const weeksInStage = assertFinite(
    bill.weeksInStage,
    `activeBill(${bill.lawId}).weeksInStage`,
  );
  if (!Number.isInteger(weeksInStage) || weeksInStage < 0) {
    throw new RangeError(
      `activeBill(${bill.lawId}).weeksInStage debe ser un entero no negativo`,
    );
  }
  const weeksPerStage = assertFinite(
    law.baseWeeksPerStage,
    `law(${law.id}).baseWeeksPerStage`,
  );
  if (!Number.isInteger(weeksPerStage) || weeksPerStage <= 0) {
    throw new RangeError(`law(${law.id}).baseWeeksPerStage debe ser un entero positivo`);
  }

  const scandalEvaluation = evaluateLegislativeScandal(
    nextCountry,
    bill,
    config,
    rng,
    scandalContext,
  );
  nextCountry = scandalEvaluation.country;
  bill = scandalEvaluation.bill;
  const scandal = scandalEvaluation.scandal;

  const support = estimateBillSupport(nextCountry, nextParliament, bill, law, config, cabinet);

  const weeksAfterTick = weeksInStage + 1;
  if (weeksAfterTick < weeksPerStage) {
    return attachScandal(
      {
        country: nextCountry,
        parliament: nextParliament,
        activeBill: { ...bill, weeksInStage: weeksAfterTick },
        status: "in_progress",
        support,
      },
      scandal,
    );
  }

  switch (bill.stage) {
    case "study":
      return attachScandal(
        {
          country: nextCountry,
          parliament: nextParliament,
          activeBill: { ...bill, stage: "debate", weeksInStage: 0 },
          status: "in_progress",
          support,
        },
        scandal,
      );
    case "debate":
      return attachScandal(
        {
          country: nextCountry,
          parliament: nextParliament,
          activeBill: { ...bill, stage: "lower_chamber", weeksInStage: 0 },
          status: "in_progress",
          support,
        },
        scandal,
      );
    case "lower_chamber": {
      if (!support.lowerChamber.passes) {
        return attachScandal(
          rejectBill(nextCountry, nextParliament, support, config),
          scandal,
        );
      }
      if (parliament.hasUpperChamber) {
        return attachScandal(
          {
            country: nextCountry,
            parliament: nextParliament,
            activeBill: { ...bill, stage: "upper_chamber", weeksInStage: 0 },
            status: "in_progress",
            support,
          },
          scandal,
        );
      }
      return attachScandal(
        promulgateLaw(nextCountry, nextParliament, law, support),
        scandal,
      );
    }
    case "upper_chamber": {
      if (support.upperChamber === undefined || !support.upperChamber.passes) {
        return attachScandal(
          rejectBill(nextCountry, nextParliament, support, config),
          scandal,
        );
      }
      return attachScandal(
        promulgateLaw(nextCountry, nextParliament, law, support),
        scandal,
      );
    }
  }
}
