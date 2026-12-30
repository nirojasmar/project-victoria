import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import USA from "../../data/countries/USA.json";
import ARG from "../../data/countries/ARG.json";
import {
  RAW_MEGAPROJECTS,
  RAW_STRATEGIC_RESOURCES,
  RAW_TECH_ERAS_1_2,
  RAW_UNIQUE_MEGAPROJECTS,
} from "@victoria/data";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { createInitialWorldState } from "../src/core/initWorldState";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import { MegaprojectInstanceSchema, type RegionRuntimeState } from "../src/schema/regions";
import {
  CountryStrategicResourceBalanceSchema,
  RESOURCE_AGREEMENT_STATUSES,
  ResourceAgreementSchema,
  ResourceAgreementStatusSchema,
  StrategicResourceCatalogSchema,
  StrategicResourceDefinitionSchema,
  WorldStrategicResourcesStateSchema,
} from "../src/schema/strategicResources";
import { STRATEGIC_RESOURCE_IDS, type StrategicResourceId } from "../src/schema/uniqueMegaprojects";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { createDefaultUniqueMegaprojectCatalog } from "../src/systems/megaprojects";
import {
  cancelResourceAgreement,
  createDefaultStrategicResourceCatalog,
  createInitialStrategicResourcesState,
  createResourceAgreement,
  stepStrategicResources,
} from "../src/systems/strategicResources";

const colProfile = CountryProfileSchema.parse(COL);
const usaProfile = CountryProfileSchema.parse(USA);
const argProfile = CountryProfileSchema.parse(ARG);

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const catalog = StrategicResourceCatalogSchema.parse(RAW_STRATEGIC_RESOURCES);

const withHighProductionConfig: EngineConfig = {
  ...ENGINE_CONFIG,
  strategicResources: {
    ...ENGINE_CONFIG.strategicResources,
    productionUnitsPerGdp: 1,
  } as unknown as EngineConfig["strategicResources"],
};

function withActiveUniqueProject(
  country: CountryRuntimeState,
  regionId: string,
  definitionId: string,
): CountryRuntimeState {
  const regions = country.regions ?? [];
  const nextRegions: RegionRuntimeState[] = regions.map((region) =>
    region.id === regionId
      ? {
          ...region,
          megaprojects: [
            ...region.megaprojects,
            MegaprojectInstanceSchema.parse({
              instanceId: `${definitionId}-${regionId}-active`,
              definitionId,
              kind: "unique_megaproject",
              regionId,
              variant: "standard",
              phase: "phase_2_construction",
              progressPct: 10,
              weeksElapsed: 10,
              totalWeeks: 120,
              costOverrunMultiplier: 1,
              startedTick: 0,
              hasIdealTraitBonus: false,
            }),
          ],
        }
      : region,
  );
  return { ...country, regions: nextRegions };
}

function customSemiconductorProjectWorld(): ReturnType<typeof createInitialWorldState> {
  const world = createInitialWorldState([colProfile, usaProfile], { playerCountryId: "COL" });
  const col = world.countries.COL;
  if (col === undefined) throw new Error("COL ausente");
  return {
    ...world,
    countries: {
      ...world.countries,
      COL: withActiveUniqueProject(col, "col_orinoquia", "col_datacenters_orinoquia"),
    },
  };
}

function customUniqueCatalog(): ReturnType<typeof createDefaultUniqueMegaprojectCatalog> {
  const catalogMap = createDefaultUniqueMegaprojectCatalog();
  const base = catalogMap.col_datacenters_orinoquia;
  if (base === undefined) throw new Error("Obra única base ausente");
  return {
    ...catalogMap,
    col_datacenters_orinoquia: {
      ...base,
      strategicResourceNeeds: { semiconductors: 20 },
    },
  };
}

function assertConservation(state: { balancesByCountry: Record<string, Record<StrategicResourceId, { agreementExports: number; agreementImports: number }>> }, countryOrder: readonly string[]): void {
  for (const resourceId of STRATEGIC_RESOURCE_IDS) {
    let exports = 0;
    let imports = 0;
    for (const countryId of countryOrder) {
      const balances = state.balancesByCountry[countryId];
      if (balances === undefined) continue;
      const balance = balances[resourceId];
      expect(balance.agreementExports).toBeGreaterThanOrEqual(0);
      expect(balance.agreementImports).toBeGreaterThanOrEqual(0);
      exports += balance.agreementExports;
      imports += balance.agreementImports;
    }
    expect(Math.abs(exports - imports)).toBeLessThan(1e-6);
  }
}

describe("Capa 2 — Ola 3 — Tarea 3.1: Recursos estratégicos y acuerdos bilaterales", () => {
  it("valida estrictamente el catálogo de los 5 recursos y rechaza duplicados o campos extra", () => {
    expect(catalog).toHaveLength(5);
    expect(catalog.map((definition) => definition.id)).toEqual([...STRATEGIC_RESOURCE_IDS]);
    for (const definition of catalog) {
      expect(definition.baseGlobalPriceUsd).toBeGreaterThan(0);
      expect(definition.autoMarketCoverageCap).toBeGreaterThanOrEqual(0);
      expect(definition.autoMarketCoverageCap).toBeLessThanOrEqual(1);
      const productionSum = Object.values(definition.sectorProductionWeights).reduce(
        (sum, value) => sum + value,
        0,
      );
      const demandSum = Object.values(definition.demandSectorWeights).reduce(
        (sum, value) => sum + value,
        0,
      );
      expect(Math.abs(productionSum - 1)).toBeLessThanOrEqual(1e-4);
      expect(Math.abs(demandSum - 1)).toBeLessThanOrEqual(1e-4);
    }

    const projectIds = new Set([
      ...RAW_MEGAPROJECTS.map((project) => project.id),
      ...RAW_UNIQUE_MEGAPROJECTS.map((project) => project.id),
    ]);
    const techIds = new Set(RAW_TECH_ERAS_1_2.map((tech) => tech.id));
    for (const definition of catalog) {
      for (const projectId of Object.keys(definition.megaprojectProductionBonuses)) {
        expect(projectIds.has(projectId), `${definition.id}: ${projectId}`).toBe(true);
      }
      for (const techId of Object.keys(definition.techProductionBonuses)) {
        expect(techIds.has(techId), `${definition.id}: ${techId}`).toBe(true);
      }
    }

    expect(StrategicResourceCatalogSchema.safeParse(catalog.slice(0, 4)).success).toBe(false);
    expect(
      StrategicResourceCatalogSchema.safeParse([...catalog.slice(0, 4), catalog[0]]).success,
    ).toBe(false);
    expect(
      StrategicResourceDefinitionSchema.safeParse({ ...catalog[0], extra: true }).success,
    ).toBe(false);
    expect(
      StrategicResourceDefinitionSchema.safeParse({
        ...catalog[0],
        autoMarketCoverageCap: 1.5,
      }).success,
    ).toBe(false);
    expect(
      StrategicResourceDefinitionSchema.safeParse({
        ...catalog[0],
        demandSectorWeights: {
          agriculture: 0.5,
          oilAndMining: 0.1,
          industry: 0.1,
          services: 0.1,
          technology: 0.1,
        },
      }).success,
    ).toBe(false);

    expect(RESOURCE_AGREEMENT_STATUSES).toEqual([
      "active",
      "expired",
      "cancelled_embargo",
      "cancelled",
    ]);
    expect(ResourceAgreementStatusSchema.safeParse("cancelled_embargo").success).toBe(true);
    expect(ResourceAgreementStatusSchema.safeParse("unknown").success).toBe(false);

    const agreement = ResourceAgreementSchema.parse({
      id: "a1",
      supplierId: "USA",
      buyerId: "COL",
      resourceId: "semiconductors",
      volume: 10,
      durationWeeks: 12,
      remainingWeeks: 12,
      pricePremium: 0.1,
      status: "active",
      createdTick: 0,
    });
    expect(agreement.status).toBe("active");
    expect(
      ResourceAgreementSchema.safeParse({ ...agreement, buyerId: "USA" }).success,
    ).toBe(false);
    expect(ResourceAgreementSchema.safeParse({ ...agreement, volume: 0 }).success).toBe(false);
    expect(
      ResourceAgreementSchema.safeParse({ ...agreement, pricePremium: 1.5 }).success,
    ).toBe(false);
    expect(ResourceAgreementSchema.safeParse({ ...agreement, extra: true }).success).toBe(false);

    expect(
      CountryStrategicResourceBalanceSchema.safeParse({
        production: 10,
        demand: 8,
        netBalanceBeforeAgreements: 2,
        agreementExports: 1,
        agreementImports: 0,
        autoMarketImports: 0,
        netBalance: 1,
        uncoveredDeficit: 0,
      }).success,
    ).toBe(true);
  });

  it("calcula producción/demanda semanal y conserva acuerdos con prorrateo determinista", () => {
    const world = createInitialWorldState([colProfile, usaProfile, argProfile], {
      playerCountryId: "COL",
    });
    const initial = createInitialStrategicResourcesState(world, catalog);
    expect(Object.keys(initial.balancesByCountry).sort()).toEqual(
      [...world.countryOrder].sort(),
    );
    for (const countryId of world.countryOrder) {
      const balances = initial.balancesByCountry[countryId];
      expect(balances).toBeDefined();
      for (const resourceId of STRATEGIC_RESOURCE_IDS) {
        const balance = balances![resourceId];
        expect(Number.isFinite(balance.production)).toBe(true);
        expect(Number.isFinite(balance.demand)).toBe(true);
        expect(balance.production).toBeGreaterThanOrEqual(0);
        expect(balance.demand).toBeGreaterThanOrEqual(0);
        expect(Math.abs(balance.netBalanceBeforeAgreements - (balance.production - balance.demand))).toBeLessThan(1e-6);
      }
    }

    const argEnergyProduction = initial.balancesByCountry.ARG?.energy.production ?? 0;
    expect(argEnergyProduction).toBeGreaterThan(0);
    const exportableSupply =
      argEnergyProduction * ENGINE_CONFIG.strategicResources.exportableSupplyShare;

    const first = createResourceAgreement(
      initial,
      {
        supplierId: "ARG",
        buyerId: "COL",
        resourceId: "energy",
        volume: argEnergyProduction,
        durationWeeks: 12,
        pricePremium: 0.05,
      },
      0,
    );
    const second = createResourceAgreement(
      first.state,
      {
        supplierId: "ARG",
        buyerId: "USA",
        resourceId: "energy",
        volume: argEnergyProduction * 2,
        durationWeeks: 12,
        pricePremium: 0,
      },
      0,
    );
    const agreementsState = second.state;
    const snapshot = clone(agreementsState);
    const step = stepStrategicResources(world, agreementsState);

    expect(agreementsState).toEqual(snapshot);
    const deliveredFirst = step.deliveredVolumeByAgreementId[first.agreement.id] ?? 0;
    const deliveredSecond = step.deliveredVolumeByAgreementId[second.agreement.id] ?? 0;
    expect(deliveredFirst).toBeGreaterThan(0);
    expect(deliveredSecond).toBeGreaterThan(0);
    expect(deliveredFirst + deliveredSecond).toBeLessThanOrEqual(exportableSupply + 1e-6);
    expect(Math.abs(deliveredFirst + deliveredSecond - exportableSupply)).toBeLessThan(0.01);
    expect(Math.abs(deliveredSecond / deliveredFirst - 2)).toBeLessThan(0.01);

    const argBalances = step.state.balancesByCountry.ARG!;
    const colBalances = step.state.balancesByCountry.COL!;
    const usaBalances = step.state.balancesByCountry.USA!;
    expect(argBalances.energy.agreementExports).toBeCloseTo(deliveredFirst + deliveredSecond, 6);
    expect(colBalances.energy.agreementImports).toBeCloseTo(deliveredFirst, 6);
    expect(usaBalances.energy.agreementImports).toBeCloseTo(deliveredSecond, 6);
    assertConservation(
      step.state as {
        balancesByCountry: Record<
          string,
          Record<StrategicResourceId, { agreementExports: number; agreementImports: number }>
        >;
      },
      world.countryOrder,
    );

    const again = stepStrategicResources(world, snapshot);
    expect(again).toEqual(step);

    const cancelled = cancelResourceAgreement(agreementsState, first.agreement.id);
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.agreement?.status).toBe("cancelled");
    expect(agreementsState).toEqual(snapshot);
  });

  it("aplica bonos data-driven de rasgos, obras completadas y tecnologías", () => {
    const world = createInitialWorldState([colProfile, usaProfile], { playerCountryId: "COL" });
    const baseState = createInitialStrategicResourcesState(world, catalog, withHighProductionConfig);
    const baseStep = stepStrategicResources(world, baseState, { catalog }, withHighProductionConfig);
    const baseSemi = baseStep.state.balancesByCountry.COL!.semiconductors.production;
    const baseEnergy = baseStep.state.balancesByCountry.COL!.energy.production;

    const techStep = stepStrategicResources(
      world,
      baseState,
      { catalog, unlockedTechIdsByCountry: { COL: ["tech_e1_renewable_energy"] } },
      withHighProductionConfig,
    );
    expect(techStep.state.balancesByCountry.COL!.energy.production).toBeGreaterThan(baseEnergy);

    const col = world.countries.COL!;
    const completedWorld: typeof world = {
      ...world,
      countries: {
        ...world.countries,
        COL: {
          ...col,
          regions: (col.regions ?? []).map((region) =>
            region.id === "col_orinoquia"
              ? {
                  ...region,
                  megaprojects: [
                    ...region.megaprojects,
                    MegaprojectInstanceSchema.parse({
                      instanceId: "col_datacenters_orinoquia-col_orinoquia-done",
                      definitionId: "col_datacenters_orinoquia",
                      kind: "unique_megaproject",
                      regionId: "col_orinoquia",
                      variant: "standard",
                      phase: "completed",
                      progressPct: 100,
                      weeksElapsed: 120,
                      totalWeeks: 120,
                      costOverrunMultiplier: 1,
                      startedTick: 0,
                      completedTick: 120,
                      hasIdealTraitBonus: false,
                    }),
                  ],
                }
              : region,
          ),
        },
      },
    };
    const completedStep = stepStrategicResources(
      completedWorld,
      baseState,
      { catalog },
      withHighProductionConfig,
    );
    expect(completedStep.state.balancesByCountry.COL!.semiconductors.production).toBeGreaterThan(
      baseSemi,
    );
  });

  it("firmar un acuerdo de semiconductores elimina el déficit del comprador y genera ingreso y afinidad", () => {
    const world = customSemiconductorProjectWorld();
    const uniqueCatalog = customUniqueCatalog();
    const initial = createInitialStrategicResourcesState(world, catalog, withHighProductionConfig);
    const options = { catalog, uniqueMegaprojectCatalog: uniqueCatalog };

    const before = stepStrategicResources(world, initial, options, withHighProductionConfig);
    const beforeBalance = before.state.balancesByCountry.COL!.semiconductors;
    expect(beforeBalance.uncoveredDeficit).toBeGreaterThan(0);
    expect(before.impactsByCountry.COL!.megaprojectSpeedMultiplier).toBeLessThan(1);
    expect(before.impactsByCountry.COL!.megaprojectSpeedMultiplier).toBeLessThanOrEqual(1);
    expect(before.impactsByCountry.COL!.inflationAnnualMetric.value).toBeGreaterThan(0);
    expect(
      before.impactsByCountry.COL!.inflationAnnualMetric.drivers.some(
        (driver) => driver.id === "deficit_semiconductors",
      ),
    ).toBe(true);
    expect(before.impactsByCountry.COL!.industrialCostPenalty).toBeGreaterThan(0);
    expect(before.impactsByCountry.COL!.resourceConditions.semiconductors).toBe("deficit");

    const grossDeficit = beforeBalance.demand - beforeBalance.production;
    expect(grossDeficit).toBeGreaterThan(0);
    const signed = createResourceAgreement(
      before.state,
      {
        supplierId: "USA",
        buyerId: "COL",
        resourceId: "semiconductors",
        volume: grossDeficit * 1.1,
        durationWeeks: 12,
        pricePremium: 0.15,
      },
      1,
    );
    const after = stepStrategicResources(world, signed.state, options, withHighProductionConfig);
    const afterBalance = after.state.balancesByCountry.COL!.semiconductors;
    expect(afterBalance.agreementImports).toBeGreaterThan(0);
    expect(afterBalance.uncoveredDeficit).toBe(0);
    expect(afterBalance.netBalance).toBeGreaterThanOrEqual(0);
    expect(after.impactsByCountry.COL!.megaprojectSpeedMultiplier).toBe(1);
    expect(after.impactsByCountry.COL!.inflationAnnualMetric.value).toBe(0);
    expect(after.impactsByCountry.COL!.inflationAnnualMetric.drivers).toHaveLength(0);
    expect(after.impactsByCountry.COL!.industrialCostPenalty).toBe(0);
    expect(after.impactsByCountry.COL!.resourceConditions.semiconductors).not.toBe("deficit");
    expect(after.impactsByCountry.COL!.buyerCostBillionsWeekly).toBeGreaterThan(0);
    expect(after.impactsByCountry.USA!.supplierRevenueBillionsWeekly).toBeGreaterThan(0);
    expect(after.diplomaticAffinityByPair["USA:COL"] ?? 0).toBeGreaterThan(0);
    expect(after.diplomaticAffinityByPair["COL:USA"] ?? 0).toBeGreaterThan(0);
    assertConservation(
      after.state as {
        balancesByCountry: Record<
          string,
          Record<StrategicResourceId, { agreementExports: number; agreementImports: number }>
        >;
      },
      world.countryOrder,
    );
  });

  it("un embargo cancela el acuerdo inmediatamente con volumen 0 y restaura el déficit", () => {
    const world = customSemiconductorProjectWorld();
    const uniqueCatalog = customUniqueCatalog();
    const initial = createInitialStrategicResourcesState(world, catalog, withHighProductionConfig);
    const options = { catalog, uniqueMegaprojectCatalog: uniqueCatalog };
    const before = stepStrategicResources(world, initial, options, withHighProductionConfig);
    const beforeBalance = before.state.balancesByCountry.COL!.semiconductors;
    const grossDeficit = beforeBalance.demand - beforeBalance.production;
    const signed = createResourceAgreement(
      before.state,
      {
        supplierId: "USA",
        buyerId: "COL",
        resourceId: "semiconductors",
        volume: grossDeficit * 1.1,
        durationWeeks: 12,
        pricePremium: 0.1,
      },
      1,
    );
    const active = stepStrategicResources(world, signed.state, options, withHighProductionConfig);
    expect(active.state.balancesByCountry.COL!.semiconductors.uncoveredDeficit).toBe(0);

    const embargoed = stepStrategicResources(
      world,
      active.state,
      { ...options, embargoedPairs: new Set(["USA:COL"]) },
      withHighProductionConfig,
    );
    expect(embargoed.state.agreements[0]?.status).toBe("cancelled_embargo");
    expect(embargoed.deliveredVolumeByAgreementId[signed.agreement.id]).toBe(0);
    const afterBalance = embargoed.state.balancesByCountry.COL!.semiconductors;
    expect(afterBalance.agreementImports).toBe(0);
    expect(afterBalance.uncoveredDeficit).toBeGreaterThan(0);
    expect(embargoed.impactsByCountry.COL!.megaprojectSpeedMultiplier).toBeLessThan(1);
    expect(
      embargoed.impactsByCountry.COL!.inflationAnnualMetric.drivers.some(
        (driver) => driver.id === "deficit_semiconductors",
      ),
    ).toBe(true);
    expect(embargoed.impactsByCountry.USA!.supplierRevenueBillionsWeekly).toBe(0);
    expect(embargoed.diplomaticAffinityByPair).toEqual({});
  });

  it("mantiene causalidad exacta en TrackedMetric, determinismo e inmutabilidad", () => {
    const world = createInitialWorldState([colProfile, usaProfile, argProfile], {
      playerCountryId: "COL",
    });
    const initial = createInitialStrategicResourcesState(world, catalog);
    const worldSnapshot = clone(world);
    const stateSnapshot = clone(initial);
    const first = stepStrategicResources(world, initial);
    const second = stepStrategicResources(world, initial);
    expect(first).toEqual(second);
    expect(world).toEqual(worldSnapshot);
    expect(initial).toEqual(stateSnapshot);

    for (const countryId of world.countryOrder) {
      const impact = first.impactsByCountry[countryId];
      expect(impact).toBeDefined();
      const metric = impact!.inflationAnnualMetric;
      const driverSum = metric.drivers.reduce((sum, driver) => sum + driver.delta, 0);
      expect(Math.abs(metric.value - metric.previous - driverSum)).toBeLessThan(1e-9);
      expect(impact!.megaprojectSpeedMultiplier).toBeGreaterThanOrEqual(
        ENGINE_CONFIG.strategicResources.minMegaprojectSpeedMultiplier,
      );
      expect(impact!.megaprojectSpeedMultiplier).toBeLessThanOrEqual(1);
      for (const driver of metric.drivers) {
        expect(driver.label.length).toBeGreaterThan(0);
        expect(driver.id.startsWith("deficit_")).toBe(true);
      }
    }

    // Ciclo de vida: decremento semanal y expiración.
    const one = createResourceAgreement(
      initial,
      {
        supplierId: "USA",
        buyerId: "COL",
        resourceId: "energy",
        volume: 1,
        durationWeeks: 2,
      },
      0,
    );
    const week1 = stepStrategicResources(world, one.state);
    expect(week1.state.agreements[0]?.status).toBe("active");
    expect(week1.state.agreements[0]?.remainingWeeks).toBe(1);
    const week2 = stepStrategicResources(world, week1.state);
    expect(week2.state.agreements[0]?.remainingWeeks).toBe(0);
    expect(week2.state.agreements[0]?.status).toBe("expired");
    expect(week2.deliveredVolumeByAgreementId[one.agreement.id]).toBeGreaterThan(0);
    const week3 = stepStrategicResources(world, week2.state);
    expect(week3.deliveredVolumeByAgreementId[one.agreement.id]).toBe(0);

    const stateParsed = WorldStrategicResourcesStateSchema.safeParse(first.state);
    expect(stateParsed.success).toBe(true);
    expect(
      WorldStrategicResourcesStateSchema.safeParse({ ...first.state, extra: true }).success,
    ).toBe(false);
  });

  it("permanece headless, pura y data-driven (sin azar, fechas ni hardcoding por país)", () => {
    const source = readFileSync(
      new URL("../src/systems/strategicResources.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date|setTimeout|process\./);
    expect(source).not.toMatch(/\bwindow\b|\bdocument\b|from\s+["'](?:react|@tauri-apps|maplibre-gl|node:fs|fs|path)["']/);
    expect(source).not.toMatch(/country\.id\s*===|countryId\s*===/);
  });
});
