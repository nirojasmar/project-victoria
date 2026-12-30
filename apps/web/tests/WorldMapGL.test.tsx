import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CountryProfileSchema,
  DEFAULT_DIFFICULTY,
  createInitialWorldState,
  type CountryRuntimeState,
  type MegaprojectInstance,
  type WorldState,
} from "@victoria/engine";
import { RAW_COUNTRY_PROFILES, RAW_WORLD_GEO_TOPO } from "@victoria/data";
import {
  MAP_LENSES,
  buildGeodesicArcs,
  buildMapStyle,
  buildWorldGeoJson,
} from "../src/components/map/mapStyle";
import {
  RegionMarkersLayer,
  computeDeclusteredLabels,
  type DeclusteredMarker,
  type PlacedLabel,
} from "../src/components/map/RegionMarkersLayer";
import { WorldMapGL } from "../src/components/map/WorldMapGL";
import { projectLonLat } from "../src/components/map/worldGeoData";

const PROFILES = RAW_COUNTRY_PROFILES.map((profile) => CountryProfileSchema.parse(profile));
const PLAYABLE_ISO3 = [
  "ARG",
  "BRA",
  "CHN",
  "COL",
  "DEU",
  "ESP",
  "GBR",
  "JPN",
  "MEX",
  "RUS",
  "SAU",
  "USA",
] as const;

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

function withBogotaProject(world: WorldState): WorldState {
  const colombia = requireCountry(world, "COL");
  const project: MegaprojectInstance = {
    instanceId: "mp-unique-1",
    definitionId: "digital_state_platform",
    kind: "unique_megaproject",
    regionId: "col_bogota",
    variant: "standard",
    phase: "phase_2_construction",
    progressPct: 65,
    weeksElapsed: 10,
    totalWeeks: 40,
    costOverrunMultiplier: 1,
    startedTick: 0,
    hasIdealTraitBonus: false,
  };
  return {
    ...world,
    countries: {
      ...world.countries,
      COL: {
        ...colombia,
        regions: (colombia.regions ?? []).map((region) =>
          region.id === "col_bogota"
            ? { ...region, megaprojects: [...region.megaprojects, project] }
            : region,
        ),
      },
    },
  };
}

function withStrategicLinks(world: WorldState): WorldState {
  return {
    ...world,
    strategicResources: {
      balancesByCountry: {},
      agreements: [
        {
          id: "agr-active",
          supplierId: "COL",
          buyerId: "DEU",
          resourceId: "energy",
          volume: 120,
          durationWeeks: 52,
          remainingWeeks: 20,
          pricePremium: 0.05,
          status: "active",
          createdTick: 0,
        },
        {
          id: "agr-cancelled",
          supplierId: "USA",
          buyerId: "JPN",
          resourceId: "semiconductors",
          volume: 80,
          durationWeeks: 52,
          remainingWeeks: 0,
          pricePremium: 0,
          status: "cancelled",
          createdTick: 0,
        },
      ],
      globalPrices: {
        energy: 100,
        critical_minerals: 100,
        semiconductors: 100,
        strategic_food: 100,
        advanced_tech: 100,
      },
    },
    cyber: {
      byCountry: {
        COL: {
          cyberCapacity: 55,
          cyberDefense: 50,
          defensePosture: "standard",
          maxActiveOperations: 1,
          activeOperations: [
            {
              id: "cyb-active",
              attackerId: "COL",
              targetCountryId: "USA",
              opType: "tech_espionage",
              progressPct: 40,
              status: "active",
              startedTick: 0,
              attributed: false,
              riskLabel: "low",
            },
            {
              id: "cyb-done",
              attackerId: "COL",
              targetCountryId: "RUS",
              opType: "infra_sabotage",
              progressPct: 100,
              status: "completed",
              startedTick: 0,
              attributed: false,
              riskLabel: "moderate",
            },
          ],
          recentCompletedOperations: [],
        },
      },
    },
  };
}

function boxesOverlap(a: PlacedLabel["box"], b: PlacedLabel["box"]): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

afterEach(() => {
  cleanup();
});

describe("WorldMapGL", () => {
  it("genera un estilo 100% offline sin URLs externas y solo con capas locales", () => {
    const world = withStrategicLinks(baseWorld());
    for (const lens of MAP_LENSES) {
      const style = buildMapStyle(world, lens.id, "COL");
      const serialized = JSON.stringify(style);
      expect(serialized).not.toMatch(/https?:\/\//i);
      expect(serialized).not.toMatch(/\/\/[a-z0-9.-]+\.[a-z]{2,}/i);
      expect(style.sources).toBeDefined();
      for (const source of Object.values(style.sources)) {
        expect(source.type).toBe("geojson");
        expect(typeof (source as { data?: unknown }).data).toBe("object");
      }
      const allowedTypes = new Set(["background", "fill", "line", "circle"]);
      for (const layer of style.layers) {
        expect(allowedTypes.has(layer.type)).toBe(true);
      }
      expect("glyphs" in style).toBe(false);
      expect("sprite" in style).toBe(false);
    }
  });

  it("convierte el TopoJSON Natural Earth en GeoJSON con los 12 países jugables y su ISO3 exacto", () => {
    const geo = buildWorldGeoJson(RAW_WORLD_GEO_TOPO);
    expect(geo.type).toBe("FeatureCollection");
    expect(geo.features.length).toBeGreaterThan(150);
    const playableIso3 = geo.features
      .filter((entry) => entry.properties["playable"] === true)
      .map((entry) => entry.properties["iso3"])
      .sort();
    expect(playableIso3).toEqual([...PLAYABLE_ISO3].sort());
    const colombia = geo.features.find((entry) => entry.properties["iso3"] === "COL");
    expect(colombia).toBeDefined();
    expect(colombia?.properties["name"]).toMatch(/Colombia/i);
    expect(["Polygon", "MultiPolygon"]).toContain(colombia?.geometry.type);
    for (const iso3 of PLAYABLE_ISO3) {
      const found = geo.features.find((entry) => entry.properties["iso3"] === iso3);
      expect(found, `falta ${iso3}`).toBeDefined();
      expect(typeof found?.properties["name"]).toBe("string");
    }
  });

  it("aplica LOD: zoom < 3.2 sin etiquetas secundarias y zoom >= 3.2 con Tier, Obra Única y anillo de progreso", () => {
    const world = withBogotaProject(baseWorld());
    const onSelectRegion = vi.fn();
    const view = render(
      <RegionMarkersLayer
        world={world}
        zoom={2.0}
        playerCountryId="COL"
        onSelectRegion={onSelectRegion}
      />,
    );
    expect(screen.getByTestId("region-markers-layer")).toHaveAttribute("data-lod", "overview");
    expect(screen.queryByTestId("region-label-col_bogota")).not.toBeInTheDocument();
    expect(screen.queryByTestId("region-tier-col_bogota")).not.toBeInTheDocument();
    expect(screen.getByTestId("region-compact-col_bogota")).toBeInTheDocument();

    view.rerender(
      <RegionMarkersLayer
        world={world}
        zoom={3.5}
        playerCountryId="COL"
        onSelectRegion={onSelectRegion}
      />,
    );
    expect(screen.getByTestId("region-markers-layer")).toHaveAttribute("data-lod", "detailed");
    // El capital/high-priority de Colombia debe emerger con Tier, emblema y anillo.
    const label = screen.getByTestId("region-label-col_bogota");
    expect(label).toBeInTheDocument();
    expect(screen.getByTestId("region-tier-col_bogota")).toHaveTextContent(/^T\d$/);
    expect(screen.getByTestId("region-unique-emblem-col_bogota")).toBeInTheDocument();
    const ring = screen.getByTestId("region-progress-ring-col_bogota");
    expect(ring).toHaveAttribute("data-progress-pct", "65");
  });

  it("computeDeclusteredLabels garantiza cero colisiones bbox para las 5 regiones de Colombia en zooms 2.0, 3.5, 5.0 y 7.0", () => {
    const world = baseWorld();
    const colombia = requireCountry(world, "COL");
    const regions = colombia.regions ?? [];
    expect(regions).toHaveLength(5);
    const viewport = { width: 1000, height: 500 };

    for (const zoom of [2.0, 3.5, 5.0, 7.0]) {
      const markers: DeclusteredMarker[] = regions.map((region) => {
        const point = projectLonLat(region.coordinates[0], region.coordinates[1]);
        return {
          id: region.id,
          x: point.x,
          y: point.y,
          label: region.name,
          priority: region.tier * 10 + (region.isCapital ? 100 : 0),
        };
      });
      const placed = computeDeclusteredLabels(markers, zoom, viewport);
      expect(placed.length).toBeGreaterThan(0);
      expect(placed.length).toBeLessThanOrEqual(regions.length);
      // Determinismo: repetir produce exactamente las mismas posiciones.
      expect(computeDeclusteredLabels(markers, zoom, viewport)).toEqual(placed);
      for (const label of placed) {
        expect(label.box.left).toBeGreaterThanOrEqual(0);
        expect(label.box.top).toBeGreaterThanOrEqual(0);
        expect(label.box.right).toBeLessThanOrEqual(viewport.width);
        expect(label.box.bottom).toBeLessThanOrEqual(viewport.height);
      }
      for (let i = 0; i < placed.length; i += 1) {
        for (let j = i + 1; j < placed.length; j += 1) {
          const a = placed[i]!;
          const b = placed[j]!;
          expect(
            boxesOverlap(a.box, b.box),
            `solape ${a.id}/${b.id} en zoom ${zoom}`,
          ).toBe(false);
        }
      }
    }
  });

  it("genera arcos geodésicos para acuerdos activos en resources y operaciones activas en diplomacy_cyber", () => {
    const world = withStrategicLinks(baseWorld());
    const resourceArcs = buildGeodesicArcs(world, "resources");
    expect(resourceArcs.features).toHaveLength(1);
    const resourceArc = resourceArcs.features[0]!;
    expect(resourceArc.properties["id"]).toBe("agr-active");
    expect(resourceArc.properties["kind"]).toBe("resource");
    expect(resourceArc.properties["from"]).toBe("COL");
    expect(resourceArc.properties["to"]).toBe("DEU");
    const resourceCoords = resourceArc.geometry.coordinates as [number, number][];
    expect(resourceCoords.length).toBe(25);
    const colombiaRegions = requireCountry(world, "COL").regions ?? [];
    const bogota = colombiaRegions.find((region) => region.id === "col_bogota");
    expect(bogota).toBeDefined();
    expect(resourceCoords[0]?.[0]).toBeCloseTo(bogota!.coordinates[0], 5);
    expect(resourceCoords[0]?.[1]).toBeCloseTo(bogota!.coordinates[1], 5);
    for (const [lon, lat] of resourceCoords) {
      expect(lon).toBeGreaterThanOrEqual(-180);
      expect(lon).toBeLessThanOrEqual(180);
      expect(lat).toBeGreaterThanOrEqual(-90);
      expect(lat).toBeLessThanOrEqual(90);
    }

    const cyberArcs = buildGeodesicArcs(world, "diplomacy_cyber");
    expect(cyberArcs.features).toHaveLength(1);
    const cyberArc = cyberArcs.features[0]!;
    expect(cyberArc.properties["id"]).toBe("cyb-active");
    expect(cyberArc.properties["kind"]).toBe("cyber");
    expect(cyberArc.properties["from"]).toBe("COL");
    expect(cyberArc.properties["to"]).toBe("USA");

    expect(buildGeodesicArcs(world, "build").features).toHaveLength(0);

    const resourcesStyle = buildMapStyle(world, "resources");
    const strategicSource = resourcesStyle.sources["strategic-arcs"] as {
      data: { features: { properties: Record<string, unknown> }[] };
    };
    expect(strategicSource.data.features).toHaveLength(1);
    expect(strategicSource.data.features[0]?.properties["kind"]).toBe("resource");
  });

  it("renderiza fallback interactivo headless y despacha selección de país, región y lente", () => {
    const world = baseWorld();
    const onSelectCountry = vi.fn();
    const onSelectRegion = vi.fn();
    const onLensChange = vi.fn();
    render(
      <WorldMapGL
        world={world}
        playerCountryId="COL"
        activeLens="build"
        focusedCountryId="COL"
        onSelectCountry={onSelectCountry}
        onSelectRegion={onSelectRegion}
        onLensChange={onLensChange}
      />,
    );
    const root = screen.getByTestId("world-map-gl");
    expect(root).toHaveAttribute("data-active-lens", "build");

    fireEvent.click(screen.getByTestId("map-country-USA"));
    expect(onSelectCountry).toHaveBeenLastCalledWith("USA");
    expect(screen.getByTestId("map-country-USA")).toHaveAttribute("data-selected", "true");

    fireEvent.click(screen.getByTestId("region-marker-col_medellin"));
    expect(onSelectRegion).toHaveBeenLastCalledWith("col_medellin", "COL");
    expect(requireCountry(world, "COL").regions).toHaveLength(5);

    fireEvent.click(screen.getByTestId("map-lens-resources"));
    expect(onLensChange).toHaveBeenLastCalledWith("resources");
    expect(root).toHaveAttribute("data-active-lens", "resources");
    expect(screen.getByTestId("map-lens-resources")).toHaveAttribute("aria-pressed", "true");
  });

  it("en headless sin foco inicia en LOD overview y al acercarse a 3.2 muestra etiquetas regionales", () => {
    const world = baseWorld();
    render(<WorldMapGL world={world} playerCountryId="COL" activeLens="build" />);
    const root = screen.getByTestId("world-map-gl");
    expect(root).toHaveAttribute("data-renderer", "fallback");
    expect(root).toHaveAttribute("data-lod", "overview");
    expect(screen.queryByTestId("region-label-col_bogota")).not.toBeInTheDocument();
    expect(screen.getByTestId("region-compact-col_bogota")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("map-zoom-in"));
    expect(root).toHaveAttribute("data-lod", "detailed");
    expect(screen.getByTestId("world-map-gl-canvas")).toHaveAttribute("data-zoom", "3.5");
    expect(screen.getByTestId("region-label-col_bogota")).toBeInTheDocument();
  });

  it("decodifica todas las coordenadas de world_110m.topo.json dentro de rangos WGS84 reales", () => {
    const geojson = buildWorldGeoJson(RAW_WORLD_GEO_TOPO);
    expect(geojson.features.length).toBeGreaterThanOrEqual(170);

    const collectPoints = (coords: unknown, out: [number, number][]): void => {
      if (!Array.isArray(coords) || coords.length === 0) return;
      if (typeof coords[0] === "number" && typeof coords[1] === "number") {
        out.push([coords[0], coords[1]]);
        return;
      }
      for (const child of coords) collectPoints(child, out);
    };

    for (const feature of geojson.features) {
      const points: [number, number][] = [];
      collectPoints(feature.geometry.coordinates, points);
      expect(points.length).toBeGreaterThan(0);
      for (const [lon, lat] of points) {
        expect(lon).toBeGreaterThanOrEqual(-180.01);
        expect(lon).toBeLessThanOrEqual(180.01);
        expect(lat).toBeGreaterThanOrEqual(-90.01);
        expect(lat).toBeLessThanOrEqual(90.01);
      }
      // Ningún segmento de borde debe cruzar >180° en longitud (antimeridiano limpio).
      const polys =
        feature.geometry.type === "Polygon"
          ? [feature.geometry.coordinates as [number, number][][]]
          : (feature.geometry.coordinates as [number, number][][][]);
      for (const poly of polys) {
        for (const ring of poly) {
          for (let i = 1; i < ring.length; i += 1) {
            expect(Math.abs(ring[i]![0] - ring[i - 1]![0])).toBeLessThanOrEqual(180);
          }
        }
      }
    }

    const col = geojson.features.find((feature) => feature.properties["iso3"] === "COL");
    expect(col).toBeDefined();
    const colPoints: [number, number][] = [];
    collectPoints(col?.geometry.coordinates, colPoints);
    const colLons = colPoints.map(([lon]) => lon);
    const colLats = colPoints.map(([, lat]) => lat);
    expect(Math.min(...colLons)).toBeGreaterThan(-82);
    expect(Math.max(...colLons)).toBeLessThan(-65);
    expect(Math.min(...colLats)).toBeGreaterThan(-5);
    expect(Math.max(...colLats)).toBeLessThan(14);
  });
});
