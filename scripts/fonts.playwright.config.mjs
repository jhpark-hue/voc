import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import { chromiumExecutable } from "./lib/playwright-chromium.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

export default defineConfig({
  testDir: "./tests",
  testMatch: ["font-browser.spec.mjs", "font-layout.spec.mjs"],
  outputDir: "../generated-artifacts/font-browser",
  workers: 1,
  retries: 0,
  timeout: 45_000,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4179",
    headless: true,
  },
  // Never share Chromium's executable override with Firefox or WebKit.
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: { executablePath: chromiumExecutable() },
      },
    },
    {
      name: "firefox",
      use: {
        browserName: "firefox",
        launchOptions: { executablePath: process.env.PLAYWRIGHT_FIREFOX_EXECUTABLE_PATH },
      },
    },
    {
      name: "webkit",
      use: {
        browserName: "webkit",
        launchOptions: { executablePath: process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE_PATH },
      },
    },
  ],
  webServer: {
    command: "npm run build && npx --no-install vite preview --host 127.0.0.1 --port 4179 --strictPort",
    cwd: root,
    url: "http://127.0.0.1:4179/product-intro.html",
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
