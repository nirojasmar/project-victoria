import { useState } from "react";
import {
  ENGINE_CONFIG,
  STRATEGIC_RESOURCE_IDS,
  createDefaultStrategicResourceCatalog,
  evaluateAiDiplomaticProposal,
  type CountryId,
  type DiplomaticAction,
  type ResourceAgreement,
  type ResourceAgreementStatus,
  type StrategicResourceId,
} from "@victoria/engine";
import { selectors, useGameStore } from "../../store/useGameStore";
import { formatDecimal, formatPercent } from "../../lib/formatters";
import { DiplomacyIcon, ResourcesIcon } from "../icons/GameIcons";

const RESOURCE_CATALOG = createDefaultStrategicResourceCatalog();
const RESOURCE_BY_ID = new Map(RESOURCE_CATALOG.map((definition) => [definition.id, definition]));
const PROPOSAL_VOLUME = 10;

type ResourceProposal = Extract<DiplomaticAction, { type: "proposeResourceAgreement" }>;

const AGREEMENT_STATUS_LABELS: Record<ResourceAgreementStatus, string> = {
  active: "Activo",
  expired: "Expirado",
  cancelled_embargo: "Cancelado por embargo",
  cancelled: "Cancelado",
};

function statusBadgeLabel(netBalance: number, epsilon: number): "Superávit" | "Equilibrado" | "Déficit" {
  if (netBalance > epsilon) return "Superávit";
  if (netBalance < -epsilon) return "Déficit";
  return "Equilibrado";
}

function buildResourceProposal(
  actorId: CountryId,
  supplierId: CountryId,
  resourceId: StrategicResourceId,
): ResourceProposal {
  return {
    type: "proposeResourceAgreement",
    actorId,
    supplierId,
    buyerId: actorId,
    resourceId,
    volume: PROPOSAL_VOLUME,
    durationWeeks: ENGINE_CONFIG.diplomacy.ai.resourceAgreementDurationWeeks,
    pricePremium: ENGINE_CONFIG.diplomacy.ai.resourceAgreementPricePremium,
  };
}

function agreementRole(agreement: ResourceAgreement, playerCountryId: CountryId): string {
  if (agreement.supplierId === playerCountryId) return "Proveedor";
  if (agreement.buyerId === playerCountryId) return "Comprador";
  return "Observador";
}

function signedDelta(delta: number): string {
  const value = formatDecimal(delta);
  return delta > 0 ? `+${value}` : value;
}

export function ResourcesPanel() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const applyDiplomaticAction = useGameStore((state) => state.applyDiplomaticAction);
  const [selectedResourceId, setSelectedResourceId] = useState<StrategicResourceId | null>(null);
  const [selectedSupplierId, setSelectedSupplierId] = useState<CountryId | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!world || !playerCountryId) {
    return (
      <div data-testid="resources-panel" className="p-4 text-sm text-slate-400">
        Datos de recursos estratégicos no disponibles.
      </div>
    );
  }

  const resources = world.strategicResources;
  const playerBalances = resources?.balancesByCountry[playerCountryId];
  if (!resources || !playerBalances) {
    return (
      <div data-testid="resources-panel" className="p-4 text-sm text-slate-400">
        Recursos estratégicos aún no inicializados.
      </div>
    );
  }

  const epsilon = ENGINE_CONFIG.strategicResources.conditionEpsilon;
  const playerName = world.countries[playerCountryId]?.name ?? playerCountryId;
  const countryName = (id: CountryId) => world.countries[id]?.name ?? id;
  const resourceName = (id: StrategicResourceId) => RESOURCE_BY_ID.get(id)?.name ?? id;
  const playerAgreements = resources.agreements.filter(
    (agreement) =>
      agreement.supplierId === playerCountryId || agreement.buyerId === playerCountryId,
  );

  const suppliersForSelected: CountryId[] = [];
  if (selectedResourceId !== null) {
    for (const countryId of world.countryOrder) {
      if (countryId === playerCountryId) continue;
      const country = world.countries[countryId];
      if (!country?.playable) continue;
      const balance = resources.balancesByCountry[countryId]?.[selectedResourceId];
      if (balance && balance.production - balance.demand > epsilon) {
        suppliersForSelected.push(countryId);
      }
    }
  }
  const activeSupplierId =
    selectedSupplierId !== null && suppliersForSelected.includes(selectedSupplierId)
      ? selectedSupplierId
      : (suppliersForSelected[0] ?? null);
  const selectedDefinition =
    selectedResourceId !== null ? RESOURCE_BY_ID.get(selectedResourceId) : undefined;
  const proposal =
    selectedResourceId !== null && activeSupplierId !== null
      ? buildResourceProposal(playerCountryId, activeSupplierId, selectedResourceId)
      : null;
  const evaluation =
    proposal !== null && world.diplomacy
      ? evaluateAiDiplomaticProposal(world, world.diplomacy, proposal, {
          strategicResourcesState: resources,
        })
      : null;

  const handleOpenProposal = (resourceId: StrategicResourceId) => {
    setSelectedResourceId(resourceId);
    setSelectedSupplierId(null);
    setFeedback(null);
    setError(null);
  };

  const handleConfirmProposal = async () => {
    if (!proposal || !selectedResourceId) return;
    const agreementCountBefore = resources.agreements.length;
    setSubmitting(true);
    setFeedback(null);
    setError(null);
    try {
      await applyDiplomaticAction(proposal);
      const updatedAgreements =
        useGameStore.getState().world?.strategicResources?.agreements.length ??
        agreementCountBefore;
      setFeedback(
        updatedAgreements > agreementCountBefore
          ? "Acuerdo firmado y activo."
          : "La otra parte rechazó la propuesta.",
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo enviar la propuesta.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="resources-panel" className="space-y-4 p-4 text-slate-100">
      <section>
        <div className="mb-2 flex items-center gap-2">
          <ResourcesIcon size={16} />
          <h3 className="text-sm font-semibold">Recursos estratégicos</h3>
        </div>
        <div className="grid grid-cols-1 gap-3 @[620px]:grid-cols-2">
          {STRATEGIC_RESOURCE_IDS.map((resourceId) => {
            const definition = RESOURCE_BY_ID.get(resourceId);
            const balance = playerBalances[resourceId];
            const badge = statusBadgeLabel(balance.netBalance, epsilon);
            const badgeClass =
              badge === "Superávit"
                ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-200"
                : badge === "Déficit"
                  ? "border-rose-500/50 bg-rose-500/10 text-rose-200"
                  : "border-slate-500/50 bg-slate-500/10 text-slate-200";
            const selected = selectedResourceId === resourceId;
            return (
              <article
                key={resourceId}
                data-testid={`resource-card-${resourceId}`}
                className={`rounded-lg border p-3 ${
                  selected
                    ? "border-sky-500/70 bg-sky-950/30"
                    : "border-slate-700/80 bg-slate-900/70"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-100">
                      {definition?.name ?? resourceId}
                    </h4>
                    <p className="mt-0.5 text-[10px] text-slate-400">
                      {definition?.unitLabel ?? "unidades"}
                    </p>
                  </div>
                  <span
                    data-testid={`resource-status-${resourceId}`}
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${badgeClass}`}
                  >
                    {badge}
                  </span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                  <div>
                    <dt className="text-slate-400">Producción</dt>
                    <dd className="text-slate-100">{formatDecimal(balance.production)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Demanda</dt>
                    <dd className="text-slate-100">{formatDecimal(balance.demand)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Importaciones por acuerdo</dt>
                    <dd className="text-slate-100">{formatDecimal(balance.agreementImports)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Importaciones de auto-mercado</dt>
                    <dd className="text-slate-100">{formatDecimal(balance.autoMarketImports)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Exportaciones por acuerdo</dt>
                    <dd className="text-slate-100">{formatDecimal(balance.agreementExports)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Balance neto</dt>
                    <dd className="text-slate-100">{formatDecimal(balance.netBalance)}</dd>
                  </div>
                </dl>
                <button
                  type="button"
                  data-testid={`resource-propose-${resourceId}`}
                  onClick={() => handleOpenProposal(resourceId)}
                  className="mt-2.5 w-full rounded-md border border-sky-500/60 bg-sky-500/10 px-2 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/20"
                >
                  Proponer acuerdo
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {selectedResourceId !== null && selectedDefinition ? (
        <section
          data-testid="resource-proposal-flow"
          className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3"
        >
          <div className="flex items-center gap-2">
            <DiplomacyIcon size={15} />
            <h3 className="text-sm font-semibold">
              Nuevo acuerdo bilateral de {selectedDefinition.name}
            </h3>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            {playerName} compra {selectedDefinition.name}. Volumen: {PROPOSAL_VOLUME}{" "}
            {selectedDefinition.unitLabel} · Duración:{" "}
            {ENGINE_CONFIG.diplomacy.ai.resourceAgreementDurationWeeks} semanas · Prima:{" "}
            {formatPercent(ENGINE_CONFIG.diplomacy.ai.resourceAgreementPricePremium)}.
          </p>

          <div data-testid="resource-suppliers" className="mt-3 space-y-2">
            <p className="text-[11px] font-medium text-slate-300">Países con superávit disponible</p>
            {suppliersForSelected.length === 0 ? (
              <p className="text-xs text-slate-500">No hay países jugables con superávit de este recurso.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 @[620px]:grid-cols-2">
                {suppliersForSelected.map((supplierId) => {
                  const balance = resources.balancesByCountry[supplierId]?.[selectedResourceId];
                  const active = activeSupplierId === supplierId;
                  return (
                    <button
                      key={supplierId}
                      type="button"
                      data-testid={`resource-supplier-${supplierId}`}
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedSupplierId(supplierId);
                        setFeedback(null);
                        setError(null);
                      }}
                      className={`rounded-md border p-2 text-left transition-colors ${
                        active
                          ? "border-sky-400 bg-sky-500/15"
                          : "border-slate-700 bg-slate-950/50 hover:border-slate-500"
                      }`}
                    >
                      <span className="block text-xs font-semibold text-slate-100">
                        {countryName(supplierId)}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-400">
                        Producción: {formatDecimal(balance?.production ?? 0)} · Demanda:{" "}
                        {formatDecimal(balance?.demand ?? 0)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {evaluation && proposal ? (
            <div
              data-testid="resource-proposal-preview"
              className="mt-3 rounded-md border border-slate-700 bg-slate-950/60 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-200">
                  Evaluación con {countryName(proposal.supplierId)}
                </p>
                <span
                  data-testid="resource-preview-accepted"
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                    evaluation.accepted
                      ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-200"
                      : "border-rose-500/60 bg-rose-500/10 text-rose-200"
                  }`}
                >
                  {evaluation.accepted ? "Aceptada" : "Rechazada"}
                </span>
              </div>
              <ul data-testid="resource-preview-factors" className="mt-2 space-y-1 text-[11px]">
                {evaluation.factors.map((factor) => (
                  <li key={factor.id} className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">{factor.label}</span>
                    <span
                      className={
                        factor.delta >= 0 ? "font-medium text-emerald-200" : "font-medium text-rose-200"
                      }
                    >
                      {signedDelta(factor.delta)}
                    </span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                data-testid="resource-confirm-proposal"
                disabled={submitting}
                onClick={() => void handleConfirmProposal()}
                className="mt-3 w-full rounded-md border border-emerald-500/60 bg-emerald-500/15 px-2 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? "Enviando..." : "Confirmar propuesta"}
              </button>
            </div>
          ) : null}

          {feedback ? (
            <p role="status" className="mt-2 text-xs text-sky-200">
              {feedback}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="mt-2 text-xs text-rose-200">
              {error}
            </p>
          ) : null}
        </section>
      ) : null}

      <section data-testid="resource-agreements" className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3">
        <h3 className="text-sm font-semibold">Acuerdos bilaterales del país</h3>
        {playerAgreements.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">Sin acuerdos estratégicos registrados.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {playerAgreements.map((agreement) => {
              const definition = RESOURCE_BY_ID.get(agreement.resourceId);
              return (
                <li
                  key={agreement.id}
                  data-testid={`resource-agreement-${agreement.id}`}
                  className="rounded-md border border-slate-700 bg-slate-950/50 p-2 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {definition?.name ?? agreement.resourceId}
                    </span>
                    <span className="rounded border border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-300">
                      {AGREEMENT_STATUS_LABELS[agreement.status]} · {agreementRole(agreement, playerCountryId)}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-300">
                    {countryName(agreement.supplierId)} → {countryName(agreement.buyerId)}
                  </p>
                  <p className="mt-1 text-slate-400">
                    Volumen: {formatDecimal(agreement.volume)} {definition?.unitLabel ?? "unidades"} ·
                    Restantes: {agreement.remainingWeeks} semanas · Prima:{" "}
                    {formatPercent(agreement.pricePremium)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
