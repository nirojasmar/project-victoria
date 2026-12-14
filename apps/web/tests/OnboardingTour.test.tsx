import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import {
  setSimulationClient,
  useGameStore,
} from "../src/store/useGameStore";
import {
  createSimulationClient,
  type SimulationClient,
} from "../src/worker/simulationClient";
import {
  ONBOARDING_STORAGE_KEY,
  OnboardingTour,
  hasCompletedOnboarding,
  markOnboardingCompleted,
} from "../src/components/modals/OnboardingTour";
import { SpotlightTour } from "../src/components/onboarding/SpotlightTour";
import { CausalTooltip } from "../src/components/common/CausalTooltip";

const state = () => useGameStore.getState();

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("OnboardingTour", () => {
  it("recorre los pasos y finaliza en el último", () => {
    const onClose = vi.fn();
    render(<OnboardingTour open onClose={onClose} />);

    expect(screen.getByTestId("onboarding-tour")).toHaveTextContent("Paso 1 de 4");
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));

    expect(screen.getByTestId("onboarding-tour")).toHaveTextContent("Paso 4 de 4");
    fireEvent.click(screen.getByRole("button", { name: "Finalizar" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("se puede omitir o cerrar con Escape", () => {
    const onClose = vi.fn();
    render(<OnboardingTour open onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Omitir" }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("no renderiza nada si está cerrado", () => {
    render(<OnboardingTour open={false} onClose={() => undefined} />);
    expect(screen.queryByTestId("onboarding-tour")).not.toBeInTheDocument();
  });

  it("persiste la finalización con try/catch defensivo", () => {
    expect(hasCompletedOnboarding()).toBe(false);
    markOnboardingCompleted();
    expect(hasCompletedOnboarding()).toBe(true);
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe("1");
  });
});

describe("SpotlightTour contextual por pestaña", () => {
  let client: SimulationClient | null = null;

  async function startGame(): Promise<void> {
    client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    await state().startNewGame({
      playerCountryId: "COL",
      mode: "sandbox",
      seed: "spotlight-ola-4",
    });
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  }

  beforeEach(() => {
    state().resetGame();
    setSimulationClient(null);
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    client?.dispose();
    client = null;
    state().resetGame();
    setSimulationClient(null);
    localStorage.clear();
  });

  it("abre el recorrido al entrar por primera vez a Economía y Presupuesto, y no se repite", async () => {
    await startGame();

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    const tour = screen.getByTestId("spotlight-tour");
    expect(tour).toHaveTextContent("Paso 1 de 3");
    expect(tour).toHaveAttribute("data-target-id", "economy-sliders");
    expect(document.querySelector('[data-tour-id="economy-sliders"]')).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(tour).toHaveAttribute("data-target-id", "economy-preview");
    expect(document.querySelector('[data-tour-id="economy-preview"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.getByRole("button", { name: "Entendido" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }));
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    // Ya vista: entrar de nuevo no reabre el recorrido.
    fireEvent.click(screen.getByRole("tab", { name: "Resumen" }));
    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    // Presupuesto sigue siendo la primera visita para esa pestaña.
    fireEvent.click(screen.getByRole("tab", { name: "Presupuesto e Infraestructura" }));
    const budgetTour = screen.getByTestId("spotlight-tour");
    expect(budgetTour).toHaveAttribute("data-target-id", "budget-sliders");
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(budgetTour).toHaveAttribute("data-target-id", "budget-preview");
    expect(document.querySelector('[data-tour-id="budget-preview"]')).not.toBeNull();
  });

  it("«Saltar todo» marca todas las pestañas como vistas", async () => {
    await startGame();

    fireEvent.click(screen.getByRole("button", { name: "Saltar todo" }));
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    for (const name of [
      "Economía",
      "Presupuesto e Infraestructura",
      "Comercio y Mundo",
      "Journal",
      "Gráficas",
      "Buzón",
    ]) {
      fireEvent.click(screen.getByRole("tab", { name }));
      expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();
    }
  });

  it("reinicia los tutoriales y vuelve a mostrar el recorrido al entrar a una pestaña", async () => {
    await startGame();

    fireEvent.click(screen.getByRole("button", { name: "Saltar todo" }));
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reiniciar tutoriales" }));
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 1 de");
    fireEvent.click(screen.getByRole("button", { name: "Omitir" }));

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Economía");
    expect(screen.getByTestId("spotlight-tour")).toHaveAttribute(
      "data-target-id",
      "economy-sliders",
    );
  });

  it("reinicia al paso 1 un recorrido que ya está abierto en otro paso", async () => {
    await startGame();

    fireEvent.click(screen.getByRole("tab", { name: "Economía" }));
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 1 de 3");
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.getByTestId("spotlight-tour")).toHaveTextContent("Paso 2 de 3");

    fireEvent.click(screen.getByRole("button", { name: "Reiniciar tutoriales" }));

    const tour = screen.getByTestId("spotlight-tour");
    expect(tour).toHaveTextContent("Paso 1 de 3");
    expect(tour).toHaveAttribute("data-target-id", "economy-sliders");
  });

  it("refresca el resaltado cuando el objetivo crece o vuelve a altura cero", async () => {
    let previewHeight = 0;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        const isPreview = this.getAttribute("data-tour-id") === "economy-preview";
        const height = isPreview ? previewHeight : 120;
        const top = isPreview ? 300 : 100;
        return {
          top,
          height,
          bottom: top + height,
          width: 400,
          left: 20,
          right: 420,
          x: 20,
          y: top,
          toJSON: () => ({}),
        } as DOMRect;
      },
    );

    render(
      <>
        <div data-tour-id="economy-sliders" />
        <div data-tour-id="economy-preview" />
        <SpotlightTour tab="economy" label="Economía" onClose={vi.fn()} onSkipAll={vi.fn()} />
      </>,
    );

    await waitFor(() => expect(screen.getByTestId("spotlight-highlight")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.getByTestId("spotlight-tour")).toHaveAttribute(
      "data-target-id",
      "economy-preview",
    );
    await waitFor(() =>
      expect(screen.queryByTestId("spotlight-highlight")).not.toBeInTheDocument(),
    );

    const preview = document.querySelector('[data-tour-id="economy-preview"]');
    if (!preview) throw new Error("Falta el objetivo economy-preview");
    previewHeight = 200;
    preview.append(document.createElement("div"));
    await waitFor(() => expect(screen.getByTestId("spotlight-highlight")).toBeInTheDocument());
    expect(screen.getByTestId("spotlight-highlight").style.height).toBe("212px");

    previewHeight = 0;
    preview.append(document.createElement("span"));
    await waitFor(() =>
      expect(screen.queryByTestId("spotlight-highlight")).not.toBeInTheDocument(),
    );
  });

  it("Escape cierra primero el tooltip causal sin cerrar también el recorrido", () => {
    const onClose = vi.fn();
    render(
      <>
        <div data-tour-id="economy-sliders" />
        <CausalTooltip label="PIB" unit="billionsUsd" />
        <SpotlightTour tab="economy" label="Economía" onClose={onClose} onSkipAll={vi.fn()} />
      </>,
    );

    fireEvent.mouseEnter(screen.getByTestId("causal-tooltip"));
    expect(screen.getByRole("dialog", { name: "Desglose causal de PIB" })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Desglose causal de PIB" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("spotlight-tour")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("mantiene el popover dentro del viewport cuando el objetivo está junto al borde superior", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      top: 20,
      height: 600,
      bottom: 620,
      width: 800,
      left: 40,
      right: 840,
      x: 40,
      y: 20,
      toJSON: () => ({}),
    } as DOMRect);

    render(
      <>
        <div data-tour-id="economy-sliders" />
        <div data-tour-id="economy-preview" />
        <SpotlightTour tab="economy" label="Economía" onClose={vi.fn()} onSkipAll={vi.fn()} />
      </>,
    );

    await waitFor(() => expect(screen.getByTestId("spotlight-highlight")).toBeInTheDocument());
    // El segundo paso de Economía usa `placement: "top"` sobre `economy-preview`.
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));

    const tour = screen.getByTestId("spotlight-tour");
    expect(tour).toHaveAttribute("data-target-id", "economy-preview");
    await waitFor(() => expect(screen.getByTestId("spotlight-highlight")).toBeInTheDocument());
    await waitFor(() => expect(tour.style.top).toMatch(/px$/));
    expect(tour.style.transform).not.toContain("translateY(-100%)");
    const top = parseFloat(tour.style.top);
    expect(top).toBeGreaterThanOrEqual(12);
    expect(top).toBeLessThanOrEqual(Math.max(12, window.innerHeight - 240 - 12));
  });

  it("navega con Anterior y Siguiente, y Escape cierra la pestaña actual", async () => {
    await startGame();

    const tour = screen.getByTestId("spotlight-tour");
    expect(tour).toHaveTextContent("Paso 1 de 3");
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(tour).toHaveTextContent("Paso 2 de 3");
    fireEvent.click(screen.getByRole("button", { name: "Anterior" }));
    expect(tour).toHaveTextContent("Paso 1 de 3");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Buzón" }));
    fireEvent.click(screen.getByRole("tab", { name: "Resumen" }));
    expect(screen.queryByTestId("spotlight-tour")).not.toBeInTheDocument();
  });
});
