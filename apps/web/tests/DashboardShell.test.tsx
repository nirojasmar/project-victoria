import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "../src/App";
import {
  setSimulationClient,
  useGameStore,
} from "../src/store/useGameStore";
import {
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";
import { getDifficultyPreset, type WorldState } from "@victoria/engine";

const state = () => useGameStore.getState();

let client: SimulationClient | null = null;

/** Arranca una partida reproducible con el motor en memoria y monta la aplicación. */
async function startGame(
  playerCountryId: string,
  mode: "sandbox" | "historical_2022" = "sandbox",
): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode, seed: "prueba-tarea-2-3" });
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
}

/** Pulsa un control de avance manual y espera a que el motor termine el tick. */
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

describe("DashboardShell — TopBar y KPIs", () => {
  it("muestra país, modo, fecha inicial, semana y los 8 KPIs sin comparativa", async () => {
    await startGame("COL");

    expect(screen.getByTestId("topbar-country")).toHaveTextContent("Colombia");
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Sandbox");
    expect(screen.getByTestId("topbar-date")).toHaveTextContent(
      "Ene 2022 · S1 · Semana 0/480",
    );

    expect(screen.getAllByTestId("causal-tooltip")).toHaveLength(8);
    expect(screen.getAllByText("Ene 2022 · sin comparativa")).toHaveLength(8);
    for (const label of [
      "PIB",
      "Inflación",
      "Desempleo",
      "Déficit / Deuda-PIB",
      "Saldo Fiscal",
      "Seguridad",
      "Aprobación",
      "Estabilidad Social",
    ]) {
      expect(screen.getByRole("button", { name: `Desglose causal de ${label}` })).toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: "Desglose causal de PIB" }));
    expect(screen.getByRole("dialog", { name: "Desglose causal de PIB" })).toHaveTextContent(
      "Estado inicial de enero 2022",
    );
  });

  it("avanza una semana, actualiza fecha, semana, KPIs y drivers reales", async () => {
    await startGame("COL");
    expect(screen.queryAllByTestId("kpi-delta")).toHaveLength(0);

    await clickAdvance("+1 Sem", 1);

    expect(screen.getByTestId("topbar-date")).toHaveTextContent(
      "Ene 2022 · S2 · Semana 1/480",
    );
    expect(screen.getAllByTestId("kpi-delta")).toHaveLength(8);

    // Criterio 3 del MVP: PIB, inflación y aprobación muestran sus drivers reales.
    for (const label of ["PIB", "Inflación", "Aprobación"]) {
      fireEvent.click(screen.getByRole("button", { name: `Desglose causal de ${label}` }));
      const dialog = screen.getByRole("dialog", { name: `Desglose causal de ${label}` });
      expect(dialog, label).not.toHaveTextContent("Estado inicial de enero 2022");
      expect(dialog.querySelectorAll('[data-testid^="causal-driver-"]').length, label).toBeGreaterThan(0);
      expect(dialog.querySelector('[data-testid="causal-delta-total"]')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: "Escape" });
    }
  });

  it("avanza un mes completo de una vez", async () => {
    await startGame("COL");

    await clickAdvance("+4 Sem", 4);

    expect(screen.getByTestId("topbar-date")).toHaveTextContent(
      "Feb 2022 · S1 · Semana 4/480",
    );
    expect(screen.getAllByTestId("kpi-delta")).toHaveLength(8);
  });

  it("controla pausa, reanudación y velocidad desde la barra superior", async () => {
    await startGame("COL");
    expect(screen.getByText("En pausa")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reanudar" }));
    expect(state().isPlaying).toBe(true);
    expect(screen.getByRole("button", { name: "Pausar" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "2x" }));
    expect(state().speed).toBe(2);
    expect(screen.getByRole("button", { name: "2x" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "4x" }));
    expect(state().speed).toBe(4);
    expect(screen.getByRole("button", { name: "4x" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Pausar" }));
    expect(state().isPlaying).toBe(false);
    expect(screen.getByRole("button", { name: "Reanudar" })).toBeInTheDocument();
    expect(screen.getByText("En pausa")).toBeInTheDocument();
  });

  it("no muestra un balance semanal falso en el tick 0", async () => {
    await startGame("COL");

    expect(screen.getByText("Sin cierre semanal aún")).toBeInTheDocument();
    expect(screen.queryByText(/Balance semanal:/)).not.toBeInTheDocument();

    await clickAdvance("+1 Sem", 1);

    expect(screen.queryByText("Sin cierre semanal aún")).not.toBeInTheDocument();
    expect(screen.getByText(/^Balance semanal: /)).toBeInTheDocument();
  });

  it("descarta los cambios de política en borrador", async () => {
    await startGame("COL");

    act(() => {
      state().stagePolicyChange({ centralBankRate: 0.13 });
    });
    expect(screen.getByTestId("staged-indicator")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));

    expect(state().stagedPolicies).toEqual({});
    expect(screen.queryByTestId("staged-indicator")).not.toBeInTheDocument();
  });

  it("muestra el banner MVP y permite continuar en modo libre", async () => {
    await startGame("COL");

    act(() => {
      useGameStore.setState({ mvpGoalReached: true, mvpGoalAcknowledged: false });
    });
    expect(screen.getByTestId("mvp-banner")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Continuar en modo libre" }));

    expect(state().mvpGoalAcknowledged).toBe(true);
    expect(screen.queryByTestId("mvp-banner")).not.toBeInTheDocument();
  });

  it("muestra el error del store en la barra superior", async () => {
    await startGame("COL");

    act(() => {
      useGameStore.setState({ error: "Fallo de prueba" });
    });

    expect(screen.getByTestId("topbar-error")).toHaveTextContent("Fallo de prueba");
  });

  it("muestra el banner de crisis activa con cuenta regresiva desde cualquier pestaña", async () => {
    await startGame("COL");

    act(() => {
      const world = state().world;
      if (!world) throw new Error("mundo ausente");
      const col = world.countries.COL;
      if (!col) throw new Error("COL ausente");
      useGameStore.setState({
        world: {
          ...world,
          countries: {
            ...world.countries,
            COL: {
              ...col,
              crises: {
                ...col.crises,
                social: { status: "active", severityWeeks: 8 },
              },
            },
          },
        },
      });
    });

    const banner = screen.getByTestId("crisis-banner");
    expect(banner).toHaveClass("bg-rose-950/60");
    expect(screen.getByTestId("crisis-banner-social")).toHaveTextContent(
      "Estallido social — crisis activa — Semana 8/16 antes de destitución",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    expect(screen.getByTestId("economy-tab")).toBeInTheDocument();
    expect(screen.getByTestId("crisis-banner-social")).toHaveTextContent(
      "Semana 8/16 antes de destitución",
    );
  });

  it("muestra desescalada coherente cuando una crisis letal vuelve a aviso", async () => {
    await startGame("COL");

    act(() => {
      const world = state().world;
      if (!world) throw new Error("mundo ausente");
      const col = world.countries.COL;
      if (!col) throw new Error("COL ausente");
      useGameStore.setState({
        world: {
          ...world,
          countries: {
            ...world.countries,
            COL: {
              ...col,
              crises: {
                ...col.crises,
                social: { status: "warning", severityWeeks: 9 },
              },
            },
          },
        },
      });
    });

    expect(screen.getByTestId("crisis-banner-social")).toHaveTextContent(
      "En desescalada (9 semanas acumuladas)",
    );
  });

  it("muestra el borrador de política y lo aplica en la próxima semana", async () => {
    await startGame("COL");
    expect(screen.queryByTestId("staged-indicator")).not.toBeInTheDocument();

    act(() => {
      state().stagePolicyChange({ centralBankRate: 0.13 });
    });
    expect(screen.getByTestId("staged-indicator")).toHaveTextContent(
      "1 cambio de política en borrador",
    );

    await clickAdvance("Aplicar en próxima semana", 1);

    expect(state().stagedPolicies).toEqual({});
    expect(screen.queryByTestId("staged-indicator")).not.toBeInTheDocument();
  });

  it("deshabilita el avance cuando un evento pendiente pausa la partida", async () => {
    await startGame("COL");

    act(() => {
      state().setAutoPauseOnEvent(true);
      state().stagePolicyChange({ centralBankRate: 0.13 });
      useGameStore.setState({
        world: {
          ...state().world,
          pendingEvents: [{ countryId: "COL", instanceId: "corruption_scandal:COL:0" }],
        } as unknown as WorldState,
      });
    });

    for (const label of ["+1 Sem", "+4 Sem", "Aplicar en próxima semana", "Reanudar"]) {
      expect(screen.getByRole("button", { name: label })).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "+1 Sem" })).toHaveAttribute(
      "title",
      "Resuelve el evento pendiente en el Buzón para avanzar",
    );
    expect(screen.getByRole("button", { name: "Reanudar" })).toHaveAttribute(
      "title",
      "Resuelve el evento pendiente en el Buzón para avanzar",
    );
  });

  it("mantiene el avance habilitado con evento pendiente si autoPauseOnEvent está desactivado", async () => {
    await startGame("COL");

    act(() => {
      state().setAutoPauseOnEvent(false);
      useGameStore.setState({
        world: {
          ...state().world,
          pendingEvents: [{ countryId: "COL", instanceId: "corruption_scandal:COL:0" }],
        } as unknown as WorldState,
      });
    });

    expect(screen.getByRole("button", { name: "+1 Sem" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "+4 Sem" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Reanudar" })).not.toBeDisabled();
  });

  it("deshabilita el avance cuando la partida está en derrota", async () => {
    await startGame("COL");

    act(() => {
      useGameStore.setState({
        world: { ...state().world, gameStatus: { status: "defeat" } } as WorldState,
      });
    });

    for (const label of ["+1 Sem", "+4 Sem", "Reanudar"]) {
      expect(screen.getByRole("button", { name: label })).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: "+1 Sem" })).toHaveAttribute(
      "title",
      "La partida ha terminado",
    );
  });

  it("navega entre las pestañas con teclado y roving tabIndex", async () => {
    await startGame("COL");

    const overview = screen.getByRole("tab", { name: "Resumen" });
    const economy = screen.getByRole("tab", { name: "Economía" });
    const charts = screen.getByRole("tab", { name: "Gráficas" });
    const inbox = screen.getByRole("tab", { name: "Buzón" });
    expect(overview).toHaveAttribute("tabindex", "0");
    expect(economy).toHaveAttribute("tabindex", "-1");

    overview.focus();
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    expect(economy).toHaveFocus();
    expect(economy).toHaveAttribute("aria-selected", "false");

    fireEvent.keyDown(economy, { key: "ArrowLeft" });
    expect(overview).toHaveFocus();

    fireEvent.keyDown(overview, { key: "ArrowLeft" });
    expect(inbox).toHaveFocus();
    fireEvent.keyDown(inbox, { key: "ArrowRight" });
    expect(overview).toHaveFocus();

    fireEvent.keyDown(overview, { key: "End" });
    expect(inbox).toHaveFocus();
    fireEvent.keyDown(inbox, { key: "Home" });
    expect(overview).toHaveFocus();

    economy.focus();
    fireEvent.keyDown(economy, { key: " " });
    expect(economy).toHaveAttribute("aria-selected", "true");
    expect(economy).toHaveAttribute("tabindex", "0");
    expect(overview).toHaveAttribute("tabindex", "-1");
    expect(screen.getByTestId("economy-tab")).toBeInTheDocument();

    charts.focus();
    fireEvent.keyDown(charts, { key: "Enter" });
    expect(charts).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("charts-tab")).toBeInTheDocument();
  });

  it("navega entre las seis pestañas del dashboard", async () => {
    await startGame("COL");

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    expect(screen.getByTestId("economy-tab")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Economía" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Comercio y Mundo" }));
    expect(screen.getByTestId("trade-tab")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Comercio y Mundo" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Gráficas" }));
    expect(screen.getByTestId("charts-tab")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Gráficas" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    expect(screen.getByTestId("budget-tab")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    fireEvent.click(screen.getByRole("tab", { name: "Resumen" }));
    expect(screen.getByTestId("overview-alerts")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Buzón" }));
    expect(screen.getByRole("region", { name: "Buzón" })).toBeInTheDocument();
  });
});

describe("OverviewTab", () => {
  it("muestra alertas reales de cuello de botella y aprobación", async () => {
    await startGame("COL");

    expect(screen.getByTestId("overview-alert-infrastructure-energy")).toHaveTextContent(
      "Cuello de botella en energía",
    );
    expect(screen.getByTestId("overview-alert-approval")).toHaveTextContent(
      "Aprobación crítica",
    );
  });

  it("marca inflación elevada según el umbral", async () => {
    await startGame("ARG");

    expect(screen.getByTestId("overview-alert-inflation")).toHaveTextContent("Inflación elevada");
  });

  it("lista eventos históricos y acciones aplicadas por la IA tras avanzar", async () => {
    await startGame("COL", "historical_2022");
    // Sin auto-pause: un evento pendiente deshabilitaría los botones de avance.
    act(() => {
      state().setAutoPauseOnEvent(false);
    });
    await clickAdvance("+4 Sem", 4);
    await clickAdvance("+4 Sem", 8);

    const world = state().world;
    const causalLog = state().causalLog;
    expect(world).not.toBeNull();

    expect(world!.triggeredEvents.length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("overview-event")).toHaveLength(
      Math.min(5, world!.triggeredEvents.length),
    );

    const aiActions = causalLog.flatMap((report) =>
      Object.entries(report.aiActions).filter(
        ([countryId, action]) => action.applied && countryId !== "COL",
      ),
    );
    expect(aiActions.length).toBeGreaterThan(0);
    expect(screen.getAllByTestId("overview-ai-action")).toHaveLength(
      Math.min(6, aiActions.length),
    );
  });
});

describe("Glosario, tutorial y dificultad", () => {
  it("muestra el badge de dificultad y abre el glosario desde el TopBar", async () => {
    await startGame("COL");

    const difficultyBadge = screen.getByTestId("difficulty-badge");
    expect(difficultyBadge).toHaveTextContent("Estándar");
    const preset = getDifficultyPreset("standard");
    expect(difficultyBadge).toHaveAttribute("title", expect.stringContaining(preset.description));
    expect(difficultyBadge.getAttribute("title")).toContain(
      `Desgaste de aprobación: ×${preset.approvalDecayMultiplier.toFixed(2)}`,
    );
    expect(difficultyBadge.getAttribute("title")).toContain(
      `Severidad de shocks: ×${preset.shockSeverityMultiplier.toFixed(2)}`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Glosario" }));
    expect(screen.getByRole("dialog", { name: "Glosario" })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Glosario" })).not.toBeInTheDocument();
  });

  it("abre el micro-recorrido de la pestaña, permite saltarlo todo y reabrirlo", async () => {
    await startGame("COL");

    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 1 de 3");
    fireEvent.click(screen.getByRole("button", { name: "Saltar todo" }));
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tutorial" }));
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Economía");
  });

  it("suspende el micro-recorrido mientras hay un modal bloqueante y lo reanuda al cerrarlo", async () => {
    await startGame("COL");

    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 1 de 3");
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 2 de 3");

    fireEvent.click(screen.getByRole("button", { name: "Glosario" }));
    expect(screen.getByRole("dialog", { name: "Glosario" })).toBeInTheDocument();
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Glosario" })).not.toBeInTheDocument();
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 2 de 3");

    act(() => {
      const world = state().world;
      if (!world) throw new Error("mundo ausente");
      useGameStore.setState({
        world: { ...world, gameStatus: { status: "defeat" } } as WorldState,
      });
    });
    expect(screen.getByTestId("gameover-modal")).toBeInTheDocument();
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    act(() => {
      const world = state().world;
      if (!world) throw new Error("mundo ausente");
      useGameStore.setState({
        world: { ...world, gameStatus: { status: "playing" } } as WorldState,
      });
    });
    expect(screen.queryByTestId("gameover-modal")).not.toBeInTheDocument();
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 2 de 3");
  });
});

describe("App", () => {
  it("navega de selección de país al dashboard y vuelve con Menú", async () => {
    client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    render(<App />);

    fireEvent.click(screen.getByLabelText(/Historia Real 2022/));
    fireEvent.change(screen.getByLabelText("Semilla reproducible"), {
      target: { value: "navegacion-2-3" },
    });
    const card = screen
      .getAllByTestId("country-card")
      .find((element) => element.getAttribute("data-country-id") === "COL");
    if (!card) throw new Error("No hay tarjeta para COL");
    fireEvent.click(card);
    fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));

    await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });
    expect(screen.getByTestId("topbar-country")).toHaveTextContent("Colombia");
    expect(screen.getByTestId("mode-badge")).toHaveTextContent("Historia 2022");

    fireEvent.click(screen.getByRole("button", { name: "Menú" }));
    expect(state().screen).toBe("select_country");
    expect(screen.getByRole("button", { name: "Asumir Gobierno" })).toBeInTheDocument();
  });
});
