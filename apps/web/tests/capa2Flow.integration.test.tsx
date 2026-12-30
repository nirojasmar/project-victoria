import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ENGINE_CONFIG,
  STRATEGIC_RESOURCE_IDS,
  TECH_BRANCHES,
  type PendingInteractiveEvent,
  type TechBranch,
} from "@victoria/engine";
import App from "../src/App";
import { SAVE_VERSION, SaveGameSchema, createSaveGame } from "../src/persistence/saveSchema";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

const UNCERTAIN_EVENT: PendingInteractiveEvent = {
  instanceId: "capa2_event:COL:integration",
  eventId: "capa2_event",
  countryId: "COL",
  tick: 0,
  date: "2000-01-S1",
  title: "Decisión incierta de infraestructura",
  description: "El gabinete evalúa dos caminos con resultados inciertos.",
  category: "economy",
  options: [
    {
      id: "risky_bet",
      label: "Apuesta acelerada",
      description: "El resultado depende de la reacción pública.",
      tradeoffSummary: "50% de éxito y +42 de aprobación",
      effects: { fiscalBalanceBillionsUsd: 42, governmentApprovalDelta: 7 },
      temporaryModifiers: [],
      riskLabel: "uncertain",
      outcomes: [
        {
          id: "good",
          weight: 50,
          narrativeResult: "SECRETO_RESULTADO_BUENO",
          effects: { governmentApprovalDelta: 7 },
        },
        {
          id: "bad",
          weight: 50,
          narrativeResult: "SECRETO_RESULTADO_MALO",
          effects: { governmentApprovalDelta: -9 },
        },
      ],
    },
  ],
};

async function startColombiaGame(seed: string): Promise<SimulationClient> {
  const client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  render(<App />);

  const cards = await screen.findAllByTestId("country-card");
  const colombia = cards.find((card) => card.getAttribute("data-country-id") === "COL");
  if (!colombia) throw new Error("No se encontró Colombia");
  fireEvent.click(colombia);
  fireEvent.click(screen.getByRole("radio", { name: /^Sandbox Puro/ }));
  fireEvent.change(screen.getByLabelText("Semilla reproducible"), { target: { value: seed } });
  fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));

  await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });
  await screen.findByTestId("game-hud-shell");
  return client;
}

describe("NeoWorld Capa 2 — flujo integrado web con motor real (Tarea 6.3)", () => {
  let client: SimulationClient | null = null;

  beforeEach(() => {
    localStorage.clear();
    setSimulationClient(null);
    act(() => state().resetGame());
  });

  afterEach(() => {
    cleanup();
    setSimulationClient(null);
    client?.dispose();
    client = null;
    act(() => state().resetGame());
    localStorage.clear();
  });

  it("recorre HUD, obra única, ciencia, recursos, diplomacia/ciber, evento incierto y guardado v2.1.0", async () => {
    const seed = "capa2-flow-integration";
    client = await startColombiaGame(seed);

    // HUD base + 6 signos vitales + mapa real.
    expect(screen.getByTestId("game-hud-shell")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toBeInTheDocument();
    for (const vital of ["fiscal", "gdp", "inflation", "stability", "order", "science"]) {
      expect(screen.getByTestId(`vital-${vital}`)).toBeInTheDocument();
    }
    expect(screen.getAllByRole("button", { name: /^Desglose causal de / })).toHaveLength(6);

    // Desbloquea una operación ciber defensiva para poder lanzarla desde la UI.
    const baseSnapshot = await state().exportSaveSnapshot();
    if (!baseSnapshot) throw new Error("Sin snapshot inicial");
    const baseTech = baseSnapshot.world.technology?.["COL"];
    const baseCountry = baseSnapshot.world.countries["COL"];
    if (!baseTech || !baseCountry) throw new Error("Sin estado base de COL");
    const unlockedTechIds = Array.from(
      new Set([...baseTech.unlockedTechIds, "tech_e1_cyber_defense"]),
    );
    await act(async () => {
      await state().loadFromSave(
        {
          ...baseSnapshot,
          world: {
            ...baseSnapshot.world,
            technology: {
              ...baseSnapshot.world.technology,
              COL: { ...baseTech, unlockedTechIds },
            },
            countries: {
              ...baseSnapshot.world.countries,
              COL: { ...baseCountry, unlockedTechIds },
            },
          },
        },
        { playerCountryId: "COL", seed },
      );
    });

    // Ciudad: CityDrawer -> ProjectBuildModal -> pestaña de Megaproyectos Únicos -> Túnel de la Línea.
    fireEvent.click(screen.getByTestId("region-compact-col_bogota"));
    const cityDrawer = await screen.findByTestId("city-drawer");
    expect(within(cityDrawer).getByTestId("project-budget-badge")).toBeInTheDocument();

    fireEvent.click(within(cityDrawer).getAllByTestId("open-megaproject-modal")[0]!);
    const modal = await screen.findByTestId("megaproject-modal");
    expect(within(modal).getByTestId("project-budget-badge")).toBeInTheDocument();
    fireEvent.click(within(modal).getByTestId("project-tab-unique"));
    expect(within(modal).getByTestId("project-tab-unique")).toHaveTextContent("Megaproyectos Únicos");
    expect(
      within(modal).getByTestId("unique-megaproject-option-col_tunel_la_linea"),
    ).toBeInTheDocument();

    fireEvent.click(within(modal).getByTestId("confirm-unique-megaproject-col_tunel_la_linea"));
    await waitFor(
      () => {
        const region = state().world?.countries.COL?.regions?.find((r) => r.id === "col_bogota");
        expect(
          region?.megaprojects.some(
            (project) => String(project.definitionId) === "col_tunel_la_linea",
          ),
        ).toBe(true);
      },
      { timeout: 10_000 },
    );
    const project = state()
      .world!.countries.COL!.regions!.flatMap((region) => region.megaprojects)
      .find((candidate) => String(candidate.definitionId) === "col_tunel_la_linea")!;
    expect(
      state().world!.countries.COL!.journalEntries.some(
        (entry) => entry.id === "journal_col_la_linea",
      ),
    ).toBe(true);
    expect(await screen.findByTestId(`outliner-project-${project.instanceId}`)).toBeInTheDocument();

    fireEvent.click(within(cityDrawer).getByRole("button", { name: "Cerrar panel de ciudad" }));
    await waitFor(() => expect(screen.queryByTestId("city-drawer")).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId("drawer-button-journal"));
    const journalDrawer = await screen.findByTestId("journal-drawer");
    expect(await within(journalDrawer).findByTestId("journal-entry-journal_col_la_linea")).toBeInTheDocument();
    expect(
      within(journalDrawer).getByTestId("unique-journal-col_tunel_la_linea"),
    ).toHaveTextContent("En curso");
    fireEvent.click(screen.getByRole("button", { name: "Cerrar Journal" }));

    // Ciencia: selecciona una tecnología ofertada y la refleja en el outliner.
    fireEvent.click(screen.getByTestId("drawer-button-tech"));
    const techPanel = await screen.findByTestId("tech-panel");
    expect(within(techPanel).getByTestId("tech-science-weekly")).toBeInTheDocument();
    const techState = state().world?.technology?.["COL"];
    if (!techState) throw new Error("Sin estado tecnológico para COL");
    const branch = TECH_BRANCHES.find(
      (candidate: TechBranch) =>
        techState.activeResearchByBranch[candidate] === null &&
        techState.offeredChoicesByBranch[candidate].length > 0,
    );
    if (!branch) throw new Error("Sin rama tecnológica disponible para investigar");
    const techId = techState.offeredChoicesByBranch[branch][0];
    if (!techId) throw new Error("Sin oferta tecnológica en la rama");
    fireEvent.click(within(techPanel).getByTestId(`tech-start-${techId}`));
    await waitFor(() => {
      expect(state().world?.technology?.["COL"]?.activeResearchByBranch[branch]?.techId).toBe(techId);
    });
    expect(screen.getByTestId("outliner-science").textContent).toContain(techId);
    fireEvent.click(screen.getByTestId("drawer-button-tech"));
    await waitFor(() => expect(screen.queryByTestId("tech-panel")).not.toBeInTheDocument());

    // Recursos estratégicos: propone y confirma un acuerdo bilateral.
    fireEvent.click(screen.getByTestId("drawer-button-resources"));
    expect(await screen.findByTestId("resources-panel")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toHaveAttribute("data-active-lens", "resources");

    const world = state().world;
    const resources = world?.strategicResources;
    if (!world || !resources) throw new Error("Sin estado de recursos estratégicos");
    const epsilon = ENGINE_CONFIG.strategicResources.conditionEpsilon;
    const foreignPlayable = world.countryOrder.filter(
      (countryId) => countryId !== "COL" && world.countries[countryId]?.playable === true,
    );
    const resourceId = STRATEGIC_RESOURCE_IDS.find((candidate) => {
      const playerBalance = resources.balancesByCountry["COL"]?.[candidate];
      if (!playerBalance || playerBalance.netBalance >= -epsilon) return false;
      return foreignPlayable.some((supplierId) => {
        const supplierBalance = resources.balancesByCountry[supplierId]?.[candidate];
        return supplierBalance !== undefined && supplierBalance.production - supplierBalance.demand > epsilon;
      });
    });
    if (!resourceId) throw new Error("Sin recurso deficitario con proveedor con superávit");
    const agreementsBefore = resources.agreements.filter(
      (agreement) => agreement.supplierId === "COL" || agreement.buyerId === "COL",
    ).length;

    fireEvent.click(screen.getByTestId(`resource-propose-${resourceId}`));
    await screen.findByTestId("resource-proposal-preview");
    expect(screen.getByTestId("resource-preview-factors").textContent).toContain(
      "Relación bilateral",
    );
    if (screen.getByTestId("resource-preview-accepted").textContent !== "Aceptada") {
      const supplierButtons = within(screen.getByTestId("resource-suppliers")).getAllByRole("button");
      for (const button of supplierButtons) {
        if (screen.getByTestId("resource-preview-accepted").textContent === "Aceptada") break;
        fireEvent.click(button);
      }
    }
    await waitFor(() => {
      expect(screen.getByTestId("resource-preview-accepted").textContent).toBe("Aceptada");
    });
    fireEvent.click(screen.getByTestId("resource-confirm-proposal"));
    await waitFor(() => {
      const playerAgreements = (state().world?.strategicResources?.agreements ?? []).filter(
        (agreement) => agreement.supplierId === "COL" || agreement.buyerId === "COL",
      );
      expect(playerAgreements.length).toBe(agreementsBefore + 1);
    });
    const newAgreement =
      state().world?.strategicResources?.agreements[
        (state().world?.strategicResources?.agreements.length ?? 0) - 1
      ];
    if (!newAgreement) throw new Error("Sin acuerdo nuevo");
    expect(await screen.findByTestId(`resource-agreement-${newAgreement.id}`)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("drawer-button-resources"));
    await waitFor(() => expect(screen.queryByTestId("resources-panel")).not.toBeInTheDocument());

    // Diplomacia/Ciber: clic en país extranjero abre panel, lanza operación sin porcentajes.
    fireEvent.click(screen.getByTestId("map-country-USA"));
    const diplomacyPanel = await screen.findByTestId("diplomacy-panel");
    expect(screen.getByTestId("world-map-gl")).toHaveAttribute("data-active-lens", "diplomacy_cyber");
    expect(within(diplomacyPanel).getByTestId("diplomacy-country-select")).toHaveValue("USA");
    expect(within(diplomacyPanel).getByTestId("diplomacy-relation-score")).toBeInTheDocument();
    const risk = screen.getByTestId("cyber-risk-tech_espionage");
    expect(risk.textContent).toMatch(/^Riesgo (bajo|moderado|alto|extremo)$/);
    expect(risk.textContent).not.toMatch(/[%\d]/);
    fireEvent.click(screen.getByTestId("cyber-launch-tech_espionage"));
    await waitFor(() => {
      const active = state().world?.cyber?.byCountry["COL"]?.activeOperations ?? [];
      expect(active.some((operation) => operation.opType === "tech_espionage")).toBe(true);
    });
    const activeOperation = state().world?.cyber?.byCountry["COL"]?.activeOperations[0];
    if (!activeOperation) throw new Error("Sin operación cibernética activa");
    expect(activeOperation.targetCountryId).toBe("USA");
    expect(screen.getByTestId("outliner-cyber").textContent).toContain("tech_espionage");
    expect(screen.getByTestId("outliner-cyber").textContent).toContain("USA");
    fireEvent.click(screen.getByTestId("drawer-button-diplomacy"));
    await waitFor(() => expect(screen.queryByTestId("diplomacy-panel")).not.toBeInTheDocument());

    // Evento incierto: modal centrado, sin spoilers numéricos; resolución vía store.
    const eventSnapshot = await state().exportSaveSnapshot();
    if (!eventSnapshot) throw new Error("Sin snapshot para evento");
    act(() => state().setAutoPauseOnEvent(false));
    await act(async () => {
      await state().loadFromSave(
        {
          ...eventSnapshot,
          world: { ...eventSnapshot.world, pendingEvents: [UNCERTAIN_EVENT] },
        },
        { playerCountryId: "COL", seed },
      );
    });
    fireEvent.click(await screen.findByTestId(`alert-event-${UNCERTAIN_EVENT.instanceId}`));
    const eventModal = await screen.findByTestId("event-decision-modal");
    expect(screen.getByTestId("event-decision-backdrop")).toHaveClass(
      "items-center",
      "justify-center",
    );
    expect(within(eventModal).getByTestId("event-option-risk-badge")).toHaveTextContent(
      "Resultado incierto",
    );
    expect(eventModal.textContent).not.toContain("%");
    expect(eventModal.textContent).not.toContain("50");
    expect(eventModal.textContent).not.toContain("42");
    expect(eventModal.textContent).not.toContain("SECRETO_RESULTADO");
    fireEvent.click(within(eventModal).getByRole("button", { name: /Apuesta acelerada/ }));
    await waitFor(() => {
      expect(
        state().world!.pendingEvents.some(
          (event) => event.instanceId === UNCERTAIN_EVENT.instanceId,
        ),
      ).toBe(false);
    });
    expect(screen.queryByTestId("event-decision-modal")).not.toBeInTheDocument();

    // Guardado/carga v2.1.0 conserva proyecto, acuerdo, ciencia y operación ciber.
    const savedPayload = await state().exportSaveSnapshot();
    if (!savedPayload) throw new Error("Sin snapshot v2.1.0");
    const saved = createSaveGame(
      savedPayload,
      { playerCountryId: "COL", seed, mode: savedPayload.world.mode },
      "2026-01-01T00:00:00.000Z",
    );
    expect(SAVE_VERSION).toBe("2.1.0");
    expect(saved.saveVersion).toBe("2.1.0");
    expect(SaveGameSchema.safeParse(saved).success).toBe(true);
    expect(
      saved.world.countries.COL?.regions
        ?.flatMap((region) => region.megaprojects)
        .some((candidate) => candidate.instanceId === project.instanceId),
    ).toBe(true);
    expect(
      saved.world.strategicResources?.agreements.some(
        (agreement) => agreement.id === newAgreement.id,
      ),
    ).toBe(true);
    expect(saved.world.cyber?.byCountry["COL"]?.activeOperations.some(
      (operation) => operation.id === activeOperation.id,
    )).toBe(true);

    await act(async () => {
      await state().loadFromSave(saved, { playerCountryId: "COL", seed });
    });
    await waitFor(() => {
      expect(state().screen).toBe("dashboard");
      expect(state().world?.tick).toBe(saved.world.tick);
    });
    expect(
      state()
        .world!.countries.COL!.regions!.flatMap((region) => region.megaprojects)
        .some((candidate) => candidate.instanceId === project.instanceId),
    ).toBe(true);
    expect(
      state().world!.strategicResources!.agreements.some(
        (agreement) => agreement.id === newAgreement.id,
      ),
    ).toBe(true);
    expect(
      state().world!.cyber!.byCountry["COL"]!.activeOperations.some(
        (operation) => operation.id === activeOperation.id,
      ),
    ).toBe(true);
    expect(await screen.findByTestId("game-hud-shell")).toBeInTheDocument();
  }, 60_000);
});
