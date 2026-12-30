import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import { CountryProfileSchema, type CountryProfile } from "@victoria/engine";
import { CountrySelectScreen } from "../src/components/setup/CountrySelectScreen";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient } from "../src/worker/simulationClient";

const PROFILES: readonly CountryProfile[] = RAW_COUNTRY_PROFILES.map((raw) =>
  CountryProfileSchema.parse(raw),
).filter((profile) => profile.playable);

const state = () => useGameStore.getState();

function cardIds(): string[] {
  return screen
    .getAllByTestId("country-card")
    .map((card) => card.getAttribute("data-country-id") ?? "");
}

function selectCountry(id: string): void {
  const card = screen
    .getAllByTestId("country-card")
    .find((element) => element.getAttribute("data-country-id") === id);
  if (!card) {
    throw new Error(`No hay tarjeta para ${id}`);
  }
  fireEvent.click(card);
}

function topBy(metric: (profile: CountryProfile) => number): string {
  return [...PROFILES].sort((a, b) => metric(b) - metric(a))[0]!.id;
}

beforeEach(() => {
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

describe("CountrySelectScreen", () => {
  it("muestra el Escenario Año 2000 con 12 países jugables y excluye RDM", () => {
    render(<CountrySelectScreen />);

    expect(screen.getByText("NeoWorld · Escenario Año 2000")).toBeInTheDocument();
    const ids = cardIds();
    expect(ids).toHaveLength(12);
    expect(ids).not.toContain("RDM");
    expect(ids).toEqual(expect.arrayContaining(PROFILES.map((profile) => profile.id)));
    expect(screen.queryByText("Resto del Mundo")).not.toBeInTheDocument();
  });

  it("muestra régimen inicial, regiones clave y arco icónico en tarjeta y detalle", () => {
    render(<CountrySelectScreen />);

    const autocracy = PROFILES.find((profile) => profile.regimeType === "autocracy")!;
    const card = screen
      .getAllByTestId("country-card")
      .find((element) => element.getAttribute("data-country-id") === autocracy.id);
    expect(card).toBeDefined();
    expect(card).toHaveTextContent("Autocracia");
    expect(card).toHaveTextContent(`${autocracy.regions?.length ?? 0} regiones clave`);
    expect(card).toHaveTextContent(autocracy.iconicArc!.title);
    for (const region of autocracy.regions ?? []) {
      expect(card).toHaveTextContent(region.name);
    }

    selectCountry(autocracy.id);
    const detail = screen.getByTestId("country-detail");
    expect(detail).toHaveTextContent("Régimen inicial: Autocracia");
    expect(detail).toHaveTextContent(`${autocracy.regions?.length ?? 0} regiones clave`);
    expect(detail).toHaveTextContent(autocracy.iconicArc!.title);
    expect(detail).toHaveTextContent(autocracy.iconicArc!.summary);
    for (const region of autocracy.regions ?? []) {
      expect(detail).toHaveTextContent(region.name);
    }
  });

  it("filtra por las regiones derivadas de los datos", () => {
    render(<CountrySelectScreen />);

    fireEvent.change(screen.getByLabelText("Región"), { target: { value: "Sudamérica" } });

    const expected = PROFILES.filter((profile) => profile.region === "Sudamérica")
      .map((profile) => profile.id)
      .sort();
    expect(cardIds().sort()).toEqual(expected);
  });

  it("ordena por PIB, inflación y deuda de mayor a menor", () => {
    render(<CountrySelectScreen />);

    expect(cardIds()[0]).toBe(topBy((profile) => profile.economy.gdpBillionsUsd));

    fireEvent.change(screen.getByLabelText("Ordenar por"), { target: { value: "inflation" } });
    expect(cardIds()[0]).toBe(topBy((profile) => profile.economy.inflationRate));

    fireEvent.change(screen.getByLabelText("Ordenar por"), { target: { value: "debt" } });
    expect(cardIds()[0]).toBe(topBy((profile) => profile.fiscal.debtToGdpRatio));
  });

  it("actualiza el panel lateral con la situación inicial del país elegido", () => {
    render(<CountrySelectScreen />);

    const target = PROFILES.find((profile) => profile.id === "BRA")!;
    selectCountry(target.id);

    expect(screen.getByTestId("country-detail")).toHaveTextContent(
      target.politics.startingSituation,
    );
    expect(screen.getByTestId("country-detail")).toHaveTextContent(target.name);
  });

  it("cambia de modo, edita la semilla y genera una semilla aleatoria", () => {
    render(<CountrySelectScreen />);

    const historical = screen.getByLabelText(/Historia Guiada 2000/) as HTMLInputElement;
    fireEvent.click(historical);
    expect(historical.checked).toBe(true);
    expect(screen.getByText(/eventos y cadenas históricas de la era 2000–2200/)).toBeInTheDocument();

    const seed = screen.getByLabelText("Semilla reproducible") as HTMLInputElement;
    fireEvent.change(seed, { target: { value: "mi-semilla" } });
    expect(seed.value).toBe("mi-semilla");

    fireEvent.click(screen.getByRole("button", { name: "Aleatoria" }));
    expect(seed.value).not.toBe("mi-semilla");
    expect(seed.value).toMatch(/^\d+$/);
  });

  it("inicia la partida con el país, modo y semilla elegidos", async () => {
    const client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    render(<CountrySelectScreen />);

    fireEvent.click(screen.getByLabelText(/Historia Guiada 2000/));
    fireEvent.change(screen.getByLabelText("Semilla reproducible"), {
      target: { value: "semilla-prueba" },
    });
    selectCountry("BRA");
    fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));

    await waitFor(
      () => {
        expect(state().screen).toBe("dashboard");
      },
      { timeout: 10_000 },
    );

    expect(state().playerCountryId).toBe("BRA");
    expect(state().mode).toBe("historical_2022");
    expect(state().seed).toBe("semilla-prueba");
    expect(state().world?.mode).toBe("historical_2022");

    client.dispose();
  });

  it("restaura el país y la semilla guardados en el archivo", async () => {
    const client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    await state().startNewGame({
      playerCountryId: "COL",
      mode: "sandbox",
      seed: "semilla-original",
    });
    const snapshot = await state().exportSaveSnapshot();
    if (!snapshot) {
      throw new Error("No se generó el guardado de prueba");
    }
    state().resetGame();

    render(<CountrySelectScreen />);
    const save = { playerCountryId: "BRA", seed: "semilla-archivo", ...snapshot };
    const file = new File([JSON.stringify(save)], "guardado.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("save-file-input"), {
      target: { files: [file] },
    });

    await waitFor(
      () => {
        expect(state().screen).toBe("dashboard");
      },
      { timeout: 10_000 },
    );

    expect(state().playerCountryId).toBe("BRA");
    expect(state().seed).toBe("semilla-archivo");

    client.dispose();
  });

  it("muestra banderas y la vista previa de modificadores estructurales", () => {
    render(<CountrySelectScreen />);

    const colombia = PROFILES.find((profile) => profile.id === "COL")!;
    const card = screen
      .getAllByTestId("country-card")
      .find((element) => element.getAttribute("data-country-id") === "COL");
    expect(card).toHaveTextContent("🇨🇴");
    expect(card).toHaveTextContent(colombia.structuralModifiers[0]!.name);

    const expectedBadges = PROFILES.filter(
      (profile) => profile.structuralModifiers.length > 0,
    ).length;
    expect(screen.getAllByTestId("structural-badge")).toHaveLength(expectedBadges);

    selectCountry("COL");
    const detail = screen.getByTestId("country-detail");
    expect(detail).toHaveTextContent("🇨🇴");
    expect(detail).toHaveTextContent("Modificadores estructurales");
    expect(detail).toHaveTextContent(colombia.structuralModifiers[0]!.description);
    expect(screen.getAllByTestId("structural-modifier")).toHaveLength(
      colombia.structuralModifiers.length,
    );

    // Formato español con signo: índices en puntos y tasas en puntos porcentuales.
    expect(detail).toHaveTextContent(/Seguridad:\s*-6,0 pts/);
    expect(detail).toHaveTextContent(/Clima de inversión:\s*-7,0 pts/);
    expect(detail).toHaveTextContent(/Crecimiento anual:\s*-0,4 pp/);
    expect(detail).toHaveTextContent(/Recaudación:\s*-1,0 pp/);
  });

  it("usa dificultad estándar por defecto y la envía al motor", async () => {
    const client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    render(<CountrySelectScreen />);

    expect(screen.getByLabelText(/Estándar/)).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));
    await waitFor(
      () => {
        expect(state().screen).toBe("dashboard");
      },
      { timeout: 10_000 },
    );

    expect(state().difficulty).toBe("standard");
    expect(state().world?.difficulty).toBe("standard");

    client.dispose();
  });

  it("permite elegir dificultad Realista y la propaga a la simulación", async () => {
    const client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    render(<CountrySelectScreen />);

    fireEvent.click(screen.getByLabelText(/Realista/));
    expect(screen.getByLabelText(/Realista/)).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));
    await waitFor(
      () => {
        expect(state().screen).toBe("dashboard");
      },
      { timeout: 10_000 },
    );

    expect(state().difficulty).toBe("hard");
    expect(state().world?.difficulty).toBe("hard");

    client.dispose();
  });

  it("muestra un error controlado al importar un JSON inválido", async () => {
    render(<CountrySelectScreen />);

    const file = new File(["{ esto no es json"], "guardado.json", {
      type: "application/json",
    });
    fireEvent.change(screen.getByTestId("save-file-input"), {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(screen.getByTestId("load-error")).toHaveTextContent(/JSON está malformado/);
    });
    expect(state().screen).toBe("select_country");
  });
});
