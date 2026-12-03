import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";

// Reuse the redistributable Latin-only TrueType font already shipped by pdfjs
// (including its LICENSE_LIBERATION). No network, Python, or font tooling needed.
const require = createRequire(import.meta.url);
const latinPath = require.resolve("pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf");

function checksum(bytes) {
  let sum = 0;
  for (let offset = 0; offset < bytes.length; offset += 4) {
    let word = 0;
    for (let i = 0; i < 4; i++) word = (word * 256) + (bytes[offset + i] ?? 0);
    sum = (sum + word) >>> 0;
  }
  return sum;
}

// Replace cmap with a format-12 mapping to a single conspicuous Latin outline.
// Every sampled Hangul codepoint has a real glyph in this sentinel face, so
// browser/system fallback cannot hide a missing glyph in the face under test.
export function remapFont(latin, characters, outline = "A") {
  const count = latin.readUInt16BE(4);
  const tables = Array.from({ length: count }, (_, index) => {
    const entry = 12 + index * 16;
    const offset = latin.readUInt32BE(entry + 8);
    const length = latin.readUInt32BE(entry + 12);
    return { tag: latin.toString("ascii", entry, entry + 4),
      bytes: Buffer.from(latin.subarray(offset, offset + length)) };
  });
  const cmap = tables.find((table) => table.tag === "cmap");
  // Liberation's format-4 Unicode subtable supplies the reference outline.
  const code = outline.codePointAt(0);
  let glyph;
  for (let i = 0; i < cmap.bytes.readUInt16BE(2); i++) {
    const offset = cmap.bytes.readUInt32BE(8 + i * 8);
    if (cmap.bytes.readUInt16BE(offset) !== 4) continue;
    const segments = cmap.bytes.readUInt16BE(offset + 6) / 2;
    for (let j = 0; j < segments; j++) {
      const end = cmap.bytes.readUInt16BE(offset + 14 + j * 2);
      const start = cmap.bytes.readUInt16BE(offset + 16 + segments * 2 + j * 2);
      const delta = cmap.bytes.readInt16BE(offset + 16 + segments * 4 + j * 2);
      const rangeOffset = cmap.bytes.readUInt16BE(offset + 16 + segments * 6 + j * 2);
      if (start <= code && code <= end && rangeOffset === 0) glyph = (code + delta) & 0xffff;
    }
  }
  assert.ok(glyph > 0, `Latin fixture must map ${outline} to a real glyph`);
  const points = [...new Set([...characters].map((char) => char.codePointAt(0)))].sort((a, b) => a - b);
  const replacement = Buffer.alloc(28 + points.length * 12);
  replacement.writeUInt16BE(1, 2);
  replacement.writeUInt16BE(3, 4);
  replacement.writeUInt16BE(10, 6);
  replacement.writeUInt32BE(12, 8);
  replacement.writeUInt16BE(12, 12);
  replacement.writeUInt32BE(16 + points.length * 12, 16);
  replacement.writeUInt32BE(points.length, 24);
  points.forEach((point, index) => {
    const offset = 28 + index * 12;
    replacement.writeUInt32BE(point, offset);
    replacement.writeUInt32BE(point, offset + 4);
    replacement.writeUInt32BE(glyph, offset + 8);
  });
  cmap.bytes = replacement;
  const head = tables.find((table) => table.tag === "head");
  head.bytes.writeUInt32BE(0, 8);
  let offset = 12 + count * 16;
  const chunks = [Buffer.from(latin.subarray(0, offset))];
  let headOffset;
  tables.forEach((table, index) => {
    const entry = 12 + index * 16;
    chunks[0].writeUInt32BE(checksum(table.bytes), entry + 4);
    chunks[0].writeUInt32BE(offset, entry + 8);
    chunks[0].writeUInt32BE(table.bytes.length, entry + 12);
    if (table.tag === "head") headOffset = offset;
    const padded = Buffer.alloc(Math.ceil(table.bytes.length / 4) * 4);
    table.bytes.copy(padded);
    chunks.push(padded);
    offset += padded.length;
  });
  const result = Buffer.concat(chunks);
  result.writeUInt32BE((0xb1b0afba - checksum(result)) >>> 0, headOffset + 8);
  return result;
}

// cmap is never transformed in WOFF2. Keep every other (possibly transformed)
// table byte-for-byte and change only the Unicode-to-glyph mapping.
function omitWoff2Character(source, characters, missingCharacter) {
  assert.equal(source.toString("ascii", 0, 4), "wOF2");
  let cursor = 48;
  const readBase128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const byte = source[cursor++];
      value = value * 128 + (byte & 127);
      if (!(byte & 128)) return value;
    }
    throw new Error("Invalid WOFF2 UIntBase128");
  };
  const base128 = (value) => {
    const bytes = [value & 127];
    while ((value = Math.floor(value / 128))) bytes.unshift((value & 127) | 128);
    return Buffer.from(bytes);
  };
  const tables = [];
  for (let i = 0; i < source.readUInt16BE(12); i++) {
    const start = cursor;
    const flags = source[cursor++];
    const tagIndex = flags & 63;
    const tag = tagIndex === 63 ? source.toString("ascii", cursor, cursor += 4) : null;
    const lengthStart = cursor;
    const originalLength = readBase128();
    const transformed = tagIndex === 10 || tagIndex === 11 || tag === "glyf" || tag === "loca"
      ? (flags >> 6) !== 3 : (flags >> 6) !== 0;
    const streamLength = transformed ? readBase128() : originalLength;
    tables.push({ cmap: tagIndex === 0 || tag === "cmap", originalLength, streamLength,
      prefix: source.subarray(start, lengthStart), entry: source.subarray(start, cursor) });
  }
  // The bundled font has no optional metadata/private blocks to relocate.
  assert.equal(source.readUInt32BE(28), 0, "Fixture source must not have WOFF2 metadata");
  assert.equal(source.readUInt32BE(40), 0, "Fixture source must not have WOFF2 private data");
  const stream = brotliDecompressSync(source.subarray(cursor, cursor + source.readUInt32BE(20)));
  let offset = 0;
  for (const table of tables) {
    table.bytes = stream.subarray(offset, offset += table.streamLength);
  }
  assert.equal(offset, stream.length);
  const cmap = tables.find((table) => table.cmap);
  assert.ok(cmap);
  const mappings = new Map();
  // Prefer format 12 (full Unicode) over format 4 (BMP).
  const subtables = [];
  for (let i = 0; i < cmap.bytes.readUInt16BE(2); i++) {
    const entry = 4 + i * 8;
    const platform = cmap.bytes.readUInt16BE(entry);
    const encoding = cmap.bytes.readUInt16BE(entry + 2);
    if (platform !== 0 && !(platform === 3 && [1, 10].includes(encoding))) continue;
    const start = cmap.bytes.readUInt32BE(entry + 4);
    subtables.push({ start, format: cmap.bytes.readUInt16BE(start) });
  }
  const best = subtables.find((table) => table.format === 12) ??
    subtables.find((table) => table.format === 4);
  assert.ok(best, "Fixture source must have a Unicode cmap");
  const bytes = cmap.bytes.subarray(best.start);
  if (best.format === 12) {
    for (let i = 0; i < bytes.readUInt32BE(12); i++) {
      const entry = 16 + i * 12;
      const start = bytes.readUInt32BE(entry);
      const end = bytes.readUInt32BE(entry + 4);
      const glyph = bytes.readUInt32BE(entry + 8);
      for (let point = start; point <= end; point++) mappings.set(point, glyph + point - start);
    }
  } else {
    const count = bytes.readUInt16BE(6) / 2;
    for (let i = 0; i < count; i++) {
      const end = bytes.readUInt16BE(14 + i * 2);
      const start = bytes.readUInt16BE(16 + count * 2 + i * 2);
      const delta = bytes.readInt16BE(16 + count * 4 + i * 2);
      const rangePosition = 16 + count * 6 + i * 2;
      const range = bytes.readUInt16BE(rangePosition);
      for (let point = start; point <= end && point < 0xffff; point++) {
        const glyph = range ? bytes.readUInt16BE(rangePosition + range + (point - start) * 2) : point;
        mappings.set(point, glyph === 0 && range ? 0 : (glyph + delta) & 0xffff);
      }
    }
  }
  for (const character of characters) {
    assert.ok(mappings.get(character.codePointAt(0)) > 0, `Source must contain ${character}`);
  }
  assert.equal([...missingCharacter].length, 1);
  assert.ok(characters.includes(missingCharacter));
  mappings.delete(missingCharacter.codePointAt(0));
  const points = [...mappings].filter(([, glyph]) => glyph > 0).sort(([a], [b]) => a - b);
  const replacement = Buffer.alloc(28 + points.length * 12);
  replacement.writeUInt16BE(1, 2);
  replacement.writeUInt16BE(3, 4);
  replacement.writeUInt16BE(10, 6);
  replacement.writeUInt32BE(12, 8);
  replacement.writeUInt16BE(12, 12);
  replacement.writeUInt32BE(replacement.length - 12, 16);
  replacement.writeUInt32BE(points.length, 24);
  points.forEach(([point, glyph], index) => {
    const entry = 28 + index * 12;
    replacement.writeUInt32BE(point, entry);
    replacement.writeUInt32BE(point, entry + 4);
    replacement.writeUInt32BE(glyph, entry + 8);
  });
  cmap.bytes = replacement;
  cmap.entry = Buffer.concat([cmap.prefix, base128(replacement.length)]);
  const compressed = brotliCompressSync(Buffer.concat(tables.map((table) => table.bytes)));
  const header = Buffer.from(source.subarray(0, 48));
  const directory = Buffer.concat(tables.map((table) => table.entry));
  const padding = Buffer.alloc((4 - (48 + directory.length + compressed.length) % 4) % 4);
  header.writeUInt32BE(48 + directory.length + compressed.length + padding.length, 8);
  header.writeUInt32BE(source.readUInt32BE(16) +
    Math.ceil(replacement.length / 4) * 4 - Math.ceil(cmap.originalLength / 4) * 4, 16);
  header.writeUInt32BE(compressed.length, 20);
  return Buffer.concat([header, directory, compressed, padding]);
}

export function glyphFixtures(characters, partialCharacters = characters, isolatedCharacters = []) {
  const latin = readFileSync(latinPath);
  const sentinel = remapFont(latin, characters);
  const complete = readFileSync(new URL("../../client/public/fonts/Pretendard-Regular.woff2", import.meta.url));
  const missingCharacter = [...partialCharacters][Math.floor([...partialCharacters].length / 2)];
  const partial = omitWoff2Character(complete, partialCharacters, missingCharacter);
  const isolatedMissingCharacter = isolatedCharacters.length
    ? isolatedCharacters[Math.floor(isolatedCharacters.length / 2)]
    : undefined;
  const isolatedPartial = isolatedMissingCharacter
    ? omitWoff2Character(complete, isolatedCharacters, isolatedMissingCharacter)
    : undefined;
  const directory = new URL("../../generated-artifacts/font-glyph-fixtures/", import.meta.url);
  mkdirSync(directory, { recursive: true });
  writeFileSync(new URL("latin-only.ttf", directory), latin);
  writeFileSync(new URL("hangul-sentinel.ttf", directory), sentinel);
  writeFileSync(new URL("hangul-complete.woff2", directory), complete);
  writeFileSync(new URL("hangul-one-missing.woff2", directory), partial);
  if (isolatedPartial) {
    writeFileSync(new URL("hangul-compatibility-one-missing.woff2", directory), isolatedPartial);
  }
  return {
    latin, sentinel, complete, partial, missingCharacter,
    isolatedPartial, isolatedMissingCharacter,
  };
}
