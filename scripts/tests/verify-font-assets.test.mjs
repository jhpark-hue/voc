import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const verifier = fileURLToPath(new URL("../verify-font-assets.mjs", import.meta.url));
const cssPath = "client/src/index.css";
const htmlPath = "client/public/product-intro.html";
const sourcePath = "client/public/fonts/test.woff2";
const builtPath = "dist/public/fonts/test.woff2";

// Header fixture only: this CLI checks headers and copy integrity, not decoding.
function validHeaderFixture() {
  const bytes = Buffer.alloc(64);
  bytes.write("wOF2", 0, "ascii");
  bytes.writeUInt32BE(0x00010000, 4);
  bytes.writeUInt32BE(bytes.length, 8);
  bytes.writeUInt16BE(1, 12);
  bytes.writeUInt32BE(64, 16);
  bytes.writeUInt32BE(16, 20);
  return bytes;
}

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "font-assets-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (relativePath, contents) => {
    const target = path.join(root, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  };
  await put(cssPath, '@font-face { src: url("/fonts/test.woff2"); }');
  await put(htmlPath, '<link rel="preload" href="/fonts/test.woff2" as="font">');
  await put(sourcePath, validHeaderFixture());
  await put(builtPath, validHeaderFixture());
  return {
    put,
    mkdir: (relativePath) => mkdir(path.join(root, relativePath), { recursive: true }),
    remove: (relativePath) => rm(path.join(root, relativePath), { recursive: true }),
    run(mode) {
      const args = mode === undefined ? [verifier] : [verifier, mode];
      const result = spawnSync(process.execPath, args, {
        cwd: root,
        encoding: "utf8",
        timeout: 10_000,
      });
      assert.ifError(result.error);
      assert.equal(result.signal, null, result.stderr);
      return result;
    },
  };
}

function expectFailure(result, message) {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stderr.includes(`[font-assets] ${message}`), result.stderr);
  assert.ok(!result.stdout.includes("검증 완료"), result.stdout);
}

for (const mode of [undefined, "source", "dist", "all"]) {
  test(`valid fixture passes in ${mode ?? "default"} mode`, async (t) => {
    const f = await fixture(t);
    const result = f.run(mode);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /1개 폰트 참조 검증 완료/);
    assert.ok(result.stdout.includes(mode === "source" ? "(원본)" : "(원본 + 빌드 산출물)"));
  });
}

test("source mode does not require build output", async (t) => {
  const f = await fixture(t);
  await f.remove("dist");
  const result = f.run("source");
  assert.equal(result.status, 0, result.stderr);
});

const referenceForms = [
  [cssPath, '@font-face { src: url(/fonts/missing.woff2); }'],
  [cssPath, "@font-face { src: url( '/fonts/missing.woff2?v=1#face' ); }"],
  [htmlPath, '<link href="/fonts/missing.woff2?v=1#face" as="font">'],
  [htmlPath, "<link href='/fonts/missing.woff2' as='font'>"],
];

for (const [file, contents] of referenceForms) {
  test(`missing reference fails when added to ${file}: ${contents}`, async (t) => {
    const f = await fixture(t);
    await f.put(file, contents);
    expectFailure(f.run("source"), "원본 폰트 파일이 없습니다: client/public/fonts/missing.woff2");
  });
}

test("quoted, unquoted and encoded URLs resolve and deduplicate across CSS and HTML", async (t) => {
  const f = await fixture(t);
  await f.put(cssPath, `
    @font-face { src: url( '/fonts/test%20font.woff2?v=2#face' ); }
    @font-face { src: url( /fonts/test%20font.woff2 ); }
  `);
  await f.put(htmlPath, '<link href="/fonts/test%20font.woff2?preload=1" as="font">');
  await f.put("client/public/fonts/test font.woff2", validHeaderFixture());
  await f.put("dist/public/fonts/test font.woff2", validHeaderFixture());
  const result = f.run("all");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1개 폰트 참조 검증 완료/);
});

test("no font references fails explicitly", async (t) => {
  const f = await fixture(t);
  await f.put(cssPath, "body { color: black; }");
  await f.put(htmlPath, "<html></html>");
  expectFailure(f.run("source"), "검사 대상 파일에서 /fonts 참조를 찾지 못했습니다.");
});

for (const [file, contents] of [
  [cssPath, '@font-face { src: url("/fonts/test.woff"); }'],
  [htmlPath, '<link href="/fonts/test.woff" as="font">'],
]) {
  test(`${file}: non-WOFF2 extension fails even with a valid WOFF2 header`, async (t) => {
    const f = await fixture(t);
    await f.put(file, contents);
    await f.put("client/public/fonts/test.woff", validHeaderFixture());
    expectFailure(f.run("source"), "/fonts 참조는 WOFF2 파일이어야 합니다: /fonts/test.woff");
  });
}

// Simulate the production-test-only directory registration with temporary
// fixtures; never replace actual application font assets with directories.
for (const [location, mode, label] of [
  [sourcePath, "source", "원본 폰트"],
  [builtPath, "dist", "빌드 폰트"],
  [builtPath, "all", "빌드 폰트"],
]) {
  test(`${mode}: directory at ${location} fails explicitly`, async (t) => {
    const f = await fixture(t);
    await f.remove(location);
    await f.mkdir(location);
    expectFailure(f.run(mode), `${label} 경로가 일반 파일이 아닙니다: ${location}`);
  });
}

const corruptHeaders = [
  ["truncated header", (b) => b.subarray(0, 47), "WOFF2 헤더가 너무 짧습니다"],
  ["invalid signature", (b) => { b.write("wOFF"); return b; }, "WOFF2 시그니처가 올바르지 않습니다"],
  ["declared length too small", (b) => { b.writeUInt32BE(63, 8); return b; }, "WOFF2 선언 크기(63)와 실제 크기(64)가 다릅니다"],
  ["declared length too large", (b) => { b.writeUInt32BE(65, 8); return b; }, "WOFF2 선언 크기(65)와 실제 크기(64)가 다릅니다"],
  ["no tables", (b) => { b.writeUInt16BE(0, 12); return b; }, "WOFF2 필수 헤더 값이 비어 있습니다"],
  ["no sfnt size", (b) => { b.writeUInt32BE(0, 16); return b; }, "WOFF2 필수 헤더 값이 비어 있습니다"],
  ["no compressed size", (b) => { b.writeUInt32BE(0, 20); return b; }, "WOFF2 필수 헤더 값이 비어 있습니다"],
  ["nonzero reserved", (b) => { b.writeUInt16BE(1, 14); return b; }, "WOFF2 reserved 헤더 값이 0이 아닙니다"],
  ["compressed size out of bounds", (b) => { b.writeUInt32BE(17, 20); return b; }, "WOFF2 압축 데이터 크기가 파일 범위를 벗어납니다"],
];

for (const [location, mode] of [[sourcePath, "source"], [builtPath, "dist"]]) {
  for (const [name, corrupt, message] of corruptHeaders) {
    test(`${location}: ${name} fails`, async (t) => {
      const f = await fixture(t);
      await f.put(location, corrupt(validHeaderFixture()));
      expectFailure(f.run(mode), `${message}: ${location}`);
    });
  }
}

for (const mode of ["dist", "all"]) {
  test(`${mode} mode rejects missing build output`, async (t) => {
    const f = await fixture(t);
    await f.remove(builtPath);
    expectFailure(f.run(mode), `빌드 폰트 파일이 없습니다: ${builtPath}`);
  });

  test(`${mode} mode rejects different bytes even with valid identical headers`, async (t) => {
    const f = await fixture(t);
    const different = validHeaderFixture();
    different[48] = 1;
    await f.put(builtPath, different);
    expectFailure(f.run(mode), "빌드 폰트가 원본과 일치하지 않습니다: /fonts/test.woff2");
  });
}
