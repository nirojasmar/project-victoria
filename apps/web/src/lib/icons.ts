/**
 * Iconografía de la PoC basada en emojis. Los consumidores solo usan estos
 * mapas y helpers, de modo que en la Fase 6 puedan sustituirse por SVG sin
 * tocar los componentes.
 */

export type TabIconId =
  | "overview"
  | "inbox"
  | "economy"
  | "budget"
  | "resources"
  | "congress"
  | "trade"
  | "journal"
  | "charts"
  | "cabinet";

export type KpiIconId =
  | "gdp"
  | "inflation"
  | "unemployment"
  | "debt"
  | "fiscalBalance"
  | "approval"
  | "socialStability"
  | "security";

export const TAB_ICONS: Record<TabIconId, string> = {
  overview: "📊",
  inbox: "📥",
  economy: "📈",
  budget: "🏗️",
  resources: "⛏️",
  congress: "🏛️",
  trade: "🌐",
  journal: "📓",
  charts: "📉",
  cabinet: "💼",
};

export const KPI_ICONS: Record<KpiIconId, string> = {
  gdp: "💵",
  inflation: "🔥",
  unemployment: "🧑‍💼",
  debt: "📉",
  fiscalBalance: "⚖️",
  approval: "👍",
  socialStability: "🤝",
  security: "🛡️",
};

const COUNTRY_FLAGS: Record<string, string> = {
  ARG: "🇦🇷",
  BRA: "🇧🇷",
  CHN: "🇨🇳",
  COL: "🇨🇴",
  DEU: "🇩🇪",
  ESP: "🇪🇸",
  GBR: "🇬🇧",
  JPN: "🇯🇵",
  MEX: "🇲🇽",
  RUS: "🇷🇺",
  SAU: "🇸🇦",
  USA: "🇺🇸",
};

const FALLBACK_FLAG = "🌐";

/** Bandera del país; `RDM` y cualquier código desconocido usan el fallback. */
export function getCountryFlag(countryId: string): string {
  return COUNTRY_FLAGS[countryId] ?? FALLBACK_FLAG;
}
