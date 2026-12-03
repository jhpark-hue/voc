import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertFontImage, beforePrune, fontManifest, omitDistCopy, verifyExport,
} from "./lib/rocky-font-image-contract.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));
const artifacts = path.join(project, "generated-artifacts/rocky-font-image");
const archive = path.join(project, "dist.tar.gz");
const dockerfile = await readFile(path.join(project, "Dockerfile.rocky"), "utf8");
const images = [];
const containers = new Set();
const prefix = `rocky-font-test-${process.pid}-${Date.now()}`;
let ownsArchive = false;
let workspace;

// No auto-skip: a missing Docker daemon is a failed integration check.
function command(executable, args, { input, log, timeout = 60_000 } = {}) {
  const fd = log ? openSync(path.join(artifacts, log), "w") : undefined;
  let result;
  try {
    result = spawnSync(executable, args, {
      cwd: project,
      env: { ...process.env, DOCKER_BUILDKIT: "1" },
      input,
      encoding: "utf8",
      timeout,
      maxBuffer: 16 * 1024 * 1024,
      stdio: fd === undefined ? "pipe" : ["pipe", fd, fd],
    });
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  assert.ifError(result.error);
  assert.equal(result.signal, null, `${executable} ${args[0]} was terminated`);
  assert.equal(result.status, 0,
    `${executable} ${args.join(" ")} failed.\n${result.stdout ?? ""}${result.stderr ?? ""}` +
    (log ? `\nSee generated-artifacts/rocky-font-image/${log}` : ""));
  return (result.stdout ?? "").trim();
}

function build(name, source, target) {
  const image = `${prefix}:${name}`;
  images.push(image);
  console.log(`[rocky-font-image] Building ${name} (${target})`);
  command("docker", [
    "build", "--progress=plain", "--target", target, "--tag", image, "--file", "-", ".",
  ], { input: source, log: `${name}.log`, timeout: 90 * 60_000 });
  return image;
}

async function exportDist(image, name) {
  const root = path.join(workspace, name);
  await mkdir(path.join(root, "dist"), { recursive: true });
  // Keep the trusted source references outside the image: runner intentionally
  // has no client source, and copying references from a mutant could hide loss.
  for (const relative of ["client/src/index.css", "client/public/product-intro.html", "client/public/fonts"]) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await cp(path.join(project, relative), path.join(root, relative), { recursive: true });
  }
  const container = command("docker", ["create", "--entrypoint", "node", image, "--version"]);
  containers.add(container);
  try {
    // Copy public, not just fonts, so omission of dist COPY can be exported as
    // an empty directory and rejected by the same font verifier.
    const result = spawnSync("docker", ["cp", `${container}:/app/dist/.`, path.join(root, "dist")], {
      encoding: "utf8", timeout: 60_000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    if (result.status !== 0) {
      // Dist absence is the intentional COPY-omission mutation. Other Docker
      // failures must not masquerade as a successful negative test.
      assert.match(result.stderr, /Could not find the file \/app\/dist\/\./);
    }
  } finally {
    command("docker", ["rm", "-f", container]);
    containers.delete(container);
  }
  return root;
}

async function rejectImage(image, name, expected) {
  const root = await exportDist(image, name);
  await assert.rejects(() => assertFontImage(root, expected),
    /\[font-assets\].*빌드 폰트 파일이 없습니다/,
    `${name} must be rejected by the existing font verifier, not an infrastructure error`);
  console.log(`[rocky-font-image] Rejected ${name}`);
}

try {
  // Never overwrite or consume an operator's existing offline package.
  await assert.rejects(() => access(archive), { code: "ENOENT" },
    "remove dist.tar.gz before running: the normal build must not select the offline branch");
  command("docker", ["info"]);
  await mkdir(artifacts, { recursive: true });
  workspace = await mkdtemp(path.join(artifacts, "exports-"));
  const referenceDockerfile = beforePrune(dockerfile);
  const missingCopyDockerfile = omitDistCopy(dockerfile);

  for (const mode of ["normal", "offline"]) {
    // Prefix is byte-for-byte the production Dockerfile up to npm prune.
    // Full runner below uses the original file, with no Python/model stubs.
    const baselineImage = build(`${mode}-verified`, referenceDockerfile, "builder");
    const baseline = await exportDist(baselineImage, `${mode}-verified`);
    if (mode === "offline") {
      assert.equal(await readFile(path.join(baseline, "dist/.font-image-offline-input"), "utf8"), prefix,
        "offline build must extract dist.tar.gz, not silently fall back to rebuilding");
    }
    verifyExport(baseline);
    const expected = await fontManifest(baseline);
    const runner = build(`${mode}-runner`, dockerfile, "runner");
    const exported = await exportDist(runner, `${mode}-runner`);
    await assertFontImage(exported, expected);
    console.log(`[rocky-font-image] ${mode}: final runner matches verified build`);

    // Delete after all production layers, rather than failing the builder gate.
    const deleted = build(`${mode}-deleted`, `${dockerfile}
USER root
RUN rm /app/dist/public/fonts/PretendardVariable.woff2
USER nodejs
`, "runner");
    await rejectImage(deleted, `${mode}-deleted`, expected);
    const omitted = build(`${mode}-copy-omitted`, missingCopyDockerfile, "runner");
    await rejectImage(omitted, `${mode}-copy-omitted`, expected);

    if (mode === "normal") {
      // Seed offline input from the *verified build*, including the real app,
      // not a hand-built fonts fixture. -C preserves the expected dist/ prefix.
      // Exclusive creation protects an archive created concurrently.
      await writeFile(path.join(baseline, "dist/.font-image-offline-input"), prefix);
      await writeFile(archive, "", { flag: "wx" });
      ownsArchive = true;
      command("tar", ["-czf", archive, "-C", baseline, "dist"]);
    }
  }
  console.log("[rocky-font-image] PASS: normal + dist.tar.gz runners and four negative images");
} finally {
  if (ownsArchive) await rm(archive, { force: true });
  for (const container of containers) {
    spawnSync("docker", ["rm", "-f", container], { timeout: 30_000 });
  }
  if (images.length) {
    spawnSync("docker", ["image", "rm", "-f", ...images], { timeout: 60_000 });
  }
  // Retain small build logs, not exported application binaries.
  if (workspace) await rm(workspace, { recursive: true, force: true });
}
