import { getBilateralValue, type CountryId } from "@victoria/engine";
import { getCountryProfile } from "../../lib/countryCatalog";
import { formatBillionsUsd, formatPercent } from "../../lib/formatters";
import { selectors, useGameStore } from "../../store/useGameStore";

interface PartnerFlow {
  id: CountryId;
  name: string;
  flowBillionsUsd: number;
  friction: number;
}

const TOP_PARTNERS = 5;

function countryName(id: CountryId): string {
  return getCountryProfile(id)?.name ?? id;
}

function topFlows(flows: readonly PartnerFlow[]): PartnerFlow[] {
  return [...flows]
    .filter((flow) => flow.flowBillionsUsd > 0)
    .sort((a, b) => b.flowBillionsUsd - a.flowBillionsUsd)
    .slice(0, TOP_PARTNERS);
}

function PartnerList({
  title,
  testId,
  flows,
}: {
  title: string;
  testId: string;
  flows: readonly PartnerFlow[];
}) {
  return (
    <div>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {title}
      </h3>
      {flows.length === 0 ? (
        <p className="text-xs text-slate-500">Sin flujos registrados.</p>
      ) : (
        <ul className="space-y-1">
          {flows.map((flow) => (
            <li
              key={flow.id}
              data-testid={`${testId}-${flow.id}`}
              className="flex items-baseline justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5 text-sm"
            >
              <span className="flex items-center gap-2 text-slate-300">
                {flow.name}
                {flow.friction > 0 ? (
                  <span
                    data-testid={`${testId}-friction-${flow.id}`}
                    className="rounded-full border border-rose-800 bg-rose-950/50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-200"
                  >
                    fricción {formatPercent(flow.friction)}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 font-medium tabular-nums text-slate-100">
                {formatBillionsUsd(flow.flowBillionsUsd)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function BilateralPartnersPanel() {
  const world = useGameStore(selectors.world);
  const playerCountryId = useGameStore(selectors.playerCountryId);

  if (!world || !playerCountryId) {
    return null;
  }

  const partners: PartnerFlow[] = world.countryOrder
    .filter((id) => id !== playerCountryId)
    .map((id) => ({
      id,
      name: countryName(id),
      flowBillionsUsd: getBilateralValue(world.bilateralTrade, playerCountryId, id),
      friction: Math.max(
        getBilateralValue(world.tradeFrictions, playerCountryId, id),
        getBilateralValue(world.tradeFrictions, id, playerCountryId),
      ),
    }));

  return (
    <section
      data-testid="bilateral-partners"
      aria-label="Principales socios bilaterales"
      className="rounded-xl border border-slate-800 bg-slate-900 p-4"
    >
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-300">
        Principales socios bilaterales
      </h2>
      <div className="grid gap-4 md:grid-cols-2">
        <PartnerList
          title="Destinos de exportación"
          testId="export-partner"
          flows={topFlows(partners)}
        />
        <PartnerList
          title="Orígenes de importación"
          testId="import-partner"
          flows={topFlows(
            partners.map((partner) => ({
              ...partner,
              flowBillionsUsd: getBilateralValue(
                world.bilateralTrade,
                partner.id,
                playerCountryId,
              ),
            })),
          )}
        />
      </div>
    </section>
  );
}
