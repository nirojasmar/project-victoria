import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RESOURCE_IDS } from "@victoria/engine";
import App from "../src/App";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";
import { formatDecimal, formatIndex, formatPercent, formatSignedMetricDelta } from "../src/lib/formatters";

const state = () => useGameStore.getState();

// toHaveTextContent normaliza espacios, Intl emite NBSP: compara ambos igual.
const txt = (value: string) => value.replace(/\s/g, " ");

let client: SimulationClient | null = null;

async function startGame(playerCountryId = "COL"): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode: "sandbox", seed: "prueba-tarea-4-1" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("tab", { name: "Recursos" }));
}

async function clickAdvance(label: string, expectedTick: number): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(state().world?.tick).toBe(expectedTick), { timeout: 10_000 });
}

function expectedBalance(balance: number): string {
  if (Math.abs(balance) < 1e-9) return "Equilibrio 0,0";
  const sign = balance > 0 ? "+" : "-";
  const label = balance > 0 ? "Superávit" : "Déficit";
  return `${label} ${sign}${formatDecimal(Math.abs(balance))}`;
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

describe("ResourcesTab — recursos y estímulos indirectos", () => {
  it("muestra los 8 recursos agrupados en primarios y avanzados con producción, demanda, balance y precio global", async () => {
    await startGame();

    expect(screen.getByRole("tab", { name: "Recursos" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const primary = screen.getByTestId("resources-group-primary");
    const advanced = screen.getByTestId("resources-group-advanced");
    expect(within(primary).getByRole("heading", { name: "Primarios" })).toBeInTheDocument();
    expect(within(advanced).getByRole("heading", { name: "Avanzados" })).toBeInTheDocument();
    expect(within(primary).getAllByTestId(/^resource-card-/)).toHaveLength(4);
    expect(within(advanced).getAllByTestId(/^resource-card-/)).toHaveLength(4);

    const resources = state().world!.resources!.COL!;
    for (const id of RESOURCE_IDS) {
      const resource = resources.states[id];
      const price = state().world!.global.resourcePrices![id];
      const card = screen.getByTestId(`resource-card-${id}`);
      const balance = resource.production + resource.netTrade - resource.demand;

      expect(within(card).getByTestId(`resource-production-${id}`)).toHaveTextContent(
        txt(formatDecimal(resource.production)),
      );
      expect(within(card).getByTestId(`resource-demand-${id}`)).toHaveTextContent(
        txt(formatDecimal(resource.demand)),
      );
      expect(within(card).getByTestId(`resource-balance-${id}`)).toHaveTextContent(
        txt(expectedBalance(balance)),
      );
      expect(within(card).getByTestId(`resource-price-${id}`)).toHaveTextContent(
        txt(`Precio global ${formatIndex(price)} · base 100`),
      );
    }
  });

  it("muestra alerta de escasez de insumos con los insumos requeridos en un recurso avanzado", async () => {
    await startGame();
    const world = state().world!;
    const resources = world.resources!;
    const colResources = resources.COL!;

    act(() => {
      useGameStore.setState({
        world: {
          ...world,
          resources: {
            ...resources,
            COL: {
              ...colResources,
              states: {
                ...colResources.states,
                electronics: { ...colResources.states.electronics, inputShortage: 0.42 },
              },
            },
          },
        },
      });
    });

    const alert = screen.getByTestId("resource-shortage-electronics");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(txt(`Escasez de insumos: ${formatPercent(0.42)}`));
    expect(alert).toHaveTextContent("Insumos requeridos: Energía, Minerales.");
    expect(screen.queryByTestId("resource-shortage-food")).not.toBeInTheDocument();
  });

  it("actualiza el borrador de recursos y al avanzar 4 semanas aplica la política y actualiza producción y reporte fiscal", async () => {
    await startGame();
    act(() => {
      state().setAutoPauseOnEvent(false);
    });
    const before = state().world!.resources!.COL!;
    const productionBefore = before.states.food.production;

    fireEvent.change(screen.getByTestId("resource-subsidy-food"), { target: { value: "10" } });
    expect(state().stagedPolicies.resourcePolicies?.food?.subsidyPctGdp).toBeCloseTo(0.1, 5);

    fireEvent.change(screen.getByTestId("resource-stance-food"), {
      target: { value: "promote" },
    });
    expect(state().stagedPolicies.resourcePolicies?.food?.regulatoryStance).toBe("promote");

    fireEvent.change(screen.getByTestId("resource-tariff-food"), { target: { value: "5" } });
    expect(state().stagedPolicies.resourcePolicies?.food?.tariffRate).toBeCloseTo(0.05, 5);

    // El borrador no muta el mundo hasta avanzar la simulación.
    expect(state().world!.resources!.COL!.policies.food.subsidyPctGdp).toBe(
      before.policies.food.subsidyPctGdp,
    );

    await clickAdvance("+4 Sem", 4);

    expect(state().stagedPolicies).toEqual({});
    const after = state().world!.resources!.COL!;
    expect(after.policies.food.subsidyPctGdp).toBeCloseTo(0.1, 5);
    expect(after.policies.food.regulatoryStance).toBe("promote");
    expect(after.policies.food.tariffRate).toBeCloseTo(0.05, 5);
    expect(after.states.food.production).toBeGreaterThan(productionBefore);
    expect(screen.getByTestId("resource-production-food")).toHaveTextContent(
      txt(formatDecimal(after.states.food.production)),
    );

    const report = state().causalLog[state().causalLog.length - 1]!.countries.COL!;
    const subsidyDriver = report.fiscalBalance.drivers.find(
      (driver) => driver.id === "resource_subsidies",
    );
    expect(subsidyDriver).toBeDefined();
    expect(subsidyDriver!.delta).toBeLessThan(0);

    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    expect(screen.getByTestId("fiscal-driver-resource_subsidies")).toHaveTextContent(
      txt(formatSignedMetricDelta(subsidyDriver!.delta, "billionsUsd")),
    );
  });

  it("muestra el aviso de gestión por Ministro IA sin bloquear los controles", async () => {
    await startGame();
    expect(screen.queryByTestId("ai-managed-resources")).not.toBeInTheDocument();

    await act(async () => {
      await state().applyCabinetAction({
        type: "appoint_minister",
        ministry: "industry_trade",
        ministerId: "min_trade_1",
      });
      await state().applyCabinetAction({
        type: "set_delegated",
        ministry: "industry_trade",
        delegated: true,
      });
    });

    const badge = await screen.findByTestId("ai-managed-resources");
    expect(badge).toHaveTextContent("Gestionado por Ministro IA");

    const subsidy = screen.getByTestId("resource-subsidy-food");
    const stance = screen.getByTestId("resource-stance-food");
    expect(subsidy).not.toBeDisabled();
    expect(stance).not.toBeDisabled();
    fireEvent.change(subsidy, { target: { value: "10" } });
    expect(state().stagedPolicies.resourcePolicies?.food?.subsidyPctGdp).toBeCloseTo(0.1, 5);
    fireEvent.change(stance, { target: { value: "promote" } });
    expect(state().stagedPolicies.resourcePolicies?.food?.regulatoryStance).toBe("promote");
  });

  it("integra PolicyPreviewCard con cambios de recursos y descarta sólo el borrador de recursos", async () => {
    await startGame();
    expect(screen.queryByTestId("policy-preview-card")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Descartar borrador" })).toBeDisabled();

    act(() => {
      state().stagePolicyChange({ centralBankRate: 0.08 });
    });
    fireEvent.change(screen.getByTestId("resource-subsidy-food"), { target: { value: "3" } });

    const preview = screen.getByTestId("policy-preview-card");
    expect(within(preview).getByTestId("policy-preview-fiscal-spending")).toBeInTheDocument();
    expect(
      within(preview).getByTestId("policy-preview-effect-resourceProduction"),
    ).toBeInTheDocument();
    expect(within(preview).getByTestId("policy-preview-effect-resourceTrade")).toBeInTheDocument();
    expect(state().error).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Descartar borrador" }));
    expect(state().stagedPolicies.resourcePolicies).toBeUndefined();
    expect(state().stagedPolicies.centralBankRate).toBe(0.08);
    expect(screen.getByTestId("resource-subsidy-food")).toHaveValue("0");
    expect(screen.getByRole("button", { name: "Descartar borrador" })).toBeDisabled();
  });
});
