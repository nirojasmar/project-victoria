import "@testing-library/jest-dom/vitest";
import { vi } from "vitest";

/**
 * ECharts necesita un canvas real que jsdom no implementa. El doble mínimo
 * conserva la API que usa `EChartBox` y expone `__instances` para comprobar
 * `setOption`, `resize` y `dispose` en las pruebas.
 */
vi.mock("echarts", () => {
  const instances: Array<{
    setOption: ReturnType<typeof vi.fn>;
    resize: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }> = [];

  return {
    init: vi.fn(() => {
      const instance = {
        setOption: vi.fn(),
        resize: vi.fn(),
        dispose: vi.fn(),
      };
      instances.push(instance);
      return instance;
    }),
    __instances: instances,
  };
});
