import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

const configuredChromium = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
if (configuredChromium && !existsSync(configuredChromium)) {
  throw new Error(`Configured Chromium executable does not exist: ${configuredChromium}`);
}
export default defineConfig({
  testDir: "./e2e",
  testMatch: "aicc-settings.mobile.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: "generated-artifacts/playwright",
  reporter: [["list"], ["html", {
    outputFolder: "generated-artifacts/playwright-report", open: "never",
  }]],
  use: {
    baseURL: "http://127.0.0.1:5100",
    browserName: "chromium",
    isMobile: true,
    hasTouch: true,
    locale: "ko-KR",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      executablePath: configuredChromium ??
        (existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined),
    },
  },
  projects: [
    { name: "small-phone", use: { viewport: { width: 320, height: 568 } } },
    { name: "phone", use: { viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: "NODE_ENV=test npx tsx e2e/support/server.ts",
    url: "http://127.0.0.1:5100/__e2e/health",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
