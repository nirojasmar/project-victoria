/**
 * Mapa cartográfico offline (MapLibre WebGL + Natural Earth 110m) con
 * fallback interactivo SVG sin WebGL para jsdom/headless. Renderiza estado y
 * despacha selección; no recalcula lógica de simulación.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import type { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CountryId, WorldState } from "@victoria/engine";
import {
  buildGeodesicArcs,
  buildMapStyle,
  LENS_ACCENTS,
  MAP_LENSES,
  normalizeMapLens,
  resolveCountryFillColor,
  type MapGeoCollection,
  type MapLens,
  type MapLensInput,
} from "./mapStyle";
import {
  MAP_LOD_ZOOM_THRESHOLD,
  RegionMarkersLayer,
  type ViewportSize,
} from "./RegionMarkersLayer";
import {
  MAP_VIEWBOX_HEIGHT,
  MAP_VIEWBOX_WIDTH,
  PLAYABLE_GEO_COUNTRIES,
  RDM_GEO,
  countryToSvgPath,
  projectLonLat,
} from "./worldGeoData";

export const MAP_GL_MIN_ZOOM = 1;
export const MAP_GL_MAX_ZOOM = 8;
export const MAP_GL_INITIAL_ZOOM = 2;
export const MAP_GL_ZOOM_STEP = 1.5;

export interface MapClickEvent {
  features?: readonly { properties?: Record<string, unknown> | null }[];
  point?: unknown;
}

export interface MapAdapter {
  remove(): void;
  on?(type: string, listener: (event: unknown) => void): void;
  off?(type: string, listener: (event: unknown) => void): void;
  setStyle?(style: StyleSpecification): void;
  getZoom?(): number;
  flyTo?(options: { center?: [number, number]; zoom?: number; duration?: number }): void;
  resize?(): void;
  project?(lngLat: [number, number]): { x: number; y: number };
  queryRenderedFeatures?(
    point: unknown,
    options?: { layers?: readonly string[] },
  ): readonly { properties?: Record<string, unknown> | null }[];
}

export interface MapFactoryOptions {
  style: StyleSpecification;
  center: [number, number];
  zoom: number;
  attributionControl: false;
}

export type MapFactory = (container: HTMLElement, options: MapFactoryOptions) => MapAdapter;

export interface WorldMapGLProps {
  world: WorldState;
  playerCountryId: CountryId;
  activeLens?: MapLensInput;
  selectedCountryId?: CountryId | null;
  selectedRegionId?: string | null;
  focusedCountryId?: CountryId | null;
  onSelectCountry?: (countryId: CountryId) => void;
  onSelectRegion?: (regionId: string, countryId: CountryId) => void;
  onLensChange?: (lens: MapLens) => void;
  mapFactory?: MapFactory;
  /** Ocupa el 100 % del contenedor padre (cascarón HUD) en vez de mantener 2:1. */
  fillViewport?: boolean;
  /** Oculta la fila interna de lentes (la HUD usa BottomLensesBar). */
  hideLensControls?: boolean;
}

function hasWebGL(): boolean {
  if (typeof document === "undefined" || typeof navigator === "undefined") return false;
  if (/jsdom/i.test(navigator.userAgent)) return false;
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    return context !== null;
  } catch {
    return false;
  }
}

const FALLBACK_VIEWPORT: ViewportSize = {
  width: MAP_VIEWBOX_WIDTH,
  height: MAP_VIEWBOX_HEIGHT,
};

interface FallbackView {
  left: number;
  top: number;
  width: number;
  height: number;
}

function buildFallbackView(zoom: number, focusCountryId: CountryId): FallbackView {
  const viewWidth = MAP_VIEWBOX_WIDTH / zoom;
  const viewHeight = MAP_VIEWBOX_HEIGHT / zoom;
  const shape = PLAYABLE_GEO_COUNTRIES.find((candidate) => candidate.iso3 === focusCountryId);
  const center =
    shape === undefined
      ? { x: MAP_VIEWBOX_WIDTH / 2, y: MAP_VIEWBOX_HEIGHT / 2 }
      : projectLonLat(shape.centroid[0], shape.centroid[1]);
  const maxLeft = Math.max(0, MAP_VIEWBOX_WIDTH - viewWidth);
  const maxTop = Math.max(0, MAP_VIEWBOX_HEIGHT - viewHeight);
  return {
    left: Math.min(maxLeft, Math.max(0, center.x - viewWidth / 2)),
    top: Math.min(maxTop, Math.max(0, center.y - viewHeight / 2)),
    width: viewWidth,
    height: viewHeight,
  };
}

function geoLineToSvgPath(collection: MapGeoCollection): { id: string; kind: string; color: string; d: string }[] {
  const paths: { id: string; kind: string; color: string; d: string }[] = [];
  for (const feature of collection.features) {
    const coordinates = feature.geometry.coordinates;
    if (!Array.isArray(coordinates)) continue;
    const points: string[] = [];
    for (const point of coordinates) {
      if (!Array.isArray(point) || point.length < 2) continue;
      const lon = Number(point[0]);
      const lat = Number(point[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      const projected = projectLonLat(lon, lat);
      points.push(`${projected.x.toFixed(1)},${projected.y.toFixed(1)}`);
    }
    if (points.length < 2) continue;
    const rawId = feature.properties["id"];
    const rawKind = feature.properties["kind"];
    const rawColor = feature.properties["color"];
    paths.push({
      id: typeof rawId === "string" ? rawId : "arc",
      kind: typeof rawKind === "string" ? rawKind : "arc",
      color: typeof rawColor === "string" ? rawColor : "#fbbf24",
      d: `M${points.join("L")}`,
    });
  }
  return paths;
}

export function WorldMapGL({
  world,
  playerCountryId,
  activeLens,
  selectedCountryId = null,
  selectedRegionId = null,
  focusedCountryId = null,
  onSelectCountry,
  onSelectRegion,
  onLensChange,
  mapFactory,
  fillViewport = false,
  hideLensControls = false,
}: WorldMapGLProps) {
  const [lens, setLens] = useState<MapLens>(() => normalizeMapLens(activeLens));
  const [selectedCountry, setSelectedCountry] = useState<CountryId | null>(selectedCountryId);
  const [selectedRegion, setSelectedRegion] = useState<string | null>(selectedRegionId);
  const [zoom, setZoom] = useState<number>(MAP_GL_INITIAL_ZOOM);
  const [mapReady, setMapReady] = useState(false);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [, setMapTick] = useState(0);
  const [mapViewport, setMapViewport] = useState<ViewportSize>(FALLBACK_VIEWPORT);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapAdapter | null>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const onSelectCountryRef = useRef(onSelectCountry);
  onSelectCountryRef.current = onSelectCountry;
  const onSelectRegionRef = useRef(onSelectRegion);
  onSelectRegionRef.current = onSelectRegion;

  useEffect(() => {
    setLens(normalizeMapLens(activeLens));
  }, [activeLens]);

  useEffect(() => {
    setSelectedCountry(selectedCountryId);
  }, [selectedCountryId]);

  useEffect(() => {
    setSelectedRegion(selectedRegionId);
  }, [selectedRegionId]);

  const webglAvailable = useMemo(() => mapFactory !== undefined || hasWebGL(), [mapFactory]);
  const useFallback = !webglAvailable || mapUnavailable;
  const style = useMemo(
    () => buildMapStyle(world, lens, playerCountryId),
    [world, lens, playerCountryId],
  );
  const styleRef = useRef(style);
  styleRef.current = style;
  const worldRef = useRef(world);
  worldRef.current = world;

  const handleCountrySelect = (countryId: CountryId) => {
    setSelectedCountry(countryId);
    onSelectCountryRef.current?.(countryId);
  };
  const handleCountrySelectRef = useRef(handleCountrySelect);
  handleCountrySelectRef.current = handleCountrySelect;

  const handleRegionSelect = (regionId: string, countryId: CountryId) => {
    setSelectedRegion(regionId);
    onSelectRegionRef.current?.(regionId, countryId);
  };
  const handleRegionSelectRef = useRef(handleRegionSelect);
  handleRegionSelectRef.current = handleRegionSelect;

  const handleLensChange = (nextLens: MapLens) => {
    setLens(nextLens);
    onLensChange?.(nextLens);
  };

  const applyZoom = (nextZoom: number) => {
    const clamped = Math.min(MAP_GL_MAX_ZOOM, Math.max(MAP_GL_MIN_ZOOM, nextZoom));
    setZoom(clamped);
    const map = mapRef.current;
    if (map !== null) {
      map.flyTo?.({ zoom: clamped, duration: 0 });
      setMapTick((tick) => tick + 1);
    }
  };

  const handleZoomIn = () => applyZoom(zoomRef.current + MAP_GL_ZOOM_STEP);
  const handleZoomOut = () => applyZoom(zoomRef.current - MAP_GL_ZOOM_STEP);
  const handleZoomReset = () => applyZoom(MAP_GL_INITIAL_ZOOM);

  // Crea el mapa WebGL (o el adaptador inyectado en pruebas).
  useEffect(() => {
    if (!webglAvailable) return;
    const container = mapContainerRef.current;
    if (container === null) return;
    let cancelled = false;
    let created: MapAdapter | null = null;

    const measure = () => {
      const rect = container.getBoundingClientRect();
      setMapViewport({
        width: rect.width > 0 ? rect.width : FALLBACK_VIEWPORT.width,
        height: rect.height > 0 ? rect.height : FALLBACK_VIEWPORT.height,
      });
    };
    measure();

    const handleClick = (event: unknown) => {
      const mapEvent = event as MapClickEvent | null | undefined;
      let iso3: unknown;
      if (Array.isArray(mapEvent?.features) && mapEvent.features.length > 0) {
        iso3 = mapEvent.features[0]?.properties?.["iso3"];
      } else if (mapEvent?.point !== undefined && created !== null) {
        const features = created.queryRenderedFeatures?.(mapEvent.point, {
          layers: ["countries-fill"],
        });
        if (Array.isArray(features) && features.length > 0) {
          iso3 = features[0]?.properties?.["iso3"];
        }
      }
      if (typeof iso3 === "string" && iso3.length > 0) {
        handleCountrySelectRef.current(iso3);
      }
    };
    const handleViewChange = () => {
      const currentZoom = created?.getZoom?.();
      if (typeof currentZoom === "number" && Number.isFinite(currentZoom)) {
        setZoom(currentZoom);
      }
      setMapTick((tick) => tick + 1);
    };
    const attach = (map: MapAdapter) => {
      created = map;
      mapRef.current = map;
      setMapReady(true);
      map.on?.("click", handleClick);
      map.on?.("move", handleViewChange);
      map.on?.("zoom", handleViewChange);
      measure();
    };

    if (mapFactory !== undefined) {
      try {
        const map = mapFactory(container, {
          style: styleRef.current,
          center: [0, 20],
          zoom: zoomRef.current,
          attributionControl: false,
        });
        attach(map);
      } catch {
        setMapUnavailable(true);
      }
    } else {
      void import("maplibre-gl")
        .then((module) => {
          if (cancelled) return;
          const MapCtor = module.default.Map;
          const map = new MapCtor({
            container,
            style: styleRef.current,
            center: [0, 20],
            zoom: zoomRef.current,
            attributionControl: false,
          });
          attach(map as unknown as MapAdapter);
        })
        .catch(() => {
          if (!cancelled) setMapUnavailable(true);
        });
    }

    return () => {
      cancelled = true;
      if (created !== null) {
        created.off?.("click", handleClick);
        created.off?.("move", handleViewChange);
        created.off?.("zoom", handleViewChange);
        created.remove();
      }
      mapRef.current = null;
      setMapReady(false);
    };
  }, [webglAvailable, mapFactory]);

  useEffect(() => {
    if (!webglAvailable || !mapReady) return;
    mapRef.current?.setStyle?.(style);
    setMapTick((tick) => tick + 1);
  }, [style, webglAvailable, mapReady]);

  const accent = LENS_ACCENTS[lens];
  const focusCountryId = focusedCountryId ?? selectedCountry;
  const viewCountryId = focusCountryId ?? playerCountryId;
  const fallbackView = useMemo(
    () => buildFallbackView(zoom, viewCountryId),
    [zoom, viewCountryId],
  );
  const arcs = useMemo(() => buildGeodesicArcs(world, lens), [world, lens]);
  const arcPaths = useMemo(() => geoLineToSvgPath(arcs), [arcs]);
  const zoomLabel = Number.isInteger(zoom) ? String(zoom) : zoom.toFixed(1);
  const lod = zoom >= MAP_LOD_ZOOM_THRESHOLD || focusedCountryId !== null ? "detailed" : "overview";

  const fallbackProject = (lon: number, lat: number): { x: number; y: number } => {
    const worldPoint = projectLonLat(lon, lat);
    return {
      x: (worldPoint.x - fallbackView.left) * zoom,
      y: (worldPoint.y - fallbackView.top) * zoom,
    };
  };
  const mapProject = (lon: number, lat: number): { x: number; y: number } => {
    const map = mapRef.current;
    if (map?.project !== undefined) {
      try {
        const point = map.project([lon, lat]);
        return { x: point.x, y: point.y };
      } catch {
        // Fall through to the local equirectangular projection.
      }
    }
    return { x: ((lon + 180) / 360) * mapViewport.width, y: ((90 - lat) / 180) * mapViewport.height };
  };

  const viewBox = `${fallbackView.left.toFixed(2)} ${fallbackView.top.toFixed(2)} ${fallbackView.width.toFixed(2)} ${fallbackView.height.toFixed(2)}`;

  const handleCountryKeyDown = (
    event: ReactKeyboardEvent<SVGPathElement>,
    iso3: string,
  ) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      handleCountrySelect(iso3);
    }
  };

  return (
    <div
      data-testid="world-map-gl"
      data-active-lens={lens}
      data-renderer={useFallback ? "fallback" : "maplibre"}
      data-lod={lod}
      className={fillViewport ? "relative flex h-full w-full flex-col" : "relative flex w-full flex-col gap-2"}
    >
      <div
        className={
          hideLensControls
            ? "hidden"
            : "flex flex-wrap items-center justify-between gap-2"
        }
      >
        <div
          role="group"
          aria-label="Lentes cartográficas"
          className="flex flex-wrap items-center gap-1.5"
        >
          {MAP_LENSES.map((option) => {
            const active = option.id === lens;
            return (
              <button
                key={option.id}
                type="button"
                data-testid={`map-lens-${option.id}`}
                aria-pressed={active}
                onClick={() => handleLensChange(option.id)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "border-sky-400/70 bg-sky-500/15 text-sky-100"
                    : "border-slate-700 bg-slate-900/80 text-slate-300 hover:border-slate-500 hover:text-slate-100"
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Controles de zoom">
          <button
            type="button"
            data-testid="map-zoom-out"
            aria-label="Alejar"
            disabled={zoom <= MAP_GL_MIN_ZOOM}
            onClick={handleZoomOut}
            className="h-7 w-7 rounded-md border border-slate-700 bg-slate-900/80 text-sm font-semibold text-slate-200 transition-colors hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            −
          </button>
          <button
            type="button"
            data-testid="map-zoom-in"
            aria-label="Acercar"
            disabled={zoom >= MAP_GL_MAX_ZOOM}
            onClick={handleZoomIn}
            className="h-7 w-7 rounded-md border border-slate-700 bg-slate-900/80 text-sm font-semibold text-slate-200 transition-colors hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            +
          </button>
          <button
            type="button"
            data-testid="map-zoom-reset"
            aria-label="Restablecer zoom"
            onClick={handleZoomReset}
            className="h-7 rounded-md border border-slate-700 bg-slate-900/80 px-2 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-500"
          >
            Restablecer
          </button>
        </div>
      </div>

      <div
        data-testid="world-map-gl-canvas"
        data-zoom={zoomLabel}
        className={
          fillViewport
            ? "relative min-h-0 flex-1 overflow-hidden bg-[#060e1b]"
            : "relative w-full overflow-hidden rounded-xl border border-slate-800 bg-[#060e1b]"
        }
        style={fillViewport ? undefined : { aspectRatio: "2 / 1" }}
      >
        {useFallback ? (
          <>
            <svg
              data-testid="world-map-gl-svg"
              viewBox={viewBox}
              preserveAspectRatio="xMidYMid meet"
              role="img"
              aria-label="Mapa cartográfico mundial offline"
              className="h-full w-full select-none"
            >
              <rect
                x={0}
                y={0}
                width={MAP_VIEWBOX_WIDTH}
                height={MAP_VIEWBOX_HEIGHT}
                fill="#060e1b"
              />
              <g aria-hidden="true" stroke="#162a3f" strokeWidth={0.5} fill="none">
                {[-150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150].map((lon) => {
                  const top = projectLonLat(lon, 90);
                  const bottom = projectLonLat(lon, -90);
                  return (
                    <line
                      key={`lon-${lon}`}
                      x1={top.x}
                      y1={top.y}
                      x2={bottom.x}
                      y2={bottom.y}
                    />
                  );
                })}
                {[-60, -30, 0, 30, 60].map((lat) => {
                  const left = projectLonLat(-180, lat);
                  const right = projectLonLat(180, lat);
                  return (
                    <line
                      key={`lat-${lat}`}
                      x1={left.x}
                      y1={left.y}
                      x2={right.x}
                      y2={right.y}
                    />
                  );
                })}
              </g>
              <path
                data-testid="map-country-RDM"
                d={countryToSvgPath(RDM_GEO)}
                fill="#1a2436"
                stroke="#64748b"
                strokeWidth={0.6}
                pointerEvents="none"
                aria-hidden="true"
              />
              {PLAYABLE_GEO_COUNTRIES.map((shape) => {
                const country = world.countries[shape.iso3];
                const name = country?.name ?? shape.name;
                const playable = true;
                const player = shape.iso3 === playerCountryId;
                const selected = shape.iso3 === selectedCountry;
                const fill = playable
                  ? resolveCountryFillColor(world, lens, shape.iso3)
                  : "#1a2436";
                return (
                  <path
                    key={shape.iso3}
                    data-testid={`map-country-${shape.iso3}`}
                    data-player={player}
                    data-selected={selected}
                    data-lens={lens}
                    d={countryToSvgPath(shape)}
                    fill={fill}
                    fillOpacity={0.92}
                    stroke={selected || player ? "#fde047" : accent}
                    strokeWidth={selected || player ? 2.4 : 1.2}
                    role="button"
                    tabIndex={0}
                    aria-label={name}
                    className="cursor-pointer outline-none"
                    onClick={() => handleCountrySelect(shape.iso3)}
                    onKeyDown={(event) => handleCountryKeyDown(event, shape.iso3)}
                  />
                );
              })}
              {arcPaths.map((arc, index) => (
                <path
                  key={`${arc.kind}-${arc.id}-${index}`}
                  data-testid={`map-arc-${arc.id}`}
                  data-arc-kind={arc.kind}
                  d={arc.d}
                  fill="none"
                  stroke={arc.color}
                  strokeWidth={2}
                  strokeOpacity={0.88}
                  strokeLinecap="round"
                  pointerEvents="none"
                />
              ))}
            </svg>
            <RegionMarkersLayer
              world={world}
              zoom={zoom}
              focusedCountryId={focusedCountryId}
              selectedCountryId={selectedCountry}
              selectedRegionId={selectedRegion}
              playerCountryId={playerCountryId}
              viewport={FALLBACK_VIEWPORT}
              project={fallbackProject}
              onSelectRegion={handleRegionSelect}
            />
          </>
        ) : (
          <>
            <div ref={mapContainerRef} className="absolute inset-0 h-full w-full" />
            {mapReady ? (
              <RegionMarkersLayer
                world={world}
                zoom={zoom}
                focusedCountryId={focusedCountryId}
                selectedCountryId={selectedCountry}
                selectedRegionId={selectedRegion}
                playerCountryId={playerCountryId}
                viewport={mapViewport}
                project={mapProject}
                onSelectRegion={handleRegionSelect}
              />
            ) : null}
          </>
        )}

        <div
          className={`pointer-events-none absolute flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/85 px-2.5 py-1.5 text-[10px] text-slate-300 ${
            fillViewport ? "bottom-3 left-16" : "bottom-2 left-2"
          }`}
        >
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{ backgroundColor: accent }}
          />
          <span data-testid="map-lens-legend">
            {MAP_LENSES.find((option) => option.id === lens)?.label ?? lens}
          </span>
        </div>
      </div>
    </div>
  );
}
