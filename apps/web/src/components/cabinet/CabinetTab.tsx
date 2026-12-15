import {
  MINISTRY_IDS,
  MINISTRY_LABELS,
  computeCabinetPassives,
  createDefaultMinistersPool,
  getMandatesForMinistry,
  type MinistryId,
} from "@victoria/engine";
import { formatIndex } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

const MINISTERS_POOL = createDefaultMinistersPool();

const IDEOLOGY_FORMATTER = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});

const AI_MANAGED_LABEL = "Gestionado por Ministro IA";

function formatIdeology(value: number): string {
  return Number.isFinite(value) ? IDEOLOGY_FORMATTER.format(value) : "—";
}

export function CabinetTab() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const applyCabinetAction = useGameStore((state) => state.applyCabinetAction);

  if (!world || !playerCountryId) return null;

  const cabinet = world.cabinet?.[playerCountryId] ?? {};
  const passives = computeCabinetPassives(cabinet);

  return (
    <section data-testid="cabinet-tab" data-tour-id="cabinet-tab" className="space-y-4">
      <header className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h1 className="text-lg font-semibold text-slate-100">Gabinete de Ministros IA</h1>
        <p className="mt-1 text-sm text-slate-400">
          Nombra a los titulares de las cinco carteras, elige su mandato y decide qué áreas
          delega a la IA. Los ministros delegados ajustan solo sus palancas cada 4 semanas y
          dejan un memorando en el Buzón.
        </p>
      </header>

      <section
        data-testid="cabinet-passives"
        data-tour-id="cabinet-passives"
        className="rounded-xl border border-slate-800 bg-slate-900 p-4"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
          Bonos pasivos del gabinete
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Integridad media
            </span>
            <span
              data-testid="cabinet-passive-integrity"
              className="text-2xl font-semibold tabular-nums text-slate-50"
            >
              {formatIndex(passives.averageIntegrity.value)}
            </span>
            <span className="mt-1 block text-xs text-slate-500">
              Reduce el riesgo de escándalo legislativo.
            </span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Competencia media
            </span>
            <span
              data-testid="cabinet-passive-competence"
              className="text-2xl font-semibold tabular-nums text-slate-50"
            >
              {formatIndex(passives.averageCompetence.value)}
            </span>
            <span className="mt-1 block text-xs text-slate-500">
              Ajustes de mandato más precisos y eficientes.
            </span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Ideología económica
            </span>
            <span
              data-testid="cabinet-passive-ideology-economic"
              className="text-2xl font-semibold tabular-nums text-slate-50"
            >
              {formatIdeology(passives.ideology.economic.value)}
            </span>
            <span className="mt-1 block text-xs text-slate-500">
              Facilita acuerdos con facciones afines.
            </span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Ideología institucional
            </span>
            <span
              data-testid="cabinet-passive-ideology-institutional"
              className="text-2xl font-semibold tabular-nums text-slate-50"
            >
              {formatIdeology(passives.ideology.institutional.value)}
            </span>
            <span className="mt-1 block text-xs text-slate-500">
              Facilita acuerdos con facciones afines.
            </span>
          </div>
        </div>
      </section>

      <div
        data-testid="cabinet-ministries"
        data-tour-id="cabinet-ministries"
        className="grid gap-4 lg:grid-cols-2"
      >
        {MINISTRY_IDS.map((ministry: MinistryId) => {
          const label = MINISTRY_LABELS[ministry];
          const slot = cabinet[ministry];
          const mandates = getMandatesForMinistry(ministry);
          const currentMandate = slot
            ? mandates.find((mandate) => mandate.id === slot.mandate)
            : undefined;
          const displayedMandate = currentMandate ?? mandates[0];
          const candidates = MINISTERS_POOL.filter(
            (candidate) => candidate.ministry === ministry,
          );
          const delegated = slot?.delegated === true;

          return (
            <article
              key={ministry}
              data-testid={`cabinet-card-${ministry}`}
              className="rounded-xl border border-slate-800 bg-slate-900 p-4"
            >
              <header className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
                  {label}
                </h2>
                <span
                  data-testid={`cabinet-status-${ministry}`}
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    delegated
                      ? "border-sky-700 bg-sky-950/50 text-sky-200"
                      : "border-slate-700 bg-slate-950/60 text-slate-300"
                  }`}
                >
                  {slot ? (delegated ? "Delegado a IA" : "Manual") : "Vacante"}
                </span>
              </header>

              {slot ? (
                <div className="mt-3 space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <p
                    data-testid={`cabinet-minister-name-${ministry}`}
                    className="text-base font-semibold text-slate-100"
                  >
                    {slot.minister.name}
                  </p>
                  <p
                    data-testid={`cabinet-minister-stats-${ministry}`}
                    className="text-xs text-slate-400"
                  >
                    Competencia {formatIndex(slot.minister.competence)} · Integridad{" "}
                    {formatIndex(slot.minister.integrity)} · Ideología económica{" "}
                    {formatIdeology(slot.minister.ideology.economic)} · institucional{" "}
                    {formatIdeology(slot.minister.ideology.institutional)}
                  </p>
                </div>
              ) : (
                <p
                  data-testid={`cabinet-vacant-${ministry}`}
                  className="mt-3 rounded-lg border border-dashed border-slate-700 p-3 text-sm text-slate-400"
                >
                  Cartera vacante. Nombra un ministro para activar su mandato y poder delegar.
                </p>
              )}

              <div className="mt-3 space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-300">
                    {slot ? "Reemplazar ministro" : "Nombrar ministro"}
                  </span>
                  <select
                    data-testid={`cabinet-minister-select-${ministry}`}
                    aria-label={`${slot ? "Reemplazar" : "Nombrar"} ministro de ${label}`}
                    value={slot?.minister.id ?? ""}
                    onChange={(event) => {
                      const ministerId = event.target.value;
                      if (!ministerId) return;
                      void applyCabinetAction({
                        type: "appoint_minister",
                        ministry,
                        ministerId,
                      });
                    }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
                  >
                    {!slot ? (
                      <option value="">Selecciona un candidato</option>
                    ) : null}
                    {candidates.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {candidate.name} · competencia {candidate.competence} · integridad{" "}
                        {candidate.integrity}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                  <span className="text-sm text-slate-200">
                    {delegated ? "Delegado a IA" : "Manual"}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Manual</span>
                    <input
                      type="checkbox"
                      role="switch"
                      data-testid={`cabinet-delegate-${ministry}`}
                      aria-label={`Delegar ${label} a Ministro IA`}
                      aria-checked={delegated}
                      checked={delegated}
                      disabled={!slot}
                      onChange={(event) => {
                        void applyCabinetAction({
                          type: "set_delegated",
                          ministry,
                          delegated: event.target.checked,
                        });
                      }}
                      className="h-4 w-4 accent-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                    />
                    <span className="text-xs text-slate-500">IA</span>
                  </span>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-slate-300">Mandato</span>
                  <select
                    data-testid={`cabinet-mandate-${ministry}`}
                    aria-label={`Mandato de ${label}`}
                    value={slot?.mandate ?? displayedMandate?.id ?? ""}
                    disabled={!slot}
                    onChange={(event) => {
                      void applyCabinetAction({
                        type: "set_mandate",
                        ministry,
                        mandate: event.target.value,
                      });
                    }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-slate-100 focus:border-sky-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {mandates.map((mandate) => (
                      <option key={mandate.id} value={mandate.id}>
                        {mandate.title}
                      </option>
                    ))}
                  </select>
                </label>

                {displayedMandate ? (
                  <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
                    <p data-testid={`cabinet-mandate-description-${ministry}`}>
                      {displayedMandate.description}
                    </p>
                    <p className="mt-1 text-slate-500">
                      Palancas: {displayedMandate.levers.join(", ")}
                    </p>
                    {delegated ? (
                      <p
                        data-testid={`cabinet-ai-managed-${ministry}`}
                        className="mt-1 text-[11px] font-medium text-sky-300"
                      >
                        {AI_MANAGED_LABEL}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
