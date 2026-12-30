/**
 * Estilo cartográfico offline (Natural Earth 110m + fuentes GeoJSON en memoria)
 * y arcos geodésicos estratégicos. Sin URLs remotas ni lógica de simulación.
 */
import type {
  GeoJSONSourceSpecification,
  LayerSpecification,
  StyleSpecification,
} from "maplibre-gl";
import { feature } from "topojson-client";
import type { WorldState } from "@victoria/engine";
import { RAW_WORLD_GEO_TOPO } from "@victoria/data";
import { PLAYABLE_GEO_COUNTRIES } from "./worldGeoData";

export type MapLens = "build" | "order_dev" | "resources" | "diplomacy_cyber";

export type MapLensInput =
  | MapLens
  | "political"
  | "private_development"
  | "regional_order"
  | "megaprojects"
  | "development"
  | "order"
  | "cyber"
  | "diplomacy";

export interface MapLensOption {
  id: MapLens;
  label: string;
  accent: string;
}

export const MAP_LENSES: readonly MapLensOption[] = [
  { id: "build", label: "Construcción", accent: "#38bdf8" },
  { id: "order_dev", label: "Orden y Desarrollo", accent: "#34d399" },
  { id: "resources", label: "Recursos Estratégicos", accent: "#fbbf24" },
  { id: "diplomacy_cyber", label: "Diplomacia y Ciber", accent: "#c084fc" },
];

export const LENS_ACCENTS: Record<MapLens, string> = {
  build: "#38bdf8",
  order_dev: "#34d399",
  resources: "#fbbf24",
  diplomacy_cyber: "#c084fc",
};

const PLAYABLE_ISO3: readonly string[] = [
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
];

const PLAYABLE_SET = new Set(PLAYABLE_ISO3);
const LAND_FILL = "#1a2436";
const OCEAN_FILL = "#060e1b";
const BORDER_COLOR = "#64748b";
const GRATICULE_COLOR = "#1e3348";

const CENTROID_BY_ISO: Record<string, readonly [number, number]> = Object.fromEntries(
  PLAYABLE_GEO_COUNTRIES.map((shape) => [shape.iso3, shape.centroid]),
);

const LENS_ALIASES: Record<string, MapLens> = {
  build: "build",
  political: "build",
  private_development: "build",
  megaprojects: "build",
  development: "build",
  order_dev: "order_dev",
  regional_order: "order_dev",
  order: "order_dev",
  resources: "resources",
  diplomacy_cyber: "diplomacy_cyber",
  cyber: "diplomacy_cyber",
  diplomacy: "diplomacy_cyber",
};

/** Normaliza lentes nuevos y alias legibles/legacy a una de las 4 lentes activas. */
export function normalizeMapLens(lens: MapLensInput | string | null | undefined): MapLens {
  if (typeof lens !== "string") return "build";
  return LENS_ALIASES[lens.trim().toLowerCase()] ?? "build";
}

export interface MapGeoFeature {
  type: "Feature";
  id?: string;
  properties: Record<string, unknown>;
  geometry: {
    type: string;
    coordinates: unknown;
  };
}

export interface MapGeoCollection {
  type: "FeatureCollection";
  features: MapGeoFeature[];
}

interface RawTopoFeature {
  type?: unknown;
  properties?: Record<string, unknown> | null;
  geometry?: { type?: unknown; coordinates?: unknown } | null;
}

export function isPlayableCountry(iso3: string): boolean {
  return PLAYABLE_SET.has(iso3);
}

interface CountryMetric {
  privateDevelopment: number | null;
  regionalOrder: number | null;
  activeProjects: number;
}

function countryMetric(world: WorldState | undefined, iso3: string): CountryMetric {
  const regions = world?.countries[iso3]?.regions ?? [];
  if (regions.length === 0) {
    return { privateDevelopment: null, regionalOrder: null, activeProjects: 0 };
  }
  let privateSum = 0;
  let orderSum = 0;
  let activeProjects = 0;
  for (const region of regions) {
    privateSum += region.privateDevelopment;
    orderSum += region.regionalOrder;
    for (const project of region.megaprojects) {
      if (project.phase !== "completed") activeProjects += 1;
    }
  }
  return {
    privateDevelopment: privateSum / regions.length,
    regionalOrder: orderSum / regions.length,
    activeProjects,
  };
}

function hasActiveResourceLink(world: WorldState | undefined, iso3: string): boolean {
  const agreements = world?.strategicResources?.agreements ?? [];
  return agreements.some(
    (agreement) =>
      agreement.status === "active" &&
      (agreement.supplierId === iso3 || agreement.buyerId === iso3),
  );
}

function hasActiveCyberLink(world: WorldState | undefined, iso3: string): boolean {
  const byCountry = world?.cyber?.byCountry;
  if (byCountry === undefined) return false;
  for (const country of Object.values(byCountry)) {
    for (const operation of country.activeOperations) {
      if (
        operation.status === "active" &&
        (operation.attackerId === iso3 || operation.targetCountryId === iso3)
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Color de relleno de un país según la lente activa; los 12 jugables destacan. */
export function resolveCountryFillColor(
  world: WorldState | undefined,
  lens: MapLens,
  iso3: string,
): string {
  if (!isPlayableCountry(iso3)) return LAND_FILL;
  const metric = countryMetric(world, iso3);
  switch (lens) {
    case "build":
      if (metric.privateDevelopment === null) return "#0c4a6e";
      if (metric.privateDevelopment < 34) return "#0c4a6e";
      if (metric.privateDevelopment < 67) return "#0369a1";
      return "#0ea5e9";
    case "order_dev":
      if (metric.regionalOrder === null) return "#334155";
      if (metric.regionalOrder < 45) return "#7f1d1d";
      if (metric.regionalOrder < 70) return "#b45309";
      return "#059669";
    case "resources":
      return hasActiveResourceLink(world, iso3) ? "#f59e0b" : "#78350f";
    case "diplomacy_cyber":
      return hasActiveCyberLink(world, iso3) ? "#c084fc" : "#4c1d95";
  }
}

type Position2D = [number, number];
type Ring2D = Position2D[];
type PolygonCoords = Ring2D[];

const MAX_MERCATOR_LAT = 85.05;

function clampMercatorLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

function crossingLatitude(a: Position2D, b: Position2D): number {
  const lonA = a[0];
  const lonB = b[0] + (lonA > 0 && b[0] < 0 ? 360 : lonA < 0 && b[0] > 0 ? -360 : 0);
  const target = lonA >= 0 ? 180 : -180;
  const span = lonB - lonA;
  if (Math.abs(span) < 1e-9) return clampMercatorLat((a[1] + b[1]) / 2);
  const t = Math.max(0, Math.min(1, (target - lonA) / span));
  return clampMercatorLat(a[1] + t * (b[1] - a[1]));
}

function ensureClosedRing(ring: Ring2D): Ring2D {
  if (ring.length < 3) return ring;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) {
    return [...ring, [first[0], first[1]]];
  }
  return ring;
}

/**
 * Divide anillos que cruzan el antimeridiano (±180°):
 * - Cruce impar (anillo polar como Antártida): cierra por el paralelo polar en pasos ≤ 90°.
 * - Cruce par (Rusia/Chukotka, Wrangel, Fiyi): separa en polígonos cerrados a cada lado de ±180°.
 */
function splitAntimeridianRing(rawRing: Ring2D): Ring2D[] {
  if (rawRing.length < 4) return [rawRing];
  const ring: Ring2D = rawRing.map(([lon, lat]) => [lon, clampMercatorLat(lat)]);
  const crossings: number[] = [];
  for (let i = 1; i < ring.length; i += 1) {
    if (Math.abs(ring[i]![0] - ring[i - 1]![0]) > 180) {
      crossings.push(i);
    }
  }
  if (crossings.length === 0) return [ring];

  // Caso polar (ej. Antártida): 1 cruce de +180 a -180 (o viceversa).
  if (crossings.length % 2 === 1) {
    const out: Ring2D = [ring[0]!];
    for (let i = 1; i < ring.length; i += 1) {
      const prev = ring[i - 1]!;
      const curr = ring[i]!;
      if (Math.abs(curr[0] - prev[0]) > 180) {
        const poleLat = prev[1] < 0 ? -MAX_MERCATOR_LAT : MAX_MERCATOR_LAT;
        const startLon = prev[0] >= 0 ? 180 : -180;
        const endLon = -startLon;
        const step = endLon > startLon ? 90 : -90;
        out.push([startLon, poleLat]);
        for (let lon = startLon + step; lon !== endLon; lon += step) {
          out.push([lon, poleLat]);
        }
        out.push([endLon, poleLat]);
      }
      out.push(curr);
    }
    return [ensureClosedRing(out)];
  }

  // Caso estándar de 2+ cruces: agrupar segmentos por hemisferio (este >= 0, oeste < 0)
  // cerrando cada pieza sobre el meridiano ±180°.
  const eastPieces: Ring2D[] = [];
  const westPieces: Ring2D[] = [];
  let current: Ring2D = [ring[0]!];
  let currentSide: "east" | "west" = ring[0]![0] >= 0 ? "east" : "west";

  for (let i = 1; i < ring.length; i += 1) {
    const prev = ring[i - 1]!;
    const curr = ring[i]!;
    if (Math.abs(curr[0] - prev[0]) > 180) {
      const latCross = crossingLatitude(prev, curr);
      const exitLon = currentSide === "east" ? 180 : -180;
      const enterLon = -exitLon;
      current.push([exitLon, latCross]);
      (currentSide === "east" ? eastPieces : westPieces).push(current);
      currentSide = currentSide === "east" ? "west" : "east";
      current = [[enterLon, latCross], curr];
    } else {
      current.push(curr);
    }
  }
  (currentSide === "east" ? eastPieces : westPieces).push(current);

  const stitchPieces = (pieces: Ring2D[]): Ring2D[] => {
    if (pieces.length === 0) return [];
    if (pieces.length === 1) {
      const only = ensureClosedRing(pieces[0]!);
      return only.length >= 4 ? [only] : [];
    }
    // El primer y último tramo pertenecen al mismo anillo original cuando
    // el anillo empezó y terminó en el mismo hemisferio.
    const merged: Ring2D = [...pieces[pieces.length - 1]!, ...pieces[0]!.slice(1)];
    const result: Ring2D[] = [];
    const closedMerged = ensureClosedRing(merged);
    if (closedMerged.length >= 4) result.push(closedMerged);
    for (let k = 1; k < pieces.length - 1; k += 1) {
      const closed = ensureClosedRing(pieces[k]!);
      if (closed.length >= 4) result.push(closed);
    }
    return result;
  };

  return [...stitchPieces(eastPieces), ...stitchPieces(westPieces)];
}

function sanitizeAntimeridianGeometry(geometry: {
  type: string;
  coordinates: unknown;
}): { type: string; coordinates: unknown } {
  if (geometry.type === "Polygon") {
    const poly = geometry.coordinates as PolygonCoords;
    const outer = poly[0];
    if (!outer) return geometry;
    const splitOuter = splitAntimeridianRing(outer);
    if (splitOuter.length === 1) {
      return { type: "Polygon", coordinates: [splitOuter[0]!, ...poly.slice(1)] };
    }
    return {
      type: "MultiPolygon",
      coordinates: splitOuter.map((ring) => [ring]),
    };
  }
  if (geometry.type === "MultiPolygon") {
    const multi = geometry.coordinates as PolygonCoords[];
    const out: PolygonCoords[] = [];
    for (const poly of multi) {
      const outer = poly[0];
      if (!outer) continue;
      const splitOuter = splitAntimeridianRing(outer);
      if (splitOuter.length === 1) {
        out.push([splitOuter[0]!, ...poly.slice(1)]);
      } else {
        for (const ring of splitOuter) out.push([ring]);
      }
    }
    return { type: "MultiPolygon", coordinates: out };
  }
  return geometry;
}

/**
 * Convierte el TopoJSON Natural Earth 110m en GeoJSON de países con `iso3`,
 * `name`, `playable` y color de relleno para la lente activa.
 */
export function buildWorldGeoJson(
  topo: unknown = RAW_WORLD_GEO_TOPO,
  world?: WorldState,
  lensInput: MapLensInput = "build",
): MapGeoCollection {
  const topology = topo as { objects?: { countries?: unknown } };
  const countries = topology?.objects?.countries;
  const lens = normalizeMapLens(lensInput);
  if (countries === undefined) return { type: "FeatureCollection", features: [] };
  const converted = feature(
    topo as Parameters<typeof feature>[0],
    countries as Parameters<typeof feature>[1],
  );
  const collection =
    converted !== null &&
    typeof converted === "object" &&
    "type" in converted &&
    converted.type === "FeatureCollection"
      ? converted
      : { type: "FeatureCollection", features: [converted] };

  const rawFeatures = ((collection as unknown as { features?: RawTopoFeature[] }).features ??
    []) as RawTopoFeature[];
  const features: MapGeoFeature[] = [];
  for (const raw of rawFeatures) {
    const geometry = raw.geometry;
    if (
      geometry === null ||
      geometry === undefined ||
      typeof geometry.type !== "string" ||
      geometry.coordinates === undefined
    ) {
      continue;
    }
    const props = raw.properties ?? {};
    const rawIso = props["iso3"];
    const rawName = props["name"];
    const iso3 =
      typeof rawIso === "string" && rawIso.trim().length > 0
        ? rawIso.trim().toUpperCase()
        : `X${features.length}`;
    const name =
      typeof rawName === "string" && rawName.trim().length > 0 ? rawName : iso3;
    const playable = isPlayableCountry(iso3);
    const sanitized = sanitizeAntimeridianGeometry({
      type: geometry.type,
      coordinates: geometry.coordinates,
    });
    features.push({
      type: "Feature",
      id: iso3,
      properties: {
        iso3,
        name,
        playable,
        fillColor: resolveCountryFillColor(world, lens, iso3),
      },
      geometry: sanitized,
    });
  }
  return { type: "FeatureCollection", features };
}

function graticuleCollection(): MapGeoCollection {
  const features: MapGeoFeature[] = [];
  for (let lon = -180; lon <= 180; lon += 30) {
    const coordinates: [number, number][] = [];
    for (let lat = -80; lat <= 80; lat += 10) coordinates.push([lon, lat]);
    features.push({
      type: "Feature",
      properties: { kind: "meridian" },
      geometry: { type: "LineString", coordinates },
    });
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const coordinates: [number, number][] = [];
    for (let lon = -180; lon <= 180; lon += 10) coordinates.push([lon, lat]);
    features.push({
      type: "Feature",
      properties: { kind: "parallel" },
      geometry: { type: "LineString", coordinates },
    });
  }
  return { type: "FeatureCollection", features };
}

function bathymetryCollection(): MapGeoCollection {
  const bands: readonly { from: number; to: number; color: string }[] = [
    { from: -80, to: -55, color: "#081a2c" },
    { from: -55, to: -25, color: "#0a1f34" },
    { from: -25, to: 25, color: "#0b2239" },
    { from: 25, to: 55, color: "#0a1f34" },
    { from: 55, to: 80, color: "#081a2c" },
  ];
  return {
    type: "FeatureCollection",
    features: bands.map((band) => ({
      type: "Feature",
      properties: { fillColor: band.color },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [-180, band.from],
            [180, band.from],
            [180, band.to],
            [-180, band.to],
            [-180, band.from],
          ],
        ],
      },
    })),
  };
}

function countryCentroid(world: WorldState | undefined, iso3: string): [number, number] {
  const regions = world?.countries[iso3]?.regions ?? [];
  if (regions.length > 0) {
    const capital = regions.find((region) => region.isCapital);
    if (capital !== undefined) return [capital.coordinates[0], capital.coordinates[1]];
    let lon = 0;
    let lat = 0;
    for (const region of regions) {
      lon += region.coordinates[0];
      lat += region.coordinates[1];
    }
    return [lon / regions.length, lat / regions.length];
  }
  const fallback = CENTROID_BY_ISO[iso3];
  return fallback === undefined ? [0, 0] : [fallback[0], fallback[1]];
}

const ARC_STEPS = 24;

function slerpGreatCircle(
  from: readonly [number, number],
  to: readonly [number, number],
): [number, number][] {
  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const lon1 = from[0] * toRad;
  const lat1 = from[1] * toRad;
  const lon2 = to[0] * toRad;
  const lat2 = to[1] * toRad;
  const v1 = [
    Math.cos(lat1) * Math.cos(lon1),
    Math.cos(lat1) * Math.sin(lon1),
    Math.sin(lat1),
  ];
  const v2 = [
    Math.cos(lat2) * Math.cos(lon2),
    Math.cos(lat2) * Math.sin(lon2),
    Math.sin(lat2),
  ];
  const dot = Math.max(-1, Math.min(1, v1[0]! * v2[0]! + v1[1]! * v2[1]! + v1[2]! * v2[2]!));
  const omega = Math.acos(dot);
  const points: [number, number][] = [];
  let previousLon = from[0];
  for (let step = 0; step <= ARC_STEPS; step += 1) {
    if (step === 0) {
      points.push([from[0], from[1]]);
      continue;
    }
    if (step === ARC_STEPS || omega < 1e-6) {
      let lon = to[0];
      while (lon - previousLon > 180) lon -= 360;
      while (lon - previousLon < -180) lon += 360;
      points.push([lon, to[1]]);
      previousLon = lon;
      continue;
    }
    const t = step / ARC_STEPS;
    const a = Math.sin((1 - t) * omega) / Math.sin(omega);
    const b = Math.sin(t * omega) / Math.sin(omega);
    const x = a * v1[0]! + b * v2[0]!;
    const y = a * v1[1]! + b * v2[1]!;
    const z = a * v1[2]! + b * v2[2]!;
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * toDeg;
    let lon = Math.atan2(y, x) * toDeg;
    while (lon - previousLon > 180) lon -= 360;
    while (lon - previousLon < -180) lon += 360;
    points.push([lon, lat]);
    previousLon = lon;
  }
  return points;
}

function activeCyberOperations(world: WorldState): {
  id: string;
  attackerId: string;
  targetCountryId: string;
  color: string;
}[] {
  const byCountry = world.cyber?.byCountry;
  if (byCountry === undefined) return [];
  const seen = new Set<string>();
  const result: {
    id: string;
    attackerId: string;
    targetCountryId: string;
    color: string;
  }[] = [];
  const countryIds = Object.keys(byCountry).sort((a, b) => a.localeCompare(b));
  for (const countryId of countryIds) {
    const country = byCountry[countryId];
    if (country === undefined) continue;
    const operations = [...country.activeOperations].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    for (const operation of operations) {
      if (operation.status !== "active") continue;
      if (seen.has(operation.id)) continue;
      if (operation.attackerId === operation.targetCountryId) continue;
      seen.add(operation.id);
      result.push({
        id: operation.id,
        attackerId: operation.attackerId,
        targetCountryId: operation.targetCountryId,
        color: "#c084fc",
      });
    }
  }
  return result;
}

/**
 * Genera arcos geodésicos locales para la lente activa:
 * acuerdos de recursos estratégicos activos (resources) y operaciones
 * cibernéticas activas (diplomacy_cyber). En el resto de lentes no hay arcos.
 */
export function buildGeodesicArcs(
  world: WorldState,
  lensInput: MapLensInput,
): MapGeoCollection {
  const lens = normalizeMapLens(lensInput);
  const features: MapGeoFeature[] = [];
  if (lens === "resources") {
    const agreements = world.strategicResources?.agreements ?? [];
    const active = [...agreements]
      .filter((agreement) => agreement.status === "active")
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const agreement of active) {
      const from = countryCentroid(world, agreement.supplierId);
      const to = countryCentroid(world, agreement.buyerId);
      features.push({
        type: "Feature",
        id: agreement.id,
        properties: {
          id: agreement.id,
          kind: "resource",
          resourceId: agreement.resourceId,
          from: agreement.supplierId,
          to: agreement.buyerId,
          color: "#fbbf24",
        },
        geometry: { type: "LineString", coordinates: slerpGreatCircle(from, to) },
      });
    }
  } else if (lens === "diplomacy_cyber") {
    for (const operation of activeCyberOperations(world)) {
      const from = countryCentroid(world, operation.attackerId);
      const to = countryCentroid(world, operation.targetCountryId);
      features.push({
        type: "Feature",
        id: operation.id,
        properties: {
          id: operation.id,
          kind: "cyber",
          from: operation.attackerId,
          to: operation.targetCountryId,
          color: operation.color,
        },
        geometry: { type: "LineString", coordinates: slerpGreatCircle(from, to) },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

function toGeoJsonData(value: unknown): GeoJSONSourceSpecification["data"] {
  return value as GeoJSONSourceSpecification["data"];
}

function endpointCollection(arcs: MapGeoCollection): MapGeoCollection {
  const features: MapGeoFeature[] = [];
  for (const arc of arcs.features) {
    const coordinates = arc.geometry.coordinates as [number, number][];
    const first = coordinates[0];
    const last = coordinates[coordinates.length - 1];
    if (first === undefined || last === undefined) continue;
    const color = typeof arc.properties["color"] === "string" ? arc.properties["color"] : "#fbbf24";
    features.push({
      type: "Feature",
      properties: { color, kind: arc.properties["kind"] },
      geometry: { type: "Point", coordinates: first },
    });
    features.push({
      type: "Feature",
      properties: { color, kind: arc.properties["kind"] },
      geometry: { type: "Point", coordinates: last },
    });
  }
  return { type: "FeatureCollection", features };
}

function playableNodeCollection(world: WorldState | undefined): MapGeoCollection {
  const features: MapGeoFeature[] = PLAYABLE_ISO3.map((iso3) => ({
    type: "Feature",
    properties: { iso3 },
    geometry: { type: "Point", coordinates: countryCentroid(world, iso3) },
  }));
  return { type: "FeatureCollection", features };
}

/**
 * Construye el StyleSpecification 100% offline de MapLibre. Solo capas
 * `background`, `fill`, `line` y `circle`, con fuentes GeoJSON en memoria y
 * sin glyphs, sprites ni URLs externas.
 */
export function buildMapStyle(
  world: WorldState,
  activeLens: MapLensInput,
  playerCountryId?: string,
): StyleSpecification {
  const lens = normalizeMapLens(activeLens);
  const accent = LENS_ACCENTS[lens];
  const countries = buildWorldGeoJson(RAW_WORLD_GEO_TOPO, world, lens);
  const arcs = buildGeodesicArcs(world, lens);
  const nodes = endpointCollection(arcs);
  const centroids = playableNodeCollection(world);
  const playerId = playerCountryId ?? "COL";

  const layers: LayerSpecification[] = [
    {
      id: "ocean-background",
      type: "background",
      paint: { "background-color": OCEAN_FILL },
    },
    {
      id: "ocean-bathymetry",
      type: "fill",
      source: "bathymetry",
      paint: {
        "fill-color": ["get", "fillColor"],
        "fill-opacity": 0.55,
      },
    },
    {
      id: "ocean-graticule",
      type: "line",
      source: "graticule",
      paint: {
        "line-color": GRATICULE_COLOR,
        "line-width": 0.5,
        "line-opacity": 0.45,
      },
    },
    {
      id: "countries-fill",
      type: "fill",
      source: "countries",
      paint: {
        "fill-color": ["get", "fillColor"],
        "fill-opacity": [
          "case",
          ["==", ["get", "playable"], true],
          0.92,
          0.82,
        ],
      },
    },
    {
      id: "countries-outline",
      type: "line",
      source: "countries",
      paint: {
        "line-color": BORDER_COLOR,
        "line-width": 0.55,
        "line-opacity": 0.7,
      },
    },
    {
      id: "playable-outline",
      type: "line",
      source: "countries",
      filter: ["==", ["get", "playable"], true],
      paint: {
        "line-color": accent,
        "line-width": 1.25,
        "line-opacity": 0.95,
      },
    },
    {
      id: "player-outline",
      type: "line",
      source: "countries",
      filter: ["==", ["get", "iso3"], playerId],
      paint: {
        "line-color": "#fde047",
        "line-width": 2.1,
        "line-opacity": 1,
      },
    },
    {
      id: "strategic-arcs",
      type: "line",
      source: "strategic-arcs",
      filter: ["==", ["get", "kind"], "resource"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": 1.8,
        "line-opacity": 0.88,
      },
    },
    {
      id: "cyber-arcs",
      type: "line",
      source: "strategic-arcs",
      filter: ["==", ["get", "kind"], "cyber"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": 1.8,
        "line-opacity": 0.88,
      },
    },
    {
      id: "arc-endpoints",
      type: "circle",
      source: "arc-nodes",
      paint: {
        "circle-color": ["get", "color"],
        "circle-radius": 3,
        "circle-stroke-color": "#020617",
        "circle-stroke-width": 1,
      },
    },
    {
      id: "playable-centroids",
      type: "circle",
      source: "country-centroids",
      paint: {
        "circle-color": accent,
        "circle-radius": 2.2,
        "circle-opacity": 0.9,
        "circle-stroke-color": "#020617",
        "circle-stroke-width": 0.8,
      },
    },
  ];

  return {
    version: 8,
    name: `neoworld-offline-${lens}`,
    sources: {
      countries: {
        type: "geojson",
        data: toGeoJsonData(countries),
      },
      graticule: {
        type: "geojson",
        data: toGeoJsonData(graticuleCollection()),
      },
      bathymetry: {
        type: "geojson",
        data: toGeoJsonData(bathymetryCollection()),
      },
      "strategic-arcs": {
        type: "geojson",
        data: toGeoJsonData(arcs),
      },
      "arc-nodes": {
        type: "geojson",
        data: toGeoJsonData(nodes),
      },
      "country-centroids": {
        type: "geojson",
        data: toGeoJsonData(centroids),
      },
    },
    layers,
  };
}
