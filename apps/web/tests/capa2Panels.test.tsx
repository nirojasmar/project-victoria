import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ENGINE_CONFIG,
  STRATEGIC_RESOURCE_IDS,
  TECH_BRANCHES,
  type TechBranch,
} from "@victoria/engine";
import App from "../src/App";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

async function startGame(client: SimulationClient, seed: string): Promise<void> {
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed });
  render(<App />);
  await screen.findByTestId("top-vital-bar");
}

describe("Capa 2 — Paneles de Ciencia, Recursos y Diplomacia/Ciber (Tarea 6.2)", () => {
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

  it("inicia una investigación desde TechPanel y la refleja en el estado y el RightOutliner", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "capa2-panels-tech");

    fireEvent.click(screen.getByTestId("drawer-button-tech"));
    const panel = await screen.findByTestId("tech-panel");
    expect(within(panel).getByTestId("tech-science-weekly")).toBeInTheDocument();
    expect(within(panel).getByTestId("tech-milestone-progress")).toBeInTheDocument();
    expect(within(panel).getByTestId("tech-milestone-bar")).toBeInTheDocument();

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

    fireEvent.click(screen.getByTestId(`tech-start-${techId}`));

    await waitFor(() => {
      expect(state().world?.technology?.["COL"]?.activeResearchByBranch[branch]?.techId).toBe(
        techId,
      );
    });
    expect(screen.getByTestId("outliner-science").textContent).toContain(techId);
  });

  it("propone un acuerdo de recursos en dos clics con vista previa de la evaluación de la IA", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "capa2-panels-resources");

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
    expect(screen.getByTestId("resource-preview-factors").textContent).toContain("Relación bilateral");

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
      const agreements = state().world?.strategicResources?.agreements ?? [];
      const playerAgreements = agreements.filter(
        (agreement) => agreement.supplierId === "COL" || agreement.buyerId === "COL",
      );
      expect(playerAgreements.length).toBe(agreementsBefore + 1);
    });
    const agreements = state().world?.strategicResources?.agreements ?? [];
    const newAgreement = agreements[agreements.length - 1];
    if (!newAgreement) throw new Error("Sin acuerdo nuevo");
    expect(await screen.findByTestId(`resource-agreement-${newAgreement.id}`)).toBeInTheDocument();
    expect(newAgreement.resourceId).toBe(resourceId);
  });

  it("abre Diplomacia al clicar un país extranjero, cambia la postura ciber y lanza una operación con riesgo cualitativo", async () => {
    client = createSimulationClient({ inMemory: true });
    await startGame(client, "capa2-panels-diplomacy");
    const seed = "capa2-panels-diplomacy";

    const snapshot = await state().exportSaveSnapshot();
    if (!snapshot) throw new Error("Sin snapshot");
    const techState = snapshot.world.technology?.["COL"];
    const country = snapshot.world.countries["COL"];
    if (!techState || !country) throw new Error("Sin estado base de COL");
    const unlockedTechIds = Array.from(
      new Set([...techState.unlockedTechIds, "tech_e1_cyber_defense"]),
    );
    await act(async () => {
      await state().loadFromSave(
        {
          ...snapshot,
          world: {
            ...snapshot.world,
            technology: {
              ...snapshot.world.technology,
              COL: { ...techState, unlockedTechIds },
            },
            countries: {
              ...snapshot.world.countries,
              COL: { ...country, unlockedTechIds },
            },
          },
        },
        { playerCountryId: "COL", seed },
      );
    });

    fireEvent.click(screen.getByTestId("map-country-USA"));
    const panel = await screen.findByTestId("diplomacy-panel");
    expect(screen.getByTestId("world-map-gl")).toHaveAttribute("data-active-lens", "diplomacy_cyber");
    expect((screen.getByTestId("diplomacy-country-select") as HTMLSelectElement).value).toBe("USA");
    expect(within(panel).getByTestId("diplomacy-relation-score")).toBeInTheDocument();
    expect(within(panel).getByTestId("diplomacy-relation-trust")).toBeInTheDocument();
    const alliancePreview = within(panel).getByTestId("diplomacy-alliance-preview");
    expect(alliancePreview.textContent).toContain("Relación bilateral");
    expect(alliancePreview.textContent).toContain("Confianza bilateral");

    fireEvent.click(screen.getByTestId("cyber-posture-hardened"));
    await waitFor(() => {
      expect(state().world?.cyber?.byCountry["COL"]?.defensePosture).toBe("hardened");
    });

    const launch = screen.getByTestId("cyber-launch-tech_espionage");
    expect(launch).not.toBeDisabled();
    const risk = screen.getByTestId("cyber-risk-tech_espionage");
    expect(risk.textContent).toMatch(/^Riesgo (bajo|moderado|alto|extremo)$/);
    expect(risk.textContent).not.toMatch(/[%\d]/);

    fireEvent.click(launch);
    await waitFor(() => {
      const active = state().world?.cyber?.byCountry["COL"]?.activeOperations ?? [];
      expect(active.some((operation) => operation.opType === "tech_espionage")).toBe(true);
    });
    const activeOperation = state().world?.cyber?.byCountry["COL"]?.activeOperations[0];
    if (!activeOperation) throw new Error("Sin operación cibernética activa");
    expect(activeOperation.targetCountryId).toBe("USA");
    expect(screen.getByTestId("outliner-cyber").textContent).toContain("tech_espionage");
    expect(screen.getByTestId("outliner-cyber").textContent).toContain("USA");
    expect(await screen.findByTestId(`cyber-active-op-${activeOperation.id}`)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`cyber-cancel-${activeOperation.id}`));
    await waitFor(() => {
      expect(state().world?.cyber?.byCountry["COL"]?.activeOperations).toHaveLength(0);
    });
  });
});
