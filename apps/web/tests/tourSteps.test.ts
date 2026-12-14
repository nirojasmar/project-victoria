import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasSeenTabTour,
  markTabTourSeen,
  resetTabTours,
  skipAllTabTours,
} from "../src/lib/tourSteps";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  resetTabTours();
});

describe("tourSteps", () => {
  it("conserva las decisiones en memoria cuando localStorage lanza SecurityError", () => {
    resetTabTours();
    const blocked = () => {
      throw new DOMException("Bloqueado", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);

    expect(hasSeenTabTour("economy")).toBe(false);
    markTabTourSeen("economy");
    expect(hasSeenTabTour("economy")).toBe(true);

    skipAllTabTours();
    expect(hasSeenTabTour("budget")).toBe(true);
    expect(hasSeenTabTour("overview")).toBe(true);
  });

  it("con localStorage disponible, clear() reinicia las decisiones", () => {
    resetTabTours();
    markTabTourSeen("economy");
    expect(hasSeenTabTour("economy")).toBe(true);

    localStorage.clear();
    expect(hasSeenTabTour("economy")).toBe(false);
  });
});
