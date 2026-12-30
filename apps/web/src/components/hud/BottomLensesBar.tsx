import { MAP_LENSES, type MapLens } from "../map/mapStyle";
import { BuildLensIcon, DiplomacyIcon, OrderIcon, ResourcesIcon } from "../icons/GameIcons";

const SHORT_LABELS: Record<MapLens, string> = {
  build: "Construir",
  order_dev: "Orden/Desarrollo",
  resources: "Recursos",
  diplomacy_cyber: "Diplomacia/Ciber",
};

function lensIcon(lens: MapLens) {
  switch (lens) {
    case "build":
      return <BuildLensIcon size={15} />;
    case "order_dev":
      return <OrderIcon size={15} />;
    case "resources":
      return <ResourcesIcon size={15} />;
    case "diplomacy_cyber":
      return <DiplomacyIcon size={15} />;
  }
}

export interface BottomLensesBarProps {
  activeLens: MapLens;
  onLensChange: (lens: MapLens) => void;
}

export function BottomLensesBar({ activeLens, onLensChange }: BottomLensesBarProps) {
  return (
    <div
      data-testid="bottom-lenses-bar"
      role="group"
      aria-label="Lentes del mapa"
      className="pointer-events-auto fixed bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-slate-700/90 bg-slate-950/92 p-1 shadow-2xl shadow-slate-950/60 backdrop-blur"
    >
      {MAP_LENSES.map((option) => {
        const active = option.id === activeLens;
        return (
          <button
            key={option.id}
            type="button"
            data-testid={`bottom-lens-${option.id}`}
            data-lens={option.id}
            aria-pressed={active}
            title={option.label}
            onClick={() => onLensChange(option.id)}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              active
                ? "border-sky-400/70 bg-sky-500/20 text-sky-100"
                : "border-transparent text-slate-300 hover:border-slate-600 hover:bg-slate-800/70 hover:text-slate-100"
            }`}
          >
            <span className={active ? "text-sky-300" : "text-slate-400"}>{lensIcon(option.id)}</span>
            <span>{SHORT_LABELS[option.id]}</span>
          </button>
        );
      })}
    </div>
  );
}
