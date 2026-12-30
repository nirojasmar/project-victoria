import { useEffect, useState } from "react";
import {
  ENGINE_CONFIG,
  TECH_BRANCHES,
  computeWeeklySciencePoints,
  createDefaultMacroReformCatalog,
  createDefaultMegaprojectCatalog,
  createDefaultTechCatalog,
  createDefaultUniqueMegaprojectCatalog,
  type CyberOpId,
  type TechBranch,
  type TechDefinition,
  type TechEra,
} from "@victoria/engine";
import { RAW_DYNAMIC_EVENTS } from "@victoria/data";
import { selectors, useGameStore } from "../../store/useGameStore";
import { formatDecimal } from "../../lib/formatters";
import {
  AlertIcon,
  BuildLensIcon,
  CyberIcon,
  ReformsIcon,
  ScienceIcon,
  TechIcon,
} from "../icons/GameIcons";

const TECH_CATALOG = createDefaultTechCatalog();
const TECH_BY_ID = new Map(TECH_CATALOG.map((tech) => [tech.id, tech]));
const LAW_BY_ID = createDefaultMacroReformCatalog();
const UNIQUE_MEGAPROJECT_BY_ID = createDefaultUniqueMegaprojectCatalog();
const MEGAPROJECT_BY_ID = createDefaultMegaprojectCatalog();
const EVENT_TITLE_BY_ID = new Map(RAW_DYNAMIC_EVENTS.events.map((event) => [event.id, event.title]));

const BRANCH_META: Record<TechBranch, { label: string; description: string }> = {
  economy_industry: {
    label: "Economía e Industria",
    description: "Redes productivas, energía y automatización industrial.",
  },
  society_state: {
    label: "Sociedad y Estado",
    description: "Instituciones, bienestar y nuevas formas de organización social.",
  },
  cyber_defense: {
    label: "Ciberdefensa",
    description: "Capacidad ofensiva y defensa del dominio digital.",
  },
};

const CYBER_OP_LABELS: Record<CyberOpId, string> = {
  tech_espionage: "Espionaje tecnológico",
  infra_sabotage: "Sabotaje de infraestructura",
  political_destabilization: "Desestabilización política",
};

const ERA_LABELS: Record<TechEra, string> = {
  1: "Era I — Digital",
  2: "Era II — IA y Fusión",
};

const ERA1_MILESTONE_IDS = TECH_CATALOG.filter(
  (tech) => tech.era === 1 && tech.nodeType === "milestone",
).map((tech) => tech.id);

function unlockLabels(tech: TechDefinition): Array<{ key: string; label: string }> {
  const labels: Array<{ key: string; label: string }> = [];
  for (const id of tech.unlocksLawIds) {
    labels.push({ key: `law-${id}`, label: `Ley: ${LAW_BY_ID[id]?.name ?? id}` });
  }
  for (const id of tech.unlocksUniqueMegaprojectIds) {
    labels.push({
      key: `unique-${id}`,
      label: `Obra única: ${UNIQUE_MEGAPROJECT_BY_ID[id]?.name ?? id}`,
    });
  }
  for (const id of tech.unlocksProjectUpgrades) {
    labels.push({
      key: `project-${id}`,
      label: `Mejora de proyecto: ${MEGAPROJECT_BY_ID[id]?.name ?? id}`,
    });
  }
  for (const op of tech.unlocksCyberOps) {
    labels.push({ key: `cyber-${op}`, label: `Operación ciber: ${CYBER_OP_LABELS[op]}` });
  }
  if (tech.triggersEventId) {
    labels.push({
      key: `event-${tech.triggersEventId}`,
      label: `Evento: ${EVENT_TITLE_BY_ID.get(tech.triggersEventId) ?? tech.triggersEventId}`,
    });
  }
  return labels;
}

function UnlockBadges({ tech }: { tech: TechDefinition }) {
  const labels = unlockLabels(tech);
  if (labels.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={`Desbloqueos de ${tech.name}`}>
      {labels.map((item) => (
        <li
          key={item.key}
          className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-950/60 px-1.5 py-0.5 text-[10px] leading-4 text-slate-300"
        >
          {item.key.startsWith("law-") ? <ReformsIcon size={11} /> : null}
          {item.key.startsWith("unique-") || item.key.startsWith("project-") ? (
            <BuildLensIcon size={11} />
          ) : null}
          {item.key.startsWith("cyber-") ? <CyberIcon size={11} /> : null}
          {item.key.startsWith("event-") ? <AlertIcon size={11} /> : null}
          {item.label}
        </li>
      ))}
    </ul>
  );
}

function TechCard({ tech }: { tech: TechDefinition }) {
  return (
    <div
      data-testid={`tech-offer-${tech.id}`}
      className="rounded-md border border-slate-700/80 bg-slate-900/60 p-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-semibold text-slate-100">{tech.name}</p>
        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
          {tech.nodeType === "milestone" ? "Hito" : "Emergente"}
        </span>
      </div>
      <p className="mt-1 text-[11px] leading-4 text-slate-400">{tech.description}</p>
      <p className="mt-1.5 text-[11px] text-slate-300">
        Coste: {formatDecimal(tech.researchCost)} p
      </p>
      <div className="mt-1.5">
        <UnlockBadges tech={tech} />
      </div>
    </div>
  );
}

export function TechPanel() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const selectTech = useGameStore((state) => state.selectTech);
  const techState = world && playerCountryId ? world.technology?.[playerCountryId] : undefined;
  const currentEra: TechEra = techState?.currentEra ?? 1;
  const [selectedEra, setSelectedEra] = useState<TechEra>(currentEra);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedEra(currentEra);
  }, [currentEra]);

  if (!world || !playerCountryId || !techState) {
    return (
      <div data-testid="tech-panel" className="p-4 text-sm text-slate-400">
        Datos tecnológicos no disponibles para este país.
      </div>
    );
  }

  const playerCountry = world.countries[playerCountryId];
  if (!playerCountry) {
    return (
      <div data-testid="tech-panel" className="p-4 text-sm text-slate-400">
        País no disponible.
      </div>
    );
  }

  const unlocked = new Set(techState.unlockedTechIds);
  const science = computeWeeklySciencePoints(playerCountry, {
    unlockedTechIds: techState.unlockedTechIds,
  });
  const milestonesRequired = ENGINE_CONFIG.technology.milestonesRequiredForEra2;
  const era1MilestonesCompleted = ERA1_MILESTONE_IDS.filter((id) => unlocked.has(id)).length;
  const selectedEraMilestones = TECH_CATALOG.filter(
    (tech) => tech.era === selectedEra && tech.nodeType === "milestone",
  );

  const runSelectTech = async (branch: TechBranch, techId: string) => {
    setSubmitting(techId);
    setError(null);
    try {
      await selectTech(branch, techId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo iniciar la investigación.");
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div data-testid="tech-panel" className="space-y-4 p-4 text-slate-100">
      <section className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-400">Era actual</p>
            <p className="text-sm font-semibold text-sky-200">{ERA_LABELS[currentEra]}</p>
          </div>
          <div className="flex gap-1.5" role="group" aria-label="Selector de era">
            {([1, 2] as const).map((era) => (
              <button
                key={era}
                type="button"
                data-testid={`tech-era-${era}`}
                aria-pressed={selectedEra === era}
                onClick={() => setSelectedEra(era)}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  selectedEra === era
                    ? "border-sky-400 bg-sky-500/20 text-sky-100"
                    : "border-slate-700 bg-slate-900/60 text-slate-300 hover:border-slate-500"
                }`}
              >
                {ERA_LABELS[era]}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
          <span data-testid="tech-science-weekly" className="inline-flex items-center gap-1.5">
            <ScienceIcon size={14} />
            Ciencia semanal: {formatDecimal(science.sciencePointsPerWeek)} p
          </span>
          <span data-testid="tech-milestone-progress">
            Hitos de Era I completados para ascender: {Math.min(era1MilestonesCompleted, milestonesRequired)}/
            {milestonesRequired}
          </span>
        </div>
        <div className="mt-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Progreso de hitos de {ERA_LABELS[selectedEra]}</span>
            <span>
              {selectedEraMilestones.filter((tech) => unlocked.has(tech.id)).length}/
              {selectedEraMilestones.length}
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-2 @[620px]:grid-cols-4" data-testid="tech-milestone-bar">
            {selectedEraMilestones.map((tech) => {
              const done = unlocked.has(tech.id);
              return (
                <div
                  key={tech.id}
                  data-testid={`tech-milestone-${tech.id}`}
                  className={`rounded-md border px-2 py-1.5 text-[11px] ${
                    done
                      ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-100"
                      : "border-slate-700 bg-slate-950/50 text-slate-400"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${done ? "bg-emerald-400" : "bg-slate-600"}`}
                    />
                    <span className="font-medium leading-4">{tech.name}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {error ? (
        <p role="alert" className="rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {error}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 @[620px]:grid-cols-2 @[720px]:grid-cols-3">
        {TECH_BRANCHES.map((branch) => {
          const active = techState.activeResearchByBranch[branch];
          const activeTech = active ? TECH_BY_ID.get(active.techId) : undefined;
          const offered = techState.offeredChoicesByBranch[branch]
            .map((id) => TECH_BY_ID.get(id))
            .filter((tech): tech is TechDefinition => tech !== undefined);
          const progressPct =
            active && activeTech
              ? Math.min(100, Math.max(0, (active.progressPoints / activeTech.researchCost) * 100))
              : 0;
          return (
            <section
              key={branch}
              data-testid={`tech-branch-${branch}`}
              className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3"
            >
              <div className="flex items-start gap-2">
                <span className="mt-0.5 text-sky-300">
                  <TechIcon size={15} />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">{BRANCH_META[branch].label}</h3>
                  <p className="text-[11px] leading-4 text-slate-400">{BRANCH_META[branch].description}</p>
                </div>
              </div>

              {active && activeTech ? (
                <div className="mt-3 rounded-md border border-sky-500/40 bg-sky-950/30 p-2.5">
                  <p className="text-[10px] uppercase tracking-wide text-sky-300">Investigación activa</p>
                  <p className="mt-0.5 text-xs font-semibold text-slate-100">{activeTech.name}</p>
                  <div className="mt-2 h-2 overflow-hidden rounded bg-slate-800">
                    <div
                      data-testid={`tech-progress-${branch}`}
                      className="h-full rounded bg-sky-400"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-300">
                    {formatDecimal(active.progressPoints)} / {formatDecimal(activeTech.researchCost)} p
                  </p>
                  <div className="mt-1.5">
                    <UnlockBadges tech={activeTech} />
                  </div>
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  <p className="text-[11px] text-slate-400">Opciones ofrecidas (3)</p>
                  {offered.map((tech) => (
                    <div key={tech.id}>
                      <TechCard tech={tech} />
                      <button
                        type="button"
                        data-testid={`tech-start-${tech.id}`}
                        disabled={submitting !== null}
                        onClick={() => void runSelectTech(branch, tech.id)}
                        className="mt-1.5 w-full rounded-md border border-sky-500/60 bg-sky-500/15 px-2 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {submitting === tech.id ? "Iniciando..." : "Iniciar investigación"}
                      </button>
                    </div>
                  ))}
                  {offered.length === 0 ? (
                    <p className="text-xs text-slate-500">Sin opciones disponibles en esta rama.</p>
                  ) : null}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
