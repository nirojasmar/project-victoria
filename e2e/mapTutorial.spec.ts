import { expect, test, type Locator } from "@playwright/test";

async function startTutorial(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.getByTestId("start-tutorial-button").click();
  await expect(page.getByTestId("tutorial-banner")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("map-shell")).toBeVisible();
  // Al cambiar de pantalla el scroll vuelve arriba y el banner no queda bajo el TopBar.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const topBarBox = await page.locator('[data-tour-id="top-bar"]').boundingBox();
  const bannerBox = await page.getByTestId("tutorial-banner").boundingBox();
  if (!topBarBox || !bannerBox) throw new Error("TopBar o banner sin caja visible");
  expect(bannerBox.y).toBeGreaterThanOrEqual(topBarBox.y + topBarBox.height - 1);
}

async function centerOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Elemento sin caja visible");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("rueda hace scroll y solo Ctrl+rueda hace zoom; el zoom separa regiones", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await startTutorial(page);

  const svg = page.getByTestId("world-map-svg");
  const mapBox = await svg.boundingBox();
  if (!mapBox) throw new Error("Mapa sin caja visible");
  await page.mouse.move(mapBox.x + mapBox.width / 2, mapBox.y + mapBox.height / 2);

  await expect(svg).toHaveAttribute("data-zoom", "1");
  await page.mouse.wheel(0, 200);
  await expect(svg).toHaveAttribute("data-zoom", "1");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  const scrollBeforeZoom = await page.evaluate(() => window.scrollY);
  // El scroll movió el mapa: apunta a un punto visible de su caja actual.
  const scrolledBox = await svg.boundingBox();
  if (!scrolledBox) throw new Error("Mapa sin caja visible tras scroll");
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Viewport sin tamaño");
  const visibleY = Math.min(
    scrolledBox.y + scrolledBox.height / 2,
    viewport.height - 20,
  );
  await page.mouse.move(scrolledBox.x + scrolledBox.width / 2, visibleY);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect(svg).toHaveAttribute("data-zoom", "2.5");
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollBeforeZoom);

  // Vuelve al inicio y acerca con el botón para enfocar Colombia.
  await page.getByTestId("map-zoom-reset").click();
  await expect(svg).toHaveAttribute("data-zoom", "1");
  const bogota = page.locator('[data-testid="city-pin-col_bogota"] circle').last();
  const medellin = page.locator('[data-testid="city-pin-col_medellin"] circle').last();
  const initialA = await centerOf(bogota);
  const initialB = await centerOf(medellin);
  const initialDistance = Math.hypot(initialA.x - initialB.x, initialA.y - initialB.y);

  const zoomIn = page.getByTestId("map-zoom-in");
  for (let i = 0; i < 7; i += 1) {
    await zoomIn.click();
  }
  await expect(svg).toHaveAttribute("data-zoom", "15");
  const zoomedA = await centerOf(bogota);
  const zoomedB = await centerOf(medellin);
  const zoomedDistance = Math.hypot(zoomedA.x - zoomedB.x, zoomedA.y - zoomedB.y);
  expect(zoomedDistance).toBeGreaterThan(initialDistance * 3);
  expect(zoomedDistance).toBeGreaterThan(40);
});

test("botones del tutorial navegan y la misión 2 se completa con la UI", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await startTutorial(page);

  const shortcut = page.getByTestId("tutorial-shortcut-button");
  await expect(shortcut).toHaveText("Ir a Resumen");

  // "Ir a Resumen" cierra un cajón abierto.
  await page.getByTestId("drawer-button-economy").click();
  await expect(page.getByTestId("economy-drawer")).toBeVisible();
  await shortcut.click();
  await expect(page.getByTestId("economy-drawer")).toHaveCount(0);

  // Completar misión 1 con el desglose causal del KPI de PIB.
  const causalKpi = page.getByRole("button", { name: "Desglose causal de PIB" });
  await causalKpi.click();
  await causalKpi.click();
  await expect(page.getByTestId("tutorial-mission-causal-insight")).toHaveAttribute(
    "data-status",
    "completed",
  );
  await expect(page.getByTestId("tutorial-mission-inflation-control")).toHaveAttribute(
    "data-status",
    "active",
  );

  // "Ir a Economía" abre el cajón de Economía.
  await expect(shortcut).toHaveText("Ir a Economía");
  await shortcut.click();
  await expect(page.getByTestId("economy-drawer")).toBeVisible();
  await expect(page.getByTestId("monetary-lock")).toBeVisible();

  // Misión 2: postura comercial abierta + confirmar + avanzar 4 semanas.
  await page.getByTestId("policy-option-tradeStance-free_trade").click();
  await expect(page.getByTestId("confirm-policy-change")).toBeEnabled();
  await page.getByTestId("confirm-policy-change").click();
  await expect(page.getByTestId("confirm-policy-change")).toBeDisabled();
  await expect(page.getByTestId("policy-option-tradeStance-free_trade")).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await page.getByRole("button", { name: "Cerrar Economía" }).click();
  await expect(page.getByTestId("economy-drawer")).toHaveCount(0);

  const step = page.getByTestId("topbar-step");
  let weeksAdvanced = 0;
  while (weeksAdvanced < 4) {
    await expect(step).toBeVisible();
    if (await step.isEnabled()) {
      await step.click();
      weeksAdvanced += 1;
      // Tras avanzar puede quedar habilitado o bloqueado por un evento pendiente.
      await expect
        .poll(
          async () =>
            (await step.isEnabled()) ||
            (await step.getAttribute("title")) ===
              "Resuelve el evento pendiente en el Buzón para avanzar",
          { timeout: 15_000 },
        )
        .toBe(true);
      continue;
    }

    // Un evento pendiente pausa el reloj: se resuelve desde el Buzón y avanza 1 semana.
    await page.getByTestId("topbar-inbox").click();
    await expect(page.getByTestId("inbox-drawer")).toBeVisible();
    const pending = page.getByTestId("inbox-event-pending");
    if ((await pending.count()) === 0) {
      await page.getByRole("list", { name: "Mensajes" }).getByRole("button").first().click();
    }
    await expect(pending).toBeVisible({ timeout: 15_000 });
    await pending.getByRole("button").first().click();
    await expect(pending).toHaveCount(0, { timeout: 15_000 });
    await page.getByRole("button", { name: "Cerrar Buzón" }).click();
    await expect(page.getByTestId("inbox-drawer")).toHaveCount(0);
    weeksAdvanced += 1;
  }
  await expect(page.getByTestId("tutorial-mission-inflation-control")).toHaveAttribute(
    "data-status",
    "completed",
    { timeout: 15_000 },
  );
  await expect(page.getByTestId("tutorial-progress")).toHaveText("2 / 5");
});
