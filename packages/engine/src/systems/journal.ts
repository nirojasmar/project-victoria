import { ENGINE_CONFIG, type EngineConfig } from "../config/constants";
import { assertFinite, clamp } from "../core/math";
import type {
  JournalConditionOperator,
  JournalEntry,
  JournalMetricKey,
  JournalTargetCondition,
  StructuralModifier,
} from "../schema/journal";
import type { CountryRuntimeState } from "../schema/simulationState";

/** Resultado del paso semanal del Journal de objetivos. */
export interface JournalStepResult {
  /** País actualizado (nuevo objeto, la entrada no se muta). */
  country: CountryRuntimeState;
  /** Objetivos que alcanzaron sus `requiredWeeks` en este tick. */
  newlyCompletedEntries: readonly JournalEntry[];
}

function assertNever(value: never): never {
  throw new Error(`Valor no contemplado en stepJournal: ${String(value)}`);
}

/** Copia profunda de un modificador estructural. */
function copyStructuralModifier(modifier: StructuralModifier): StructuralModifier {
  return { ...modifier, effects: { ...modifier.effects } };
}

/** Copia profunda de un objetivo, incluida su recompensa estructural. */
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
 * Valor actual de una métrica del Journal. Las métricas anualizadas derivan del
 * último tick semanal con `config.time.ticksPerYear` (48), coherente con el
 * resto del motor. Exportada para que la interfaz muestre el valor evaluado
 * sin duplicar fórmulas.
 */
export function resolveJournalMetric(
  country: CountryRuntimeState,
  metric: JournalMetricKey,
  config: EngineConfig = ENGINE_CONFIG,
): number {
  switch (metric) {
    case "securityIndex":
      return assertFinite(
        country.security.securityIndex,
        `stepJournal(${country.id}).securityIndex`,
      );
    case "internalConflictSeverity":
      return assertFinite(
        country.security.internalConflictSeverity,
        `stepJournal(${country.id}).internalConflictSeverity`,
      );
    case "transport":
      return assertFinite(
        country.infrastructure.transport,
        `stepJournal(${country.id}).transport`,
      );
    case "energy":
      return assertFinite(
        country.infrastructure.energy,
        `stepJournal(${country.id}).energy`,
      );
    case "telecom":
      return assertFinite(
        country.infrastructure.telecom,
        `stepJournal(${country.id}).telecom`,
      );
    case "infrastructureAverage": {
      const { energy, transport, telecom } = country.infrastructure;
      return assertFinite(
        (energy + transport + telecom) / 3,
        `stepJournal(${country.id}).infrastructureAverage`,
      );
    }
    case "inflationRate":
      return assertFinite(
        country.economy.inflationRate,
        `stepJournal(${country.id}).inflationRate`,
      );
    case "unemploymentRate":
      return assertFinite(
        country.economy.unemploymentRate,
        `stepJournal(${country.id}).unemploymentRate`,
      );
    case "informalityRate":
      return assertFinite(
        country.economy.informalityRate,
        `stepJournal(${country.id}).informalityRate`,
      );
    case "debtToGdpRatio":
      return assertFinite(
        country.fiscal.debtToGdpRatio,
        `stepJournal(${country.id}).debtToGdpRatio`,
      );
    case "reservesBillionsUsd":
      return assertFinite(
        country.fiscal.reservesBillionsUsd,
        `stepJournal(${country.id}).reservesBillionsUsd`,
      );
    case "bondYield10y":
      return assertFinite(
        country.fiscal.bondYield10y,
        `stepJournal(${country.id}).bondYield10y`,
      );
    case "socialStability":
      return assertFinite(
        country.politics.socialStability,
        `stepJournal(${country.id}).socialStability`,
      );
    case "governmentApproval":
      return assertFinite(
        country.politics.governmentApproval,
        `stepJournal(${country.id}).governmentApproval`,
      );
    case "investmentClimate":
      return assertFinite(
        country.investmentClimate,
        `stepJournal(${country.id}).investmentClimate`,
      );
    case "gdpGrowthAnnual": {
      const weeklyGrowth = assertFinite(
        country.lastMonthlyGdpGrowth,
        `stepJournal(${country.id}).lastMonthlyGdpGrowth`,
      );
      const annualGrowth =
        Math.pow(Math.max(1 + weeklyGrowth, 0), config.time.ticksPerYear) - 1;
      return assertFinite(annualGrowth, `stepJournal(${country.id}).gdpGrowthAnnual`);
    }
    case "fiscalBalancePctGdp": {
      const gdp = assertFinite(
        country.economy.gdpBillionsUsd,
        `stepJournal(${country.id}).gdpBillionsUsd`,
      );
      const weeklyBalance = assertFinite(
        country.lastFiscalBalanceBillions,
        `stepJournal(${country.id}).lastFiscalBalanceBillions`,
      );
      // Mismo denominador seguro que `stepFiscal` para no dividir por cero.
      const safeGdp = gdp > 0 ? gdp : 1e-9;
      return assertFinite(
        (weeklyBalance * config.time.ticksPerYear) / safeGdp,
        `stepJournal(${country.id}).fiscalBalancePctGdp`,
      );
    }
    default:
      return assertNever(metric);
  }
}

/** Evalúa una condición con el operador declarado sobre el valor actual. */
function meetsCondition(
  country: CountryRuntimeState,
  condition: JournalTargetCondition,
  config: EngineConfig,
): boolean {
  const current = assertFinite(
    resolveJournalMetric(country, condition.metric, config),
    `stepJournal(${country.id}).${condition.metric}`,
  );
  const threshold = assertFinite(
    condition.threshold,
    `stepJournal(${country.id}).${condition.metric}.threshold`,
  );

  switch (condition.operator) {
    case ">=":
      return current >= threshold;
    case "<=":
      return current <= threshold;
    case ">":
      return current > threshold;
    case "<":
      return current < threshold;
    default:
      return assertNever(condition.operator);
  }
}

/** Aplica la recompensa declarativa sin duplicar modificadores ya activos. */
function addReward(
  modifiers: StructuralModifier[],
  reward: StructuralModifier | undefined,
): void {
  if (reward === undefined) {
    return;
  }
  if (modifiers.some((modifier) => modifier.id === reward.id)) {
    return;
  }
  modifiers.push(copyStructuralModifier(reward));
}

/**
 * Avanza el Journal de objetivos un tick semanal.
 *
 * Un objetivo activo suma una semana a su racha (`weeksMet`) solo si cumple
 * todas sus condiciones; si alguna falla, la racha vuelve a cero. Al alcanzar
 * `requiredWeeks` se marca `completed`, se retira su `removesModifierId` (solo
 * si es removible) y se activa su `rewardModifier`. Las entradas no activas se
 * conservan intactas.
 *
 * Función pura y determinista: no muta `country` ni usa aleatoriedad.
 */
export function stepJournal(
  country: CountryRuntimeState,
  config: EngineConfig = ENGINE_CONFIG,
): JournalStepResult {
  const structuralModifiers = country.structuralModifiers.map(copyStructuralModifier);
  const newlyCompletedEntries: JournalEntry[] = [];

  const journalEntries = country.journalEntries.map((entry) => {
    if (entry.status !== "active") {
      return copyJournalEntry(entry);
    }
    // Las entradas vinculadas a Obras Únicas las sincroniza `stepMegaprojects`.
    if (entry.megaprojectInstanceId !== undefined) {
      return copyJournalEntry(entry);
    }

    const allConditionsMet = entry.targetConditions.every((condition) =>
      meetsCondition(country, condition, config),
    );
    const previousWeeksMet = assertFinite(
      entry.weeksMet,
      `stepJournal(${country.id}).${entry.id}.weeksMet`,
    );
    const requiredWeeks = assertFinite(
      entry.requiredWeeks,
      `stepJournal(${country.id}).${entry.id}.requiredWeeks`,
    );
    if (!Number.isInteger(requiredWeeks) || requiredWeeks <= 0) {
      throw new RangeError(
        `stepJournal(${country.id}).${entry.id}.requiredWeeks debe ser un entero positivo`,
      );
    }
    if (previousWeeksMet < 0) {
      throw new RangeError(
        `stepJournal(${country.id}).${entry.id}.weeksMet no puede ser negativo`,
      );
    }
    const weeksMet = allConditionsMet
      ? Math.min(previousWeeksMet + 1, requiredWeeks)
      : 0;
    const completed = weeksMet >= requiredWeeks;
    const progressPct = completed
      ? 100
      : clamp((weeksMet / requiredWeeks) * 100, 0, 100);

    const nextEntry: JournalEntry = {
      ...copyJournalEntry(entry),
      status: completed ? "completed" : "active",
      weeksMet,
      progressPct,
    };

    if (!completed) {
      return nextEntry;
    }

    newlyCompletedEntries.push(copyJournalEntry(nextEntry));

    if (entry.removesModifierId !== undefined) {
      const modifierId = entry.removesModifierId;
      const index = structuralModifiers.findIndex((modifier) => modifier.id === modifierId);
      if (index >= 0 && structuralModifiers[index]?.isRemovable === true) {
        structuralModifiers.splice(index, 1);
      }
    }

    addReward(structuralModifiers, entry.rewardModifier);

    return nextEntry;
  });

  return {
    country: {
      ...country,
      structuralModifiers,
      journalEntries,
    },
    newlyCompletedEntries,
  };
}
