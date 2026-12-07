import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { TrackedMetric } from "@victoria/engine";
import { CausalTooltip } from "../src/components/common/CausalTooltip";
import { KpiCard } from "../src/components/common/KpiCard";

afterEach(cleanup);

const normalize = (value: string | null): string => (value ?? "").replace(/\u00a0/g, " ");

/** Los drivers llegan desordenados a propósito. */
const metric: TrackedMetric = {
  value: 100,
  previous: 88,
  drivers: [
    { id: "small", label: "Causa pequeña", delta: -2 },
    { id: "big", label: "Causa grande", delta: 10 },
    { id: "mid", label: "Causa media", delta: 4 },
  ],
};

const openTooltip = () => {
  fireEvent.mouseEnter(screen.getByTestId("causal-tooltip"));
};

describe("CausalTooltip", () => {
  it("ordena los drivers por impacto absoluto descendente", () => {
    render(<CausalTooltip label="PIB" metric={metric} unit="billionsUsd" />);
    openTooltip();

    const items = screen.getAllByRole("listitem").map((item) => normalize(item.textContent));
    expect(items).toHaveLength(3);
    expect(items[0]).toContain("Causa grande");
    expect(items[1]).toContain("Causa media");
    expect(items[2]).toContain("Causa pequeña");
  });

  it("formatea valor actual, anterior, delta total y drivers en la unidad de la métrica", () => {
    render(<CausalTooltip label="PIB" metric={metric} unit="billionsUsd" />);
    openTooltip();

    const dialog = screen.getByRole("dialog", { name: "Desglose causal de PIB" });
    const text = normalize(dialog.textContent);
    expect(text).toContain("100,0 MM US$");
    expect(text).toContain("88,0 MM US$");
    expect(text).toContain("+12,0 MM US$");
    expect(text).toContain("+10,0 MM US$");
    expect(text).toContain("-2,0 MM US$");
  });

  it("expresa deltas de tasas en puntos porcentuales", () => {
    render(
      <CausalTooltip
        label="Inflación"
        metric={{ value: 0.08, previous: 0.05, drivers: [{ id: "fx", label: "Tipo de cambio", delta: 0.03 }] }}
        unit="percent"
        invertColor
      />,
    );
    openTooltip();

    const text = normalize(screen.getByRole("dialog").textContent);
    expect(text).toContain("8,0 %");
    expect(text).toContain("5,0 %");
    expect(text).toContain("+3,0 pp");
  });

  it("usa verde para subidas y rojo para bajadas, e invierte el color con invertColor", () => {
    const { unmount } = render(
      <CausalTooltip label="PIB" metric={metric} unit="billionsUsd" />,
    );
    openTooltip();
    expect(screen.getByTestId("causal-delta-total").className).toContain("text-emerald-400");
    expect(screen.getByTestId("causal-driver-small").className).toContain("text-rose-400");
    unmount();

    render(
      <CausalTooltip label="Inflación" metric={metric} unit="billionsUsd" invertColor />,
    );
    fireEvent.mouseEnter(screen.getByTestId("causal-tooltip"));
    expect(screen.getByTestId("causal-delta-total").className).toContain("text-rose-400");
    expect(screen.getByTestId("causal-driver-small").className).toContain("text-emerald-400");
  });

  it("mantiene el delta nulo en color neutro", () => {
    render(
      <CausalTooltip
        label="Índice"
        metric={{ value: 50, previous: 50, drivers: [] }}
        unit="index"
      />,
    );
    openTooltip();
    expect(screen.getByTestId("causal-delta-total").className).toContain("text-slate-400");
  });

  it("mantiene el popover abierto al fijarlo con clic tras salir con el ratón", () => {
    render(<CausalTooltip label="PIB" metric={metric} unit="billionsUsd" />);
    const trigger = screen.getByRole("button", { name: "Desglose causal de PIB" });

    fireEvent.click(trigger);
    fireEvent.mouseLeave(screen.getByTestId("causal-tooltip"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(screen.getByRole("button", { name: "Desfijar desglose causal" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cierra con Escape y también al salir del hover si no está fijado", () => {
    render(<CausalTooltip label="PIB" metric={metric} unit="billionsUsd" />);
    const tooltip = screen.getByTestId("causal-tooltip");

    openTooltip();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.mouseLeave(tooltip);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.focus(screen.getByRole("button", { name: "Desglose causal de PIB" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(tooltip, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("cierra con Escape el popover abierto solo por hover", () => {
    render(<CausalTooltip label="PIB" metric={metric} unit="billionsUsd" />);

    openTooltip();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("mantiene el nombre accesible cuando no hay contenido visible", () => {
    render(<CausalTooltip label="Deuda / PIB" metric={metric} unit="percent" />);

    const trigger = screen.getByRole("button", { name: "Desglose causal de Deuda / PIB" });
    expect(trigger).not.toHaveAttribute("aria-describedby");
  });

  it("muestra el estado inicial en el tick 0 sin métrica", () => {
    render(<CausalTooltip label="PIB" unit="billionsUsd" />);
    openTooltip();

    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Estado inicial de enero 2022 — avanza 1 semana para ver drivers",
    );
  });

  it("muestra un estado claro cuando no hay drivers", () => {
    render(
      <CausalTooltip
        label="PIB"
        metric={{ value: 100, previous: 100, drivers: [] }}
        unit="billionsUsd"
      />,
    );
    openTooltip();

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Sin cambios registrados esta semana")).toBeInTheDocument();
  });

  it("alinea el popover a la derecha cuando align es right", () => {
    render(
      <CausalTooltip label="Aprobación" metric={metric} unit="index" align="right" />,
    );
    openTooltip();

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("right-0");
    expect(dialog.className).not.toContain("left-0");
    expect(dialog.className).toContain("max-w-[calc(100vw-2rem)]");
  });

  it("cierra con Escape a nivel de documento aunque el foco esté fuera", () => {
    render(<CausalTooltip label="PIB" metric={metric} unit="billionsUsd" />);
    const trigger = screen.getByRole("button", { name: "Desglose causal de PIB" });

    fireEvent.click(trigger);
    fireEvent.mouseLeave(screen.getByTestId("causal-tooltip"));
    fireEvent.blur(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("KpiCard", () => {
  it("muestra el valor y la variación de la métrica e integra el desglose causal", () => {
    render(<KpiCard label="PIB" value={100} metric={metric} unit="billionsUsd" subtitle="Nominal" />);

    expect(screen.getByText("100,0 MM US$")).toBeInTheDocument();
    expect(normalize(screen.getByTestId("kpi-delta").textContent)).toContain("+12,0 MM US$");
    expect(screen.getByText("Nominal")).toBeInTheDocument();

    openTooltip();
    expect(screen.getByRole("dialog", { name: "Desglose causal de PIB" })).toBeInTheDocument();
  });

  it("expone el valor y la variación visibles como descripción accesible del disparador", () => {
    render(<KpiCard label="PIB" value={100} metric={metric} unit="billionsUsd" subtitle="Nominal" />);

    const trigger = screen.getByRole("button", { name: "Desglose causal de PIB" });
    const describedBy = trigger.getAttribute("aria-describedby");
    if (!describedBy) throw new Error("El disparador no tiene descripción accesible");

    const description = normalize(document.getElementById(describedBy)?.textContent ?? "");
    expect(description).toContain("100,0 MM US$");
    expect(description).toContain("+12,0 MM US$");
  });

  it("en el tick 0 muestra el valor del país y el mensaje inicial en el tooltip", () => {
    const { container } = render(<KpiCard label="PIB" value={23725.7} unit="billionsUsd" />);

    expect(within(container).getByText("23.725,7 MM US$")).toBeInTheDocument();
    expect(screen.queryByTestId("kpi-delta")).not.toBeInTheDocument();

    openTooltip();
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Estado inicial de enero 2022 — avanza 1 semana para ver drivers",
    );
  });

  it("colorea la variación según invertColor", () => {
    render(
      <KpiCard
        label="Inflación"
        metric={{ value: 0.08, previous: 0.05, drivers: [{ id: "fx", label: "Tipo de cambio", delta: 0.03 }] }}
        unit="percent"
        invertColor
      />,
    );

    expect(screen.getByTestId("kpi-delta").className).toContain("text-rose-400");
  });
});
