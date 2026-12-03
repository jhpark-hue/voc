import { existsSync } from "node:fs";

// Keep browser preparation and Playwright's launch choice in sync.
export function chromiumExecutable(env = process.env, exists = existsSync) {
  const configured = env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  if (configured) {
    if (!exists(configured)) {
      throw new Error(`Configured Chromium executable does not exist: ${configured}`);
    }
    return configured;
  }
  const replit = "/repl/tools/bin/chromium";
  return exists(replit) ? replit : undefined;
}
