import { assertFinite, clamp } from "../core/math";
import type { CountryRuntimeState, PolicyDecisions } from "../schema/simulationState";

/** Rangos válidos de las decisiones de política (Tarea 2.1 del plan). */
export const POLICY_LIMITS = {
  taxRateMin: 0,
  taxRateMax: 0.7,
  centralBankRateMin: -0.02,
  centralBankRateMax: 1.5,
  tariffRateMin: 0,
  tariffRateMax: 0.6,
  budgetTotalMin: 0.05,
  budgetTotalMax: 0.85,
} as const;

type TaxRateKey = keyof CountryRuntimeState["fiscal"]["taxRates"];
type BudgetKey = keyof CountryRuntimeState["fiscal"]["budgetPctGdp"];

const TAX_RATE_KEYS: readonly TaxRateKey[] = ["income", "corporate", "consumption"];
const BUDGET_KEYS: readonly BudgetKey[] = [
  "infrastructure",
  "education",
  "healthAndSocial",
  "researchAndDev",
  "defense",
  "adminAndJustice",
];

export interface PolicyApplicationResult {
  /** País con las decisiones aplicadas; el estado de entrada queda intacto. */
  country: CountryRuntimeState;
  /**
   * Cambio total en la carga tributaria (suma de renta, corporativo y consumo),
   * en puntos decimales. Lo consume la reacción de aprobación de la Tarea 3.4.
   */
  taxChangeDelta: number;
}

function sumRates(rates: Record<TaxRateKey, number>): number {
  return TAX_RATE_KEYS.reduce((sum, key) => sum + rates[key], 0);
}

function sumBudget(budget: Record<BudgetKey, number>): number {
  return BUDGET_KEYS.reduce((sum, key) => sum + budget[key], 0);
}

/**
 * Aplica las decisiones solicitadas acotándolas a sus rangos válidos, sobre
 * una copia del país. Las partidas de gasto se escalan en bloque para que su
 * suma quede en `[budgetTotalMin, budgetTotalMax]`.
 */
export function applyPolicies(
  country: CountryRuntimeState,
  decisions: PolicyDecisions = {},
): PolicyApplicationResult {
  const taxRates = { ...country.fiscal.taxRates };
  const requestedTaxes = decisions.taxRates ?? {};

  for (const key of TAX_RATE_KEYS) {
    const requested = requestedTaxes[key];
    if (requested === undefined) continue;
    taxRates[key] = clamp(
      assertFinite(requested, `applyPolicies(taxRates.${key})`),
      POLICY_LIMITS.taxRateMin,
      POLICY_LIMITS.taxRateMax,
    );
  }

  const taxChangeDelta = sumRates(taxRates) - sumRates(country.fiscal.taxRates);

  const budget = { ...country.fiscal.budgetPctGdp };
  const requestedBudget = decisions.budgetPctGdp ?? {};

  for (const key of BUDGET_KEYS) {
    const requested = requestedBudget[key];
    if (requested === undefined) continue;
    budget[key] = clamp(
      assertFinite(requested, `applyPolicies(budgetPctGdp.${key})`),
      0,
      POLICY_LIMITS.budgetTotalMax,
    );
  }

  const budgetTotal = sumBudget(budget);
  const targetTotal =
    budgetTotal > POLICY_LIMITS.budgetTotalMax
      ? POLICY_LIMITS.budgetTotalMax
      : budgetTotal < POLICY_LIMITS.budgetTotalMin
        ? POLICY_LIMITS.budgetTotalMin
        : budgetTotal;

  if (targetTotal !== budgetTotal) {
    const scale = budgetTotal > 0 ? targetTotal / budgetTotal : 0;
    const evenShare = targetTotal / BUDGET_KEYS.length;
    for (const key of BUDGET_KEYS) {
      // Con suma cero no hay proporción que escalar: se reparte el piso por igual.
      budget[key] = budgetTotal > 0 ? budget[key] * scale : evenShare;
    }
  }

  const centralBankRate =
    decisions.centralBankRate === undefined
      ? country.economy.centralBankRate
      : clamp(
          assertFinite(decisions.centralBankRate, "applyPolicies(centralBankRate)"),
          POLICY_LIMITS.centralBankRateMin,
          POLICY_LIMITS.centralBankRateMax,
        );

  const avgTariffRate =
    decisions.avgTariffRate === undefined
      ? country.trade.avgTariffRate
      : clamp(
          assertFinite(decisions.avgTariffRate, "applyPolicies(avgTariffRate)"),
          POLICY_LIMITS.tariffRateMin,
          POLICY_LIMITS.tariffRateMax,
        );

  return {
    country: {
      ...country,
      economy: { ...country.economy, centralBankRate },
      fiscal: { ...country.fiscal, taxRates, budgetPctGdp: budget },
      trade: { ...country.trade, avgTariffRate },
    },
    taxChangeDelta,
  };
}
