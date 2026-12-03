import type { Page } from "@playwright/test";
import { test, expect, regularStatistics, longStatistics } from "./fixtures";
import { measureLayout } from "./measure-layout";
import { enlargeText } from "./enlarge-text";

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  const grid = page.getByTestId("aicc-today-stats");
  if (await grid.count()) {
    await testInfo.attach("failed-layout-geometry", {
      body: JSON.stringify({
        project: testInfo.project.name,
        layout: await measureLayout(grid),
      }, null, 2),
      contentType: "application/json",
    });
  }
});

async function openSettings(page: Page) {
  await page.goto("/aicc/settings");
  const grid = page.getByTestId("aicc-today-stats");
  await expect(grid.getByTestId("aicc-stat-card")).toHaveCount(8);
  await expect(page.locator("[data-feature-name]")).toHaveCount(4);
  await page.evaluate(async () => {
    await document.fonts.ready;
    if (!document.fonts.check('28px "Pretendard GOV Variable"')) {
      throw new Error("Statistics font did not load");
    }
  });
  await expect(page).toHaveURL(/\/aicc\/settings$/);
  return grid;
}

// Include both sides of each column breakpoint, not just device presets.
const widths = [
  { width: 375, columns: 1 },
  { width: 419, columns: 1 },
  { width: 420, columns: 2 },
  { width: 767, columns: 2 },
  { width: 768, columns: 4 },
  { width: 820, columns: 4 },
  { width: 1024, columns: 4 },
  { width: 1279, columns: 4 },
  { width: 1280, columns: 8 },
  { width: 1440, columns: 8 },
];

const enlargedViewports = [
  { name: "mobile", width: 375, height: 812, columns: 1 },
  { name: "tablet", width: 820, height: 1180, columns: 4 },
  { name: "desktop", width: 1440, height: 1000, columns: 8 },
];

for (const [name, statistics] of Object.entries({
  regular: regularStatistics, long: longStatistics,
})) {
  test.describe(name, () => {
    test.use({ statistics });
    for (const { width, columns } of widths) {
      test(`${width}px: ${columns} columns, no card/text clipping or overlap`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 1000 });
        const grid = await openSettings(page);
        const layout = await measureLayout(grid);
        await testInfo.attach(`geometry-${testInfo.project.name}-${name}-${width}px`, {
          body: JSON.stringify(layout, null, 2),
          contentType: "application/json",
        });
        expect(layout.cards).toBe(8);
        expect(layout.cssColumns).toBe(columns);
        expect(layout.columns).toBe(columns);
        expect(layout.values).toEqual([
          statistics.totalSessions, statistics.activeSessions,
          statistics.sttUsageCount, statistics.ttsUsageCount,
          statistics.avgResponseTime, String(Math.floor(Number(statistics.avgSessionDuration) / 60)),
          statistics.aiResolvedRate, statistics.satisfactionScore,
        ]);
        expect(layout.units).toEqual(["", "", "", "", "초", "분", "%", "/ 5"]);
        expect(layout.issues).toEqual([]);
        if ([375, 820, 1440].includes(width)) {
          await testInfo.attach(`today-stats-${testInfo.project.name}-${name}-${width}px`, {
            body: await page.getByTestId("aicc-today-section").screenshot(),
            contentType: "image/png",
          });
        }
      });
    }

    for (const viewport of enlargedViewports) {
      test(`${viewport.name}: 200% text enlargement preserves complete values and units`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const grid = await openSettings(page);
        const baseline = await measureLayout(grid);
        await enlargeText(page);
        const enlarged = await measureLayout(grid);
        await testInfo.attach(`text-200-percent-${viewport.name}-geometry`, {
          body: JSON.stringify({
            method: "Native CSS font-size: every HTML element's baseline computed size × 2; no transform or device scale emulation",
            baseline, enlarged,
          }, null, 2),
          contentType: "application/json",
        });
        expect(baseline.issues, "100% baseline").toEqual([]);
        expect(enlarged.cards).toBe(8);
        expect(enlarged.cssColumns).toBe(viewport.columns);
        expect(enlarged.columns).toBe(viewport.columns);
        expect(enlarged.viewport).toEqual(baseline.viewport);
        expect(enlarged.values).toEqual([
          statistics.totalSessions, statistics.activeSessions,
          statistics.sttUsageCount, statistics.ttsUsageCount,
          statistics.avgResponseTime, String(Math.floor(Number(statistics.avgSessionDuration) / 60)),
          statistics.aiResolvedRate, statistics.satisfactionScore,
        ]);
        expect(enlarged.units).toEqual(["", "", "", "", "초", "분", "%", "/ 5"]);
        for (const [index, card] of enlarged.measurements.entries()) {
          for (const [textIndex, text] of card.text.entries()) {
            const original = baseline.measurements[index].text[textIndex];
            expect(text.content).toBe(original.content);
            // A no-op or root-only size change must not silently pass for px
            // values/units. Also prove the glyph fragments actually grew.
            expect(text.fontSize, `${text.name} computed size`).toBeCloseTo(original.fontSize * 2, 2);
            expect(text.fragments.length, `${text.name} rendered text`).toBeGreaterThan(0);
            expect(Math.max(...text.fragments.map((rect) => rect.height)))
              .toBeGreaterThan(Math.max(...original.fragments.map((rect) => rect.height)) * 1.8);
          }
        }
        expect(enlarged.issues, "200% text must reflow without clipping or overlap").toEqual([]);
        await testInfo.attach(`text-200-percent-${viewport.name}`, {
          body: await page.getByTestId("aicc-today-section").screenshot(),
          contentType: "image/png",
        });
      });
    }
  });
}

test.describe("200% text enlargement detector control", () => {
  test.use({ statistics: regularStatistics, viewport: { width: 820, height: 1180 } });

  test("detects a fixed height that only clips the enlarged value", async ({ page }) => {
    const grid = await openSettings(page);
    await page.addStyleTag({ content: `
      [data-testid="aicc-stat-value"] {
        max-height: 40px;
        padding-block: 8px;
        box-sizing: content-box;
        overflow: hidden;
      }
    ` });
    expect((await measureLayout(grid)).issues).toEqual([]);
    await enlargeText(page);
    expect((await measureLayout(grid)).issues)
      .toContain("card 1 aicc-stat-value text clipped");
  });
});

test.describe("regression detector controls", () => {
  test.use({ statistics: longStatistics, viewport: { width: 820, height: 1000 } });

  test("detects a return to eight squeezed tablet columns", async ({ page }) => {
    const grid = await openSettings(page);
    await grid.evaluate((node) => { node.style.gridTemplateColumns = "repeat(8, minmax(0, 1fr))"; });
    const layout = await measureLayout(grid);
    expect(layout.columns).not.toBe(4);
    expect(layout.cssColumns).not.toBe(4);
  });

  test("detects long unwrapped values leaving cards", async ({ page }) => {
    const grid = await openSettings(page);
    await page.addStyleTag({ content: '[data-testid="aicc-stat-value"] { white-space: nowrap; }' });
    expect((await measureLayout(grid)).issues.some((issue) => /overflow|outside/.test(issue))).toBe(true);
  });

  test("detects a unit overlapping its value", async ({ page }) => {
    const grid = await openSettings(page);
    await page.addStyleTag({ content: `
      [data-testid="aicc-stat-value"] { position: relative; }
      [data-testid="aicc-stat-value"] + [data-testid="aicc-stat-unit"] {
        position: absolute;
      }
    ` });
    // Put a unit directly over the first rendered line of its own value.
    await grid.getByTestId("aicc-stat-card").nth(4).evaluate((card) => {
      const value = card.querySelector<HTMLElement>('[data-testid="aicc-stat-value"]')!;
      const unit = card.querySelector<HTMLElement>('[data-testid="aicc-stat-unit"]')!;
      const rect = value.getBoundingClientRect();
      unit.style.left = `${rect.left + scrollX}px`;
      unit.style.top = `${rect.top + scrollY}px`;
    });
    expect((await measureLayout(grid)).issues).toContain("card 5 text overlap");
  });

  test("detects text hidden by a clipping ancestor", async ({ page }) => {
    const grid = await openSettings(page);
    await page.addStyleTag({ content: `
      [data-testid="aicc-stat-value"] { max-height: 14px; overflow: hidden; }
    ` });
    expect((await measureLayout(grid)).issues.some((issue) => issue.includes("text clipped"))).toBe(true);
  });
});

test.describe("the real client route guard stays active", () => {
  test.describe("signed out", () => {
    test.use({ authRole: "anonymous" });
    test("redirects to login instead of rendering statistics", async ({ page }) => {
      await page.goto("/aicc/settings");
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByTestId("aicc-today-stats")).toHaveCount(0);
    });
  });
  test.describe("non-admin", () => {
    test.use({ authRole: "department" });
    test("redirects away from admin settings", async ({ page }) => {
      await page.goto("/aicc/settings");
      await expect(page).toHaveURL("/");
      await expect(page.getByTestId("aicc-today-stats")).toHaveCount(0);
    });
  });
});
