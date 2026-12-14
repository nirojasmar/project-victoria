import { KpiCard } from "../common/KpiCard";
import { formatSignedMetricDelta } from "../../lib/formatters";
import { KPI_ICONS } from "../../lib/icons";
import { selectors, useGameStore } from "../../store/useGameStore";

export function KpiStrip() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const causalLog = useGameStore(selectors.causalLog);
  const recordTutorialSignal = useGameStore((state) => state.recordTutorialSignal);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const lastReport = causalLog[causalLog.length - 1];
  const report = lastReport?.countries[playerCountryId] ?? null;
  const handleTooltipOpen = () => recordTutorialSignal("causal-tooltip-opened");

  return (
    <section
      aria-label="Indicadores clave"
      data-tour-id="kpi-strip"
      className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8"
    >
      <KpiCard
        label="PIB"
        icon={KPI_ICONS.gdp}
        value={country.economy.gdpBillionsUsd}
        metric={report?.gdp}
        unit="billionsUsd"
        onOpen={handleTooltipOpen}
      />
      <KpiCard
        label="Inflación"
        icon={KPI_ICONS.inflation}
        value={country.economy.inflationRate}
        metric={report?.inflationRate}
        unit="percent"
        invertColor
        onOpen={handleTooltipOpen}
      />
      <KpiCard
        label="Desempleo"
        icon={KPI_ICONS.unemployment}
        value={country.economy.unemploymentRate}
        metric={report?.unemploymentRate}
        unit="percent"
        invertColor
        onOpen={handleTooltipOpen}
      />
      <KpiCard
        label="Déficit / Deuda-PIB"
        icon={KPI_ICONS.debt}
        value={country.fiscal.debtToGdpRatio}
        metric={report?.debtToGdpRatio}
        unit="percent"
        invertColor
        onOpen={handleTooltipOpen}
        subtitle={
          report === null
            ? "Sin cierre semanal aún"
            : `Balance semanal: ${formatSignedMetricDelta(country.lastFiscalBalanceBillions, "billionsUsd")}`
        }
      />
      <KpiCard
        label="Saldo Fiscal"
        icon={KPI_ICONS.fiscalBalance}
        value={country.lastFiscalBalanceBillions}
        metric={report?.fiscalBalance}
        unit="billionsUsd"
        onOpen={handleTooltipOpen}
      />
      <KpiCard
        label="Seguridad"
        icon={KPI_ICONS.security}
        value={country.security.securityIndex}
        metric={report?.securityIndex}
        unit="index"
        align="right"
        onOpen={handleTooltipOpen}
      />
      <KpiCard
        label="Aprobación"
        icon={KPI_ICONS.approval}
        value={country.politics.governmentApproval}
        metric={report?.governmentApproval}
        unit="index"
        align="right"
        onOpen={handleTooltipOpen}
      />
      <KpiCard
        label="Estabilidad Social"
        icon={KPI_ICONS.socialStability}
        value={country.politics.socialStability}
        metric={report?.socialStability}
        unit="index"
        align="right"
        onOpen={handleTooltipOpen}
      />
    </section>
  );
}
