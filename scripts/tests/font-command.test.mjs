import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const { scripts } = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url), "utf8"),
);
const commands = [
  ["verify:fonts", "all"],
  ["verify:fonts:source", "source"],
  ["verify:fonts:dist", "dist"],
];
const names = commands.map(([name]) => name);
// Copy only the commands under test, excluding unrelated lifecycle hooks.
// Missing keys stay missing so deleting a package command cannot pass silently.
const fontScripts = Object.fromEntries(
  names.filter((name) => Object.hasOwn(scripts, name)).map((name) => [name, scripts[name]]),
);

async function createRunner(t) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "font-command-test-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, "project with spaces");
  const log = path.join(temporary, "calls.jsonl");
  await mkdir(path.join(root, "scripts"), { recursive: true });
  await writeFile(path.join(temporary, ".npmrc"), "");
  await writeFile(path.join(temporary, "global.npmrc"), "");
  // Only the verifier is replaced. Real npm must resolve the script and run
  // its unchanged shell command; no font assets, build tools, or browsers.
  await writeFile(path.join(root, "scripts/verify-font-assets.mjs"), `
import { appendFileSync } from "node:fs";
appendFileSync(process.env.FONT_COMMAND_LOG, JSON.stringify({
  args: process.argv.slice(2), cwd: process.cwd(),
}) + "\\n");
if (Number(process.env.FONT_COMMAND_EXIT)) {
  console.error("Injected font verifier failure");
  process.exit(Number(process.env.FONT_COMMAND_EXIT));
}
`);
  return async (commands, name, exitCode = 0) => {
    await writeFile(path.join(root, "package.json"), JSON.stringify({
      name: "font-command-fixture", version: "1.0.0", private: true, scripts: commands,
    }));
    await writeFile(log, "");
    const result = spawnSync("npm", [
      "--silent", "--ignore-scripts=false", "--script-shell=/bin/sh", "run", name,
    ], {
      cwd: root,
      // No inherited npm config, credentials, NODE_OPTIONS, or shell hooks.
      env: {
        PATH: process.env.PATH,
        HOME: temporary,
        npm_config_userconfig: path.join(temporary, ".npmrc"),
        npm_config_globalconfig: path.join(temporary, "global.npmrc"),
        npm_config_cache: path.join(temporary, "npm-cache"),
        FONT_COMMAND_LOG: log,
        FONT_COMMAND_EXIT: String(exitCode),
      },
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    const calls = (await readFile(log, "utf8"))
      .split("\n").filter(Boolean).map((line) => JSON.parse(line));
    return { ...result, calls, root };
  };
}

function assertFontCommand(result, mode, exitCode = 0) {
  // Expectations are deliberately independent of the package command text.
  assert.deepEqual(result.calls, [{ args: [mode], cwd: result.root }],
    `font command must invoke scripts/verify-font-assets.mjs exactly once in ${mode} mode at the project root: ${result.stderr}`);
  assert.equal(result.status, exitCode,
    `npm must propagate the verifier exit code: ${result.stderr}`);
  if (exitCode === 0) {
    assert.equal(result.stderr, "");
  } else {
    assert.match(result.stderr, /Injected font verifier failure/);
  }
}

for (const [name, mode] of commands) {
  test(`${name} invokes the actual package command with only ${mode} mode`, async (t) => {
    const run = await createRunner(t);
    assertFontCommand(await run(fontScripts, name), mode);
  });

  test(`${name} propagates verifier exit 37 through real npm`, async (t) => {
    const run = await createRunner(t);
    assertFontCommand(await run(fontScripts, name, 37), mode, 37);
  });

  const mutations = [
    ["deleted command", undefined],
    ["empty command", ""],
    ["successful no-op", ":"],
    ...["all", "source", "dist"]
      .filter((otherMode) => otherMode !== mode)
      .map((otherMode) => [
        `${otherMode} mode instead of the requested mode`,
        `node scripts/verify-font-assets.mjs ${otherMode}`,
      ]),
    ["missing mode", "node scripts/verify-font-assets.mjs"],
    ["different checker", "node scripts/wrong-checker.mjs source"],
    ["duplicate invocation", `node scripts/verify-font-assets.mjs ${mode} && node scripts/verify-font-assets.mjs ${mode}`],
    ["masked failure", `node scripts/verify-font-assets.mjs ${mode} || :`, 37],
  ];
  for (const [description, command, exitCode = 0] of mutations) {
    test(`${name} contract detects ${description}`, async (t) => {
      const run = await createRunner(t);
      const mutated = { ...fontScripts };
      if (command === undefined) delete mutated[name];
      else mutated[name] = command;
      const result = await run(mutated, name, exitCode);
      assert.throws(() => assertFontCommand(result, mode, exitCode), assert.AssertionError);
      if (description === "successful no-op" || description === "empty command") {
        assert.equal(result.status, 0, result.stderr);
        assert.deepEqual(result.calls, [], "a successful no-op must not count as verification");
      }
      if (description === "deleted command") {
        assert.notEqual(result.status, 0);
        assert.deepEqual(result.calls, []);
      }
    });
  }
}
