import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PendingInteractiveEvent } from "@victoria/engine";
import { EventDecisionModal } from "../src/components/modals/EventDecisionModal";

afterEach(cleanup);

function makeEvent(overrides: Partial<PendingInteractiveEvent> = {}): PendingInteractiveEvent {
  return {
    instanceId: "reform:COL:12",
    eventId: "reform",
    countryId: "COL",
    tick: 12,
    date: "2022-01-S2",
    title: "Reforma en discusión",
    description: "El gabinete debate el rumbo de la reforma.",
    category: "economy",
    options: [
      {
        id: "negotiate",
        label: "Abrir negociación",
        description: "Convocar a todos los sectores.",
        tradeoffSummary: "+PIB y aprobación, más deuda",
        effects: {},
        temporaryModifiers: [],
      },
    ],
    ...overrides,
  };
}

const UNCERTAIN_OPTION = {
  id: "risky_bet",
  label: "Apuesta política",
  description: "El resultado depende de la reacción pública.",
  tradeoffSummary: "50% de éxito y +42 de aprobación",
  effects: { fiscalBalanceBillionsUsd: 42, governmentApprovalDelta: 7 },
  temporaryModifiers: [],
  riskLabel: "uncertain" as const,
  outcomes: [
    {
      id: "good",
      weight: 50,
      narrativeResult: "SECRETO_RESULTADO_BUENO",
      effects: { governmentApprovalDelta: 7 },
    },
    {
      id: "bad",
      weight: 50,
      narrativeResult: "SECRETO_RESULTADO_MALO",
      effects: { governmentApprovalDelta: -9 },
    },
  ],
};

describe("EventDecisionModal — modal centrado y decisiones", () => {
  it("renderiza el modal centrado, insignia de cadena y lista vertical que invoca onResolve", () => {
    const onResolve = vi.fn();
    const event = makeEvent({
      chainId: "reform_chain",
      chainStep: 2,
      options: [
        ...makeEvent().options,
        {
          id: "postpone",
          label: "Aplazar reforma",
          description: "Mantener el statu quo.",
          tradeoffSummary: "Evita el conflicto hoy",
          effects: {},
          temporaryModifiers: [],
        },
      ],
    });

    render(
      <EventDecisionModal
        event={event}
        onResolve={onResolve}
        queueCount={3}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("max-w-2xl", "w-full");
    expect(screen.getByTestId("event-chain-badge")).toHaveTextContent(
      "Cadena de eventos — Paso 2",
    );
    expect(screen.getByTestId("event-category")).toHaveTextContent("Economía");
    expect(screen.getByTestId("event-date")).toHaveTextContent("Ene 2022 · S2");
    expect(screen.getByTestId("event-queue-badge")).toHaveTextContent("3 eventos en cola");

    const list = screen.getByRole("list", { name: "Opciones de decisión" });
    expect(list).toHaveClass("flex-col");
    expect(screen.getAllByRole("button", { name: /Abrir negociación|Aplazar reforma/ })).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: /Abrir negociación/ }));
    expect(onResolve).toHaveBeenCalledWith("reform:COL:12", "negotiate");
  });

  it("no filtra probabilidades, pesos ni efectos numéricos en opciones con outcomes", () => {
    const event = makeEvent({
      options: [
        UNCERTAIN_OPTION,
        {
          id: "other",
          label: "Opción alternativa",
          description: "Otro camino posible.",
          tradeoffSummary: "50% de éxito",
          effects: { fiscalBalanceBillionsUsd: 50 },
          temporaryModifiers: [],
          riskLabel: "uncertain",
          outcomes: [
            {
              id: "good",
              weight: 50,
              narrativeResult: "OTRO_SECRETO",
              effects: { governmentApprovalDelta: 5 },
            },
            {
              id: "bad",
              weight: 50,
              narrativeResult: "OTRO_SECRETO_MALO",
              effects: { governmentApprovalDelta: -5 },
            },
          ],
        },
      ],
    });

    render(<EventDecisionModal event={event} onResolve={vi.fn()} />);

    const dialog = screen.getByRole("dialog");
    const riskyButton = screen.getByRole("button", { name: /Apuesta política/ });
    expect(riskyButton).toHaveTextContent("Resultado incierto");
    expect(dialog.textContent).not.toContain("50");
    expect(dialog.textContent).not.toContain("%");
    expect(dialog.textContent).not.toContain("42");
    expect(dialog.textContent).not.toContain("SECRETO_RESULTADO");
    expect(dialog.textContent).not.toContain("OTRO_SECRETO");
  });

  it.each([
    ["uncertain", "Resultado incierto"],
    ["risky", "Apuesta arriesgada"],
    ["likely_success", "Éxito probable"],
    ["high_stakes", "Alto riesgo"],
  ] as const)("muestra la etiqueta cualitativa para riskLabel %s", (riskLabel, expected) => {
    const event = makeEvent({
      options: [{ ...UNCERTAIN_OPTION, riskLabel }],
    });

    render(<EventDecisionModal event={event} onResolve={vi.fn()} />);
    expect(screen.getByTestId("event-option-risk-badge")).toHaveTextContent(expected);
  });

  it("usa Resultado incierto como fallback si falta riskLabel", () => {
    const withoutRiskLabel = {
      id: UNCERTAIN_OPTION.id,
      label: UNCERTAIN_OPTION.label,
      description: UNCERTAIN_OPTION.description,
      tradeoffSummary: UNCERTAIN_OPTION.tradeoffSummary,
      effects: UNCERTAIN_OPTION.effects,
      temporaryModifiers: UNCERTAIN_OPTION.temporaryModifiers,
      outcomes: UNCERTAIN_OPTION.outcomes,
    };
    const event = makeEvent({ options: [withoutRiskLabel] });

    render(<EventDecisionModal event={event} onResolve={vi.fn()} />);
    expect(screen.getByTestId("event-option-risk-badge")).toHaveTextContent(
      "Resultado incierto",
    );
  });

  it("muestra tradeoff, cadena y modificador en opciones deterministas sin outcomes", () => {
    const event = makeEvent({
      chainId: "tax_reform",
      chainStep: 2,
      options: [
        {
          id: "gradual",
          label: "Reforma gradual",
          description: "Incentivos a la formalización.",
          tradeoffSummary: "Mejora la recaudación con resultados lentos",
          effects: {},
          temporaryModifiers: [],
          nextEventId: "tax_reform_outcome",
          chainDelayWeeks: 5,
          grantsModifier: {
            id: "tax_formalization_boost",
            name: "Formalización y recaudación",
            description: "Refuerza la base tributaria.",
            severity: 0.6,
            effects: { taxCollection: 0.008, stability: 4 },
            isRemovable: true,
          },
        },
      ],
    });

    render(<EventDecisionModal event={event} onResolve={vi.fn()} />);

    const button = screen.getByRole("button", { name: /Reforma gradual/ });
    expect(button).toHaveTextContent("Mejora la recaudación con resultados lentos");
    expect(button).toHaveTextContent("Continúa cadena (+5 sem.)");
    expect(button).toHaveTextContent("Otorga modificador: Formalización y recaudación");
    expect(screen.queryByTestId("event-option-risk-badge")).not.toBeInTheDocument();
  });
});
