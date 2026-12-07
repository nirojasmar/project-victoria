import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";
import { formatIndex, formatPercent, formatSignedMetricDelta, formatSignedPp } from "../src/lib/formatters";

const state = () => useGameStore.getState();

// Intl emite NBSP en es-ES; toHaveTextContent normaliza espacios pero no NBSP.
const txt = (value: string) => value.replace(/\u00a0/g, " ");

let client: SimulationClient | null = null;

async function startGame(playerCountryId = "COL"): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode: "sandbox", seed: "prueba-tarea-5-2" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("tab", { name: "Journal" }));
}

async function clickAdvance(label: string, expectedTick: number): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(state().world?.tick).toBe(expectedTick), { timeout: 10_000 });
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

describe("JournalTab — modificadores estructurales", () => {
  it("muestra el conflicto interno de COL con su severidad y efectos exactos", async () => {
    await startGame();

    expect(screen.getByTestId("journal-tab")).toBeInTheDocument();
    const card = screen.getByTestId("structural-modifier-col_internal_conflict");
    expect(within(card).getByText("Conflicto armado y control territorial")).toBeInTheDocument();
    expect(within(card).getByTestId("structural-modifier-severity-col_internal_conflict")).toHaveTextContent(
      txt(formatPercent(0.8)),
    );
    expect(within(card).getByText("Índice de seguridad")).toBeInTheDocument();
    expect(
      within(card).getAllByText(formatSignedMetricDelta(-6, "index")).length,
    ).toBeGreaterThan(0);
    expect(within(card).getByText("Recaudación")).toBeInTheDocument();
    expect(within(card).getByText(formatSignedPp(-0.01))).toBeInTheDocument();
    expect(within(card).getByText("Se puede retirar")).toBeInTheDocument();
  });
});

describe("JournalTab — objetivos", () => {
  it("muestra el objetivo de pacificación con condiciones, semanas y recompensa", async () => {
    await startGame();
    const country = state().world!.countries.COL!;
    const entry = screen.getByTestId("journal-entry-col_pacification");

    expect(within(entry).getByText("Pacificación y Control Territorial")).toBeInTheDocument();
    expect(within(entry).getByTestId("journal-status-col_pacification")).toHaveTextContent(
      "En curso",
    );
    expect(within(entry).getByTestId("journal-weeks-col_pacification")).toHaveTextContent(
      "Semanas cumplidas: 0/24",
    );
    expect(within(entry).getByTestId("journal-progress-col_pacification")).toHaveAttribute(
      "aria-valuenow",
      "0",
    );

    const security = within(entry).getByTestId("journal-condition-col_pacification-0");
    expect(security).toHaveTextContent("Índice de seguridad ≥ 72");
    expect(
      within(entry).getByTestId("journal-condition-current-col_pacification-0"),
    ).toHaveTextContent(txt(formatIndex(country.security.securityIndex)));

    const transport = within(entry).getByTestId("journal-condition-col_pacification-1");
    expect(transport).toHaveTextContent("Infraestructura de transporte ≥ 65");
    expect(
      within(entry).getByTestId("journal-condition-current-col_pacification-1"),
    ).toHaveTextContent(txt(formatIndex(country.infrastructure.transport)));

    expect(within(entry).getByTestId("journal-removes-col_pacification")).toHaveTextContent(
      "Conflicto armado y control territorial",
    );
    expect(within(entry).getByTestId("journal-reward-col_pacification")).toHaveTextContent(
      "Dividendo de paz y desarrollo",
    );
  });

  it("refleja el progreso que reporta el motor tras avanzar la semana", async () => {
    await startGame();
    await clickAdvance("+1 Sem", 1);

    const entry = state()
      .world!.countries.COL!.journalEntries.find((item) => item.id === "col_pacification")!;
    expect(screen.getByTestId("journal-weeks-col_pacification")).toHaveTextContent(
      `Semanas cumplidas: ${entry.weeksMet}/${entry.requiredWeeks}`,
    );
    expect(screen.getByTestId("journal-progress-col_pacification")).toHaveAttribute(
      "aria-valuenow",
      String(entry.progressPct),
    );
  });

  it("muestra objetivos completados con su recompensa", async () => {
    await startGame();
    const world = state().world!;
    const country = world.countries.COL!;
    const completed = country.journalEntries.map((entry) =>
      entry.id === "col_pacification"
        ? { ...entry, status: "completed" as const, weeksMet: 24, progressPct: 100 }
        : entry,
    );
    act(() => {
      useGameStore.setState({
        world: {
          ...world,
          countries: {
            ...world.countries,
            COL: { ...country, journalEntries: completed },
          },
        },
      });
    });

    const entry = screen.getByTestId("journal-entry-col_pacification");
    expect(within(entry).getByTestId("journal-status-col_pacification")).toHaveTextContent(
      "Completado",
    );
    expect(within(entry).getByTestId("journal-weeks-col_pacification")).toHaveTextContent(
      "Semanas cumplidas: 24/24",
    );
    expect(within(entry).getByTestId("journal-progress-col_pacification")).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
    expect(within(entry).getByTestId("journal-reward-col_pacification")).toHaveTextContent(
      "Dividendo de paz y desarrollo",
    );
  });
});

describe("JournalTab — índice de seguridad", () => {
  it("muestra el índice y los drivers del motor en el desglose causal", async () => {
    await startGame();
    await clickAdvance("+1 Sem", 1);

    const report = state().causalLog[state().causalLog.length - 1]!.countries.COL!;
    expect(screen.getByTestId("security-index-value")).toHaveTextContent(
      txt(`${formatIndex(report.securityIndex!.value)} / 100`),
    );
    expect(screen.getByTestId("security-conflict-severity")).toHaveTextContent(
      `Conflicto interno: ${txt(formatPercent(0.65))}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de Seguridad interior" }));
    const dialog = screen.getByRole("dialog", { name: "Desglose causal de Seguridad interior" });
    expect(within(dialog).getAllByTestId(/^causal-driver-/).length).toBeGreaterThan(0);
    expect(within(dialog).getByTestId("causal-delta-total")).toBeInTheDocument();
  });
});
