import { POLICY_LIMITS } from "@victoria/engine";
import { getCountryProfile } from "../../lib/countryCatalog";
import {
  formatBillionsUsd,
  formatIndex,
  formatPercent,
  formatSignedPp,
} from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { CausalTooltip } from "../common/CausalTooltip";
import { BilateralPartnersPanel } from "./BilateralPartnersPanel";
import { WorldRankingTable } from "./WorldRankingTable";

export function TradeAndWorldTab() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const causalLog = useGameStore(selectors.causalLog);
  const stagedPolicies = useGameStore(selectors.stagedPolicies);
  const stagePolicyChange = useGameStore((state) => state.stagePolicyChange);
  const resetStagedSection = useGameStore((state) => state.resetStagedSection);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const report = causalLog[causalLog.length - 1]?.countries[playerCountryId];
  const countryName = getCountryProfile(playerCountryId)?.name ?? playerCountryId;
  const currentTariff = country.trade.avgTariffRate;
  const draftTariff = stagedPolicies.avgTariffRate ?? currentTariff;
  const tariffDelta = draftTariff - currentTariff;
  const hasTariffDraft = stagedPolicies.avgTariffRate !== undefined;
  const rdm = world.countries.RDM;
  const rdmProfile = getCountryProfile("RDM");

  return (
    <section data-testid="trade-tab" className="space-y-4">
      <header className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h1 className="text-lg font-semibold text-slate-100">Comercio exterior y panorama mundial</h1>
        <p className="mt-1 text-sm text-slate-400">
          {countryName} · exportaciones e importaciones anualizadas en miles de millones USD
        </p>
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        <section
          aria-label="Panel comercial del jugador"
          className="rounded-xl border border-slate-800 bg-slate-900 p-4"
        >
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
            Comercio exterior
          </h2>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Exportaciones
              </p>
              <p
                data-testid="trade-exports"
                className="mt-1 text-xl font-semibold tabular-nums text-slate-50"
              >
                {formatBillionsUsd(country.trade.exportsBillionsUsd)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Importaciones
              </p>
              <p
                data-testid="trade-imports"
                className="mt-1 text-xl font-semibold tabular-nums text-slate-50"
              >
                {formatBillionsUsd(country.trade.importsBillionsUsd)}
              </p>
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <CausalTooltip
              label="Balanza comercial mensual"
              metric={report?.tradeBalance}
              unit="billionsUsd"
            >
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Balanza comercial mensual
                </p>
                <p
                  data-testid="trade-balance"
                  className="mt-1 text-xl font-semibold tabular-nums text-slate-50"
                >
                  {report ? formatBillionsUsd(report.tradeBalance.value) : "—"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {report ? "Último cierre mensual" : "Sin cierre mensual aún"}
                </p>
              </div>
            </CausalTooltip>

            <CausalTooltip
              label="Tipo de cambio"
              metric={report?.exchangeRateIndex}
              unit="index"
              invertColor
            >
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Tipo de cambio
                </p>
                <p
                  data-testid="trade-exchange-rate"
                  className="mt-1 text-xl font-semibold tabular-nums text-slate-50"
                >
                  {formatIndex(
                    report?.exchangeRateIndex.value ?? country.economy.exchangeRateIndex,
                  )}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  índice base 100 · subir = depreciación
                </p>
              </div>
            </CausalTooltip>
          </div>

          <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Reservas internacionales
            </p>
            <p
              data-testid="trade-reserves"
              className="mt-1 text-xl font-semibold tabular-nums text-slate-50"
            >
              {formatBillionsUsd(country.fiscal.reservesBillionsUsd)}
            </p>
          </div>

          <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <label htmlFor="trade-tariff-rate" className="text-sm font-medium text-slate-200">
                Arancel medio
              </label>
              <span className="text-sm font-semibold tabular-nums text-slate-100">
                {formatPercent(draftTariff)}
              </span>
            </div>
            <input
              id="trade-tariff-rate"
              data-testid="trade-tariff-slider"
              type="range"
              min={POLICY_LIMITS.tariffRateMin * 100}
              max={POLICY_LIMITS.tariffRateMax * 100}
              step={0.1}
              value={draftTariff * 100}
              onChange={(event) =>
                stagePolicyChange({ avgTariffRate: Number(event.target.value) / 100 })
              }
              className="mt-2 w-full accent-sky-500"
            />
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <span>
                Vigente {formatPercent(currentTariff)} ·{" "}
                <span
                  data-testid="trade-tariff-delta"
                  className={
                    Math.abs(tariffDelta) < 1e-9
                      ? "text-slate-500"
                      : tariffDelta > 0
                        ? "text-amber-300"
                        : "text-emerald-300"
                  }
                >
                  {formatSignedPp(tariffDelta)} vs vigente
                </span>
              </span>
              <button
                type="button"
                data-testid="trade-discard-draft"
                disabled={!hasTariffDraft}
                onClick={() => resetStagedSection("trade")}
                className="rounded-lg border border-slate-700 px-2 py-1 font-medium text-slate-200 transition-colors enabled:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Descartar borrador comercial
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              El cambio se aplica al motor al avanzar el mes.
            </p>
          </div>
        </section>

        <BilateralPartnersPanel />
      </div>

      <WorldRankingTable />

      <div className="grid gap-4 lg:grid-cols-2">
        <section
          data-testid="global-indicators"
          aria-label="Indicadores globales"
          className="rounded-xl border border-slate-800 bg-slate-900 p-4"
        >
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
            Panorama global
          </h2>
          <ul className="grid grid-cols-2 gap-3 text-sm">
            <li className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                PIB mundial
              </p>
              <p
                data-testid="global-gdp"
                className="mt-1 text-lg font-semibold tabular-nums text-slate-50"
              >
                {formatBillionsUsd(world.global.worldGdpBillionsUsd)}
              </p>
            </li>
            <li className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Comercio mundial
              </p>
              <p
                data-testid="global-trade"
                className="mt-1 text-lg font-semibold tabular-nums text-slate-50"
              >
                {formatBillionsUsd(world.global.worldTradeBillionsUsd)}
              </p>
            </li>
            <li className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Precio del petróleo
              </p>
              <p
                data-testid="global-oil"
                className="mt-1 text-lg font-semibold tabular-nums text-slate-50"
              >
                {formatIndex(world.global.globalOilPriceIndex)}
              </p>
            </li>
            <li className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Tasa libre de riesgo
              </p>
              <p
                data-testid="global-risk-free"
                className="mt-1 text-lg font-semibold tabular-nums text-slate-50"
              >
                {formatPercent(world.global.globalRiskFreeRate)}
              </p>
            </li>
          </ul>
        </section>

        <section
          data-testid="rdm-summary"
          aria-label="Resto del Mundo"
          className="rounded-xl border border-dashed border-slate-700 bg-slate-900 p-4"
        >
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
            {rdmProfile?.name ?? "Resto del Mundo"}
          </h2>
          {rdm ? (
            <>
              <p className="text-xs text-slate-500">
                Bloque abstracto que equilibra los flujos comerciales globales. No compite en el
                ranking de países jugables.
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <dt className="text-slate-400">PIB</dt>
                <dd
                  data-testid="rdm-gdp"
                  className="text-right font-medium tabular-nums text-slate-100"
                >
                  {formatBillionsUsd(rdm.economy.gdpBillionsUsd)}
                </dd>
                <dt className="text-slate-400">Exportaciones</dt>
                <dd
                  data-testid="rdm-exports"
                  className="text-right font-medium tabular-nums text-slate-100"
                >
                  {formatBillionsUsd(rdm.trade.exportsBillionsUsd)}
                </dd>
                <dt className="text-slate-400">Importaciones</dt>
                <dd
                  data-testid="rdm-imports"
                  className="text-right font-medium tabular-nums text-slate-100"
                >
                  {formatBillionsUsd(rdm.trade.importsBillionsUsd)}
                </dd>
                <dt className="text-slate-400">Inflación</dt>
                <dd
                  data-testid="rdm-inflation"
                  className="text-right font-medium tabular-nums text-slate-100"
                >
                  {formatPercent(rdm.economy.inflationRate)}
                </dd>
                <dt className="text-slate-400">Deuda/PIB</dt>
                <dd
                  data-testid="rdm-debt"
                  className="text-right font-medium tabular-nums text-slate-100"
                >
                  {formatPercent(rdm.fiscal.debtToGdpRatio)}
                </dd>
              </dl>
            </>
          ) : (
            <p className="text-sm text-slate-400">El bloque Resto del Mundo no está disponible.</p>
          )}
        </section>
      </div>
    </section>
  );
}
