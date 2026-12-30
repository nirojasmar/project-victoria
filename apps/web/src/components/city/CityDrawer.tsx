import { useState } from "react";
import {
  DEFAULT_ENACTED_LAWS,
  ENGINE_CONFIG,
  REGION_TIER_SLOTS,
  computeMegaprojectCapacity,
  computeMegaprojectCostBillions,
  createDefaultMegaprojectCatalog,
  createDefaultUniqueMegaprojectCatalog,
  type CountryRuntimeState,
  type MegaprojectId,
  type RegionRuntimeState,
  type RegionTier,
  type RegionTrait,
  type WorldState,
} from "@victoria/engine";
import {
  formatBillionsUsd,
  formatDecimal,
  formatIndex,
  formatPercent,
} from "../../lib/formatters";
import {
  CityIllustration,
  MEGAPROJECT_PHASE_LABELS,
  TIER_ERA_NAMES,
  TRAIT_DESCRIPTIONS,
  TRAIT_LABELS,
} from "./CityIllustration";
import { ProjectBudgetBadge } from "../hud/ProjectBudgetBadge";
import { ProjectBuildModal } from "./ProjectBuildModal";

export interface CityDrawerProps {
  region: RegionRuntimeState;
  country: CountryRuntimeState;
  world: WorldState;
  isSimulating?: boolean;
  onStartMegaproject: (regionId: string, definitionId: MegaprojectId) => void | Promise<void>;
  onStartUniqueMegaproject?: (definitionId: string, regionId?: string) => Promise<void>;
  onCancelMegaproject: (regionId: string, instanceId: string) => void | Promise<void>;
  onClose: () => void;
}

function nextTierThreshold(tier: RegionTier) {
  const thresholds = ENGINE_CONFIG.regions.tierThresholds;
  switch (tier) {
    case 1:
      return thresholds[2];
    case 2:
      return thresholds[3];
    case 3:
      return thresholds[4];
    case 4:
      return thresholds[5];
    case 5:
      return undefined;
  }
}

function slotCountForTier(tier: RegionTier): number {
  switch (tier) {
    case 1:
      return REGION_TIER_SLOTS[1];
    case 2:
      return REGION_TIER_SLOTS[2];
    case 3:
      return REGION_TIER_SLOTS[3];
    case 4:
      return REGION_TIER_SLOTS[4];
    case 5:
      return REGION_TIER_SLOTS[5];
    default:
      return REGION_TIER_SLOTS[1];
  }
}

function nextTierValue(tier: RegionTier): RegionTier | undefined {
  switch (tier) {
    case 1:
      return 2;
    case 2:
      return 3;
    case 3:
      return 4;
    case 4:
      return 5;
    case 5:
      return undefined;
  }
}

/** Panel lateral contextual con la vista visual de la ciudad y sus megaproyectos. */
export function CityDrawer({
  region,
  country,
  world,
  isSimulating = false,
  onStartMegaproject,
  onStartUniqueMegaproject,
  onCancelMegaproject,
  onClose,
}: CityDrawerProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const catalog = createDefaultMegaprojectCatalog();
  const uniqueCatalog = createDefaultUniqueMegaprojectCatalog();
  const enactedLaws =
    world.politicsV2?.[country.id]?.enactedLaws ??
    country.politicsV2?.enactedLaws ??
    DEFAULT_ENACTED_LAWS;
  const discretePolicies =
    world.discretePolicies?.[country.id] ?? country.discretePolicies;
  const regions = country.regions ?? [region];
  const capacity = computeMegaprojectCapacity(country, discretePolicies, ENGINE_CONFIG);
  const activeCount = regions.reduce(
    (count, candidate) =>
      count + candidate.megaprojects.filter((project) => project.phase !== "completed").length,
    0,
  );
  const totalSlots = slotCountForTier(region.tier);
  const freeSlots = Math.max(0, totalSlots - region.megaprojects.length);
  const orderAlertThreshold = ENGINE_CONFIG.megaprojects.sabotageOrderThreshold;
  const threshold = nextTierThreshold(region.tier);
  const nextTier = nextTierValue(region.tier);
  const tierProgressPct =
    threshold === undefined
      ? 0
      : Math.min(100, (region.tierProgressWeeks / Math.max(1, threshold.requiredWeeks)) * 100);

  const traitSynergyNames = (trait: RegionTrait): string =>
    Object.values(catalog)
      .filter((definition) => definition.idealTraits.includes(trait))
      .map((definition) => definition.name)
      .join(", ");

  return (
    <aside
      data-testid="city-drawer"
      aria-label={`Panel de ciudad: ${region.name}`}
      className="flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto border-l border-slate-700 bg-slate-950 p-4 text-slate-100"
    >
      <header className="flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold">{region.name}</h2>
            {region.isCapital && (
              <span
                data-testid="region-capital-badge"
                className="rounded-full border border-amber-400/60 bg-amber-400/15 px-2 py-0.5 text-xs font-medium text-amber-200"
              >
                Capital
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-300" data-testid="region-tier-badge">
            Tier {region.tier} · {TIER_ERA_NAMES[region.tier]}
          </p>
          <p className="mt-0.5 text-xs text-slate-400">
            Peso poblacional: {formatPercent(region.populationWeight)}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar panel de ciudad"
          className="rounded-lg border border-slate-600 px-3 py-1 text-sm text-slate-300 hover:bg-slate-800"
        >
          Cerrar
        </button>
      </header>

      <CityIllustration region={region} />

      <section aria-label="Rasgos geográficos">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
          Rasgos geográficos
        </h3>
        <ul className="mt-2 flex flex-wrap gap-2">
          {region.traits.map((trait) => {
            const synergies = traitSynergyNames(trait);
            const tooltip = `${TRAIT_DESCRIPTIONS[trait]}${
              synergies.length > 0 ? ` Megaproyectos afines: ${synergies}.` : ""
            }`;
            return (
              <li
                key={trait}
                data-testid={`region-trait-${trait}`}
                title={tooltip}
                className="cursor-help rounded-full border border-slate-600 bg-slate-800/70 px-2.5 py-1 text-xs text-slate-200"
              >
                {TRAIT_LABELS[trait]}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Indicadores regionales" className="space-y-3">
        <div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-300">Desarrollo Privado</span>
            <span className="font-medium" data-testid="private-development-value">
              {formatIndex(region.privateDevelopment)} / 100
            </span>
          </div>
          <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-800">
            <div
              role="progressbar"
              aria-label="Desarrollo Privado"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={region.privateDevelopment}
              data-testid="private-development-bar"
              className="h-full rounded-full bg-emerald-400"
              style={{ width: `${Math.min(100, Math.max(0, region.privateDevelopment))}%` }}
            />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-300">Orden Regional</span>
            <span className="font-medium" data-testid="regional-order-value">
              {formatIndex(region.regionalOrder)} / 100
            </span>
          </div>
          <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-slate-800">
            <div
              role="progressbar"
              aria-label="Orden Regional"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={region.regionalOrder}
              data-testid="regional-order-bar"
              className={`h-full rounded-full ${
                region.regionalOrder < orderAlertThreshold ? "bg-red-500" : "bg-cyan-400"
              }`}
              style={{ width: `${Math.min(100, Math.max(0, region.regionalOrder))}%` }}
            />
          </div>
          {region.regionalOrder < orderAlertThreshold && (
            <p
              data-testid="regional-order-alert"
              className="mt-1 text-xs text-red-300"
            >
              Alerta: orden regional por debajo de {formatDecimal(orderAlertThreshold)}. Frena el
              desarrollo privado y dispara riesgo de sabotaje en obras.
            </p>
          )}
        </div>
      </section>

      <section
        aria-label="Progreso hacia el siguiente Tier"
        className="rounded-xl border border-slate-700 bg-slate-900/60 p-3"
        data-testid="tier-progress-section"
      >
        <h3 className="text-sm font-semibold">Progreso hacia el siguiente Tier</h3>
        {threshold === undefined || nextTier === undefined ? (
          <p className="mt-1 text-xs text-slate-300">
            Tier máximo alcanzado: {TIER_ERA_NAMES[region.tier]}.
          </p>
        ) : (
          <>
            <p className="mt-1 text-xs text-slate-300">
              Próximo nivel: Tier {nextTier} · {TIER_ERA_NAMES[nextTier]}
            </p>
            <ul className="mt-2 space-y-1 text-xs text-slate-400">
              <li data-testid="tier-req-development">
                Desarrollo Privado requerido: {formatIndex(threshold.minPrivateDevelopment)} / 100
              </li>
              <li data-testid="tier-req-infrastructure">
                Infraestructura requerida: {formatIndex(threshold.minInfrastructure)} / 100
              </li>
              <li data-testid="tier-req-year">
                Año mínimo:{" "}
                {threshold.minYear > 0 ? threshold.minYear : "cualquiera"}
              </li>
              <li data-testid="tier-req-weeks">
                Semanas de progreso: {region.tierProgressWeeks} / {threshold.requiredWeeks}
              </li>
            </ul>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                role="progressbar"
                aria-label="Progreso de Tier"
                aria-valuemin={0}
                aria-valuemax={threshold.requiredWeeks}
                aria-valuenow={Math.min(region.tierProgressWeeks, threshold.requiredWeeks)}
                data-testid="tier-progress-bar"
                className="h-full rounded-full bg-violet-400"
                style={{ width: `${tierProgressPct}%` }}
              />
            </div>
          </>
        )}
      </section>

      <section aria-label="Slots de megaproyectos" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            Megaproyectos ({region.megaprojects.length}/{totalSlots} slots)
          </h3>
          <span data-testid="national-capacity" className="text-xs text-slate-400">
            Capacidad nacional: {activeCount}/{capacity}
          </span>
        </div>

        {!modalOpen && <ProjectBudgetBadge country={country} world={world} />}

        {region.megaprojects.length === 0 && (
          <p className="text-xs text-slate-400">Esta ciudad aún no tiene megaproyectos.</p>
        )}

        {region.megaprojects.map((project) => {
          const definition =
            catalog[project.definitionId] ?? uniqueCatalog[String(project.definitionId)];
          if (!definition) return null;
          const weeklyCost = computeMegaprojectCostBillions(
            definition,
            country,
            enactedLaws,
            ENGINE_CONFIG,
          ).weeklyCostBillions;
          const completed = project.phase === "completed";
          return (
            <article
              key={project.instanceId}
              data-testid={`megaproject-slot-${project.instanceId}`}
              className="rounded-xl border border-slate-700 bg-slate-900/70 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold">{definition.name}</h4>
                  <p className="mt-0.5 text-xs text-slate-400" data-testid={`megaproject-phase-${project.instanceId}`}>
                    {MEGAPROJECT_PHASE_LABELS[project.phase]}
                  </p>
                </div>
                {project.hasIdealTraitBonus && (
                  <span
                    data-testid={`megaproject-slot-synergy-${project.instanceId}`}
                    className="rounded-full border border-emerald-500/60 bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300"
                  >
                    Sinergia +25 %
                  </span>
                )}
              </div>

              <div className="mt-2 flex items-center gap-2">
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div
                    role="progressbar"
                    aria-label={`Progreso de ${definition.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={project.progressPct}
                    data-testid={`megaproject-progress-${project.instanceId}`}
                    className="h-full rounded-full bg-cyan-400"
                    style={{ width: `${Math.min(100, Math.max(0, project.progressPct))}%` }}
                  />
                </div>
                <span className="text-xs text-slate-300" data-testid={`megaproject-progress-label-${project.instanceId}`}>
                  {formatIndex(project.progressPct)} %
                </span>
              </div>

              <p className="mt-2 text-xs text-slate-400">
                {completed
                  ? `Mantenimiento anual: ${formatPercent(definition.annualMaintenancePctGdp)} del PIB`
                  : `Costo semanal base: ${formatBillionsUsd(weeklyCost)}`}
              </p>

              {!completed && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-amber-300">
                    Cancelar solo devuelve{" "}
                    {formatPercent(ENGINE_CONFIG.megaprojects.cancellationRefundPct)} en Fase 1.
                  </p>
                  <button
                    type="button"
                    data-testid={`cancel-megaproject-${project.instanceId}`}
                    disabled={isSimulating}
                    onClick={() => {
                      void onCancelMegaproject(region.id, project.instanceId);
                    }}
                    className="rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-1 text-xs font-medium text-red-200 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
                  >
                    Cancelar obra
                  </button>
                </div>
              )}
            </article>
          );
        })}

        {Array.from({ length: freeSlots }, (_, index) => (
          <div
            key={`free-slot-${index}`}
            data-testid="free-megaproject-slot"
            className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400">Slot libre {index + 1}</span>
              <button
                type="button"
                data-testid="open-megaproject-modal"
                disabled={isSimulating}
                onClick={() => setModalOpen(true)}
                className="rounded-lg border border-cyan-500/60 bg-cyan-500/15 px-3 py-1 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
              >
                Construir megaproyecto
              </button>
            </div>
          </div>
        ))}
      </section>

      <ProjectBuildModal
        open={modalOpen}
        region={region}
        country={country}
        world={world}
        isSimulating={isSimulating}
        onConfirm={async (regionId, definitionId) => {
          await onStartMegaproject(regionId, definitionId);
          setModalOpen(false);
        }}
        {...(onStartUniqueMegaproject !== undefined ? { onStartUniqueMegaproject } : {})}
        onClose={() => setModalOpen(false)}
      />
    </aside>
  );
}
