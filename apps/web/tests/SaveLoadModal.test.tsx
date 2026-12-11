import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveLoadModal } from "../src/components/modals/SaveLoadModal";
import { createSaveGame } from "../src/persistence/saveSchema";
import { defaultSaveAdapter, serializeSave } from "../src/persistence/storage";
import { setSimulationClient, useGameStore } from "../src/store/useGameStore";
import { createSimulationClient } from "../src/worker/simulationClient";

const state = () => useGameStore.getState();

async function startGame(): Promise<void> {
  setSimulationClient(createSimulationClient({ inMemory: true }));
  await act(async () => {
    await state().startNewGame({ playerCountryId: "COL", mode: "sandbox", seed: "determinismo-5-1" });
  });
}

async function makeSaveText(): Promise<string> {
  const payload = await state().exportSaveSnapshot();
  if (!payload) {
    throw new Error("No se pudo exportar la partida de prueba.");
  }
  return serializeSave(
    createSaveGame(
      payload,
      { playerCountryId: "COL", seed: "determinismo-5-1", mode: payload.world.mode },
      "2026-01-01T00:00:00.000Z",
    ),
  );
}

function FocusHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir guardado
      </button>
      {open ? <SaveLoadModal mode="load" onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  act(() => {
    state().resetGame();
  });
  setSimulationClient(null);
  localStorage.clear();
});

describe("SaveLoadModal importación", () => {
  it("invalida una importación pendiente si el modal se desmonta antes de leer el archivo", async () => {
    const loadSpy = vi.spyOn(state(), "loadFromSave");
    let resolveText: (text: string) => void = () => {};
    const file = new File([""], "partida.json", { type: "application/json" });
    vi.spyOn(file, "text").mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveText = resolve;
        }),
    );

    const { unmount } = render(<SaveLoadModal mode="load" onClose={() => {}} />);
    fireEvent.change(screen.getByTestId("save-load-file-input"), { target: { files: [file] } });

    expect(screen.getByRole("button", { name: "Importar .json" })).toBeDisabled();

    unmount();
    await act(async () => {
      resolveText("{}");
      await Promise.resolve();
    });

    expect(loadSpy).not.toHaveBeenCalled();
  });

  it("importa un guardado válido y cierra el modal", async () => {
    await startGame();
    await act(async () => {
      await state().advanceMonths(3);
    });
    const saveText = await makeSaveText();
    const onClose = vi.fn();
    render(<SaveLoadModal mode="load" onClose={onClose} />);

    const file = new File([saveText], "partida.json", { type: "application/json" });
    fireEvent.change(screen.getByTestId("save-load-file-input"), { target: { files: [file] } });

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Importar .json" })).not.toBeDisabled();
    });
    expect(state().world?.tick).toBe(3);
  });

  it("carga los espacios de forma asíncrona y elimina con confirmación ligera", async () => {
    await startGame();
    const payload = await state().exportSaveSnapshot();
    if (!payload) {
      throw new Error("No se pudo exportar la partida de prueba.");
    }
    const save = createSaveGame(
      payload,
      { playerCountryId: "COL", seed: "determinismo-5-1", mode: payload.world.mode },
      "2026-01-01T00:00:00.000Z",
    );
    expect((await defaultSaveAdapter.saveSlot(1, save)).ok).toBe(true);

    render(<SaveLoadModal mode="load" onClose={() => {}} />);
    const slot = await screen.findByTestId("save-slot-1");
    const deleteButton = await within(slot).findByRole("button", { name: "Eliminar" });

    fireEvent.click(deleteButton);
    expect(within(slot).getByRole("button", { name: "Confirmar" })).toBeTruthy();
    fireEvent.click(within(slot).getByRole("button", { name: "Cancelar" }));
    expect(within(slot).queryByRole("button", { name: "Confirmar" })).toBeNull();

    fireEvent.click(within(slot).getByRole("button", { name: "Eliminar" }));
    fireEvent.click(within(slot).getByRole("button", { name: "Confirmar" }));

    await waitFor(() => {
      expect(within(slot).getByText("Vacío")).toBeTruthy();
    });
    expect(await defaultSaveAdapter.listSlots()).toEqual([
      { slot: 1, meta: null },
      { slot: 2, meta: null },
      { slot: 3, meta: null },
    ]);
    expect(screen.getByTestId("save-load-message").textContent).toBe(
      "Partida eliminada del espacio 1.",
    );
  });
});

describe("SaveLoadModal foco", () => {
  it("mueve el foco al modal, lo atrapa y lo devuelve al disparador al cerrar", () => {
    render(<FocusHarness />);

    const trigger = screen.getByRole("button", { name: "Abrir guardado" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Cargar partida" });
    expect(dialog.contains(document.activeElement)).toBe(true);

    const closeButton = screen.getByRole("button", { name: "Cerrar" });
    const importButton = screen.getByRole("button", { name: "Importar .json" });

    closeButton.focus();
    fireEvent.keyDown(closeButton, { key: "Tab", shiftKey: true });
    expect(importButton).toHaveFocus();

    fireEvent.keyDown(importButton, { key: "Tab" });
    expect(closeButton).toHaveFocus();
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.click(closeButton);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("cierra con Escape y devuelve el foco al disparador", () => {
    render(<FocusHarness />);

    const trigger = screen.getByRole("button", { name: "Abrir guardado" });
    trigger.focus();
    fireEvent.click(trigger);

    fireEvent.keyDown(screen.getByRole("dialog", { name: "Cargar partida" }), { key: "Escape" });

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });
});
