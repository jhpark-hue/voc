import { chromium, type Page, type Worker } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { test as base, expect } from "./fixtures";

// Persistent contexts are required for extensions. A fresh temporary profile per
// test prevents the browser's origin zoom setting leaking between tests.
export const test = base.extend<{ zoomWorker: Worker }>({
  context: async ({ baseURL, locale, timezoneId, colorScheme, launchOptions }, use) => {
    const extension = fileURLToPath(new URL("./page-zoom-extension", import.meta.url));
    const context = await chromium.launchPersistentContext("", {
      ...launchOptions,
      channel: "chromium",
      baseURL, locale, timezoneId, colorScheme,
      viewport: { width: 1440, height: 1000 },
      args: [
        `--disable-extensions-except=${extension}`,
        `--load-extension=${extension}`,
      ],
    });
    try {
      await use(context);
    } finally {
      await context.close();
    }
  },
  zoomWorker: async ({ context }, use) => {
    const worker = context.serviceWorkers().find((worker) => worker.url().startsWith("chrome-extension://"))
      ?? await context.waitForEvent("serviceworker", {
        predicate: (worker) => worker.url().startsWith("chrome-extension://"),
        timeout: 10_000,
      });
    await use(worker);
  },
});

export async function setPageZoom(worker: Worker, page: Page, factor: number) {
  const actual = await worker.evaluate(async ({ url, factor }) => {
    const controller = globalThis as unknown as {
      setTestPageZoom: (url: string, factor: number) => Promise<number>;
    };
    return controller.setTestPageZoom(url, factor);
  }, { url: page.url(), factor });
  expect(actual, "browser-reported native tab zoom").toBeCloseTo(factor, 5);
}

export async function waitForPageZoomLayout(
  page: Page,
  baseline: { width: number; height: number; devicePixelRatio: number },
  factor: number,
) {
  await expect.poll(async () => {
    const viewport = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      devicePixelRatio,
    }));
    return Math.abs(viewport.width - baseline.width / factor) <= 1 &&
      Math.abs(viewport.height - baseline.height / factor) <= 1 &&
      Math.abs(viewport.devicePixelRatio - baseline.devicePixelRatio * factor) < 0.01;
  }, `CSS viewport and DPR at ${factor * 100}% native tab zoom`).toBe(true);
}

export { expect };
