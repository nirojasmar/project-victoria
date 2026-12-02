import { KpiCard } from "../common/KpiCard";
import { formatSignedMetricDelta } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

export function KpiStrip() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);
  const causalLog = useGameStore(selectors.causalLog);

  if (!world || !playerCountryId) {
    return null;
  }
  const country = world.countries[playerCountryId];
  if (!country) {
    return null;
  }

  const lastReport = causalLog[causalLog.length - 1];
  const report = lastReport?.countries[playerCountryId] ?? null;

  return (
    <section aria-label="Indicadores clave" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <KpiCard
        label="PIB"
        value={country.economy.gdpBillionsUsd}
        metric={report?.gdp}
        unit="billionsUsd"
      />
      <KpiCard
        label="Inflación"
        value={country.economy.inflationRate}
        metric={report?.inflationRate}
        unit="percent"
        invertColor
      />
      <KpiCard
        label="Desempleo"
        value={country.economy.unemploymentRate}
        metric={report?.unemploymentRate}
        unit="percent"
        invertColor
      />
      <KpiCard
        label="Déficit / Deuda-PIB"
        value={country.fiscal.debtToGdpRatio}
        metric={report?.debtToGdpRatio}
        unit="percent"
        invertColor
        subtitle={
          report === null
            ? "Sin cierre mensual aún"
            : `Balance mensual: ${formatSignedMetricDelta(country.lastFiscalBalanceBillions, "billionsUsd")}`
        }
      />
      <KpiCard
        label="Aprobación"
        value={country.politics.governmentApproval}
        metric={report?.governmentApproval}
        unit="index"
        align="right"
      />
      <KpiCard
        label="Estabilidad Social"
        value={country.politics.socialStability}
        metric={report?.socialStability}
        unit="index"
        align="right"
      />
    </section>
  );
}
