import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ONBOARDING_STORAGE_KEY,
  OnboardingTour,
  hasCompletedOnboarding,
  markOnboardingCompleted,
} from "../src/components/modals/OnboardingTour";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("OnboardingTour", () => {
  it("recorre los pasos y finaliza en el último", () => {
    const onClose = vi.fn();
    render(<OnboardingTour open onClose={onClose} />);

    expect(screen.getByTestId("onboarding-tour")).toHaveTextContent("Paso 1 de 4");
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));

    expect(screen.getByTestId("onboarding-tour")).toHaveTextContent("Paso 4 de 4");
    fireEvent.click(screen.getByRole("button", { name: "Finalizar" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("se puede omitir o cerrar con Escape", () => {
    const onClose = vi.fn();
    render(<OnboardingTour open onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Omitir" }));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("no renderiza nada si está cerrado", () => {
    render(<OnboardingTour open={false} onClose={() => undefined} />);
    expect(screen.queryByTestId("onboarding-tour")).not.toBeInTheDocument();
  });

  it("persiste la finalización con try/catch defensivo", () => {
    expect(hasCompletedOnboarding()).toBe(false);
    markOnboardingCompleted();
    expect(hasCompletedOnboarding()).toBe(true);
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe("1");
  });
});
