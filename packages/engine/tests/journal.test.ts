import { describe, expect, it } from "vitest";
import COL from "../../data/countries/COL.json";
import USA from "../../data/countries/USA.json";
import { ENGINE_CONFIG, type EngineConfig } from "../src/config/constants";
import { INITIAL_GLOBAL_ENVIRONMENT, createInitialState } from "../src/core/initState";
import { createInitialWorldState } from "../src/core/initWorldState";
import { createRng } from "../src/core/rng";
import { stepWorld } from "../src/core/stepWorld";
import { CountryProfileSchema } from "../src/schema/countryProfile";
import type {
  JournalEntry,
  JournalMetricKey,
  JournalTargetCondition,
  StructuralModifier,
} from "../src/schema/journal";
import type { CountryRuntimeState } from "../src/schema/simulationState";
import { stepEconomy } from "../src/systems/economy";
import { stepInfrastructure } from "../src/systems/infrastructure";
import { stepInvestmentClimate } from "../src/systems/investment";
import { stepJournal } from "../src/systems/journal";

const baseCountry = createInitialState(CountryProfileSchema.parse(COL)).country;

const CONFLICT_MODIFIER = "col_internal_conflict";
const REWARD_MODIFIER = "col_development_dividend";
const CONFLICT_DRIVER = `structural_modifier:${CONFLICT_MODIFIER}`;
const REWARD_DRIVER = `structural_modifier:${REWARD_MODIFIER}`;

function activeEntry(
  targetConditions: JournalTargetCondition[],
  overrides: Partial<JournalEntry> = {},
): JournalEntry {
  return {
    id: "test_entry",
    title: "Objetivo de prueba",
    description: "Objetivo de prueba",
    category: "economy",
    targetConditions,
    requiredWeeks: 1,
    status: "active",
    weeksMet: 0,
    progressPct: 0,
    ...overrides,
  };
}

function withEntries(
  country: CountryRuntimeState,
  journalEntries: JournalEntry[],
): CountryRuntimeState {
  return { ...country, journalEntries };
}

function entryOf(country: CountryRuntimeState, id: string): JournalEntry {
  const entry = country.journalEntries.find((candidate) => candidate.id === id);
  if (entry === undefined) {
    throw new Error(`Falta la entrada de Journal ${id}`);
  }
  return entry;
}

function modifierOf(country: CountryRuntimeState, id: string): StructuralModifier {
  const modifier = country.structuralModifiers.find((candidate) => candidate.id === id);
  if (modifier === undefined) {
    throw new Error(`Falta el modificador estructural ${id}`);
  }
  return modifier;
}

function driverDelta(
  metric: { drivers: { id: string; delta: number }[] },
  id: string,
): number | undefined {
  return metric.drivers.find((driver) => driver.id === id)?.delta;
}

function assertNeverMetric(metric: never): never {
  throw new Error(`Métrica no contemplada: ${String(metric)}`);
}

/** Construye un país con la métrica indicada en un valor conocido. */
function countryForMetric(
  country: CountryRuntimeState,
  metric: JournalMetricKey,
  value: number,
): CountryRuntimeState {
  switch (metric) {
    case "securityIndex":
      return { ...country, security: { ...country.security, securityIndex: value } };
    case "internalConflictSeverity":
      return {
        ...country,
        security: { ...country.security, internalConflictSeverity: value },
      };
    case "transport":
      return { ...country, infrastructure: { ...country.infrastructure, transport: value } };
    case "energy":
      return { ...country, infrastructure: { ...country.infrastructure, energy: value } };
    case "telecom":
      return { ...country, infrastructure: { ...country.infrastructure, telecom: value } };
    case "infrastructureAverage":
      return {
        ...country,
        infrastructure: { energy: value, transport: value, telecom: value },
      };
    case "inflationRate":
      return { ...country, economy: { ...country.economy, inflationRate: value } };
    case "unemploymentRate":
      return { ...country, economy: { ...country.economy, unemploymentRate: value } };
    case "informalityRate":
      return { ...country, economy: { ...country.economy, informalityRate: value } };
    case "debtToGdpRatio":
      return { ...country, fiscal: { ...country.fiscal, debtToGdpRatio: value } };
    case "reservesBillionsUsd":
      return { ...country, fiscal: { ...country.fiscal, reservesBillionsUsd: value } };
    case "bondYield10y":
      return { ...country, fiscal: { ...country.fiscal, bondYield10y: value } };
    case "socialStability":
      return { ...country, politics: { ...country.politics, socialStability: value } };
    case "governmentApproval":
      return { ...country, politics: { ...country.politics, governmentApproval: value } };
    case "investmentClimate":
      return { ...country, investmentClimate: value };
    case "gdpGrowthAnnual":
      return {
        ...country,
        lastMonthlyGdpGrowth:
          Math.pow(1 + value, 1 / ENGINE_CONFIG.time.ticksPerYear) - 1,
      };
    case "fiscalBalancePctGdp":
      return {
        ...country,
        lastFiscalBalanceBillions:
          (value * country.economy.gdpBillionsUsd) / ENGINE_CONFIG.time.ticksPerYear,
      };
    default:
      return assertNeverMetric(metric);
  }
}

function completesCondition(
  country: CountryRuntimeState,
  condition: JournalTargetCondition,
): boolean {
  const result = stepJournal(
    withEntries(country, [activeEntry([condition])]),
    ENGINE_CONFIG,
  );
  return result.newlyCompletedEntries.length === 1;
}

const METRIC_CASES: readonly { metric: JournalMetricKey; value: number }[] = [
  { metric: "securityIndex", value: 60 },
  { metric: "internalConflictSeverity", value: 0.4 },
  { metric: "transport", value: 55 },
  { metric: "energy", value: 50 },
  { metric: "telecom", value: 45 },
  { metric: "infrastructureAverage", value: 50 },
  { metric: "inflationRate", value: 0.08 },
  { metric: "unemploymentRate", value: 0.1 },
  { metric: "informalityRate", value: 0.45 },
  { metric: "debtToGdpRatio", value: 0.6 },
  { metric: "socialStability", value: 55 },
  { metric: "governmentApproval", value: 40 },
  { metric: "investmentClimate", value: 50 },
  { metric: "gdpGrowthAnnual", value: 0.05 },
  { metric: "fiscalBalancePctGdp", value: 0.03 },
  { metric: "reservesBillionsUsd", value: 30 },
  { metric: "bondYield10y", value: 0.09 },
];

describe("stepJournal — métricas y operadores", () => {
  it("evalúa las 17 métricas con >=, <=, > y <", () => {
    const EPSILON = 1e-9;

    for (const { metric, value } of METRIC_CASES) {
      const country = countryForMetric(baseCountry, metric, value);

      expect(
        completesCondition(country, {
          metric,
          operator: ">=",
          threshold: value - EPSILON,
        }),
        `${metric} >= por debajo del valor`,
      ).toBe(true);
      expect(
        completesCondition(country, {
          metric,
          operator: ">=",
          threshold: value + EPSILON,
        }),
        `${metric} >= por encima del valor`,
      ).toBe(false);

      expect(
        completesCondition(country, {
          metric,
          operator: ">",
          threshold: value - EPSILON,
        }),
        `${metric} > por debajo del valor`,
      ).toBe(true);
      expect(
        completesCondition(country, {
          metric,
          operator: ">",
          threshold: value + EPSILON,
        }),
        `${metric} > por encima del valor`,
      ).toBe(false);

      expect(
        completesCondition(country, {
          metric,
          operator: "<=",
          threshold: value + EPSILON,
        }),
        `${metric} <= por encima del valor`,
      ).toBe(true);
      expect(
        completesCondition(country, {
          metric,
          operator: "<=",
          threshold: value - EPSILON,
        }),
        `${metric} <= por debajo del valor`,
      ).toBe(false);

      expect(
        completesCondition(country, {
          metric,
          operator: "<",
          threshold: value + EPSILON,
        }),
        `${metric} < por encima del valor`,
      ).toBe(true);
      expect(
        completesCondition(country, {
          metric,
          operator: "<",
          threshold: value - EPSILON,
        }),
        `${metric} < por debajo del valor`,
      ).toBe(false);
    }
  });

  it("deriva gdpGrowthAnnual y fiscalBalancePctGdp desde el tick semanal", () => {
    const annualized = countryForMetric(baseCountry, "gdpGrowthAnnual", 0.05);
    const fiscal = countryForMetric(baseCountry, "fiscalBalancePctGdp", 0.03);

    expect(completesCondition(annualized, {
      metric: "gdpGrowthAnnual",
      operator: ">=",
      threshold: 0.0499,
    })).toBe(true);
    expect(completesCondition(annualized, {
      metric: "gdpGrowthAnnual",
      operator: ">=",
      threshold: 0.0501,
    })).toBe(false);

    expect(completesCondition(fiscal, {
      metric: "fiscalBalancePctGdp",
      operator: ">=",
      threshold: 0.0299,
    })).toBe(true);
    expect(completesCondition(fiscal, {
      metric: "fiscalBalancePctGdp",
      operator: ">=",
      threshold: 0.0301,
    })).toBe(false);
  });
});

describe("stepJournal — racha sostenida", () => {
  it("suma semanas mientras se cumplen todas las condiciones y reinicia al fallar una", () => {
    const condition: JournalTargetCondition = {
      metric: "securityIndex",
      operator: ">=",
      threshold: 50,
    };
    const entry = activeEntry([condition], { id: "streak", requiredWeeks: 3 });
    let country = withEntries(
      {
        ...baseCountry,
        security: { ...baseCountry.security, securityIndex: 60 },
      },
      [entry],
    );

    let result = stepJournal(country, ENGINE_CONFIG);
    country = result.country;
    expect(entryOf(country, "streak")).toMatchObject({
      status: "active",
      weeksMet: 1,
    });
    expect(entryOf(country, "streak").progressPct).toBeCloseTo(100 / 3, 6);
    expect(result.newlyCompletedEntries).toHaveLength(0);

    result = stepJournal(country, ENGINE_CONFIG);
    country = result.country;
    expect(entryOf(country, "streak")).toMatchObject({
      status: "active",
      weeksMet: 2,
    });
    expect(entryOf(country, "streak").progressPct).toBeCloseTo(200 / 3, 6);

    // Una semana fallida reinicia la racha completa.
    result = stepJournal(
      {
        ...country,
        security: { ...country.security, securityIndex: 40 },
      },
      ENGINE_CONFIG,
    );
    country = result.country;
    expect(entryOf(country, "streak")).toMatchObject({
      status: "active",
      weeksMet: 0,
      progressPct: 0,
    });
    expect(result.newlyCompletedEntries).toHaveLength(0);

    // Tres semanas consecutivas vuelven a completar el objetivo.
    country = {
      ...country,
      security: { ...country.security, securityIndex: 60 },
    };
    for (let week = 1; week <= 2; week += 1) {
      result = stepJournal(country, ENGINE_CONFIG);
      country = result.country;
      expect(entryOf(country, "streak").status).toBe("active");
    }
    result = stepJournal(country, ENGINE_CONFIG);
    country = result.country;

    expect(entryOf(country, "streak")).toMatchObject({
      status: "completed",
      weeksMet: 3,
      progressPct: 100,
    });
    expect(result.newlyCompletedEntries.map((item) => item.id)).toContain("streak");
  });

  it("no avanza si solo se cumple una parte de las condiciones", () => {
    const entry = activeEntry(
      [
        { metric: "securityIndex", operator: ">=", threshold: 50 },
        { metric: "transport", operator: ">=", threshold: 80 },
      ],
      { id: "partial", requiredWeeks: 2 },
    );
    const country = withEntries(
      {
        ...baseCountry,
        security: { ...baseCountry.security, securityIndex: 60 },
        infrastructure: { ...baseCountry.infrastructure, transport: 50 },
      },
      [entry],
    );

    const result = stepJournal(country, ENGINE_CONFIG);
    expect(entryOf(result.country, "partial")).toMatchObject({
      status: "active",
      weeksMet: 0,
      progressPct: 0,
    });
  });
});

describe("stepJournal — estados y modificadores", () => {
  it("conserva intactas las entradas completed y failed sin volver a completarlas", () => {
    const completed = activeEntry(
      [{ metric: "securityIndex", operator: ">=", threshold: 0 }],
      {
        id: "done",
        status: "completed",
        weeksMet: 1,
        progressPct: 100,
        removesModifierId: CONFLICT_MODIFIER,
      },
    );
    const failed = activeEntry(
      [{ metric: "securityIndex", operator: ">=", threshold: 0 }],
      { id: "failed", status: "failed" },
    );
    const source = withEntries(baseCountry, [completed, failed]);

    const result = stepJournal(source, ENGINE_CONFIG);

    expect(result.newlyCompletedEntries).toEqual([]);
    expect(result.country.journalEntries).toEqual([completed, failed]);
    expect(result.country.journalEntries[0]).not.toBe(completed);
    expect(result.country.journalEntries[0]?.targetConditions).not.toBe(
      completed.targetConditions,
    );
    expect(result.country.structuralModifiers.some((m) => m.id === CONFLICT_MODIFIER)).toBe(
      true,
    );
  });

  it("retira un modificador removible y añade la recompensa una sola vez", () => {
    const reward: StructuralModifier = {
      id: "reward_test",
      name: "Recompensa de prueba",
      description: "Recompensa de prueba",
      severity: 0.5,
      effects: { investmentClimate: 3 },
      isRemovable: false,
    };
    const entry = activeEntry([{ metric: "securityIndex", operator: ">=", threshold: 0 }], {
      removesModifierId: CONFLICT_MODIFIER,
      rewardModifier: reward,
    });
    const source = withEntries(baseCountry, [entry]);

    const result = stepJournal(source, ENGINE_CONFIG);

    expect(entryOf(result.country, "test_entry").status).toBe("completed");
    expect(result.country.structuralModifiers.some((m) => m.id === CONFLICT_MODIFIER)).toBe(
      false,
    );
    expect(result.country.structuralModifiers.filter((m) => m.id === reward.id)).toHaveLength(
      1,
    );
    expect(result.country.structuralModifiers.find((m) => m.id === reward.id)).not.toBe(
      reward,
    );
  });

  it("no elimina modificadores no removibles ni duplica recompensas ya activas", () => {
    const permanent: StructuralModifier = {
      id: "permanent_constraint",
      name: "Lastre permanente",
      description: "Lastre permanente",
      severity: 0.5,
      effects: { investmentClimate: -2 },
      isRemovable: false,
    };
    const entry = activeEntry([{ metric: "securityIndex", operator: ">=", threshold: 0 }], {
      removesModifierId: permanent.id,
      rewardModifier: permanent,
    });
    const source = withEntries(
      {
        ...baseCountry,
        structuralModifiers: [...baseCountry.structuralModifiers, permanent],
      },
      [entry],
    );

    const result = stepJournal(source, ENGINE_CONFIG);

    expect(result.country.structuralModifiers.filter((m) => m.id === permanent.id)).toHaveLength(
      1,
    );
    expect(result.country.structuralModifiers.some((m) => m.id === CONFLICT_MODIFIER)).toBe(
      true,
    );
  });
});

describe("stepJournal — pureza y seguridad numérica", () => {
  it("no muta la entrada y es determinista", () => {
    const entry = activeEntry(
      [
        { metric: "securityIndex", operator: ">=", threshold: 55 },
        { metric: "transport", operator: ">=", threshold: 50 },
      ],
      { id: "pure", requiredWeeks: 2 },
    );
    const source = withEntries(
      {
        ...baseCountry,
        security: { ...baseCountry.security, securityIndex: 60 },
        infrastructure: { ...baseCountry.infrastructure, transport: 55 },
      },
      [entry],
    );
    const snapshot = JSON.parse(JSON.stringify(source)) as unknown;

    const first = stepJournal(source, ENGINE_CONFIG);
    const second = stepJournal(source, ENGINE_CONFIG);

    expect(source).toEqual(snapshot);
    expect(first).toEqual(second);
    expect(first.country).not.toBe(source);
    expect(first.country.structuralModifiers).not.toBe(source.structuralModifiers);
    expect(first.country.journalEntries).not.toBe(source.journalEntries);
    expect(first.country.journalEntries[0]).not.toBe(entry);
    expect(first.country.journalEntries[0]?.targetConditions).not.toBe(
      entry.targetConditions,
    );
  });

  it("rechaza NaN e Infinity en el estado y en los umbrales", () => {
    const growthEntry = activeEntry([
      { metric: "gdpGrowthAnnual", operator: ">=", threshold: 0 },
    ]);

    expect(() =>
      stepJournal(
        withEntries({ ...baseCountry, lastMonthlyGdpGrowth: Number.NaN }, [growthEntry]),
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);

    expect(() =>
      stepJournal(
        withEntries(
          {
            ...baseCountry,
            security: {
              ...baseCountry.security,
              securityIndex: Number.POSITIVE_INFINITY,
            },
          },
          [
            activeEntry([
              { metric: "securityIndex", operator: ">=", threshold: 0 },
            ]),
          ],
        ),
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);

    expect(() =>
      stepJournal(
        withEntries(baseCountry, [
          activeEntry([
            { metric: "securityIndex", operator: ">=", threshold: Number.NaN },
          ]),
        ]),
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
  });
});

describe("stepJournal — seguridad numérica e inmutabilidad", () => {
  it("un colapso semanal < -1 produce gdpGrowthAnnual = -1", () => {
    const collapsed: CountryRuntimeState = { ...baseCountry, lastMonthlyGdpGrowth: -2 };
    const entry = activeEntry([
      { metric: "gdpGrowthAnnual", operator: "<=", threshold: -1 },
    ]);
    const result = stepJournal(withEntries(collapsed, [entry]), ENGINE_CONFIG);

    expect(result.newlyCompletedEntries).toHaveLength(1);
  });

  it("rechaza requiredWeeks no positivo o no entero y weeksMet negativo", () => {
    const condition: JournalTargetCondition = {
      metric: "securityIndex",
      operator: ">=",
      threshold: 0,
    };

    for (const requiredWeeks of [0, -1, 1.5]) {
      expect(() =>
        stepJournal(
          withEntries(baseCountry, [activeEntry([condition], { requiredWeeks })]),
          ENGINE_CONFIG,
        ),
      ).toThrow(RangeError);
    }

    expect(() =>
      stepJournal(
        withEntries(baseCountry, [activeEntry([condition], { weeksMet: -1 })]),
        ENGINE_CONFIG,
      ),
    ).toThrow(RangeError);
  });

  it("no comparte la referencia de newlyCompletedEntries con el estado", () => {
    const condition: JournalTargetCondition = {
      metric: "securityIndex",
      operator: ">=",
      threshold: 0,
    };
    const result = stepJournal(
      withEntries(baseCountry, [activeEntry([condition])]),
      ENGINE_CONFIG,
    );
    const completed = result.newlyCompletedEntries[0];
    const stored = entryOf(result.country, "test_entry");

    expect(completed).toBeDefined();
    expect(completed).not.toBe(stored);
    expect(completed?.targetConditions[0]).not.toBe(stored.targetConditions[0]);
  });
});

describe("stepJournal — integración COL", () => {
  it("completa Pacificación tras 48 semanas sostenidas y mejora clima de inversión y PIB", () => {
    const initial = createInitialState(CountryProfileSchema.parse(COL), ENGINE_CONFIG);
    const ready: CountryRuntimeState = {
      ...initial.country,
      security: { ...initial.country.security, securityIndex: 58 },
      infrastructure: { ...initial.country.infrastructure, transport: 64 },
    };

    expect(ready.structuralModifiers.some((m) => m.id === CONFLICT_MODIFIER)).toBe(true);
    expect(entryOf(ready, "col_pacification").status).toBe("active");

    let country = ready;
    for (let week = 1; week <= 48; week += 1) {
      const result = stepJournal(country, ENGINE_CONFIG);
      country = result.country;

      if (week === 47) {
        const pacification = entryOf(country, "col_pacification");
        expect(pacification.status).toBe("active");
        expect(pacification.weeksMet).toBe(47);
        expect(
          result.newlyCompletedEntries.some((entry) => entry.id === "col_pacification"),
        ).toBe(false);
      }

      if (week === 48) {
        expect(
          result.newlyCompletedEntries.some((entry) => entry.id === "col_pacification"),
        ).toBe(true);
      }
    }

    const pacification = entryOf(country, "col_pacification");
    expect(pacification.status).toBe("completed");
    expect(pacification.weeksMet).toBe(48);
    expect(pacification.progressPct).toBe(100);
    expect(country.structuralModifiers.some((m) => m.id === CONFLICT_MODIFIER)).toBe(false);
    expect(country.structuralModifiers.some((m) => m.id === REWARD_MODIFIER)).toBe(true);

    // Misma seguridad y transporte, pero el país de control conserva el conflicto.
    const withConflict: CountryRuntimeState = {
      ...country,
      structuralModifiers: [modifierOf(initial.country, CONFLICT_MODIFIER)],
    };
    const infrastructure = stepInfrastructure(country, ENGINE_CONFIG);

    const peaceClimate = stepInvestmentClimate(country, infrastructure, ENGINE_CONFIG);
    const conflictClimate = stepInvestmentClimate(
      withConflict,
      infrastructure,
      ENGINE_CONFIG,
    );

    expect(peaceClimate.metric.value).toBeGreaterThan(conflictClimate.metric.value);
    expect(driverDelta(peaceClimate.metric, CONFLICT_DRIVER)).toBeUndefined();
    expect(driverDelta(conflictClimate.metric, CONFLICT_DRIVER)).toBeLessThan(0);
    expect(driverDelta(peaceClimate.metric, REWARD_DRIVER)).toBeGreaterThan(0);

    const peaceEconomy = stepEconomy(
      peaceClimate.country,
      INITIAL_GLOBAL_ENVIRONMENT,
      infrastructure,
      peaceClimate.metric,
      ENGINE_CONFIG,
    );
    const conflictEconomy = stepEconomy(
      conflictClimate.country,
      INITIAL_GLOBAL_ENVIRONMENT,
      infrastructure,
      conflictClimate.metric,
      ENGINE_CONFIG,
    );

    expect(peaceEconomy.monthlyGdpGrowth).toBeGreaterThan(
      conflictEconomy.monthlyGdpGrowth,
    );
    expect(driverDelta(peaceEconomy.gdpMetric, CONFLICT_DRIVER)).toBeUndefined();
    expect(driverDelta(conflictEconomy.gdpMetric, CONFLICT_DRIVER)).toBeLessThan(0);
    expect(driverDelta(peaceEconomy.gdpMetric, REWARD_DRIVER)).toBeGreaterThan(0);
  });

  it("permite completar Pacificación con una estrategia realista de 3 años sin quiebra", () => {
    const config = {
      ...structuredClone(ENGINE_CONFIG),
      stochastic: { ...ENGINE_CONFIG.stochastic, enabled: false },
    } as unknown as EngineConfig;
    const profiles = [USA, COL].map((raw) => CountryProfileSchema.parse(raw));
    const decisions = {
      budgetPctGdp: {
        defense: 0.15,
        adminAndJustice: 0.16,
        infrastructure: 0.14,
        healthAndSocial: 0.13,
        education: 0.09,
      },
      taxRates: { income: 0.1, corporate: 0.2, consumption: 0.22 },
      centralBankRate: 0.32,
    };

    let world = createInitialWorldState(profiles, { config, playerCountryId: "COL" });
    let completionWeek: number | undefined;

    for (let week = 1; week <= 192; week += 1) {
      world = stepWorld(world, { COL: decisions }, createRng(`col-pacification-${week}`), {
        config,
        playerCountryId: "COL",
      }).world;

      const col = world.countries.COL;
      if (col === undefined) {
        throw new Error("La simulación no contiene COL");
      }

      const pacification = entryOf(col, "col_pacification");
      if (pacification.status === "completed" && completionWeek === undefined) {
        completionWeek = week;
        expect(col.fiscal.debtToGdpRatio).toBeLessThan(1.4);
        expect(world.gameStatus.status).toBe("playing");
      }
      expect(world.gameStatus.status).not.toBe("defeat");
    }

    const finalCountry = world.countries.COL;
    if (finalCountry === undefined) {
      throw new Error("La simulación no contiene COL");
    }
    expect(completionWeek).toBeDefined();
    expect(completionWeek ?? 0).toBeGreaterThanOrEqual(96);
    expect(completionWeek ?? 0).toBeLessThanOrEqual(192);
    expect(entryOf(finalCountry, "col_pacification").status).toBe("completed");
  });
});
