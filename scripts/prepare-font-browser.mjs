import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { chromiumExecutable } from "./lib/playwright-chromium.mjs";

export function prepareChromium({
  env = process.env, exists, run = spawnSync, log = console.log, cliPath,
} = {}) {
  const executable = chromiumExecutable(env, exists);
  if (executable) {
    log(`[fonts:browser] Using system Chromium: ${executable}`);
    return 0;
  }
  log("[fonts:browser] Installing Playwright Chromium and system libraries...");
  const result = run(process.execPath, [
    cliPath ?? createRequire(import.meta.url).resolve("@playwright/test/cli"),
    "install", "--with-deps", "chromium",
  ], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Chromium preparation interrupted: ${result.signal}`);
  return result.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = prepareChromium();
}
