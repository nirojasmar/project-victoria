import {
  RESOURCE_IDS,
  createDefaultResourceCatalogMap,
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createDefaultResourceStateMap,
  type ResourceId,
  type ResourcePolicy,
} from "@victoria/engine";
import { formatDecimal, formatIndex, formatPercent } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { NumericSlider } from "../common/NumericSlider";
import { PolicyPreviewCard } from "../common/PolicyPreviewCard";

const RESOURCE_CATALOG = createDefaultResourceCatalogMap();

const RESOURCE_LABELS: Record<ResourceId, string> = {
  food: "Alimentos",
  energy: "Energía",
  minerals: "Minerales",
  materials: "Materiales",
  machinery: "Maquinaria",
  pharma: "Farmacéuticos",
  electronics: "Electrónica",
  armaments: "Armamento",
};

const STANCE_LABELS: Record<ResourcePolicy["regulatoryStance"], string> = {
  restrict: "Restringir",
  neutral: "Neutral",
  promote: "Fomentar",
};

const STANCES: readonly ResourcePolicy["regulatoryStance"][] = [
  "restrict",
  "neutral",
  "promote",
];

const GROUPS: readonly {
  type: "primary" | "advanced";
  label: string;
  description: string;
}[] = [
  {
    type: "primary",
    label: "Primarios",
    description: "Recursos base que alimentan la producción y los encadenamientos industriales.",
  },
  {
    type: "advanced",
    label: "Avanzados",
    description: "Manufacturas que dependen de insumos primarios y enfrentan cuellos de botella.",
  },
];

function formatBalance(balance: number): string {
  if (Math.abs(balance) < 1e-9) return "Equilibrio 0,0";
  const sign = balance > 0 ? "+" : "-";
  const label = balance > 0 ? "Superávit" : "Déficit";
  return `${label} ${sign}${formatDecimal(Math.abs(balance))}`;
}

export function ResourcesTab() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const stagedPolicies = useGameStore(selectors.stagedPolicies);
  const stageResourcePolicy = useGameStore((state) => state.stageResourcePolicy);
  const resetStagedSection = useGameStore((state) => state.resetStagedSection);

  if (!world || !playerCountryId) return null;
  const country = world.countries[playerCountryId];
  if (!country) return null;

  const resources = world.resources?.[playerCountryId];
  const basePolicies = resources?.policies ?? createDefaultResourcePolicyMap();
  const states = resources?.states ?? createDefaultResourceStateMap();
  const prices = world.global.resourcePrices ?? createDefaultResourcePriceMap();
  const stagedResourcePolicies = stagedPolicies.resourcePolicies ?? {};
  const hasDraft = Object.keys(stagedResourcePolicies).length > 0;
  const aiManaged = world.cabinet?.[playerCountryId]?.industry_trade?.delegated === true;

  return (
    <section data-testid="resources-tab" data-tour-id="resources-tab" className="space-y-4">
      <header
        data-tour-id="resources-overview"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-100">
              Recursos y estímulos indirectos
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Producción, demanda, comercio y precios globales de los ocho recursos. Ajusta
              subsidios, postura regulatoria y aranceles por recurso; los cambios quedan en
              borrador hasta avanzar la semana.
            </p>
            {aiManaged ? (
              <p
                data-testid="ai-managed-resources"
                className="mt-1 text-[11px] font-medium text-sky-300"
              >
                Gestionado por Ministro IA
              </p>
            ) : null}
          </div>
          <button
            type="button"
            data-testid="resources-discard-draft"
            disabled={!hasDraft}
            onClick={() => resetStagedSection("resources")}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors enabled:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Descartar borrador
          </button>
        </div>
      </header>

      <div data-tour-id="resources-cards" className="space-y-4">
        {GROUPS.map((group) => {
          const groupIds = RESOURCE_IDS.filter(
            (id) => RESOURCE_CATALOG[id].type === group.type,
          );
          return (
            <section
              key={group.type}
              data-testid={`resources-group-${group.type}`}
              className="rounded-xl border border-slate-800 bg-slate-900 p-4"
            >
              <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                {group.label}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">{group.description}</p>
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {groupIds.map((id) => {
                  const label = RESOURCE_LABELS[id];
                  const catalog = RESOURCE_CATALOG[id];
                  const state = states[id];
                  const basePolicy = basePolicies[id];
                  const draft = stagedResourcePolicies[id];
                  const subsidy = draft?.subsidyPctGdp ?? basePolicy.subsidyPctGdp;
                  const stance = draft?.regulatoryStance ?? basePolicy.regulatoryStance;
                  const tariff = draft?.tariffRate ?? basePolicy.tariffRate;
                  const balance = state.production + state.netTrade - state.demand;
                  const requiredInputs = RESOURCE_IDS.filter(
                    (inputId) => (catalog.inputs[inputId] ?? 0) > 0,
                  );
                  const price = prices[id];

                  return (
                    <article
                      key={id}
                      data-testid={`resource-card-${id}`}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
                    >
                      <header className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-base font-semibold text-slate-100">{label}</h3>
                        <span
                          data-testid={`resource-price-${id}`}
                          className="text-xs tabular-nums text-slate-400"
                        >
                          Precio global {formatIndex(price)} · base {catalog.basePriceIndex}
                        </span>
                      </header>

                      <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                        <div className="rounded-md border border-slate-800 bg-slate-950 p-2">
                          <dt className="text-[11px] uppercase tracking-wider text-slate-500">
                            Producción
                          </dt>
                          <dd
                            data-testid={`resource-production-${id}`}
                            className="mt-0.5 font-semibold tabular-nums text-slate-100"
                          >
                            {formatDecimal(state.production)}
                          </dd>
                        </div>
                        <div className="rounded-md border border-slate-800 bg-slate-950 p-2">
                          <dt className="text-[11px] uppercase tracking-wider text-slate-500">
                            Demanda
                          </dt>
                          <dd
                            data-testid={`resource-demand-${id}`}
                            className="mt-0.5 font-semibold tabular-nums text-slate-100"
                          >
                            {formatDecimal(state.demand)}
                          </dd>
                        </div>
                        <div className="rounded-md border border-slate-800 bg-slate-950 p-2">
                          <dt className="text-[11px] uppercase tracking-wider text-slate-500">
                            Balance
                          </dt>
                          <dd
                            data-testid={`resource-balance-${id}`}
                            className={`mt-0.5 font-semibold tabular-nums ${
                              balance >= 0 ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {formatBalance(balance)}
                          </dd>
                        </div>
                      </dl>

                      {state.inputShortage > 0 ? (
                        <div
                          role="alert"
                          data-testid={`resource-shortage-${id}`}
                          className="mt-3 rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
                        >
                          <strong className="font-semibold text-amber-100">
                            Escasez de insumos: {formatPercent(state.inputShortage)}
                          </strong>
                          <p className="mt-0.5">
                            Insumos requeridos:{" "}
                            {requiredInputs.map((inputId) => RESOURCE_LABELS[inputId]).join(", ") ||
                              "ninguno"}
                            .
                          </p>
                        </div>
                      ) : null}

                      <div className="mt-4 space-y-3">
                        <NumericSlider
                          id={`resource-subsidy-${id}`}
                          label={`Subsidio a ${label} (% del PIB)`}
                          tooltip={`Subsidio productivo a ${label} como fracción del PIB. Acelera la capacidad instalada y eleva el gasto fiscal del país.`}
                          value={subsidy}
                          currentValue={basePolicy.subsidyPctGdp}
                          min={0}
                          max={1}
                          step={0.001}
                          precision={2}
                          testId={`resource-subsidy-${id}`}
                          onChange={(value) =>
                            stageResourcePolicy(id, { subsidyPctGdp: value })
                          }
                        />

                        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                          <label
                            htmlFor={`resource-stance-${id}`}
                            className="block text-sm font-medium text-slate-200"
                          >
                            Postura regulatoria · {label}
                          </label>
                          <select
                            id={`resource-stance-${id}`}
                            data-testid={`resource-stance-${id}`}
                            value={stance}
                            onChange={(event) =>
                              stageResourcePolicy(id, {
                                regulatoryStance: event.target
                                  .value as ResourcePolicy["regulatoryStance"],
                              })
                            }
                            className="mt-2 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
                          >
                            {STANCES.map((option) => (
                              <option key={option} value={option}>
                                {STANCE_LABELS[option]}
                              </option>
                            ))}
                          </select>
                          <p className="mt-1 text-xs text-slate-500">
                            Restringe, mantén neutral o fomenta la capacidad productiva de {label}.
                          </p>
                        </div>

                        <NumericSlider
                          id={`resource-tariff-${id}`}
                          label={`Arancel específico a ${label}`}
                          tooltip={`Arancel específico sobre ${label}. Encarece las importaciones netas y protege la producción local, con efecto sobre el comercio del recurso.`}
                          value={tariff}
                          currentValue={basePolicy.tariffRate}
                          min={0}
                          max={1}
                          step={0.001}
                          precision={2}
                          testId={`resource-tariff-${id}`}
                          onChange={(value) =>
                            stageResourcePolicy(id, { tariffRate: value })
                          }
                        />
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <div data-tour-id="resources-preview">
        <PolicyPreviewCard />
      </div>
    </section>
  );
}
