import { describe, expect, it } from "vitest";
import {
  getCountryFlag,
  KPI_ICONS,
  TAB_ICONS,
  type KpiIconId,
  type TabIconId,
} from "../src/lib/icons";

const PLAYABLE_COUNTRIES = [
  "ARG",
  "BRA",
  "CHN",
  "COL",
  "DEU",
  "ESP",
  "GBR",
  "JPN",
  "MEX",
  "RUS",
  "SAU",
  "USA",
] as const;

describe("icons", () => {
  it("asigna una bandera propia a los 12 países jugables", () => {
    const flags = PLAYABLE_COUNTRIES.map((id) => getCountryFlag(id));

    expect(flags.every((flag) => flag.length > 0)).toBe(true);
    expect(new Set(flags).size).toBe(PLAYABLE_COUNTRIES.length);
  });

  it("usa el fallback para RDM y códigos desconocidos", () => {
    expect(getCountryFlag("RDM")).toBe("🌐");
    expect(getCountryFlag("XXX")).toBe("🌐");
  });

  it("define iconos para todas las pestañas, incluidas Buzón y Journal", () => {
    const tabs: TabIconId[] = [
      "overview",
      "inbox",
      "economy",
      "budget",
      "resources",
      "trade",
      "journal",
      "charts",
    ];

    for (const tab of tabs) {
      expect(TAB_ICONS[tab].length).toBeGreaterThan(0);
    }
  });

  it("define iconos para los ocho KPIs de la tira fija", () => {
    const kpis: KpiIconId[] = [
      "gdp",
      "inflation",
      "unemployment",
      "debt",
      "fiscalBalance",
      "approval",
      "socialStability",
      "security",
    ];

    for (const kpi of kpis) {
      expect(KPI_ICONS[kpi].length).toBeGreaterThan(0);
    }
  });
});
