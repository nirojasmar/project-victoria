import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { DEFAULT_DIFFICULTY, type DifficultyLevel } from "../config/difficulty";
import type { CabinetState, CabinetStateV2 } from "../schema/cabinet";
import type { CountryProfile } from "../schema/countryProfile";
import type { DiscretePoliciesState } from "../schema/discretePolicies";
import type { PoliticsV2State } from "../schema/reforms";
import type { ActiveBill, ParliamentState } from "../schema/politicsLaws";
import type { CountryResourcesState } from "../schema/resources";
import {
  createDefaultResourcePolicyMap,
  createDefaultResourcePriceMap,
  createResourceEndowmentMap,
} from "../schema/resources";
import type { CountryRuntimeState, SectorGdpBillions } from "../schema/simulationState";
import {
  assertCountryId,
  createZeroBilateralMatrix,
  validateBilateralTradeMatrix,
  type BilateralTradeMatrix,
  type CountryId,
  type GlobalMarketState,
  type SimulationMode,
  type WorldState,
  DEFAULT_END_TICK,
} from "../schema/worldState";
import {
  createDefaultResourceCatalogMap,
  createInitialResourceStates,
  type ResourceCatalogMap,
} from "../systems/resources";
import { applyActiveLawModifiers } from "../systems/legislation";
import { createInitialCabinetV2FromPool } from "../systems/cabinetV2";
import { createInitialDiscretePolicies } from "../systems/discretePolicies";
import { createInitialPoliticsV2 } from "../systems/politicsV2";
import { computeEnactedLawsSummary } from "../systems/reforms";
import type { RegionRuntimeState } from "../schema/regions";
import { createInitialRegions } from "../systems/regions";
import { buildInitialBilateralTradeMatrix } from "../systems/worldTradeInit";
import {
  createDefaultTechCatalog,
  createInitialCountryTechnologyState,
} from "../systems/technology";
import { createInitialStrategicResourcesState } from "../systems/strategicResources";
import { createInitialDiplomacyState } from "../systems/diplomacy";
import { createInitialCyberState } from "../systems/cyber";
import type { CountryTechnologyState } from "../schema/technology";
import { INITIAL_GLOBAL_ENVIRONMENT, createInitialState } from "./initState";
import { createRng } from "./rng";
import { assertFinite } from "./math";

export interface WorldInitOptions {
  mode?: SimulationMode;
  difficulty?: DifficultyLevel;
  config?: EngineConfig;
  /** País controlado por el jugador; debe existir entre los perfiles. */
  playerCountryId?: CountryId;
  /** Catálogo de recursos para inicializar los estados productivos. */
  resourceCatalog?: ResourceCatalogMap;
  /** Tick del hito de 10 años; por defecto `config.gameStatus.milestoneTicks`. */
  milestoneTick?: number;
  /** Tick de cierre de era 2200; por defecto 9600. */
  endTick?: number;
}

const EMPTY_SECTOR_GDP: SectorGdpBillions = {
  agriculture: 0,
  oilAndMining: 0,
  industry: 0,
  services: 0,
  technology: 0,
};

function compareIds(a: CountryProfile, b: CountryProfile): number {
  // Comparación ASCII directa: `localeCompare` variaría según la plataforma.
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/** Formato `YYYY-MM` con mes 01-12. */
const START_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function sumRow(
  matrix: BilateralTradeMatrix,
  from: string,
  countryOrder: readonly string[],
): number {
  const row = matrix[from];
  if (!row) throw new Error(`La matriz bilateral no contiene la fila "${from}".`);
  let total = 0;
  for (const to of countryOrder) total += row[to] ?? 0;
  return total;
}

function sumColumn(
  matrix: BilateralTradeMatrix,
  to: string,
  countryOrder: readonly string[],
): number {
  let total = 0;
  for (const from of countryOrder) total += matrix[from]?.[to] ?? 0;
  return total;
}

/**
 * Construye el estado inicial del mundo acoplado a partir de los perfiles
 * nacionales. El orden de entrada no afecta al resultado: `countryOrder` se
 * ordena por ISO3 y los agregados se calculan en ese orden canónico.
 *
 * Tras generar la matriz bilateral, los totales comerciales de cada país se
 * re-sincronizan con las sumas reales de la matriz. Las entidades no jugables
 * absorben el residual, así que sin esta sincronización su comercio declarado
 * y el flujo efectivo no cuadrarían y la conservación mundial fallaría en el
 * tick 0.
 */
export function createInitialWorldState(
  profiles: readonly CountryProfile[],
  options?: WorldInitOptions,
): WorldState {
  if (profiles.length < 2) {
    throw new RangeError(
      "createInitialWorldState requiere al menos 2 perfiles de país.",
    );
  }

  const seen = new Set<string>();
  const startDate = profiles[0]?.startDate;
  if (startDate === undefined) {
    throw new RangeError("createInitialWorldState requiere al menos 2 perfiles de país.");
  }
  if (!START_DATE_PATTERN.test(startDate)) {
    throw new RangeError(
      `startDate inválido "${startDate}": se espera el formato YYYY-MM con mes 01-12.`,
    );
  }

  for (const profile of profiles) {
    assertCountryId(profile.id, "El id del perfil");
    if (seen.has(profile.id)) {
      throw new RangeError(`Los perfiles contienen el ID duplicado "${profile.id}".`);
    }
    seen.add(profile.id);
    if (profile.startDate !== startDate) {
      throw new RangeError(
        `Todos los perfiles deben compartir el mismo startDate (recibidos "${startDate}" y "${profile.startDate}").`,
      );
    }
  }

  const config = options?.config ?? ENGINE_CONFIG;
  const orderedProfiles = [...profiles].sort(compareIds);
  const initialStates = orderedProfiles.map((profile) => createInitialState(profile, config));
  const countryOrder = orderedProfiles.map((profile) => profile.id);

  const playerCountryId =
    options?.playerCountryId === undefined
      ? undefined
      : assertCountryId(options.playerCountryId, "WorldInitOptions.playerCountryId");
  if (playerCountryId !== undefined && !countryOrder.includes(playerCountryId)) {
    throw new RangeError(`El país del jugador "${playerCountryId}" no existe en el mundo.`);
  }

  const bilateralTrade = buildInitialBilateralTradeMatrix(
    initialStates.map((state) => state.country),
    config,
  );

  const matrixErrors = validateBilateralTradeMatrix(bilateralTrade, countryOrder);
  if (matrixErrors.length > 0) {
    throw new Error(`Matriz bilateral inicial inválida: ${matrixErrors.join("; ")}.`);
  }

  const countries: Record<string, CountryRuntimeState> = {};
  const runtimeCountries: CountryRuntimeState[] = [];
  for (const state of initialStates) {
    const base = state.country;
    const gdp = assertFinite(base.economy.gdpBillionsUsd, `PIB de "${base.id}"`);
    if (gdp <= 0) {
      throw new RangeError(`El PIB de "${base.id}" debe ser mayor que 0, recibido ${gdp}.`);
    }
    const exportsBillionsUsd = assertFinite(
      sumRow(bilateralTrade, base.id, countryOrder),
      `Exportaciones de "${base.id}"`,
    );
    const importsBillionsUsd = assertFinite(
      sumColumn(bilateralTrade, base.id, countryOrder),
      `Importaciones de "${base.id}"`,
    );
    const country: CountryRuntimeState = {
      ...base,
      trade: {
        ...base.trade,
        exportsBillionsUsd,
        importsBillionsUsd,
      },
      baselineExportGdpShare: assertFinite(
        exportsBillionsUsd / gdp,
        `baselineExportGdpShare de "${base.id}"`,
      ),
      baselineImportGdpShare: assertFinite(
        importsBillionsUsd / gdp,
        `baselineImportGdpShare de "${base.id}"`,
      ),
    };
    runtimeCountries.push(country);
    countries[base.id] = country;
  }

  let worldGdpBillionsUsd = 0;
  let weightedInflation = 0;
  let worldTradeBillionsUsd = 0;
  for (const country of runtimeCountries) {
    const gdp = country.economy.gdpBillionsUsd;
    worldGdpBillionsUsd += gdp;
    weightedInflation += country.economy.inflationRate * gdp;
    worldTradeBillionsUsd += country.trade.exportsBillionsUsd;
  }

  const reserveCountries = runtimeCountries.filter(
    (country) => country.fiscal.isReserveCurrency,
  );
  const rateCountries =
    reserveCountries.length > 0 ? reserveCountries : runtimeCountries;
  let weightedYield = 0;
  let yieldWeight = 0;
  for (const country of rateCountries) {
    const gdp = country.economy.gdpBillionsUsd;
    weightedYield += country.fiscal.bondYield10y * gdp;
    yieldWeight += gdp;
  }

  const global: GlobalMarketState = {
    worldGdpBillionsUsd: assertFinite(worldGdpBillionsUsd, "worldGdpBillionsUsd"),
    worldInflationWeighted: assertFinite(
      worldGdpBillionsUsd > 0 ? weightedInflation / worldGdpBillionsUsd : 0,
      "worldInflationWeighted",
    ),
    worldTradeBillionsUsd: assertFinite(worldTradeBillionsUsd, "worldTradeBillionsUsd"),
    globalOilPriceIndex: INITIAL_GLOBAL_ENVIRONMENT.globalOilPriceIndex,
    globalRiskFreeRate: assertFinite(
      yieldWeight > 0
        ? weightedYield / yieldWeight
        : INITIAL_GLOBAL_ENVIRONMENT.globalRiskFreeRate,
      "globalRiskFreeRate",
    ),
    globalDemandGrowthAnnual: INITIAL_GLOBAL_ENVIRONMENT.globalDemandGrowthAnnual,
    oilSupplyIndex: 100,
    oilDemandIndex: 100,
    resourcePrices: createDefaultResourcePriceMap(),
  };

  const milestoneTick = options?.milestoneTick ?? config.gameStatus.milestoneTicks;
  const endTick = options?.endTick ?? DEFAULT_END_TICK;
  if (!Number.isInteger(milestoneTick) || milestoneTick <= 0) {
    throw new RangeError(`WorldInitOptions.milestoneTick inválido: ${milestoneTick}`);
  }
  if (!Number.isInteger(endTick) || endTick <= 0) {
    throw new RangeError(`WorldInitOptions.endTick inválido: ${endTick}`);
  }

  const aiMemory: WorldState["aiMemory"] = {};
  const eventFlags: WorldState["eventFlags"] = {};
  const resources: Record<CountryId, CountryResourcesState> = {};
  const discretePolicies: Record<CountryId, DiscretePoliciesState> = {};
  const politicsV2: Record<CountryId, PoliticsV2State> = {};
  const cabinetV2: Record<CountryId, CabinetStateV2> = {};
  const parliament: Record<CountryId, ParliamentState> = {};
  const activeBill: Partial<Record<CountryId, ActiveBill>> = {};
  const cabinet: Record<CountryId, CabinetState> = {};
  const resourceCatalog = options?.resourceCatalog ?? createDefaultResourceCatalogMap();
  orderedProfiles.forEach((profile, index) => {
    const id = countryOrder[index] ?? assertCountryId(profile.id);
    aiMemory[id] = { lastActionTick: -1, lastReasons: [] };
    eventFlags[id] = [];
    const endowments = createResourceEndowmentMap(profile.initialResourceEndowments);
    const runtimeCountry = countries[id];
    resources[id] = {
      policies: createDefaultResourcePolicyMap(),
      endowments,
      states: createInitialResourceStates(
        runtimeCountry?.sectorGdpBillions ?? EMPTY_SECTOR_GDP,
        endowments,
        resourceCatalog,
        config,
      ),
    };
    const electionIntervalWeeks = profile.electionIntervalWeeks ?? 192;
    const activeLaws = { ...(profile.initialLaws ?? {}) };
    parliament[id] = {
      regimeType: profile.regimeType ?? "democracy",
      hasUpperChamber: profile.hasUpperChamber ?? false,
      electionIntervalWeeks,
      weeksUntilElection: electionIntervalWeeks > 0 ? electionIntervalWeeks : 0,
      factions: (profile.factions ?? []).map((faction) => ({
        ...faction,
        ideology: { ...faction.ideology },
      })),
      activeLaws,
    };
    const discrete = createInitialDiscretePolicies(profile);
    discretePolicies[id] = discrete;
    const regions: RegionRuntimeState[] = profile.playable
      ? createInitialRegions(profile)
      : [];
    const politics = createInitialPoliticsV2(profile, runtimeCountry, config);
    politicsV2[id] = politics;
    const cabinetV2State = createInitialCabinetV2FromPool(profile.cabinetPool ?? []);
    cabinetV2[id] = cabinetV2State;
    if (runtimeCountry !== undefined) {
      let nextCountry = applyActiveLawModifiers(runtimeCountry, activeLaws);
      // Efectos estructurales de las leyes macro ya vigentes al inicio de la era.
      const summary = computeEnactedLawsSummary(politics.enactedLaws);
      const macroModifiers = summary.laws.map((law) => ({
        id: `macro_reform:${law.id}`,
        name: law.name,
        description: law.description,
        severity: 1,
        effects: { ...law.effects },
        isRemovable: false,
      }));
      const existingModifiers = nextCountry.structuralModifiers.filter(
        (modifier) => !macroModifiers.some((macro) => macro.id === modifier.id),
      );
      nextCountry = {
        ...nextCountry,
        regions,
        discretePolicies: discrete,
        politicsV2: politics,
        cabinetV2: cabinetV2State,
        structuralModifiers: [...existingModifiers, ...macroModifiers],
      };
      countries[id] = nextCountry;
    }
    cabinet[id] = {};
  });

  const techCatalog = createDefaultTechCatalog();
  const technology: Record<CountryId, CountryTechnologyState> = {};
  for (const id of countryOrder) {
    const country = countries[id];
    if (country === undefined) continue;
    const techState = createInitialCountryTechnologyState(
      country,
      createRng(`init-tech:${id}`),
      {
        catalog: techCatalog,
        context: {
          regions: country.regions,
          discretePolicies: country.discretePolicies,
        },
        config,
      },
    );
    technology[id] = techState;
    countries[id] = { ...country, unlockedTechIds: techState.unlockedTechIds };
  }

  const baseWorld: WorldState = {
    tick: 0,
    year: Number(startDate.slice(0, 4)),
    month: Number(startDate.slice(5, 7)),
    week: 1,
    mode: options?.mode ?? "sandbox",
    difficulty: options?.difficulty ?? DEFAULT_DIFFICULTY,
    countryOrder,
    countries,
    global,
    bilateralTrade,
    tradeFrictions: createZeroBilateralMatrix(countryOrder),
    aiMemory,
    triggeredEvents: [],
    pendingEvents: [],
    resolvedEvents: [],
    interactiveEventCooldowns: {},
    activeTemporaryModifiers: [],
    eventFlags,
    scheduledChainEvents: [],
    inbox: [],
    inboxCooldowns: {},
    gameStatus: { status: "playing", milestoneTick, endTick },
    milestoneTick,
    endTick,
    resources,
    parliament,
    activeBill,
    cabinet,
    discretePolicies,
    politicsV2,
    cabinetV2,
    technology,
    ...(playerCountryId !== undefined ? { playerCountryId } : {}),
  };
  const strategicResources = createInitialStrategicResourcesState(baseWorld, undefined, config);
  const diplomacy = createInitialDiplomacyState(baseWorld, config);
  const cyber = createInitialCyberState(baseWorld, { catalog: techCatalog }, config);
  return { ...baseWorld, strategicResources, diplomacy, cyber };
}
