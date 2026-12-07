import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { NumericSlider } from "../src/components/common/NumericSlider";

afterEach(cleanup);

const TOOLTIP = "Subir el tipo frena la inflación, pero encarece el crédito.";

function Harness() {
  const [value, setValue] = useState(0.02);
  return (
    <>
      <NumericSlider
        id="test-rate"
        label="Tasa de prueba"
        tooltip={TOOLTIP}
        value={value}
        min={0.01}
        max={0.2}
        step={0.001}
        testId="test-slider"
        onChange={setValue}
      />
      <output data-testid="decimal-value">{String(value)}</output>
    </>
  );
}

const range = () => screen.getByTestId("test-slider") as HTMLInputElement;
const numberInput = () => screen.getByTestId("test-slider-input") as HTMLInputElement;
const decimal = () => screen.getByTestId("decimal-value").textContent;

function typeAndConfirm(text: string, confirmWith: "Enter" | "blur" = "Enter") {
  fireEvent.change(numberInput(), { target: { value: text } });
  if (confirmWith === "Enter") {
    fireEvent.keyDown(numberInput(), { key: "Enter" });
  } else {
    fireEvent.blur(numberInput());
  }
}

describe("NumericSlider", () => {
  it("convierte el porcentaje escrito con punto en el decimal exacto del motor", () => {
    render(<Harness />);

    typeAndConfirm("3.5");

    expect(decimal()).toBe("0.035");
    expect(numberInput().value).toBe("3,5");
  });

  it("acepta coma decimal y confirma al perder el foco", () => {
    render(<Harness />);

    typeAndConfirm("4,25", "blur");

    expect(decimal()).toBe("0.0425");
    expect(numberInput().value).toBe("4,25");
  });

  it("recorta los valores fuera de rango a los límites", () => {
    render(<Harness />);

    typeAndConfirm("99");
    expect(decimal()).toBe("0.2");
    expect(numberInput().value).toBe("20");

    typeAndConfirm("-5");
    expect(decimal()).toBe("0.01");
    expect(numberInput().value).toBe("1");
  });

  it("restaura el valor vigente cuando el texto no es un número válido", () => {
    render(<Harness />);

    typeAndConfirm("abc");

    expect(decimal()).toBe("0.02");
    expect(numberInput().value).toBe("2");
  });

  it("sincroniza el deslizador con el campo numérico en ambos sentidos", () => {
    render(<Harness />);

    fireEvent.change(range(), { target: { value: "10" } });
    expect(decimal()).toBe("0.1");
    expect(numberInput().value).toBe("10");

    typeAndConfirm("3,5");
    expect(Number(range().value)).toBeCloseTo(3.5, 8);
    expect(numberInput().value).toBe("3,5");
  });

  it("muestra la explicación al pulsar, pasar el ratón o enfocar, y la oculta al salir", () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Explicación de Tasa de prueba" });

    fireEvent.click(trigger);
    expect(screen.getByRole("tooltip")).toHaveTextContent(TOOLTIP);
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole("tooltip")).toHaveTextContent(TOOLTIP);
    fireEvent.mouseLeave(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toHaveTextContent(TOOLTIP);
    fireEvent.blur(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("cierra el tooltip fijado al hacer clic fuera del disparador", () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Explicación de Tasa de prueba" });

    fireEvent.click(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("cierra el tooltip fijado con Escape aunque el foco esté fuera", () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Explicación de Tasa de prueba" });

    fireEvent.click(trigger);
    fireEvent.blur(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("cierra el tooltip al pulsar de nuevo ? mientras el ratón sigue encima", () => {
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Explicación de Tasa de prueba" });

    fireEvent.mouseEnter(trigger);
    fireEvent.click(trigger);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
