import type { TrackedMetric } from "../core/tracked";
import type { CabinetAction } from "../systems/cabinet";
import type { LegislativeAction } from "../systems/legislation";
import type { CabinetStateV2 } from "./cabinet";
import type { CountryProfile } from "./countryProfile";
import type { CountryCrisesState, CrisisAlert } from "./crises";
import type {
  BudgetBlockId,
  BudgetLevel,
  DiscretePoliciesState,
  DiscretePolicyPatch,
} from "./discretePolicies";
import type { CountrySecurity, JournalEntry, StructuralModifier } from "./journal";
import type { PoliticsV2State } from "./reforms";
import type { MegaprojectId, RegionRuntimeState } from "./regions";
import type { ResourceId, ResourcePolicy } from "./resources";
import type { TechBranch } from "./technology";
import type { DiplomaticAction } from "./diplomacy";
import type { CyberAction } from "./cyber";

/** Identificadores de los cinco sectores productivos. */
export type SectorId = keyof CountryProfile["economy"]["sectors"];

/** Semana dentro del mes comercial de 4 semanas (`1..4`). */
export type WeekOfMonth = 1 | 2 | 3 | 4;

/** PIB sectorial absoluto del mes en curso, en miles de millones USD. */
export type SectorGdpBillions = Record<SectorId, number>;

/**
 * Fotografía mensual de un país: los bloques del perfil más las variables
 * dinámicas que los sistemas recalculan en cada tick.
 */
export interface CountryRuntimeState {
  id: string;
  /** Nombre legible del país (ej. "Colombia"); los estados antiguos pueden carecer de él. */
  name?: string;
  /** Región geográfica/económica declarada en el perfil (ej. "Europa", "Global"). */
  region: string;
  /** Si el país es jugable o queda bajo control de la IA. */
  playable: boolean;
  demographics: CountryProfile["demographics"];
  economy: CountryProfile["economy"];
  fiscal: CountryProfile["fiscal"];
  trade: CountryProfile["trade"];
  infrastructure: CountryProfile["infrastructure"];
  politics: CountryProfile["politics"];
  /** Seguridad interior y severidad del conflicto interno. */
  security: CountrySecurity;
  /** Estado persistente de las crisis agudas (deuda, reservas, inflación, social). */
  crises: CountryCrisesState;
  /** Modificadores estructurales actualmente activos en el país. */
  structuralModifiers: StructuralModifier[];
  /** Objetivos de Journal y su progreso acumulado. */
  journalEntries: JournalEntry[];
  sectorGdpBillions: SectorGdpBillions;
  /** Índice 0-100 de atractivo para la inversión privada. */
  investmentClimate: number;
  /** Prestigio acumulado por inauguración de Obras Únicas (opcional, fallback 0). */
  prestige?: number;
  /** Tecnologías desbloqueadas (Capa 2, opcional hasta Ola 2). */
  unlockedTechIds?: readonly string[];
  /** Saldo fiscal del último tick, en miles de millones USD. */
  lastFiscalBalanceBillions: number;
  /** Saldo comercial del último tick, en miles de millones USD. */
  lastTradeBalanceBillions: number;
  /** Crecimiento mensual del PIB del último tick, en decimal. */
  lastMonthlyGdpGrowth: number;
  /**
   * Participación de exportaciones e importaciones en el PIB fijada al inicio.
   * Es el ancla de los efectos de nivel del comercio (petróleo y tipo de cambio),
   * que convergen a un nivel proporcional al PIB en vez de crecer cada mes.
   */
  baselineExportGdpShare: number;
  baselineImportGdpShare: number;
  /** Regiones/ciudades del país (Capa 1). */
  regions?: RegionRuntimeState[];
  /** Palancas discretas de Capa 1. */
  discretePolicies?: DiscretePoliciesState;
  /** Estado político v2 de Capa 1. */
  politicsV2?: PoliticsV2State;
  /** Gabinete v2 de 4 carteras de Capa 1. */
  cabinetV2?: CabinetStateV2;
}

/** Variables externas mínimas de la Fase 1 (un solo país). */
export interface GlobalEnvironmentState {
  globalOilPriceIndex: number;
  globalRiskFreeRate: number;
  globalDemandGrowthAnnual: number;
}

/** Estado completo de la simulación de un país en el tick semanal en curso. */
export interface SingleCountryWorldState {
  tick: number;
  year: number;
  month: number;
  week: WeekOfMonth;
  country: CountryRuntimeState;
  global: GlobalEnvironmentState;
}

/** Controles que el jugador o la IA ajustan; todo opcional para cambios parciales. */
export interface PolicyDecisions {
  taxRates?: Partial<CountryProfile["fiscal"]["taxRates"]>;
  centralBankRate?: number;
  budgetPctGdp?: Partial<CountryProfile["fiscal"]["budgetPctGdp"]>;
  avgTariffRate?: number;
  /** Políticas indirectas por recurso; cada campo es opcional y se fusiona sobre la actual. */
  resourcePolicies?: Partial<Record<ResourceId, Partial<ResourcePolicy>>>;
  /** Acciones legislativas discretas a aplicar antes de avanzar el trámite. */
  legislativeActions?: readonly LegislativeAction[];
  /** Acciones de gabinete discretas a aplicar antes de evaluar ministros IA. */
  cabinetActions?: readonly CabinetAction[];
  /** Cambio parcial de palancas discretas de Capa 1. */
  discretePolicyPatch?: DiscretePolicyPatch;
  /** Inicia un megaprojecto en una región del país. */
  startMegaproject?: { regionId: string; definitionId: MegaprojectId };
  /** Inicia una Obra Única en su región y país definidos. */
  startUniqueMegaproject?: { regionId?: string; definitionId: string };
  /** Cancela un megaproyecto en obra por su instancia. */
  cancelMegaproject?: { regionId?: string; instanceId: string };
  /** Inicia una Reforma Macro por ID de ley. */
  startReform?: string;
  /** Ofrece una concesión política durante el debate de una reforma. */
  reformConcession?: {
    partyId: string;
    budgetBlock: BudgetBlockId;
    minBudgetLevel: BudgetLevel;
  };
  /** Soborna al legislativo para apoyar la reforma activa. */
  reformBribe?: boolean;
  /** Retira la reforma activa. */
  withdrawReform?: boolean;
  /** Consolida el régimen autocrático si la deriva lo permite. */
  consolidateAutocracy?: boolean;
  /** Retrocede medidas autoritarias y restaura la democracia. */
  restoreDemocracy?: boolean;
  /** Inicia la investigación de una tecnología en una rama (Capa 2). */
  selectTech?: { branch: TechBranch; techId: string };
  /** Acciones diplomáticas bilaterales a aplicar este tick (Capa 2). */
  diplomaticActions?: readonly DiplomaticAction[];
  /** Acciones del dominio cibernético a aplicar este tick (Capa 2). */
  cyberActions?: readonly CyberAction[];
}

/** Métricas trazables que resume el tick mensual. */
export interface MonthlyReport {
  gdp: TrackedMetric;
  inflationRate: TrackedMetric;
  unemploymentRate: TrackedMetric;
  informalityRate: TrackedMetric;
  debtToGdpRatio: TrackedMetric;
  investmentClimate: TrackedMetric;
  governmentApproval: TrackedMetric;
  socialStability: TrackedMetric;
  fiscalBalance: TrackedMetric;
  /** Promedio simple de los índices de energía, transporte y telecomunicaciones. */
  infrastructure: TrackedMetric;
  /** Los tres índices físicos de infraestructura, en `[0, 100]`. */
  infrastructureBreakdown: {
    energy: TrackedMetric;
    transport: TrackedMetric;
    telecom: TrackedMetric;
  };
  /** Saldo comercial del mes, en miles de millones USD. */
  tradeBalance: TrackedMetric;
  /** Índice cambiario relativo a enero de 2022 (100 = base). */
  exchangeRateIndex: TrackedMetric;
  /** Rendimiento anual del bono soberano a 10 años, en decimal. */
  bondYield10y: TrackedMetric;
  /** Índice de seguridad interior del tick, cuando el mundo lo calcula. */
  securityIndex?: TrackedMetric;
  /** Alertas de crisis vigentes al cierre del tick. */
  crisisAlerts?: CrisisAlert[];
  /** Objetivos de Journal completados en este tick. */
  newlyCompletedJournalIds?: string[];
}
