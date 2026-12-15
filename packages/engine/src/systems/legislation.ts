import { RAW_REFORM_LAWS } from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import { createTrackedMetric, type Driver, type TrackedMetric } from "../core/tracked";
import type { CabinetState } from "../schema/cabinet";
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
}

/** Prefijo estable del modificador estructural de una ley vigente. */
export function lawModifierId(category: ReformCategoryId): string {
  return `law:${category}`;
}

/** Valida e indexa un catálogo de leyes por ID; rechaza IDs duplicados. */
export function indexReformCatalog(laws: readonly unknown[]): ReformCatalog {
  const catalog: Record<string, ReformLaw> = {};
  for (const raw of laws) {
    const law = ReformLawSchema.parse(raw);
    if (catalog[law.id] !== undefined) {
      throw new RangeError(`Catálogo de reformas con ID duplicado: ${law.id}`);
    }
    catalog[law.id] = law;
  }
  return Object.freeze(catalog);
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
    for (const driver of supportProbability.drivers) {
      const delta = driver.delta * seatShare;
      const existing = aggregatedDrivers.get(driver.id);
      if (existing === undefined) {
        aggregatedDrivers.set(driver.id, { ...driver, delta });
      } else {
        existing.delta += delta;
      }
    }
    factions.push({
      factionId: faction.id,
      factionName: faction.name,
      inCoalition: faction.inCoalition,
      seatShare,
      supportProbability,
      weightedContribution: seatShare * supportProbability.value,
    });
  }

  const supportProbability = createTrackedMetric(
    0,
    [...aggregatedDrivers.values()],
    [config.legislation.minSupportPct, config.legislation.maxSupportPct] as const,
  );
  const thresholdPct =
    assertFinite(
      config.legislation.majorityThresholdShare,
      "legislation.majorityThresholdShare",
    ) * 100;

  return {
    supportProbability,
    passes: supportProbability.value > thresholdPct,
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

function promulgateLaw(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  law: ReformLaw,
  support: BillSupportEstimate,
): LegislationStepResult {
  const modifierId = lawModifierId(law.category);
  const modifierPrefix = `${modifierId}:`;
  const nextModifiers = country.structuralModifiers
    .filter(
      (modifier) => modifier.id !== modifierId && !modifier.id.startsWith(modifierPrefix),
    )
    .map(copyStructuralModifier);
  const lawModifier: StructuralModifier = {
    id: modifierId,
    name: law.name,
    description: law.description,
    severity: 1,
    effects: { ...law.effects },
    isRemovable: false,
  };
  nextModifiers.push(lawModifier);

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
): LegislationStepResult {
  const nextCountry = copyCountry(country);
  const nextParliament = copyParliament(parliament);

  if (activeBill === undefined) {
    return {
      country: nextCountry,
      parliament: nextParliament,
      status: "idle",
    };
  }

  const bill = copyBill(activeBill);
  const law = catalog[bill.lawId];
  if (law === undefined) {
    throw new RangeError(`Ley desconocida en activeBill: ${bill.lawId}`);
  }
  if (bill.category !== law.category) {
    throw new RangeError(
      `La categoría del proyecto "${bill.category}" no coincide con la ley "${law.category}"`,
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

  const support = estimateBillSupport(country, parliament, bill, law, config, cabinet);

  const weeksAfterTick = weeksInStage + 1;
  if (weeksAfterTick < weeksPerStage) {
    return {
      country: nextCountry,
      parliament: nextParliament,
      activeBill: { ...bill, weeksInStage: weeksAfterTick },
      status: "in_progress",
      support,
    };
  }

  switch (bill.stage) {
    case "study":
      return {
        country: nextCountry,
        parliament: nextParliament,
        activeBill: { ...bill, stage: "debate", weeksInStage: 0 },
        status: "in_progress",
        support,
      };
    case "debate":
      return {
        country: nextCountry,
        parliament: nextParliament,
        activeBill: { ...bill, stage: "lower_chamber", weeksInStage: 0 },
        status: "in_progress",
        support,
      };
    case "lower_chamber": {
      if (!support.lowerChamber.passes) {
        return rejectBill(nextCountry, nextParliament, support, config);
      }
      if (parliament.hasUpperChamber) {
        return {
          country: nextCountry,
          parliament: nextParliament,
          activeBill: { ...bill, stage: "upper_chamber", weeksInStage: 0 },
          status: "in_progress",
          support,
        };
      }
      return promulgateLaw(nextCountry, nextParliament, law, support);
    }
    case "upper_chamber": {
      if (!parliament.hasUpperChamber) {
        return promulgateLaw(nextCountry, nextParliament, law, support);
      }
      if (support.upperChamber === undefined || !support.upperChamber.passes) {
        return rejectBill(nextCountry, nextParliament, support, config);
      }
      return promulgateLaw(nextCountry, nextParliament, law, support);
    }
  }
}
