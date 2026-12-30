import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_ENACTED_LAWS,
  ENGINE_CONFIG,
  MEGAPROJECT_IDS,
  STRATEGIC_RESOURCE_IDS,
  canStartMegaproject,
  canStartUniqueMegaproject,
  computeMegaprojectCapacity,
  computeMegaprojectCostBillions,
  createDefaultMegaprojectCatalog,
  createDefaultTechCatalog,
  createDefaultUniqueMegaprojectCatalog,
  type CountryRuntimeState,
  type MegaprojectEffects,
  type MegaprojectId,
  type RegionRuntimeState,
  type StrategicResourceId,
  type UniqueMegaprojectDefinition,
  type WorldState,
} from "@victoria/engine";
import {
  formatBillionsUsd,
  formatDecimal,
  formatIndex,
  formatPercent,
  formatSignedPercent,
  formatSignedPp,
} from "../../lib/formatters";
import { useGameStore } from "../../store/useGameStore";
import { ProjectBudgetBadge } from "../hud/ProjectBudgetBadge";

type BuildTab = "regional" | "unique";

export interface ProjectBuildModalProps {
  open: boolean;
  region: RegionRuntimeState;
  country: CountryRuntimeState;
  world: WorldState;
  isSimulating?: boolean;
  onConfirm: (regionId: string, definitionId: MegaprojectId) => void | Promise<void>;
  onStartUniqueMegaproject?: (definitionId: string, regionId?: string) => Promise<void>;
  onClose: () => void;
}

const EFFECT_LABELS: Record<keyof MegaprojectEffects, string> = {
  transport: "Transporte",
  energy: "Energía",
  telecom: "Telecomunicaciones",
  securityIndex: "Índice de seguridad",
  stability: "Estabilidad",
  governmentApproval: "Aprobación",
  investmentClimate: "Clima de inversión",
  gdpGrowthAnnual: "Crecimiento del PIB",
  inflationAnnual: "Inflación",
  taxCollection: "Recaudación fiscal",
  exportCapacity: "Capacidad exportadora",
  internalConflictSeverity: "Conflicto interno",
  regionalOrder: "Orden regional",
  privateDevelopment: "Desarrollo privado",
  tierProgress: "Progreso de Tier",
};

const INDEX_EFFECT_KEYS: ReadonlySet<keyof MegaprojectEffects> = new Set([
  "transport",
  "energy",
  "telecom",
  "securityIndex",
  "stability",
  "governmentApproval",
  "investmentClimate",
  "regionalOrder",
  "privateDevelopment",
]);

const RESOURCE_LABELS: Record<StrategicResourceId, string> = {
  energy: "Energía",
  critical_minerals: "Minerales críticos",
  semiconductors: "Semiconductores",
  strategic_food: "Alimentos estratégicos",
  advanced_tech: "Tecnología avanzada",
};

function formatEffectValue(key: keyof MegaprojectEffects, value: number): string {
  if (key === "gdpGrowthAnnual" || key === "inflationAnnual") {
    return `${formatSignedPercent(value)} anual`;
  }
  if (key === "taxCollection" || key === "exportCapacity" || key === "internalConflictSeverity") {
    return `${formatSignedPp(value)}`;
  }
  if (key === "tierProgress") {
    const sign = value > 0 ? "+" : "";
    return `${sign}${formatDecimal(value)} semanas de progreso de Tier`;
  }
  if (INDEX_EFFECT_KEYS.has(key)) {
    const sign = value > 0 ? "+" : "";
    return `${sign}${formatIndex(value)} pts`;
  }
  return `${formatDecimal(value)}`;
}

function EffectsList({ effects }: { effects: MegaprojectEffects }) {
  return (
    <div className="mt-3">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
        Efectos permanentes
      </p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-200">
        {(Object.keys(effects) as (keyof MegaprojectEffects)[]).map((key) => {
          const value = effects[key];
          if (value === undefined) return null;
          return (
            <li key={key}>
              {EFFECT_LABELS[key]}: {formatEffectValue(key, value)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Catálogo de construcción con pestañas separadas para proyectos regionales y Obras Únicas. */
export function ProjectBuildModal({
  open,
  region,
  country,
  world,
  isSimulating = false,
  onConfirm,
  onStartUniqueMegaproject,
  onClose,
}: ProjectBuildModalProps) {
  const [tab, setTab] = useState<BuildTab>("regional");
  const [pendingUnique, setPendingUnique] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const catalog = useMemo(() => createDefaultMegaprojectCatalog(), []);
  const uniqueCatalog = useMemo(() => createDefaultUniqueMegaprojectCatalog(), []);
  const techCatalog = useMemo(() => createDefaultTechCatalog(), []);
  const techById = useMemo(
    () => new Map(techCatalog.map((tech) => [tech.id, tech] as const)),
    [techCatalog],
  );

  if (!open) {
    return null;
  }

  const enactedLaws =
    world.politicsV2?.[country.id]?.enactedLaws ??
    country.politicsV2?.enactedLaws ??
    DEFAULT_ENACTED_LAWS;
  const discretePolicies =
    world.discretePolicies?.[country.id] ?? country.discretePolicies;
  const regions = country.regions ?? [region];
  const unlockedTechIds =
    world.technology?.[country.id]?.unlockedTechIds ?? country.unlockedTechIds ?? [];
  const capacity = computeMegaprojectCapacity(country, discretePolicies, ENGINE_CONFIG);
  const activeCount = regions.reduce(
    (count, candidate) =>
      count + candidate.megaprojects.filter((project) => project.phase !== "completed").length,
    0,
  );
  const context = {
    tick: world.tick,
    enactedLaws,
    catalog,
    uniqueCatalog,
    unlockedTechIds,
    ...(discretePolicies !== undefined ? { discretePolicies } : {}),
  };
  const regionName = (regionId: string): string =>
    regions.find((candidate) => candidate.id === regionId)?.name ?? regionId;
  const uniqueDefinitions = Object.values(uniqueCatalog)
    .filter((definition) => definition.countryId === country.id)
    .sort(
      (a, b) =>
        Number(b.regionId === region.id) - Number(a.regionId === region.id) ||
        a.era - b.era ||
        a.name.localeCompare(b.name),
    );

  async function handleStartUnique(definition: UniqueMegaprojectDefinition): Promise<void> {
    if (pendingUnique || isSimulating) return;
    setPendingUnique(true);
    try {
      const starter =
        onStartUniqueMegaproject ?? useGameStore.getState().startUniqueMegaproject;
      await starter(definition.id, region.id);
      onClose();
    } catch {
      // El store publica el error de la simulación; el modal permanece abierto.
    } finally {
      setPendingUnique(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/70 p-4 pt-10"
      data-testid="megaproject-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="megaproject-modal-title"
        className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="megaproject-modal-title" className="text-xl font-semibold">
              Megaproyectos · {region.name}
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Obras activas nacionales: {activeCount}/{capacity}. Cada sinergia con un rasgo
              regional ideal acelera la obra un {formatPercent(ENGINE_CONFIG.megaprojects.idealTraitSpeedBonus)} y
              amplifica sus efectos.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-600 px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
            aria-label="Cerrar catálogo de megaproyectos"
          >
            Cerrar
          </button>
        </div>

        <div className="mt-3">
          <ProjectBudgetBadge country={country} world={world} />
        </div>

        <div
          role="tablist"
          aria-label="Tipo de proyecto"
          className="mt-3 grid grid-cols-2 gap-1 rounded-xl border border-slate-700 bg-slate-950/60 p-1"
        >
          <button
            type="button"
            role="tab"
            id="project-tab-regional"
            aria-selected={tab === "regional"}
            aria-controls="project-panel-regional"
            data-testid="project-tab-regional"
            onClick={() => setTab("regional")}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "regional"
                ? "bg-sky-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            Proyectos Regionales
          </button>
          <button
            type="button"
            role="tab"
            id="project-tab-unique"
            aria-selected={tab === "unique"}
            aria-controls="project-panel-unique"
            data-testid="project-tab-unique"
            onClick={() => setTab("unique")}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
              tab === "unique"
                ? "bg-sky-600 text-white"
                : "text-slate-300 hover:bg-slate-800"
            }`}
          >
            Megaproyectos Únicos
          </button>
        </div>

        <div
          id="project-panel-regional"
          role="tabpanel"
          aria-labelledby="project-tab-regional"
          hidden={tab !== "regional"}
          className="mt-4 flex-1 space-y-3 overflow-y-auto pr-1"
        >
          {MEGAPROJECT_IDS.map((definitionId) => {
            const definition = catalog[definitionId];
            const check = canStartMegaproject(
              country,
              regions,
              { regionId: region.id, definitionId },
              context,
              ENGINE_CONFIG,
            );
            const baseCost = computeMegaprojectCostBillions(
              definition,
              country,
              enactedLaws,
              ENGINE_CONFIG,
            );
            const synergy =
              definition.idealTraits.some((trait) => region.traits.includes(trait)) ||
              (definition.requiresCapital === true && region.isCapital);
            const hasTraitBonus = definition.idealTraits.some((trait) => region.traits.includes(trait));
            const totalWeeks = check.ok ? check.totalWeeks : definition.baseDurationWeeks;
            const upfrontCost = check.ok ? check.upfrontCostBillions : baseCost.upfrontCostBillions;
            const weeklyCost = check.ok ? check.weeklyCostBillions : baseCost.weeklyCostBillions;

            return (
              <article
                key={definitionId}
                data-testid={`megaproject-option-${definitionId}`}
                className="rounded-xl border border-slate-700 bg-slate-950/60 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold">{definition.name}</h3>
                    <p className="mt-1 text-sm text-slate-400">{definition.description}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {hasTraitBonus && (
                      <span
                        data-testid={`megaproject-synergy-${definitionId}`}
                        title="El rasgo ideal acelera la obra +25 % y amplifica sus efectos +25 %."
                        className="rounded-full border border-emerald-500/60 bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300"
                      >
                        Sinergia +25 %
                      </span>
                    )}
                    {synergy && !hasTraitBonus && (
                      <span
                        data-testid={`megaproject-capital-synergy-${definitionId}`}
                        className="rounded-full border border-cyan-500/60 bg-cyan-500/15 px-2 py-0.5 text-xs font-medium text-cyan-300"
                      >
                        Capital habilitada
                      </span>
                    )}
                  </div>
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-300 sm:grid-cols-4">
                  <div>
                    <dt className="text-slate-500">Duración base</dt>
                    <dd>{definition.baseDurationWeeks} sem</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Duración estimada</dt>
                    <dd>{totalWeeks} sem</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Costo inicial</dt>
                    <dd>{formatBillionsUsd(upfrontCost)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Costo semanal est.</dt>
                    <dd>{formatBillionsUsd(weeklyCost)}</dd>
                  </div>
                </dl>

                <EffectsList effects={definition.effects} />

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  {check.ok ? (
                    <span className="text-xs text-emerald-300">Listo para iniciar obra</span>
                  ) : (
                    <span
                      data-testid={`megaproject-blocked-${definitionId}`}
                      className="text-xs text-amber-300"
                    >
                      {check.message}
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid={`confirm-megaproject-${definitionId}`}
                    disabled={!check.ok || isSimulating}
                    onClick={() => {
                      void onConfirm(region.id, definitionId);
                    }}
                    className="rounded-lg border border-emerald-500/60 bg-emerald-500/20 px-3 py-1.5 text-sm font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
                  >
                    Iniciar obra
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        <div
          id="project-panel-unique"
          role="tabpanel"
          aria-labelledby="project-tab-unique"
          hidden={tab !== "unique"}
          className="mt-4 flex-1 space-y-3 overflow-y-auto pr-1"
        >
          {uniqueDefinitions.length === 0 ? (
            <p className="text-sm text-slate-400">
              Este país no tiene Megaproyectos Únicos en el catálogo.
            </p>
          ) : (
            uniqueDefinitions.map((definition) => {
              const check = canStartUniqueMegaproject(
                country,
                world,
                regions,
                { definitionId: definition.id },
                context,
                ENGINE_CONFIG,
              );
              const cost = check.ok
                ? {
                    totalCostBillions: check.totalCostBillions,
                    upfrontCostBillions: check.upfrontCostBillions,
                    weeklyCostBillions: check.weeklyCostBillions,
                  }
                : computeMegaprojectCostBillions(definition, country, enactedLaws, ENGINE_CONFIG);
              const totalWeeks = check.ok ? check.totalWeeks : definition.baseDurationWeeks;
              const isAnchored = definition.regionId === region.id;
              const anchoredName = regionName(definition.regionId);
              const tech =
                definition.requiredTechId !== undefined
                  ? techById.get(definition.requiredTechId)
                  : undefined;
              const techUnlocked =
                definition.requiredTechId !== undefined &&
                unlockedTechIds.includes(definition.requiredTechId);
              const resourceLines = STRATEGIC_RESOURCE_IDS.flatMap((resourceId) => {
                const amount = definition.strategicResourceNeeds?.[resourceId];
                return amount !== undefined ? [`${RESOURCE_LABELS[resourceId]} ${formatIndex(amount)}`] : [];
              });
              const eraLabel = definition.historicalPost2000
                ? "Histórica"
                : definition.era === 2
                  ? "Futurista · Era II"
                  : "Futurista · Era I";
              const disabled = !check.ok || !isAnchored || isSimulating || pendingUnique;

              return (
                <article
                  key={definition.id}
                  data-testid={`unique-megaproject-option-${definition.id}`}
                  className="rounded-xl border border-slate-700 bg-slate-950/60 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold">{definition.name}</h3>
                      <p className="mt-1 text-sm text-slate-400">{definition.description}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <span className="rounded-full border border-violet-500/60 bg-violet-500/15 px-2 py-0.5 text-xs font-medium text-violet-200">
                        {eraLabel}
                      </span>
                      <span
                        data-testid={`unique-megaproject-anchor-${definition.id}`}
                        className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                          isAnchored
                            ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                            : "border-slate-600 bg-slate-800/70 text-slate-300"
                        }`}
                      >
                        {isAnchored ? "Anclada a esta región" : `Anclada a ${anchoredName}`}
                      </span>
                    </div>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-slate-300 sm:grid-cols-4">
                    <div>
                      <dt className="text-slate-500">Duración</dt>
                      <dd>{totalWeeks} sem</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Pago inicial</dt>
                      <dd data-testid={`unique-cost-upfront-${definition.id}`}>
                        {formatBillionsUsd(cost.upfrontCostBillions)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Costo semanal</dt>
                      <dd data-testid={`unique-cost-weekly-${definition.id}`}>
                        {formatBillionsUsd(cost.weeklyCostBillions)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Costo total</dt>
                      <dd data-testid={`unique-cost-total-${definition.id}`}>
                        {formatBillionsUsd(cost.totalCostBillions)}
                      </dd>
                    </div>
                  </dl>

                  <ul className="mt-3 space-y-1 text-xs text-slate-300">
                    <li>
                      Región anclada: <span className="text-slate-100">{anchoredName}</span>
                    </li>
                    {definition.requiredTechId !== undefined && (
                      <li data-testid={`unique-megaproject-tech-${definition.id}`}>
                        I+D requerida: {tech?.name ?? definition.requiredTechId} ·{" "}
                        <span className={techUnlocked ? "text-emerald-300" : "text-amber-300"}>
                          {techUnlocked ? "Desbloqueada" : "Bloqueada"}
                        </span>
                      </li>
                    )}
                    {definition.requiredLawId !== undefined && (
                      <li data-testid={`unique-megaproject-law-${definition.id}`}>
                        Ley requerida: {definition.requiredLawId}
                      </li>
                    )}
                    {resourceLines.length > 0 && (
                      <li data-testid={`unique-megaproject-resources-${definition.id}`}>
                        Recursos estratégicos: {resourceLines.join(" · ")}
                      </li>
                    )}
                    <li>
                      Mantenimiento anual: {formatPercent(definition.annualMaintenancePctGdp)} del PIB
                    </li>
                    <li>
                      <a
                        href={`#${definition.journalEntryId}`}
                        data-testid={`unique-megaproject-journal-${definition.id}`}
                        className="text-sky-300 underline decoration-sky-500/40 hover:text-sky-200"
                      >
                        Entrada de Journal: {definition.journalEntryId}
                      </a>
                    </li>
                  </ul>

                  <EffectsList effects={definition.effects} />

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    {check.ok && isAnchored ? (
                      <span className="text-xs text-emerald-300">Listo para iniciar obra</span>
                    ) : (
                      <span
                        data-testid={`unique-megaproject-blocked-${definition.id}`}
                        className="text-xs text-amber-300"
                      >
                        {!check.ok
                          ? check.message
                          : `Solo puede iniciarse desde ${anchoredName}`}
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid={`confirm-unique-megaproject-${definition.id}`}
                      disabled={disabled}
                      onClick={() => {
                        void handleStartUnique(definition);
                      }}
                      className="rounded-lg border border-emerald-500/60 bg-emerald-500/20 px-3 py-1.5 text-sm font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
                    >
                      Iniciar obra única
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
