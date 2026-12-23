import {
  computeInvestmentClimatePillars,
  type ClimatePillars,
} from "@victoria/engine";
import { getCountryProfile } from "../../lib/countryCatalog";
import { formatIndex, formatPercent } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";
import { CausalTooltip } from "../common/CausalTooltip";
import { PolicyPreviewCard } from "../common/PolicyPreviewCard";
import { PolicySliders } from "./PolicySliders";
import { SectorBreakdown } from "./SectorBreakdown";

const PILLARS: readonly { key: keyof ClimatePillars; label: string }[] = [
  { key: "socialStability", label: "Estabilidad social" },
  { key: "infrastructure", label: "Infraestructura" },
  { key: "corporateTax", label: "Impuesto corporativo" },
  { key: "countryRisk", label: "Riesgo país" },
  { key: "educationAndRd", label: "Educación e I+D" },
];

export function EconomyTab() {
  const world = useGameStore(selectors.world);
  const history = useGameStore(selectors.history);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const stagedPolicies = useGameStore(selectors.stagedPolicies);
  const causalLog = useGameStore(selectors.causalLog);
  const stagePolicyChange = useGameStore((state) => state.stagePolicyChange);
  const resetStagedSection = useGameStore((state) => state.resetStagedSection);

  if (!world || !playerCountryId) return null;
  const country = world.countries[playerCountryId];
  if (!country) return null;

  const report = causalLog[causalLog.length - 1]?.countries[playerCountryId];
  const pillars = computeInvestmentClimatePillars(country);
  const informality = report?.informalityRate?.value ?? country.economy.informalityRate;
  const investmentClimate =
    report?.investmentClimate?.value ?? country.investmentClimate;
  const countryName = getCountryProfile(playerCountryId)?.name ?? playerCountryId;
  const cabinet = world.cabinet?.[playerCountryId];
  const financeDelegated = cabinet?.finance?.delegated === true;
  const centralBankDelegated = cabinet?.central_bank?.delegated === true;

  return (
    <section data-testid="economy-tab" data-tour-id="economy-tab" className="space-y-4">
      <header className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h1 className="text-lg font-semibold text-slate-100">
          Economía, impuestos y política monetaria
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          {countryName} · inflación anual {formatPercent(country.economy.inflationRate)} ·
          tasa del banco central {formatPercent(country.economy.centralBankRate)}
        </p>
      </header>

      <SectorBreakdown
        sectorGdp={country.sectorGdpBillions}
        shares={country.economy.sectors}
        sectorGdpHistory={history?.countries[playerCountryId]?.sectorGdp}
      />

      <div data-tour-id="economy-sliders">
        <PolicySliders
          country={country}
          stagedPolicies={stagedPolicies}
          onStage={stagePolicyChange}
          onReset={() => resetStagedSection("economy")}
          aiManaged={{
            centralBankRate: centralBankDelegated,
            income: financeDelegated,
            corporate: financeDelegated,
            consumption: financeDelegated,
          }}
        />
      </div>

      <div data-tour-id="economy-preview">
        <PolicyPreviewCard />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <CausalTooltip
            label="Informalidad"
            metric={report?.informalityRate}
            unit="percent"
            invertColor
          >
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Informalidad
              </span>
              <span
                data-testid="informality-value"
                className="text-2xl font-semibold tabular-nums text-slate-50"
              >
                {formatPercent(informality)}
              </span>
              <span className="text-xs text-slate-500">del empleo total</span>
            </div>
          </CausalTooltip>
          <p className="mt-3 text-xs text-slate-400">
            La informalidad reduce la base formal: la recaudación de renta y consumo sólo
            alcanza a la porción registrada de la economía, así que una tasa alta limita los
            ingresos públicos para un mismo tipo impositivo.
          </p>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900 p-4">
          <CausalTooltip
            label="Clima de inversión"
            metric={report?.investmentClimate}
            unit="index"
          >
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Clima de inversión
              </span>
              <span
                data-testid="investment-climate-value"
                className="text-2xl font-semibold tabular-nums text-slate-50"
              >
                {formatIndex(investmentClimate)}
              </span>
              <span className="text-xs text-slate-500">índice 0–100</span>
            </div>
          </CausalTooltip>

          <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Pilares
          </h3>
          <ul className="mt-2 space-y-1">
            {PILLARS.map(({ key, label }) => (
              <li
                key={key}
                data-testid={`climate-pillar-${key}`}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-sm"
              >
                <span className="text-slate-300">{label}</span>
                <span className="font-medium tabular-nums text-slate-100">
                  {formatIndex(pillars[key])}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </section>
  );
}
