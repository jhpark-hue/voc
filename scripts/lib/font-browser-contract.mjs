import assert from "node:assert/strict";
import { transformSync } from "esbuild";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseDocument } from "yaml";

// Expectations must not be derived from the configuration being checked.
export const fontEngines = Object.freeze(["chromium", "firefox", "webkit"]);
const configURL = new URL("../fonts.playwright.config.mjs", import.meta.url);
const helperURL = new URL("./playwright-chromium.mjs", import.meta.url);
const overrideKey = (engine) => `PLAYWRIGHT_${engine.toUpperCase()}_EXECUTABLE_PATH`;
const systemChromium = "/repl/tools/bin/chromium";

// Evaluate only configuration, not Playwright/browser/server code. Each evaluation
// gets its own environment and filesystem probe, independent of the host machine.
function compile(source, url) {
  return new vm.Script(transformSync(source, {
    format: "cjs",
    platform: "node",
    define: { "import.meta.url": JSON.stringify(url.href) },
    sourcefile: fileURLToPath(url),
  }).code, { filename: fileURLToPath(url) });
}

function evaluate(script, imports, env) {
  const module = { exports: {} };
  script.runInNewContext({
    module,
    exports: module.exports,
    URL,
    process: { env: { ...env } },
    require(name) {
      assert.ok(Object.hasOwn(imports, name), `Unexpected config import: ${name}`);
      return imports[name];
    },
  }, { timeout: 1000 });
  return module.exports;
}

export function parseFontWorkflow(source) {
  const document = parseDocument(source, { uniqueKeys: true });
  assert.equal(document.errors.length, 0,
    `font-browser.yml must be valid YAML: ${document.errors.join("; ")}`);
  return document.toJS();
}

export function assertFontBrowserContract({ config, helper, scripts, workflow }) {
  assert.equal(scripts["test:fonts:browser"],
    "playwright test --config scripts/fonts.playwright.config.mjs",
    "font browser command must use the font-specific configuration");
  for (const engine of fontEngines) {
    assert.equal(scripts[`test:fonts:browser:${engine}`],
      `npm run test:fonts:browser -- --project=${engine}`,
      `${engine}: package command must select only its own project`);
    assert.equal(scripts[`test:fonts:install:${engine}`],
      `playwright install ${engine}`,
      `${engine}: package install must install only its own engine`);
  }

  const configScript = compile(config, configURL);
  const helperScript = compile(helper, helperURL);
  const overrides = Object.fromEntries(fontEngines.map((engine) =>
    [overrideKey(engine), `/font-contract/${engine}/browser executable`]));
  const scenarios = [
    { name: "Playwright defaults", env: {}, system: false },
    { name: "system Chromium only", env: {}, system: true },
    ...fontEngines.map((engine) => ({
      name: `${engine} override only`,
      env: { [overrideKey(engine)]: overrides[overrideKey(engine)] },
      system: true,
    })),
    { name: "all overrides", env: overrides, system: true },
  ];
  for (const { name, env, system } of scenarios) {
    const chromium = evaluate(helperScript, {
      "node:fs": { existsSync: (filename) =>
        Object.values(env).includes(filename) || (system && filename === systemChromium) },
    }, env);
    const result = evaluate(configScript, {
      "@playwright/test": { defineConfig: (value) => value },
      "node:url": { fileURLToPath },
      "./lib/playwright-chromium.mjs": chromium,
    }, env).default;
    assert.equal(result.testDir, "./tests", `${name}: font test directory`);
    assert.deepEqual(Array.from(result.testMatch ?? []).sort(),
      ["font-browser.spec.mjs", "font-layout.spec.mjs"].sort(),
      `${name}: font test selection`);
    assert.equal(result.use?.launchOptions?.executablePath, undefined,
      `${name}: a shared executable must never leak to another engine`);
    assert.ok(Array.isArray(result.projects), `${name}: projects must exist`);
    assert.deepEqual(Array.from(result.projects, (project) => project.name).sort(),
      [...fontEngines].sort(), `${name}: exactly three font projects are required`);
    for (const engine of fontEngines) {
      const project = result.projects.find((item) => item.name === engine);
      assert.equal(project.use?.browserName, engine, `${name}: ${engine} browserName`);
      const expected = env[overrideKey(engine)] ??
        (engine === "chromium" && system ? systemChromium : undefined);
      assert.equal(project.use?.launchOptions?.executablePath, expected,
        `${name}: ${engine} executable override must remain engine-specific`);
      for (const key of ["testIgnore", "testMatch", "testDir", "grep", "grepInvert"]) {
        assert.equal(project[key], undefined, `${engine}: project must not narrow the font suite (${key})`);
      }
    }
  }

  const ci = parseFontWorkflow(workflow);
  assert.ok(ci.on && Object.hasOwn(ci.on, "pull_request") && Object.hasOwn(ci.on, "push"),
    "font CI must run for pull requests and pushes");
  const job = ci.jobs?.fonts;
  assert.ok(job, "font CI job must exist");
  assert.equal(job.if, undefined, "font CI must not conditionally skip engines");
  assert.equal(job["continue-on-error"], undefined, "font CI failures must be blocking");
  assert.equal(job.strategy?.["fail-fast"], false, "all engines must report independently");
  const matrix = job.strategy?.matrix;
  assert.ok(matrix && Array.isArray(matrix.engine), "font CI matrix must list engines");
  assert.deepEqual(Object.keys(matrix), ["engine"], "font CI matrix must not exclude or replace engines");
  assert.deepEqual([...matrix.engine].sort(), [...fontEngines].sort(),
    "font CI matrix must include exactly Chromium, Firefox and WebKit without exclusions");
  const commands = [
    "npm run test:fonts:install:${{ matrix.engine }} -- --with-deps",
    "npm run test:fonts:browser:${{ matrix.engine }}",
  ];
  assert.ok(Array.isArray(job.steps), "font CI steps must exist");
  const indices = commands.map((command) => {
    const matching = job.steps.filter((step) => step.run?.trim() === command);
    assert.equal(matching.length, 1, `font CI must run exactly once: ${command}`);
    for (const key of ["if", "continue-on-error", "working-directory"]) {
      assert.equal(matching[0][key], undefined, `${command}: unexpected ${key}`);
    }
    return job.steps.indexOf(matching[0]);
  });
  assert.ok(indices[0] < indices[1], "font CI must install the selected engine before testing");
  // This independent job still executes if the fonts matrix is broken/deleted.
  const gate = ci.jobs?.configuration;
  assert.ok(gate && gate.if === undefined && gate["continue-on-error"] === undefined,
    "independent font configuration CI job must be blocking");
  assert.ok(gate.steps.some((step) =>
    step.run?.trim() === "npm run test:fonts:config" && step.if === undefined &&
    step["continue-on-error"] === undefined), "font configuration CI command must run");
  assert.equal(job.needs, "configuration", "browser CI must depend on configuration checks");
}
