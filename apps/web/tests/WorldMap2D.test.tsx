import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CountryProfileSchema,
  DEFAULT_DIFFICULTY,
  createInitialWorldState,
  getBilateralValue,
  type CountryRuntimeState,
  type MegaprojectInstance,
  type WorldState,
} from "@victoria/engine";
import { RAW_COUNTRY_PROFILES } from "@victoria/data";
import type { MapLayerId } from "../src/components/map/MapLayerToggle";
import { WorldMap2D } from "../src/components/map/WorldMap2D";
import {
  PLAYABLE_GEO_COUNTRIES,
  projectLonLat,
} from "../src/components/map/worldGeoData";
import { formatBillionsUsd, formatIndex } from "../src/lib/formatters";
import { getCountryFlag } from "../src/lib/icons";

const PROFILES = RAW_COUNTRY_PROFILES.map((profile) => CountryProfileSchema.parse(profile));

function baseWorld(): WorldState {
  return createInitialWorldState(PROFILES, {
    mode: "sandbox",
    playerCountryId: "COL",
    difficulty: DEFAULT_DIFFICULTY,
  });
}

function requireCountry(world: WorldState, id: string): CountryRuntimeState {
  const country = world.countries[id];
  if (country === undefined) throw new Error(`País ausente en el mundo de prueba: ${id}`);
  return country;
}

afterEach(() => {
  cleanup();
});

describe("WorldMap2D", () => {
  it("renderiza los 12 países jugables y la capa de fondo RDM", () => {
    render(<WorldMap2D world={baseWorld()} playerCountryId="COL" />);
    expect(PLAYABLE_GEO_COUNTRIES).toHaveLength(12);
    for (const shape of PLAYABLE_GEO_COUNTRIES) {
      expect(screen.getByTestId(`map-country-${shape.iso3}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId("map-country-RDM")).toBeInTheDocument();
    expect(screen.getByTestId("map-country-USA")).toHaveAttribute("data-regime", "democracy");
    expect(screen.getByTestId("map-country-CHN")).toHaveAttribute("data-regime", "autocracy");
  });

  it("renderiza los 5 pines de Colombia con Tier, capital y alerta de conflicto", () => {
    const world = baseWorld();
    const colombia = requireCountry(world, "COL");
    render(<WorldMap2D world={world} playerCountryId="COL" />);
    expect(screen.queryByTestId("foreign-country-card")).not.toBeInTheDocument();

    const regions = colombia.regions ?? [];
    expect(regions).toHaveLength(5);
    for (const region of regions) {
      const pin = screen.getByTestId(`city-pin-${region.id}`);
      expect(pin).toHaveAttribute("data-tier", String(region.tier));
      expect(screen.getByTestId(`city-tier-${region.id}`)).toHaveTextContent(`T${region.tier}`);
      const expected = projectLonLat(region.coordinates[0], region.coordinates[1]);
      expect(pin.getAttribute("transform")).toBe(
        `translate(${expected.x.toFixed(2)} ${expected.y.toFixed(2)})`,
      );
      const expectedConflict =
        region.traits.includes("conflict_zone") || region.regionalOrder < 45;
      if (expectedConflict) {
        expect(screen.getByTestId(`city-conflict-${region.id}`)).toBeInTheDocument();
        expect(pin).toHaveAttribute("data-conflict", "true");
      } else {
        expect(screen.queryByTestId(`city-conflict-${region.id}`)).not.toBeInTheDocument();
        expect(pin).toHaveAttribute("data-conflict", "false");
      }
    }
    expect(screen.getByTestId("city-conflict-col_medellin")).toBeInTheDocument();
    expect(screen.getByTestId("city-conflict-col_cali")).toBeInTheDocument();
    expect(screen.getByTestId("city-conflict-col_orinoquia")).toBeInTheDocument();
    expect(screen.queryByTestId("city-conflict-col_bogota")).not.toBeInTheDocument();
    expect(screen.getByTestId("city-capital-col_bogota")).toBeInTheDocument();
  });

  it("muestra el anillo de progreso circular si hay un megaproyecto en construcción", () => {
    const world = baseWorld();
    const colombia = requireCountry(world, "COL");
    const targetRegionId = "col_bogota";
    const project: MegaprojectInstance = {
      instanceId: "mp-test-1",
      definitionId: "rail_corridor",
      regionId: targetRegionId,
      variant: "standard",
      phase: "phase_2_construction",
      progressPct: 40,
      weeksElapsed: 4,
      totalWeeks: 20,
      costOverrunMultiplier: 1,
      startedTick: 0,
      hasIdealTraitBonus: false,
    };
    const withProject: WorldState = {
      ...world,
      countries: {
        ...world.countries,
        COL: {
          ...colombia,
          regions: (colombia.regions ?? []).map((region) =>
            region.id === targetRegionId
              ? { ...region, megaprojects: [project] }
              : region,
          ),
        },
      },
    };

    render(<WorldMap2D world={withProject} playerCountryId="COL" />);
    const ring = screen.getByTestId(`city-progress-ring-${targetRegionId}`);
    expect(ring).toHaveAttribute("data-progress-pct", "40");
    expect(screen.getByTestId(`city-pin-${targetRegionId}`)).toHaveAttribute(
      "data-has-progress",
      "true",
    );
    const circumference = 2 * Math.PI * 11;
    expect(Number(ring.getAttribute("stroke-dashoffset"))).toBeCloseTo(
      circumference * 0.6,
      1,
    );
    expect(screen.queryByTestId("city-progress-ring-col_cali")).not.toBeInTheDocument();
  });

  it("cambia entre las 4 capas actualizando leyenda y atributos del mapa", () => {
    const onLayerChange = vi.fn();
    render(
      <WorldMap2D
        world={baseWorld()}
        playerCountryId="COL"
        onLayerChange={onLayerChange}
      />,
    );
    const map = screen.getByTestId("world-map");
    const legend = screen.getByTestId("map-legend");
    expect(map).toHaveAttribute("data-active-layer", "political");
    expect(legend).toHaveAttribute("data-layer", "political");
    expect(screen.getByTestId("map-country-COL")).toHaveAttribute("fill", "#2563eb");
    expect(screen.getByTestId("map-country-COL")).toHaveAttribute("data-player", "true");

    const expected: readonly [MapLayerId, string][] = [
      ["political", "Democracia"],
      ["private_development", "Bajo"],
      ["regional_order", "Inestable"],
      ["megaprojects", "Obra activa"],
    ];
    for (const [id, legendSnippet] of expected) {
      fireEvent.click(screen.getByTestId(`map-layer-${id}`));
      expect(screen.getByTestId(`map-layer-${id}`)).toHaveAttribute("aria-pressed", "true");
      expect(map).toHaveAttribute("data-active-layer", id);
      expect(legend).toHaveAttribute("data-layer", id);
      expect(legend).toHaveTextContent(legendSnippet);
      expect(screen.getByTestId("map-country-COL")).toHaveAttribute("data-layer", id);
    }
    expect(onLayerChange.mock.calls.map(([layer]) => layer)).toEqual([
      "political",
      "private_development",
      "regional_order",
      "megaprojects",
    ]);
    // Capa Desarrollo Privado: el promedio de las regiones de COL es 42.0 (Medio).
    fireEvent.click(screen.getByTestId("map-layer-private_development"));
    expect(screen.getByTestId("map-country-COL")).toHaveAttribute("data-layer-value", "42.0");
  });

  it("selecciona pines con clic y teclado invocando onSelectRegion", () => {
    const onSelectRegion = vi.fn();
    render(
      <WorldMap2D
        world={baseWorld()}
        playerCountryId="COL"
        onSelectRegion={onSelectRegion}
      />,
    );
    fireEvent.click(screen.getByTestId("city-pin-col_medellin"));
    expect(onSelectRegion).toHaveBeenLastCalledWith("col_medellin", "COL");

    fireEvent.keyDown(screen.getByTestId("city-pin-col_cali"), { key: "Enter" });
    expect(onSelectRegion).toHaveBeenLastCalledWith("col_cali", "COL");

    fireEvent.keyDown(screen.getByTestId("city-pin-col_bogota"), { key: " " });
    expect(onSelectRegion).toHaveBeenLastCalledWith("col_bogota", "COL");
    expect(onSelectRegion).toHaveBeenCalledTimes(3);
  });

  it("selecciona un país extranjero y muestra su ficha resumida", () => {
    const world = baseWorld();
    const onSelectCountry = vi.fn();
    render(
      <WorldMap2D
        world={world}
        playerCountryId="COL"
        onSelectCountry={onSelectCountry}
      />,
    );
    const usa = requireCountry(world, "USA");
    fireEvent.click(screen.getByTestId("map-country-USA"));
    expect(onSelectCountry).toHaveBeenLastCalledWith("USA");

    const card = screen.getByTestId("foreign-country-card");
    expect(card).toHaveTextContent(usa.name ?? "Estados Unidos");
    expect(card).toHaveTextContent(getCountryFlag("USA"));
    expect(screen.getByTestId("foreign-country-regime")).toHaveTextContent("Democracia");
    expect(screen.getByTestId("foreign-country-gdp")).toHaveTextContent(
      formatBillionsUsd(usa.economy.gdpBillionsUsd),
    );
    expect(screen.getByTestId("foreign-country-stability")).toHaveTextContent(
      formatIndex(usa.politics.socialStability),
    );
    expect(screen.getByTestId("foreign-country-exports")).toHaveTextContent(
      formatBillionsUsd(getBilateralValue(world.bilateralTrade, "COL", "USA")),
    );
    expect(screen.getByTestId("foreign-country-imports")).toHaveTextContent(
      formatBillionsUsd(getBilateralValue(world.bilateralTrade, "USA", "COL")),
    );
    expect(screen.getByTestId("city-pin-usa_east_coast")).toBeInTheDocument();
    expect(screen.queryByTestId("city-pin-col_bogota")).not.toBeInTheDocument();

    fireEvent.keyDown(screen.getByTestId("map-country-DEU"), { key: "Enter" });
    expect(onSelectCountry).toHaveBeenLastCalledWith("DEU");
    expect(screen.getByTestId("foreign-country-regime")).toHaveTextContent("Democracia");
  });

  it("controla el zoom con botones +, − y Restablecer dentro del rango 1..20", () => {
    render(<WorldMap2D world={baseWorld()} playerCountryId="COL" />);
    const svg = screen.getByTestId("world-map-svg");
    const initialViewBox = svg.getAttribute("viewBox");
    expect(svg).toHaveAttribute("data-zoom", "1");
    expect(screen.getByTestId("map-zoom-out")).toBeDisabled();

    fireEvent.click(screen.getByTestId("map-zoom-in"));
    expect(svg).toHaveAttribute("data-zoom", "3");
    expect(svg.getAttribute("viewBox")).not.toBe(initialViewBox);
    const firstCenterY = Number(svg.getAttribute("data-center-y"));
    expect(firstCenterY).toBeGreaterThan(200);
    expect(firstCenterY).toBeLessThan(245);

    for (let step = 0; step < 20; step += 1) {
      const zoomIn = screen.getByTestId("map-zoom-in") as HTMLButtonElement;
      if (zoomIn.disabled) break;
      fireEvent.click(zoomIn);
    }
    expect(svg).toHaveAttribute("data-zoom", "20");
    expect(screen.getByTestId("map-zoom-in")).toBeDisabled();

    // El contenido de los pines se contrarresta para no crecer con el zoom.
    const pinContent = screen.getByTestId("city-pin-col_bogota").querySelector("g");
    expect(pinContent).toHaveAttribute("transform", "scale(0.0900)");

    fireEvent.click(screen.getByTestId("map-zoom-out"));
    expect(svg).toHaveAttribute("data-zoom", "18");

    fireEvent.click(screen.getByTestId("map-zoom-reset"));
    expect(svg).toHaveAttribute("data-zoom", "1");
    expect(svg.getAttribute("viewBox")).toBe(initialViewBox);
    expect(screen.getByTestId("map-zoom-out")).toBeDisabled();

    // La rueda normal no hace zoom ni bloquea el scroll de la página.
    const plainWheel = new WheelEvent("wheel", {
      deltaY: -100,
      bubbles: true,
      cancelable: true,
    });
    svg.dispatchEvent(plainWheel);
    expect(plainWheel.defaultPrevented).toBe(false);
    expect(svg).toHaveAttribute("data-zoom", "1");

    // Ctrl/Cmd + rueda (o pinch) amplía el mapa y evita el scroll/zoom del navegador.
    const ctrlWheel = new WheelEvent("wheel", {
      deltaY: -100,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
      clientX: 100,
      clientY: 100,
    });
    act(() => {
      svg.dispatchEvent(ctrlWheel);
    });
    expect(ctrlWheel.defaultPrevented).toBe(true);
    expect(svg).toHaveAttribute("data-zoom", "2.5");
  });
});
