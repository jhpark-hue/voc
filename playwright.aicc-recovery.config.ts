import { defineConfig } from "@playwright/test";
import layout from "./playwright.aicc.config";

export default defineConfig({
  ...layout,
  // Do not inherit the separate page-zoom project or its project-level filters.
  projects: layout.projects!
    .filter((project) => ["chromium", "firefox", "webkit"].includes(project.name!))
    .map((project) => ({ ...project, testMatch: "statistics-recovery.spec.ts", testIgnore: [] })),
  testMatch: "statistics-recovery.spec.ts",
  testIgnore: [],
  // The disposable server's response sequence is intentionally serial.
  fullyParallel: false,
  workers: 1,
  outputDir: "generated-artifacts/aicc-recovery/results",
  reporter: [
    ["list"],
    ["html", { outputFolder: "generated-artifacts/aicc-recovery/report", open: "never" }],
  ],
  use: { ...layout.use, baseURL: "http://127.0.0.1:5100" },
  webServer: {
    command: "NODE_ENV=test AICC_STATISTICS_RECOVERY=1 npx tsx e2e/support/server.ts",
    url: "http://127.0.0.1:5100/__e2e/health",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
