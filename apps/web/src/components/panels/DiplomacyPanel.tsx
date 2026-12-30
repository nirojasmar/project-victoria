import { useState } from "react";
import {
  CYBER_OP_IDS,
  assessCyberAttributionRisk,
  createDefaultStrategicResourceCatalog,
  createDefaultTechCatalog,
  evaluateAiDiplomaticProposal,
  getBilateralRelation,
  type AllianceType,
  type CountryId,
  type CyberAttributionRiskLabel,
  type CyberDefensePosture,
  type CyberOpId,
  type DiplomaticAction,
  type DiplomaticStatus,
} from "@victoria/engine";
import { selectors, useGameStore } from "../../store/useGameStore";
import { formatDecimal, formatPercent } from "../../lib/formatters";
import { CyberIcon, DiplomacyIcon, ResourcesIcon } from "../icons/GameIcons";

const TECH_BY_ID = new Map(createDefaultTechCatalog().map((tech) => [tech.id, tech]));
const RESOURCE_BY_ID = new Map(
  createDefaultStrategicResourceCatalog().map((definition) => [definition.id, definition]),
);

const STATUS_LABELS: Record<DiplomaticStatus, string> = {
  neutral: "Neutral",
  economic_alliance: "Alianza económica",
  defense_pact: "Pacto de defensa",
  embargoed: "Embargado",
  rival: "Rival",
};

const ALLIANCE_LABELS: Record<AllianceType, string> = {
  economic_alliance: "Alianza económica",
  defense_pact: "Pacto de defensa",
};

const POSTURES: ReadonlyArray<{ id: CyberDefensePosture; label: string }> = [
  { id: "minimal", label: "Mínima" },
  { id: "standard", label: "Estándar" },
  { id: "hardened", label: "Blindada" },
];

const CYBER_OP_META: Record<CyberOpId, { label: string; description: string }> = {
  tech_espionage: {
    label: "Espionaje tecnológico",
    description: "Sustrae conocimiento científico y tecnológico del objetivo.",
  },
  infra_sabotage: {
    label: "Sabotaje de infraestructura",
    description: "Degrada temporalmente infraestructura crítica enemiga.",
  },
  political_destabilization: {
    label: "Desestabilización política",
    description: "Presiona de forma encubierta la estabilidad política del objetivo.",
  },
};

const RISK_LABELS: Record<CyberAttributionRiskLabel, string> = {
  low: "Riesgo bajo",
  moderate: "Riesgo moderado",
  high: "Riesgo alto",
  extreme: "Riesgo extremo",
};

const ALLIANCE_TYPES: readonly AllianceType[] = ["economic_alliance", "defense_pact"];

function signedDelta(delta: number): string {
  const value = formatDecimal(delta);
  return delta > 0 ? `+${value}` : value;
}

function ProposalPreview({
  evaluation,
  testId,
}: {
  evaluation: ReturnType<typeof evaluateAiDiplomaticProposal>;
  testId: string;
}) {
  return (
    <div data-testid={testId} className="mt-2 rounded-md border border-slate-700 bg-slate-950/60 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-slate-300">Evaluación de la otra parte</span>
        <span
          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
            evaluation.accepted
              ? "border-emerald-500/60 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/60 bg-rose-500/10 text-rose-200"
          }`}
        >
          {evaluation.accepted ? "Aceptada" : "Rechazada"}
        </span>
      </div>
      <ul className="mt-2 space-y-1 text-[11px]">
        {evaluation.factors.map((factor) => (
          <li key={factor.id} className="flex items-center justify-between gap-2">
            <span className="text-slate-400">{factor.label}</span>
            <span className={factor.delta >= 0 ? "font-medium text-emerald-200" : "font-medium text-rose-200"}>
              {signedDelta(factor.delta)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DiplomacyPanel() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const focusedCountryId = useGameStore(selectors.focusedCountryId);
  const setFocusedCountryId = useGameStore((state) => state.setFocusedCountryId);
  const applyDiplomaticAction = useGameStore((state) => state.applyDiplomaticAction);
  const applyCyberAction = useGameStore((state) => state.applyCyberAction);

  const [allianceType, setAllianceType] = useState<AllianceType>("economic_alliance");
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!world || !playerCountryId) {
    return (
      <div data-testid="diplomacy-panel" className="p-4 text-sm text-slate-400">
        Datos diplomáticos no disponibles.
      </div>
    );
  }

  const foreignPlayableIds = world.countryOrder.filter((countryId) => {
    if (countryId === playerCountryId) return false;
    return world.countries[countryId]?.playable === true;
  });
  const targetId: CountryId | null =
    focusedCountryId !== null &&
    focusedCountryId !== playerCountryId &&
    world.countries[focusedCountryId] !== undefined
      ? focusedCountryId
      : (foreignPlayableIds[0] ?? null);
  const targetCountry = targetId !== null ? world.countries[targetId] : undefined;

  if (targetId === null || !targetCountry || !world.diplomacy) {
    return (
      <div data-testid="diplomacy-panel" className="p-4 text-sm text-slate-400">
        No hay país objetivo disponible para diplomacia.
      </div>
    );
  }

  const playerCountry = world.countries[playerCountryId];
  if (!playerCountry) {
    return (
      <div data-testid="diplomacy-panel" className="p-4 text-sm text-slate-400">
        País no disponible.
      </div>
    );
  }

  const diplomacy = world.diplomacy;
  const relation = getBilateralRelation(diplomacy, playerCountryId, targetId);
  const countryName = (id: CountryId) => world.countries[id]?.name ?? id;
  const playerOverlord = diplomacy.overlordsByVassal[playerCountryId];
  const targetVassal = diplomacy.overlordsByVassal[targetId];
  const isVassalage =
    playerOverlord !== undefined || targetVassal !== undefined || relation.overlordId !== undefined;
  const statusLabel = isVassalage ? "Vasallo / Soberano" : STATUS_LABELS[relation.status];
  const targetAgreements = (world.strategicResources?.agreements ?? []).filter(
    (agreement) =>
      agreement.status === "active" &&
      ((agreement.supplierId === playerCountryId && agreement.buyerId === targetId) ||
        (agreement.supplierId === targetId && agreement.buyerId === playerCountryId)),
  );
  const isEmbargoedByPlayer = relation.embargoedBy?.includes(playerCountryId) ?? false;

  const allianceProposal: DiplomaticAction = {
    type: "proposeAlliance",
    actorId: playerCountryId,
    targetId,
    allianceType,
  };
  const allianceEvaluation = evaluateAiDiplomaticProposal(world, diplomacy, allianceProposal);

  const independenceEvaluation =
    playerOverlord !== undefined
      ? evaluateAiDiplomaticProposal(world, diplomacy, {
          type: "requestIndependence",
          vassalId: playerCountryId,
          overlordId: playerOverlord,
        })
      : null;

  const playerCyber = world.cyber?.byCountry[playerCountryId];
  const targetCyber = world.cyber?.byCountry[targetId];
  const playerTechState = world.technology?.[playerCountryId];
  const unlockedTechIds = new Set<string>([
    ...(playerTechState?.unlockedTechIds ?? []),
    ...(playerCountry.unlockedTechIds ?? []),
  ]);
  const unlockedCyberOps = new Set<CyberOpId>();
  for (const techId of unlockedTechIds) {
    for (const op of TECH_BY_ID.get(techId)?.unlocksCyberOps ?? []) {
      unlockedCyberOps.add(op);
    }
  }

  const runDiplomatic = async (action: DiplomaticAction, key: string) => {
    setSubmitting(key);
    setFeedback(null);
    setError(null);
    try {
      await applyDiplomaticAction(action);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo completar la acción diplomática.");
    } finally {
      setSubmitting(null);
    }
  };

  const handleProposeAlliance = async () => {
    setSubmitting("alliance");
    setFeedback(null);
    setError(null);
    try {
      await applyDiplomaticAction(allianceProposal);
      const updated = useGameStore.getState().world;
      const updatedRelation = updated?.diplomacy
        ? getBilateralRelation(updated.diplomacy, playerCountryId, targetId)
        : null;
      setFeedback(
        updatedRelation?.status === allianceType
          ? `${ALLIANCE_LABELS[allianceType]} aceptada.`
          : `${ALLIANCE_LABELS[allianceType]} rechazada por ${countryName(targetId)}.`,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo proponer la alianza.");
    } finally {
      setSubmitting(null);
    }
  };

  const handleEmbargoToggle = async () => {
    const action: DiplomaticAction = isEmbargoedByPlayer
      ? { type: "liftEmbargo", actorId: playerCountryId, targetId }
      : { type: "imposeEmbargo", actorId: playerCountryId, targetId };
    await runDiplomatic(action, "embargo");
  };

  const handleCyberPosture = async (posture: CyberDefensePosture) => {
    setSubmitting(`posture-${posture}`);
    setFeedback(null);
    setError(null);
    try {
      await applyCyberAction({ type: "setCyberPosture", actorId: playerCountryId, posture });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo cambiar la postura cibernética.");
    } finally {
      setSubmitting(null);
    }
  };

  const handleLaunchCyber = async (opType: CyberOpId) => {
    setSubmitting(`cyber-${opType}`);
    setFeedback(null);
    setError(null);
    try {
      await applyCyberAction({
        type: "launchCyberOperation",
        actorId: playerCountryId,
        targetCountryId: targetId,
        opType,
      });
      setFeedback(`Operación lanzada contra ${countryName(targetId)}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo lanzar la operación cibernética.");
    } finally {
      setSubmitting(null);
    }
  };

  const handleCancelCyber = async (operationId: string) => {
    setSubmitting(`cancel-${operationId}`);
    setFeedback(null);
    setError(null);
    try {
      await applyCyberAction({
        type: "cancelCyberOperation",
        actorId: playerCountryId,
        operationId,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo cancelar la operación.");
    } finally {
      setSubmitting(null);
    }
  };

  const cyberAtCapacity =
    playerCyber !== undefined && playerCyber.activeOperations.length >= playerCyber.maxActiveOperations;

  return (
    <div data-testid="diplomacy-panel" className="space-y-4 p-4 text-slate-100">
      <section className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <DiplomacyIcon size={16} />
            <h3 className="text-sm font-semibold">Relación bilateral</h3>
          </div>
          <select
            data-testid="diplomacy-country-select"
            aria-label="País objetivo"
            value={targetId}
            onChange={(event) => setFocusedCountryId(event.target.value as CountryId)}
            className="rounded-md border border-slate-600 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          >
            {foreignPlayableIds.map((countryId) => (
              <option key={countryId} value={countryId}>
                {countryName(countryId)}
              </option>
            ))}
          </select>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 @[620px]:grid-cols-3">
          <div className="rounded-md border border-slate-700 bg-slate-950/50 p-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-400">País objetivo</p>
            <p className="mt-0.5 text-xs font-semibold text-slate-100">{targetCountry.name}</p>
          </div>
          <div className="rounded-md border border-slate-700 bg-slate-950/50 p-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-400">Relación</p>
            <p data-testid="diplomacy-relation-score" className="mt-0.5 text-xs font-semibold text-slate-100">
              {formatDecimal(relation.score)} / 100
            </p>
            <p className="text-[10px] text-slate-400">
              Confianza:{" "}
              <span data-testid="diplomacy-relation-trust">{formatDecimal(relation.trust)}</span> / 100
            </p>
          </div>
          <div className="rounded-md border border-slate-700 bg-slate-950/50 p-2">
            <p className="text-[10px] uppercase tracking-wide text-slate-400">Estatus</p>
            <p data-testid="diplomacy-relation-status" className="mt-0.5 text-xs font-semibold text-sky-200">
              {statusLabel}
            </p>
            {relation.activeMission ? (
              <p className="text-[10px] text-slate-400">
                Misión activa: {relation.activeMission === "improve" ? "Mejorar" : "Deteriorar"}
              </p>
            ) : null}
          </div>
        </div>
        {playerOverlord !== undefined ? (
          <p className="mt-2 text-[11px] text-amber-200">
            País vasallo de {countryName(playerOverlord)}.
          </p>
        ) : targetVassal === playerCountryId ? (
          <p className="mt-2 text-[11px] text-amber-200">
            {targetCountry.name} es vasallo de tu país.
          </p>
        ) : null}
        <div className="mt-3">
          <p className="text-[11px] font-medium text-slate-300">Acuerdos estratégicos activos</p>
          {targetAgreements.length === 0 ? (
            <p className="mt-1 text-[11px] text-slate-500">Sin acuerdos estratégicos activos con este país.</p>
          ) : (
            <ul data-testid="diplomacy-agreements" className="mt-1 space-y-1">
              {targetAgreements.map((agreement) => {
                const definition = RESOURCE_BY_ID.get(agreement.resourceId);
                return (
                  <li
                    key={agreement.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-700 bg-slate-950/50 px-2 py-1 text-[11px]"
                  >
                    <span className="inline-flex items-center gap-1 text-slate-200">
                      <ResourcesIcon size={12} />
                      {definition?.name ?? agreement.resourceId}
                    </span>
                    <span className="text-slate-400">
                      {agreement.supplierId === playerCountryId
                        ? `Proveedor → ${countryName(agreement.buyerId)}`
                        : `Comprador ← ${countryName(agreement.supplierId)}`}{" "}
                      · {formatDecimal(agreement.volume)} · {agreement.remainingWeeks} sem. ·{" "}
                      {formatPercent(agreement.pricePremium)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-3 @[620px]:grid-cols-2">
        <section className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3">
          <h3 className="text-sm font-semibold">Acciones diplomáticas</h3>
          <div className="mt-2">
            <p className="text-[11px] font-medium text-slate-300">Misión diplomática</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <button
                type="button"
                data-testid="diplomacy-mission-improve"
                aria-pressed={relation.activeMission === "improve"}
                disabled={submitting !== null}
                onClick={() =>
                  void runDiplomatic(
                    {
                      type: "setDiplomaticMission",
                      actorId: playerCountryId,
                      targetId,
                      mission: "improve",
                    },
                    "mission-improve",
                  )
                }
                className="rounded-md border border-emerald-500/50 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-100 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                Mejorar
              </button>
              <button
                type="button"
                data-testid="diplomacy-mission-deteriorate"
                aria-pressed={relation.activeMission === "deteriorate"}
                disabled={submitting !== null}
                onClick={() =>
                  void runDiplomatic(
                    {
                      type: "setDiplomaticMission",
                      actorId: playerCountryId,
                      targetId,
                      mission: "deteriorate",
                    },
                    "mission-deteriorate",
                  )
                }
                className="rounded-md border border-rose-500/50 bg-rose-500/10 px-2 py-1 text-xs text-rose-100 hover:bg-rose-500/20 disabled:opacity-50"
              >
                Deteriorar
              </button>
              <button
                type="button"
                data-testid="diplomacy-mission-stop"
                aria-pressed={relation.activeMission === undefined}
                disabled={submitting !== null}
                onClick={() =>
                  void runDiplomatic(
                    {
                      type: "setDiplomaticMission",
                      actorId: playerCountryId,
                      targetId,
                      mission: null,
                    },
                    "mission-stop",
                  )
                }
                className="rounded-md border border-slate-600 bg-slate-800/60 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700/60 disabled:opacity-50"
              >
                Detener
              </button>
            </div>
          </div>

          <div className="mt-3">
            <p className="text-[11px] font-medium text-slate-300">Alianza</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Tipo de alianza">
              {ALLIANCE_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  data-testid={`diplomacy-alliance-type-${type}`}
                  aria-pressed={allianceType === type}
                  onClick={() => setAllianceType(type)}
                  className={`rounded-md border px-2 py-1 text-xs ${
                    allianceType === type
                      ? "border-sky-400 bg-sky-500/20 text-sky-100"
                      : "border-slate-600 bg-slate-950/50 text-slate-300 hover:border-slate-400"
                  }`}
                >
                  {ALLIANCE_LABELS[type]}
                </button>
              ))}
            </div>
            <ProposalPreview evaluation={allianceEvaluation} testId="diplomacy-alliance-preview" />
            <button
              type="button"
              data-testid="diplomacy-propose-alliance"
              disabled={submitting !== null}
              onClick={() => void handleProposeAlliance()}
              className="mt-2 w-full rounded-md border border-sky-500/60 bg-sky-500/15 px-2 py-1.5 text-xs font-medium text-sky-100 hover:bg-sky-500/25 disabled:opacity-50"
            >
              Proponer {ALLIANCE_LABELS[allianceType]}
            </button>
          </div>

          <div className="mt-3 border-t border-slate-700/70 pt-2.5">
            <p className="text-[11px] font-medium text-slate-300">Embargo</p>
            <button
              type="button"
              data-testid="diplomacy-embargo-toggle"
              disabled={submitting !== null}
              onClick={() => void handleEmbargoToggle()}
              className="mt-1.5 w-full rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-100 hover:bg-amber-500/20 disabled:opacity-50"
            >
              {isEmbargoedByPlayer ? "Levantar embargo" : "Imponer embargo"}
            </button>
            {(relation.embargoedBy?.length ?? 0) > 0 ? (
              <p className="mt-1 text-[10px] text-slate-400">
                Embargado por: {relation.embargoedBy?.map((id) => countryName(id)).join(", ")}
              </p>
            ) : null}
          </div>

          {playerOverlord !== undefined && independenceEvaluation ? (
            <div className="mt-3 border-t border-slate-700/70 pt-2.5">
              <p className="text-[11px] font-medium text-slate-300">Independencia</p>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Solicitud ante {countryName(playerOverlord)}.
              </p>
              <ProposalPreview
                evaluation={independenceEvaluation}
                testId="diplomacy-independence-preview"
              />
              <button
                type="button"
                data-testid="diplomacy-request-independence"
                disabled={submitting !== null}
                onClick={() =>
                  void runDiplomatic(
                    {
                      type: "requestIndependence",
                      vassalId: playerCountryId,
                      overlordId: playerOverlord,
                    },
                    "independence",
                  )
                }
                className="mt-2 w-full rounded-md border border-amber-500/60 bg-amber-500/15 px-2 py-1.5 text-xs font-medium text-amber-100 hover:bg-amber-500/25 disabled:opacity-50"
              >
                Solicitar independencia
              </button>
            </div>
          ) : null}
        </section>

        <section className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3">
          <div className="flex items-center gap-2">
            <CyberIcon size={16} />
            <h3 className="text-sm font-semibold">Dominio cibernético</h3>
          </div>
          {playerCyber ? (
            <>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-md border border-slate-700 bg-slate-950/50 p-2">
                  <p className="text-slate-400">Capacidad</p>
                  <p data-testid="cyber-capacity" className="font-semibold text-slate-100">
                    {formatDecimal(playerCyber.cyberCapacity)}
                  </p>
                </div>
                <div className="rounded-md border border-slate-700 bg-slate-950/50 p-2">
                  <p className="text-slate-400">Defensa</p>
                  <p data-testid="cyber-defense" className="font-semibold text-slate-100">
                    {formatDecimal(playerCyber.cyberDefense)}
                  </p>
                </div>
              </div>
              <div className="mt-2">
                <p className="text-[11px] font-medium text-slate-300">Postura defensiva</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Postura defensiva">
                  {POSTURES.map((posture) => (
                    <button
                      key={posture.id}
                      type="button"
                      data-testid={`cyber-posture-${posture.id}`}
                      aria-pressed={playerCyber.defensePosture === posture.id}
                      disabled={submitting !== null}
                      onClick={() => void handleCyberPosture(posture.id)}
                      className={`rounded-md border px-2 py-1 text-xs ${
                        playerCyber.defensePosture === posture.id
                          ? "border-sky-400 bg-sky-500/20 text-sky-100"
                          : "border-slate-600 bg-slate-950/50 text-slate-300 hover:border-slate-400"
                      } disabled:opacity-50`}
                    >
                      {posture.label}
                    </button>
                  ))}
                </div>
              </div>
              <p className="mt-2 text-[10px] text-slate-400">
                Operaciones activas: {playerCyber.activeOperations.length}/{playerCyber.maxActiveOperations}
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs text-slate-500">Sin datos cibernéticos para el país.</p>
          )}
        </section>
      </div>

      {playerCyber && targetCyber ? (
        <section className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3">
          <h3 className="text-sm font-semibold">Operaciones contra {targetCountry.name}</h3>
          <p className="mt-1 text-[11px] text-slate-400">
            Riesgo de atribución cualitativo según capacidad ofensiva y defensa del objetivo.
          </p>
          {cyberAtCapacity ? (
            <p className="mt-2 text-[11px] text-amber-200">
              Capacidad de operaciones simultáneas completa. Cancela una operación para lanzar otra.
            </p>
          ) : null}
          <div className="mt-2 grid grid-cols-1 gap-3 @[620px]:grid-cols-2 @[720px]:grid-cols-3">
            {CYBER_OP_IDS.map((opType) => {
              const unlocked = unlockedCyberOps.has(opType);
              const meta = CYBER_OP_META[opType];
              const risk = assessCyberAttributionRisk(
                playerCyber.cyberCapacity,
                targetCyber.cyberDefense,
                opType,
              );
              return (
                <article
                  key={opType}
                  className="rounded-md border border-slate-700 bg-slate-950/50 p-2.5"
                >
                  <p className="text-xs font-semibold text-slate-100">{meta.label}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-slate-500">{opType}</p>
                  <p className="mt-1 text-[11px] leading-4 text-slate-400">{meta.description}</p>
                  <p data-testid={`cyber-risk-${opType}`} className="mt-2 text-[11px] font-medium text-amber-200">
                    {RISK_LABELS[risk.riskLabel]}
                  </p>
                  {!unlocked ? (
                    <p className="mt-1 text-[10px] text-slate-500">
                      Requiere tecnología de Ciberdefensa que desbloquee esta operación.
                    </p>
                  ) : null}
                  <button
                    type="button"
                    data-testid={`cyber-launch-${opType}`}
                    disabled={!unlocked || cyberAtCapacity || submitting !== null}
                    onClick={() => void handleLaunchCyber(opType)}
                    className="mt-2 w-full rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {submitting === `cyber-${opType}`
                      ? "Lanzando..."
                      : unlocked
                        ? "Lanzar operación"
                        : "Bloqueada"}
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {playerCyber ? (
        <section
          data-testid="cyber-active-ops"
          className="rounded-lg border border-slate-700/80 bg-slate-900/70 p-3"
        >
          <h3 className="text-sm font-semibold">Operaciones cibernéticas activas</h3>
          {playerCyber.activeOperations.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Sin operaciones activas.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {playerCyber.activeOperations.map((operation) => (
                <li
                  key={operation.id}
                  data-testid={`cyber-active-op-${operation.id}`}
                  className="rounded-md border border-slate-700 bg-slate-950/50 p-2 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">
                      {CYBER_OP_META[operation.opType].label}
                    </span>
                    <span className="text-slate-300">
                      {countryName(operation.targetCountryId)} · {Math.round(operation.progressPct)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-slate-800">
                    <div
                      className="h-full rounded bg-rose-400"
                      style={{ width: `${Math.min(100, Math.max(0, operation.progressPct))}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="text-amber-200">{RISK_LABELS[operation.riskLabel]}</span>
                    <button
                      type="button"
                      data-testid={`cyber-cancel-${operation.id}`}
                      disabled={submitting !== null}
                      onClick={() => void handleCancelCyber(operation.id)}
                      className="rounded border border-slate-600 bg-slate-800/70 px-2 py-0.5 text-[10px] text-slate-200 hover:border-rose-500 disabled:opacity-50"
                    >
                      Cancelar operación
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {feedback ? (
        <p role="status" className="text-xs text-sky-200">
          {feedback}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-rose-200">
          {error}
        </p>
      ) : null}
    </div>
  );
}
