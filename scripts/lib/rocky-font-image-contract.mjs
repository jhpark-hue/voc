import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const verifier = fileURLToPath(new URL("../verify-font-assets.mjs", import.meta.url));

// Only truncate the real Dockerfile. Do not reproduce its build/archive/prune
// logic in a test Dockerfile: the reference is the verified, pre-prune builder.
export function beforePrune(dockerfile) {
  const matches = [...dockerfile.matchAll(/^RUN npm prune --omit=dev\s*$/gm)];
  assert.equal(matches.length, 1, "expected exactly one production dependency prune");
  const prefix = dockerfile.slice(0, matches[0].index);
  assert.match(prefix, /npm run verify:fonts:dist/);
  assert.match(prefix, /npm run build/);
  return prefix;
}

export function omitDistCopy(dockerfile) {
  const instruction = /^COPY --from=builder --chown=nodejs:nodejs \/app\/dist \.\/dist\s*$/gm;
  assert.equal([...dockerfile.matchAll(instruction)].length, 1,
    "expected exactly one runner dist COPY to mutate");
  return dockerfile.replace(instruction, "# Intentionally omitted runner dist COPY\n");
}

// Integrity checking stays in the existing CLI, including its source-derived
// list of required fonts. No WOFF2 parsing or reference discovery is duplicated.
export function verifyExport(root) {
  const result = spawnSync(process.execPath, [verifier, "dist"], {
    cwd: root, encoding: "utf8", timeout: 30_000,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
}

// Compare the entire fonts directory too (including the license and assets not
// currently referenced by CSS), against the verified build, not just the source.
export async function fontManifest(root) {
  const entries = [];
  async function visit(directory, relative = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        entries.push([`${name}/`, "directory"]);
        await visit(absolute, name);
      } else {
        assert.ok(entry.isFile(), `font export must contain regular files: ${name}`);
        const bytes = await readFile(absolute);
        entries.push([name, createHash("sha256").update(bytes).digest("hex")]);
      }
    }
  }
  await visit(path.join(root, "dist/public/fonts"));
  return entries.sort(([left], [right]) => left.localeCompare(right));
}

export async function assertFontImage(root, expected) {
  verifyExport(root);
  assert.deepEqual(await fontManifest(root), expected,
    "runner fonts differ from the verified pre-prune build");
}
