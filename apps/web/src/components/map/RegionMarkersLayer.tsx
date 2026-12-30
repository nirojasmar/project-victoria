/**
 * Capa de marcadores regionales con LOD y declustering determinista de
 * etiquetas. Renderiza estado georreferenciado, sin lógica de simulación.
 */
import type { CSSProperties } from "react";
import type { CountryId, RegionRuntimeState, WorldState } from "@victoria/engine";
import { projectLonLat } from "./worldGeoData";

export const MAP_LOD_ZOOM_THRESHOLD = 3.2;
export const REGION_ALERT_ORDER_THRESHOLD = 45;

const LABEL_GAP_PX = 4;
const DEFAULT_VIEWPORT = { width: 1000, height: 500 } as const;
const PROGRESS_RADIUS = 6;
const PROGRESS_CIRCUMFERENCE = 2 * Math.PI * PROGRESS_RADIUS;

export interface ViewportSize {
  width: number;
  height: number;
}

export interface DeclusteredMarker {
  id: string;
  x: number;
  y: number;
  label?: string;
  width?: number;
  height?: number;
  priority?: number;
}

export interface LabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PlacedLabel extends DeclusteredMarker {
  label: string;
  width: number;
  height: number;
  labelX: number;
  labelY: number;
  labelWidth: number;
  labelHeight: number;
  box: LabelBox;
}

function boxesOverlap(a: LabelBox, b: LabelBox, gap: number): boolean {
  return (
    a.left < b.right + gap &&
    a.right + gap > b.left &&
    a.top < b.bottom + gap &&
    a.bottom + gap > b.top
  );
}

function sanitizeViewport(viewport: ViewportSize): ViewportSize {
  const width = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : DEFAULT_VIEWPORT.width;
  const height =
    Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : DEFAULT_VIEWPORT.height;
  return { width, height };
}

function defaultLabelText(marker: DeclusteredMarker): string {
  return marker.label ?? marker.id;
}

function labelSize(marker: DeclusteredMarker, text: string): { width: number; height: number } {
  const width =
    typeof marker.width === "number" && Number.isFinite(marker.width) && marker.width > 0
      ? marker.width
      : Math.max(56, Math.round(text.length * 6.8 + 38));
  const height =
    typeof marker.height === "number" && Number.isFinite(marker.height) && marker.height > 0
      ? marker.height
      : 20;
  return { width, height };
}

/**
 * Coloca etiquetas 2D por `bounding box` sin solapamientos. Algoritmo voraz
 * determinista: prioridad descendente y luego `id` ascendente; cada etiqueta
 * prueba posiciones en anillos crecientes alrededor de su marcador. Si no cabe
 * dentro del viewport sin colisionar, se omite para garantizar cero solapes.
 */
export function computeDeclusteredLabels(
  markers: readonly DeclusteredMarker[],
  zoom: number,
  viewport: ViewportSize,
): PlacedLabel[] {
  const view = sanitizeViewport(viewport);
  const safeZoom = Number.isFinite(zoom) ? Math.max(1, zoom) : 1;
  const ringStep = safeZoom < MAP_LOD_ZOOM_THRESHOLD ? 16 : 12;
  const ordered = [...markers].sort((a, b) => {
    const priorityDiff = (b.priority ?? 0) - (a.priority ?? 0);
    if (priorityDiff !== 0) return priorityDiff;
    return a.id.localeCompare(b.id);
  });

  const placed: PlacedLabel[] = [];
  const placedBoxes: LabelBox[] = [];
  const angleCount = 16;

  for (const marker of ordered) {
    const text = defaultLabelText(marker);
    const { width, height } = labelSize(marker, text);
    const maxLeft = Math.max(0, view.width - width);
    const maxTop = Math.max(0, view.height - height);
    const candidates: { cx: number; cy: number }[] = [
      { cx: marker.x, cy: marker.y - height / 2 - 9 },
    ];
    for (let ring = 1; ring <= 16; ring += 1) {
      const radius = 10 + (ring - 1) * ringStep;
      for (let k = 0; k < angleCount; k += 1) {
        const angle = ((-90 + k * (360 / angleCount) + (ring % 2 === 1 ? 0 : 180 / angleCount)) * Math.PI) / 180;
        candidates.push({
          cx: marker.x + Math.cos(angle) * radius,
          cy: marker.y + Math.sin(angle) * radius,
        });
      }
    }

    for (const candidate of candidates) {
      const left = Math.min(maxLeft, Math.max(0, candidate.cx - width / 2));
      const top = Math.min(maxTop, Math.max(0, candidate.cy - height / 2));
      const box: LabelBox = { left, top, right: left + width, bottom: top + height };
      let collides = false;
      for (const existing of placedBoxes) {
        if (boxesOverlap(box, existing, LABEL_GAP_PX)) {
          collides = true;
          break;
        }
      }
      if (collides) continue;
      placedBoxes.push(box);
      placed.push({
        ...marker,
        label: text,
        width,
        height,
        labelX: left,
        labelY: top,
        labelWidth: width,
        labelHeight: height,
        box,
      });
      break;
    }
  }
  return placed;
}

export interface RegionMarkersLayerProps {
  world: WorldState;
  zoom: number;
  focusedCountryId?: CountryId | null;
  selectedCountryId?: CountryId | null;
  selectedRegionId?: string | null;
  playerCountryId?: CountryId | null;
  viewport?: ViewportSize;
  onSelectRegion?: (regionId: string, countryId: CountryId) => void;
  /** Proyección `[lon, lat]` a píxeles del viewport (por defecto equirectangular). */
  project?: (lon: number, lat: number) => { x: number; y: number };
}

interface RegionMarkerEntry {
  region: RegionRuntimeState;
  countryId: CountryId;
  x: number;
  y: number;
}

function isRegionAlert(region: RegionRuntimeState): boolean {
  return region.traits.includes("conflict_zone") || region.regionalOrder < REGION_ALERT_ORDER_THRESHOLD;
}

function regionPriority(region: RegionRuntimeState): number {
  let priority = region.tier * 5;
  if (region.isCapital) priority += 100;
  if (isRegionAlert(region)) priority += 60;
  if (region.megaprojects.some((project) => project.kind === "unique_megaproject")) {
    priority += 80;
  }
  if (region.megaprojects.some((project) => project.phase !== "completed")) priority += 40;
  return priority;
}

function regionAriaLabel(region: RegionRuntimeState): string {
  const parts = [region.name, `Tier T${region.tier}`];
  if (region.isCapital) parts.push("capital");
  if (isRegionAlert(region)) parts.push("alerta de conflicto");
  const active = region.megaprojects.find((project) => project.phase !== "completed");
  if (active !== undefined) parts.push(`megaproyecto ${Math.round(active.progressPct)}%`);
  if (region.megaprojects.some((project) => project.kind === "unique_megaproject")) {
    parts.push("Obra Única");
  }
  return parts.join(", ");
}

export function RegionMarkersLayer({
  world,
  zoom,
  focusedCountryId = null,
  selectedCountryId = null,
  selectedRegionId = null,
  playerCountryId = null,
  viewport = DEFAULT_VIEWPORT,
  onSelectRegion,
  project,
}: RegionMarkersLayerProps) {
  const view = sanitizeViewport(viewport);
  const projectPoint =
    project ??
    ((lon: number, lat: number) => projectLonLat(lon, lat, view.width, view.height));
  const isFocused = (countryId: CountryId): boolean =>
    focusedCountryId !== null && focusedCountryId !== undefined && focusedCountryId === countryId;

  const entries: RegionMarkerEntry[] = [];
  const countryIds = Object.keys(world.countries).sort((a, b) => a.localeCompare(b));
  for (const countryId of countryIds) {
    const country = world.countries[countryId];
    if (country === undefined) continue;
    const regions = [...(country.regions ?? [])]
      .filter((region) => region !== undefined)
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const region of regions) {
      const point = projectPoint(region.coordinates[0], region.coordinates[1]);
      entries.push({ region, countryId, x: point.x, y: point.y });
    }
  }

  const detailedEntries = entries.filter(
    (entry) => zoom >= MAP_LOD_ZOOM_THRESHOLD || isFocused(entry.countryId),
  );
  const compactEntries = entries.filter(
    (entry) =>
      !(zoom >= MAP_LOD_ZOOM_THRESHOLD || isFocused(entry.countryId)) &&
      (entry.region.isCapital || isRegionAlert(entry.region)),
  );

  const placedLabels = computeDeclusteredLabels(
    detailedEntries.map((entry) => ({
      id: entry.region.id,
      x: entry.x,
      y: entry.y,
      label: entry.region.name,
      priority: regionPriority(entry.region),
    })),
    zoom,
    view,
  );
  const entryById = new Map(detailedEntries.map((entry) => [entry.region.id, entry]));

  const percentStyle = (x: number, y: number): CSSProperties => ({
    left: `${(x / view.width) * 100}%`,
    top: `${(y / view.height) * 100}%`,
  });

  const handleSelect = (regionId: string, countryId: CountryId) => {
    onSelectRegion?.(regionId, countryId);
  };

  const overview = zoom < MAP_LOD_ZOOM_THRESHOLD && !detailedEntries.some((entry) => isFocused(entry.countryId));

  return (
    <div
      data-testid="region-markers-layer"
      data-zoom={zoom}
      data-lod={overview ? "overview" : "detailed"}
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      {compactEntries.map(({ region, countryId, x, y }) => {
        const alert = isRegionAlert(region);
        return (
          <button
            key={`compact-${region.id}`}
            type="button"
            data-testid={`region-compact-${region.id}`}
            data-country-id={countryId}
            data-alert={alert}
            aria-label={`${region.name}${region.isCapital ? ", capital" : ""}${alert ? ", alerta" : ""}`}
            onClick={() => handleSelect(region.id, countryId)}
            className="pointer-events-auto absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            style={percentStyle(x, y)}
          >
            <span
              aria-hidden="true"
              className={`block rounded-full ${
                alert
                  ? "h-2.5 w-2.5 border border-red-300 bg-red-500"
                  : region.isCapital
                    ? "h-2.5 w-2.5 border border-amber-200 bg-amber-400"
                    : "h-1.5 w-1.5 bg-sky-400"
              }`}
            />
          </button>
        );
      })}

      {detailedEntries.map(({ region, countryId, x, y }) => {
        const alert = isRegionAlert(region);
        const selected = region.id === selectedRegionId;
        const isPlayer = playerCountryId !== null && countryId === playerCountryId;
        return (
          <button
            key={`marker-${region.id}`}
            type="button"
            data-testid={`region-marker-${region.id}`}
            data-country-id={countryId}
            data-tier={region.tier}
            data-selected={selected}
            data-alert={alert}
            data-player={isPlayer}
            aria-label={regionAriaLabel(region)}
            aria-pressed={selected}
            onClick={() => handleSelect(region.id, countryId)}
            className={`pointer-events-auto absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
              selected ? "ring-2 ring-amber-300" : ""
            }`}
            style={percentStyle(x, y)}
          >
            <span
              aria-hidden="true"
              className={`block rounded-full border ${
                alert
                  ? "h-2.5 w-2.5 border-red-200 bg-red-500"
                  : region.isCapital
                    ? "h-2.5 w-2.5 border-amber-100 bg-amber-400"
                    : "h-2 w-2 border-sky-100 bg-sky-400"
              }`}
            />
          </button>
        );
      })}

      {placedLabels.map((placed) => {
        const entry = entryById.get(placed.id);
        if (entry === undefined) return null;
        const { region, countryId } = entry;
        const selected = region.id === selectedRegionId;
        const selectedCountry =
          selectedCountryId !== null && selectedCountryId !== undefined && selectedCountryId === countryId;
        const alert = isRegionAlert(region);
        const hasUnique = region.megaprojects.some(
          (project) => project.kind === "unique_megaproject",
        );
        const activeProject = [...region.megaprojects]
          .filter((project) => project.phase !== "completed")
          .sort((a, b) => a.instanceId.localeCompare(b.instanceId))[0];
        const progressPct =
          activeProject === undefined ? 0 : Math.min(100, Math.max(0, activeProject.progressPct));
        const dashOffset = PROGRESS_CIRCUMFERENCE * (1 - progressPct / 100);
        return (
          <button
            key={`label-${region.id}`}
            type="button"
            data-testid={`region-label-${region.id}`}
            data-country-id={countryId}
            data-selected={selected}
            aria-label={regionAriaLabel(region)}
            aria-pressed={selected}
            onClick={() => handleSelect(region.id, countryId)}
            className={`pointer-events-auto absolute flex h-5 items-center gap-1 whitespace-nowrap rounded border px-1 text-[10px] font-medium leading-none outline-none backdrop-blur-sm focus-visible:ring-2 focus-visible:ring-amber-300 ${
              selected
                ? "border-amber-300 bg-slate-900/95 text-amber-100"
                : selectedCountry
                  ? "border-sky-500/70 bg-slate-950/90 text-slate-100"
                  : alert
                    ? "border-red-500/60 bg-slate-950/90 text-red-100"
                    : "border-slate-600/80 bg-slate-950/90 text-slate-100"
            }`}
            style={{
              left: `${(placed.box.left / view.width) * 100}%`,
              top: `${(placed.box.top / view.height) * 100}%`,
            }}
          >
            {activeProject !== undefined ? (
              <svg
                data-testid={`region-progress-ring-${region.id}`}
                data-progress-pct={progressPct}
                width={16}
                height={16}
                viewBox="0 0 16 16"
                aria-hidden="true"
                className="shrink-0"
              >
                <circle cx={8} cy={8} r={PROGRESS_RADIUS} fill="none" stroke="#334155" strokeWidth={2} />
                <circle
                  cx={8}
                  cy={8}
                  r={PROGRESS_RADIUS}
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth={2}
                  strokeDasharray={PROGRESS_CIRCUMFERENCE.toFixed(2)}
                  strokeDashoffset={dashOffset.toFixed(2)}
                  transform="rotate(-90 8 8)"
                />
              </svg>
            ) : null}
            <span>{region.name}</span>
            <span
              data-testid={`region-tier-${region.id}`}
              className="rounded bg-slate-800 px-1 py-0.5 text-[9px] font-bold text-slate-200"
            >
              T{region.tier}
            </span>
            {hasUnique ? (
              <span
                data-testid={`region-unique-emblem-${region.id}`}
                aria-label="Obra Única"
                title="Obra Única"
                className="rounded bg-amber-400/20 px-1 py-0.5 text-[9px] font-bold text-amber-300"
              >
                ★
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
