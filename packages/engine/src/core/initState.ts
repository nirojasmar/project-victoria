import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import type { CountryProfile } from "../schema/countryProfile";
import { createInitialCrisesState } from "../schema/crises";
import type {
  JournalEntry,
  StructuralModifier,
} from "../schema/journal";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
  SectorGdpBillions,
  SingleCountryWorldState,
} from "../schema/simulationState";
import { computeInvestmentClimateTarget } from "../systems/investment";

/** Valores de partida de las variables externas de la Fase 1. */
export const INITIAL_GLOBAL_ENVIRONMENT: GlobalEnvironmentState = {
  globalOilPriceIndex: 100,
  globalRiskFreeRate: 0.015,
  globalDemandGrowthAnnual: 0.025,
};

/**
 * Clima de inversión inicial con los cinco pilares del motor (estabilidad,
 * infraestructura, impuesto corporativo, riesgo país y educación + I+D), para
 * que el primer tick no introduzca un salto estructural.
 */
function initialInvestmentClimate(
  profile: CountryProfile,
  security: CountryRuntimeState["security"],
  structuralModifiers: StructuralModifier[],
  config: EngineConfig,
): number {
  const infrastructureAverage =
    (profile.infrastructure.energy +
      profile.infrastructure.transport +
      profile.infrastructure.telecom) /
    3;

  return computeInvestmentClimateTarget(
    { ...profile, security, structuralModifiers },
    infrastructureAverage,
    config,
  );
}

/** Convierte las participaciones sectoriales del perfil en PIB absoluto. */
function initialSectorGdp(profile: CountryProfile): SectorGdpBillions {
  const { gdpBillionsUsd, sectors } = profile.economy;
  // Normaliza participaciones (el esquema tolera 1e-4) para que el PIB sectorial sume gdpBillionsUsd.
  const totalShare =
    sectors.agriculture +
    sectors.oilAndMining +
    sectors.industry +
    sectors.services +
    sectors.technology;
  const gdpPerShare = gdpBillionsUsd / totalShare;
  return {
    agriculture: sectors.agriculture * gdpPerShare,
    oilAndMining: sectors.oilAndMining * gdpPerShare,
    industry: sectors.industry * gdpPerShare,
    services: sectors.services * gdpPerShare,
    technology: sectors.technology * gdpPerShare,
  };
}

/** Copia profunda de un modificador estructural para aislar el estado del perfil. */
function copyStructuralModifier(modifier: StructuralModifier): StructuralModifier {
  return { ...modifier, effects: { ...modifier.effects } };
}

/** Copia profunda de un objetivo de Journal, incluida su recompensa estructural. */
function copyJournalEntry(entry: JournalEntry): JournalEntry {
  return {
    ...entry,
    targetConditions: entry.targetConditions.map((condition) => ({ ...condition })),
    ...(entry.rewardModifier
      ? { rewardModifier: copyStructuralModifier(entry.rewardModifier) }
      : {}),
  };
}

/**
 * Construye el estado inicial del mes `startDate` del perfil sin mutarlo.
 * Los saldos y el crecimiento del "último tick" arrancan en 0: aún no hay
 * mes anterior.
 */
export function createInitialState(
  profile: CountryProfile,
  config: EngineConfig = ENGINE_CONFIG,
): SingleCountryWorldState {
  // Normaliza antes de calcular el clima: los perfiles legacy pueden omitir
  // seguridad, modificadores y Journal.
  const security: CountryRuntimeState["security"] = {
    ...(profile.security ?? { securityIndex: 65, internalConflictSeverity: 0 }),
  };
  const structuralModifiers = (profile.structuralModifiers ?? []).map(
    copyStructuralModifier,
  );
  const journalEntries = (profile.journalEntries ?? []).map(copyJournalEntry);

  const country: CountryRuntimeState = {
    id: profile.id,
    name: profile.name,
    region: profile.region,
    playable: profile.playable,
    demographics: { ...profile.demographics },
    economy: {
      ...profile.economy,
      sectors: { ...profile.economy.sectors },
    },
    fiscal: {
      ...profile.fiscal,
      taxRates: { ...profile.fiscal.taxRates },
      budgetPctGdp: { ...profile.fiscal.budgetPctGdp },
    },
    trade: { ...profile.trade },
    infrastructure: { ...profile.infrastructure },
    politics: { ...profile.politics },
    security,
    crises: createInitialCrisesState(),
    structuralModifiers,
    journalEntries,
    sectorGdpBillions: initialSectorGdp(profile),
    investmentClimate: initialInvestmentClimate(
      profile,
      security,
      structuralModifiers,
      config,
    ),
    lastFiscalBalanceBillions: 0,
    lastTradeBalanceBillions: 0,
    lastMonthlyGdpGrowth: 0,
    baselineExportGdpShare:
      profile.trade.exportsBillionsUsd / profile.economy.gdpBillionsUsd,
    baselineImportGdpShare:
      profile.trade.importsBillionsUsd / profile.economy.gdpBillionsUsd,
  };

  return {
    tick: 0,
    year: Number(profile.startDate.slice(0, 4)),
    month: Number(profile.startDate.slice(5, 7)),
    week: 1,
    country,
    global: { ...INITIAL_GLOBAL_ENVIRONMENT },
  };
}
