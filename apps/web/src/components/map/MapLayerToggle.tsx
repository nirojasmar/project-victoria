export type MapLayerId =
  | "political"
  | "private_development"
  | "regional_order"
  | "megaprojects";

export interface MapLayerOption {
  id: MapLayerId;
  label: string;
}

export const MAP_LAYERS: readonly MapLayerOption[] = [
  { id: "political", label: "Político" },
  { id: "private_development", label: "Desarrollo Privado" },
  { id: "regional_order", label: "Orden Regional" },
  { id: "megaprojects", label: "Megaproyectos" },
];

export const REGIME_LABELS: Record<string, string> = {
  democracy: "Democracia",
  hybrid: "Híbrido",
  autocracy: "Autocracia",
};

export const REGIME_COLORS: Record<string, string> = {
  democracy: "#2563eb",
  hybrid: "#d97706",
  autocracy: "#dc2626",
};

interface MapLayerLegendEntry {
  label: string;
  color: string;
  ring?: boolean;
}

const LEGEND_BY_LAYER: Record<MapLayerId, readonly MapLayerLegendEntry[]> = {
  political: [
    { label: "Democracia", color: REGIME_COLORS.democracy! },
    { label: "Híbrido", color: REGIME_COLORS.hybrid! },
    { label: "Autocracia", color: REGIME_COLORS.autocracy! },
    { label: "País jugador", color: "#fbbf24", ring: true },
  ],
  private_development: [
    { label: "Bajo (< 34)", color: "#7f1d1d" },
    { label: "Medio (34–66)", color: "#b45309" },
    { label: "Alto (≥ 67)", color: "#15803d" },
  ],
  regional_order: [
    { label: "Inestable (< 45)", color: "#dc2626" },
    { label: "Tensión (45–69)", color: "#d97706" },
    { label: "Orden (≥ 70)", color: "#16a34a" },
    { label: "Zona de conflicto", color: "#f87171", ring: true },
  ],
  megaprojects: [
    { label: "Obra activa", color: "#f59e0b" },
    { label: "Completado", color: "#16a34a" },
    { label: "Sin obras", color: "#334155" },
  ],
};

interface MapLayerToggleProps {
  activeLayer: MapLayerId;
  onLayerChange: (layer: MapLayerId) => void;
}

export function MapLayerToggle({ activeLayer, onLayerChange }: MapLayerToggleProps) {
  return (
    <div
      role="group"
      aria-label="Capas del mapa"
      className="flex flex-wrap items-center gap-1.5"
    >
      {MAP_LAYERS.map((option) => {
        const active = option.id === activeLayer;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            data-testid={`map-layer-${option.id}`}
            onClick={() => onLayerChange(option.id)}
            className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              active
                ? "border-amber-500/70 bg-amber-500/15 text-amber-200"
                : "border-slate-700 bg-slate-900/80 text-slate-300 hover:border-slate-500 hover:text-slate-100"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function MapLayerLegend({ layer }: { layer: MapLayerId }) {
  const entries = LEGEND_BY_LAYER[layer];
  return (
    <div
      data-testid="map-legend"
      data-layer={layer}
      aria-label={`Leyenda de la capa ${layer}`}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-800 bg-slate-950/85 px-2.5 py-1.5 text-[10px] text-slate-300"
    >
      {entries.map((entry) => (
        <span key={entry.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={
              entry.ring
                ? { border: `2px solid ${entry.color}`, backgroundColor: "transparent" }
                : { backgroundColor: entry.color }
            }
          />
          {entry.label}
        </span>
      ))}
    </div>
  );
}
