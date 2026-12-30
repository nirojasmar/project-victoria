import { afterEach, describe, expect, it } from "vitest";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import {
  canStartMegaproject,
  CountryProfileSchema,
  createDefaultMegaprojectCatalog,
  PendingInteractiveEventSchema,
  type MegaprojectId,
} from "@victoria/engine";
import {
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";
import { isSimulationRequest } from "../src/worker/protocol";

const SEED = "victoria-capa-1";
const PLAYER = "ARG";

let clients: SimulationClient[] = [];

function makeClient(): SimulationClient {
  const client = createSimulationClient({ inMemory: true });
  clients.push(client);
  return client;
}

afterEach(() => {
  for (const client of clients) client.dispose();
  clients = [];
});

async function expectInvalid(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code: "INVALID_REQUEST" });
}

function feasibleProject(state: Awaited<ReturnType<SimulationClient["initWorld"]>>) {
  const country = state.world.countries[PLAYER]!;
  const discrete = state.world.discretePolicies?.[PLAYER] ?? country.discretePolicies;
  const laws = (state.world.politicsV2?.[PLAYER] ?? country.politicsV2)?.enactedLaws;
  const catalog = createDefaultMegaprojectCatalog();
  for (const region of country.regions ?? []) {
    for (const definition of Object.values(catalog)) {
      const check = canStartMegaproject(
        country,
        country.regions ?? [],
        { regionId: region.id, definitionId: definition.id as MegaprojectId },
        {
          tick: state.world.tick,
          ...(discrete !== undefined ? { discretePolicies: discrete } : {}),
          ...(laws !== undefined ? { enactedLaws: laws } : {}),
          catalog,
        },
      );
      if (check.ok) return { regionId: region.id, definitionId: definition.id };
    }
  }
  return undefined;
}

describe("protocolo Worker Capa 1", () => {
  it("valida estrictamente las nuevas peticiones tipadas", () => {
    const valid = [
      { type: "STEP_WEEKS", requestId: "r1", payload: { count: 2 } },
      { type: "APPLY_DISCRETE_POLICY", requestId: "r2", payload: { patch: { taxLevel: "high" } } },
      {
        type: "START_MEGAPROJECT",
        requestId: "r3",
        payload: { regionId: "arg_buenos_aires", definitionId: "rail_corridor" },
      },
      {
        type: "CANCEL_MEGAPROJECT",
        requestId: "r4",
        payload: { regionId: "arg_buenos_aires", instanceId: "x" },
      },
      { type: "START_REFORM", requestId: "r5", payload: { lawId: "tax_progressive_direct" } },
      {
        type: "REFORM_ACTION",
        requestId: "r6",
        payload: {
          action: {
            type: "concession",
            partyId: "p",
            budgetBlock: "welfare",
            minBudgetLevel: "expansion",
          },
        },
      },
      {
        type: "APPOINT_MINISTER",
        requestId: "r7",
        payload: { portfolio: "finance", ministerId: "m" },
      },
      { type: "DISMISS_MINISTER", requestId: "r8", payload: { portfolio: "finance" } },
      {
        type: "SET_MINISTER_MANDATE",
        requestId: "r9",
        payload: { portfolio: "finance", mandate: "balanced_growth" },
      },
      {
        type: "SET_MINISTER_DELEGATION",
        requestId: "r10",
        payload: { portfolio: "finance", delegated: true },
      },
      { type: "CONSOLIDATE_REGIME", requestId: "r11", payload: {} },
      { type: "ROLLBACK_AUTOCRATIC_MEASURES", requestId: "r12", payload: {} },
      { type: "RESOLVE_EVENT", requestId: "r13", payload: { instanceId: "e", optionId: "o" } },
    ];
    for (const request of valid) {
      expect(isSimulationRequest(request), request.type).toBe(true);
    }
    expect(
      isSimulationRequest({ type: "STEP_WEEKS", requestId: "x", payload: { count: 0 } }),
    ).toBe(false);
    expect(
      isSimulationRequest({
        type: "APPLY_DISCRETE_POLICY",
        requestId: "x",
        payload: { patch: { taxLevel: "impossible" } },
      }),
    ).toBe(false);
    expect(
      isSimulationRequest({
        type: "REFORM_ACTION",
        requestId: "x",
        payload: { action: { type: "concession", partyId: "p", budgetBlock: "x", minBudgetLevel: "y" } },
      }),
    ).toBe(false);
    expect(
      isSimulationRequest({
        type: "APPOINT_MINISTER",
        requestId: "x",
        payload: { portfolio: "unknown", ministerId: "m" },
      }),
    ).toBe(false);
  });

  it("STEP_WEEKS avanza semanas y aplica palancas discretas tipadas", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const stepped = await client.stepWeeks!({
      count: 3,
      playerDecisions: { [PLAYER]: {} },
    });
    expect(stepped.world.tick).toBe(3);
    expect(initial.world.tick).toBe(0);

    const applied = await client.applyDiscretePolicy!({
      patch: { tradeStance: "protectionism" },
    });
    expect(applied.world.discretePolicies?.[PLAYER]?.tradeStance).toBe("protectionism");
    expect(applied.world.countries[PLAYER]?.discretePolicies?.tradeStance).toBe("protectionism");
    const afterTick = await client.stepWeeks!({
      count: 1,
      playerDecisions: { [PLAYER]: {} },
    });
    expect(afterTick.world.countries[PLAYER]?.trade.avgTariffRate).toBeCloseTo(0.14, 6);
    await expectInvalid(client.applyDiscretePolicy!({ patch: { taxLevel: "nope" } as never }));
  });

  it("inicia y cancela megaproyectos actualizando regiones y deuda", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const project = feasibleProject(initial);
    expect(project).toBeDefined();
    if (project === undefined) return;
    const debtBefore = initial.world.countries[PLAYER]!.fiscal.debtBillionsUsd;
    const started = await client.startMegaproject!(project);
    const region = started.world.countries[PLAYER]?.regions?.find(
      (candidate) => candidate.id === project.regionId,
    );
    expect(region?.megaprojects).toHaveLength(1);
    expect(started.world.countries[PLAYER]!.fiscal.debtBillionsUsd).toBeGreaterThan(debtBefore);
    const instanceId = region!.megaprojects[0]!.instanceId;

    const cancelled = await client.cancelMegaproject!({
      regionId: project.regionId,
      instanceId,
    });
    expect(
      cancelled.world.countries[PLAYER]?.regions
        ?.find((candidate) => candidate.id === project.regionId)
        ?.megaprojects.find((candidate) => candidate.instanceId === instanceId),
    ).toBeUndefined();
    await expectInvalid(
      client.cancelMegaproject!({ regionId: project.regionId, instanceId: "missing" }),
    );
  });

  it("inicia una reforma y ejecuta concesión, soborno y retirada", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const started = await client.startReform!({ lawId: "tax_progressive_direct" });
    const politics = started.world.politicsV2?.[PLAYER];
    expect(politics?.activeReform?.lawId).toBe("tax_progressive_direct");

    const snapshot = structuredClone(await client.getSaveSnapshot());
    const active = snapshot.world.politicsV2?.[PLAYER]?.activeReform;
    if (!active || !snapshot.world.politicsV2?.[PLAYER]) throw new Error("Reforma ausente");
    snapshot.world.politicsV2[PLAYER] = {
      ...snapshot.world.politicsV2[PLAYER]!,
      activeReform: { ...active, phase: "debate", weeksInPhase: 0, targetPhaseWeeks: 8 },
    };
    const debate = await client.loadSave(snapshot);
    const partyId = debate.world.politicsV2?.[PLAYER]?.parties[1]?.id;
    if (partyId === undefined) throw new Error("Partido ausente");
    const concessed = await client.reformAction!({
      action: {
        type: "concession",
        partyId,
        budgetBlock: "welfare",
        minBudgetLevel: "expansion",
      },
    });
    expect(
      concessed.world.politicsV2?.[PLAYER]?.activeReform?.concessions.length,
    ).toBeGreaterThan(0);

    const debtBefore = concessed.world.countries[PLAYER]!.fiscal.debtBillionsUsd;
    const bribed = await client.reformAction!({ action: { type: "bribe" } });
    expect(
      bribed.world.politicsV2?.[PLAYER]?.activeReform?.bribeCount,
    ).toBeGreaterThan(0);
    expect(bribed.world.countries[PLAYER]!.fiscal.debtBillionsUsd).toBeGreaterThan(debtBefore);

    const withdrawn = await client.reformAction!({ action: { type: "withdraw" } });
    expect(withdrawn.world.politicsV2?.[PLAYER]?.activeReform).toBeUndefined();
    await expectInvalid(client.reformAction!({ action: { type: "unknown" } as never }));
  });

  it("nombra, configura y destituye ministros v2", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const current = initial.world.cabinetV2?.[PLAYER]?.finance?.minister;
    if (!current) throw new Error("Ministro de finanzas ausente");
    const rawProfile = RAW_COUNTRY_PROFILES.find((candidate) => candidate.id === PLAYER);
    const profile = rawProfile !== undefined ? CountryProfileSchema.parse(rawProfile) : undefined;
    const alternative = profile?.cabinetPool?.find(
      (candidate) => candidate.portfolio === "finance" && candidate.id !== current.id,
    );
    expect(alternative).toBeDefined();
    if (!alternative) return;

    const appointed = await client.appointMinister!({
      portfolio: "finance",
      ministerId: alternative.id,
      mandate: "balanced_growth",
    });
    expect(appointed.world.cabinetV2?.[PLAYER]?.finance?.minister.id).toBe(alternative.id);

    const mandate = await client.setMinisterMandate!({
      portfolio: "finance",
      mandate: "balanced_growth",
    });
    expect(mandate.world.cabinetV2?.[PLAYER]?.finance?.mandate).toBe("balanced_growth");

    const delegated = await client.setMinisterDelegation!({
      portfolio: "finance",
      delegated: true,
    });
    expect(delegated.world.cabinetV2?.[PLAYER]?.finance?.delegated).toBe(true);

    const dismissed = await client.dismissMinister!({ portfolio: "finance" });
    expect(dismissed.world.cabinetV2?.[PLAYER]?.finance).toBeUndefined();
    await expectInvalid(
      client.setMinisterMandate!({ portfolio: "finance", mandate: "bad_mandate" }),
    );
  });

  it("consolida y revierte el régimen, y resuelve eventos interactivos", async () => {
    const client = makeClient();
    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const snapshot = structuredClone(await client.getSaveSnapshot());
    const politics = snapshot.world.politicsV2?.[PLAYER];
    if (!politics) throw new Error("Política v2 ausente");
    snapshot.world.politicsV2 = {
      ...snapshot.world.politicsV2,
      [PLAYER]: { ...politics, autocraticDrift: 90 },
    };
    snapshot.world.countries[PLAYER] = {
      ...snapshot.world.countries[PLAYER]!,
      politicsV2: { ...politics, autocraticDrift: 90 },
    };
    await client.loadSave(snapshot);
    const consolidated = await client.consolidateRegime!();
    expect(consolidated.world.politicsV2?.[PLAYER]?.regimeType).toBe("hybrid");
    const restored = await client.rollbackAutocraticMeasures!();
    expect(restored.world.politicsV2?.[PLAYER]?.regimeType).toBe("democracy");

    const eventSnapshot = structuredClone(await client.getSaveSnapshot());
    const pending = PendingInteractiveEventSchema.parse({
      instanceId: "event-test:ARG:0",
      eventId: "event-test",
      countryId: PLAYER,
      tick: eventSnapshot.world.tick,
      date: "2000-01",
      title: "Evento de prueba",
      description: "Evento pendiente para probar RESOLVE_EVENT.",
      category: "politics",
      options: [
        {
          id: "accept",
          label: "Aceptar",
          description: "Acepta.",
          tradeoffSummary: "Sin coste.",
          effects: {},
        },
        {
          id: "reject",
          label: "Rechazar",
          description: "Rechaza.",
          tradeoffSummary: "Sin coste.",
          effects: {},
        },
      ],
    });
    eventSnapshot.world.pendingEvents = [pending];
    eventSnapshot.world.resolvedEvents = [];
    await client.loadSave(eventSnapshot);
    const resolved = await client.resolveEvent!({
      instanceId: pending.instanceId,
      optionId: "accept",
    });
    expect(resolved.world.pendingEvents).toHaveLength(0);
    expect(resolved.world.resolvedEvents?.some((entry) => entry.instanceId === pending.instanceId)).toBe(
      true,
    );
    await expectInvalid(
      client.resolveEvent!({ instanceId: "missing", optionId: "accept" }),
    );
  });
});

describe("protocolo Worker Capa 2", () => {
  it("valida estrictamente las peticiones de Capa 2", () => {
    const valid = [
      {
        type: "SELECT_TECH",
        requestId: "t1",
        payload: { branch: "economy_industry", techId: "tech_e1_renewable_energy" },
      },
      {
        type: "START_UNIQUE_MEGAPROJECT",
        requestId: "t2",
        payload: { definitionId: "col_tunel_la_linea" },
      },
      {
        type: "APPLY_DIPLOMATIC_ACTION",
        requestId: "t3",
        payload: {
          action: { type: "setDiplomaticMission", actorId: "ARG", targetId: "USA", mission: "improve" },
        },
      },
      {
        type: "APPLY_CYBER_ACTION",
        requestId: "t4",
        payload: { action: { type: "setCyberPosture", actorId: "ARG", posture: "hardened" } },
      },
    ];
    for (const request of valid) {
      expect(isSimulationRequest(request), request.type).toBe(true);
    }
    expect(
      isSimulationRequest({
        type: "SELECT_TECH",
        requestId: "x",
        payload: { branch: "invalid_branch", techId: "tech_e1_renewable_energy" },
      }),
    ).toBe(false);
    expect(
      isSimulationRequest({
        type: "START_UNIQUE_MEGAPROJECT",
        requestId: "x",
        payload: { definitionId: "" },
      }),
    ).toBe(false);
    expect(
      isSimulationRequest({
        type: "APPLY_DIPLOMATIC_ACTION",
        requestId: "x",
        payload: { action: { type: "unknown" } },
      }),
    ).toBe(false);
    expect(
      isSimulationRequest({
        type: "APPLY_CYBER_ACTION",
        requestId: "x",
        payload: { action: { type: "launchCyberOperation", actorId: "ARG" } },
      }),
    ).toBe(false);
  });

  it("SELECT_TECH inicia investigación en la rama ofrecida y rechaza elecciones inválidas", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const techState = initial.world.technology?.[PLAYER];
    expect(techState).toBeDefined();
    const techId = techState?.offeredChoicesByBranch.economy_industry[0];
    if (!techId) throw new Error("Sin opciones tecnológicas iniciales");
    const selected = await client.selectTech!({
      branch: "economy_industry",
      techId,
    });
    expect(
      selected.world.technology?.[PLAYER]?.activeResearchByBranch.economy_industry?.techId,
    ).toBe(techId);
    expect(selected.world.countries[PLAYER]?.unlockedTechIds).toEqual(
      selected.world.technology?.[PLAYER]?.unlockedTechIds,
    );
    await expectInvalid(client.selectTech!({ branch: "economy_industry", techId: "nope" }));
    await expectInvalid(
      client.selectTech!({ branch: "economy_industry", techId: techId }),
    );
  });

  it("START_UNIQUE_MEGAPROJECT inicia la Obra Única del país, cobra el coste inicial y rechaza duplicados", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: "COL" });
    const debtBefore = initial.world.countries.COL!.fiscal.debtBillionsUsd;
    const started = await client.startUniqueMegaproject!({
      definitionId: "col_tunel_la_linea",
    });
    const bogota = started.world.countries.COL?.regions?.find(
      (region) => region.id === "col_bogota",
    );
    expect(
      bogota?.megaprojects.some(
        (project) => (project.definitionId as string) === "col_tunel_la_linea",
      ),
    ).toBe(true);
    expect(started.world.countries.COL!.fiscal.debtBillionsUsd).toBeGreaterThan(debtBefore);
    await expectInvalid(
      client.startUniqueMegaproject!({ definitionId: "col_tunel_la_linea" }),
    );
    await expectInvalid(client.startUniqueMegaproject!({ definitionId: "missing" }));
  });

  it("APPLY_DIPLOMATIC_ACTION actualiza relaciones y recursos estratégicos", async () => {
    const client = makeClient();
    await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const result = await client.applyDiplomaticAction!({
      action: {
        type: "setDiplomaticMission",
        actorId: PLAYER,
        targetId: "USA",
        mission: "improve",
      },
    });
    expect(result.world.diplomacy?.relations["ARG:USA"]?.activeMission).toBe("improve");
    expect(result.world.strategicResources).toBeDefined();
    await expectInvalid(
      client.applyDiplomaticAction!({
        action: { type: "setDiplomaticMission", actorId: PLAYER, targetId: "USA", mission: "nope" } as never,
      }),
    );
  });

  it("APPLY_CYBER_ACTION cambia postura y exige tecnología para lanzar operaciones", async () => {
    const client = makeClient();
    const initial = await client.initWorld({ seed: SEED, mode: "sandbox", playerCountryId: PLAYER });
    const posture = await client.applyCyberAction!({
      action: { type: "setCyberPosture", actorId: PLAYER, posture: "hardened" },
    });
    expect(posture.world.cyber?.byCountry[PLAYER]?.defensePosture).toBe("hardened");
    await expectInvalid(
      client.applyCyberAction!({
        action: {
          type: "launchCyberOperation",
          actorId: PLAYER,
          targetCountryId: "USA",
          opType: "tech_espionage",
        },
      }),
    );
    const snapshot = structuredClone(await client.getSaveSnapshot());
    const techState = snapshot.world.technology?.[PLAYER];
    if (!techState) throw new Error("Tecnología ausente");
    const unlockedTechIds = [...new Set([...techState.unlockedTechIds, "tech_e1_cyber_defense"])];
    snapshot.world.technology![PLAYER] = { ...techState, unlockedTechIds };
    snapshot.world.countries[PLAYER] = {
      ...snapshot.world.countries[PLAYER]!,
      unlockedTechIds,
    };
    await client.loadSave(snapshot);
    const launched = await client.applyCyberAction!({
      action: {
        type: "launchCyberOperation",
        actorId: PLAYER,
        targetCountryId: "USA",
        opType: "tech_espionage",
      },
    });
    expect(launched.world.cyber?.byCountry[PLAYER]?.activeOperations).toHaveLength(1);
    expect(initial.world.cyber?.byCountry[PLAYER]?.activeOperations).toHaveLength(0);
  });
});
