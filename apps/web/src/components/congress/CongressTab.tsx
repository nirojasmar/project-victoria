import { useState } from "react";
import {
  ENGINE_CONFIG,
  computeCabinetPassives,
  createDefaultReformCatalog,
  estimateBillSupport,
  estimateBribeScandalRiskIncrement,
  type ActiveBill,
  type ChamberSupportEstimate,
  type LegislativeAction,
  type ParliamentState,
  type ReformStage,
} from "@victoria/engine";
import type { ReactNode } from "react";
import { selectors, useGameStore } from "../../store/useGameStore";
import {
  formatBillionsUsd,
  formatDecimal,
  formatIndex,
  formatPercent,
} from "../../lib/formatters";
import { CausalTooltip } from "../common/CausalTooltip";
import { ParliamentHemicycle } from "./ParliamentHemicycle";
import {
  REFORM_CATEGORY_LABELS,
  ReformCatalog,
} from "./ReformCatalog";

const REFORM_CATALOG = createDefaultReformCatalog();

const STAGE_ORDER: readonly ReformStage[] = [
  "study",
  "debate",
  "lower_chamber",
  "upper_chamber",
];

const STAGE_LABELS: Record<ReformStage, string> = {
  study: "Estudio",
  debate: "Debate",
  lower_chamber: "Cámara Baja",
  upper_chamber: "Cámara Alta",
};

function formatSupportPct(value: number): string {
  return `${formatDecimal(value)} %`;
}

function formatSupportDelta(delta: number): string {
  return `${delta > 0 ? "+" : ""}${formatDecimal(delta)} pp`;
}

function ChamberProjection({
  title,
  testId,
  chamber,
}: {
  title: string;
  testId: string;
  chamber: ChamberSupportEstimate;
}) {
  return (
    <div
      data-testid={`bill-projection-${testId}`}
      className="rounded-lg border border-slate-800 bg-slate-950/40 p-3"
    >
      <CausalTooltip
        label={`Apoyo en ${title}`}
        metric={chamber.supportProbability}
        unit="percent"
        format={formatSupportPct}
        formatDelta={formatSupportDelta}
      >
        <div data-testid={`bill-support-${testId}`} className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{title}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-100">
              {formatSupportPct(chamber.supportProbability.value)}
            </p>
          </div>
          <div className="text-right">
            <span
              data-testid={`bill-support-status-${testId}`}
              className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                chamber.passes
                  ? "border-emerald-700/60 bg-emerald-950/40 text-emerald-300"
                  : "border-rose-700/60 bg-rose-950/40 text-rose-300"
              }`}
            >
              {chamber.passes ? "Aprueba" : "No alcanza mayoría"}
            </span>
            <p className="mt-1 text-[11px] text-slate-500">
              Umbral: {formatDecimal(chamber.thresholdPct)} %
            </p>
          </div>
        </div>
      </CausalTooltip>

      <div className="mt-3 border-t border-slate-800 pt-2">
        <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Apoyo estimado por facción
        </p>
        <ul className="space-y-1">
          {chamber.factions.map((faction) => (
            <li key={faction.factionId} className="text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="flex items-center gap-1.5 text-slate-300">
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${
                      faction.inCoalition
                        ? "bg-sky-950/60 text-sky-300"
                        : "bg-slate-800 text-slate-400"
                    }`}
                  >
                    {faction.inCoalition ? "Coal." : "Opos."}
                  </span>
                  {faction.factionName}
                </span>
                <span className="tabular-nums text-slate-200">
                  {formatSupportPct(faction.supportProbability.value)}
                </span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full ${
                    faction.supportProbability.value > chamber.thresholdPct
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, faction.supportProbability.value))}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function BillActionCard({
  bill,
  factions,
  cabinetIntegrity,
  pending,
  onAction,
}: {
  bill: ActiveBill;
  factions: ParliamentState["factions"];
  cabinetIntegrity: number;
  pending: boolean;
  onAction: (action: LegislativeAction) => void;
}) {
  const [selectedConcession, setSelectedConcession] = useState("");
  const [selectedBribe, setSelectedBribe] = useState("");

  const concessionOptions = factions.filter(
    (faction) => !bill.concessionsApplied.includes(faction.id),
  );
  const concessionId = concessionOptions.some((faction) => faction.id === selectedConcession)
    ? selectedConcession
    : (concessionOptions[0]?.id ?? "");
  const bribeId = factions.some((faction) => faction.id === selectedBribe)
    ? selectedBribe
    : (factions[0]?.id ?? "");

  const legislation = ENGINE_CONFIG.legislation;
  const rawBribeRiskIncrement = estimateBribeScandalRiskIncrement(cabinetIntegrity);
  const bribeRiskIncrement =
    Math.min(1, bill.scandalRisk + rawBribeRiskIncrement) - bill.scandalRisk;

  return (
    <div data-testid="bill-actions" className="space-y-3">
      <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
        <h3 className="text-sm font-semibold text-slate-100">Ofrecer Concesión</h3>
        <p className="mt-1 text-xs text-slate-400">
          Compromiso temporal durante {legislation.concessionDurationWeeks} semanas. Sin riesgo de
          escándalo.
        </p>
        {concessionOptions.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            Todas las facciones ya recibieron una concesión para este proyecto.
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              id="concession-faction"
              aria-label="Facción para concesión"
              data-testid="concession-faction-select"
              value={concessionId}
              onChange={(event) => setSelectedConcession(event.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
            >
              {concessionOptions.map((faction) => (
                <option key={faction.id} value={faction.id}>
                  {faction.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="offer-concession-button"
              disabled={pending || concessionId === ""}
              onClick={() => onAction({ type: "offer_concession", factionId: concessionId })}
              className="rounded-lg border border-sky-600/60 bg-sky-600/20 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-600/30 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Ofrecer Concesión
            </button>
          </div>
        )}
      </div>

      <div className="rounded-lg border border-rose-900/50 bg-rose-950/10 p-3">
        <h3 className="text-sm font-semibold text-rose-200">Sobornar Bancada</h3>
        <p className="mt-1 text-xs text-slate-400">
          Aumenta el apoyo de forma inmediata, pero eleva el riesgo de escándalo y aumenta la deuda
          pública y el deterioro del saldo fiscal.
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select
            id="bribe-faction"
            aria-label="Facción a sobornar"
            data-testid="bribe-faction-select"
            value={bribeId}
            onChange={(event) => setSelectedBribe(event.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
          >
            {factions.map((faction) => (
              <option key={faction.id} value={faction.id}>
                {faction.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="bribe-faction-button"
            disabled={pending || bribeId === ""}
            onClick={() => onAction({ type: "bribe_faction", factionId: bribeId })}
            className="rounded-lg border border-rose-700/70 bg-rose-950/40 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Sobornar Bancada
          </button>
        </div>
        <ul className="mt-2 space-y-1 text-xs">
          <li className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-slate-400">Riesgo de escándalo actual</span>
            <span
              data-testid="bill-scandal-risk"
              className="font-semibold tabular-nums text-rose-400"
            >
              {formatPercent(bill.scandalRisk)}
            </span>
          </li>
          <li className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-slate-400">Incremento estimado de riesgo</span>
            <span
              data-testid="bribe-risk-increment"
              className="font-semibold tabular-nums text-rose-300"
            >
              +{formatPercent(bribeRiskIncrement)} (integridad del gabinete{" "}
              {formatIndex(cabinetIntegrity)})
            </span>
          </li>
          <li className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-slate-400">Coste fiscal</span>
            <span data-testid="bribe-fiscal-cost" className="font-medium tabular-nums text-slate-200">
              {formatBillionsUsd(legislation.bribeCostBillionsUsd)}
            </span>
          </li>
        </ul>
      </div>

      <button
        type="button"
        data-testid="withdraw-bill-button"
        disabled={pending}
        onClick={() => onAction({ type: "withdraw_bill" })}
        className="rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700/60 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Retirar Proyecto
      </button>
    </div>
  );
}

export function CongressTab(): ReactNode {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const applyLegislativeAction = useGameStore((state) => state.applyLegislativeAction);
  const [pending, setPending] = useState(false);

  if (!world || !playerCountryId) {
    return (
      <div data-testid="congress-tab" className="space-y-4">
        <p className="text-sm text-slate-400">No hay datos parlamentarios disponibles.</p>
      </div>
    );
  }

  const country = world.countries[playerCountryId];
  const parliament = world.parliament?.[playerCountryId];
  const activeBill = world.activeBill?.[playerCountryId];
  const cabinet = world.cabinet?.[playerCountryId];
  const cabinetIntegrity = computeCabinetPassives(cabinet ?? {}).averageIntegrity.value;

  if (!country || !parliament) {
    return (
      <div
        data-testid="congress-tab"
        data-tour-id="congress-tab"
        className="space-y-4"
      >
        <p className="text-sm text-slate-400">
          Este país no tiene una estructura parlamentaria registrada.
        </p>
      </div>
    );
  }

  const law = activeBill ? REFORM_CATALOG[activeBill.lawId] : undefined;
  const estimate =
    activeBill && law
      ? estimateBillSupport(country, parliament, activeBill, law, ENGINE_CONFIG, cabinet)
      : undefined;
  const stages = STAGE_ORDER.filter(
    (stage) => stage !== "upper_chamber" || parliament.hasUpperChamber,
  );

  const runAction = async (action: LegislativeAction) => {
    setPending(true);
    try {
      await applyLegislativeAction(action);
    } finally {
      setPending(false);
    }
  };

  const handleAction = (action: LegislativeAction) => {
    void runAction(action);
  };

  return (
    <div
      data-testid="congress-tab"
      data-tour-id="congress-tab"
      className="space-y-4"
    >
      <ParliamentHemicycle parliament={parliament} />

      <section
        data-testid="congress-bill"
        data-tour-id="congress-bill"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">Proyecto de Ley Activo</h2>
            <p className="text-sm text-slate-400">
              Tramitación legislativa y proyección de voto calculada por el motor.
            </p>
          </div>
          {activeBill ? (
            <span
              data-testid="bill-category"
              className="rounded-full border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-xs text-slate-300"
            >
              {REFORM_CATEGORY_LABELS[activeBill.category]}
            </span>
          ) : null}
        </div>

        {!activeBill || !law ? (
          <div data-testid="no-active-bill" className="mt-4 rounded-lg border border-slate-800 bg-slate-950/40 p-4">
            <p className="text-sm text-slate-300">No hay ningún proyecto en tramitación.</p>
            <p className="mt-1 text-xs text-slate-400">
              {activeBill
                ? "El proyecto activo referencia una ley desconocida del catálogo."
                : "Elige una reforma en el catálogo inferior y pulsa «Presentar Proyecto» para iniciar su tramitación."}
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-slate-100">{law.name}</h3>
                  <p className="mt-0.5 text-xs text-slate-400">{law.description}</p>
                </div>
                <span
                  data-testid="bill-law-id"
                  className="text-[11px] tabular-nums text-slate-500"
                >
                  {law.id}
                </span>
              </div>

              <div className="mt-3 border-t border-slate-800 pt-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                  <span className="font-semibold uppercase tracking-wider text-slate-400">
                    Etapa de tramitación
                  </span>
                  <span data-testid="bill-stage-weeks" className="tabular-nums text-slate-300">
                    Semana {activeBill.weeksInStage} / {law.baseWeeksPerStage}
                  </span>
                </div>

                <ol
                  data-testid="bill-stage-progress"
                  className="mt-2 grid gap-2"
                  style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}
                >
                  {stages.map((stage) => {
                    const stageIndex = stages.indexOf(stage);
                    const currentIndex = stages.indexOf(activeBill.stage);
                    const isCurrent = stage === activeBill.stage;
                    const isDone = stageIndex < currentIndex;
                    return (
                      <li
                        key={stage}
                        data-testid={`bill-stage-${stage}`}
                        className={`rounded-md border px-2 py-1.5 text-center text-xs ${
                          isCurrent
                            ? "border-sky-500/70 bg-sky-950/40 font-semibold text-sky-200"
                            : isDone
                              ? "border-emerald-700/50 bg-emerald-950/20 text-emerald-300"
                              : "border-slate-800 bg-slate-900/60 text-slate-500"
                        }`}
                      >
                        {stageIndex + 1}. {STAGE_LABELS[stage]}
                      </li>
                    );
                  })}
                </ol>

                <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800">
                  <div
                    data-testid="bill-stage-bar"
                    className="h-full rounded-full bg-sky-500 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(0, (activeBill.weeksInStage / law.baseWeeksPerStage) * 100),
                      )}%`,
                    }}
                  />
                </div>

                <div className="mt-3 flex flex-wrap gap-3 text-xs text-slate-400">
                  <span>
                    Concesiones aplicadas:{" "}
                    <strong className="font-medium text-slate-200">
                      {activeBill.concessionsApplied.length}
                    </strong>
                  </span>
                  <span>
                    Sobornos:{" "}
                    <strong className="font-medium text-slate-200">{activeBill.bribeCount}</strong>
                  </span>
                  <span>
                    Bonificación de apoyo:{" "}
                    <strong className="font-medium text-slate-200">
                      +{formatDecimal(activeBill.supportBonus * 100)} pp
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            {estimate ? (
              <div data-testid="bill-projections" className="grid gap-3 lg:grid-cols-2">
                <ChamberProjection
                  title="Cámara Baja"
                  testId="lower"
                  chamber={estimate.lowerChamber}
                />
                {parliament.hasUpperChamber && estimate.upperChamber ? (
                  <ChamberProjection
                    title="Cámara Alta"
                    testId="upper"
                    chamber={estimate.upperChamber}
                  />
                ) : null}
              </div>
            ) : null}

            <BillActionCard
              bill={activeBill}
              factions={parliament.factions}
              cabinetIntegrity={cabinetIntegrity}
              pending={pending}
              onAction={handleAction}
            />
          </div>
        )}
      </section>

      <ReformCatalog
        parliament={parliament}
        activeBill={activeBill}
        catalog={REFORM_CATALOG}
        onPropose={(lawId) => handleAction({ type: "propose_law", lawId })}
        disabled={pending}
      />
    </div>
  );
}
