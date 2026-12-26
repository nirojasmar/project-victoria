import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { PLAYABLE_COUNTRY_PROFILES } from "../src/lib/countryCatalog";
import { formatDateLabel } from "../src/lib/formatters";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

let client: SimulationClient | null = null;

async function startGame(
  mode: "sandbox" | "historical_2022" = "sandbox",
  playerCountryId = "COL",
): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode, seed: "prueba-tarea-4-3" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
}

async function clickAdvance(label: string, expectedTick: number): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(state().world?.tick).toBe(expectedTick), { timeout: 10_000 });
}

function openFeed(): HTMLElement {
  fireEvent.click(screen.getByRole("button", { name: "Feed mundial" }));
  return screen.getByTestId("world-feed-panel");
}

/** Acciones aplicadas por la IA en los países distintos al jugador, tal como las publica el motor. */
function expectedAiActions(playerCountryId: string): Array<[string, string, readonly string[]]> {
  return state().causalLog.flatMap((report) =>
    Object.entries(report.aiActions)
      .filter(([countryId, action]) => action.applied && countryId !== playerCountryId)
      .map(
        ([countryId, action]) =>
          [countryId, report.date, action.reasons] as [string, string, readonly string[]],
      ),
  );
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

describe("WorldFeedPanel — eventos históricos", () => {
  it("muestra el evento de Ucrania y Zeitenwende al pasar por 2022-02 en historical_2022", async () => {
    await startGame("historical_2022");
    // Sin auto-pause: los botones de avance se deshabilitarían con un evento pendiente.
    act(() => state().setAutoPauseOnEvent(false));
    const snapshot = await state().exportSaveSnapshot();
    if (!snapshot) throw new Error("Falta snapshot");
    await act(async () => {
      await state().loadFromSave({
        ...snapshot,
        world: { ...snapshot.world, year: 2022, month: 1, week: 1 },
      });
    });
    // Los eventos de 2022-02 se procesan en la semana 1 de febrero (tick 4 -> 5).
    await clickAdvance("+4 Sem", 4);
    await clickAdvance("+1 Sem", 5);
    await clickAdvance("+1 Sem", 6);

    const panel = openFeed();
    const eventsSection = screen.getByTestId("world-feed-events");
    expect(panel).toContainElement(eventsSection);

    const events = screen.getAllByTestId("world-feed-event");
    expect(events.length).toBe(state().world!.triggeredEvents.length);
    expect(eventsSection).toHaveTextContent("Feb 2022");
    expect(eventsSection).toHaveTextContent("Invasión a gran escala de Ucrania");
    expect(eventsSection).toHaveTextContent("Zeitenwende");
    expect(eventsSection).toHaveTextContent("Alemania");
  });

  it("en sandbox no muestra eventos históricos y lista las acciones reales de la IA", async () => {
    await startGame("sandbox");
    await clickAdvance("+4 Sem", 4);

    const panel = openFeed();
    expect(panel).toHaveTextContent("El modo sandbox no activa eventos históricos.");
    expect(screen.queryAllByTestId("world-feed-event")).toHaveLength(0);

    const expected = expectedAiActions("COL");
    expect(expected.length).toBeGreaterThan(0);
    const newest = [...expected].reverse()[0]!;
    const rows = screen.getAllByTestId("world-feed-ai-action");
    expect(rows).toHaveLength(expected.length);
    expect(rows[0]).toHaveTextContent(formatDateLabel(newest[1]));
    expect(rows[0]).toHaveTextContent(newest[0]);
    for (const reason of newest[2]) {
      expect(rows[0]).toHaveTextContent(reason);
    }
  });
});

describe("WorldFeedPanel — filtro por país", () => {
  it("filtra las decisiones de la IA por país y permite volver a todos", async () => {
    await startGame("sandbox");
    await clickAdvance("+4 Sem", 4);

    openFeed();
    const allRows = screen.getAllByTestId("world-feed-ai-action");
    expect(allRows.length).toBeGreaterThan(0);

    const countryId = allRows[0]!.getAttribute("data-country-id");
    expect(countryId).not.toBeNull();
    const expectedForCountry = expectedAiActions("COL").filter(
      ([id]) => id === countryId,
    ).length;

    const filter = screen.getByLabelText("Filtrar decisiones por país");
    fireEvent.change(filter, { target: { value: countryId } });

    const filteredRows = screen.getAllByTestId("world-feed-ai-action");
    expect(filteredRows).toHaveLength(expectedForCountry);
    for (const row of filteredRows) {
      expect(row).toHaveAttribute("data-country-id", countryId);
    }

    fireEvent.change(filter, { target: { value: "all" } });
    expect(screen.getAllByTestId("world-feed-ai-action")).toHaveLength(allRows.length);
  });

  it("avisa que un país concreto no aplicó cambios en lugar de hablar de todos", async () => {
    await startGame("sandbox");
    await clickAdvance("+4 Sem", 4);

    // Acota el registro a un único informe para garantizar un país sin acciones.
    const report = state().causalLog.find((entry) =>
      Object.entries(entry.aiActions).some(
        ([countryId, action]) => action.applied && countryId !== "COL",
      ),
    );
    if (!report) throw new Error("No hay informes con acciones de la IA");
    const actingCountries = new Set(
      Object.entries(report.aiActions)
        .filter(([countryId, action]) => action.applied && countryId !== "COL")
        .map(([countryId]) => countryId),
    );
    const silentCountry = PLAYABLE_COUNTRY_PROFILES.find(
      (profile) => profile.id !== "COL" && !actingCountries.has(profile.id),
    );
    if (!silentCountry) throw new Error("Todos los países jugables actuaron en el informe");

    act(() => {
      useGameStore.setState({ causalLog: [report] });
    });

    openFeed();
    fireEvent.change(screen.getByLabelText("Filtrar decisiones por país"), {
      target: { value: silentCountry.id },
    });

    expect(screen.queryAllByTestId("world-feed-ai-action")).toHaveLength(0);
    const aiSection = screen.getByTestId("world-feed-ai");
    expect(aiSection).toHaveTextContent(
      `${silentCountry.name} no aplicó cambios de política en los meses registrados.`,
    );
    expect(aiSection).not.toHaveTextContent("Ningún otro país");
  });
});

describe("WorldFeedPanel — apertura y cierre", () => {
  it("abre y cierra el cajón desde el dashboard con el botón, Escape y el botón de cierre", async () => {
    await startGame("sandbox");

    const toggle = screen.getByRole("button", { name: "Feed mundial" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("world-feed-panel")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("world-feed-panel")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("world-feed-panel")).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Cerrar feed mundial" }));
    expect(screen.queryByTestId("world-feed-panel")).not.toBeInTheDocument();
  });
});
