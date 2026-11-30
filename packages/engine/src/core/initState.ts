import { ENGINE_CONFIG } from "../config/constants";
import type { CountryProfile } from "../schema/countryProfile";
import type {
  CountryRuntimeState,
  GlobalEnvironmentState,
  SectorGdpBillions,
  SingleCountryWorldState,
} from "../schema/simulationState";
import { assertFinite, clamp } from "./math";

/** Valores de partida de las variables externas de la Fase 1. */
export const INITIAL_GLOBAL_ENVIRONMENT: GlobalEnvironmentState = {
  globalOilPriceIndex: 100,
  globalRiskFreeRate: 0.015,
  globalDemandGrowthAnnual: 0.025,
};

/** Escala de `creditRatingScore` en los perfiles: 1 = AAA, 18 = CCC. */
const { bestCreditRatingScore, worstCreditRatingScore } = ENGINE_CONFIG.fiscal;

/** Índices normalizados del clima de inversión. */
const { weights, corporateTaxScale, minIndex, maxIndex } = ENGINE_CONFIG.investmentClimate;

/**
 * Clima de inversión inicial con los cuatro drivers del perfil (estabilidad,
 * infraestructura, impuesto corporativo y riesgo país), usando los pesos del
 * motor normalizados sobre esos cuatro. La tarea 2.2 añade educación + I+D.
 */
function initialInvestmentClimate(profile: CountryProfile): number {
  const infrastructureAverage =
    (profile.infrastructure.energy +
      profile.infrastructure.transport +
      profile.infrastructure.telecom) /
    3;
  const corporateTaxIndex = clamp(
    maxIndex - profile.fiscal.taxRates.corporate * corporateTaxScale,
    minIndex,
    maxIndex,
  );
  const creditRiskIndex = clamp(
    ((worstCreditRatingScore - profile.fiscal.creditRatingScore) /
      (worstCreditRatingScore - bestCreditRatingScore)) *
      maxIndex,
    minIndex,
    maxIndex,
  );

  const usedWeight =
    weights.socialStability + weights.infrastructure + weights.corporateTax + weights.countryRisk;
  const target =
    (weights.socialStability * profile.politics.socialStability +
      weights.infrastructure * infrastructureAverage +
      weights.corporateTax * corporateTaxIndex +
      weights.countryRisk * creditRiskIndex) /
    usedWeight;

  return assertFinite(clamp(target, minIndex, maxIndex), `investmentClimate(${profile.id})`);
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

/**
 * Construye el estado inicial del mes `startDate` del perfil sin mutarlo.
 * Los saldos y el crecimiento del "último tick" arrancan en 0: aún no hay
 * mes anterior.
 */
export function createInitialState(profile: CountryProfile): SingleCountryWorldState {
  const country: CountryRuntimeState = {
    id: profile.id,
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
    sectorGdpBillions: initialSectorGdp(profile),
    investmentClimate: initialInvestmentClimate(profile),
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
    country,
    global: { ...INITIAL_GLOBAL_ENVIRONMENT },
  };
}
