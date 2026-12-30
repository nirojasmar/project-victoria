import { useState } from "react";
import {
  TECH_BRANCHES,
  computeMegaprojectWeeklyCosts,
  type CountryTechnologyState,
  type TechBranch,
} from "@victoria/engine";
import { formatBillionsUsd } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { ChevronIcon } from "../icons/GameIcons";

const BRANCH_LABELS: Record<TechBranch, string> = {
  economy_industry: "Economía e Industria",
  society_state: "Sociedad y Estado",
  cyber_defense: "Ciberdefensa",
};

const PHASE_LABELS: Record<string, string> = {
  phase_1_licensing: "Licencias",
  phase_2_construction: "Construcción",
  phase_3_commissioning: "Comisionamiento",
  study: "Estudio",
  debate: "Debate",
  vote: "Votación",
};

function phaseLabel(value: string): string {
  return PHASE_LABELS[value] ?? value;
}

function ScienceRows({ tech }: { tech: CountryTechnologyState | undefined }) {
  if (!tech) {
    return <p className="text-[10px] text-slate-500">Sin datos de ciencia</p>;
  }
  return (
    <ul className="space-y-1">
      {TECH_BRANCHES.map((branch) => {
        const active = tech.activeResearchByBranch[branch];
        return (
          <li key={branch} className="flex items-start justify-between gap-2 text-[10px]">
            <span className="min-w-0 truncate text-slate-400">{BRANCH_LABELS[branch]}</span>
            <span className="shrink-0 text-right font-medium text-slate-200">
              {active ? `${active.techId} · ${Math.round(active.progressPoints)} p` : "Sin investigación"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function RightOutliner() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const [collapsed, setCollapsed] = useState(false);

  if (!world || !playerCountryId) return null;
  const country = world.countries[playerCountryId];
  if (!country) return null;

  const regions = country.regions ?? [];
  const activeProjects = regions.flatMap((region) =>
    region.megaprojects
      .filter((project) => project.phase !== "completed")
      .map((project) => ({ project, regionName: region.name })),
  );
  const weeklyCosts =
    activeProjects.length > 0
      ? computeMegaprojectWeeklyCosts(country, regions)
      : { weeklyConstructionCostBillions: 0, weeklyMaintenanceCostBillions: 0 };
  const politics = world.politicsV2?.[playerCountryId] ?? country.politicsV2;
  const activeReform = politics?.activeReform;
  const tech = world.technology?.[playerCountryId];
  const journalEntries = country.journalEntries.filter((entry) => entry.status === "active");
  const cyberOps = (world.cyber?.byCountry[playerCountryId]?.activeOperations ?? []).filter(
    (operation) => operation.status === "active",
  );
  const recentCompleted = regions
    .flatMap((region) => region.megaprojects)
    .filter((project) => project.phase === "completed" && project.completedTick !== undefined)
    .sort((a, b) => (b.completedTick ?? 0) - (a.completedTick ?? 0))
    .slice(0, 2);

  return (
    <aside
      data-testid="right-outliner"
      aria-label="Outliner de estado"
      className="pointer-events-auto fixed right-0 top-12 z-30 max-h-[calc(100vh-4rem)] w-64 overflow-y-auto border-l border-slate-800/90 bg-slate-950/90 p-2 text-slate-200 backdrop-blur"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-sky-400">
          Outliner
        </span>
        <button
          type="button"
          data-testid="right-outliner-toggle"
          aria-label={collapsed ? "Expandir outliner" : "Colapsar outliner"}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
          className="flex h-6 w-6 items-center justify-center rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
        >
          <span className={collapsed ? "rotate-180" : ""}>
            <ChevronIcon size={12} />
          </span>
        </button>
      </div>

      {!collapsed ? (
        <div className="mt-2 space-y-2.5">
          <section data-testid="outliner-projects">
            <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              Obras en curso
            </h3>
            {activeProjects.length === 0 ? (
              <p className="text-[10px] text-slate-500">Sin obras activas</p>
            ) : (
              <>
                <p className="mb-1 text-[9px] text-slate-400">
                  Coste semanal del motor: {formatBillionsUsd(weeklyCosts.weeklyConstructionCostBillions)}/sem
                </p>
                <ul className="space-y-1">
                  {activeProjects.map(({ project, regionName }) => (
                    <li key={project.instanceId} data-testid={`outliner-project-${project.instanceId}`}>
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="min-w-0 truncate font-medium text-slate-100" title={project.definitionId}>
                          {project.definitionId}
                        </span>
                        <span className="shrink-0 tabular-nums text-sky-300">
                          {Math.round(project.progressPct)}%
                        </span>
                      </div>
                      <p className="text-[9px] text-slate-500">
                        {regionName} · {phaseLabel(project.phase)}
                        {project.kind === "unique_megaproject" ? " · Única" : ""}
                      </p>
                      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-sky-500"
                          style={{ width: `${Math.min(100, Math.max(0, project.progressPct))}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section data-testid="outliner-reform">
            <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              Reforma activa
            </h3>
            {activeReform ? (
              <p className="text-[10px] text-slate-200">
                {activeReform.lawId} · {phaseLabel(activeReform.phase)}{" "}
                <span className="text-slate-500">
                  ({activeReform.weeksInPhase}/{activeReform.targetPhaseWeeks} sem.)
                </span>
              </p>
            ) : (
              <p className="text-[10px] text-slate-500">Sin reforma en trámite</p>
            )}
          </section>

          <section data-testid="outliner-science">
            <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              Ciencia activa
            </h3>
            <ScienceRows tech={tech} />
          </section>

          <section data-testid="outliner-journal">
            <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              Journal fijado
            </h3>
            {journalEntries.length === 0 ? (
              <p className="text-[10px] text-slate-500">Sin entradas activas</p>
            ) : (
              <ul className="space-y-1">
                {journalEntries.slice(0, 3).map((entry) => (
                  <li key={entry.id} className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="min-w-0 truncate text-slate-300">{entry.title}</span>
                    <span className="shrink-0 tabular-nums text-slate-400">
                      {Math.round(entry.progressPct)}%
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section data-testid="outliner-cyber">
            <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
              Operaciones Ciber
            </h3>
            {cyberOps.length === 0 ? (
              <p className="text-[10px] text-slate-500">Sin operaciones activas</p>
            ) : (
              <ul className="space-y-1">
                {cyberOps.slice(0, 3).map((operation) => (
                  <li key={operation.id} className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="min-w-0 truncate text-slate-300">
                      {operation.opType} → {operation.targetCountryId}
                    </span>
                    <span className="shrink-0 tabular-nums text-fuchsia-300">
                      {Math.round(operation.progressPct)}%
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {recentCompleted.length > 0 ? (
            <section data-testid="outliner-completed">
              <h3 className="mb-1 text-[9px] font-semibold uppercase tracking-wide text-slate-500">
                Últimas obras terminadas
              </h3>
              <ul className="space-y-0.5">
                {recentCompleted.map((project) => (
                  <li key={project.instanceId} className="truncate text-[10px] text-emerald-300">
                    {project.definitionId}
                    {project.completedTick !== undefined
                      ? ` · S${project.completedTick}`
                      : ""}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
