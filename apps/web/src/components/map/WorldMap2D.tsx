import { useEffect, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import {
  getBilateralValue,
  type CountryId,
  type CountryRuntimeState,
  type RegionRuntimeState,
  type WorldState,
} from "@victoria/engine";
import { getCountryProfile } from "../../lib/countryCatalog";
import { formatBillionsUsd, formatIndex } from "../../lib/formatters";
import { getCountryFlag } from "../../lib/icons";
import {
  MapLayerLegend,
  MapLayerToggle,
  REGIME_COLORS,
  REGIME_LABELS,
  type MapLayerId,
} from "./MapLayerToggle";
import {
  MAP_VIEWBOX_HEIGHT,
  MAP_VIEWBOX_WIDTH,
  PLAYABLE_GEO_COUNTRIES,
  RDM_GEO,
  countryToSvgPath,
  projectLonLat,
  type GeoCountryShape,
} from "./worldGeoData";

export interface WorldMap2DProps {
  world: WorldState;
  playerCountryId: CountryId;
  selectedRegionId?: string | null;
  selectedCountryId?: CountryId | null;
  activeLayer?: MapLayerId;
  onLayerChange?: (layer: MapLayerId) => void;
  onSelectRegion?: (regionId: string, countryId: CountryId) => void;
  onSelectCountry?: (countryId: CountryId) => void;
}

type RegimeKey = "democracy" | "hybrid" | "autocracy";

const ZOOM_MIN = 1;
const ZOOM_MAX = 30;
const ZOOM_BUTTON_STEP = 2;
const ZOOM_WHEEL_STEP = 1.5;
const PROGRESS_RADIUS = 11;
const PROGRESS_CIRCUMFERENCE = 2 * Math.PI * PROGRESS_RADIUS;
/** Los pines conservan un tamaño legible en pantalla mientras el mapa amplía. */
const PIN_CONTENT_SCALE = 1.8;

interface MapView {
  zoom: number;
  cx: number;
  cy: number;
}

const DEFAULT_VIEW: MapView = {
  zoom: ZOOM_MIN,
  cx: MAP_VIEWBOX_WIDTH / 2,
  cy: MAP_VIEWBOX_HEIGHT / 2,
};

function clampView(zoom: number, cx: number, cy: number): MapView {
  const clampedZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
  const halfW = MAP_VIEWBOX_WIDTH / (2 * clampedZoom);
  const halfH = MAP_VIEWBOX_HEIGHT / (2 * clampedZoom);
  return {
    zoom: clampedZoom,
    cx: Math.min(MAP_VIEWBOX_WIDTH - halfW, Math.max(halfW, cx)),
    cy: Math.min(MAP_VIEWBOX_HEIGHT - halfH, Math.max(halfH, cy)),
  };
}

function regimeOf(
  world: WorldState,
  countryId: CountryId,
  country: CountryRuntimeState,
): RegimeKey {
  const raw =
    country.politicsV2?.regimeType ??
    world.politicsV2?.[countryId]?.regimeType ??
    world.parliament?.[countryId]?.regimeType;
  return raw === "hybrid" || raw === "autocracy" ? raw : "democracy";
}

function countryDisplayName(
  world: WorldState,
  countryId: CountryId,
  country?: CountryRuntimeState,
): string {
  return (
    country?.name ??
    getCountryProfile(countryId)?.name ??
    world.countries[countryId]?.name ??
    countryId
  );
}

interface RegionAggregates {
  privateDevelopment: number | null;
  regionalOrder: number | null;
  hasConflict: boolean;
  activeProjects: number;
  completedProjects: number;
}

function aggregateRegions(regions: readonly RegionRuntimeState[]): RegionAggregates {
  if (regions.length === 0) {
    return {
      privateDevelopment: null,
      regionalOrder: null,
      hasConflict: false,
      activeProjects: 0,
      completedProjects: 0,
    };
  }
  let privateSum = 0;
  let orderSum = 0;
  let hasConflict = false;
  let activeProjects = 0;
  let completedProjects = 0;
  for (const region of regions) {
    privateSum += region.privateDevelopment;
    orderSum += region.regionalOrder;
    if (region.traits.includes("conflict_zone") || region.regionalOrder < 45) {
      hasConflict = true;
    }
    for (const project of region.megaprojects) {
      if (project.phase === "completed") completedProjects += 1;
      else activeProjects += 1;
    }
  }
  return {
    privateDevelopment: privateSum / regions.length,
    regionalOrder: orderSum / regions.length,
    hasConflict,
    activeProjects,
    completedProjects,
  };
}

function layerFill(layer: MapLayerId, regime: RegimeKey, agg: RegionAggregates): string {
  switch (layer) {
    case "political":
      return REGIME_COLORS[regime] ?? "#475569";
    case "private_development":
      if (agg.privateDevelopment === null) return "#334155";
      if (agg.privateDevelopment < 34) return "#7f1d1d";
      if (agg.privateDevelopment < 67) return "#b45309";
      return "#15803d";
    case "regional_order":
      if (agg.regionalOrder === null) return "#334155";
      if (agg.regionalOrder < 45) return "#dc2626";
      if (agg.regionalOrder < 70) return "#d97706";
      return "#16a34a";
    case "megaprojects":
      if (agg.activeProjects > 0) return "#f59e0b";
      if (agg.completedProjects > 0) return "#16a34a";
      return "#334155";
  }
}

function layerValue(
  layer: MapLayerId,
  regime: RegimeKey,
  agg: RegionAggregates,
): string {
  switch (layer) {
    case "political":
      return regime;
    case "private_development":
      return agg.privateDevelopment === null ? "none" : agg.privateDevelopment.toFixed(1);
    case "regional_order":
      return agg.regionalOrder === null ? "none" : agg.regionalOrder.toFixed(1);
    case "megaprojects":
      if (agg.activeProjects > 0) return "active";
      if (agg.completedProjects > 0) return "completed";
      return "none";
  }
}

type PinRegion = RegionRuntimeState;

function CityPin({
  region,
  selected,
  zoom,
  onSelect,
}: {
  region: PinRegion;
  selected: boolean;
  zoom: number;
  onSelect: () => void;
}) {
  const { x, y } = projectLonLat(region.coordinates[0], region.coordinates[1]);
  const isConflict =
    region.traits.includes("conflict_zone") || region.regionalOrder < 45;
  const activeProject = region.megaprojects.find((project) => project.phase !== "completed");
  const progressPct = activeProject ? Math.min(100, Math.max(0, activeProject.progressPct)) : 0;
  const dashOffset = PROGRESS_CIRCUMFERENCE * (1 - progressPct / 100);
  const label = [
    region.name,
    `Tier T${region.tier}`,
    region.isCapital ? "capital" : null,
    isConflict ? "alerta de conflicto" : null,
    activeProject ? `megaproyecto ${Math.round(progressPct)}%` : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");

  const handleKeyDown = (event: ReactKeyboardEvent<SVGGElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect();
    }
  };

  return (
    <g
      data-testid={`city-pin-${region.id}`}
      data-tier={region.tier}
      data-conflict={isConflict}
      data-has-progress={activeProject !== undefined}
      role="button"
      tabIndex={0}
      aria-label={label}
      transform={`translate(${x.toFixed(2)} ${y.toFixed(2)})`}
      className="cursor-pointer outline-none"
      onClick={onSelect}
      onKeyDown={handleKeyDown}
    >
      <g transform={`scale(${(PIN_CONTENT_SCALE / zoom).toFixed(4)})`}>
      {activeProject ? (
        <circle
          data-testid={`city-progress-ring-${region.id}`}
          data-progress-pct={progressPct}
          r={PROGRESS_RADIUS}
          fill="none"
          stroke="#f59e0b"
          strokeWidth={2.5}
          strokeDasharray={PROGRESS_CIRCUMFERENCE.toFixed(2)}
          strokeDashoffset={dashOffset.toFixed(2)}
          transform="rotate(-90)"
          pointerEvents="none"
        />
      ) : null}
      {isConflict ? (
        <circle
          data-testid={`city-conflict-${region.id}`}
          r={8}
          fill="none"
          stroke="#ef4444"
          strokeWidth={1.8}
          className="animate-pulse"
          pointerEvents="none"
        />
      ) : null}
      <circle
        r={4}
        fill={selected ? "#fde047" : region.isCapital ? "#fbbf24" : "#38bdf8"}
        stroke="#020617"
        strokeWidth={1}
      />
      <text
        x={0}
        y={-12}
        textAnchor="middle"
        fontSize={7.5}
        fontWeight={600}
        fill="#f8fafc"
        stroke="#020617"
        strokeWidth={1.6}
        style={{ paintOrder: "stroke" }}
        pointerEvents="none"
      >
        {region.name}
      </text>
      <g transform="translate(6 -4)" pointerEvents="none">
        <rect x={0} y={-5.5} width={17} height={9} rx={2} fill="#0f172a" stroke="#64748b" strokeWidth={0.6} />
        <text
          data-testid={`city-tier-${region.id}`}
          x={8.5}
          y={1.4}
          textAnchor="middle"
          fontSize={6.5}
          fontWeight={700}
          fill="#e2e8f0"
        >
          T{region.tier}
        </text>
      </g>
      {region.isCapital ? (
        <text
          data-testid={`city-capital-${region.id}`}
          x={0}
          y={-21}
          textAnchor="middle"
          fontSize={8}
          fill="#fbbf24"
          pointerEvents="none"
        >
          ★
        </text>
      ) : null}
      </g>
    </g>
  );
}

export function WorldMap2D({
  world,
  playerCountryId,
  selectedRegionId = null,
  selectedCountryId = null,
  activeLayer,
  onLayerChange,
  onSelectRegion,
  onSelectCountry,
}: WorldMap2DProps) {
  const [internalLayer, setInternalLayer] = useState<MapLayerId>("political");
  const [internalCountryId, setInternalCountryId] = useState<CountryId | null>(null);
  const [view, setView] = useState<MapView>(DEFAULT_VIEW);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    x: number;
    y: number;
    cx: number;
    cy: number;
    moved: boolean;
  } | null>(null);

  const layer = activeLayer ?? internalLayer;
  const effectiveCountryId = selectedCountryId ?? internalCountryId ?? playerCountryId;
  const playerCountry = world.countries[playerCountryId];
  const playerName = countryDisplayName(world, playerCountryId, playerCountry);
  const selectedCountry = world.countries[effectiveCountryId];
  const selectedRegions = selectedCountry?.regions ?? [];
  const foreignCountry =
    effectiveCountryId !== playerCountryId && selectedCountry !== undefined
      ? selectedCountry
      : null;

  const handleLayerChange = (next: MapLayerId) => {
    if (activeLayer === undefined) setInternalLayer(next);
    onLayerChange?.(next);
  };

  const handleCountrySelect = (countryId: CountryId) => {
    setInternalCountryId(countryId);
    onSelectCountry?.(countryId);
  };

  const focusPoint = () => {
    if (selectedRegions.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const region of selectedRegions) {
        const point = projectLonLat(region.coordinates[0], region.coordinates[1]);
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minY = Math.min(minY, point.y);
        maxY = Math.max(maxY, point.y);
      }
      return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    }
    const shape = PLAYABLE_GEO_COUNTRIES.find(
      (candidate) => candidate.iso3 === effectiveCountryId,
    );
    return shape ? projectLonLat(shape.centroid[0], shape.centroid[1]) : null;
  };

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    // Rueda normal hace scroll de la página; Ctrl/Cmd (o pinch) hace zoom al mapa.
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (event.deltaY === 0) return;
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const fracX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5;
      const fracY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
      setView((prev) => {
        const nextZoom = Math.min(
          ZOOM_MAX,
          Math.max(
            ZOOM_MIN,
            prev.zoom + (event.deltaY < 0 ? ZOOM_WHEEL_STEP : -ZOOM_WHEEL_STEP),
          ),
        );
        if (nextZoom === prev.zoom) return prev;
        const prevW = MAP_VIEWBOX_WIDTH / prev.zoom;
        const prevH = MAP_VIEWBOX_HEIGHT / prev.zoom;
        const anchorX = prev.cx - prevW / 2 + fracX * prevW;
        const anchorY = prev.cy - prevH / 2 + fracY * prevH;
        const cx = anchorX - (anchorX - prev.cx) * (prev.zoom / nextZoom);
        const cy = anchorY - (anchorY - prev.cy) * (prev.zoom / nextZoom);
        return clampView(nextZoom, cx, cy);
      });
    };
    svg.addEventListener("wheel", handleWheel, { passive: false });
    return () => svg.removeEventListener("wheel", handleWheel);
  }, []);

  const adjustZoom = (delta: number) => {
    setView((prev) => {
      const nextZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, prev.zoom + delta));
      if (nextZoom === prev.zoom) return prev;
      if (delta > 0 && prev.zoom === ZOOM_MIN) {
        const focus = focusPoint();
        if (focus) return clampView(nextZoom, focus.x, focus.y);
      }
      return clampView(nextZoom, prev.cx, prev.cy);
    });
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest?.('[role="button"]')) return;
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      cx: view.cx,
      cy: view.cy,
      moved: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const viewW = MAP_VIEWBOX_WIDTH / view.zoom;
    const viewH = MAP_VIEWBOX_HEIGHT / view.zoom;
    const dx = ((event.clientX - drag.x) / rect.width) * viewW;
    const dy = ((event.clientY - drag.y) / rect.height) * viewH;
    if (!drag.moved && Math.hypot(dx, dy) < 2) return;
    drag.moved = true;
    setView(clampView(view.zoom, drag.cx - dx, drag.cy - dy));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const viewW = MAP_VIEWBOX_WIDTH / view.zoom;
  const viewH = MAP_VIEWBOX_HEIGHT / view.zoom;
  const viewBox = `${(view.cx - viewW / 2).toFixed(2)} ${(view.cy - viewH / 2).toFixed(2)} ${viewW.toFixed(2)} ${viewH.toFixed(2)}`;

  const renderCountry = (shape: GeoCountryShape) => {
    const country = world.countries[shape.iso3];
    if (country === undefined) return null;
    const regime = regimeOf(world, shape.iso3, country);
    const agg = aggregateRegions(country.regions ?? []);
    const fill = layerFill(layer, regime, agg);
    const regimeLabel = REGIME_LABELS[regime] ?? regime;
    const name = countryDisplayName(world, shape.iso3, country);
    const isPlayer = shape.iso3 === playerCountryId;
    const isSelected = shape.iso3 === effectiveCountryId;
    const centroid = projectLonLat(shape.centroid[0], shape.centroid[1]);
    const stroke = isSelected ? "#fde047" : isPlayer ? "#fbbf24" : "#0f172a";
    const strokeWidth = isSelected ? 2.6 : isPlayer ? 1.8 : 0.8;

    return (
      <g key={shape.iso3}>
        <path
          data-testid={`map-country-${shape.iso3}`}
          data-regime={regime}
          data-layer={layer}
          data-layer-value={layerValue(layer, regime, agg)}
          data-player={isPlayer}
          data-selected={isSelected}
          data-has-conflict={agg.hasConflict}
          d={countryToSvgPath(shape)}
          fill={fill}
          fillOpacity={0.88}
          stroke={stroke}
          strokeWidth={strokeWidth}
          role="button"
          tabIndex={0}
          aria-label={`${name} — ${regimeLabel}`}
          className="cursor-pointer outline-none transition-[fill] duration-200"
          onClick={() => handleCountrySelect(shape.iso3)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              handleCountrySelect(shape.iso3);
            }
          }}
        />
        <text
          data-testid={`map-label-${shape.iso3}`}
          x={centroid.x}
          y={centroid.y}
          textAnchor="middle"
          fontSize={8.5 / view.zoom}
          fontWeight={600}
          fill="#f8fafc"
          stroke="#020617"
          strokeWidth={0.7 / view.zoom}
          style={{ paintOrder: "stroke" }}
          pointerEvents="none"
          className="select-none"
        >
          {shape.iso3}
        </text>
      </g>
    );
  };

  const foreignRegime = foreignCountry
    ? regimeOf(world, effectiveCountryId, foreignCountry)
    : null;
  const foreignName = foreignCountry
    ? countryDisplayName(world, effectiveCountryId, foreignCountry)
    : "";
  const exportsToForeign = foreignCountry
    ? getBilateralValue(world.bilateralTrade, playerCountryId, effectiveCountryId)
    : 0;
  const importsFromForeign = foreignCountry
    ? getBilateralValue(world.bilateralTrade, effectiveCountryId, playerCountryId)
    : 0;

  return (
    <div
      data-testid="world-map"
      data-active-layer={layer}
      className="relative flex w-full flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MapLayerToggle activeLayer={layer} onLayerChange={handleLayerChange} />
        <div className="flex items-center gap-1" role="group" aria-label="Controles de zoom">
          <button
            type="button"
            data-testid="map-zoom-out"
            aria-label="Alejar"
            disabled={view.zoom <= ZOOM_MIN}
            onClick={() => adjustZoom(-ZOOM_BUTTON_STEP)}
            className="h-7 w-7 rounded-md border border-slate-700 bg-slate-900/80 text-sm font-semibold text-slate-200 transition-colors hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            −
          </button>
          <button
            type="button"
            data-testid="map-zoom-in"
            aria-label="Acercar"
            disabled={view.zoom >= ZOOM_MAX}
            onClick={() => adjustZoom(ZOOM_BUTTON_STEP)}
            className="h-7 w-7 rounded-md border border-slate-700 bg-slate-900/80 text-sm font-semibold text-slate-200 transition-colors hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            +
          </button>
          <button
            type="button"
            data-testid="map-zoom-reset"
            aria-label="Restablecer zoom"
            onClick={() => setView(DEFAULT_VIEW)}
            className="h-7 rounded-md border border-slate-700 bg-slate-900/80 px-2 text-[11px] font-medium text-slate-200 transition-colors hover:border-slate-500"
          >
            Restablecer
          </button>
        </div>
      </div>

      <div
        className="relative w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950"
        style={{ aspectRatio: "2 / 1" }}
      >
        <svg
          ref={svgRef}
          data-testid="world-map-svg"
          data-zoom={view.zoom}
          data-center-x={view.cx}
          data-center-y={view.cy}
          viewBox={viewBox}
          preserveAspectRatio="xMidYMid meet"
          role="group"
          aria-label="Mapa geopolítico mundial 2D"
          className="h-full w-full touch-none select-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          <rect
            data-testid="map-ocean"
            x={0}
            y={0}
            width={MAP_VIEWBOX_WIDTH}
            height={MAP_VIEWBOX_HEIGHT}
            fill="#0b1220"
          />
          <path
            data-testid="map-country-RDM"
            d={countryToSvgPath(RDM_GEO)}
            fill="#1e293b"
            stroke="#334155"
            strokeWidth={0.7}
            pointerEvents="none"
            aria-hidden="true"
          />
          {PLAYABLE_GEO_COUNTRIES.map(renderCountry)}
          {selectedRegions.map((region) => (
            <CityPin
              key={region.id}
              region={region}
              selected={region.id === selectedRegionId}
              zoom={view.zoom}
              onSelect={() => onSelectRegion?.(region.id, effectiveCountryId)}
            />
          ))}
        </svg>

        <div className="pointer-events-none absolute bottom-2 left-2 max-w-[calc(100%-1rem)]">
          <MapLayerLegend layer={layer} />
        </div>

        {foreignCountry !== null && foreignRegime !== null ? (
          <div
            data-testid="foreign-country-card"
            data-country-id={effectiveCountryId}
            className="absolute right-3 top-3 w-64 rounded-xl border border-slate-700 bg-slate-950/95 p-3 text-xs shadow-xl backdrop-blur"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <span aria-hidden="true">{getCountryFlag(effectiveCountryId)}</span>
                <span data-testid="foreign-country-name">{foreignName}</span>
              </span>
              <span
                data-testid="foreign-country-regime"
                className="rounded-full border border-slate-600 px-2 py-0.5 text-[10px] font-medium text-slate-200"
              >
                {REGIME_LABELS[foreignRegime] ?? foreignRegime}
              </span>
            </div>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-slate-400">PIB</dt>
              <dd
                data-testid="foreign-country-gdp"
                className="text-right font-medium tabular-nums text-slate-100"
              >
                {formatBillionsUsd(foreignCountry.economy.gdpBillionsUsd)}
              </dd>
              <dt className="text-slate-400">Estabilidad</dt>
              <dd
                data-testid="foreign-country-stability"
                className="text-right font-medium tabular-nums text-slate-100"
              >
                {formatIndex(foreignCountry.politics.socialStability)}
              </dd>
              <dt className="text-slate-400">Exportaciones a {foreignName}</dt>
              <dd
                data-testid="foreign-country-exports"
                className="text-right font-medium tabular-nums text-slate-100"
              >
                {formatBillionsUsd(exportsToForeign)}
              </dd>
              <dt className="text-slate-400">Importaciones desde {foreignName}</dt>
              <dd
                data-testid="foreign-country-imports"
                className="text-right font-medium tabular-nums text-slate-100"
              >
                {formatBillionsUsd(importsFromForeign)}
              </dd>
            </dl>
            <p className="mt-2 text-[10px] text-slate-500">
              Relación comercial bilateral con {playerName}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
