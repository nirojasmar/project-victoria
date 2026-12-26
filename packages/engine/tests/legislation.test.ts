import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import type {
  ActiveBill,
  ParliamentState,
  ReformCategoryId,
} from "../src/schema/politicsLaws";
import {
  applyActiveLawModifiers,
  createDefaultReformCatalog,
  estimateBillSupport,
  indexReformCatalog,
  lawModifierId,
  stepLegislation,
  type LegislationStepResult,
} from "../src/systems/legislation";

const colProfile = CountryProfileSchema.parse(COL);
const rdmProfile = CountryProfileSchema.parse(RDM);
const catalog = createDefaultReformCatalog();

const colCountry = createInitialState(colProfile, ENGINE_CONFIG).country;
const rdmCountry = createInitialState(rdmProfile, ENGINE_CONFIG).country;

function parliamentFromProfile(profile: CountryProfile): ParliamentState {
  return {
    regimeType: profile.regimeType,
    hasUpperChamber: profile.hasUpperChamber,
    electionIntervalWeeks: profile.electionIntervalWeeks,
    weeksUntilElection: profile.electionIntervalWeeks,
    factions: profile.factions.map((faction) => ({
      ...faction,
      ideology: { ...faction.ideology },
    })),
    activeLaws: { ...profile.initialLaws },
  };
}

const colParliament = parliamentFromProfile(colProfile);
const rdmParliament = parliamentFromProfile(rdmProfile);

function makeBill(lawId: string, category: ReformCategoryId, overrides: Partial<ActiveBill> = {}): ActiveBill {
  return {
    lawId,
    category,
    stage: "study",
    weeksInStage: 0,
    supportBonus: 0,
    concessionsApplied: [],
    bribeCount: 0,
    scandalRisk: 0,
    ...overrides,
  };
}

interface BillRun {
  country: typeof colCountry;
  parliament: ParliamentState;
  activeBill: ActiveBill | undefined;
  results: LegislationStepResult[];
  final: LegislationStepResult;
}

function runBill(
  country: typeof colCountry,
  parliament: ParliamentState,
  bill: ActiveBill,
  maxSteps = 200,
): BillRun {
  let currentCountry = country;
  let currentParliament = parliament;
  let currentBill: ActiveBill | undefined = bill;
  const results: LegislationStepResult[] = [];

  for (let step = 0; step < maxSteps; step += 1) {
    const result = stepLegislation(
      currentCountry,
      currentParliament,
      currentBill,
      catalog,
      ENGINE_CONFIG,
    );
    results.push(result);
    currentCountry = result.country;
    currentParliament = result.parliament;
    currentBill = result.activeBill;
    if (result.status === "promulgated" || result.status === "rejected") {
      return {
        country: currentCountry,
        parliament: currentParliament,
        activeBill: currentBill,
        results,
        final: result,
      };
    }
  }

  throw new Error("La tramitación no terminó dentro del límite de pasos");
}

function driverDelta(
  metric: { drivers: ReadonlyArray<{ id: string; delta: number }> },
  id: string,
): number | undefined {
  return metric.drivers.find((driver) => driver.id === id)?.delta;
}

function withApproval(country: typeof colCountry, approval: number): typeof colCountry {
  return {
    ...country,
    politics: { ...country.politics, governmentApproval: approval },
  };
}

describe("stepLegislation — flujo bicameral y promulgación", () => {
  it("una reforma afín a la coalición recorre 4 etapas, promulga y reemplaza ley y modificador sin duplicar", () => {
    const countrySnapshot = JSON.stringify(colCountry);
    const parliamentSnapshot = JSON.stringify(colParliament);
    const bill = makeBill("edu_public_universal", "education");
    const billSnapshot = JSON.stringify(bill);

    const first = runBill(colCountry, colParliament, bill);

    expect(first.final.status).toBe("promulgated");
    expect(first.final.promulgatedLaw?.id).toBe("edu_public_universal");
    expect(first.activeBill).toBeUndefined();
    expect(first.results).toHaveLength(20);

    const stages = new Set(
      first.results
        .map((result) => result.activeBill?.stage)
        .filter((stage): stage is NonNullable<typeof stage> => stage !== undefined),
    );
    expect(stages).toEqual(
      new Set(["study", "debate", "lower_chamber", "upper_chamber"]),
    );

    // Cada etapa dura baseWeeksPerStage=5: la 5ª semana cambia de etapa.
    expect(first.results[3]?.activeBill?.stage).toBe("study");
    expect(first.results[3]?.activeBill?.weeksInStage).toBe(4);
    expect(first.results[4]?.activeBill?.stage).toBe("debate");
    expect(first.results[4]?.activeBill?.weeksInStage).toBe(0);
    expect(first.results[9]?.activeBill?.stage).toBe("lower_chamber");
    expect(first.results[14]?.activeBill?.stage).toBe("upper_chamber");
    expect(first.results[19]?.status).toBe("promulgated");

    expect(first.parliament.activeLaws.education).toBe("edu_public_universal");
    const educationModifiers = first.country.structuralModifiers.filter(
      (modifier) => modifier.id === lawModifierId("education"),
    );
    expect(educationModifiers).toHaveLength(1);
    const educationModifier = educationModifiers[0];
    expect(educationModifier?.effects).toEqual(
      catalog.edu_public_universal?.effects,
    );
    expect(educationModifier?.isRemovable).toBe(false);
    expect(
      first.country.structuralModifiers.some(
        (modifier) => modifier.id === "col_internal_conflict",
      ),
    ).toBe(true);

    // Promulgar otra ley de la misma categoría reemplaza ley y modificador.
    const second = runBill(
      first.country,
      first.parliament,
      makeBill("edu_mixed", "education"),
    );
    expect(second.final.status).toBe("promulgated");
    expect(second.parliament.activeLaws.education).toBe("edu_mixed");
    const replacedModifiers = second.country.structuralModifiers.filter(
      (modifier) => modifier.id === lawModifierId("education"),
    );
    expect(replacedModifiers).toHaveLength(1);
    expect(replacedModifiers[0]?.effects).toEqual(catalog.edu_mixed?.effects);

    expect(JSON.stringify(colCountry)).toBe(countrySnapshot);
    expect(JSON.stringify(colParliament)).toBe(parliamentSnapshot);
    expect(JSON.stringify(bill)).toBe(billSnapshot);
  });

  it("un país sin Cámara Alta omite upper_chamber y promulga tras la Cámara Baja", () => {
    expect(rdmParliament.hasUpperChamber).toBe(false);
    const bill = makeBill("edu_market_vouchers", "education");
    const run = runBill(rdmCountry, rdmParliament, bill);

    expect(run.final.status).toBe("promulgated");
    expect(run.results).toHaveLength(15);
    const stages = new Set(
      run.results
        .map((result) => result.activeBill?.stage)
        .filter((stage): stage is NonNullable<typeof stage> => stage !== undefined),
    );
    expect(stages.has("lower_chamber")).toBe(true);
    expect(stages.has("upper_chamber")).toBe(false);
    expect(run.results.every((result) => result.support?.upperChamber === undefined)).toBe(
      true,
    );
    expect(run.parliament.activeLaws.education).toBe("edu_market_vouchers");
    expect(
      run.country.structuralModifiers.filter(
        (modifier) => modifier.id === lawModifierId("education"),
      ),
    ).toHaveLength(1);
  });
});

describe("stepLegislation — rechazo y negociación", () => {
  it("una reforma opuesta a la mayoría cae en votación, elimina el proyecto y penaliza moderadamente la aprobación", () => {
    const bill = makeBill("tax_flat_low", "tax_system");
    const initialApproval = colCountry.politics.governmentApproval;
    const run = runBill(colCountry, colParliament, bill);

    expect(run.final.status).toBe("rejected");
    expect(run.final.activeBill).toBeUndefined();
    expect("activeBill" in run.final).toBe(false);
    expect(run.activeBill).toBeUndefined();
    expect(run.results).toHaveLength(18);
    expect(run.final.support?.lowerChamber.passes).toBe(false);
    expect(run.final.support?.lowerChamber.supportProbability.value).toBeLessThan(50);

    expect(run.country.politics.governmentApproval).toBeCloseTo(
      initialApproval - ENGINE_CONFIG.legislation.rejectionApprovalPenalty,
      10,
    );
    expect(driverDelta(run.final.approvalMetric ?? { drivers: [] }, "bill_rejected")).toBeCloseTo(
      -ENGINE_CONFIG.legislation.rejectionApprovalPenalty,
      10,
    );
    expect(run.parliament.activeLaws.tax_system).toBe("tax_balanced_mixed");
    expect(
      run.country.structuralModifiers.some(
        (modifier) => modifier.id === lawModifierId("tax_system"),
      ),
    ).toBe(false);

    // Un bono de negociación suficiente inclina la Cámara Baja a favor.
    const law = catalog.tax_flat_low;
    if (!law) throw new Error("Falta tax_flat_low en el catálogo");
    const withoutBonus = estimateBillSupport(
      colCountry,
      colParliament,
      { ...bill, stage: "lower_chamber", supportBonus: 0 },
      law,
      ENGINE_CONFIG,
    );
    const withBonus = estimateBillSupport(
      colCountry,
      colParliament,
      { ...bill, stage: "lower_chamber", supportBonus: 0.1 },
      law,
      ENGINE_CONFIG,
    );
    expect(withoutBonus.lowerChamber.passes).toBe(false);
    expect(withBonus.lowerChamber.passes).toBe(true);
    expect(withBonus.lowerChamber.supportProbability.value).toBeGreaterThan(
      withoutBonus.lowerChamber.supportProbability.value + 9,
    );
  });
});

describe("estimateBillSupport — trazabilidad por facción y cámara", () => {
  it("el apoyo estimado refleja distancia ideológica, coalición, aprobación y supportBonus", () => {
    const law = catalog.edu_market_vouchers;
    const opposedLaw = catalog.tax_flat_low;
    if (!law || !opposedLaw) throw new Error("Faltan leyes del catálogo");
    const bill = makeBill("edu_market_vouchers", "education");
    const neutralCountry = withApproval(colCountry, 50);

    const baseline = estimateBillSupport(
      neutralCountry,
      colParliament,
      bill,
      law,
      ENGINE_CONFIG,
    );
    const lower = baseline.lowerChamber;
    expect(lower.supportProbability.previous).toBe(0);
    expect(lower.supportProbability.value).toBeGreaterThan(0);
    expect(lower.supportProbability.value).toBeLessThanOrEqual(100);
    expect(lower.factions).toHaveLength(colParliament.factions.length);
    expect(driverDelta(lower.supportProbability, "faction_base")).toBeCloseTo(50, 10);
    expect(driverDelta(lower.supportProbability, "ideology_distance")).toBeGreaterThan(0);
    const coalitionShare = colParliament.factions
      .filter((f) => f.inCoalition)
      .reduce((s, f) => s + f.lowerSeatsShare, 0);
    expect(driverDelta(lower.supportProbability, "coalition")).toBeCloseTo(coalitionShare * 8, 10);
    expect(driverDelta(lower.supportProbability, "support_bonus")).toBeUndefined();

    const coalitionFaction = lower.factions.find(
      (faction) => faction.factionId === "partido_conservador",
    );
    const oppositionFaction = lower.factions.find(
      (faction) => faction.factionId === "partido_liberal",
    );
    if (!coalitionFaction || !oppositionFaction) {
      throw new Error("Faltan facciones de COL");
    }
    expect(coalitionFaction.inCoalition).toBe(true);
    expect(oppositionFaction.inCoalition).toBe(false);
    expect(coalitionFaction.supportProbability.value).toBeGreaterThan(
      oppositionFaction.supportProbability.value,
    );
    expect(driverDelta(coalitionFaction.supportProbability, "coalition")).toBeCloseTo(8, 10);
    expect(driverDelta(oppositionFaction.supportProbability, "coalition")).toBeUndefined();
    expect(driverDelta(coalitionFaction.supportProbability, "loyalty")).toBeGreaterThan(0);

    const contributions = lower.factions.reduce(
      (sum, faction) => sum + faction.weightedContribution,
      0,
    );
    expect(contributions).toBeCloseTo(lower.supportProbability.value, 10);

    const opposed = estimateBillSupport(
      neutralCountry,
      colParliament,
      bill,
      opposedLaw,
      ENGINE_CONFIG,
    );
    expect(driverDelta(opposed.lowerChamber.supportProbability, "ideology_distance")).toBeLessThan(
      0,
    );
    expect(opposed.lowerChamber.supportProbability.value).toBeLessThan(
      lower.supportProbability.value,
    );

    const highApproval = estimateBillSupport(
      withApproval(neutralCountry, 60),
      colParliament,
      bill,
      law,
      ENGINE_CONFIG,
    );
    expect(driverDelta(highApproval.lowerChamber.supportProbability, "government_approval")).toBeCloseTo(
      2,
      10,
    );
    expect(highApproval.lowerChamber.supportProbability.value).toBeCloseTo(
      lower.supportProbability.value + 2,
      10,
    );

    const boosted = estimateBillSupport(
      neutralCountry,
      colParliament,
      { ...bill, supportBonus: 0.02 },
      law,
      ENGINE_CONFIG,
    );
    expect(driverDelta(boosted.lowerChamber.supportProbability, "support_bonus")).toBeCloseTo(
      2,
      10,
    );
    expect(boosted.lowerChamber.supportProbability.value).toBeCloseTo(
      lower.supportProbability.value + 2,
      10,
    );

    expect(baseline.upperChamber).toBeDefined();
    expect(baseline.upperChamber?.factions).toHaveLength(colParliament.factions.length);
  });

  it("recorta el apoyo saturado de cada facción antes de ponderar por escaños", () => {
    const law = catalog.health_mixed;
    if (!law) throw new Error("Falta health_mixed en el catálogo");
    const config = {
      ...ENGINE_CONFIG,
      legislation: { ...ENGINE_CONFIG.legislation, coalitionBonusPct: 16 },
    } as unknown as typeof ENGINE_CONFIG;
    const parliament: ParliamentState = {
      ...colParliament,
      hasUpperChamber: false,
      factions: [
        {
          id: "sat_high",
          name: "Facción saturada alta",
          ideology: { ...law.ideologyTarget },
          lowerSeatsShare: 0.5,
          upperSeatsShare: 0.5,
          loyalty: 100,
          inCoalition: true,
        },
        {
          id: "sat_low",
          name: "Facción saturada baja",
          ideology: { economic: -1, institutional: -1 },
          lowerSeatsShare: 0.5,
          upperSeatsShare: 0.5,
          loyalty: 0,
          inCoalition: false,
        },
      ],
    };
    const bill = makeBill("health_mixed", "health", { stage: "lower_chamber" });
    const lower = estimateBillSupport(
      withApproval(colCountry, 50),
      parliament,
      bill,
      law,
      config,
    ).lowerChamber;

    const high = lower.factions.find((faction) => faction.factionId === "sat_high")!;
    const low = lower.factions.find((faction) => faction.factionId === "sat_low")!;
    const rawSupport = (metric: typeof high.supportProbability): number =>
      metric.drivers.reduce(
        (sum, driver) => (driver.id === "range_cap" ? sum : sum + driver.delta),
        0,
      );

    expect(high.supportProbability.value).toBe(100);
    expect(low.supportProbability.value).toBe(0);
    expect(rawSupport(high.supportProbability)).toBeGreaterThan(120);
    expect(rawSupport(low.supportProbability)).toBeLessThan(0);

    const weightedSum = lower.factions.reduce(
      (sum, faction) => sum + faction.weightedContribution,
      0,
    );
    expect(lower.supportProbability.value).toBe(weightedSum);
    expect(lower.supportProbability.value).toBe(50);
    expect(Math.abs(lower.supportProbability.value - weightedSum)).toBeLessThan(1e-9);
    expect(lower.passes).toBe(false);
  });
});

describe("stepLegislation — casos borde, pureza y determinismo", () => {
  it("sin activeBill devuelve idle sin alterar país ni parlamento", () => {
    const countrySnapshot = JSON.stringify(colCountry);
    const parliamentSnapshot = JSON.stringify(colParliament);

    const result = stepLegislation(
      colCountry,
      colParliament,
      undefined,
      catalog,
      ENGINE_CONFIG,
    );
    expect(result.status).toBe("idle");
    expect(result.activeBill).toBeUndefined();
    expect("activeBill" in result).toBe(false);
    expect(result.support).toBeUndefined();
    expect(JSON.stringify(colCountry)).toBe(countrySnapshot);
    expect(JSON.stringify(colParliament)).toBe(parliamentSnapshot);
  });

  it("con factions vacío el apoyo es 0 finito y el proyecto cae sin división por cero", () => {
    const emptyParliament: ParliamentState = {
      ...colParliament,
      hasUpperChamber: false,
      factions: [],
    };
    const bill = makeBill("edu_public_universal", "education", {
      stage: "lower_chamber",
      weeksInStage: 4,
    });
    const result = stepLegislation(
      colCountry,
      emptyParliament,
      bill,
      catalog,
      ENGINE_CONFIG,
    );

    expect(result.status).toBe("rejected");
    expect(result.activeBill).toBeUndefined();
    const support = result.support?.lowerChamber.supportProbability;
    expect(support?.value).toBe(0);
    expect(Number.isFinite(support?.value)).toBe(true);
    expect(result.support?.lowerChamber.factions).toEqual([]);
    expect(result.support?.upperChamber).toBeUndefined();
  });

  it("no muta las entradas y aísla las mutaciones de la salida", () => {
    const bill = makeBill("edu_public_universal", "education", {
      weeksInStage: 2,
      concessionsApplied: ["apoyo_social"],
    });
    const countrySnapshot = JSON.stringify(colCountry);
    const parliamentSnapshot = JSON.stringify(colParliament);
    const billSnapshot = JSON.stringify(bill);

    const result = stepLegislation(
      colCountry,
      colParliament,
      bill,
      catalog,
      ENGINE_CONFIG,
    );
    expect(result.activeBill?.weeksInStage).toBe(3);
    expect(JSON.stringify(colCountry)).toBe(countrySnapshot);
    expect(JSON.stringify(colParliament)).toBe(parliamentSnapshot);
    expect(JSON.stringify(bill)).toBe(billSnapshot);

    if (!result.activeBill) throw new Error("Falta el proyecto activo");
    result.activeBill.weeksInStage = 99;
    result.activeBill.concessionsApplied?.push("mutada");
    expect(bill.weeksInStage).toBe(2);
    expect(bill.concessionsApplied).toEqual(["apoyo_social"]);

    result.parliament.activeLaws.education = "mutada";
    result.country.politics.governmentApproval = 99;
    result.country.structuralModifiers[0]!.effects.stability = 999;
    expect(colParliament.activeLaws.education).toBe("edu_mixed");
    expect(colCountry.politics.governmentApproval).toBe(
      JSON.parse(countrySnapshot).politics.governmentApproval,
    );
    expect(colCountry.structuralModifiers[0]?.effects.stability).toBe(
      JSON.parse(countrySnapshot).structuralModifiers[0].effects.stability,
    );
  });

  it("es determinista ante las mismas entradas", () => {
    const bill = makeBill("health_public_universal", "health");
    const first = runBill(colCountry, colParliament, bill);
    const second = runBill(colCountry, colParliament, bill);

    expect(JSON.stringify(second.results)).toBe(JSON.stringify(first.results));
    expect(JSON.stringify(second.country)).toBe(JSON.stringify(first.country));
    expect(JSON.stringify(second.parliament)).toBe(JSON.stringify(first.parliament));
  });

  it("rechaza valores no finitos y leyes desconocidas con RangeError", () => {
    const bill = makeBill("edu_public_universal", "education");
    expect(() =>
      stepLegislation(
        colCountry,
        colParliament,
        { ...bill, supportBonus: Number.NaN },
        catalog,
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
    expect(() =>
      stepLegislation(
        colCountry,
        colParliament,
        { ...bill, lawId: "ley_inexistente" },
        catalog,
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
    expect(() =>
      stepLegislation(
        colCountry,
        colParliament,
        { ...bill, category: "health" },
        catalog,
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
  });

  it("rechaza upper_chamber cuando el parlamento no tiene cámara alta", () => {
    const bill = makeBill("edu_market_vouchers", "education", {
      stage: "upper_chamber",
    });
    expect(() =>
      stepLegislation(rdmCountry, rdmParliament, bill, catalog, ENGINE_CONFIG),
    ).toThrow(RangeError);
  });

  it("indexa y busca leyes sin colisionar con claves heredadas de Object.prototype", () => {
    const base = catalog.health_mixed;
    if (!base) throw new Error("Falta health_mixed en el catálogo");
    const customCatalog = indexReformCatalog([
      base,
      { ...base, id: "toString" },
      { ...base, id: "constructor" },
    ]);
    expect(customCatalog["toString"]?.id).toBe("toString");
    expect(customCatalog["constructor"]?.id).toBe("constructor");
    expect(() =>
      stepLegislation(
        colCountry,
        colParliament,
        makeBill("hasOwnProperty", "health"),
        customCatalog,
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
  });
});

describe("applyActiveLawModifiers", () => {
  it("instala los modificadores de las leyes activas sin duplicar ni mutar el país", () => {
    const snapshot = JSON.stringify(colCountry);
    const applied = applyActiveLawModifiers(colCountry, colParliament.activeLaws);
    expect(JSON.stringify(colCountry)).toBe(snapshot);

    for (const [category, lawId] of Object.entries(colParliament.activeLaws)) {
      const law = catalog[lawId];
      if (!law) throw new Error(`Falta la ley ${lawId}`);
      const modifiers = applied.structuralModifiers.filter(
        (modifier) => modifier.id === lawModifierId(category as ReformCategoryId),
      );
      expect(modifiers).toHaveLength(1);
      expect(modifiers[0]?.effects).toEqual(law.effects);
    }
    expect(
      applied.structuralModifiers.some((modifier) => modifier.id === "col_internal_conflict"),
    ).toBe(true);

    const idempotent = applyActiveLawModifiers(applied, colParliament.activeLaws);
    expect(idempotent).toEqual(applied);

    const replaced = applyActiveLawModifiers(applied, {
      ...colParliament.activeLaws,
      education: "edu_public_universal",
    });
    const educationModifiers = replaced.structuralModifiers.filter(
      (modifier) => modifier.id === lawModifierId("education"),
    );
    expect(educationModifiers).toHaveLength(1);
    expect(educationModifiers[0]?.effects).toEqual(catalog.edu_public_universal?.effects);
  });
});
