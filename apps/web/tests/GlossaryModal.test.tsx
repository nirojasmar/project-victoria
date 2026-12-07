import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlossaryModal } from "../src/components/modals/GlossaryModal";
import { GLOSSARY_TERMS } from "../src/lib/glossaryData";

afterEach(cleanup);

function glossaryTerm(id: string) {
  const entry = GLOSSARY_TERMS.find((term) => term.id === id);
  if (!entry) {
    throw new Error(`Falta la entrada de glosario ${id}`);
  }
  return entry;
}

describe("GlossaryModal", () => {
  it("explica la dirección del tipo de cambio y las unidades del saldo fiscal", () => {
    const exchangeRate = glossaryTerm("exchange-rate").details;
    expect(exchangeRate).toMatch(/índice mayor implica una moneda local más depreciada/i);
    expect(exchangeRate).not.toMatch(/índice mayor implica una moneda más apreciada/i);

    const fiscalBalance = glossaryTerm("fiscal-balance").details;
    expect(fiscalBalance).toContain("MM US$");
    expect(fiscalBalance).toContain("por semana");
  });

  it("no renderiza nada mientras está cerrado", () => {
    render(<GlossaryModal open={false} onClose={() => undefined} />);
    expect(screen.queryByTestId("glossary-modal")).not.toBeInTheDocument();
  });

  it("muestra el glosario y busca sin distinguir tildes ni mayúsculas", () => {
    render(<GlossaryModal open onClose={() => undefined} />);

    expect(screen.getByRole("dialog", { name: "Glosario" })).toBeInTheDocument();

    const search = screen.getByLabelText("Buscar en el glosario");
    fireEvent.change(search, { target: { value: "INFLACION" } });

    expect(screen.getByText("Inflación")).toBeInTheDocument();
    expect(screen.queryByText("PIB")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "deuda sobre pib" } });
    expect(screen.getByText("Deuda / PIB", { selector: "h3" })).toBeInTheDocument();
  });

  it("filtra por categoría y avisa cuando no hay coincidencias", () => {
    render(<GlossaryModal open onClose={() => undefined} />);

    fireEvent.change(screen.getByLabelText("Filtrar por categoría"), {
      target: { value: "mecanicas" },
    });
    expect(screen.getByText("Default soberano")).toBeInTheDocument();
    expect(screen.queryByText("PIB", { selector: "h3" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Buscar en el glosario"), {
      target: { value: "xyz-no-existe" },
    });
    expect(screen.getByTestId("glossary-empty")).toHaveTextContent(/No hay definiciones/);
  });

  it("se cierra con el botón y con la tecla Escape", () => {
    const onClose = vi.fn();
    render(<GlossaryModal open onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Cerrar glosario" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
