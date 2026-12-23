import type { StructuralModifierEffects } from "@victoria/engine";
import { formatSignedMetricDelta, formatSignedPp } from "./formatters";

const EFFECT_META: Record<
  keyof StructuralModifierEffects,
  { label: string; format: (delta: number) => string }
> = {
  investmentClimate: {
    label: "Clima de inversión",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
  gdpGrowthAnnual: { label: "Crecimiento anual", format: formatSignedPp },
  inflationAnnual: { label: "Inflación anual", format: formatSignedPp },
  securityIndex: {
    label: "Índice de seguridad",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
  taxCollection: { label: "Recaudación", format: formatSignedPp },
  stability: {
    label: "Estabilidad",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
  transport: {
    label: "Transporte",
    format: (delta) => formatSignedMetricDelta(delta, "index"),
  },
};

export function structuralEffectLines(
  effects: StructuralModifierEffects,
): Array<{ key: keyof StructuralModifierEffects; label: string; value: string }> {
  return (Object.keys(effects) as Array<keyof StructuralModifierEffects>).flatMap((key) => {
    const delta = effects[key];
    if (delta === undefined) return [];
    const meta = EFFECT_META[key];
    return [{ key, label: meta.label, value: meta.format(delta) }];
  });
}
