import { useState } from "react";
import {
  CABINET_PORTFOLIO_IDS,
  CABINET_V2_MANDATE_LABELS,
  CABINET_V2_PORTFOLIO_LABELS,
  VALID_MANDATES_BY_PORTFOLIO_V2,
  computeCabinetV2Bonuses,
  type CabinetPortfolioId,
  type CabinetStateV2,
  type MinisterTrait,
  type TrackedMetric,
} from "@victoria/engine";
import { getCountryProfile } from "../../lib/countryCatalog";
import {
  formatDecimal,
  formatIndex,
  formatPercent,
  formatSignedMetricDelta,
  formatSignedPp,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

export interface CabinetDrawerProps {
  onClose?: () => void;
}

const TRAIT_LABELS_ES: Record<MinisterTrait, string> = {
  technocrat: "Tecnócrata",
  populist: "Populista",
  hawk: "Halcón",
  reformer: "Reformista",
  hidden_corrupt: "Corrupto oculto",
  visionary: "Visionario",
};

interface BonusRow {
  key: string;
  label: string;
  metric: TrackedMetric;
  format: (metric: TrackedMetric) => string;
}

/** Cajón de Gabinete v2: 4 carteras, bonos reales del motor y delegación. */
export function CabinetDrawer({ onClose }: CabinetDrawerProps) {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const appointMinister = useGameStore((state) => state.appointMinister);
  const dismissMinister = useGameStore((state) => state.dismissMinister);
  const setMinisterMandate = useGameStore((state) => state.setMinisterMandate);
  const setMinisterDelegation = useGameStore((state) => state.setMinisterDelegation);
  const [selectedCandidates, setSelectedCandidates] = useState<
    Partial<Record<CabinetPortfolioId, string>>
  >({});
  const [submitting, setSubmitting] = useState(false);

  const country = world && playerCountryId ? world.countries[playerCountryId] : undefined;
  if (!world || !playerCountryId || !country) {
    return (
      <aside data-testid="cabinet-drawer" className="p-4 text-sm text-slate-400">
        No hay datos de gabinete disponibles.
      </aside>
    );
  }

  const cabinet: CabinetStateV2 = world.cabinetV2?.[playerCountryId] ?? country.cabinetV2 ?? {};
  const pool = getCountryProfile(playerCountryId)?.cabinetPool ?? [];
  const hasDigitalStatePlatform = (country.regions ?? []).some((region) =>
    region.megaprojects.some(
      (project) =>
        project.definitionId === "digital_state_platform" && project.phase === "completed",
    ),
  );
  const bonuses = computeCabinetV2Bonuses(cabinet, { hasDigitalStatePlatform });

  const bonusRows: readonly BonusRow[] = [
    {
      key: "tax-efficiency",
      label: "Eficiencia recaudatoria",
      metric: bonuses.taxEfficiencyDelta,
      format: (metric) => formatSignedPp(metric.value),
    },
    {
      key: "investment-climate",
      label: "Clima de inversión",
      metric: bonuses.investmentClimateDelta,
      format: (metric) => formatSignedMetricDelta(metric.value, "index"),
    },
    {
      key: "megaproject-speed",
      label: "Velocidad de megaproyectos",
      metric: bonuses.megaprojectSpeedMultiplier,
      format: (metric) => `×${formatDecimal(metric.value)}`,
    },
    {
      key: "regional-order",
      label: "Orden regional",
      metric: bonuses.regionalOrderEquilibriumDelta,
      format: (metric) => formatSignedMetricDelta(metric.value, "index"),
    },
    {
      key: "security",
      label: "Seguridad",
      metric: bonuses.securityBonus,
      format: (metric) => formatSignedMetricDelta(metric.value, "index"),
    },
    {
      key: "export-competitiveness",
      label: "Competitividad exportadora",
      metric: bonuses.exportCompetitivenessDelta,
      format: (metric) => formatSignedPp(metric.value),
    },
  ];

  const portfolioBonusText = (portfolio: CabinetPortfolioId): string => {
    const risk = formatPercent(bonuses.scandalRiskByPortfolio[portfolio]);
    switch (portfolio) {
      case "finance":
        return `Recaudación ${formatSignedPp(bonuses.taxEfficiencyDelta.value)} · Clima de inversión ${formatSignedMetricDelta(bonuses.investmentClimateDelta.value, "index")} · Riesgo de escándalo ${risk}`;
      case "infrastructure":
        return `Velocidad de megaproyectos ×${formatDecimal(bonuses.megaprojectSpeedMultiplier.value)} · Riesgo de escándalo ${risk}`;
      case "interior":
        return `Orden regional ${formatSignedMetricDelta(bonuses.regionalOrderEquilibriumDelta.value, "index")} · Seguridad ${formatSignedMetricDelta(bonuses.securityBonus.value, "index")} · Riesgo de escándalo ${risk}`;
      case "foreignTrade":
        return `Competitividad exportadora ${formatSignedPp(bonuses.exportCompetitivenessDelta.value)} · Riesgo de escándalo ${risk}`;
    }
  };

  const run = async (action: () => Promise<void>) => {
    setSubmitting(true);
    try {
      await action();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      data-testid="cabinet-drawer"
      aria-label="Gabinete de Ministros"
      className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-slate-950 p-4 text-slate-100"
    >
      <header className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-widest text-emerald-400">
            Cajón de Estado · Capa 1
          </p>
          <h2 className="text-lg font-bold text-slate-50">Gabinete de Ministros</h2>
          <p className="mt-1 text-xs text-slate-400">
            4 carteras v2 con competencia e integridad 1–5, rasgo de personalidad, mandato,
            delegación y nombramiento desde el pool del perfil.
          </p>
        </div>
        {onClose ? (
          <button
            type="button"
            aria-label="Cerrar Gabinete"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cerrar
          </button>
        ) : null}
      </header>

      <section
        data-testid="cabinet-bonuses"
        aria-label="Bonos pasivos del gabinete"
        className="rounded-xl border border-slate-800 bg-slate-900/70 p-3"
      >
        <h3 className="text-xs font-semibold uppercase tracking-widest text-slate-400">
          Bonos y debuffs reales del gabinete
        </h3>
        <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
          {bonusRows.map((row) => (
            <div
              key={row.key}
              className="rounded-lg border border-slate-800 bg-slate-950/60 p-2"
            >
              <dt className="text-slate-400">{row.label}</dt>
              <dd
                data-testid={`cabinet-bonus-${row.key}`}
                className="font-semibold tabular-nums text-slate-100"
              >
                {row.format(row.metric)}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="space-y-3">
        {CABINET_PORTFOLIO_IDS.map((portfolio) => {
          const slot = cabinet[portfolio];
          const label = CABINET_V2_PORTFOLIO_LABELS[portfolio];
          const mandates = VALID_MANDATES_BY_PORTFOLIO_V2[portfolio];
          const candidates = pool.filter(
            (candidate) =>
              candidate.portfolio === portfolio && candidate.id !== slot?.minister.id,
          );
          const selectedId = selectedCandidates[portfolio];
          const effectiveCandidateId = candidates.some(
            (candidate) => candidate.id === selectedId,
          )
            ? selectedId
            : (candidates[0]?.id ?? "");
          const delegated = slot?.delegated === true;
          const currentMandate = slot?.mandate ?? mandates[0];

          return (
            <article
              key={portfolio}
              data-testid={`cabinet-card-${portfolio}`}
              className="rounded-xl border border-slate-800 bg-slate-900/70 p-3"
            >
              <header className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-100">{label}</h3>
                <span
                  data-testid={`cabinet-status-${portfolio}`}
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    !slot
                      ? "border-rose-800/60 bg-rose-950/30 text-rose-300"
                      : delegated
                        ? "border-sky-700/60 bg-sky-950/40 text-sky-200"
                        : "border-slate-700 bg-slate-950/60 text-slate-300"
                  }`}
                >
                  {!slot ? "Vacante" : delegated ? "Delegado a IA" : "Manual"}
                </span>
              </header>

              {slot ? (
                <div className="mt-2 space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-xs">
                  <p
                    data-testid={`cabinet-minister-name-${portfolio}`}
                    className="text-sm font-semibold text-slate-100"
                  >
                    {slot.minister.name}
                  </p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-300">
                    <span data-testid={`cabinet-competence-${portfolio}`}>
                      Competencia: <strong className="tabular-nums">{slot.minister.competence} / 5</strong>
                    </span>
                    <span data-testid={`cabinet-integrity-${portfolio}`}>
                      Integridad: <strong className="tabular-nums">{slot.minister.integrity} / 5</strong>
                    </span>
                    <span data-testid={`cabinet-trait-${portfolio}`}>
                      Rasgo: <strong>{TRAIT_LABELS_ES[slot.minister.trait]}</strong>
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-slate-500">Competencia</p>
                      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-emerald-400"
                          style={{ width: `${(slot.minister.competence / 5) * 100}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-slate-500">Integridad</p>
                      <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-sky-400"
                          style={{ width: `${(slot.minister.integrity / 5) * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <p
                  data-testid={`cabinet-vacant-${portfolio}`}
                  className="mt-2 rounded-lg border border-dashed border-slate-700 p-2.5 text-xs text-slate-400"
                >
                  Cartera vacante. Nombra un relevo desde el pool.
                </p>
              )}

              <p
                data-testid={`cabinet-portfolio-bonus-${portfolio}`}
                className="mt-2 rounded-lg border border-slate-800 bg-slate-950/40 p-2 text-[11px] text-slate-300"
              >
                {portfolioBonusText(portfolio)}
              </p>

              <div className="mt-2 space-y-2 text-xs">
                <label className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-400">Mandato</span>
                  <select
                    aria-label={`Mandato de ${label}`}
                    data-testid={`cabinet-mandate-${portfolio}`}
                    value={currentMandate}
                    disabled={!slot || submitting}
                    onChange={(event) => {
                      const mandate = event.target.value;
                      void run(() => setMinisterMandate(portfolio, mandate));
                    }}
                    className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {mandates.map((mandate) => (
                      <option key={mandate} value={mandate}>
                        {CABINET_V2_MANDATE_LABELS[mandate] ?? mandate}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5">
                  <span className="text-slate-200">Delegar cartera</span>
                  <span className="flex items-center gap-2">
                    <span className="text-[10px] text-slate-500">Manual</span>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-label={`Delegar cartera ${label}`}
                      data-testid={`cabinet-delegate-${portfolio}`}
                      aria-checked={delegated}
                      checked={delegated}
                      disabled={!slot || submitting}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        void run(() => setMinisterDelegation(portfolio, checked));
                      }}
                      className="h-4 w-4 accent-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                    />
                    <span className="text-[10px] text-slate-500">IA</span>
                  </span>
                </label>

                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-0 flex-1 space-y-1">
                    <span className="block text-[11px] text-slate-400">Nombrar relevo</span>
                    <select
                      aria-label={`Nombrar relevo de ${label}`}
                      data-testid={`cabinet-pool-select-${portfolio}`}
                      value={effectiveCandidateId}
                      disabled={candidates.length === 0 || submitting}
                      onChange={(event) =>
                        setSelectedCandidates((current) => ({
                          ...current,
                          [portfolio]: event.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {candidates.length === 0 ? (
                        <option value="">Sin candidatos en el pool</option>
                      ) : (
                        candidates.map((candidate) => (
                          <option key={candidate.id} value={candidate.id}>
                            {candidate.name} · comp. {candidate.competence} · integr.{" "}
                            {candidate.integrity} · {TRAIT_LABELS_ES[candidate.trait]}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                  <button
                    type="button"
                    data-testid={`cabinet-appoint-${portfolio}`}
                    aria-label={`Nombrar relevo de ${label}`}
                    disabled={effectiveCandidateId === "" || submitting}
                    onClick={() => {
                      if (!effectiveCandidateId) return;
                      void run(() =>
                        appointMinister({ portfolio, ministerId: effectiveCandidateId }),
                      );
                    }}
                    className="rounded-lg border border-emerald-600/60 bg-emerald-600/20 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Nombrar relevo
                  </button>
                  <button
                    type="button"
                    data-testid={`cabinet-dismiss-${portfolio}`}
                    aria-label={`Destituir ministro de ${label}`}
                    disabled={!slot || submitting}
                    onClick={() => void run(() => dismissMinister(portfolio))}
                    className="rounded-lg border border-rose-700/60 bg-rose-950/30 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/40 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Destituir
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </aside>
  );
}
