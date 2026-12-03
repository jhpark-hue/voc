import { test, expect, setPageZoom, waitForPageZoomLayout } from "./page-zoom-fixtures";
import { regularStatistics, longStatistics } from "./fixtures";
import { measureLayout } from "./measure-layout";

// Outer browser viewport stays fixed; native zoom changes its CSS viewport.
// Include a narrow screen and transitions from 4→1, 8→2 and 8→4 columns.
const screens = [
  { width: 375, height: 812, before: 1, after: 1 },
  { width: 820, height: 1180, before: 4, after: 1 },
  { width: 1440, height: 1000, before: 8, after: 2 },
  { width: 1920, height: 1080, before: 8, after: 4 },
];

const breakpoints = [420, 768, 1280];

function expectedColumns(width: number) {
  if (width >= 1280) return 8;
  if (width >= 768) return 4;
  if (width >= 420) return 2;
  return 1;
}

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  const grid = page.getByTestId("aicc-today-stats");
  if (await grid.count()) {
    await testInfo.attach("failed-page-zoom-layout", {
      body: JSON.stringify(await measureLayout(grid), null, 2),
      contentType: "application/json",
    });
  }
});

for (const [name, statistics] of Object.entries({
  regular: regularStatistics, long: longStatistics,
})) {
  test.describe(`${name} native page zoom`, () => {
    test.use({ statistics });
    for (const screen of screens) {
      test(`${screen.width}px: repeated 100% ↔ 200% zoom restores the complete statistics layout`, async ({ page, zoomWorker }, testInfo) => {
        await page.setViewportSize({ width: screen.width, height: screen.height });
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
        await setPageZoom(zoomWorker, page, 1);
        const baseline = await measureLayout(grid);
        const baselineZoomState = await page.evaluate(() => ({
          visualScale: visualViewport!.scale,
          media: [420, 768, 1280].map((width) => ({
            width, matches: matchMedia(`(min-width: ${width}px)`).matches,
          })),
        }));
        const expectedValues = [
          statistics.totalSessions, statistics.activeSessions,
          statistics.sttUsageCount, statistics.ttsUsageCount,
          statistics.avgResponseTime, String(Math.floor(Number(statistics.avgSessionDuration) / 60)),
          statistics.aiResolvedRate, statistics.satisfactionScore,
        ];
        const expectedUnits = ["", "", "", "", "초", "분", "%", "/ 5"];
        const cycles = [];
        let enlargedScreenshot: Buffer | undefined;
        let restoredScreenshot: Buffer | undefined;

        expect(baseline.issues, "initial 100% layout").toEqual([]);
        expect(baseline.columns).toBe(screen.before);
        expect(baseline.cssColumns).toBe(screen.before);
        expect(baseline.values).toEqual(expectedValues);
        expect(baseline.units).toEqual(expectedUnits);
        expect(baselineZoomState.visualScale, "initial state is not pinch zoom").toBe(1);

        // Reuse this page and tab for both round trips; do not rely on a fresh
        // profile to prove that the browser restores native zoom state.
        for (let cycle = 1; cycle <= 2; cycle++) {
          await setPageZoom(zoomWorker, page, 2);
          await waitForPageZoomLayout(page, baseline.viewport, 2);
          const enlarged = await measureLayout(grid);
          const enlargedZoomState = await page.evaluate(() => ({
            visualScale: visualViewport!.scale,
            media: [420, 768, 1280].map((width) => ({
              width, matches: matchMedia(`(min-width: ${width}px)`).matches,
            })),
          }));
          if (cycle === 2) enlargedScreenshot = await page.getByTestId("aicc-today-section").screenshot();

          expect(Math.abs(enlarged.viewport.width - baseline.viewport.width / 2)).toBeLessThanOrEqual(1);
          expect(Math.abs(enlarged.viewport.height - baseline.viewport.height / 2)).toBeLessThanOrEqual(1);
          expect(enlarged.viewport.devicePixelRatio).toBeCloseTo(baseline.viewport.devicePixelRatio * 2, 5);
          expect(enlargedZoomState.visualScale, "not pinch zoom").toBe(1);
          for (const media of enlargedZoomState.media) {
            expect(media.matches).toBe(enlarged.viewport.width >= media.width);
          }
          expect(enlarged.cards).toBe(8);
          expect(enlarged.columns).toBe(screen.after);
          expect(enlarged.cssColumns).toBe(screen.after);
          expect(enlarged.values).toEqual(expectedValues);
          expect(enlarged.units).toEqual(expectedUnits);
          // Page zoom changes physical size, not CSS font-size as text zoom does.
          for (const [index, card] of enlarged.measurements.entries()) {
            for (const [textIndex, text] of card.text.entries()) {
              expect(text.fontSize).toBe(baseline.measurements[index].text[textIndex].fontSize);
              expect(text.fragments.length).toBeGreaterThan(0);
            }
          }
          expect(enlarged.issues, `200% native page zoom, cycle ${cycle}`).toEqual([]);

          await setPageZoom(zoomWorker, page, 1);
          await waitForPageZoomLayout(page, baseline.viewport, 1);
          const restored = await measureLayout(grid);
          const restoredZoomState = await page.evaluate(() => ({
            visualScale: visualViewport!.scale,
            media: [420, 768, 1280].map((width) => ({
              width, matches: matchMedia(`(min-width: ${width}px)`).matches,
            })),
          }));
          if (cycle === 2) restoredScreenshot = await page.getByTestId("aicc-today-section").screenshot();

          expect(restored.viewport.width, `restored CSS viewport width, cycle ${cycle}`).toBe(baseline.viewport.width);
          expect(restored.viewport.height, `restored CSS viewport height, cycle ${cycle}`).toBe(baseline.viewport.height);
          expect(restored.viewport.devicePixelRatio, `restored DPR, cycle ${cycle}`).toBe(baseline.viewport.devicePixelRatio);
          expect(restoredZoomState.visualScale, `restored visual viewport scale, cycle ${cycle}`).toBe(1);
          expect(restoredZoomState.media, `restored media queries, cycle ${cycle}`).toEqual(baselineZoomState.media);
          expect(restored.cards, `restored card count, cycle ${cycle}`).toBe(baseline.cards);
          expect(restored.columns, `restored measured columns, cycle ${cycle}`).toBe(baseline.columns);
          expect(restored.cssColumns, `restored CSS columns, cycle ${cycle}`).toBe(baseline.cssColumns);
          expect(restored.values, `restored values, cycle ${cycle}`).toEqual(baseline.values);
          expect(restored.units, `restored units, cycle ${cycle}`).toEqual(baseline.units);
          for (const [index, card] of restored.measurements.entries()) {
            for (const [textIndex, text] of card.text.entries()) {
              expect(text.fontSize, `restored text font size, card ${index + 1}, item ${textIndex + 1}`)
                .toBe(baseline.measurements[index].text[textIndex].fontSize);
              expect(text.fragments.length, `visible restored text, card ${index + 1}, item ${textIndex + 1}`)
                .toBeGreaterThan(0);
            }
          }
          expect(restored.issues, `restored 100% layout, cycle ${cycle}`).toEqual([]);
          // Restoration must keep the authenticated settings screen in this
          // same tab, without compensating by resizing the outer viewport.
          await expect(page).toHaveURL(/\/aicc\/settings$/);
          await expect(page.locator("[data-feature-name]")).toHaveCount(4);
          expect(page.viewportSize(), `unchanged outer viewport, cycle ${cycle}`)
            .toEqual({ width: screen.width, height: screen.height });
          cycles.push({
            cycle, enlarged, enlargedZoomState, restored, restoredZoomState,
          });
        }

        await testInfo.attach("native-page-zoom-geometry", {
          body: JSON.stringify({
            method: "same tab: chrome.tabs.setZoom(1) → setZoom(2) → setZoom(1), repeated twice; automatic/per-tab; unchanged outer viewport and app CSS",
            screen, baseline, baselineZoomState, cycles,
          }, null, 2),
          contentType: "application/json",
        });
        await testInfo.attach("native-page-zoom-200-percent", {
          body: enlargedScreenshot!,
          contentType: "image/png",
        });
        await testInfo.attach("native-page-zoom-100-percent-restored", {
          body: restoredScreenshot!,
          contentType: "image/png",
        });
        expect(page.viewportSize()).toEqual({ width: screen.width, height: screen.height });
      });
    }

    for (const { zoomFactor, breakpoint } of [1.5, 2].flatMap(
      (zoomFactor) => breakpoints.map((breakpoint) => ({ zoomFactor, breakpoint })),
    )) {
      for (const offset of [-1, 0, 1]) {
        const cssWidth = breakpoint + offset;
        // Browser viewport sizes must be integers. At 150%, odd targets produce
        // fractional CSS widths; keep the below-boundary case strictly below.
        const outerWidth = Math.floor(cssWidth * zoomFactor);
        const effectiveCssWidth = outerWidth / zoomFactor;
        test(`${zoomFactor * 100}%: ${outerWidth}px outer viewport: CSS target ${cssWidth}px around ${breakpoint}px breakpoint`, async ({ page, zoomWorker }, testInfo) => {
          await page.setViewportSize({ width: outerWidth, height: 1180 });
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
          await setPageZoom(zoomWorker, page, 1);
          const baseline = await measureLayout(grid);
          await setPageZoom(zoomWorker, page, zoomFactor);
          await waitForPageZoomLayout(page, baseline.viewport, zoomFactor);
          const enlarged = await measureLayout(grid);
          const zoomState = await page.evaluate(() => ({
            visualScale: visualViewport!.scale,
            visualWidth: visualViewport!.width,
            media: [420, 768, 1280].map((width) => ({
              width, matches: matchMedia(`(min-width: ${width}px)`).matches,
            })),
          }));
          await testInfo.attach("native-page-zoom-breakpoint-geometry", {
            body: JSON.stringify({
              method: `chrome.tabs.setZoom(${zoomFactor}), automatic/per-tab; unchanged outer viewport and app CSS`,
              breakpoint, offset, zoomFactor, cssWidth, effectiveCssWidth, outerWidth, baseline, enlarged, zoomState,
            }, null, 2),
            contentType: "application/json",
          });
          await testInfo.attach(`native-page-zoom-breakpoint-${zoomFactor * 100}-percent`, {
            body: await page.getByTestId("aicc-today-section").screenshot(),
            contentType: "image/png",
          });

          expect(page.viewportSize()).toEqual({ width: outerWidth, height: 1180 });
          expect(baseline.viewport.width).toBe(outerWidth);
          expect(baseline.issues, "100% baseline").toEqual([]);
          expect(baseline.columns).toBe(expectedColumns(outerWidth));
          expect(baseline.cssColumns).toBe(expectedColumns(outerWidth));
          expect(Math.abs(enlarged.viewport.width - effectiveCssWidth)).toBeLessThanOrEqual(1);
          expect(zoomState.visualWidth).toBeCloseTo(effectiveCssWidth, 1);
          if (offset === 0 || zoomFactor === 2) {
            expect(enlarged.viewport.width).toBe(cssWidth);
          }
          expect(Math.abs(enlarged.viewport.height - baseline.viewport.height / zoomFactor)).toBeLessThanOrEqual(1);
          expect(enlarged.viewport.devicePixelRatio).toBeCloseTo(baseline.viewport.devicePixelRatio * zoomFactor, 5);
          expect(zoomState.visualScale, "not pinch zoom").toBe(1);
          for (const media of zoomState.media) {
            // Do not derive media expectations from rounded innerWidth: it can
            // differ from the fractional layout viewport at non-integer zoom.
            expect(media.matches).toBe(effectiveCssWidth >= media.width);
          }
          expect(enlarged.cards).toBe(8);
          expect(enlarged.columns).toBe(expectedColumns(effectiveCssWidth));
          expect(enlarged.cssColumns).toBe(expectedColumns(effectiveCssWidth));
          expect(enlarged.values).toEqual([
            statistics.totalSessions, statistics.activeSessions,
            statistics.sttUsageCount, statistics.ttsUsageCount,
            statistics.avgResponseTime, String(Math.floor(Number(statistics.avgSessionDuration) / 60)),
            statistics.aiResolvedRate, statistics.satisfactionScore,
          ]);
          expect(enlarged.units).toEqual(["", "", "", "", "초", "분", "%", "/ 5"]);
          for (const [index, card] of enlarged.measurements.entries()) {
            for (const [textIndex, text] of card.text.entries()) {
              expect(text.fontSize).toBe(baseline.measurements[index].text[textIndex].fontSize);
              expect(text.fragments.length).toBeGreaterThan(0);
            }
          }
          expect(enlarged.issues, `${zoomFactor * 100}% native page zoom breakpoint layout`).toEqual([]);
        });
      }
    }
  });
}
