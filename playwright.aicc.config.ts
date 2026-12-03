import { defineConfig } from "@playwright/test";

// This standalone Vite server never starts the backend or opens the real data store.
export default defineConfig({
  testDir: "./tests/browser/aicc",
  testIgnore: "statistics-recovery.spec.ts",
  outputDir: "./generated-artifacts/aicc-layout/results",
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [
    ["list"],
    ["html", { outputFolder: "generated-artifacts/aicc-layout/report", open: "never" }],
  ],
  use: {
    baseURL: "http://127.0.0.1:5173",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    colorScheme: "light",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: ["**/page-zoom.spec.ts", "**/statistics-recovery.spec.ts"],
      use: {
        browserName: "chromium",
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
          : {},
      },
    },
    { name: "firefox", testIgnore: ["**/page-zoom.spec.ts", "**/statistics-recovery.spec.ts"], use: { browserName: "firefox" } },
    // Playwright's WebKit is the Safari engine, not the branded Safari app.
    { name: "webkit", testIgnore: ["**/page-zoom.spec.ts", "**/statistics-recovery.spec.ts"], use: { browserName: "webkit" } },
    {
      name: "chromium-page-zoom",
      testMatch: "**/page-zoom.spec.ts",
      use: {
        browserName: "chromium",
        launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
          ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
          : {},
      },
    },
  ],
  webServer: {
    command: "npx vite --host 127.0.0.1 --port 5173 --strictPort",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: false,
    env: { NODE_ENV: "production" },
    timeout: 60_000,
  },
});
