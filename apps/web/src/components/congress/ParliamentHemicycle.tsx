import type { ParliamentState, PoliticalFaction, RegimeType } from "@victoria/engine";
import { formatDecimal, formatIndex, formatPercent } from "../../lib/formatters";

const REGIME_LABELS: Record<RegimeType, string> = {
  democracy: "Democracia",
  hybrid: "Régimen Híbrido",
  autocracy: "Autocracia",
};

const FACTION_COLORS = [
  "#38bdf8",
  "#34d399",
  "#fbbf24",
  "#fb7185",
  "#a78bfa",
  "#22d3ee",
  "#f97316",
  "#4ade80",
];

/** Reparte 40 escaños visuales por mayores restos, sin alterar las cuotas. */
function allocateSeats(factions: readonly PoliticalFaction[], shareOf: (f: PoliticalFaction) => number): number[] {
  const total = 40;
  const raw = factions.map((faction) => shareOf(faction) * total);
  const seats = raw.map((value) => Math.floor(value + 1e-9));
  let remaining = total - seats.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, remainder: value - Math.floor(value + 1e-9) }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const entry of order) {
    if (remaining <= 0) break;
    seats[entry.index] = (seats[entry.index] ?? 0) + 1;
    remaining -= 1;
  }
  return seats;
}

function formatIdeology(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${formatDecimal(value)}`;
}

function HemicycleArc({
  factions,
  shareOf,
  testId,
  label,
}: {
  factions: readonly PoliticalFaction[];
  shareOf: (f: PoliticalFaction) => number;
  testId: string;
  label: string;
}) {
  const counts = allocateSeats(factions, shareOf);
  const seatColors: string[] = [];
  counts.forEach((count, factionIndex) => {
    for (let i = 0; i < count; i += 1) {
      seatColors.push(FACTION_COLORS[factionIndex % FACTION_COLORS.length] ?? "#64748b");
    }
  });

  const arcs = [10, 14, 16];
  const radii = [28, 52, 76];
  let seatIndex = 0;
  return (
    <svg
      data-testid={testId}
      role="img"
      aria-label={label}
      viewBox="0 0 240 118"
      className="h-28 w-full max-w-xs"
    >
      {arcs.map((count, arcIndex) => {
        const radius = radii[arcIndex] ?? 28;
        return Array.from({ length: count }, (_, position) => {
          const angle = Math.PI + ((position + 0.5) / count) * Math.PI;
          const cx = 120 + Math.cos(angle) * radius;
          const cy = 108 + Math.sin(angle) * radius;
          const fill = seatColors[seatIndex] ?? "#64748b";
          seatIndex += 1;
          return <circle key={`${arcIndex}-${position}`} cx={cx} cy={cy} r={5} fill={fill} />;
        });
      })}
    </svg>
  );
}

interface ChamberPanelProps {
  title: string;
  testId: string;
  factions: readonly PoliticalFaction[];
  shareOf: (faction: PoliticalFaction) => number;
  hemicycleTestId: string;
}

function ChamberPanel({
  title,
  testId,
  factions,
  shareOf,
  hemicycleTestId,
}: ChamberPanelProps) {
  return (
    <section data-testid={testId} className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-200">{title}</h3>
        <span className="text-xs text-slate-400">{factions.length} facciones</span>
      </div>

      <HemicycleArc
        factions={factions}
        shareOf={shareOf}
        testId={hemicycleTestId}
        label={`Composición de ${title}`}
      />

      <div
        data-testid={`seat-bar-${hemicycleTestId}`}
        className="mt-2 flex h-3 overflow-hidden rounded-full bg-slate-800"
        aria-label={`Distribución de escaños de ${title}`}
      >
        {factions.map((faction, index) => (
          <div
            key={faction.id}
            title={`${faction.name}: ${formatPercent(shareOf(faction))}`}
            style={{
              width: `${shareOf(faction) * 100}%`,
              backgroundColor: FACTION_COLORS[index % FACTION_COLORS.length],
            }}
          />
        ))}
      </div>

      {factions.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Sin facciones registradas.</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {factions.map((faction, index) => (
            <li
              key={faction.id}
              data-testid={`${hemicycleTestId}-faction-${faction.id}`}
              className="rounded-md border border-slate-800/80 bg-slate-900/60 p-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium text-slate-100">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: FACTION_COLORS[index % FACTION_COLORS.length] }}
                  />
                  {faction.name}
                </span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                    faction.inCoalition
                      ? "border-sky-700/60 bg-sky-950/50 text-sky-300"
                      : "border-slate-700 bg-slate-800/60 text-slate-300"
                  }`}
                >
                  {faction.inCoalition ? "Coalición" : "Oposición"}
                </span>
              </div>

              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${shareOf(faction) * 100}%`,
                    backgroundColor: FACTION_COLORS[index % FACTION_COLORS.length],
                  }}
                />
              </div>

              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Escaños</dt>
                  <dd className="tabular-nums text-slate-200">
                    {formatPercent(shareOf(faction))}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Lealtad</dt>
                  <dd className="tabular-nums text-slate-200">
                    {formatIndex(faction.loyalty)} / 100
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Económica</dt>
                  <dd className="tabular-nums text-slate-200">
                    {formatIdeology(faction.ideology.economic)}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Institucional</dt>
                  <dd className="tabular-nums text-slate-200">
                    {formatIdeology(faction.ideology.institutional)}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface ParliamentHemicycleProps {
  parliament: ParliamentState;
}

export function ParliamentHemicycle({ parliament }: ParliamentHemicycleProps) {
  const hasElections = parliament.electionIntervalWeeks > 0;
  const electionLabel = hasElections
    ? `Próximas elecciones: en ${parliament.weeksUntilElection} ${
        parliament.weeksUntilElection === 1 ? "semana" : "semanas"
      }`
    : "Sin elecciones periódicas";
  const singleChamberTitle =
    parliament.regimeType === "autocracy" ? "Facciones Internas / Consejo" : "Consejo";

  return (
    <section
      data-testid="congress-header"
      data-tour-id="congress-header"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Instituciones políticas
          </p>
          <h2 className="text-lg font-semibold text-slate-100">Congreso</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            data-testid="parliament-regime"
            className="rounded-full border border-sky-700/50 bg-sky-950/40 px-3 py-1 font-semibold text-sky-200"
          >
            {REGIME_LABELS[parliament.regimeType]}
          </span>
          <span
            data-testid="weeks-until-election"
            className="rounded-full border border-slate-700 bg-slate-800/60 px-3 py-1 text-slate-300"
          >
            {electionLabel}
          </span>
        </div>
      </div>

      <div
        data-testid="parliament-hemicycle"
        className="mt-4 grid gap-4 lg:grid-cols-2"
      >
        {parliament.hasUpperChamber ? (
          <>
            <ChamberPanel
              title="Cámara Baja"
              testId="chamber-lower"
              hemicycleTestId="hemicycle-lower"
              factions={parliament.factions}
              shareOf={(faction) => faction.lowerSeatsShare}
            />
            <ChamberPanel
              title="Cámara Alta"
              testId="chamber-upper"
              hemicycleTestId="hemicycle-upper"
              factions={parliament.factions}
              shareOf={(faction) => faction.upperSeatsShare}
            />
          </>
        ) : (
          <ChamberPanel
            title={singleChamberTitle}
            testId="chamber-single"
            hemicycleTestId="hemicycle-single"
            factions={parliament.factions}
            shareOf={(faction) =>
              parliament.regimeType === "autocracy"
                ? faction.lowerSeatsShare
                : faction.lowerSeatsShare || faction.upperSeatsShare
            }
          />
        )}
      </div>
    </section>
  );
}
