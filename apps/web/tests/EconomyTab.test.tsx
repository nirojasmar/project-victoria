import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POLICY_LIMITS } from "@victoria/engine";
import App from "../src/App";
import { formatSignedPp } from "../src/lib/formatters";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import {
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

let client: SimulationClient | null = null;

/** Arranca una partida reproducible y abre la pestaña de Economía. */
async function startEconomyTab(playerCountryId = "COL"): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode: "sandbox", seed: "prueba-tarea-3-1" });
  render(<App />);
  fireEvent.click(await screen.findByRole("tab", { name: "Economía" }));
  await screen.findByTestId("economy-tab");
}

function postureFor(realRate: number): string {
  if (Math.abs(realRate) < 1e-9) return "Neutral";
  return realRate > 0 ? "Restrictiva" : "Expansiva";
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

describe("EconomyTab — renderizado inicial", () => {
  it("muestra los cinco sectores, la informalidad y el clima de inversión del motor", async () => {
    await startEconomyTab();
    const country = state().world?.countries.COL;
    if (!country) throw new Error("La partida de prueba no carga Colombia.");

    expect(screen.getAllByTestId(/^sector-row-/)).toHaveLength(5);
    for (const id of ["agriculture", "oilAndMining", "industry", "services", "technology"]) {
      expect(screen.getByTestId(`sector-row-${id}`)).toBeInTheDocument();
      expect(screen.queryByTestId(`sector-growth-${id}`)).not.toBeInTheDocument();
    }
    expect(screen.getAllByText("Estado inicial · sin comparativa")).toHaveLength(5);

    expect(screen.getByTestId("informality-value")).toHaveTextContent(/%/);
    expect(screen.getAllByTestId(/^climate-pillar-/)).toHaveLength(5);
    expect(screen.getByTestId("investment-climate-value")).toHaveTextContent(
      /^\d/,
    );
  });

  it("etiqueta la postura monetaria vigente con la tasa real del estado", async () => {
    await startEconomyTab();
    const country = state().world?.countries.COL;
    if (!country) throw new Error("La partida de prueba no carga Colombia.");

    const realRate = country.economy.centralBankRate - country.economy.inflationRate;
    expect(screen.getByTestId("monetary-posture-current")).toHaveTextContent(
      postureFor(realRate),
    );
    expect(screen.getByTestId("reset-policies")).toBeDisabled();
  });
});

describe("EconomyTab — borrador de políticas", () => {
  it("mueve un impuesto al borrador sin mutar el mundo y muestra el delta en pp", async () => {
    await startEconomyTab();
    const before = structuredClone(state().world);
    const currentIncome = state().world?.countries.COL?.fiscal.taxRates.income ?? 0;

    fireEvent.change(slider("slider-tax-income"), { target: { value: "40" } });

    expect(state().stagedPolicies.taxRates?.income).toBeCloseTo(0.4, 5);
    expect(state().world).toEqual(before);
    expect(state().world?.countries.COL?.fiscal.taxRates.income).toBe(currentIncome);
    expect(screen.getByTestId("slider-tax-income-delta")).toHaveTextContent(
      formatSignedPp(0.4 - currentIncome),
    );
    expect(screen.getByTestId("staged-policy-badge")).toBeInTheDocument();
  });

  it("marca la postura restrictiva y expansiva según la tasa del borrador", async () => {
    await startEconomyTab();
    const inflation = state().world?.countries.COL?.economy.inflationRate ?? 0;

    fireEvent.change(slider("slider-central-bank-rate"), { target: { value: "20" } });
    expect(screen.getByTestId("monetary-posture-draft")).toHaveTextContent(
      postureFor(0.2 - inflation),
    );

    fireEvent.change(slider("slider-central-bank-rate"), { target: { value: "-2" } });
    expect(state().stagedPolicies.centralBankRate).toBeCloseTo(-0.02, 5);
    expect(screen.getByTestId("monetary-posture-draft")).toHaveTextContent("Expansiva");
  });

  it("descarta el borrador sin tocar el mundo", async () => {
    await startEconomyTab();

    fireEvent.change(slider("slider-tax-corporate"), { target: { value: "45" } });
    expect(state().stagedPolicies.taxRates?.corporate).toBeCloseTo(0.45, 5);

    fireEvent.click(screen.getByTestId("reset-policies"));

    expect(state().stagedPolicies).toEqual({});
    expect(screen.getByTestId("reset-policies")).toBeDisabled();
    expect(screen.queryByTestId("staged-policy-badge")).not.toBeInTheDocument();
  });

  it("muestra el delta de la tasa de interés respecto a la vigente", async () => {
    await startEconomyTab();
    const currentRate = state().world?.countries.COL?.economy.centralBankRate ?? 0;

    fireEvent.change(slider("slider-central-bank-rate"), { target: { value: "20" } });

    expect(screen.getByTestId("slider-central-bank-rate-delta")).toHaveTextContent(
      formatSignedPp(0.2 - currentRate),
    );
  });

  it("resume la variación agregada de carga tributaria (taxChangeDelta)", async () => {
    await startEconomyTab();
    const taxes = state().world?.countries.COL?.fiscal.taxRates;
    if (!taxes) throw new Error("La partida de prueba no carga los impuestos de Colombia.");

    expect(screen.getByTestId("tax-change-delta")).toHaveTextContent(
      formatSignedPp(0),
    );

    fireEvent.change(slider("slider-tax-income"), { target: { value: "40" } });
    expect(screen.getByTestId("tax-change-delta")).toHaveTextContent(
      `Variación de carga tributaria total (taxChangeDelta): ${formatSignedPp(0.4 - taxes.income)}`,
    );

    fireEvent.change(slider("slider-tax-corporate"), { target: { value: "30" } });
    expect(screen.getByTestId("tax-change-delta")).toHaveTextContent(
      formatSignedPp(0.4 - taxes.income + 0.3 - taxes.corporate),
    );
  });

  it("marca la postura Neutral cuando la tasa del borrador iguala la inflación", async () => {
    await startEconomyTab();
    const inflation = state().world?.countries.COL?.economy.inflationRate ?? 0;

    fireEvent.change(slider("slider-central-bank-rate"), {
      target: { value: `${inflation * 100}` },
    });

    expect(screen.getByTestId("monetary-posture-draft")).toHaveTextContent("Neutral");
  });

  it("respeta los límites de POLICY_LIMITS en los sliders", async () => {
    await startEconomyTab();

    for (const id of ["slider-tax-income", "slider-tax-corporate", "slider-tax-consumption"]) {
      expect(slider(id).min).toBe(String(POLICY_LIMITS.taxRateMin * 100));
      expect(slider(id).max).toBe(String(POLICY_LIMITS.taxRateMax * 100));
    }
    expect(slider("slider-central-bank-rate").min).toBe(
      String(POLICY_LIMITS.centralBankRateMin * 100),
    );
    expect(slider("slider-central-bank-rate").max).toBe(
      String(POLICY_LIMITS.centralBankRateMax * 100),
    );
  });

  it("descarta cambios de Economía sin borrar un borrador previo de Presupuesto", async () => {
    await startEconomyTab();
    state().stagePolicyChange({ budgetPctGdp: { infrastructure: 0.2 } });

    fireEvent.change(slider("slider-tax-income"), { target: { value: "40" } });
    fireEvent.click(screen.getByTestId("reset-policies"));

    expect(state().stagedPolicies).toEqual({ budgetPctGdp: { infrastructure: 0.2 } });
  });

  it("aplica el cambio en el motor al avanzar un mes y muestra drivers reales", async () => {
    await startEconomyTab();

    fireEvent.change(slider("slider-tax-income"), { target: { value: "40" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar en próxima semana" }));

    await waitFor(() => expect(state().world?.tick).toBe(1), { timeout: 10_000 });

    expect(state().stagedPolicies).toEqual({});
    expect(state().world?.countries.COL?.fiscal.taxRates.income).toBeCloseTo(0.4, 5);

    expect(screen.getAllByTestId(/^sector-row-/)).toHaveLength(5);
    expect(screen.getAllByTestId(/^sector-growth-/)).toHaveLength(5);

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Informalidad" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de Informalidad" });
    expect(within(dialog).getAllByTestId(/^causal-driver-/).length).toBeGreaterThan(0);
  });
});
