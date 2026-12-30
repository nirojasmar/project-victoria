import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ENGINE_CONFIG,
  getActiveCrisisCountdowns,
  type WorldState,
} from "@victoria/engine";
import App from "../src/App";
import { SIMULATION_INTERVAL_MS } from "../src/hooks/useSimulationClock";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

type DrawerName = "economy" | "reforms" | "cabinet" | "inbox";

const DRAWER_LABELS: Record<DrawerName, string> = {
  economy: "Economía",
  reforms: "Reformas",
  cabinet: "Gabinete",
  inbox: "Buzón",
};

async function startColombiaGame(seed: string): Promise<SimulationClient> {
  const client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  render(<App />);

  const cards = await screen.findAllByTestId("country-card");
  const colombia = cards.find((card) => card.getAttribute("data-country-id") === "COL");
  if (!colombia) throw new Error("No se encontró Colombia");
  fireEvent.click(colombia);
  fireEvent.click(screen.getByRole("radio", { name: /^Sandbox Puro/ }));
  fireEvent.change(screen.getByLabelText("Semilla reproducible"), { target: { value: seed } });
  fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));

  await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });
  await screen.findByTestId("game-hud-shell");
  return client;
}

function patchColWorld(patch: (world: WorldState, col: WorldState["countries"][string]) => WorldState): void {
  const world = state().world;
  if (!world) throw new Error("Mundo ausente");
  const col = world.countries.COL;
  if (!col) throw new Error("COL ausente");
  useGameStore.setState({ world: patch(world, col) });
}

describe("NeoWorld — flujo integrado de Capa 1 (Tarea 5.3)", () => {
  let client: SimulationClient | null = null;

  beforeEach(() => {
    localStorage.clear();
    setSimulationClient(null);
    act(() => {
      state().resetGame();
    });
  });

  afterEach(() => {
    cleanup();
    setSimulationClient(null);
    client?.dispose();
    client = null;
    act(() => {
      state().resetGame();
    });
    localStorage.clear();
  });

  it("1. muestra el Escenario Año 2000 (12 países, régimen, regiones y arco icónico) y monta MapShell con WorldMap2D", async () => {
    client = createSimulationClient({ inMemory: true });
    setSimulationClient(client);
    render(<App />);

    expect(screen.getByText("NeoWorld · Escenario Año 2000")).toBeInTheDocument();
    const cards = screen.getAllByTestId("country-card");
    expect(cards).toHaveLength(12);

    const chinaCard = cards.find((card) => card.getAttribute("data-country-id") === "CHN");
    expect(chinaCard).toBeDefined();
    expect(chinaCard).toHaveTextContent("Autocracia");
    expect(chinaCard).toHaveTextContent("5 regiones clave");
    expect(chinaCard).toHaveTextContent("El Despegue del Dragón");
    expect(chinaCard).toHaveTextContent("Shanghái");

    const colombiaCard = cards.find((card) => card.getAttribute("data-country-id") === "COL");
    expect(colombiaCard).toBeDefined();
    fireEvent.click(colombiaCard!);
    const detail = screen.getByTestId("country-detail");
    expect(detail).toHaveTextContent("Régimen inicial: Democracia");
    expect(detail).toHaveTextContent("5 regiones clave");
    expect(detail).toHaveTextContent("Bogotá–Andina");
    expect(detail).toHaveTextContent("Conflicto Armado y Pacificación");

    fireEvent.change(screen.getByLabelText("Semilla reproducible"), {
      target: { value: "neoworld-ano-2000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Asumir Gobierno" }));
    await waitFor(() => expect(state().screen).toBe("dashboard"), { timeout: 10_000 });

    expect(await screen.findByTestId("game-hud-shell")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toBeInTheDocument();
    expect(screen.getByTestId("topbar-date")).toHaveTextContent("2000-01-S1");
    expect(screen.getByTestId("regime-badge")).toHaveTextContent("Democracia");
    expect(screen.getByTestId("topbar-country")).toHaveTextContent("Colombia");
  }, 30_000);

  it("2. abre y cierra Economy/Reforms/Cabinet/Inbox sin desmontar WorldMap2D", async () => {
    client = await startColombiaGame("cajones-sin-desmontar");
    const map = screen.getByTestId("world-map-gl");
    const svg = screen.getByTestId("world-map-gl-svg");

    for (const drawer of ["economy", "reforms", "cabinet", "inbox"] as const) {
      fireEvent.click(screen.getByTestId(`drawer-button-${drawer}`));
      expect(screen.getByTestId(`${drawer}-drawer`)).toBeInTheDocument();
      expect(screen.getByTestId("world-map-gl")).toBe(map);
      expect(screen.getByTestId("world-map-gl-svg")).toBe(svg);
      expect(map).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: `Cerrar ${DRAWER_LABELS[drawer]}` }));
      expect(screen.queryByTestId(`${drawer}-drawer`)).not.toBeInTheDocument();
      expect(screen.getByTestId("world-map-gl")).toBe(map);
      expect(screen.getByTestId("world-map-gl-svg")).toBe(svg);
    }
  }, 30_000);

  it("3. no contiene ningún input range en EconomyDrawer ni en MapShell", async () => {
    client = await startColombiaGame("cero-sliders");
    expect(document.querySelectorAll('input[type="range"]')).toHaveLength(0);

    fireEvent.click(screen.getByTestId("drawer-button-economy"));
    const drawer = screen.getByTestId("economy-drawer");
    expect(within(drawer).queryAllByRole("slider")).toHaveLength(0);
    expect(drawer.querySelectorAll('input[type="range"]')).toHaveLength(0);
    expect(document.querySelectorAll('input[type="range"]')).toHaveLength(0);
  }, 30_000);

  it("4. EconomyDrawer previsualiza causalmente, confirma un cambio discreto, muestra cooldown y candado del Banco Central", async () => {
    client = await startColombiaGame("economia-discreta");
    fireEvent.click(screen.getByTestId("drawer-button-economy"));

    const drawer = screen.getByTestId("economy-drawer");
    expect(within(drawer).getByTestId("lever-taxLevel")).toBeInTheDocument();
    expect(within(drawer).getByTestId("lever-monetaryStance")).toBeInTheDocument();
    expect(within(drawer).getByTestId("lever-tradeStance")).toBeInTheDocument();
    for (const block of ["infrastructure", "welfare", "educationScience", "securityJustice", "defense"]) {
      expect(within(drawer).getByTestId(`lever-${block}`)).toBeInTheDocument();
    }

    // COL nace con Banco Central Independiente: postura monetaria bloqueada y en solo lectura.
    expect(within(drawer).getByTestId("monetary-lock")).toHaveTextContent(/Banco Central Independiente/);
    expect(within(drawer).getByTestId("policy-option-monetaryStance-expansive")).toBeDisabled();
    expect(within(drawer).getByTestId("policy-option-monetaryStance-neutral")).toBeDisabled();

    // Hover previsualiza causalmente en vivo pero NO habilita confirmar sin clic.
    const highOption = within(drawer).getByTestId("policy-option-taxLevel-high");
    expect(highOption).not.toHaveAttribute("data-staged");
    fireEvent.mouseEnter(highOption);
    expect(within(drawer).getByTestId("preview-fiscal-balance")).toHaveTextContent(/MM US\$/);
    expect(within(drawer).getByTestId("confirm-policy-change")).toBeDisabled();
    fireEvent.mouseLeave(highOption);

    // Previsión causal en vivo al seleccionar Carga Tributaria Alta.
    fireEvent.click(highOption);
    expect(highOption).toHaveAttribute("data-staged", "true");
    expect(within(drawer).getByTestId("confirm-policy-change")).not.toBeDisabled();
    expect(within(drawer).getByTestId("preview-fiscal-balance")).toHaveTextContent(/MM US\$/);
    expect(within(drawer).getByTestId("preview-real-rate")).toHaveTextContent(/%/);
    expect(within(drawer).getByTestId("preview-inflation-direction")).toBeInTheDocument();
    expect(within(drawer).getByTestId("preview-investment-climate")).toBeInTheDocument();
    expect(within(drawer).getByTestId("preview-approval")).toBeInTheDocument();
    expect(within(drawer).getByTestId("preview-megaproject-capacity")).toBeInTheDocument();
    expect(within(drawer).getByTestId("preview-affinities")).toBeInTheDocument();

    fireEvent.click(within(drawer).getByTestId("confirm-policy-change"));
    await waitFor(
      () => expect(state().world?.discretePolicies?.COL?.taxLevel).toBe("high"),
      { timeout: 10_000 },
    );
    expect(state().error).toBeNull();
    expect(within(drawer).getByTestId("cooldown-taxLevel")).toHaveTextContent(
      "Enfriamiento: 24/24 sem",
    );

    // Un segundo cambio en la misma palanca queda bloqueado por cooldown y la previsión lo advierte.
    fireEvent.click(within(drawer).getByTestId("policy-option-taxLevel-extreme"));
    expect(within(drawer).getByTestId("preview-blocked")).toHaveTextContent("Enfriamiento activo");
    expect(within(drawer).getByTestId("confirm-policy-change")).toBeDisabled();
  }, 30_000);

  it("5. abre CityDrawer desde un pin, inicia un megaproyecto y muestra progreso al avanzar semanas", async () => {
    client = await startColombiaGame("megaproyecto-ciudad");

    fireEvent.click(screen.getByTestId("region-compact-col_bogota"));
    const cityDrawer = await screen.findByTestId("city-drawer");
    expect(cityDrawer).toHaveTextContent("Bogotá–Andina");
    expect(screen.getByTestId("world-map-gl")).toBeInTheDocument();

    fireEvent.click(within(cityDrawer).getAllByTestId("open-megaproject-modal")[0]!);
    const modal = await screen.findByTestId("megaproject-modal");
    const confirm = within(modal).getByTestId("confirm-megaproject-special_economic_zone");
    expect(confirm).not.toBeDisabled();
    fireEvent.click(confirm);

    await waitFor(
      () => {
        const region = state().world?.countries.COL?.regions?.find((r) => r.id === "col_bogota");
        expect(region?.megaprojects).toHaveLength(1);
      },
      { timeout: 10_000 },
    );
    const region = state().world!.countries.COL!.regions!.find((r) => r.id === "col_bogota")!;
    const instanceId = region.megaprojects[0]!.instanceId;
    expect(await within(cityDrawer).findByTestId(`megaproject-slot-${instanceId}`)).toBeInTheDocument();

    // Avanza una semana con el reloj manual y verifica progreso real de obra.
    fireEvent.click(screen.getByTestId("topbar-step"));
    await waitFor(() => expect(state().world?.tick).toBe(1), { timeout: 10_000 });
    const progress = await screen.findByTestId(`megaproject-progress-${instanceId}`);
    expect(Number(progress.getAttribute("aria-valuenow"))).toBeGreaterThan(0);
  }, 30_000);

  it("6. ReformsDrawer inicia una reforma macro y muestra barra de fases y medidor de deriva autocrática", async () => {
    client = await startColombiaGame("reformas-macro");
    fireEvent.click(screen.getByTestId("drawer-button-reforms"));

    const drawer = screen.getByTestId("reforms-drawer");
    expect(within(drawer).getByTestId("election-countdown")).toHaveTextContent(/semana/);
    expect(within(drawer).getAllByTestId(/^party-row-/)).toHaveLength(4);
    expect(within(drawer).getByTestId("autocratic-drift-meter")).toBeInTheDocument();
    expect(within(drawer).getByTestId("autocratic-drift-value")).toHaveTextContent("0,0 / 100");
    expect(within(drawer).getByTestId("consolidate-regime")).toBeDisabled();
    for (const category of [
      "tax_structure",
      "labor_regime",
      "monetary_institution",
      "energy_doctrine",
      "security_rule_of_law",
      "market_framework",
    ]) {
      expect(within(drawer).getByTestId(`reform-category-${category}`)).toBeInTheDocument();
    }

    fireEvent.click(within(drawer).getByTestId("start-reform-tax_progressive_direct"));
    await waitFor(
      () => expect(state().world?.politicsV2?.COL?.activeReform?.lawId).toBe("tax_progressive_direct"),
      { timeout: 10_000 },
    );

    expect(within(drawer).getByTestId("active-reform")).toHaveTextContent("Estructura Progresiva");
    expect(within(drawer).getByTestId("reform-phase-study")).toHaveAttribute("aria-current", "step");
    expect(within(drawer).getByTestId("reform-phase-bar")).toBeInTheDocument();
    expect(within(drawer).getByTestId("reform-vote-projection")).toBeInTheDocument();
    expect(within(drawer).getByTestId("withdraw-reform")).toBeInTheDocument();
  }, 30_000);

  it("7. CabinetDrawer alterna delegación y nombra relevo desde el pool del perfil", async () => {
    client = await startColombiaGame("gabinete-v2");
    fireEvent.click(screen.getByTestId("drawer-button-cabinet"));

    const drawer = screen.getByTestId("cabinet-drawer");
    for (const portfolio of ["finance", "infrastructure", "interior", "foreignTrade"]) {
      expect(within(drawer).getByTestId(`cabinet-card-${portfolio}`)).toBeInTheDocument();
    }
    expect(within(drawer).getByTestId("cabinet-bonuses")).toBeInTheDocument();
    expect(within(drawer).getByTestId("cabinet-minister-name-finance")).toHaveTextContent(
      "Juan Camilo Restrepo",
    );
    expect(within(drawer).getByTestId("cabinet-competence-finance")).toBeInTheDocument();
    expect(within(drawer).getByTestId("cabinet-integrity-finance")).toBeInTheDocument();
    expect(within(drawer).getByTestId("cabinet-trait-finance")).toBeInTheDocument();
    expect(within(drawer).getByTestId("cabinet-bonus-tax-efficiency")).toBeInTheDocument();
    expect(within(drawer).getByTestId("cabinet-mandate-finance")).toHaveTextContent("Crecimiento equilibrado");

    fireEvent.click(within(drawer).getByTestId("cabinet-delegate-finance"));
    await waitFor(
      () => expect(state().world?.cabinetV2?.COL?.finance?.delegated).toBe(true),
      { timeout: 10_000 },
    );
    expect(within(drawer).getByTestId("cabinet-status-finance")).toHaveTextContent("Delegado a IA");

    fireEvent.change(within(drawer).getByTestId("cabinet-pool-select-finance"), {
      target: { value: "col_min_2" },
    });
    fireEvent.click(within(drawer).getByTestId("cabinet-appoint-finance"));
    await waitFor(
      () => expect(state().world?.cabinetV2?.COL?.finance?.minister.id).toBe("col_min_2"),
      { timeout: 10_000 },
    );
    expect(within(drawer).getByTestId("cabinet-minister-name-finance")).toHaveTextContent(
      "Hernando José Gómez",
    );
  }, 30_000);

  it("8a. CrisisBanner muestra la cuenta regresiva exacta de una crisis activa y abre el cajón relevante", async () => {
    client = await startColombiaGame("crisis-activa");
    let expectedWeeks = 0;
    act(() => {
      patchColWorld((world, col) => {
        const crises = { ...col.crises, social: { status: "active" as const, severityWeeks: 8 } };
        const country = { ...col, crises };
        const nextWorld = { ...world, countries: { ...world.countries, COL: country } };
        expectedWeeks = getActiveCrisisCountdowns(crises, ENGINE_CONFIG, state().difficulty)[0]!.weeksRemaining;
        return nextWorld;
      });
    });

    const banner = await screen.findByTestId("alert-bubbles");
    const social = within(banner).getByTestId("crisis-countdown-social");
    expect(social).toHaveAttribute("data-weeks-remaining", String(expectedWeeks));
    expect(social).toHaveTextContent(new RegExp(`${expectedWeeks} semanas antes del Game Over`));

    fireEvent.click(within(banner).getByTestId("alert-crisis-social"));
    expect(screen.getByTestId("reforms-drawer")).toBeInTheDocument();
    expect(screen.getByTestId("world-map-gl")).toBeInTheDocument();
  }, 30_000);

  it("8b. CrisisBanner muestra las semanas exactas restantes de una Guerra Civil activa", async () => {
    client = await startColombiaGame("guerra-civil");
    act(() => {
      patchColWorld((world, col) => {
        const politics = world.politicsV2?.COL ?? col.politicsV2;
        if (!politics) throw new Error("Sin politicsV2 para COL");
        const nextPolitics = {
          ...politics,
          autocraticDrift: 75,
          civilWarActive: true,
          civilWarCountdownWeeks: 11,
        };
        return {
          ...world,
          countries: {
            ...world.countries,
            COL: {
              ...col,
              crises: {
                debt: { status: "inactive", severityWeeks: 0 },
                reserves: { status: "inactive", severityWeeks: 0 },
                hyperinflation: { status: "inactive", severityWeeks: 0 },
                social: { status: "inactive", severityWeeks: 0 },
              },
              politicsV2: nextPolitics,
            },
          },
          politicsV2: { ...(world.politicsV2 ?? {}), COL: nextPolitics },
        };
      });
    });

    const banner = await screen.findByTestId("alert-bubbles");
    const civilWar = within(banner).getByTestId("civil-war-countdown");
    expect(civilWar).toHaveAttribute("data-weeks-remaining", "11");
    expect(civilWar).toHaveTextContent(/11 semanas antes del Game Over/);
    expect(within(banner).queryByTestId("crisis-countdown-social")).toBeNull();
  }, 30_000);

  it("9. los atajos globales Espacio y 1–5 controlan pausa y velocidad, ignorando inputs", async () => {
    client = await startColombiaGame("atajos-reloj");

    expect(SIMULATION_INTERVAL_MS).toEqual({ 1: 1450, 2: 670, 3: 330, 4: 165, 5: 85 });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "3", code: "Digit3", bubbles: true }));
    });
    expect(state().speed).toBe(3);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5", code: "Digit5", bubbles: true }));
    });
    expect(state().speed).toBe(5);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "1", code: "Digit1", bubbles: true }));
    });
    expect(state().speed).toBe(1);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    });
    expect(state().isPlaying).toBe(true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    });
    expect(state().isPlaying).toBe(false);

    // Con el foco en un input/checkbox los atajos no se disparan.
    fireEvent.click(screen.getByTestId("hud-menu-button"));
    const toggle = screen.getByTestId("auto-pause-toggle");
    toggle.focus();
    fireEvent.keyDown(toggle, { key: "2", code: "Digit2" });
    fireEvent.keyDown(toggle, { key: " ", code: "Space" });
    expect(state().speed).toBe(1);
    expect(state().isPlaying).toBe(false);
  }, 30_000);
});
