import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const { scripts } = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url), "utf8"),
);
assert.equal(typeof scripts.build, "string", "package.json must define a build command");
assert.ok(scripts.build.trim(), "build command must not be empty");

// Fixed independently of package.json so omissions cannot change expectations.
const stages = [
  ["npm", "run", "verify:fonts:source"],
  ["vite", "build"],
  [
    "esbuild", "server/index.prod.ts", "--platform=node", "--packages=external",
    "--bundle", "--format=esm", "--outfile=dist/index.js",
  ],
  ["npm", "run", "verify:fonts:dist"],
];

async function createRunner(t) {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "build-command-test-"));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, "project with spaces");
  const bin = path.join(temporary, "bin");
  const log = path.join(temporary, "calls.jsonl");
  await mkdir(root);
  await mkdir(bin);
  const stub = `#!${process.execPath}
const { appendFileSync } = require("node:fs");
const { basename } = require("node:path");
const call = [basename(process.argv[1]), ...process.argv.slice(2)];
appendFileSync(process.env.BUILD_TEST_LOG, JSON.stringify({
  call, cwd: process.cwd(),
}) + "\\n");
const stages = JSON.parse(process.env.BUILD_TEST_STAGES);
const index = stages.findIndex(stage => JSON.stringify(stage) === JSON.stringify(call));
if (index < 0) {
  console.error("Unexpected build command: " + JSON.stringify(call));
  process.exit(99);
}
if (index === Number(process.env.BUILD_TEST_FAIL_AT)) {
  console.error("Injected build-stage failure: " + index);
  process.exit(31 + index);
}
`;
  for (const name of ["npm", "vite", "esbuild"]) {
    await writeFile(path.join(bin, name), stub, { mode: 0o755 });
  }
  return async (command, failAt = -1) => {
    await writeFile(log, "");
    // Run the unmodified build command with stub executables, not real tools.
    const result = spawnSync("/bin/sh", ["-c", command], {
      cwd: root,
      env: {
        PATH: bin,
        BUILD_TEST_LOG: log,
        BUILD_TEST_STAGES: JSON.stringify(stages),
        BUILD_TEST_FAIL_AT: String(failAt),
      },
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    const entries = (await readFile(log, "utf8"))
      .split("\n").filter(Boolean).map((line) => JSON.parse(line));
    for (const entry of entries) {
      assert.equal(entry.cwd, root, "each build stage must run at the project root");
    }
    return { ...result, calls: entries.map((entry) => entry.call) };
  };
}

function assertBuildResult(result, failAt = -1) {
  assert.deepEqual(
    result.calls,
    failAt < 0 ? stages : stages.slice(0, failAt + 1),
    "build must run source verification, Vite, esbuild, then dist verification, stopping on failure",
  );
  assert.equal(
    result.status,
    failAt < 0 ? 0 : 31 + failAt,
    `build must propagate the failing stage's exit code: ${result.stderr}`,
  );
  if (failAt < 0) {
    assert.equal(result.stderr, "");
  } else {
    assert.match(result.stderr, new RegExp(`Injected build-stage failure: ${failAt}`));
  }
}

test("package build runs source verification, both builds, and dist verification in order", async (t) => {
  const run = await createRunner(t);
  assertBuildResult(await run(scripts.build));
});

for (const [index, stage] of stages.entries()) {
  test(`package build stops and propagates exit ${31 + index} when ${stage.join(" ")} fails`, async (t) => {
    const run = await createRunner(t);
    assertBuildResult(await run(scripts.build, index), index);
  });
}

const stageCommands = stages.map((stage) => stage.join(" "));
const join = (commands) => commands.join(" && ");
const mutations = [
  ["missing source verification", join(stageCommands.slice(1))],
  ["missing dist verification", join(stageCommands.slice(0, -1))],
  ["source verification after Vite", join([
    stageCommands[1], stageCommands[0], stageCommands[2], stageCommands[3],
  ])],
  ["dist verification before esbuild", join([
    stageCommands[0], stageCommands[1], stageCommands[3], stageCommands[2],
  ])],
  ["reversed font verifications", join([
    stageCommands[3], stageCommands[1], stageCommands[2], stageCommands[0],
  ])],
  ["source failure ignored", `${stageCommands[0]}; ${join(stageCommands.slice(1))}`, 0],
  ["Vite failure ignored", `${join(stageCommands.slice(0, 2))}; ${join(stageCommands.slice(2))}`, 1],
  ["esbuild failure ignored", `${join(stageCommands.slice(0, 3))}; ${stageCommands[3]}`, 2],
  ["dist failure masked", `${join(stageCommands)} || :`, 3],
];

for (const [name, command, failAt = -1] of mutations) {
  test(`build contract detects ${name}`, async (t) => {
    const run = await createRunner(t);
    const result = await run(command, failAt);
    assert.throws(() => assertBuildResult(result, failAt), assert.AssertionError);
  });
}
