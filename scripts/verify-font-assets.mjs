import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const projectRoot = process.cwd();
const publicRoot = path.join(projectRoot, "client", "public");
const distPublicRoot = path.join(projectRoot, "dist", "public");
const referenceFiles = [
  path.join(projectRoot, "client", "src", "index.css"),
  path.join(projectRoot, "client", "public", "product-intro.html"),
];

function fail(message) {
  throw new Error(`[font-assets] ${message}`);
}

async function assertRegularFile(filePath, label) {
  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch {
    fail(`${label} 파일이 없습니다: ${path.relative(projectRoot, filePath)}`);
  }
  if (!fileStat.isFile()) {
    fail(`${label} 경로가 일반 파일이 아닙니다: ${path.relative(projectRoot, filePath)}`);
  }
}

function assertValidWoff2(contents, filePath) {
  const relativePath = path.relative(projectRoot, filePath);
  if (contents.length < 48) {
    fail(`WOFF2 헤더가 너무 짧습니다: ${relativePath}`);
  }
  if (contents.toString("ascii", 0, 4) !== "wOF2") {
    fail(`WOFF2 시그니처가 올바르지 않습니다: ${relativePath}`);
  }

  const declaredLength = contents.readUInt32BE(8);
  const numTables = contents.readUInt16BE(12);
  const reserved = contents.readUInt16BE(14);
  const totalSfntSize = contents.readUInt32BE(16);
  const totalCompressedSize = contents.readUInt32BE(20);

  if (declaredLength !== contents.length) {
    fail(`WOFF2 선언 크기(${declaredLength})와 실제 크기(${contents.length})가 다릅니다: ${relativePath}`);
  }
  if (numTables === 0 || totalSfntSize === 0 || totalCompressedSize === 0) {
    fail(`WOFF2 필수 헤더 값이 비어 있습니다: ${relativePath}`);
  }
  if (reserved !== 0) {
    fail(`WOFF2 reserved 헤더 값이 0이 아닙니다: ${relativePath}`);
  }
  if (totalCompressedSize > contents.length - 48) {
    fail(`WOFF2 압축 데이터 크기가 파일 범위를 벗어납니다: ${relativePath}`);
  }
}

async function collectFontReferences() {
  const references = new Set();
  const fontUrlPattern = /(?:url\(\s*['"]?|["'])(\/fonts\/[^'")\s?#]+)(?:[?#][^'")\s]*)?/g;

  for (const referenceFile of referenceFiles) {
    const source = await readFile(referenceFile, "utf8");
    for (const match of source.matchAll(fontUrlPattern)) {
      references.add(decodeURIComponent(match[1]));
    }
  }

  if (references.size === 0) {
    fail("검사 대상 파일에서 /fonts 참조를 찾지 못했습니다.");
  }
  return [...references].sort();
}

function resolveUnder(root, urlPath) {
  const resolved = path.resolve(root, `.${urlPath}`);
  const relative = path.relative(root, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    fail(`허용되지 않은 폰트 경로입니다: ${urlPath}`);
  }
  return resolved;
}

async function verifySourceAssets(references) {
  const sourceAssets = new Map();
  for (const reference of references) {
    if (path.extname(reference).toLowerCase() !== ".woff2") {
      fail(`/fonts 참조는 WOFF2 파일이어야 합니다: ${reference}`);
    }
    const sourcePath = resolveUnder(publicRoot, reference);
    await assertRegularFile(sourcePath, "원본 폰트");
    const contents = await readFile(sourcePath);
    assertValidWoff2(contents, sourcePath);
    sourceAssets.set(reference, contents);
  }
  return sourceAssets;
}

async function verifyBuiltAssets(sourceAssets) {
  for (const [reference, sourceContents] of sourceAssets) {
    const builtPath = resolveUnder(distPublicRoot, reference);
    await assertRegularFile(builtPath, "빌드 폰트");
    const builtContents = await readFile(builtPath);
    assertValidWoff2(builtContents, builtPath);
    if (!sourceContents.equals(builtContents)) {
      fail(`빌드 폰트가 원본과 일치하지 않습니다: ${reference}`);
    }
  }
}

const mode = process.argv[2] ?? "all";
if (!["source", "dist", "all"].includes(mode)) {
  fail(`알 수 없는 검사 모드입니다: ${mode}`);
}

const references = await collectFontReferences();
const sourceAssets = await verifySourceAssets(references);
if (mode === "dist" || mode === "all") {
  await verifyBuiltAssets(sourceAssets);
}

console.log(
  `[font-assets] ${references.length}개 폰트 참조 검증 완료 (${mode === "source" ? "원본" : "원본 + 빌드 산출물"})`,
);