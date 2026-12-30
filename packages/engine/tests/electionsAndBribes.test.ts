import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import RDM from "../../data/countries/RDM.json";
import { RAW_DYNAMIC_EVENTS } from "@victoria/data";
import { ENGINE_CONFIG } from "../src/config/constants";
import { createInitialState } from "../src/core/initState";
import { createRng } from "../src/core/rng";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { InboxMessageSchema } from "../src/schema/inbox";
import { DynamicEventCatalogSchema } from "../src/schema/interactiveEvents";
import type {
  ActiveBill,
  ParliamentState,
  PoliticalFaction,
  ReformCategoryId,
} from "../src/schema/politicsLaws";
import {
  LEGISLATIVE_CORRUPTION_FLAG,
  applyLegislativeAction,
  createDefaultReformCatalog,
  estimateBillSupport,
  stepLegislation,
} from "../src/systems/legislation";
import { stepElections } from "../src/systems/elections";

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

function makeBill(
  lawId: string,
  category: ReformCategoryId,
  overrides: Partial<ActiveBill> = {},
): ActiveBill {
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

function coalitionLowerShare(factions: readonly PoliticalFaction[]): number {
  return factions.reduce(
    (sum, faction) => sum + (faction.inCoalition ? faction.lowerSeatsShare : 0),
    0,
  );
}

describe("acciones legislativas", () => {
  it("propone una ley y la deja en estudio", () => {
    const result = applyLegislativeAction(
      colCountry,
      colParliament,
      undefined,
      { type: "propose_law", lawId: "edu_public_universal" },
      { catalog },
    );
    expect(result.applied).toBe(true);
    expect(result.activeBill).toBeDefined();
    expect(result.activeBill!.stage).toBe("study");
    expect(result.activeBill!.weeksInStage).toBe(0);
    expect(result.activeBill!.scandalRisk).toBe(0);
  });

  it("no propone una ley si ya hay un proyecto o la ley está activa", () => {
    const existing = makeBill("edu_public_universal", "education");
    const withBill = applyLegislativeAction(
      colCountry,
      colParliament,
      existing,
      { type: "propose_law", lawId: "tax_flat_low" },
      { catalog },
    );
    expect(withBill.applied).toBe(false);
    expect(withBill.reason).toBe("active_bill_exists");

    const activeParliament: ParliamentState = {
      ...colParliament,
      activeLaws: { ...colParliament.activeLaws, education: "edu_public_universal" },
    };
    const alreadyActive = applyLegislativeAction(
      colCountry,
      activeParliament,
      undefined,
      { type: "propose_law", lawId: "edu_public_universal" },
      { catalog },
    );
    expect(alreadyActive.applied).toBe(false);
    expect(alreadyActive.reason).toBe("law_already_active");
  });

  it("retira el proyecto con un coste menor de aprobación", () => {
    const bill = makeBill("edu_public_universal", "education", { stage: "debate" });
    const result = applyLegislativeAction(colCountry, colParliament, bill, {
      type: "withdraw_bill",
    });
    expect(result.applied).toBe(true);
    expect(result.activeBill).toBeUndefined();
    expect(result.approvalMetric).toBeDefined();
    expect(result.approvalMetric!.value).toBe(
      colCountry.politics.governmentApproval - ENGINE_CONFIG.legislation.withdrawApprovalPenalty,
    );
    expect(result.approvalMetric!.drivers.some((driver) => driver.id === "bill_withdrawn")).toBe(
      true,
    );
    expect(ENGINE_CONFIG.legislation.withdrawApprovalPenalty).toBeLessThan(
      ENGINE_CONFIG.legislation.rejectionApprovalPenalty,
    );
  });

  it("una concesión compra apoyo sin riesgo de escándalo durante 24 semanas", () => {
    const bill = makeBill("edu_public_universal", "education", { stage: "debate" });
    const result = applyLegislativeAction(
      colCountry,
      colParliament,
      bill,
      { type: "offer_concession", factionId: "partido_liberal" },
      { catalog },
    );
    expect(result.applied).toBe(true);
    expect(result.activeBill!.supportBonus).toBeCloseTo(
      ENGINE_CONFIG.legislation.concessionSupportBonus,
      12,
    );
    expect(result.activeBill!.concessionsApplied).toEqual(["partido_liberal"]);
    expect(result.activeBill!.scandalRisk).toBe(0);
    expect(result.concession!.durationWeeks).toBe(24);
    expect(result.concession!.modifier.isRemovable).toBe(true);

    const duplicate = applyLegislativeAction(
      colCountry,
      colParliament,
      result.activeBill,
      { type: "offer_concession", factionId: "partido_liberal" },
      { catalog },
    );
    expect(duplicate.applied).toBe(false);
    expect(duplicate.reason).toBe("concession_already_applied");
  });

  it("un soborno sube más el apoyo pero dispara el riesgo, sobre todo con baja integridad", () => {
    const bill = makeBill("edu_public_universal", "education", { stage: "debate" });
    const normal = applyLegislativeAction(
      colCountry,
      colParliament,
      bill,
      { type: "bribe_faction", factionId: "izquierda_democratica" },
      { catalog, cabinetIntegrity: ENGINE_CONFIG.legislation.bribeCabinetIntegrityNeutral },
    );
    expect(normal.applied).toBe(true);
    expect(normal.activeBill!.supportBonus).toBeCloseTo(
      ENGINE_CONFIG.legislation.bribeSupportBonus,
      12,
    );
    expect(normal.activeBill!.bribeCount).toBe(1);
    expect(normal.bribeCostBillionsUsd).toBe(ENGINE_CONFIG.legislation.bribeCostBillionsUsd);
    expect(normal.activeBill!.scandalRisk).toBeCloseTo(
      ENGINE_CONFIG.legislation.bribeScandalRiskIncrement,
      12,
    );

    const corrupt = applyLegislativeAction(
      colCountry,
      colParliament,
      bill,
      { type: "bribe_faction", factionId: "izquierda_democratica" },
      { catalog, cabinetIntegrity: 0 },
    );
    expect(corrupt.activeBill!.scandalRisk).toBeGreaterThan(normal.activeBill!.scandalRisk);
  });

  it("la integridad alta del gabinete reduce el riesgo de escándalo del soborno", () => {
    const bill = makeBill("edu_public_universal", "education", { stage: "debate" });
    const bribeWithIntegrity = (cabinetIntegrity: number) =>
      applyLegislativeAction(
        colCountry,
        colParliament,
        bill,
        { type: "bribe_faction", factionId: "izquierda_democratica" },
        { catalog, cabinetIntegrity },
      );
    const low = bribeWithIntegrity(20);
    const neutral = bribeWithIntegrity(50);
    const high = bribeWithIntegrity(90);
    expect(low.activeBill!.scandalRisk).toBeGreaterThan(neutral.activeBill!.scandalRisk);
    expect(high.activeBill!.scandalRisk).toBeLessThan(neutral.activeBill!.scandalRisk);
    expect(neutral.activeBill!.scandalRisk).toBeCloseTo(
      ENGINE_CONFIG.legislation.bribeScandalRiskIncrement,
      12,
    );
  });

  it("sobornar mejora la probabilidad de aprobar una ley impopular", () => {
    const law = catalog["tax_flat_low"]!;
    const bill = makeBill("tax_flat_low", "tax_system", { stage: "lower_chamber" });
    const before = estimateBillSupport(colCountry, colParliament, bill, law, ENGINE_CONFIG);
    expect(before.lowerChamber.passes).toBe(false);

    let bribed = bill;
    let country = colCountry;
    for (let index = 0; index < 3; index += 1) {
      const result = applyLegislativeAction(
        country,
        colParliament,
        bribed,
        { type: "bribe_faction", factionId: "partido_liberal" },
        { catalog },
      );
      expect(result.applied).toBe(true);
      bribed = result.activeBill!;
      country = result.country;
    }
    const after = estimateBillSupport(country, colParliament, bribed, law, ENGINE_CONFIG);
    expect(after.lowerChamber.supportProbability.value).toBeGreaterThan(
      before.lowerChamber.supportProbability.value,
    );
    expect(after.lowerChamber.passes).toBe(true);
    expect(bribed.bribeCount).toBe(3);
  });
});

describe("escándalo de corrupción legislativa", () => {
  it("una semilla fija hace estallar el escándalo y hunde aprobación y estabilidad", () => {
    const bill = makeBill("edu_public_universal", "education", {
      stage: "debate",
      scandalRisk: 1,
    });
    const rng = createRng(1);
    const result = stepLegislation(
      colCountry,
      colParliament,
      bill,
      catalog,
      ENGINE_CONFIG,
      undefined,
      rng,
      { tick: 10, date: "10 de enero" },
    );
    expect(result.scandal).toBeDefined();
    expect(result.scandal!.flag).toBe(LEGISLATIVE_CORRUPTION_FLAG);
    expect(result.country.politics.governmentApproval).toBe(
      Math.max(
        ENGINE_CONFIG.politics.minIndex,
        colCountry.politics.governmentApproval -
          ENGINE_CONFIG.legislation.scandalApprovalPenalty,
      ),
    );
    expect(result.country.politics.socialStability).toBeLessThan(
      colCountry.politics.socialStability,
    );
    expect(result.activeBill!.scandalRisk).toBe(0);
    expect(InboxMessageSchema.safeParse(result.scandal!.message).success).toBe(true);
    expect(result.scandal!.message.linkedEventId).toBeUndefined();
  });

  it("con la misma semilla sin erupción no altera el estado y sin rng es compatible", () => {
    const bill = makeBill("edu_public_universal", "education", {
      stage: "debate",
      scandalRisk: 1,
    });
    const noEruption = stepLegislation(
      colCountry,
      colParliament,
      bill,
      catalog,
      ENGINE_CONFIG,
      undefined,
      createRng(2),
      { tick: 10 },
    );
    expect(noEruption.scandal).toBeUndefined();
    expect(noEruption.country.politics.governmentApproval).toBe(
      colCountry.politics.governmentApproval,
    );

    const withoutRng = stepLegislation(colCountry, colParliament, bill, catalog, ENGINE_CONFIG);
    expect(withoutRng.scandal).toBeUndefined();
    expect(withoutRng.status).toBe("in_progress");
  });

  it("la cadena de escándalo está en el catálogo y valida", () => {
    const catalogData = DynamicEventCatalogSchema.parse(RAW_DYNAMIC_EVENTS);
    const chain = catalogData.events.filter(
      (event) => event.chainId === "legislative_corruption",
    );
    expect(chain.length).toBeGreaterThanOrEqual(2);
    const first = chain.find((event) => event.chainStep === 1)!;
    expect(first).toBeDefined();
    expect(first.requiresFlags).toContain(LEGISLATIVE_CORRUPTION_FLAG);
    expect(first.triggerConditions).toEqual([]);
    expect(first.weeklyProbability).toBe(1);
    expect(first.forbidsFlags).toContain("legislative_corruption_resolved");
    expect(chain.filter((event) => event.chainStep === 2).every((event) => event.isChainFollowUp)).toBe(
      true,
    );
  });
});

describe("ciclos electorales", () => {
  it("descuenta semanas y celebra elecciones al llegar a cero", () => {
    const parliament: ParliamentState = { ...colParliament, weeksUntilElection: 1 };
    const result = stepElections(
      colCountry,
      parliament,
      createRng(42),
      ENGINE_CONFIG,
      { tick: 96, date: "Elecciones generales" },
    );
    expect(result.held).toBe(true);
    expect(result.weeksUntilElection).toBe(colParliament.electionIntervalWeeks);
    expect(result.message).toBeDefined();
    expect(InboxMessageSchema.safeParse(result.message).success).toBe(true);
    expect(result.coalitionSeatChange).toBeDefined();
    expect(result.coalitionSeatChange!.value).toBeCloseTo(
      coalitionLowerShare(result.parliament.factions),
      12,
    );
    expect(result.coalitionSeatChange!.drivers.some((driver) => driver.id === "election_result")).toBe(
      true,
    );

    const lowerSum = result.parliament.factions.reduce(
      (sum, faction) => sum + faction.lowerSeatsShare,
      0,
    );
    const upperSum = result.parliament.factions.reduce(
      (sum, faction) => sum + faction.upperSeatsShare,
      0,
    );
    expect(Math.abs(lowerSum - 1)).toBeLessThan(1e-9);
    expect(Math.abs(upperSum - 1)).toBeLessThan(1e-9);
    for (const faction of result.parliament.factions) {
      expect(faction.lowerSeatsShare).toBeGreaterThanOrEqual(0);
      expect(faction.lowerSeatsShare).toBeLessThanOrEqual(1);
      expect(faction.upperSeatsShare).toBeGreaterThanOrEqual(0);
      expect(faction.upperSeatsShare).toBeLessThanOrEqual(1);
    }
  });

  it("un bucle de semanas decrementa el contador en el parlamento y celebra elecciones en la semana exacta", () => {
    const interval = colParliament.electionIntervalWeeks;
    const rng = createRng(123);
    let country = colCountry;
    let parliament = colParliament;
    for (let week = 1; week <= interval; week += 1) {
      const result = stepElections(country, parliament, rng, ENGINE_CONFIG, { tick: week });
      country = result.country;
      parliament = result.parliament;
      if (week < interval) {
        expect(result.held).toBe(false);
        expect(result.weeksUntilElection).toBe(interval - week);
        expect(result.parliament.weeksUntilElection).toBe(interval - week);
      } else {
        expect(result.held).toBe(true);
        expect(result.weeksUntilElection).toBe(interval);
        expect(result.parliament.weeksUntilElection).toBe(interval);
      }
    }
  });

  it("no hay elecciones en autocracia y no consume semanas", () => {
    const parliament: ParliamentState = {
      ...colParliament,
      regimeType: "autocracy",
      weeksUntilElection: 1,
    };
    const result = stepElections(colCountry, parliament, createRng(7), ENGINE_CONFIG);
    expect(result.held).toBe(false);
    expect(result.weeksUntilElection).toBe(1);
    expect(result.parliament.factions).toEqual(parliament.factions);
  });

  it("sin facciones deshabilita el calendario electoral sin reiniciar ni descontar semanas", () => {
    const parliament: ParliamentState = {
      ...colParliament,
      regimeType: "democracy",
      electionIntervalWeeks: 192,
      weeksUntilElection: 1,
      factions: [],
    };
    const snapshot = JSON.stringify(parliament);
    const result = stepElections(colCountry, parliament, createRng(7), ENGINE_CONFIG, {
      tick: 10,
    });
    expect(result.held).toBe(false);
    expect(result.weeksUntilElection).toBe(0);
    expect(result.parliament.weeksUntilElection).toBe(0);
    expect(result.message).toBeUndefined();
    expect(JSON.stringify(parliament)).toBe(snapshot);
  });

  it("mala macro y escándalo penalizan a la coalición gobernante", () => {
    const parliament: ParliamentState = { ...colParliament, weeksUntilElection: 1 };
    const baseline = stepElections(colCountry, parliament, createRng(11), ENGINE_CONFIG);

    const badCountry = {
      ...colCountry,
      politics: { ...colCountry.politics, governmentApproval: 10 },
      economy: {
        ...colCountry.economy,
        inflationRate: 0.25,
        unemploymentRate: 0.25,
      },
      lastMonthlyGdpGrowth: -0.01,
    };
    const punished = stepElections(
      badCountry,
      { ...colParliament, weeksUntilElection: 1 },
      createRng(11),
      ENGINE_CONFIG,
      { recentScandal: true },
    );

    expect(coalitionLowerShare(punished.parliament.factions)).toBeLessThan(
      coalitionLowerShare(baseline.parliament.factions),
    );
  });

  it("en híbridos la incumbencia favorece a la coalición frente a democracia", () => {
    const democracy = stepElections(
      colCountry,
      { ...colParliament, weeksUntilElection: 1, regimeType: "democracy" },
      createRng(12),
      ENGINE_CONFIG,
    );
    const hybrid = stepElections(
      colCountry,
      { ...colParliament, weeksUntilElection: 1, regimeType: "hybrid" },
      createRng(12),
      ENGINE_CONFIG,
    );
    expect(coalitionLowerShare(hybrid.parliament.factions)).toBeGreaterThan(
      coalitionLowerShare(democracy.parliament.factions),
    );
  });

  it("redistribuye sin cámara alta y conserva sumas y determinismo", () => {
    const parliament: ParliamentState = { ...rdmParliament, weeksUntilElection: 1 };
    const first = stepElections(rdmCountry, parliament, createRng(99), ENGINE_CONFIG, {
      tick: 30,
    });
    const second = stepElections(rdmCountry, parliament, createRng(99), ENGINE_CONFIG, {
      tick: 30,
    });
    const lowerSum = first.parliament.factions.reduce(
      (sum, faction) => sum + faction.lowerSeatsShare,
      0,
    );
    const upperSum = first.parliament.factions.reduce(
      (sum, faction) => sum + faction.upperSeatsShare,
      0,
    );
    expect(Math.abs(lowerSum - 1)).toBeLessThan(1e-9);
    expect(Math.abs(upperSum - 1)).toBeLessThan(1e-9);
    expect(first.parliament).toEqual(second.parliament);
    expect(first.message).toEqual(second.message);
  });

  it("no muta las entradas", () => {
    const parliament: ParliamentState = { ...colParliament, weeksUntilElection: 1 };
    const parliamentBefore = JSON.parse(JSON.stringify(parliament));
    const countryBefore = JSON.parse(JSON.stringify(colCountry));
    stepElections(colCountry, parliament, createRng(5), ENGINE_CONFIG, { tick: 1 });
    expect(parliament).toEqual(parliamentBefore);
    expect(colCountry).toEqual(countryBefore);
  });
});
