import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CountryId } from "@victoria/engine";
import App from "../src/App";
import { PLAYABLE_COUNTRY_PROFILES, getCountryProfile } from "../src/lib/countryCatalog";
import { formatBillionsUsd } from "../src/lib/formatters";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import {
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

let client: SimulationClient | null = null;

async function startGame(playerCountryId = "COL"): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode: "sandbox", seed: "prueba-tarea-4-1" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("tab", { name: "Comercio y Mundo" }));
}

async function clickAdvance(label: string, expectedTick: number): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(state().world?.tick).toBe(expectedTick), { timeout: 10_000 });
}

function rankingIds(): string[] {
  return screen
    .getAllByTestId(/^ranking-row-/)
    .map((row) => row.getAttribute("data-testid")?.replace("ranking-row-", "") ?? "");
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

describe("TradeAndWorldTab", () => {
  it("muestra el panel comercial en el tick 0 y los tooltips sin reporte", async () => {
    await startGame();

    expect(screen.getByTestId("trade-tab")).toBeInTheDocument();
    expect(screen.getByTestId("trade-exports")).not.toHaveTextContent("—");
    expect(screen.getByTestId("trade-imports")).not.toHaveTextContent("—");
    expect(screen.getByTestId("trade-balance")).toHaveTextContent("—");
    expect(screen.getAllByText("Sin cierre semanal aún").length).toBeGreaterThan(0);

    fireEvent.click(
      screen.getByRole("button", { name: "Desglose causal de Balanza comercial semanal" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Desglose causal de Balanza comercial semanal" }),
    ).toHaveTextContent("Estado inicial de enero 2022");

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Tipo de cambio" }));
    expect(
      screen.getByRole("dialog", { name: "Desglose causal de Tipo de cambio" }),
    ).toHaveTextContent("Estado inicial de enero 2022");
  });

  it("prepara el arancel medio sin mutar el mundo y descarta sólo ese borrador", async () => {
    await startGame();
    const originalTariff = state().world?.countries.COL?.trade.avgTariffRate;

    act(() => {
      state().stagePolicyChange({ centralBankRate: 0.11 });
    });
    fireEvent.change(screen.getByTestId("trade-tariff-slider"), { target: { value: "20" } });

    expect(state().stagedPolicies.avgTariffRate).toBe(0.2);
    expect(state().world?.countries.COL?.trade.avgTariffRate).toBe(originalTariff);
    expect(screen.getByTestId("trade-tariff-delta")).not.toHaveTextContent("0,0 pp");

    fireEvent.click(screen.getByTestId("trade-discard-draft"));

    expect(state().stagedPolicies).toEqual({ centralBankRate: 0.11 });
  });

  it("muestra los drivers reales de balanza y tipo de cambio tras avanzar un mes", async () => {
    await startGame();
    await clickAdvance("+1 Sem", 1);

    expect(screen.queryByText("Sin cierre semanal aún")).not.toBeInTheDocument();

    const report = state().causalLog.at(-1)?.countries.COL;
    if (!report) throw new Error("No hay reporte del último tick");
    expect(screen.getByTestId("trade-balance")).toHaveTextContent(
      formatBillionsUsd(report.tradeBalance.value),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Desglose causal de Balanza comercial semanal" }),
    );
    const balanceDialog = screen.getByRole("dialog", {
      name: "Desglose causal de Balanza comercial semanal",
    });
    expect(balanceDialog).not.toHaveTextContent("Estado inicial de enero 2022");
    expect(balanceDialog).toHaveTextContent("Causas de la semana");

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Tipo de cambio" }));
    const exchangeDialog = screen.getByRole("dialog", {
      name: "Desglose causal de Tipo de cambio",
    });
    expect(exchangeDialog).not.toHaveTextContent("Estado inicial de enero 2022");
    expect(exchangeDialog).toHaveTextContent("Causas de la semana");
  });

  it("señala fricciones direccionales distintas en exportaciones e importaciones", async () => {
    await startGame();
    const world = state().world;
    if (!world) throw new Error("No hay mundo iniciado");

    const matrix = (
      pick: (from: CountryId, to: CountryId) => boolean,
    ): Record<CountryId, Record<CountryId, number>> =>
      Object.fromEntries(
        world.countryOrder.map((from) => [
          from,
          Object.fromEntries(world.countryOrder.map((to) => [to, pick(from, to) ? 0.25 : 0])),
        ]),
      );

    act(() => {
      useGameStore.setState({
        world: {
          ...world,
          tradeFrictions: matrix((from, to) => from === "COL" && to !== "COL"),
        },
      });
    });

    expect(screen.queryAllByTestId(/^export-partner-friction-/).length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId(/^import-partner-friction-/)).toHaveLength(0);

    act(() => {
      useGameStore.setState({
        world: {
          ...world,
          tradeFrictions: matrix((from, to) => from !== "COL" && to === "COL"),
        },
      });
    });

    expect(screen.queryAllByTestId(/^export-partner-friction-/)).toHaveLength(0);
    expect(screen.queryAllByTestId(/^import-partner-friction-/).length).toBeGreaterThan(0);
  });

  it("invierte el color del tipo de cambio: subir es depreciación", async () => {
    await startGame();
    await clickAdvance("+1 Sem", 1);

    const causalLog = state().causalLog;
    const last = causalLog.at(-1);
    const report = last?.countries.COL;
    if (!last || !report) throw new Error("No hay reporte del último tick");

    const metric = report.exchangeRateIndex;
    act(() => {
      useGameStore.setState({
        causalLog: [
          ...causalLog.slice(0, -1),
          {
            ...last,
            countries: {
              ...last.countries,
              COL: {
                ...report,
                exchangeRateIndex: { ...metric, previous: metric.value - 1 },
              },
            },
          },
        ],
      });
    });

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Tipo de cambio" }));
    const delta = screen.getByTestId("causal-delta-total");
    expect(delta).toHaveClass("text-rose-400");
    expect(delta).not.toHaveClass("text-emerald-400");
  });

  it("lista los 12 países jugables sin RDM y resalta al jugador", async () => {
    await startGame();

    const rows = screen.getAllByTestId(/^ranking-row-/);
    expect(rows).toHaveLength(PLAYABLE_COUNTRY_PROFILES.length);
    expect(screen.queryByTestId("ranking-row-RDM")).not.toBeInTheDocument();
    expect(screen.getByTestId("ranking-row-COL").className).toContain("bg-sky-950/40");
    expect(screen.getByTestId("rdm-summary")).toBeInTheDocument();
  });

  it("ordena el ranking por PIB en ambos sentidos", async () => {
    await startGame();
    const world = state().world;
    if (!world) throw new Error("No hay mundo iniciado");

    const ascending = PLAYABLE_COUNTRY_PROFILES.map((profile) => ({
      id: profile.id,
      gdp: world.countries[profile.id]?.economy.gdpBillionsUsd ?? Number.NaN,
    }))
      .sort((a, b) => a.gdp - b.gdp)
      .map((row) => row.id);

    fireEvent.click(screen.getByRole("button", { name: "Ordenar por PIB" }));
    expect(rankingIds()).toEqual([...ascending].reverse());

    fireEvent.click(screen.getByRole("button", { name: "Ordenar por PIB" }));
    expect(rankingIds()).toEqual(ascending);
  });

  it("expone el conteo dinámico y el aria-sort del ranking", async () => {
    await startGame();

    expect(screen.getByTestId("world-ranking")).toHaveTextContent(
      `${PLAYABLE_COUNTRY_PROFILES.length} países jugables`,
    );

    const gdpHeader = screen.getByRole("button", { name: "Ordenar por PIB" }).closest("th");
    expect(gdpHeader).toHaveAttribute("aria-sort", "none");

    fireEvent.click(screen.getByRole("button", { name: "Ordenar por PIB" }));
    expect(gdpHeader).toHaveAttribute("aria-sort", "descending");

    fireEvent.click(screen.getByRole("button", { name: "Ordenar por PIB" }));
    expect(gdpHeader).toHaveAttribute("aria-sort", "ascending");
  });

  it("filtra el ranking por la región del jugador", async () => {
    await startGame();
    const region = getCountryProfile("COL")?.region;
    if (!region) throw new Error("COL no tiene región");

    const expected = PLAYABLE_COUNTRY_PROFILES.filter(
      (profile) => profile.region === region,
    ).map((profile) => profile.id);

    fireEvent.change(screen.getByTestId("ranking-region-filter"), { target: { value: region } });

    const rows = screen.getAllByTestId(/^ranking-row-/);
    expect(rows).toHaveLength(expected.length);
    for (const row of rows) {
      expect(row).toHaveAttribute("data-region", region);
    }
  });

  it("muestra indicadores globales y el resumen separado de RDM", async () => {
    await startGame();
    const world = state().world;
    if (!world) throw new Error("No hay mundo iniciado");

    expect(screen.getByTestId("global-gdp")).toHaveTextContent(
      formatBillionsUsd(world.global.worldGdpBillionsUsd),
    );
    expect(screen.getByTestId("global-trade")).toHaveTextContent(
      formatBillionsUsd(world.global.worldTradeBillionsUsd),
    );
    expect(screen.getByTestId("rdm-gdp")).toHaveTextContent(
      formatBillionsUsd(world.countries.RDM?.economy.gdpBillionsUsd ?? Number.NaN),
    );
    expect(screen.getByTestId("rdm-summary")).toHaveTextContent("Resto del Mundo");
  });
});
