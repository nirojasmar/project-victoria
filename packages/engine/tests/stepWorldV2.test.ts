import { describe, expect, it } from "vitest";
import ARG from "../../data/countries/ARG.json";
import RDM from "../../data/countries/RDM.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema, type CountryProfile } from "../src/schema/countryProfile";
import { MegaprojectInstanceSchema } from "../src/schema/regions";
import type { MandatePromise, PoliticsV2State } from "../src/schema/reforms";
import type { WorldState } from "../src/schema/worldState";
import { canStartMegaproject, createDefaultMegaprojectCatalog } from "../src/systems/megaprojects";

const USA_PROFILE = CountryProfileSchema.parse(USA);
const ARG_PROFILE = CountryProfileSchema.parse(ARG);
const RDM_PROFILE = CountryProfileSchema.parse(RDM);

function makeWorld(
  profiles: readonly CountryProfile[] = [USA_PROFILE, RDM_PROFILE],
  options: { playerCountryId?: string; milestoneTick?: number; endTick?: number } = {},
): WorldState {
  return createInitialWorldState(profiles, {
    mode: "sandbox",
    difficulty: "standard",
    playerCountryId: options.playerCountryId ?? "USA",
    ...(options.milestoneTick !== undefined ? { milestoneTick: options.milestoneTick } : {}),
    ...(options.endTick !== undefined ? { endTick: options.endTick } : {}),
  });
}

function deterministicConfig(): EngineConfig {
  return {
    ...structuredClone(ENGINE_CONFIG),
    stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
  } as unknown as EngineConfig;
}

function findFeasibleProject(world: WorldState, countryId: string) {
  const country = world.countries[countryId]!;
  const discrete = world.discretePolicies?.[countryId] ?? country.discretePolicies;
  const laws = (world.politicsV2?.[countryId] ?? country.politicsV2)?.enactedLaws;
  const catalog = createDefaultMegaprojectCatalog();
  for (const region of country.regions ?? []) {
    for (const definition of Object.values(catalog)) {
      const check = canStartMegaproject(
        country,
        country.regions ?? [],
        { regionId: region.id, definitionId: definition.id },
        {
          tick: world.tick,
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

describe("stepWorld v2 — Capa 1", () => {
  it("inicializa y sincroniza bloques v2, horizontes y modificadores macro sin duplicar", () => {
    const world = makeWorld();
    expect(world.milestoneTick).toBe(480);
    expect(world.endTick).toBe(9600);
    expect(world.gameStatus).toMatchObject({
      status: "playing",
      milestoneTick: 480,
      endTick: 9600,
    });
    for (const id of world.countryOrder) {
      const country = world.countries[id]!;
      expect(world.discretePolicies?.[id]).toEqual(country.discretePolicies);
      expect(world.politicsV2?.[id]).toEqual(country.politicsV2);
      expect(world.cabinetV2?.[id]).toEqual(country.cabinetV2);
      expect(country.regions).toBeDefined();
      const macroIds = country.structuralModifiers
        .map((modifier) => modifier.id)
        .filter((modifierId) => modifierId.startsWith("macro_reform:"));
      expect(new Set(macroIds).size).toBe(macroIds.length);
    }
    const result = stepWorld(world, { USA: {} }, createRng("v2-init-sync"), {
      config: deterministicConfig(),
    });
    for (const id of world.countryOrder) {
      const country = result.world.countries[id]!;
      expect(result.world.discretePolicies?.[id]).toEqual(country.discretePolicies);
      expect(result.world.politicsV2?.[id]).toEqual(country.politicsV2);
      expect(result.world.cabinetV2?.[id]).toEqual(country.cabinetV2);
    }
  });

  it("aplica palancas discretas del jugador y respeta overrides legacy del mismo tick", () => {
    const world = makeWorld([ARG_PROFILE, RDM_PROFILE], { playerCountryId: "ARG" });
    const config = deterministicConfig();
    const patched = stepWorld(
      world,
      { ARG: { discretePolicyPatch: { tradeStance: "protectionism" } } },
      createRng("v2-discrete"),
      { config, playerCountryId: "ARG" },
    );
    expect(patched.world.countries.ARG?.discretePolicies?.tradeStance).toBe("protectionism");
    expect(patched.world.discretePolicies?.ARG?.tradeStance).toBe("protectionism");
    expect(patched.world.countries.ARG?.trade.avgTariffRate).toBeCloseTo(0.14, 6);

    const overridden = stepWorld(
      world,
      {
        ARG: {
          discretePolicyPatch: { tradeStance: "protectionism" },
          avgTariffRate: 0.2,
        },
      },
      createRng("v2-discrete-override"),
      { config, playerCountryId: "ARG" },
    );
    expect(overridden.world.countries.ARG?.discretePolicies?.tradeStance).toBe("protectionism");
    expect(overridden.world.countries.ARG?.trade.avgTariffRate).toBeCloseTo(0.2, 6);
  });

  it("la IA usa palancas discretas cuando el país no es el jugador", () => {
    const world = makeWorld([USA_PROFILE, ARG_PROFILE, RDM_PROFILE], {
      playerCountryId: "USA",
    });
    const config = deterministicConfig();
    const usa = world.countries.USA!;
    const stressed: WorldState = {
      ...world,
      countries: {
        ...world.countries,
        USA: {
          ...usa,
          fiscal: { ...usa.fiscal, debtToGdpRatio: 0.95, bondYield10y: 0.12 },
          economy: { ...usa.economy, inflationRate: 0.3 },
          lastFiscalBalanceBillions: -usa.economy.gdpBillionsUsd * 0.03,
        },
      },
    };
    const result = stepWorld(stressed, { ARG: {} }, createRng("v2-ai"), {
      config,
      playerCountryId: "ARG",
    });
    expect(result.world.countries.USA?.discretePolicies).toEqual(
      result.world.discretePolicies?.USA,
    );
    expect(result.report.aiActions.USA?.applied).toBe(true);
  });

  it("progresa, completa e inaugura megaproyectos con costos fiscales y mensajes al Buzón", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const config = deterministicConfig();
    const feasible = findFeasibleProject(world, "USA");
    expect(feasible).toBeDefined();
    if (feasible === undefined) return;

    const started = stepWorld(
      world,
      { USA: { startMegaproject: feasible } },
      createRng("v2-mega-start"),
      { config, playerCountryId: "USA" },
    );
    const region = started.world.countries.USA?.regions?.find(
      (candidate) => candidate.id === feasible.regionId,
    );
    expect(region?.megaprojects.length).toBeGreaterThan(0);
    expect(started.world.countries.USA?.lastFiscalBalanceBillions).toBeLessThan(0);

    const project = region!.megaprojects[0]!;
    const nearCompletion = {
      ...started.world,
      countries: {
        ...started.world.countries,
        USA: {
          ...started.world.countries.USA!,
          regions: started.world.countries.USA!.regions!.map((candidate) =>
            candidate.id === feasible.regionId
              ? {
                  ...candidate,
                  megaprojects: [
                    MegaprojectInstanceSchema.parse({
                      ...project,
                      phase: "phase_2_construction",
                      progressPct: 99,
                      totalWeeks: 1,
                      weeksElapsed: 0,
                    }),
                  ],
                }
              : candidate,
          ),
        },
      },
    };
    const completed = stepWorld(nearCompletion, { USA: {} }, createRng("v2-mega-complete"), {
      config,
      playerCountryId: "USA",
    });
    const completedProject = completed.world.countries.USA?.regions
      ?.find((candidate) => candidate.id === feasible.regionId)
      ?.megaprojects.find((candidate) => candidate.instanceId === project.instanceId);
    expect(completedProject?.phase).toBe("completed");
    expect(
      completed.world.inbox.some((message) => message.id.startsWith("megaproject_completed:")),
    ).toBe(true);
  });

  it("evalúa escándalos de ministros no delegados e incrementa recentScandals", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const baseConfig = deterministicConfig();
    const config: EngineConfig = {
      ...baseConfig,
      cabinetV2: {
        ...baseConfig.cabinetV2,
        scandal: { ...baseConfig.cabinetV2.scandal, hiddenCorruptWeeklyRisk: 1 },
      },
    } as unknown as EngineConfig;
    const usa = world.countries.USA!;
    const cabinet = world.cabinetV2!.USA!;
    const corruptCabinet = {
      ...cabinet,
      finance: {
        ...cabinet.finance!,
        delegated: false,
        lastActionTick: -1,
        minister: {
          ...cabinet.finance!.minister,
          integrity: 5,
          trait: "hidden_corrupt" as const,
        },
      },
    };
    const prepared: WorldState = {
      ...world,
      cabinetV2: { ...world.cabinetV2, USA: corruptCabinet },
      countries: {
        ...world.countries,
        USA: { ...usa, cabinetV2: corruptCabinet },
      },
    };
    const result = stepWorld(prepared, { USA: {} }, createRng("v2-scandal-nondelegated"), {
      config,
      playerCountryId: "USA",
    });
    expect(result.world.cabinetV2?.USA?.finance?.lastActionTick).toBe(-1);
    expect(result.world.politicsV2?.USA?.recentScandals).toBe(1);
    expect(
      result.world.inbox.some((message) => message.id.startsWith("cabinetV2:scandal:USA:")),
    ).toBe(true);
  });

  it("aplica cambios de política v2 y expone sus drivers de aprobación en el informe", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const config = deterministicConfig();
    const promiseId = "test_promise_education";
    const promise: MandatePromise = {
      id: promiseId,
      title: "Promesa de prueba",
      description: "Mantener expansión en educación y ciencia",
      requiredBudgetBlock: "educationScience",
      requiredBudgetMinLevel: "expansion",
      deadlineTick: 100,
      status: "active",
    };
    const basePolitics = world.politicsV2!.USA!;
    const politicsWithPromise: PoliticsV2State = {
      ...basePolitics,
      mandatePromises: [promise],
    };
    const usa = world.countries.USA!;
    const prepared: WorldState = {
      ...world,
      politicsV2: { ...world.politicsV2, USA: politicsWithPromise },
      countries: {
        ...world.countries,
        USA: {
          ...usa,
          politicsV2: politicsWithPromise,
          politics: { ...usa.politics, governmentApproval: 50, socialStability: 50 },
        },
      },
    };
    const result = stepWorld(prepared, { USA: {} }, createRng("v2-politics-trace"), {
      config,
      playerCountryId: "USA",
    });
    expect(result.world.politicsV2?.USA?.mandatePromises[0]?.status).toBe("fulfilled");
    const approval = result.report.countries.USA?.governmentApproval;
    const driver = approval?.drivers.find(
      (entry) => entry.id === `promise_fulfilled:${promiseId}`,
    );
    expect(driver?.delta).toBe(ENGINE_CONFIG.politicsV2.promises.fulfilledApprovalBonus);
    expect(result.world.countries.USA?.politics.governmentApproval).toBe(approval?.value);
  });

  it("ejecuta el gabinete v2 delegado con memorandos y cooldowns", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const config = deterministicConfig();
    const usa = world.countries.USA!;
    const cabinet = world.cabinetV2!.USA!;
    const stressed: WorldState = {
      ...world,
      cabinetV2: {
        ...world.cabinetV2,
        USA: { ...cabinet, interior: { ...cabinet.interior!, delegated: true } },
      },
      countries: {
        ...world.countries,
        USA: {
          ...usa,
          security: { ...usa.security, securityIndex: 20, internalConflictSeverity: 0.4 },
          politics: { ...usa.politics, socialStability: 20 },
          cabinetV2: { ...cabinet, interior: { ...cabinet.interior!, delegated: true } },
        },
      },
    };
    const result = stepWorld(stressed, { USA: {} }, createRng("v2-cabinet"), {
      config,
      playerCountryId: "USA",
    });
    expect(result.world.cabinetV2?.USA?.interior?.lastActionTick).toBe(0);
    expect(
      result.world.inbox.some(
        (message) => message.category === "cabinet" && message.id.startsWith("cabinetV2:USA:0:"),
      ),
    ).toBe(true);
  });

  it("inicia y avanza reformas macro con fases y mensajes", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const config = deterministicConfig();
    const started = stepWorld(
      world,
      { USA: { startReform: "tax_progressive_direct" } },
      createRng("v2-reform-start"),
      { config, playerCountryId: "USA" },
    );
    const firstReform = started.world.politicsV2?.USA?.activeReform;
    expect(firstReform?.lawId).toBe("tax_progressive_direct");
    expect(firstReform?.weeksInPhase).toBeGreaterThan(0);

    // Coloca la reforma en votación para verificar promulgación/rechazo en un tick.
    const readyWorld: WorldState = {
      ...started.world,
      politicsV2: {
        ...started.world.politicsV2,
        USA: {
          ...started.world.politicsV2!.USA!,
          activeReform: {
            ...started.world.politicsV2!.USA!.activeReform!,
            phase: "vote",
            weeksInPhase: 0,
            targetPhaseWeeks: 1,
            supportBonus: 1,
            concessions: [],
          },
        },
      },
    };
    const result = stepWorld(readyWorld, { USA: {} }, createRng("v2-reform-vote"), {
      config,
      playerCountryId: "USA",
    });
    expect(result.world.politicsV2?.USA?.activeReform).toBeUndefined();
    expect(
      result.world.inbox.some(
        (message) =>
          message.id.startsWith("reform_") || message.title.toLowerCase().includes("reforma"),
      ) ||
        result.world.politicsV2?.USA?.enactedLaws.tax_structure === "tax_progressive_direct",
    ).toBe(true);
  });

  it("celebra elecciones democráticas cada 192 semanas con mensaje al Buzón", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const config = deterministicConfig();
    const rng = createRng("v2-elections");
    let current = world;
    let sawElectionMessage = false;
    for (let tick = 0; tick < 192; tick += 1) {
      const result = stepWorld(current, { USA: {} }, rng, {
        config,
        playerCountryId: "USA",
      });
      current = result.world;
      if (current.inbox.some((message) => message.id.startsWith("election:USA:"))) {
        sawElectionMessage = true;
      }
    }
    expect(current.politicsV2?.USA?.weeksUntilElection).toBe(192);
    expect(sawElectionMessage).toBe(true);
  });

  it("detecta Guerra Civil con cuenta regresiva y derrota por anarchy_civil_war", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const config = deterministicConfig();
    const usa = world.countries.USA!;
    const autocratic: PoliticsV2State = {
      ...world.politicsV2!.USA!,
      regimeType: "autocracy",
      autocraticDrift: 70,
      civilWarActive: true,
      civilWarCountdownWeeks: 1,
    };
    const collapsing: WorldState = {
      ...world,
      politicsV2: { ...world.politicsV2, USA: autocratic },
      countries: {
        ...world.countries,
        USA: {
          ...usa,
          politicsV2: autocratic,
          politics: { ...usa.politics, socialStability: 10, governmentApproval: 20 },
          security: { ...usa.security, securityIndex: 20 },
        },
      },
    };
    const result = stepWorld(collapsing, { USA: {} }, createRng("v2-civil-war"), {
      config,
      playerCountryId: "USA",
    });
    expect(result.world.gameStatus.status).toBe("defeat");
    expect(result.world.gameStatus.cause).toBe("anarchy_civil_war");
  });

  it("respeta milestoneTick y endTick configurables para el hito y el fin de era 2200", () => {
    const world = makeWorld([USA_PROFILE, RDM_PROFILE], {
      playerCountryId: "USA",
      milestoneTick: 2,
      endTick: 5,
    });
    const config = deterministicConfig();
    const rng = createRng("v2-horizon");
    let current = world;
    for (let i = 0; i < 2; i += 1) {
      current = stepWorld(current, { USA: {} }, rng, { config, playerCountryId: "USA" }).world;
    }
    expect(current.gameStatus.status).toBe("milestone_reached");
    expect(current.gameStatus.cause).toBe("milestone_reached");
    expect(current.gameStatus.tick).toBe(2);

    current = { ...current, gameStatus: { status: "playing" } };
    for (let i = 2; i < 5; i += 1) {
      current = stepWorld(current, { USA: {} }, rng, { config, playerCountryId: "USA" }).world;
    }
    expect(current.gameStatus.status).toBe("milestone_reached");
    expect(current.gameStatus.cause).toBe("end_of_era_2200");
    expect(current.gameStatus.tick).toBe(5);
  });
});

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

describe("stepWorld v2 — Capa 2", () => {
  it("acopla Tecnología, Obra Única, Recursos Estratégicos, Diplomacia y Ciber en un tick puro", () => {
    const base = makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" });
    const config = deterministicConfig();
    const baseTech = base.technology!.USA!;
    const techStateWithCyber = {
      ...baseTech,
      unlockedTechIds: [...new Set([...baseTech.unlockedTechIds, "tech_e1_cyber_defense"])],
    };
    const usa = base.countries.USA!;
    const world: WorldState = deepFreeze({
      ...base,
      technology: { ...base.technology!, USA: techStateWithCyber },
      countries: {
        ...base.countries,
        USA: { ...usa, unlockedTechIds: techStateWithCyber.unlockedTechIds },
      },
    });
    const snapshot = structuredClone(world);

    const chosenTech = baseTech.offeredChoicesByBranch.economy_industry[0];
    expect(chosenTech).toBeDefined();
    if (chosenTech === undefined) return;

    const decisions = deepFreeze({
      USA: {
        selectTech: { branch: "economy_industry" as const, techId: chosenTech },
        startUniqueMegaproject: { definitionId: "usa_midwest_fabs" },
        diplomaticActions: [
          {
            type: "setDiplomaticMission" as const,
            actorId: "USA",
            targetId: "RDM",
            mission: "improve" as const,
          },
        ],
        cyberActions: [
          {
            type: "setCyberPosture" as const,
            actorId: "USA",
            posture: "hardened" as const,
          },
          {
            type: "launchCyberOperation" as const,
            actorId: "USA",
            targetCountryId: "RDM",
            opType: "tech_espionage" as const,
          },
        ],
      },
    });

    const result = stepWorld(world, decisions, createRng("v2-layer2-full-tick"), {
      config,
      playerCountryId: "USA",
    });

    // Inmutabilidad y pureza: la entrada congelada no cambió.
    expect(world).toEqual(snapshot);

    // Tecnología: investigación activa elegida y sincronización con país.
    const usaTech = result.world.technology?.USA;
    expect(usaTech?.activeResearchByBranch.economy_industry?.techId).toBe(chosenTech);
    expect(result.world.countries.USA?.unlockedTechIds).toEqual(usaTech?.unlockedTechIds);

    // Obra Única iniciada en su región con Journal asociado.
    const midwest = result.world.countries.USA?.regions?.find(
      (region) => region.id === "usa_midwest",
    );
    expect(
      midwest?.megaprojects.some(
        (project) => (project.definitionId as string) === "usa_midwest_fabs",
      ),
    ).toBe(true);

    // Recursos Estratégicos: estado mundial recalculado con balanzas por país.
    expect(result.world.strategicResources?.balancesByCountry.USA).toBeDefined();
    expect(result.world.strategicResources?.balancesByCountry.RDM).toBeDefined();

    // Diplomacia: misión activa y tick de actualización del par canónico.
    const relation = result.world.diplomacy?.relations["RDM:USA"];
    expect(relation?.activeMission).toBe("improve");
    expect(relation?.lastUpdatedTick).toBe(0);

    // Ciber: postura y operación lanzada por el jugador.
    const usaCyber = result.world.cyber?.byCountry.USA;
    expect(usaCyber?.defensePosture).toBe("hardened");
    expect(
      (usaCyber?.activeOperations.length ?? 0) + (usaCyber?.recentCompletedOperations.length ?? 0),
    ).toBeGreaterThan(0);
  });

  it("es determinista con el mismo rng y no muta decisiones congeladas", () => {
    const world = deepFreeze(makeWorld([USA_PROFILE, RDM_PROFILE], { playerCountryId: "USA" }));
    const config = deterministicConfig();
    const decisions = deepFreeze({
      USA: {
        diplomaticActions: [
          {
            type: "imposeEmbargo" as const,
            actorId: "USA",
            targetId: "RDM",
          },
        ],
        cyberActions: [
          { type: "setCyberPosture" as const, actorId: "USA", posture: "minimal" as const },
        ],
      },
    });
    const first = stepWorld(world, decisions, createRng("layer2-determinism"), {
      config,
      playerCountryId: "USA",
    });
    const second = stepWorld(world, decisions, createRng("layer2-determinism"), {
      config,
      playerCountryId: "USA",
    });
    expect(first.world).toEqual(second.world);
    expect(first.report).toEqual(second.report);
  });
});
