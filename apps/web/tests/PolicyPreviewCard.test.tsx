import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyPolicies,
  computeInfrastructureEquilibrium,
  computeSecurityEquilibrium,
  previewPolicyImpact,
} from "@victoria/engine";
import App from "../src/App";
import {
  formatIndex,
  formatPercent,
  formatSignedMetricDelta,
} from "../src/lib/formatters";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import {
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

// Intl emite NBSP en es-ES; normalizamos para comparar texto.
const txt = (value: string) => value.replace(/\u00a0/g, " ");

let client: SimulationClient | null = null;

async function startTab(tabName: string, tabTestId: string): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed: "prueba-tarea-2-4" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("tab", { name: tabName }));
  await screen.findByTestId(tabTestId);
}

function slider(testId: string): HTMLInputElement {
  return screen.getByTestId(testId) as HTMLInputElement;
}

beforeEach(() => {
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  client?.dispose();
  client = null;
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

describe("PolicyPreviewCard — previsión en vivo", () => {
  it("se oculta sin cambios y se actualiza al mover el impuesto corporativo sin avanzar el mundo", async () => {
    await startTab("Economía", "economy-tab");
    expect(screen.queryByTestId("policy-preview-card")).not.toBeInTheDocument();
    expect(state().world?.tick).toBe(0);

    fireEvent.change(slider("slider-tax-corporate"), { target: { value: "45" } });

    const card = await screen.findByTestId("policy-preview-card");
    expect(card).toHaveTextContent("Si aplicas estos cambios:");
    // La previsión es puramente del motor: no se ejecutó stepWorld.
    expect(state().world?.tick).toBe(0);

    const preview = previewPolicyImpact(state().world!, "COL", state().stagedPolicies);
    expect(card).toHaveTextContent(
      txt(formatSignedMetricDelta(preview.fiscalDeltaAnnualBillions.revenue, "billionsUsd")),
    );
    expect(card).toHaveTextContent(
      txt(formatSignedMetricDelta(preview.fiscalDeltaAnnualBillions.spending, "billionsUsd")),
    );
    expect(screen.getByTestId("policy-preview-fiscal-balance")).toHaveTextContent(
      txt(formatSignedMetricDelta(preview.fiscalDeltaAnnualBillions.balance, "billionsUsd")),
    );
    expect(screen.getByTestId("policy-preview-approval")).toHaveTextContent(
      txt(formatSignedMetricDelta(preview.immediateApprovalDelta, "index")),
    );
    expect(screen.getByTestId("policy-preview-real-rate")).toHaveTextContent(
      txt(formatPercent(preview.realInterestRate.value)),
    );
    expect(screen.getByTestId("policy-preview-monetary-posture")).toHaveTextContent(
      preview.realInterestRate.label,
    );
    expect(within(card).getAllByTestId(/^policy-preview-effect-/)).toHaveLength(6);
    expect(screen.getByTestId("policy-preview-effect-investmentClimate")).toBeInTheDocument();
  });

  it("destaca la advertencia cuando el gasto supera el tope de 85 % del PIB", async () => {
    await startTab("Presupuesto e Infraestructura", "budget-tab");

    fireEvent.change(slider("budget-slider-defense"), { target: { value: "80" } });

    const card = await screen.findByTestId("policy-preview-card");
    expect(state().world?.tick).toBe(0);
    const warnings = screen.getByTestId("policy-preview-warnings");
    expect(within(warnings).getAllByTestId("policy-preview-warning").length).toBeGreaterThan(0);
    expect(txt(warnings.textContent ?? "")).toContain("tope de 85");
    expect(card).toHaveTextContent("Advertencias");
  });

  it("se actualiza al mover el arancel en Comercio y Mundo sin avanzar el mundo", async () => {
    await startTab("Comercio y Mundo", "trade-tab");

    fireEvent.change(slider("trade-tariff-slider"), { target: { value: "25" } });

    await screen.findByTestId("policy-preview-card");
    expect(state().world?.tick).toBe(0);
    expect(state().stagedPolicies.avgTariffRate).not.toBeUndefined();
    expect(screen.getByTestId("policy-preview-effect-tradeBalance")).toBeInTheDocument();
  });
});

describe("Objetivos de equilibrio en la interfaz", () => {
  it("InfrastructurePanel muestra el objetivo de infraestructura y sus palancas", async () => {
    await startTab("Presupuesto e Infraestructura", "budget-tab");
    const country = state().world!.countries.COL!;

    const equilibrium = computeInfrastructureEquilibrium(country);
    const average = (equilibrium.energy + equilibrium.transport + equilibrium.telecom) / 3;

    expect(screen.getByTestId("infrastructure-equilibrium-average")).toHaveTextContent(
      `${formatIndex(average)} / 100`,
    );
    for (const key of ["energy", "transport", "telecom"] as const) {
      expect(screen.getByTestId(`infrastructure-equilibrium-${key}`)).toHaveTextContent(
        formatIndex(equilibrium[key]),
      );
    }
    const levers = txt(screen.getByTestId("infrastructure-equilibrium-levers").textContent ?? "");
    expect(levers).toContain("energía");
    expect(levers).toContain("informalidad");
  });

  it("JournalTab muestra el objetivo de seguridad y sus palancas", async () => {
    await startTab("Journal", "journal-tab");
    const country = state().world!.countries.COL!;

    const target = computeSecurityEquilibrium(country);
    expect(screen.getByTestId("security-equilibrium-target")).toHaveTextContent(
      `${formatIndex(target)} / 100`,
    );
    const levers = txt(screen.getByTestId("security-equilibrium-levers").textContent ?? "");
    expect(levers).toContain("Defensa, Justicia y Educación");
    expect(levers).toContain("conflicto interno");
    expect(levers).toContain("informalidad");
    expect(levers).toContain("inflación");
  });

  it("refleja el cambio en educación en el equilibrio de seguridad proyectado", async () => {
    await startTab("Presupuesto e Infraestructura", "budget-tab");
    fireEvent.change(slider("budget-slider-education"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("tab", { name: "Journal" }));

    const country = state().world!.countries.COL!;
    const projected = computeSecurityEquilibrium(
      applyPolicies(country, state().stagedPolicies).country,
    );
    expect(await screen.findByTestId("security-equilibrium-projected")).toHaveTextContent(
      txt(`${formatIndex(projected)} / 100`),
    );
  });

  it("muestra los equilibrios proyectados tras el reescalado por encima del tope", async () => {
    await startTab("Presupuesto e Infraestructura", "budget-tab");
    fireEvent.change(slider("budget-slider-defense"), { target: { value: "80" } });

    const country = state().world!.countries.COL!;
    const projectedCountry = applyPolicies(country, state().stagedPolicies).country;
    const projected = computeInfrastructureEquilibrium(projectedCountry);
    const average = (projected.energy + projected.transport + projected.telecom) / 3;
    expect(await screen.findByTestId("infrastructure-equilibrium-projected")).toHaveTextContent(
      txt(`${formatIndex(average)} / 100`),
    );

    const projectedSecurity = computeSecurityEquilibrium(projectedCountry);
    fireEvent.click(screen.getByRole("tab", { name: "Journal" }));
    expect(await screen.findByTestId("security-equilibrium-projected")).toHaveTextContent(
      txt(`${formatIndex(projectedSecurity)} / 100`),
    );
  });
});
