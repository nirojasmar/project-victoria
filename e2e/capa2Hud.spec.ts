import { expect, test, type Page } from "@playwright/test";

const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
] as const;

async function startColombiaGame(page: Page, seed: string): Promise<void> {
  await page.goto("/");
  await page.locator('[data-testid="country-card"][data-country-id="COL"]').click();
  await page.locator('input[name="simulation-mode"][value="sandbox"]').check();
  await page.locator("#seed-input").fill(seed);
  await page.getByRole("button", { name: "Asumir Gobierno" }).click();
  await expect(page.getByTestId("game-hud-shell")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("top-vital-bar")).toBeVisible();
  await expect(page.getByTestId("world-map-gl")).toBeVisible();
}

async function assertTopVitalBar(page: Page): Promise<void> {
  const problems = await page.getByTestId("top-vital-bar").evaluate((bar) => {
    const issues: string[] = [];
    const barEl = bar as HTMLElement;
    const row = barEl.firstElementChild as HTMLElement | null;
    const barRect = barEl.getBoundingClientRect();
    if (barEl.scrollWidth > barEl.clientWidth + 1) {
      issues.push(`barra con scrollWidth ${barEl.scrollWidth} > ${barEl.clientWidth}`);
    }
    if (row && row.scrollWidth > row.clientWidth + 1) {
      issues.push(`fila con scrollWidth ${row.scrollWidth} > ${row.clientWidth}`);
    }
    for (const element of Array.from(
      barEl.querySelectorAll<HTMLElement>('[data-testid^="vital-"], [data-testid^="kpi-"]'),
    )) {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.left < barRect.left - 1 || rect.right > barRect.right + 1) {
        issues.push(`${element.dataset.testid} se sale de la barra`);
      }
      if (element.scrollWidth > element.clientWidth + 1) {
        issues.push(`${element.dataset.testid} recortado (${element.scrollWidth} > ${element.clientWidth})`);
      }
    }
    for (const element of Array.from(barEl.querySelectorAll<HTMLElement>(".truncate"))) {
      if (element.getBoundingClientRect().width <= 0) continue;
      if (element.scrollWidth > element.clientWidth + 1) {
        issues.push(`texto truncado: "${element.textContent}" (${element.scrollWidth} > ${element.clientWidth})`);
      }
    }
    return issues;
  });
  expect(problems).toEqual([]);
}

async function assertExpandablePanel(page: Page, expectedWidth: number): Promise<void> {
  const panel = page.getByTestId("expandable-panel");
  await expect(panel).toBeVisible();
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Viewport sin tamaño");

  await expect
    .poll(async () => {
      const current = await panel.boundingBox();
      return current ? Math.round(current.width) : 0;
    })
    .toBe(expectedWidth);
  const box = await panel.boundingBox();
  if (!box) throw new Error("Panel sin caja visible");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);

  const issues = await panel.evaluate((aside) => {
    const problems: string[] = [];
    const content = aside.querySelector<HTMLElement>('[data-testid="expandable-panel-content"]');
    if (!content) return ["Panel sin contenido desplazable"];
    const contentRect = content.getBoundingClientRect();
    if (content.scrollWidth > content.clientWidth + 1) {
      problems.push(`contenido con scroll horizontal ${content.scrollWidth} > ${content.clientWidth}`);
    }
    const textElements: { label: string; rect: DOMRect; el: HTMLElement }[] = [];
    for (const element of Array.from(content.querySelectorAll<HTMLElement>("*"))) {
      const style = window.getComputedStyle(element);
      if (style.visibility === "hidden" || style.display === "none") continue;
      if (element.classList.contains("sr-only")) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.right > contentRect.right + 2 || rect.left < contentRect.left - 2) {
        problems.push(
          `elemento desbordado <${element.tagName.toLowerCase()}>: "${(element.textContent ?? "").trim().slice(0, 40)}" (${Math.round(rect.left)}..${Math.round(rect.right)} vs ${Math.round(contentRect.left)}..${Math.round(contentRect.right)})`,
        );
      }
      if (element.scrollWidth > element.clientWidth + 2 && style.overflowX !== "visible") {
        problems.push(
          `recorte horizontal en <${element.tagName.toLowerCase()}>: "${(element.textContent ?? "").trim().slice(0, 40)}"`,
        );
      }
      const hasDirectText = Array.from(element.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length > 0,
      );
      if (hasDirectText) {
        textElements.push({
          label: `${element.tagName.toLowerCase()}: ${(element.textContent ?? "").trim().slice(0, 30)}`,
          rect,
          el: element,
        });
      }
    }
    for (let i = 0; i < textElements.length; i += 1) {
      for (let j = i + 1; j < textElements.length; j += 1) {
        const a = textElements[i]!;
        const b = textElements[j]!;
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const overlapX = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
        const overlapY = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
        if (overlapX > 2 && overlapY > 2) {
          problems.push(`solapamiento de texto entre "${a.label}" y "${b.label}"`);
        }
      }
    }
    return problems.slice(0, 8);
  });
  expect(issues).toEqual([]);
}

test.describe("Capa 2 — HUD offline y paneles responsivos", () => {
  for (const viewport of VIEWPORTS) {
    test(`1280/1920 HUD integral a ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const externalRequests: string[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.protocol === "data:" || url.protocol === "blob:") return;
        if (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]") {
          return;
        }
        externalRequests.push(request.url());
      });

      await startColombiaGame(page, `capa2-e2e-${viewport.width}`);

      // Mapa WebGL visible ocupando >80 % del viewport sin paneles abiertos.
      const mapBox = await page.getByTestId("world-map-gl").boundingBox();
      if (!mapBox) throw new Error("Mapa sin caja visible");
      expect(mapBox.width * mapBox.height).toBeGreaterThan(
        viewport.width * viewport.height * 0.8,
      );
      expect(await page.locator('[data-testid="expandable-panel"]').count()).toBe(0);
      expect(await page.locator('[data-testid="city-drawer"]').count()).toBe(0);

      // TopVitalBar sin desbordes ni recortes + tooltip causal visible.
      await assertTopVitalBar(page);
      await page.getByRole("button", { name: "Desglose causal de PIB" }).click();
      const tooltip = page.getByRole("dialog", { name: "Desglose causal de PIB" });
      await expect(tooltip).toBeVisible();
      const tooltipBox = await tooltip.boundingBox();
      if (!tooltipBox) throw new Error("Tooltip causal sin caja");
      expect(tooltipBox.x).toBeGreaterThanOrEqual(0);
      expect(tooltipBox.y).toBeGreaterThanOrEqual(0);
      expect(tooltipBox.x + tooltipBox.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(tooltipBox.y + tooltipBox.height).toBeLessThanOrEqual(viewport.height + 1);
      await page.keyboard.press("Escape");
      await expect(tooltip).toHaveCount(0);

      // Cajones expandibles 460px / 860px sin scroll horizontal ni texto solapado.
      for (const panel of [
        { drawer: "tech", content: "tech-panel" },
        { drawer: "resources", content: "resources-panel" },
        { drawer: "diplomacy", content: "diplomacy-panel" },
        { drawer: "inbox", content: "inbox-drawer" },
      ] as const) {
        await page.getByTestId(`drawer-button-${panel.drawer}`).click();
        const expandable = page.getByTestId("expandable-panel");
        await expect(expandable).toBeVisible();
        await expect(page.getByTestId(panel.content)).toBeVisible();
        await expect(expandable).toHaveAttribute("data-panel-width", "normal");
        await assertExpandablePanel(page, 460);
        await page.getByTestId("panel-toggle-width").click();
        await expect(expandable).toHaveAttribute("data-panel-width", "expanded");
        await assertExpandablePanel(page, 860);
        await page.getByTestId("panel-toggle-width").click();
        await expect(expandable).toHaveAttribute("data-panel-width", "normal");
        await assertExpandablePanel(page, 460);
        await page.getByTestId(`drawer-button-${panel.drawer}`).click();
        await expect(expandable).toHaveCount(0);
      }

      // CityDrawer / ProjectBuildModal con ProjectBudgetBadge y pestaña de Únicos.
      await page.getByTestId("region-compact-col_orinoquia").click();
      const cityDrawer = page.getByTestId("city-drawer");
      await expect(cityDrawer).toBeVisible();
      await expect(cityDrawer.getByTestId("project-budget-badge")).toBeVisible();
      const cityDrawerBox = await cityDrawer.boundingBox();
      if (!cityDrawerBox) throw new Error("CityDrawer sin caja");
      expect(cityDrawerBox.x).toBeGreaterThanOrEqual(0);
      expect(cityDrawerBox.x + cityDrawerBox.width).toBeLessThanOrEqual(viewport.width + 1);

      await cityDrawer.getByTestId("open-megaproject-modal").first().click();
      const modal = page.getByTestId("megaproject-modal");
      await expect(modal).toBeVisible();
      const modalBox = await modal.boundingBox();
      if (!modalBox) throw new Error("Modal de megaproyectos sin caja");
      expect(modalBox.x).toBeGreaterThanOrEqual(0);
      expect(modalBox.y).toBeGreaterThanOrEqual(0);
      expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(modalBox.y + modalBox.height).toBeLessThanOrEqual(viewport.height + 1);
      await expect(modal.getByTestId("project-budget-badge")).toBeVisible();
      await modal.getByTestId("project-tab-unique").click();
      await expect(modal.getByTestId("project-tab-unique")).toHaveText("Megaproyectos Únicos");
      await expect(modal.getByTestId("project-tab-unique")).toHaveAttribute("aria-selected", "true");
      await expect(
        modal.getByTestId("unique-megaproject-option-col_tunel_la_linea"),
      ).toBeAttached();
      await modal.getByRole("button", { name: "Cerrar catálogo de megaproyectos" }).click();
      await expect(modal).toHaveCount(0);
      await cityDrawer.getByRole("button", { name: "Cerrar panel de ciudad" }).click();
      await expect(cityDrawer).toHaveCount(0);

      // Avance de semanas: EventDecisionModal centrado o HUD sin solapamientos.
      const eventModal = page.getByTestId("event-decision-modal");
      let eventOpened = false;
      for (let week = 0; week < 12; week += 1) {
        if (await eventModal.isVisible().catch(() => false)) {
          eventOpened = true;
          break;
        }
        const step = page.getByTestId("topbar-step");
        if (await step.isDisabled().catch(() => false)) {
          const bubble = page.locator('[data-testid^="alert-event-"]').first();
          if (await bubble.isVisible().catch(() => false)) {
            await bubble.click();
          } else {
            await page.getByTestId("topbar-inbox").click();
            const pending = page.getByTestId("inbox-event-pending");
            if (await pending.isVisible().catch(() => false)) {
              await pending.getByRole("button").first().click();
            }
          }
        } else {
          await step.click();
        }
        await page.waitForTimeout(200);
      }
      if (await eventModal.isVisible().catch(() => false)) eventOpened = true;

      if (eventOpened) {
        await expect(eventModal).toBeVisible();
        const dialogBox = await eventModal.boundingBox();
        if (!dialogBox) throw new Error("EventDecisionModal sin caja");
        const centerX = dialogBox.x + dialogBox.width / 2;
        const centerY = dialogBox.y + dialogBox.height / 2;
        expect(Math.abs(centerX - viewport.width / 2)).toBeLessThanOrEqual(2);
        expect(Math.abs(centerY - viewport.height / 2)).toBeLessThanOrEqual(2);
        expect(dialogBox.x).toBeGreaterThanOrEqual(0);
        expect(dialogBox.y).toBeGreaterThanOrEqual(0);
        expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(viewport.width + 1);
        expect(dialogBox.y + dialogBox.height).toBeLessThanOrEqual(viewport.height + 1);
        const spoiler = await eventModal.innerText();
        expect(spoiler).not.toContain("SECRETO_RESULTADO");
      } else {
        const boxes = await page.evaluate(() => {
          const selectors = [
            '[data-testid="top-vital-bar"]',
            '[data-testid="left-icon-dock"]',
            '[data-testid="right-outliner"]',
            '[data-testid="bottom-lenses-bar"]',
          ];
          return selectors.map((selector) => {
            const element = document.querySelector<HTMLElement>(selector);
            if (!element) return { selector, rect: null };
            const rect = element.getBoundingClientRect();
            return {
              selector,
              rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
            };
          });
        });
        for (let i = 0; i < boxes.length; i += 1) {
          const a = boxes[i]!;
          expect(a.rect, `${a.selector} ausente`).not.toBeNull();
          for (let j = i + 1; j < boxes.length; j += 1) {
            const b = boxes[j]!;
            expect(b.rect, `${b.selector} ausente`).not.toBeNull();
            const overlapX = Math.min(a.rect!.right, b.rect!.right) - Math.max(a.rect!.left, b.rect!.left);
            const overlapY = Math.min(a.rect!.bottom, b.rect!.bottom) - Math.max(a.rect!.top, b.rect!.top);
            expect(
              overlapX > 2 && overlapY > 2,
              `Solapamiento HUD entre ${a.selector} y ${b.selector}`,
            ).toBe(false);
          }
        }
      }

      expect(externalRequests, `Peticiones externas detectadas: ${externalRequests.join(", ")}`).toEqual([]);
    });
  }
});
