import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ENGINE_CONFIG,
  computeCabinetPassives,
  createDefaultReformCatalog,
  estimateBillSupport,
  estimateBribeScandalRiskIncrement,
} from "@victoria/engine";
import App from "../src/App";
import { ParliamentHemicycle } from "../src/components/congress/ParliamentHemicycle";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient, type SimulationClient } from "../src/worker/simulationClient";
import { markTabTourSeen } from "../src/lib/tourSteps";
import {
  formatBillionsUsd,
  formatDecimal,
  formatIndex,
  formatPercent,
} from "../src/lib/formatters";

const state = () => useGameStore.getState();
const txt = (value: string) => value.replace(/\u00a0/g, " ");

const CATALOG_LAWS = 18;
const CATEGORIES = [
  "education",
  "health",
  "labor",
  "tax_system",
  "trade_regime",
  "security_justice",
] as const;

let client: SimulationClient | null = null;

async function startGame(playerCountryId = "COL"): Promise<void> {
  client = createSimulationClient({ inMemory: true });
  setSimulationClient(client);
  await state().startNewGame({ playerCountryId, mode: "sandbox", seed: "prueba-tarea-4-2" });
  markTabTourSeen("congress");
  render(<App />);
  await waitFor(() => expect(screen.getByTestId("topbar-country")).toBeInTheDocument());
  fireEvent.click(screen.getByRole("tab", { name: "Congreso" }));
  await waitFor(() => expect(screen.getByTestId("congress-tab")).toBeInTheDocument());
}

async function clickAdvance(label: string, expectedTick: number): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(state().world?.tick).toBe(expectedTick), { timeout: 10_000 });
}

beforeEach(() => {
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  client?.dispose();
  client = null;
  state().resetGame();
  setSimulationClient(null);
  localStorage.clear();
});

describe("CongressTab — institución, proyecto de ley y catálogo", () => {
  it("muestra el encabezado bicameral de Colombia con facciones, ideología y lealtad", async () => {
    await startGame("COL");
    const parliament = state().world!.parliament!.COL!;

    expect(screen.getByTestId("parliament-regime")).toHaveTextContent("Democracia");
    expect(screen.getByTestId("weeks-until-election")).toHaveTextContent("Próximas elecciones");
    expect(screen.getByTestId("weeks-until-election")).toHaveTextContent("semanas");
    expect(screen.getByTestId("chamber-lower")).toHaveTextContent("Cámara Baja");
    expect(screen.getByTestId("chamber-upper")).toHaveTextContent("Cámara Alta");
    expect(screen.queryByTestId("chamber-single")).not.toBeInTheDocument();
    expect(screen.getByTestId("hemicycle-lower")).toBeInTheDocument();
    expect(screen.getByTestId("hemicycle-upper")).toBeInTheDocument();
    expect(screen.getByTestId("seat-bar-hemicycle-lower")).toBeInTheDocument();

    for (const faction of parliament.factions) {
      const lowerRow = screen.getByTestId(`hemicycle-lower-faction-${faction.id}`);
      expect(lowerRow).toHaveTextContent(faction.name);
      expect(lowerRow).toHaveTextContent(faction.inCoalition ? "Coalición" : "Oposición");
      expect(lowerRow).toHaveTextContent(txt(formatIndex(faction.loyalty)));
      expect(lowerRow).toHaveTextContent("Económica");
      expect(lowerRow).toHaveTextContent("Institucional");
      expect(lowerRow).toHaveTextContent(txt(formatPercent(faction.lowerSeatsShare)));
    }
  });

  it("muestra el encabezado unicameral de autocracia sin elecciones periódicas", async () => {
    await startGame("CHN");

    expect(screen.getByTestId("parliament-regime")).toHaveTextContent("Autocracia");
    expect(screen.getByTestId("weeks-until-election")).toHaveTextContent(
      "Sin elecciones periódicas",
    );
    expect(screen.getByTestId("chamber-single")).toHaveTextContent("Facciones Internas");
    expect(screen.getByTestId("hemicycle-single")).toBeInTheDocument();
    expect(screen.queryByTestId("chamber-lower")).not.toBeInTheDocument();
    expect(screen.queryByTestId("chamber-upper")).not.toBeInTheDocument();

    expect(screen.getAllByTestId(/^reform-law-/)).toHaveLength(CATALOG_LAWS);
  });

  it("lista las 6 categorías con 18 leyes y marca la ley vigente en cada una", async () => {
    await startGame("COL");
    const parliament = state().world!.parliament!.COL!;

    for (const category of CATEGORIES) {
      expect(screen.getByTestId(`reform-category-${category}`)).toBeInTheDocument();
      const activeLawId = parliament.activeLaws[category];
      expect(activeLawId).toBeTruthy();
      const activeLawCard = screen.getByTestId(`reform-law-${activeLawId!}`);
      expect(within(activeLawCard).getByText("Ley vigente")).toBeInTheDocument();
      expect(
        within(activeLawCard).getByRole("button", { name: "Presentar Proyecto" }),
      ).toBeDisabled();
    }

    expect(screen.getAllByTestId(/^reform-law-/)).toHaveLength(CATALOG_LAWS);
    expect(screen.getByTestId("no-active-bill")).toBeInTheDocument();
    expect(screen.getByTestId("propose-law-edu_public_universal")).toBeEnabled();
  });

  it("propone una reforma, proyecta el voto con desglose causal y aplica concesión, soborno y retirada", async () => {
    await startGame("COL");
    const catalog = createDefaultReformCatalog();
    const law = catalog.edu_public_universal!;
    const parliament = state().world!.parliament!.COL!;

    fireEvent.click(screen.getByTestId("propose-law-edu_public_universal"));
    await waitFor(() =>
      expect(state().world?.activeBill?.COL?.lawId).toBe("edu_public_universal"),
    );

    expect(screen.getByTestId("bill-stage-study")).toBeInTheDocument();
    expect(screen.getByTestId("bill-stage-debate")).toBeInTheDocument();
    expect(screen.getByTestId("bill-stage-lower_chamber")).toBeInTheDocument();
    expect(screen.getByTestId("bill-stage-upper_chamber")).toBeInTheDocument();
    expect(screen.getByTestId("bill-stage-weeks")).toHaveTextContent(
      `Semana 0 / ${law.baseWeeksPerStage}`,
    );
    expect(screen.queryByTestId("no-active-bill")).not.toBeInTheDocument();
    expect(screen.getByTestId("propose-law-edu_public_universal")).toBeDisabled();

    const bill = state().world!.activeBill!.COL!;
    const estimate = estimateBillSupport(
      state().world!.countries.COL!,
      parliament,
      bill,
      law,
      ENGINE_CONFIG,
      state().world!.cabinet?.COL,
    );
    const lowerPct = `${formatDecimal(estimate.lowerChamber.supportProbability.value)} %`;
    const upperPct = `${formatDecimal(estimate.upperChamber!.supportProbability.value)} %`;
    expect(screen.getByTestId("bill-support-lower")).toHaveTextContent(txt(lowerPct));
    expect(screen.getByTestId("bill-support-upper")).toHaveTextContent(txt(upperPct));

    fireEvent.click(
      screen.getByRole("button", { name: "Desglose causal de Apoyo en Cámara Baja" }),
    );
    expect(screen.getByRole("dialog", { name: "Desglose causal de Apoyo en Cámara Baja" })).toBeInTheDocument();
    expect(screen.getByTestId("causal-driver-ideology_distance")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    const targetFaction = parliament.factions.find(
      (faction) => !bill.concessionsApplied.includes(faction.id),
    )!;
    fireEvent.change(screen.getByTestId("concession-faction-select"), {
      target: { value: targetFaction.id },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ofrecer Concesión" }));
    await waitFor(() =>
      expect(state().world?.activeBill?.COL?.concessionsApplied).toContain(targetFaction.id),
    );

    expect(screen.getByTestId("bill-scandal-risk")).toHaveTextContent(
      txt(formatPercent(state().world!.activeBill!.COL!.scandalRisk)),
    );
    expect(screen.getByTestId("bribe-risk-increment")).toHaveTextContent(
      `+${txt(formatPercent(ENGINE_CONFIG.legislation.bribeScandalRiskIncrement))}`,
    );
    expect(screen.getByTestId("bribe-fiscal-cost")).toHaveTextContent(
      txt(formatBillionsUsd(ENGINE_CONFIG.legislation.bribeCostBillionsUsd)),
    );

    fireEvent.click(screen.getByRole("button", { name: "Sobornar Bancada" }));
    await waitFor(() => expect(state().world?.activeBill?.COL?.bribeCount).toBe(1));
    const riskEl = screen.getByTestId("bill-scandal-risk");
    expect(riskEl).toHaveClass("text-rose-400");
    expect(riskEl).toHaveTextContent(
      txt(formatPercent(state().world!.activeBill!.COL!.scandalRisk)),
    );

    fireEvent.click(screen.getByRole("button", { name: "Retirar Proyecto" }));
    await waitFor(() => expect(state().world?.activeBill?.COL).toBeUndefined());
    await waitFor(() => expect(screen.getByTestId("no-active-bill")).toBeInTheDocument());
  });

  it("ajusta el incremento de riesgo de soborno según la integridad del gabinete", async () => {
    await startGame("COL");
    fireEvent.click(screen.getByTestId("propose-law-edu_public_universal"));
    await waitFor(() =>
      expect(state().world?.activeBill?.COL?.lawId).toBe("edu_public_universal"),
    );

    const expectedIncrement = (ministerId: string) => {
      const cabinet = state().world!.cabinet!.COL!;
      expect(cabinet.finance?.minister.id).toBe(ministerId);
      const integrity = computeCabinetPassives(cabinet).averageIntegrity.value;
      return {
        integrity,
        text: `+${txt(formatPercent(estimateBribeScandalRiskIncrement(integrity)))} (integridad del gabinete ${txt(formatIndex(integrity))})`,
      };
    };

    await act(async () => {
      await state().applyCabinetAction({
        type: "appoint_minister",
        ministry: "finance",
        ministerId: "min_fin_3",
      });
    });
    const high = expectedIncrement("min_fin_3");
    expect(screen.getByTestId("bribe-risk-increment")).toHaveTextContent(high.text);

    await act(async () => {
      await state().applyCabinetAction({
        type: "appoint_minister",
        ministry: "finance",
        ministerId: "min_fin_2",
      });
    });
    const low = expectedIncrement("min_fin_2");
    expect(screen.getByTestId("bribe-risk-increment")).toHaveTextContent(low.text);
    expect(low.integrity).toBeLessThan(high.integrity);
    expect(low.text).not.toBe(high.text);
  });

  it("acota el incremento mostrado de riesgo de soborno al margen restante hasta 100 %", async () => {
    await startGame("COL");
    fireEvent.click(screen.getByTestId("propose-law-edu_public_universal"));
    await waitFor(() =>
      expect(state().world?.activeBill?.COL?.lawId).toBe("edu_public_universal"),
    );

    const rawIncrement = ENGINE_CONFIG.legislation.bribeScandalRiskIncrement;
    const setScandalRisk = (scandalRisk: number) => {
      act(() => {
        const world = state().world!;
        const bill = world.activeBill!.COL!;
        useGameStore.setState({
          world: {
            ...world,
            activeBill: {
              ...world.activeBill!,
              COL: { ...bill, scandalRisk },
            },
          },
        });
      });
    };

    setScandalRisk(0.9);
    const cappedIncrement = Math.min(1, 0.9 + rawIncrement) - 0.9;
    expect(cappedIncrement).toBeCloseTo(0.1);
    expect(screen.getByTestId("bribe-risk-increment")).toHaveTextContent(
      `+${txt(formatPercent(cappedIncrement))}`,
    );

    setScandalRisk(1);
    expect(screen.getByTestId("bribe-risk-increment")).toHaveTextContent(
      `+${txt(formatPercent(0))}`,
    );
  });

  it("muestra 0,0 % para una facción unicameral con cuota baja 0 aunque tenga cuota alta", () => {
    render(
      <ParliamentHemicycle
        parliament={{
          regimeType: "democracy",
          hasUpperChamber: false,
          electionIntervalWeeks: 4,
          weeksUntilElection: 2,
          activeLaws: {},
          factions: [
            {
              id: "sin_escanos",
              name: "Sin Escaños",
              ideology: { economic: 0, institutional: 0 },
              lowerSeatsShare: 0,
              upperSeatsShare: 0.5,
              loyalty: 50,
              inCoalition: false,
            },
            {
              id: "con_escanos",
              name: "Con Escaños",
              ideology: { economic: 0, institutional: 0 },
              lowerSeatsShare: 1,
              upperSeatsShare: 0.5,
              loyalty: 50,
              inCoalition: true,
            },
          ],
        }}
      />,
    );

    expect(screen.getByTestId("hemicycle-single-faction-sin_escanos")).toHaveTextContent(
      "0,0 %",
    );
  });

  it("avanza semanas, progresa de etapa y promulga la ley actualizando la ley vigente", async () => {
    await startGame("COL");
    state().setAutoPauseOnEvent(false);
    const catalog = createDefaultReformCatalog();
    const law = catalog.edu_public_universal!;

    fireEvent.click(screen.getByTestId("propose-law-edu_public_universal"));
    await waitFor(() =>
      expect(state().world?.activeBill?.COL?.lawId).toBe("edu_public_universal"),
    );

    // Concesiones a todas las facciones aseguran mayoría en ambas cámaras sin riesgo de escándalo.
    const factions = state().world!.parliament!.COL!.factions;
    for (const faction of factions) {
      const select = screen.getByTestId("concession-faction-select");
      fireEvent.change(select, { target: { value: faction.id } });
      fireEvent.click(screen.getByRole("button", { name: "Ofrecer Concesión" }));
      await waitFor(() =>
        expect(state().world?.activeBill?.COL?.concessionsApplied).toContain(faction.id),
      );
    }

    fireEvent.click(screen.getByRole("button", { name: "+1 Sem" }));
    await waitFor(() => expect(state().world?.tick).toBe(1), { timeout: 10_000 });
    expect(state().world?.activeBill?.COL?.weeksInStage).toBe(1);
    expect(screen.getByTestId("bill-stage-weeks")).toHaveTextContent(
      `Semana 1 / ${law.baseWeeksPerStage}`,
    );

    let tick = 1;
    for (let i = 0; i < 4; i += 1) {
      tick += 1;
      await clickAdvance("+1 Sem", tick);
    }
    expect(state().world?.activeBill?.COL?.stage).toBe("debate");
    expect(screen.getByTestId("bill-stage-debate")).toHaveClass("border-sky-500/70");

    let weeksRemaining = 40;
    while (state().world?.activeBill?.COL && weeksRemaining > 0) {
      tick += 4;
      await clickAdvance("+4 Sem", tick);
      weeksRemaining -= 4;
    }

    expect(state().world?.activeBill?.COL).toBeUndefined();
    expect(state().world?.parliament?.COL?.activeLaws.education).toBe("edu_public_universal");
    await waitFor(() =>
      expect(
        within(screen.getByTestId("reform-law-edu_public_universal")).getByText("Ley vigente"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByTestId("no-active-bill")).toBeInTheDocument();
  }, 30_000);
});
