import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(5100, "127.0.0.1", resolve);
  });
}

async function close(server) {
  if (!server.listening) return;
  server.closeAllConnections();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

async function runPlaywright(config) {
  const child = spawn(process.execPath, [
    path.join(root, "node_modules/@playwright/test/cli.js"),
    "test", "--config", config,
  ], {
    cwd: root,
    detached: true,
    env: { ...process.env, CI: "1", FORCE_COLOR: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (data) => { output += data; });
  child.stderr.on("data", (data) => { output += data; });
  let timedOut = false;
  const killGroup = () => {
    if (!child.pid) return;
    try { process.kill(-child.pid, "SIGKILL"); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
  };
  const timer = setTimeout(() => { timedOut = true; killGroup(); }, 60_000);
  try {
    const [code, signal] = await once(child, "close");
    assert.equal(timedOut, false, `Playwright exceeded its deadline:\n${output}`);
    assert.equal(signal, null, output);
    return { code, output };
  } finally {
    clearTimeout(timer);
    killGroup(); // Also remove any web-server descendants on failure.
  }
}

test("mobile Playwright rejects an occupied healthy port, then starts its own isolated server",
  { timeout: 135_000 }, async (t) => {
    const temporary = await mkdtemp(path.join(os.tmpdir(), "mobile-port-"));
    t.after(() => rm(temporary, { recursive: true, force: true }));
    const witness = path.join(temporary, "test-entered");
    const requests = [];
    const fake = createServer((req, res) => {
      requests.push(req.url);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ status: "ok", server: "unrelated-server" }));
    });
    t.after(() => close(fake));
    // Fail explicitly if another process already owns 5100; never inspect/use it.
    await listen(fake);
    const config = path.join(temporary, "probe.config.mjs");
    const probe = path.join(temporary, "probe.spec.mjs");
    const playwright = path.join(root, "node_modules/@playwright/test/index.mjs");
    await writeFile(config, `
import original from ${JSON.stringify(path.join(root, "playwright.config.ts"))};
export default {
  ...original,
  testDir: ${JSON.stringify(temporary)},
  testMatch: "probe.spec.mjs",
  outputDir: ${JSON.stringify(path.join(temporary, "results"))},
  reporter: "list",
  projects: [{ name: "port-probe" }],
  webServer: { ...original.webServer, cwd: ${JSON.stringify(root)} },
};
`);
    await writeFile(probe, `
import { test, expect } from ${JSON.stringify(playwright)};
import { writeFile } from "node:fs/promises";
test("isolated server is available", async ({ request, baseURL }) => {
  await writeFile(${JSON.stringify(witness)}, "entered");
  expect(baseURL).toBe("http://127.0.0.1:5100");
  const health = await request.get("/__e2e/health");
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ ready: true });
  const page = await request.get("/");
  expect(page.status()).toBe(200);
  expect(await page.text()).toContain('<div id="root">');
  const api = await request.get("/api/auth/me");
  expect(api.status()).toBe(401);
});
`);
    const occupied = await runPlaywright(config);
    assert.notEqual(occupied.code, 0, occupied.output);
    assert.match(occupied.output, /http:\/\/127\.0\.0\.1:5100\/__e2e\/health is already used/);
    await assert.rejects(access(witness), { code: "ENOENT" },
      "the test body must never run against an existing server");
    assert.ok(requests.length > 0, "the fake must have passed the health preflight");
    assert.ok(requests.every((request) => request === "/__e2e/health"),
      `only health probes may reach the unrelated server: ${requests}`);
    await close(fake);

    const clean = await runPlaywright(config);
    assert.equal(clean.code, 0, clean.output);
    assert.match(clean.output, /1 passed/);
    assert.equal(await readFile(witness, "utf8"), "entered");
    // Binding again proves the Playwright web server was cleaned up, not reused.
    const released = createServer();
    t.after(() => close(released));
    await listen(released);
    await close(released);
  });
