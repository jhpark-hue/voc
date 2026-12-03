import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "@playwright/test";

const mixedSentence =
  "\u1100\u1161각,\u1100\u1161\u11a8 한글 A²T! 공백과 구두점: 민원 상담 내용의 줄바꿈을 확인합니다. 좁은 화면에서도 문장이 자연스럽게 이어지는지 확인하세요.";
const normalizedSentence = mixedSentence.normalize("NFC");
const testedWeights = [400, 500, 600, 700];
const sampleGraphemes = [...new Intl.Segmenter("ko", { granularity: "grapheme" })
  .segment(mixedSentence)].map(({ segment }) => segment);

assert.equal(mixedSentence.normalize("NFC"), normalizedSentence);
assert.ok(sampleGraphemes.some((cluster) => [...cluster].length === 2 &&
  cluster !== cluster.normalize("NFC")), "Sentence must contain a decomposed LV syllable");
assert.ok(sampleGraphemes.some((cluster) => [...cluster].length === 3 &&
  cluster !== cluster.normalize("NFC")), "Sentence must contain a decomposed LVT syllable");
assert.ok(sampleGraphemes.some((cluster) => cluster === cluster.normalize("NFC") &&
  /\p{Script=Hangul}/u.test(cluster)), "Sentence must retain composed Hangul");
assert.ok(mixedSentence.includes(" ") && mixedSentence.includes(",") &&
  mixedSentence.includes(":") && mixedSentence.includes("!") && mixedSentence.includes("A²T"),
"Sentence must retain spaces, punctuation, superscript and Latin text");

function sourceFaces(relativePath) {
  const source = readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");
  const faces = [...source.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(([, block]) => {
    const family = block.match(/font-family:\s*['"]([^'"]+)['"]/)[1];
    const weight = block.match(/font-weight:\s*([^;]+);/)[1].trim();
    const url = block.match(/src:\s*url\(['"]?(\/fonts\/[^'")]+)['"]?\)/)[1];
    const range = weight.split(/\s+/).map(Number);
    const weights = testedWeights.filter((value) =>
      range.length === 1 ? value === range[0] : value >= range[0] && value <= range[1]);
    return { family, weights, url };
  }).filter((face) => face.weights.length > 0);
  assert.ok(faces.length > 0, `No usable @font-face declarations in ${relativePath}`);
  return faces;
}

const screens = [
  { name: "app", path: "/login", source: "client/src/index.css" },
  { name: "public intro", path: "/product-intro.html", source: "client/public/product-intro.html" },
].map((screen) => ({ ...screen, faces: sourceFaces(screen.source) }));

function compareLayouts(reference, candidate) {
  const differences = [];
  const close = (left, right) => Math.abs(left - right) <= 0.75;
  if (!close(reference.advanceWidth, candidate.advanceWidth)) {
    differences.push(`sentence width ${reference.advanceWidth} vs ${candidate.advanceWidth}`);
  }
  if (!close(reference.blockHeight, candidate.blockHeight)) {
    differences.push(`block height ${reference.blockHeight} vs ${candidate.blockHeight}`);
  }
  if (reference.lineIndexes.length !== candidate.lineIndexes.length ||
      reference.lineIndexes.some((line, index) => line !== candidate.lineIndexes[index])) {
    differences.push("grapheme line breaks differ");
  }
  if (reference.lineWidths.length !== candidate.lineWidths.length ||
      reference.lineWidths.some((width, index) =>
        !close(width, candidate.lineWidths[index] ?? Number.NaN))) {
    differences.push("wrapped line widths differ");
  }
  if (reference.positions.length !== candidate.positions.length ||
      reference.positions.some((position, index) =>
        !close(position, candidate.positions[index] ?? Number.NaN))) {
    differences.push("grapheme positions differ");
  }
  if (reference.graphemeWidths.length !== candidate.graphemeWidths.length ||
      reference.graphemeWidths.some((width, index) =>
        !close(width, candidate.graphemeWidths[index] ?? Number.NaN))) {
    differences.push("grapheme widths differ");
  }
  if (reference.overlaps.length > 0 || candidate.overlaps.length > 0) {
    differences.push(`overlapping graphemes: ${candidate.overlaps.join(", ") || "none"}`);
  }
  return differences;
}

test("mixed NFC/NFD DOM sentences keep identical narrow-screen layout in self-hosted fonts",
  async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    for (const screen of screens) {
      const navigation = await page.goto(screen.path, { waitUntil: "domcontentloaded" });
      assert.equal(navigation.status(), 200, `${screen.name}: page response`);

      const actualFaces = screen.faces.flatMap((face) => face.weights.map((weight) => ({
        ...face, weight,
      })));
      const results = await page.evaluate(async ({ faces, mixed, normalized }) => {
        const segmenter = new Intl.Segmenter("ko", { granularity: "grapheme" });
        const root = document.createElement("div");
        root.dataset.fontLayoutRegression = "isolated";
        Object.assign(root.style, {
          position: "fixed",
          left: "0",
          top: "0",
          zIndex: "-1",
          visibility: "hidden",
          width: "min(288px, calc(100vw - 32px))",
          contain: "layout style paint",
          pointerEvents: "none",
        });
        document.body.append(root);

        function makeParagraph(value, family, weight, letterSpacing = "normal") {
          const paragraph = document.createElement("p");
          paragraph.textContent = value;
          Object.assign(paragraph.style, {
            display: "block",
            width: "100%",
            margin: "0",
            padding: "0",
            fontFamily: `"${family}"`,
            fontSize: "18px",
            fontWeight: String(weight),
            fontStyle: "normal",
            fontKerning: "normal",
            fontVariantLigatures: "normal",
            lineHeight: "1.45",
            letterSpacing,
            wordSpacing: "0",
            whiteSpace: "normal",
            wordBreak: "normal",
            overflowWrap: "normal",
            hyphens: "none",
          });
          root.append(paragraph);
          return paragraph;
        }

        function measure(paragraph, value) {
          const node = paragraph.firstChild;
          const graphemes = [...segmenter.segment(value)];
          const rects = graphemes.map(({ index, segment }) => {
            const range = document.createRange();
            range.setStart(node, index);
            range.setEnd(node, index + segment.length);
            const rect = range.getBoundingClientRect();
            if (!rect.height) throw new Error(`No DOM geometry for grapheme: ${segment}`);
            return { left: rect.left, right: rect.right, top: rect.top, width: rect.width };
          });
          const lineTops = [];
          for (const rect of rects) {
            if (!lineTops.some((top) => Math.abs(top - rect.top) <= 0.75)) {
              lineTops.push(rect.top);
            }
          }
          lineTops.sort((left, right) => left - right);
          const lineIndexes = rects.map((rect) => lineTops.findIndex((top) =>
            Math.abs(top - rect.top) <= 0.75));
          const lineWidths = lineTops.map((top) => {
            const onLine = rects.filter((rect) => Math.abs(rect.top - top) <= 0.75);
            return Math.max(...onLine.map((rect) => rect.right)) -
              Math.min(...onLine.map((rect) => rect.left));
          });
          const lineStarts = lineTops.map((top) => Math.min(...rects
            .filter((rect) => Math.abs(rect.top - top) <= 0.75)
            .map((rect) => rect.left)));
          const overlaps = [];
          for (let index = 1; index < rects.length; index++) {
            if (lineIndexes[index] === lineIndexes[index - 1] &&
                rects[index].left < rects[index - 1].right - 1) {
              overlaps.push(`${index - 1}:${index}`);
            }
          }
          return {
            advanceWidth: rects.reduce((total, rect) => total + rect.width, 0),
            blockHeight: paragraph.getBoundingClientRect().height,
            lineIndexes,
            lineWidths,
            positions: rects.map((rect, index) => rect.left - lineStarts[lineIndexes[index]]),
            graphemeWidths: rects.map((rect) => rect.width),
            overlaps,
          };
        }

        try {
          if (window.innerWidth !== 320) {
            throw new Error(`Expected narrow viewport width 320, got ${window.innerWidth}`);
          }
          const output = [];
          for (const { family, url, weight } of faces) {
            const font = `${weight} 18px "${family}"`;
            const loaded = await document.fonts.load(font, mixed);
            if (!loaded.some((face) => face.status === "loaded") ||
                !document.fonts.check(font, mixed)) {
              throw new Error(`Self-hosted font did not load: ${family} ${weight} ${url}`);
            }

            const nfd = makeParagraph(mixed, family, weight);
            const nfc = makeParagraph(normalized, family, weight);
            output.push({
              family, url, weight,
              nfd: measure(nfd, mixed),
              nfc: measure(nfc, normalized),
              width: root.getBoundingClientRect().width,
            });

            if (output.length === 1) {
              const spacingControl = makeParagraph(mixed, family, weight, "2px");
              const overlapControl = makeParagraph(mixed, family, weight, "-8px");
              output[0].spacingControl = measure(spacingControl, mixed);
              output[0].overlapControl = measure(overlapControl, mixed);
              spacingControl.remove();
              overlapControl.remove();
            }
            nfd.remove();
            nfc.remove();
          }
          return output;
        } finally {
          root.remove();
        }
      }, { faces: actualFaces, mixed: mixedSentence, normalized: normalizedSentence });

      assert.equal(results.length, actualFaces.length, `${screen.name}: all font weights tested`);
      for (const result of results) {
        const label = `${screen.name}: ${result.family} ${result.weight} (${result.url})`;
        assert.ok(result.width <= 288 && result.width > 0, `${label}: narrow isolated width`);
        assert.ok(new Set(result.nfd.lineIndexes).size > 1,
          `${label}: sentence must wrap on the narrow viewport`);
        assert.deepEqual(compareLayouts(result.nfd, result.nfc), [], `${label}: NFC/NFD layout`);
      }

      const control = results[0];
      const spacingDifferences = compareLayouts(control.nfc, control.spacingControl);
      assert.ok(spacingDifferences.length > 0,
        `${screen.name}: checker missed the injected sentence-layout mismatch`);
      assert.ok(spacingDifferences.some((difference) =>
        difference.includes("width") || difference.includes("line breaks")),
      `${screen.name}: injected letter spacing must change width or wrapping`);
      assert.ok(control.overlapControl.overlaps.length > 0,
        `${screen.name}: checker fixture must detect deliberately overlapping graphemes`);
      assert.ok(compareLayouts(control.nfc, control.overlapControl)
        .some((difference) => difference.includes("overlapping graphemes")),
      `${screen.name}: checker missed the injected grapheme overlap`);
    }
  });
