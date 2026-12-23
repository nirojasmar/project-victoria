import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import type { Rng } from "../core/rng";
import { createTrackedMetric, type TrackedMetric } from "../core/tracked";
import type { InboxMessage } from "../schema/inbox";
import type { ParliamentState, PoliticalFaction } from "../schema/politicsLaws";
import type { CountryRuntimeState } from "../schema/simulationState";

export interface ElectionsOptions {
  /** Hubo un escándalo legislativo desde la última elección. */
  recentScandal?: boolean;
  /** Número de escándalos recientes acumulados. */
  recentScandalCount?: number;
  tick?: number;
  date?: string;
}

export interface ElectionsStepResult {
  country: CountryRuntimeState;
  parliament: ParliamentState;
  /** `true` si esta semana se celebraron elecciones. */
  held: boolean;
  weeksUntilElection: number;
  message?: InboxMessage;
  /** Cambio de escaños de la coalición gobernante en la cámara baja. */
  coalitionSeatChange?: TrackedMetric;
}

function cloneFaction(faction: PoliticalFaction): PoliticalFaction {
  return {
    ...faction,
    ideology: { ...faction.ideology },
  };
}

function cloneParliament(parliament: ParliamentState): ParliamentState {
  return {
    ...parliament,
    factions: parliament.factions,
    activeLaws: { ...parliament.activeLaws },
  };
}

/** Reparte shares normalizados con suma exacta 1 y todos en [0,1]. */
function normalizeShares(raw: readonly number[]): number[] {
  if (raw.length === 0) {
    return [];
  }
  const total = raw.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0) {
    const equal = 1 / raw.length;
    return raw.map((_, index) => (index === raw.length - 1 ? 1 - equal * (raw.length - 1) : equal));
  }
  const shares = raw.map((value) => clamp(value / total, 0, 1));
  const lastIndex = shares.length - 1;
  const sumBeforeLast = shares
    .slice(0, lastIndex)
    .reduce((sum, value) => sum + value, 0);
  const last = 1 - sumBeforeLast;
  if (last < 0) {
    const equal = 1 / shares.length;
    return shares.map((_, index) =>
      index === lastIndex ? 1 - equal * (shares.length - 1) : equal,
    );
  }
  shares[lastIndex] = last;
  return shares;
}

function coalitionShareLower(factions: readonly PoliticalFaction[]): number {
  return factions.reduce(
    (sum, faction) => sum + (faction.inCoalition ? faction.lowerSeatsShare : 0),
    0,
  );
}

/**
 * Avanza una semana el calendario electoral y, si toca, reparte escaños.
 *
 * En autocracias o con `electionIntervalWeeks === 0` no hay elecciones y el
 * estado vuelve intacto. En democracias e híbridos el desempeño macro, la
 * aprobación y los escándalos recientes ajustan el peso de la coalición; en
 * híbridos se suma una ventaja de incumbencia. Cada cámara se normaliza por
 * separado para conservar la suma exacta de shares en 1.
 */
export function stepElections(
  country: CountryRuntimeState,
  parliament: ParliamentState,
  rng: Rng,
  config: EngineConfig = ENGINE_CONFIG,
  options: ElectionsOptions = {},
): ElectionsStepResult {
  const nextParliament = cloneParliament(parliament);

  if (parliament.regimeType === "autocracy" || parliament.electionIntervalWeeks === 0) {
    return {
      country,
      parliament: nextParliament,
      held: false,
      weeksUntilElection: parliament.weeksUntilElection,
    };
  }

  if (parliament.factions.length === 0) {
    nextParliament.weeksUntilElection = 0;
    return {
      country,
      parliament: nextParliament,
      held: false,
      weeksUntilElection: 0,
    };
  }

  const interval = assertFinite(
    parliament.electionIntervalWeeks,
    `parliament.electionIntervalWeeks`,
  );
  if (!Number.isInteger(interval) || interval <= 0) {
    throw new RangeError("parliament.electionIntervalWeeks debe ser un entero positivo");
  }
  const weeksUntil = assertFinite(
    parliament.weeksUntilElection,
    "parliament.weeksUntilElection",
  );
  if (!Number.isInteger(weeksUntil) || weeksUntil < 0) {
    throw new RangeError("parliament.weeksUntilElection debe ser un entero no negativo");
  }

  const weeksAfterTick = weeksUntil - 1;
  if (weeksAfterTick > 0) {
    nextParliament.weeksUntilElection = weeksAfterTick;
    return {
      country,
      parliament: nextParliament,
      held: false,
      weeksUntilElection: weeksAfterTick,
    };
  }

  nextParliament.weeksUntilElection = interval;
  const factions = parliament.factions.map(cloneFaction);
  nextParliament.factions = factions;

  const approval = assertFinite(
    country.politics.governmentApproval,
    `country(${country.id}).politics.governmentApproval`,
  );
  const inflation = assertFinite(
    country.economy.inflationRate,
    `country(${country.id}).economy.inflationRate`,
  );
  const unemployment = assertFinite(
    country.economy.unemploymentRate,
    `country(${country.id}).economy.unemploymentRate`,
  );
  const weeklyGrowth = assertFinite(
    country.lastMonthlyGdpGrowth,
    `country(${country.id}).lastMonthlyGdpGrowth`,
  );
  const annualGrowth =
    Math.pow(Math.max(1 + weeklyGrowth, 0), config.time.ticksPerYear) - 1;

  const approvalPerformance = ((approval - 50) / 50) * config.elections.approvalWeight;
  const inflationPenalty =
    clamp(
      (inflation - config.elections.inflationNeutral) / config.elections.inflationSpan,
      -2,
      2,
    ) * config.elections.inflationWeight;
  const unemploymentPenalty =
    clamp(
      (unemployment - config.elections.unemploymentNeutral) /
        config.elections.unemploymentSpan,
      -2,
      2,
    ) * config.elections.unemploymentWeight;
  const growthPerformance =
    clamp(annualGrowth / config.elections.growthSpan, -2, 2) *
    config.elections.growthWeight;
  const performance =
    approvalPerformance - inflationPenalty - unemploymentPenalty + growthPerformance;

  const scandalCount = assertFinite(
    options.recentScandalCount ?? 0,
    "elections.recentScandalCount",
  );
  if (!Number.isInteger(scandalCount) || scandalCount < 0) {
    throw new RangeError("elections.recentScandalCount debe ser un entero no negativo");
  }
  const scandalPenalty =
    ((options.recentScandal ? 1 : 0) + scandalCount) *
    config.elections.scandalCoalitionPenalty;

  const coalitionMultiplier = clamp(
    1 +
      performance * config.elections.governmentSensitivity -
      scandalPenalty +
      (parliament.regimeType === "hybrid" ? config.elections.hybridIncumbencyBias : 0),
    config.elections.minCoalitionMultiplier,
    config.elections.maxCoalitionMultiplier,
  );

  const noiseAmplitude = clamp(config.elections.noiseAmplitude, 0, 1);
  const noises = factions.map((_, index) => {
    const roll = assertFinite(rng.next(), `elections.rng.next(${index})`);
    return 1 + (roll * 2 - 1) * noiseAmplitude;
  });

  const lowerWeights = factions.map(
    (faction, index) =>
      faction.lowerSeatsShare *
      (faction.inCoalition ? coalitionMultiplier : 1) *
      noises[index]!,
  );
  const upperWeights = factions.map(
    (faction, index) =>
      faction.upperSeatsShare *
      (faction.inCoalition ? coalitionMultiplier : 1) *
      noises[index]!,
  );
  const lowerShares = normalizeShares(lowerWeights);
  const upperShares = normalizeShares(upperWeights);

  const previousCoalitionShare = coalitionShareLower(factions);
  factions.forEach((faction, index) => {
    faction.lowerSeatsShare = lowerShares[index]!;
    faction.upperSeatsShare = upperShares[index]!;
  });
  const nextCoalitionShare = coalitionShareLower(factions);

  const coalitionSeatChange = createTrackedMetric(
    previousCoalitionShare,
    [
      {
        id: "election_result",
        label: "Resultado electoral de la coalición",
        delta: nextCoalitionShare - previousCoalitionShare,
      },
    ],
    [config.elections.minSeatShare, config.elections.maxSeatShare] as const,
  );

  const tick = options.tick ?? 0;
  if (!Number.isInteger(tick) || tick < 0) {
    throw new RangeError("elections.tick debe ser un entero no negativo");
  }
  const message: InboxMessage = {
    id: `election:${tick}`,
    tick,
    date: options.date ?? "Jornada electoral",
    category: "news",
    sender: "interior_seguridad",
    title: "Resultado de las elecciones legislativas",
    body: `La coalición gobernante conserva el ${(nextCoalitionShare * 100).toFixed(1)}% de los escaños de la cámara baja.`,
    severity: "info",
    read: false,
  };

  return {
    country,
    parliament: nextParliament,
    held: true,
    weeksUntilElection: interval,
    message,
    coalitionSeatChange,
  };
}
