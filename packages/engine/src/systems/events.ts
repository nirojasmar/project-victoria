import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { historyDate } from "../core/history";
import { assertFinite, clamp } from "../core/math";
import type { CountryRuntimeState, SectorId } from "../schema/simulationState";
import type { CountryEventEffect, WorldEventCatalog } from "../schema/worldEvents";
import {
  MAX_TRADE_FRICTION,
  getBilateralValue,
  type ActiveEventRecord,
  type CountryId,
  type TradeFrictionMatrix,
  type WorldState,
} from "../schema/worldState";

/** Shocks de crecimiento sectorial temporales, por país y sector, en decimal. */
export type SectorGrowthShocks = Partial<
  Record<CountryId, Partial<Record<SectorId, number>>>
>;

/** Resultado del paso de eventos históricos de un tick. */
export interface EventsStepResult {
  /** Mundo con los efectos aplicados y los eventos registrados. */
  world: WorldState;
  /** Eventos disparados en este tick (vacío si no corresponde ninguno). */
  triggered: readonly ActiveEventRecord[];
  /** Multiplicador acumulado del precio del petróleo (1 = sin shock). */
  oilPriceShockMultiplier: number;
  /**
   * Shocks de crecimiento sectorial temporales que el orquestador pasa a
   * `stepEconomy` en el mismo tick; no se aplican al estado aquí.
   */
  sectorGrowthShocks: SectorGrowthShocks;
}

function neutralResult(world: WorldState): EventsStepResult {
  return {
    world,
    triggered: [],
    oilPriceShockMultiplier: 1,
    sectorGrowthShocks: {},
  };
}

function dateKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function optionalFinite(value: number | undefined, label: string): number {
  return value === undefined ? 0 : assertFinite(value, label);
}

function updateCountry(
  world: WorldState,
  drafts: Record<CountryId, CountryRuntimeState>,
  id: CountryId,
  patch: (country: CountryRuntimeState) => CountryRuntimeState,
): void {
  const current = drafts[id] ?? world.countries[id];
  if (current === undefined) {
    return;
  }
  drafts[id] = patch(current);
}

function addSectorShock(
  store: SectorGrowthShocks,
  id: CountryId,
  sector: SectorId,
  delta: number,
): void {
  const current = store[id] ?? {};
  store[id] = { ...current, [sector]: (current[sector] ?? 0) + delta };
}

/**
 * Aplica un efecto de país sobre un borrador del estado. Las modificaciones
 * respetan las cotas de configuración y no mutan el país original.
 */
function applyCountryEffect(
  world: WorldState,
  drafts: Record<CountryId, CountryRuntimeState>,
  id: CountryId,
  effect: CountryEventEffect,
  config: EngineConfig,
  sectorGrowthShocks: SectorGrowthShocks,
): void {
  const { events, infrastructure, inflation, investmentClimate, politics } = config;

  if (effect.energyInfraShock !== undefined) {
    const shock = assertFinite(effect.energyInfraShock, `${id}.energyInfraShock`);
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      infrastructure: {
        ...country.infrastructure,
        energy: clamp(
          country.infrastructure.energy + shock,
          infrastructure.minIndex,
          infrastructure.maxIndex,
        ),
      },
    }));
  }

  if (effect.inflationShock !== undefined || effect.energyCostShock !== undefined) {
    // El encarecimiento energético se transmite a precios con el mismo shock.
    const shock =
      optionalFinite(effect.inflationShock, `${id}.inflationShock`) +
      optionalFinite(effect.energyCostShock, `${id}.energyCostShock`);
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      economy: {
        ...country.economy,
        inflationRate: clamp(
          country.economy.inflationRate + shock,
          inflation.minRate,
          inflation.maxRate,
        ),
      },
    }));
  }

  if (effect.defenseBudgetPressure !== undefined) {
    const pressure = assertFinite(
      effect.defenseBudgetPressure,
      `${id}.defenseBudgetPressure`,
    );
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        budgetPctGdp: {
          ...country.fiscal.budgetPctGdp,
          defense: clamp(
            country.fiscal.budgetPctGdp.defense + pressure,
            events.minShare,
            events.maxShare,
          ),
        },
      },
    }));
  }

  if (effect.defenseTargetPctGdp !== undefined) {
    const target = assertFinite(effect.defenseTargetPctGdp, `${id}.defenseTargetPctGdp`);
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        budgetPctGdp: {
          ...country.fiscal.budgetPctGdp,
          defense: clamp(
            Math.max(country.fiscal.budgetPctGdp.defense, target),
            events.minShare,
            events.maxShare,
          ),
        },
      },
    }));
  }

  if (effect.specialDefenseFundBillionsUsd !== undefined) {
    const fund = assertFinite(
      effect.specialDefenseFundBillionsUsd,
      `${id}.specialDefenseFundBillionsUsd`,
    );
    updateCountry(world, drafts, id, (country) => {
      const debt = assertFinite(
        country.fiscal.debtBillionsUsd + fund,
        `${id}.debtBillionsUsd`,
      );
      const gdp = country.economy.gdpBillionsUsd;
      return {
        ...country,
        fiscal: {
          ...country.fiscal,
          debtBillionsUsd: debt,
          debtToGdpRatio: gdp > 0 ? debt / gdp : country.fiscal.debtToGdpRatio,
        },
      };
    });
  }

  if (effect.exchangeRateShock !== undefined) {
    const shock = assertFinite(effect.exchangeRateShock, `${id}.exchangeRateShock`);
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      economy: {
        ...country.economy,
        exchangeRateIndex: Math.max(
          events.exchangeRateIndexMin,
          country.economy.exchangeRateIndex + shock,
        ),
      },
    }));
  }

  if (effect.socialStabilityDelta !== undefined) {
    const delta = assertFinite(effect.socialStabilityDelta, `${id}.socialStabilityDelta`);
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      politics: {
        ...country.politics,
        socialStability: clamp(
          country.politics.socialStability + delta,
          politics.minIndex,
          politics.maxIndex,
        ),
      },
    }));
  }

  if (effect.investmentClimateShock !== undefined) {
    const shock = assertFinite(
      effect.investmentClimateShock,
      `${id}.investmentClimateShock`,
    );
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      investmentClimate: clamp(
        country.investmentClimate + shock,
        investmentClimate.minIndex,
        investmentClimate.maxIndex,
      ),
    }));
  }

  if (effect.governmentApprovalReset !== undefined) {
    const approval = assertFinite(
      effect.governmentApprovalReset,
      `${id}.governmentApprovalReset`,
    );
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      politics: {
        ...country.politics,
        governmentApproval: clamp(approval, politics.minIndex, politics.maxIndex),
      },
    }));
  }

  if (effect.governmentApprovalDelta !== undefined) {
    const delta = assertFinite(
      effect.governmentApprovalDelta,
      `${id}.governmentApprovalDelta`,
    );
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      politics: {
        ...country.politics,
        governmentApproval: clamp(
          country.politics.governmentApproval + delta,
          politics.minIndex,
          politics.maxIndex,
        ),
      },
    }));
  }

  if (effect.bondYieldShock !== undefined) {
    const shock = assertFinite(effect.bondYieldShock, `${id}.bondYieldShock`);
    updateCountry(world, drafts, id, (country) => ({
      ...country,
      fiscal: {
        ...country.fiscal,
        bondYield10y: Math.max(events.minBondYield, country.fiscal.bondYield10y + shock),
      },
    }));
  }

  if (effect.servicesGrowthShock !== undefined) {
    addSectorShock(
      sectorGrowthShocks,
      id,
      "services",
      assertFinite(effect.servicesGrowthShock, `${id}.servicesGrowthShock`),
    );
  }

  if (effect.industryGrowthShock !== undefined) {
    addSectorShock(
      sectorGrowthShocks,
      id,
      "industry",
      assertFinite(effect.industryGrowthShock, `${id}.industryGrowthShock`),
    );
  }

  // `energyTransitionPriority` y `oilTransitionDebate` no tienen campo numérico
  // en el estado de Fase 2; se conservan en el catálogo para fases posteriores.
}

/**
 * Sube la fricción bilateral (sanciones, embargos) entre el país sancionado y
 * el resto de países afectados por el evento, en ambos sentidos.
 */
function applySanctionPenalty(
  world: WorldState,
  drafts: Record<CountryId, Record<CountryId, number>>,
  id: CountryId,
  affected: readonly string[],
  penalty: number,
): void {
  if (world.countries[id] === undefined) {
    return;
  }
  const value = clamp(
    assertFinite(penalty, `${id}.tariffAndSanctionPenalty`),
    0,
    MAX_TRADE_FRICTION,
  );
  for (const other of affected) {
    if (other === id || world.countries[other] === undefined) {
      continue;
    }
    for (const [from, to] of [
      [id, other],
      [other, id],
    ] as const) {
      const row = drafts[from] ?? { ...(world.tradeFrictions[from] ?? {}) };
      row[to] = Math.max(
        row[to] ?? getBilateralValue(world.tradeFrictions, from, to),
        value,
      );
      drafts[from] = row;
    }
  }
}

/**
 * Dispara los eventos históricos del tick actual y traduce sus efectos
 * sugeridos a cambios de estado puros. En modo `sandbox` no hay eventos.
 *
 * Los eventos ya registrados en `world.triggeredEvents` no se repiten, lo que
 * hace el paso idempotente para el mismo tick. Las sanciones se registran en
 * `world.tradeFrictions` y los shocks de crecimiento sectorial se devuelven
 * aparte para que el orquestador los inyecte en `stepEconomy`.
 */
export function stepEvents(
  world: WorldState,
  catalog: WorldEventCatalog,
  config: EngineConfig = ENGINE_CONFIG,
): EventsStepResult {
  if (world.mode !== "historical_2022") {
    return neutralResult(world);
  }

  const monthKey = dateKey(world.year, world.month);
  const weekKey = historyDate(world.year, world.month, world.week);
  const alreadyFired = new Set(world.triggeredEvents.map((event) => event.id));
  const due = catalog.events.filter((event) => {
    if (alreadyFired.has(event.id)) {
      return false;
    }
    if (event.date === weekKey) {
      return true;
    }
    return world.week === 1 && event.date === monthKey;
  });
  if (due.length === 0) {
    return neutralResult(world);
  }

  const drafts: Record<CountryId, CountryRuntimeState> = {};
  const frictionDrafts: Record<CountryId, Record<CountryId, number>> = {};
  const sectorGrowthShocks: SectorGrowthShocks = {};
  const triggered: ActiveEventRecord[] = [];
  let oilPriceShockMultiplier = 1;

  for (const event of due) {
    // Defensa en profundidad: un catálogo no validado podría repetir el mismo ID.
    if (alreadyFired.has(event.id)) {
      continue;
    }
    alreadyFired.add(event.id);

    if (event.suggestedEffects.globalOilPriceMultiplier !== undefined) {
      oilPriceShockMultiplier *= assertFinite(
        event.suggestedEffects.globalOilPriceMultiplier,
        `${event.id}.globalOilPriceMultiplier`,
      );
    }

    for (const id of event.affectedCountries) {
      const effect = event.suggestedEffects[id];
      if (effect === undefined) {
        continue;
      }
      if (effect.tariffAndSanctionPenalty !== undefined) {
        applySanctionPenalty(
          world,
          frictionDrafts,
          id,
          event.affectedCountries,
          effect.tariffAndSanctionPenalty,
        );
      }
      applyCountryEffect(world, drafts, id, effect, config, sectorGrowthShocks);
    }

    triggered.push({
      id: event.id,
      date: event.date,
      title: event.title,
      affectedCountries: [...event.affectedCountries],
    });
  }

  const nextWorld: WorldState = {
    ...world,
    countries:
      Object.keys(drafts).length === 0 ? world.countries : { ...world.countries, ...drafts },
    tradeFrictions:
      Object.keys(frictionDrafts).length === 0
        ? world.tradeFrictions
        : ({ ...world.tradeFrictions, ...frictionDrafts } satisfies TradeFrictionMatrix),
    triggeredEvents: [...world.triggeredEvents, ...triggered],
  };

  return {
    world: nextWorld,
    triggered,
    oilPriceShockMultiplier: clamp(
      oilPriceShockMultiplier,
      config.globalMarkets.oilShockMultiplierMin,
      config.globalMarkets.oilShockMultiplierMax,
    ),
    sectorGrowthShocks,
  };
}
