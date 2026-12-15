import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CABINET_MANDATE_CATALOG, MINISTRY_IDS } from "@victoria/engine";
import App from "../src/App";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

let client: SimulationClient | null = null;

async function startGame(playerCountryId = "COL"): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode: "sandbox", seed: "prueba-tarea-4-3" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("tab", { name: "Gabinete" }));
  await screen.findByTestId("cabinet-tab");
}

async function appointAndDelegate(
  ministry: "finance" | "central_bank" | "industry_trade" | "infra_social" | "security_defense",
  ministerId: string,
): Promise<void> {
  await state().applyCabinetAction({
    type: "appoint_minister",
    ministry,
    ministerId,
  });
  await state().applyCabinetAction({
    type: "set_delegated",
    ministry,
    delegated: true,
  });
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

describe("CabinetTab — carteras y controles", () => {
  it("renderiza las 5 carteras, los bonos pasivos y deshabilita delegación en carteras vacantes", async () => {
    await startGame();

    for (const ministry of MINISTRY_IDS) {
      expect(screen.getByTestId(`cabinet-card-${ministry}`)).toBeInTheDocument();
      expect(screen.getByTestId(`cabinet-vacant-${ministry}`)).toHaveTextContent(
        "Cartera vacante",
      );
      expect(screen.getByTestId(`cabinet-delegate-${ministry}`)).toBeDisabled();
      expect(screen.getByTestId(`cabinet-mandate-${ministry}`)).toBeDisabled();
    }

    expect(screen.getByTestId("cabinet-passive-integrity")).toBeInTheDocument();
    expect(screen.getByTestId("cabinet-passive-competence")).toBeInTheDocument();
    expect(screen.getByTestId("cabinet-passive-ideology-economic")).toBeInTheDocument();
    expect(screen.getByTestId("cabinet-passive-ideology-institutional")).toBeInTheDocument();
  });

  it("permite nombrar y reemplazar un ministro desde el pool, cambiar mandato y alternar delegación", async () => {
    await startGame();

    fireEvent.change(screen.getByTestId("cabinet-minister-select-finance"), {
      target: { value: "min_fin_2" },
    });
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.finance?.minister.id).toBe("min_fin_2"),
    );
    expect(screen.getByTestId("cabinet-minister-name-finance")).toHaveTextContent(
      "Miguel Torres",
    );
    expect(screen.getByTestId("cabinet-delegate-finance")).not.toBeDisabled();

    fireEvent.change(screen.getByTestId("cabinet-minister-select-finance"), {
      target: { value: "min_fin_3" },
    });
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.finance?.minister.id).toBe("min_fin_3"),
    );
    expect(screen.getByTestId("cabinet-minister-name-finance")).toHaveTextContent(
      "Sofía Herrera",
    );

    fireEvent.change(screen.getByTestId("cabinet-mandate-finance"), {
      target: { value: "growth_stimulus" },
    });
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.finance?.mandate).toBe("growth_stimulus"),
    );
    const mandate = CABINET_MANDATE_CATALOG.finance.find(
      (entry) => entry.id === "growth_stimulus",
    );
    expect(mandate).toBeDefined();
    expect(screen.getByTestId("cabinet-mandate-description-finance")).toHaveTextContent(
      mandate!.description,
    );

    fireEvent.click(screen.getByTestId("cabinet-delegate-finance"));
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.finance?.delegated).toBe(true),
    );
    expect(screen.getByTestId("cabinet-status-finance")).toHaveTextContent("Delegado a IA");

    fireEvent.click(screen.getByTestId("cabinet-delegate-finance"));
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.finance?.delegated).toBe(false),
    );
    expect(screen.getByTestId("cabinet-status-finance")).toHaveTextContent("Manual");
  });
});

describe("CabinetTab — ministros IA en el motor", () => {
  it("al delegar con mandato anti_inflation y avanzar 4 semanas produce decisiones reales y memorandos visibles en el Buzón", async () => {
    await startGame();
    const initialRate = state().world?.countries.COL?.economy.centralBankRate ?? 0;

    fireEvent.change(screen.getByTestId("cabinet-minister-select-central_bank"), {
      target: { value: "min_cb_1" },
    });
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.central_bank?.minister.id).toBe("min_cb_1"),
    );
    fireEvent.change(screen.getByTestId("cabinet-mandate-central_bank"), {
      target: { value: "anti_inflation" },
    });
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.central_bank?.mandate).toBe("anti_inflation"),
    );
    fireEvent.click(screen.getByTestId("cabinet-delegate-central_bank"));
    await waitFor(() =>
      expect(state().world?.cabinet?.COL?.central_bank?.delegated).toBe(true),
    );

    fireEvent.click(screen.getByRole("button", { name: "+4 Sem" }));
    await waitFor(() => expect(state().world?.tick).toBe(4), { timeout: 10_000 });

    const world = state().world;
    expect(world?.cabinet?.COL?.central_bank?.lastActionTick).toBeGreaterThanOrEqual(0);
    expect(world?.countries.COL?.economy.centralBankRate).toBeGreaterThan(initialRate);

    const memos = (world?.inbox ?? []).filter((message) => message.category === "minister");
    expect(memos.length).toBeGreaterThan(0);
    const memo = memos[0];
    expect(memo?.sender).toBe("David Chen");
    expect(memo?.title).toContain("Estabilidad de precios — Banco Central");
    expect(memo?.body).toContain("tasa de política monetaria");

    fireEvent.click(screen.getByRole("tab", { name: /^Buzón/ }));
    await screen.findByRole("region", { name: "Buzón" });
    fireEvent.click(screen.getByRole("button", { name: "Ministerios" }));

    await waitFor(() =>
      expect(
        screen.getAllByText(/Estabilidad de precios — Banco Central/).length,
      ).toBeGreaterThan(0),
    );
    expect(screen.getAllByText("Ministerio").length).toBeGreaterThan(0);
  });
});

describe("EconomyTab y BudgetTab — badges de delegación IA", () => {
  it("muestra el badge en las palancas económicas delegadas sin bloquear el control manual", async () => {
    await startGame();
    await appointAndDelegate("finance", "min_fin_1");
    await appointAndDelegate("central_bank", "min_cb_1");

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    await screen.findByTestId("economy-tab");

    expect(screen.getByTestId("ai-managed-central-bank-rate")).toHaveTextContent(
      "Gestionado por Ministro IA",
    );
    for (const key of ["income", "corporate", "consumption"]) {
      expect(screen.getByTestId(`ai-managed-tax-${key}`)).toHaveTextContent(
        "Gestionado por Ministro IA",
      );
    }

    const rateSlider = screen.getByTestId("slider-central-bank-rate") as HTMLInputElement;
    const taxSlider = screen.getByTestId("slider-tax-income") as HTMLInputElement;
    expect(rateSlider).not.toBeDisabled();
    expect(taxSlider).not.toBeDisabled();

    fireEvent.change(rateSlider, { target: { value: "10" } });
    fireEvent.change(taxSlider, { target: { value: "40" } });
    expect(state().stagedPolicies.centralBankRate).toBeCloseTo(0.1, 5);
    expect(state().stagedPolicies.taxRates?.income).toBeCloseTo(0.4, 5);
  });

  it("muestra el badge en las partidas presupuestarias delegadas sin bloquear el control manual", async () => {
    await startGame();
    await appointAndDelegate("infra_social", "min_infra_1");
    await appointAndDelegate("security_defense", "min_sec_1");

    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    await screen.findByTestId("budget-tab");

    for (const key of [
      "infrastructure",
      "education",
      "healthAndSocial",
      "researchAndDev",
      "defense",
      "adminAndJustice",
    ]) {
      expect(screen.getByTestId(`ai-managed-budget-${key}`)).toHaveTextContent(
        "Gestionado por Ministro IA",
      );
    }

    const infraSlider = screen.getByTestId("budget-slider-infrastructure") as HTMLInputElement;
    const defenseSlider = screen.getByTestId("budget-slider-defense") as HTMLInputElement;
    expect(infraSlider).not.toBeDisabled();
    expect(defenseSlider).not.toBeDisabled();

    fireEvent.change(infraSlider, { target: { value: "10" } });
    fireEvent.change(defenseSlider, { target: { value: "8" } });
    expect(state().stagedPolicies.budgetPctGdp?.infrastructure).toBeCloseTo(0.1, 5);
    expect(state().stagedPolicies.budgetPctGdp?.defense).toBeCloseTo(0.08, 5);
  });
});
