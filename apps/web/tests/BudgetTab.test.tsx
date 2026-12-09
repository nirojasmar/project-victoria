import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POLICY_LIMITS } from "@victoria/engine";
import App from "../src/App";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";
import {
  formatIndex,
  formatPercent,
  formatPercentPrecise,
  formatSignedMetricDelta,
  formatSignedPp,
} from "../src/lib/formatters";

const state = () => useGameStore.getState();

// toHaveTextContent normaliza espacios, Intl emite NBSP: compara ambos igual.
const txt = (value: string) => value.replace(/\u00a0/g, " ");

const BUDGET_KEYS = [
  "infrastructure",
  "education",
  "healthAndSocial",
  "researchAndDev",
  "defense",
  "adminAndJustice",
] as const;

let client: SimulationClient | null = null;

async function startGame(playerCountryId = "COL"): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode: "sandbox", seed: "prueba-tarea-3-2" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
}

async function clickAdvance(label: string, expectedTick: number): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(state().world?.tick).toBe(expectedTick), { timeout: 10_000 });
}

function budgetSlider(key: (typeof BUDGET_KEYS)[number]): HTMLInputElement {
  return screen.getByTestId(`budget-slider-${key}`) as HTMLInputElement;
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

describe("BudgetTab — asignación presupuestaria", () => {
  it("en el tick 0 muestra los 6 sliders, el gasto total y un estado fiscal inicial sin cifras falsas", async () => {
    await startGame();

    expect(screen.getByTestId("fiscal-initial-state")).toHaveTextContent("Sin cierre mensual aún");
    expect(screen.queryAllByTestId(/^fiscal-driver-/)).toHaveLength(0);

    const country = state().world!.countries.COL!;
    for (const key of BUDGET_KEYS) {
      expect(budgetSlider(key).valueAsNumber).toBeCloseTo(
        country.fiscal.budgetPctGdp[key] * 100,
        1,
      );
    }

    const baseTotal = BUDGET_KEYS.reduce((sum, key) => sum + country.fiscal.budgetPctGdp[key], 0);
    expect(screen.getByTestId("budget-total-value")).toHaveTextContent(
      txt(formatPercentPrecise(baseTotal)),
    );
    expect(screen.getByTestId("budget-total-variation")).toHaveTextContent("vs. presupuesto actual");
    expect(screen.getByTestId("budget-total-status")).toHaveTextContent("Dentro del rango permitido");
    expect(screen.getByRole("button", { name: "Descartar borrador" })).toBeDisabled();
  });

  it("actualiza el borrador sin mutar el mundo y avisa cuando supera el máximo o cae bajo el mínimo", async () => {
    await startGame();
    const worldBudgetBefore = structuredClone(
      state().world!.countries.COL!.fiscal.budgetPctGdp,
    );
    const baseTotal = BUDGET_KEYS.reduce(
      (sum, key) => sum + worldBudgetBefore[key],
      0,
    );

    fireEvent.change(budgetSlider("infrastructure"), { target: { value: "30" } });

    expect(state().stagedPolicies.budgetPctGdp?.infrastructure).toBeCloseTo(0.3);
    expect(state().world!.countries.COL!.fiscal.budgetPctGdp).toEqual(worldBudgetBefore);
    expect(screen.getByTestId("budget-total-value")).toHaveTextContent(
      txt(formatPercentPrecise(baseTotal - worldBudgetBefore.infrastructure + 0.3)),
    );
    expect(screen.getByTestId("budget-total-variation")).toHaveTextContent(
      txt(formatSignedPp(0.3 - worldBudgetBefore.infrastructure)),
    );

    for (const key of BUDGET_KEYS) {
      fireEvent.change(budgetSlider(key), { target: { value: "85" } });
    }
    expect(screen.getByTestId("budget-total-status")).toHaveTextContent("supera el máximo");

    for (const key of BUDGET_KEYS) {
      fireEvent.change(budgetSlider(key), { target: { value: "0" } });
    }
    expect(screen.getByTestId("budget-total-status")).toHaveTextContent("por debajo del mínimo");
    expect(screen.getByTestId("budget-total-value")).toHaveTextContent(
      txt(formatPercentPrecise(0)),
    );

    fireEvent.click(screen.getByRole("button", { name: "Descartar borrador" }));
    expect(state().stagedPolicies).toEqual({});
    expect(budgetSlider("infrastructure").valueAsNumber).toBeCloseTo(
      worldBudgetBefore.infrastructure * 100,
      1,
    );
    expect(screen.getByRole("button", { name: "Descartar borrador" })).toBeDisabled();
  });

  it("muestra el valor vigente y el delta en pp de cada partida", async () => {
    await startGame();
    const base = state().world!.countries.COL!.fiscal.budgetPctGdp;

    for (const key of BUDGET_KEYS) {
      expect(screen.getByTestId(`budget-slider-${key}-delta`)).toHaveTextContent(
        `${txt(formatSignedPp(0))} vs vigente`,
      );
    }

    fireEvent.change(budgetSlider("infrastructure"), { target: { value: "30" } });

    expect(screen.getByTestId("budget-slider-infrastructure-delta")).toHaveTextContent(
      txt(formatSignedPp(0.3 - base.infrastructure)),
    );
  });

  it("descartar el borrador de Presupuesto conserva un borrador de Economía", async () => {
    await startGame();
    state().stagePolicyChange({ centralBankRate: 0.08 });
    fireEvent.change(budgetSlider("infrastructure"), { target: { value: "30" } });

    fireEvent.click(screen.getByRole("button", { name: "Descartar borrador" }));

    expect(state().stagedPolicies).toEqual({ centralBankRate: 0.08 });
  });

  it("aplica el borrador en el motor al avanzar un mes", async () => {
    await startGame();

    fireEvent.change(budgetSlider("infrastructure"), { target: { value: "40" } });
    await clickAdvance("+1 Sem", 1);

    expect(state().stagedPolicies).toEqual({});
    expect(state().world!.countries.COL!.fiscal.budgetPctGdp.infrastructure).toBeCloseTo(0.4, 5);
  });
});

describe("BudgetTab — resumen fiscal", () => {
  it("reproduce exactamente los drivers de fiscalBalance del motor tras un mes", async () => {
    await startGame();
    await clickAdvance("+1 Sem", 1);

    const report = state().causalLog[state().causalLog.length - 1]!.countries.COL!;
    expect(screen.queryByTestId("fiscal-initial-state")).not.toBeInTheDocument();

    expect(report.fiscalBalance.drivers.length).toBeGreaterThan(0);
    for (const driver of report.fiscalBalance.drivers) {
      expect(screen.getByTestId(`fiscal-driver-${driver.id}`)).toHaveTextContent(
        formatSignedMetricDelta(driver.delta, "billionsUsd"),
      );
    }

    expect(screen.getByTestId("fiscal-balance")).toHaveTextContent(
      formatSignedMetricDelta(report.fiscalBalance.value, "billionsUsd"),
    );
  });

  it("expone el bono a 10 años con su desglose causal", async () => {
    await startGame();
    await clickAdvance("+1 Sem", 1);

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Bono a 10 años" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de Bono a 10 años" });
    expect(within(dialog).getAllByTestId(/^causal-driver-/).length).toBeGreaterThan(0);
    expect(within(dialog).getByTestId("causal-delta-total")).toBeInTheDocument();
  });
});

describe("BudgetTab — infraestructura", () => {
  it("alerta sobre transporte cuando su índice cae bajo el umbral", async () => {
    await startGame();
    const world = state().world!;
    const country = world.countries.COL!;
    act(() => {
      useGameStore.setState({
        world: {
          ...world,
          countries: {
            ...world.countries,
            COL: { ...country, infrastructure: { ...country.infrastructure, transport: 42 } },
          },
        },
      });
    });

    expect(screen.getByTestId("infrastructure-alert-transport")).toHaveTextContent(
      "Cuello de botella en Transporte / Logística",
    );
  });

  it("sin cuellos de botella no deja alertas ni una lista vacía", async () => {
    await startGame("DEU");

    expect(screen.queryAllByRole("alert")).toHaveLength(0);
    expect(screen.getByTestId("infrastructure-no-bottlenecks")).toBeInTheDocument();
  });

  it("marca el cuello de botella de energía y deja transporte y telecomunicaciones sin alerta", async () => {
    await startGame();

    expect(screen.getByTestId("infrastructure-alert-energy")).toHaveTextContent(
      "Cuello de botella en Energía",
    );
    expect(screen.queryByTestId("infrastructure-alert-transport")).not.toBeInTheDocument();
    expect(screen.queryByTestId("infrastructure-alert-telecom")).not.toBeInTheDocument();

    await clickAdvance("+1 Sem", 1);
    const report = state().causalLog[state().causalLog.length - 1]!.countries.COL!;

    for (const key of ["energy", "transport", "telecom"] as const) {
      expect(screen.getByTestId(`infrastructure-value-${key}`)).toHaveTextContent(
        txt(`${formatIndex(report.infrastructureBreakdown[key].value)} / 100`),
      );
      expect(report.infrastructureBreakdown[key].value).toBeGreaterThanOrEqual(0);
    }

    expect(screen.getByTestId("infrastructure-alert-energy")).toHaveTextContent(
      "Cuello de botella en Energía",
    );
    expect(screen.queryByTestId("infrastructure-alert-transport")).not.toBeInTheDocument();
    expect(screen.queryByTestId("infrastructure-alert-telecom")).not.toBeInTheDocument();
  });

  it("muestra el desglose causal de cada índice de infraestructura", async () => {
    await startGame();
    await clickAdvance("+1 Sem", 1);

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Energía" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de Energía" });
    expect(within(dialog).getByTestId("causal-driver-depreciation")).toBeInTheDocument();
    expect(within(dialog).getByTestId("causal-driver-public_investment")).toBeInTheDocument();
  });

  it("expone el índice de seguridad interior con su desglose causal", async () => {
    await startGame();
    const country = state().world!.countries.COL!;

    expect(screen.getByTestId("infrastructure-security-value")).toHaveTextContent(
      txt(`${formatIndex(country.security.securityIndex)} / 100`),
    );
    expect(screen.getByTestId("infrastructure-security-conflict")).toHaveTextContent(
      `Conflicto interno: ${txt(formatPercent(country.security.internalConflictSeverity))}`,
    );

    await clickAdvance("+1 Sem", 1);
    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Seguridad interior" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de Seguridad interior" });
    expect(within(dialog).getAllByTestId(/^causal-driver-/).length).toBeGreaterThan(0);
  });
});

describe("BudgetTab — rangos del motor", () => {
  it("el máximo de cada slider coincide con el límite total del motor", async () => {
    await startGame();

    for (const key of BUDGET_KEYS) {
      expect(budgetSlider(key).max).toBe(String(POLICY_LIMITS.budgetTotalMax * 100));
      expect(budgetSlider(key).min).toBe("0");
    }
  });
});
