import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CountryProfileSchema,
  DEFAULT_DIFFICULTY,
  DEFAULT_ENACTED_LAWS,
  ENGINE_CONFIG,
  REGION_TIER_SLOTS,
  computeMegaprojectCostBillions,
  computeProjectBudgetSummary,
  createDefaultUniqueMegaprojectCatalog,
  createInitialWorldState,
  type BudgetLevel,
  type CountryRuntimeState,
  type MegaprojectInstance,
  type RegionRuntimeState,
  type RegionTier,
  type WorldState,
} from "@victoria/engine";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import { CityIllustration } from "../src/components/city/CityIllustration";
import { CityDrawer } from "../src/components/city/CityDrawer";
import { formatBillionsUsd } from "../src/lib/formatters";
import { useGameStore } from "../src/store/useGameStore";

afterEach(cleanup);

const txt = (value: string) => value.replace(/\u00a0/g, " ");

const PROFILES = RAW_COUNTRY_PROFILES.map((profile) => CountryProfileSchema.parse(profile));

const SLOTS_BY_TIER: Record<number, number> = {
  1: REGION_TIER_SLOTS[1],
  2: REGION_TIER_SLOTS[2],
  3: REGION_TIER_SLOTS[3],
  4: REGION_TIER_SLOTS[4],
  5: REGION_TIER_SLOTS[5],
};

function baseWorld(): WorldState {
  return createInitialWorldState(PROFILES, {
    mode: "sandbox",
    playerCountryId: "COL",
    difficulty: DEFAULT_DIFFICULTY,
  });
}

function project(
  definitionId: MegaprojectInstance["definitionId"],
  phase: MegaprojectInstance["phase"],
  progressPct: number,
  instanceId = `${definitionId}-instance`,
): MegaprojectInstance {
  return {
    instanceId,
    definitionId,
    regionId: "bogota",
    variant: "standard",
    phase,
    progressPct,
    weeksElapsed: 10,
    totalWeeks: 96,
    costOverrunMultiplier: 1,
    startedTick: 0,
    hasIdealTraitBonus: false,
  };
}

interface FixtureOptions {
  region?: Partial<RegionRuntimeState>;
  gdpBillionsUsd?: number;
  educationScience?: BudgetLevel;
  infrastructure?: BudgetLevel;
}

function buildFixture(options: FixtureOptions = {}) {
  const world = baseWorld();
  const baseCountry = world.countries["COL"];
  if (baseCountry === undefined) throw new Error("Falta el país COL en el mundo base");
  const baseRegion = baseCountry.regions?.[0];
  if (baseRegion === undefined) throw new Error("Falta una región base para COL");
  const basePolicies = baseCountry.discretePolicies;
  if (basePolicies === undefined) throw new Error("Falta discretePolicies base para COL");

  const discretePolicies = {
    ...basePolicies,
    budgetLevels: {
      ...basePolicies.budgetLevels,
      ...(options.educationScience !== undefined
        ? { educationScience: options.educationScience }
        : {}),
      ...(options.infrastructure !== undefined ? { infrastructure: options.infrastructure } : {}),
    },
  };

  const region: RegionRuntimeState = {
    ...baseRegion,
    id: "bogota",
    name: "Bogotá",
    countryId: "COL",
    isCapital: true,
    populationWeight: 1,
    traits: ["agricultural_belt"],
    tier: 2,
    privateDevelopment: 60,
    regionalOrder: 60,
    megaprojects: [],
    tierProgressWeeks: 0,
    ...options.region,
  };

  const country: CountryRuntimeState = {
    ...baseCountry,
    economy: {
      ...baseCountry.economy,
      gdpBillionsUsd: options.gdpBillionsUsd ?? baseCountry.economy.gdpBillionsUsd,
    },
    discretePolicies,
    regions: [region],
  };

  const nextWorld: WorldState = {
    ...world,
    countries: { ...world.countries, COL: country },
    ...(world.discretePolicies !== undefined
      ? { discretePolicies: { ...world.discretePolicies, COL: discretePolicies } }
      : {}),
  };

  return { world: nextWorld, country, region };
}

function buildUniqueFixture(options: { regionId?: string; unlockedTechIds?: string[] } = {}) {
  const world = baseWorld();
  const baseCountry = world.countries["COL"];
  if (baseCountry === undefined) throw new Error("Falta el país COL en el mundo base");
  const unlockedTechIds = options.unlockedTechIds ?? [];
  const country: CountryRuntimeState = { ...baseCountry, unlockedTechIds };
  const techState = world.technology?.["COL"];
  const nextWorld: WorldState = {
    ...world,
    countries: { ...world.countries, COL: country },
    ...(techState !== undefined && world.technology !== undefined
      ? { technology: { ...world.technology, COL: { ...techState, unlockedTechIds } } }
      : {}),
  };
  const regions = country.regions ?? [];
  const region = regions.find((candidate) => candidate.id === (options.regionId ?? "col_bogota")) ?? regions[0];
  if (region === undefined) throw new Error("Falta una región base para COL");
  return { world: nextWorld, country, region };
}

function renderDrawer(
  fixture = buildFixture(),
  overrides: Partial<Parameters<typeof CityDrawer>[0]> = {},
) {
  const onStartMegaproject = vi.fn();
  const onCancelMegaproject = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <CityDrawer
      region={fixture.region}
      country={fixture.country}
      world={fixture.world}
      onStartMegaproject={onStartMegaproject}
      onCancelMegaproject={onCancelMegaproject}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { ...view, onStartMegaproject, onCancelMegaproject, onClose };
}

describe("CityIllustration", () => {
  it("cambia data-tier y la escena visual para los Tiers 1..5", () => {
    const fixture = buildFixture();
    for (const tier of [1, 2, 3, 4, 5] as RegionTier[]) {
      const region: RegionRuntimeState = { ...fixture.region, tier };
      const { unmount } = render(<CityIllustration region={region} />);
      const svg = screen.getByTestId("city-illustration");
      expect(svg).toHaveAttribute("data-tier", String(tier));
      expect(screen.getByTestId(`city-tier-scene-${tier}`)).toBeInTheDocument();
      for (const other of [1, 2, 3, 4, 5]) {
        if (other === tier) continue;
        expect(screen.queryByTestId(`city-tier-scene-${other}`)).not.toBeInTheDocument();
      }
      unmount();
    }
  });

  it("renderiza emblemas de megaproyectos completados, grúa de obra y aviso de tensión", () => {
    const fixture = buildFixture();
    const withProjects: RegionRuntimeState = {
      ...fixture.region,
      traits: ["conflict_zone"],
      regionalOrder: 30,
      megaprojects: [
        project("rail_corridor", "completed", 100, "rail-1"),
        project("megaport_hub", "completed", 100, "port-1"),
        project("digital_state_platform", "phase_2_construction", 50, "digital-1"),
      ],
    };
    render(<CityIllustration region={withProjects} />);
    expect(screen.getByTestId("city-emblem-rail_corridor")).toBeInTheDocument();
    expect(screen.getByTestId("city-emblem-megaport_hub")).toBeInTheDocument();
    expect(screen.queryByTestId("city-emblem-digital_state_platform")).not.toBeInTheDocument();
    expect(screen.getByTestId("city-construction-crane")).toBeInTheDocument();
    expect(screen.getByTestId("city-tension-warning")).toBeInTheDocument();
  });

  it("no muestra aviso de tensión ni grúa sin conflicto, orden bajo u obras activas", () => {
    const fixture = buildFixture();
    render(<CityIllustration region={{ ...fixture.region, regionalOrder: 70 }} />);
    expect(screen.queryByTestId("city-tension-warning")).not.toBeInTheDocument();
    expect(screen.queryByTestId("city-construction-crane")).not.toBeInTheDocument();
  });
});

describe("CityDrawer", () => {
  it("muestra encabezado, ilustración, rasgos con sinergias, barras y progreso de Tier", () => {
    const fixture = buildFixture({
      region: {
        traits: ["energy_basin", "university_hub"],
        privateDevelopment: 72,
        regionalOrder: 38,
        tier: 1,
        tierProgressWeeks: 3,
      },
    });
    const { onClose } = renderDrawer(fixture);

    expect(screen.getByText("Bogotá")).toBeInTheDocument();
    expect(screen.getByTestId("region-capital-badge")).toHaveTextContent("Capital");
    expect(screen.getByTestId("region-tier-badge")).toHaveTextContent("Tier 1 · Industrial 2000");
    expect(screen.getByText(/Peso poblacional/)).toBeInTheDocument();
    expect(screen.getByTestId("city-illustration")).toHaveAttribute("data-tier", "1");

    const energyTrait = screen.getByTestId("region-trait-energy_basin");
    expect(energyTrait).toHaveTextContent("Cuenca energética");
    expect(energyTrait).toHaveAttribute("title", expect.stringContaining("Central Energética Estratégica"));
    const universityTrait = screen.getByTestId("region-trait-university_hub");
    expect(universityTrait).toHaveTextContent("Polo universitario");
    expect(universityTrait).toHaveAttribute("title", expect.stringContaining("Polo Tecnológico y Universitario"));

    expect(screen.getByTestId("private-development-bar")).toHaveAttribute("aria-valuenow", "72");
    expect(screen.getByTestId("regional-order-bar")).toHaveAttribute("aria-valuenow", "38");
    expect(screen.getByTestId("regional-order-alert")).toHaveTextContent(/orden regional/i);
    expect(screen.getByTestId("private-development-value")).toHaveTextContent("72,0 / 100");

    const threshold = ENGINE_CONFIG.regions.tierThresholds[2];
    expect(screen.getByTestId("tier-req-development")).toHaveTextContent(
      String(threshold.minPrivateDevelopment),
    );
    expect(screen.getByTestId("tier-req-infrastructure")).toHaveTextContent(
      String(threshold.minInfrastructure),
    );
    expect(screen.getByTestId("tier-req-year")).toHaveTextContent("cualquiera");
    expect(screen.getByTestId("tier-req-weeks")).toHaveTextContent(
      `3 / ${threshold.requiredWeeks}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cerrar panel de ciudad" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("oculta la alerta de orden regional cuando el orden es suficiente", () => {
    const fixture = buildFixture({ region: { regionalOrder: 55 } });
    renderDrawer(fixture);
    expect(screen.queryByTestId("regional-order-alert")).not.toBeInTheDocument();
  });

  it("muestra el número exacto de slots según REGION_TIER_SLOTS para cada Tier", () => {
    for (const tier of [1, 2, 3, 4, 5] as RegionTier[]) {
      const fixture = buildFixture({
        region: {
          tier,
          megaprojects: [project("rail_corridor", "completed", 100, "rail-done")],
        },
      });
      const { unmount } = renderDrawer(fixture);
      const totalSlots = SLOTS_BY_TIER[tier] ?? 0;
      expect(screen.getAllByTestId("free-megaproject-slot")).toHaveLength(totalSlots - 1);
      expect(screen.getAllByTestId("open-megaproject-modal")).toHaveLength(totalSlots - 1);
      expect(screen.getByText(new RegExp(`\\(1/${totalSlots} slots\\)`))).toBeInTheDocument();
      unmount();
    }
  });

  it("muestra fases, progreso exacto y cancela obras no completadas", () => {
    const fixture = buildFixture({
      region: {
        tier: 4,
        megaprojects: [
          project("rail_corridor", "phase_1_licensing", 12, "phase-1"),
          project("megaport_hub", "phase_2_construction", 50, "phase-2"),
          project("tech_university_hub", "phase_3_commissioning", 90, "phase-3"),
          project("hospital_urban_complex", "completed", 100, "done"),
        ],
      },
    });
    const { onCancelMegaproject } = renderDrawer(fixture);

    expect(screen.getByTestId("megaproject-phase-phase-1")).toHaveTextContent(
      "Fase 1: Licencias 0–25 %",
    );
    expect(screen.getByTestId("megaproject-phase-phase-2")).toHaveTextContent(
      "Fase 2: Obra civil 25–85 %",
    );
    expect(screen.getByTestId("megaproject-phase-phase-3")).toHaveTextContent(
      "Fase 3: Puesta en marcha 85–100 %",
    );
    expect(screen.getByTestId("megaproject-phase-done")).toHaveTextContent("Completado");

    expect(screen.getByTestId("megaproject-progress-phase-1")).toHaveAttribute("aria-valuenow", "12");
    expect(screen.getByTestId("megaproject-progress-phase-2")).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByTestId("megaproject-progress-phase-3")).toHaveAttribute("aria-valuenow", "90");
    expect(screen.getByTestId("megaproject-progress-label-phase-2")).toHaveTextContent("50,0 %");

    expect(screen.queryByTestId("cancel-megaproject-done")).not.toBeInTheDocument();
    expect(screen.getByTestId("cancel-megaproject-phase-2")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("cancel-megaproject-phase-2"));
    expect(onCancelMegaproject).toHaveBeenCalledWith("bogota", "phase-2");
  });

  it("flujo completo: abre el modal, muestra sinergia +25 % y confirma el inicio de obra", async () => {
    const fixture = buildFixture({
      region: { traits: ["agricultural_belt"], tier: 2, megaprojects: [] },
    });
    const { onStartMegaproject } = renderDrawer(fixture);

    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    expect(screen.getByRole("dialog", { name: /Megaproyectos/ })).toBeInTheDocument();
    expect(screen.getByTestId("national-capacity")).toHaveTextContent("Capacidad nacional: 0/");

    const railOption = screen.getByTestId("megaproject-option-rail_corridor");
    expect(within(railOption).getByTestId("megaproject-synergy-rail_corridor")).toHaveTextContent(
      "Sinergia +25 %",
    );
    expect(railOption).toHaveTextContent("Corredor Ferroviario / Logístico");
    expect(railOption).toHaveTextContent("96 sem");
    expect(railOption).toHaveTextContent("MM US$");
    expect(railOption).toHaveTextContent("Transporte:");
    expect(railOption).toHaveTextContent("Orden regional:");

    const confirm = screen.getByTestId("confirm-megaproject-rail_corridor");
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);

    expect(onStartMegaproject).toHaveBeenCalledTimes(1);
    expect(onStartMegaproject).toHaveBeenCalledWith("bogota", "rail_corridor");
    await waitFor(() => {
      expect(screen.queryByTestId("megaproject-modal")).not.toBeInTheDocument();
    });
  });

  it("bloquea strategic_power_plant cuando la capacidad nacional está llena", () => {
    const fixture = buildFixture({
      gdpBillionsUsd: 100,
      infrastructure: "austerity",
      region: {
        megaprojects: [project("rail_corridor", "phase_2_construction", 40, "active-1")],
      },
    });
    renderDrawer(fixture);

    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    expect(screen.getByTestId("megaproject-blocked-strategic_power_plant")).toHaveTextContent(
      /Capacidad de obras activas agotada/,
    );
    expect(screen.getByTestId("confirm-megaproject-strategic_power_plant")).toBeDisabled();
  });

  it("bloquea requisitos de presupuesto, capital y duplicados con razones claras", () => {
    const budgetFixture = buildFixture({
      educationScience: "austerity",
      region: { megaprojects: [] },
    });
    const first = renderDrawer(budgetFixture);
    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    expect(screen.getByTestId("megaproject-blocked-tech_university_hub")).toHaveTextContent(
      /Educación y Ciencia/,
    );
    expect(screen.getByTestId("confirm-megaproject-tech_university_hub")).toBeDisabled();
    first.unmount();

    const nonCapitalFixture = buildFixture({
      region: { isCapital: false, megaprojects: [] },
    });
    const second = renderDrawer(nonCapitalFixture);
    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    expect(screen.getByTestId("megaproject-blocked-digital_state_platform")).toHaveTextContent(
      /capital nacional/,
    );
    expect(screen.getByTestId("confirm-megaproject-digital_state_platform")).toBeDisabled();
    second.unmount();

    const duplicateFixture = buildFixture({
      region: {
        tier: 2,
        megaprojects: [project("rail_corridor", "completed", 100, "rail-done")],
      },
    });
    renderDrawer(duplicateFixture);
    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    expect(screen.getByTestId("megaproject-blocked-rail_corridor")).toHaveTextContent(
      /ya tiene/,
    );
    expect(screen.getByTestId("confirm-megaproject-rail_corridor")).toBeDisabled();
  });

  it("muestra ProjectBudgetBadge con los valores exactos de computeProjectBudgetSummary", () => {
    const fixture = buildFixture({
      region: {
        megaprojects: [project("rail_corridor", "phase_2_construction", 40, "active-badge")],
      },
    });
    renderDrawer(fixture);
    const summary = computeProjectBudgetSummary(fixture.country, fixture.world);

    expect(screen.getByTestId("project-budget-base")).toHaveTextContent(
      txt(formatBillionsUsd(summary.baseAnnualFiscalBalanceBillions)),
    );
    expect(screen.getByTestId("project-budget-active")).toHaveTextContent(
      txt(formatBillionsUsd(summary.activeConstructionAnnualCostBillions)),
    );
    expect(screen.getByTestId("project-budget-maintenance")).toHaveTextContent(
      txt(formatBillionsUsd(summary.completedMaintenanceAnnualCostBillions)),
    );
    expect(screen.getByTestId("project-budget-net")).toHaveTextContent(
      txt(formatBillionsUsd(summary.netAnnualFiscalBalanceBillions)),
    );
    expect(screen.getByTestId("project-budget-headroom")).toHaveTextContent(
      txt(formatBillionsUsd(summary.freeFiscalHeadroomBillions)),
    );
    expect(screen.getByTestId("project-budget-slots")).toHaveTextContent(
      `${summary.activeSlotsUsed}/${summary.maxConcurrentSlots}`,
    );
  });

  it("separa Proyectos Regionales de Megaproyectos Únicos y desbloquea el Hub de Orinoquía con su tech", () => {
    const bogota = buildUniqueFixture({ regionId: "col_bogota" });
    const first = renderDrawer(bogota);
    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    expect(screen.getByTestId("project-tab-regional")).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByTestId(/^megaproject-option-/)).toHaveLength(8);

    fireEvent.click(screen.getByTestId("project-tab-unique"));
    expect(screen.getByTestId("project-tab-unique")).toHaveAttribute("aria-selected", "true");

    const tunel = screen.getByTestId("unique-megaproject-option-col_tunel_la_linea");
    expect(tunel).toHaveTextContent("Túnel de la Línea");
    expect(tunel).toHaveTextContent("Histórica");
    expect(tunel).toHaveTextContent("Anclada a esta región");
    expect(within(tunel).getByTestId("unique-megaproject-journal-col_tunel_la_linea")).toHaveTextContent(
      "journal_col_la_linea",
    );
    expect(within(tunel).getByTestId("confirm-unique-megaproject-col_tunel_la_linea")).toBeEnabled();

    const superpuerto = screen.getByTestId("unique-megaproject-option-col_superpuerto_cartagena");
    expect(superpuerto).toHaveTextContent("Superpuerto de Cartagena–Caribe");
    expect(superpuerto).toHaveTextContent("Anclada a Barranquilla–Caribe");
    expect(within(superpuerto).getByTestId("confirm-unique-megaproject-col_superpuerto_cartagena")).toBeDisabled();
    first.unmount();

    const barranquilla = buildUniqueFixture({ regionId: "col_barranquilla" });
    const second = renderDrawer(barranquilla);
    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    fireEvent.click(screen.getByTestId("project-tab-unique"));
    expect(screen.getByTestId("confirm-unique-megaproject-col_superpuerto_cartagena")).toBeEnabled();
    second.unmount();

    const orinoquiaLocked = buildUniqueFixture({ regionId: "col_orinoquia" });
    const third = renderDrawer(orinoquiaLocked);
    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    fireEvent.click(screen.getByTestId("project-tab-unique"));
    const hub = screen.getByTestId("unique-megaproject-option-col_datacenters_orinoquia");
    expect(hub).toHaveTextContent("Futurista · Era II");
    expect(within(hub).getByTestId("unique-megaproject-tech-col_datacenters_orinoquia")).toHaveTextContent(
      "Centros de Datos Soberanos",
    );
    expect(within(hub).getByTestId("unique-megaproject-tech-col_datacenters_orinoquia")).toHaveTextContent(
      "Bloqueada",
    );
    expect(within(hub).getByTestId("unique-megaproject-resources-col_datacenters_orinoquia")).toHaveTextContent(
      /Energía 45/,
    );
    expect(within(hub).getByTestId("confirm-unique-megaproject-col_datacenters_orinoquia")).toBeDisabled();
    expect(within(hub).getByTestId("unique-megaproject-blocked-col_datacenters_orinoquia")).toHaveTextContent(
      /tech_e2_cyber_datacenters/,
    );
    third.unmount();

    const orinoquiaUnlocked = buildUniqueFixture({
      regionId: "col_orinoquia",
      unlockedTechIds: ["tech_e2_cyber_datacenters"],
    });
    renderDrawer(orinoquiaUnlocked);
    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    fireEvent.click(screen.getByTestId("project-tab-unique"));
    const unlockedHub = screen.getByTestId("unique-megaproject-option-col_datacenters_orinoquia");
    expect(within(unlockedHub).getByTestId("unique-megaproject-tech-col_datacenters_orinoquia")).toHaveTextContent(
      "Desbloqueada",
    );
    expect(within(unlockedHub).getByTestId("confirm-unique-megaproject-col_datacenters_orinoquia")).toBeEnabled();
  });

  it("muestra coste exacto e inicia una Obra Única despachando onStartUniqueMegaproject", async () => {
    const fixture = buildUniqueFixture({ regionId: "col_bogota" });
    const onStartUniqueMegaproject = vi.fn().mockResolvedValue(undefined);
    renderDrawer(fixture, { onStartUniqueMegaproject });
    const definition = createDefaultUniqueMegaprojectCatalog()["col_tunel_la_linea"]!;
    const enactedLaws =
      fixture.world.politicsV2?.["COL"]?.enactedLaws ??
      fixture.country.politicsV2?.enactedLaws ??
      DEFAULT_ENACTED_LAWS;
    const cost = computeMegaprojectCostBillions(
      definition,
      fixture.country,
      enactedLaws,
      ENGINE_CONFIG,
    );

    fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
    fireEvent.click(screen.getByTestId("project-tab-unique"));
    expect(screen.getByTestId("unique-cost-upfront-col_tunel_la_linea")).toHaveTextContent(
      txt(formatBillionsUsd(cost.upfrontCostBillions)),
    );
    expect(screen.getByTestId("unique-cost-weekly-col_tunel_la_linea")).toHaveTextContent(
      txt(formatBillionsUsd(cost.weeklyCostBillions)),
    );
    expect(screen.getByTestId("unique-cost-total-col_tunel_la_linea")).toHaveTextContent(
      txt(formatBillionsUsd(cost.totalCostBillions)),
    );

    fireEvent.click(screen.getByTestId("confirm-unique-megaproject-col_tunel_la_linea"));
    await waitFor(() => {
      expect(onStartUniqueMegaproject).toHaveBeenCalledWith("col_tunel_la_linea", "col_bogota");
    });
    await waitFor(() => {
      expect(screen.queryByTestId("megaproject-modal")).not.toBeInTheDocument();
    });
  });

  it("usa la acción startUniqueMegaproject del store si no recibe callback", async () => {
    const fixture = buildUniqueFixture({ regionId: "col_bogota" });
    const startSpy = vi.fn().mockResolvedValue(undefined);
    const original = useGameStore.getState().startUniqueMegaproject;
    useGameStore.setState({ startUniqueMegaproject: startSpy });
    try {
      renderDrawer(fixture);
      fireEvent.click(screen.getAllByTestId("open-megaproject-modal")[0]!);
      fireEvent.click(screen.getByTestId("project-tab-unique"));
      fireEvent.click(screen.getByTestId("confirm-unique-megaproject-col_tunel_la_linea"));
      await waitFor(() => {
        expect(startSpy).toHaveBeenCalledWith("col_tunel_la_linea", "col_bogota");
      });
    } finally {
      useGameStore.setState({ startUniqueMegaproject: original });
    }
  });
});
