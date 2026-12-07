import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlossaryModal } from "../src/components/modals/GlossaryModal";

afterEach(cleanup);

describe("GlossaryModal", () => {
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
