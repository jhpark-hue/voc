import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "@playwright/test";
import { glyphFixtures, remapFont } from "../lib/font-glyph-fixtures.mjs";
import { hangulSample, hangulGraphemes, omittedGrapheme } from "../lib/font-hangul-samples.mjs";

const compatibilityJamo = Array.from(
  { length: 0x3164 - 0x3131 + 1 },
  (_, offset) => String.fromCodePoint(0x3131 + offset),
);
const sample = `${hangulSample} ${hangulSample.normalize("NFD")} ${compatibilityJamo.join("")} A²T 0123456789`;
// Sentinel covers both composed syllables and raw jamo. Fallback shaping can
// choose either representation; never split a grapheme before rendering.
const composedCharacters = [...new Set(hangulSample.match(/[가-힣]/gu))].join("");
const fixtures = glyphFixtures(
  [...hangulGraphemes, ...compatibilityJamo].join(""),
  composedCharacters,
  compatibilityJamo,
);
const completeHangul = remapFont(fixtures.latin, composedCharacters, "B");
const missingHangul = remapFont(fixtures.latin, composedCharacters.replace(omittedGrapheme, ""), "B");
const fontLoadTimeoutMs = 10_000;

// Playwright route.abort cannot deliver headers/a partial body first. Use a
// real loopback transport for that case, not a fulfilled corrupt response.
async function interruptedFont(bytes) {
  const sockets = new Set();
  const timers = new Set();
  const transfers = [];
  const server = createServer((request, response) => {
    const transfer = { sent: 0, interrupted: false };
    transfers.push(transfer);
    response.writeHead(200, {
      "Content-Type": "font/woff2",
      "Content-Length": bytes.length,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      "Connection": "close",
    });
    response.flushHeaders();
    const prefix = bytes.subarray(0, 4096);
    response.write(prefix, () => {
      transfer.sent = prefix.length;
      // Give the browser time to receive the headers and initial bytes before
      // resetting the socket. Never send end(), which would complete the body.
      const timer = setTimeout(() => {
        timers.delete(timer);
        transfer.interrupted = true;
        response.destroy();
      }, 150);
      timers.add(timer);
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}/interrupted.woff2`,
    transfers,
    async close() {
      for (const timer of timers) clearTimeout(timer);
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

// Derive the contract from both source files, so newly added faces are tested
// and missing compiled CSS cannot silently turn this into an empty passing test.
function sourceFaces(relativePath) {
  const source = readFileSync(new URL(`../../${relativePath}`, import.meta.url), "utf8");
  const faces = [...source.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(([, block]) => {
    const family = block.match(/font-family:\s*['"]([^'"]+)['"]/)[1];
    const weight = block.match(/font-weight:\s*([^;]+);/)[1].trim();
    const url = block.match(/src:\s*url\(['"]?(\/fonts\/[^'")]+)['"]?\)/)[1];
    const range = weight.split(/\s+/).map(Number);
    const weights = range.length === 1 ? range :
      [...new Set([range[0], 400, 500, 600, 700, range[1]])]
        .filter((value) => value >= range[0] && value <= range[1]);
    assert.ok(weights.length > 0, `Invalid weight: ${weight}`);
    return { family, weights, url };
  });
  assert.ok(faces.length > 0, `No @font-face declarations in ${relativePath}`);
  return faces;
}

const screens = [
  { name: "app", path: "/login", source: "client/src/index.css" },
  { name: "public intro", path: "/product-intro.html", source: "client/public/product-intro.html" },
].map((screen) => ({ ...screen, faces: sourceFaces(screen.source) }));

test("Hangul samples retain grapheme boundaries and cover all modern jamo", () => {
  const points = new Set([...hangulSample.normalize("NFD")].map((char) => char.codePointAt(0)));
  for (const [start, count] of [[0x1100, 19], [0x1161, 21], [0x11a8, 27]]) {
    for (let offset = 0; offset < count; offset++) {
      assert.ok(points.has(start + offset), `Unsampled modern jamo U+${(start + offset).toString(16)}`);
    }
  }
  const composed = hangulGraphemes.filter((cluster) => cluster === cluster.normalize("NFC"));
  const decomposed = hangulGraphemes.filter((cluster) => cluster !== cluster.normalize("NFC"));
  assert.ok(decomposed.some((cluster) => [...cluster].length === 2), "Missing LV cluster");
  assert.ok(decomposed.some((cluster) => [...cluster].length === 3), "Missing LVT cluster");
  assert.ok(decomposed.every((cluster) => [...cluster].length > 1),
    "NFD probes must be valid syllable graphemes, not isolated modern jamo");
  assert.deepEqual(decomposed, composed.map((cluster) => cluster.normalize("NFD")));
  assert.ok(decomposed.includes(omittedGrapheme.normalize("NFD")));
});

test("Compatibility jamo are isolated probes, not NFD syllable graphemes", () => {
  assert.equal(compatibilityJamo.length, 0x3164 - 0x3131 + 1);
  assert.equal(compatibilityJamo[0].codePointAt(0), 0x3131);
  assert.equal(compatibilityJamo.at(-1).codePointAt(0), 0x3164);
  assert.ok(compatibilityJamo.every((character) =>
    character.normalize("NFD") === character && !hangulGraphemes.includes(character)));
});

test.beforeEach(async ({ page }) => {
  // Routing disables the HTTP cache in every engine. Firefox can revalidate the
  // shared variable font across aliases with 304, hiding the fresh 200/MIME
  // contract we want to verify. Fault routes registered by tests take priority.
  await page.route("**/fonts/**", (route) => route.continue());
});

async function verifyFonts(page, screen, graphemes = hangulGraphemes, inspectGlyphs = () => {}) {
  const responses = [];
  const failedRequests = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "font") responses.push(response);
  });
  page.on("requestfailed", (request) => {
    if (request.resourceType() === "font") failedRequests.push(request.url());
  });

  // The load event can itself wait for a stalled font. Let the font verifier,
  // rather than navigation or the whole Playwright test, own that deadline.
  const navigation = await page.goto(screen.path, { waitUntil: "domcontentloaded" });
  assert.equal(navigation.status(), 200, `${screen.name}: page response`);
  await page.waitForFunction(() => document.fonts.size > 0);
  if (screen.name === "app") {
    // Exercise the actual app, not an empty HTML/CSS-only fixture.
    await page.locator('#root input[type="password"]').waitFor();
  }

  const results = await page.evaluate(async ({ faces, sample, graphemes, sentinel, latin, fontLoadTimeoutMs }) => {
    const sentinelFamily = "__HangulGlyphSentinel";
    const sentinelFace = new FontFace(sentinelFamily, `url(data:font/ttf;base64,${sentinel})`);
    await sentinelFace.load();
    document.fonts.add(sentinelFace);
    const referenceFamily = "__LatinGlyphReference";
    const referenceFace = new FontFace(referenceFamily, `url(data:font/ttf;base64,${latin})`);
    await referenceFace.load();
    document.fonts.add(referenceFace);
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 96;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const render = (character, font) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.font = font;
      context.fillText(character, 8, 72);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const results = [];
    for (const { family, weights, url } of faces) {
      for (const weight of weights) {
        const descriptor = `${weight} 20px "${family}"`;
        let timer;
        try {
          const loaded = await Promise.race([
            document.fonts.load(descriptor, sample),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error("Font load timed out")), fontLoadTimeoutMs);
            }),
          ]);
          results.push({
            url, descriptor,
            count: loaded.length,
            loaded: loaded.every((face) => face.status === "loaded" &&
              face.family.replace(/^['"]|['"]$/g, "") === family),
            checked: document.fonts.check(descriptor, sample),
            // Whole graphemes preserve Hangul shaping, unlike per-codepoint
            // rendering. Per-cluster pixels still expose one missing syllable.
            fallbackCharacters: graphemes.filter((character) => {
              const fallback = render(character, `${weight} 48px "${sentinelFamily}"`);
              if (!fallback.some((value) => value !== 0)) {
                throw new Error(`Sentinel rendered no pixels for ${character}`);
              }
              const reference = render("A", `${weight} 48px "${referenceFamily}"`);
              // Cross-script shaping may round antialiasing pixels differently.
              // Mapping sanity allows 2% ink difference; fallback stays exact.
              const referenceInk = reference.reduce((sum, value) => sum + value, 0);
              const difference = fallback.reduce((sum, value, index) =>
                sum + Math.abs(value - reference[index]), 0);
              if (referenceInk === 0 || difference > referenceInk * 0.02) {
                throw new Error(`Sentinel mapping failed for ${character}`);
              }
              const actual = render(character, `${weight} 48px "${family}", "${sentinelFamily}"`);
              return actual.every((value, index) => value === fallback[index]);
            }),
            normalizationMismatches: graphemes.filter((character) => {
              if (character === character.normalize("NFC")) return false;
              const font = `${weight} 48px "${family}", "${sentinelFamily}"`;
              const nfd = render(character, font);
              const nfc = render(character.normalize("NFC"), font);
              return !nfd.every((value, index) => value === nfc[index]);
            }),
          });
        } catch (error) {
          results.push({ url, descriptor, error: String(error) });
          // One stalled URL may serve many aliases and weights. Report the
          // first deadline instead of spending another deadline on each one.
          if (error.message === "Font load timed out") return results;
        } finally {
          clearTimeout(timer);
        }
      }
    }
    return results;
  }, {
    faces: screen.faces, sample, graphemes, fontLoadTimeoutMs,
    sentinel: fixtures.sentinel.toString("base64"), latin: fixtures.latin.toString("base64"),
  });

  // Check decoding before HTTP status: a 200 HTML fallback or corrupt WOFF2
  // must fail here even though the page remains readable in a system font.
  for (const result of results) {
    const label = `${screen.name}: ${result.url} (${result.descriptor})`;
    assert.equal(result.error, undefined, `${label}: ${result.error}`);
    assert.ok(result.count > 0, `${label}: no matching FontFace (system fallback)`);
    assert.equal(result.loaded, true, `${label}: FontFace not loaded`);
    assert.equal(result.checked, true, `${label}: document.fonts.check failed`);
  }
  assert.deepEqual(failedRequests, [], `${screen.name}: font network failures`);
  for (const url of new Set(screen.faces.map((face) => face.url))) {
    const matching = responses.filter((response) => new URL(response.url()).pathname === url);
    assert.ok(matching.length > 0, `${screen.name}: no browser font request for ${url}`);
    for (const response of matching) {
      assert.equal(response.status(), 200, `${screen.name}: ${url} HTTP status`);
      assert.match(response.headers()["content-type"] ?? "", /font\/woff2/i,
        `${screen.name}: ${url} MIME type`);
      assert.equal(await response.finished(), null, `${screen.name}: ${url} incomplete response`);
    }
  }
  inspectGlyphs(results);
  for (const result of results) {
    assert.deepEqual(result.fallbackCharacters, [],
      `${screen.name}: ${result.url} (${result.descriptor}): missing Hangul glyphs / font fallback: ${result.fallbackCharacters?.join("")}`);
    assert.deepEqual(result.normalizationMismatches, [],
      `${screen.name}: ${result.url} (${result.descriptor}): NFC/NFD rendering differs: ${result.normalizationMismatches?.join("")}`);
  }
}

for (const screen of screens) {
  test(`${screen.name}: all self-hosted faces decode, load and render Hangul`, async ({ page }) => {
    await verifyFonts(page, screen);
  });

  test(`${screen.name}: verifier accepts complete Hangul fixture`, async ({ page }) => {
    let intercepted = 0;
    await page.route("**/fonts/**", async (route) => {
      intercepted++;
      await route.fulfill({ status: 200, contentType: "font/woff2", body: fixtures.complete });
    });
    await verifyFonts(page, screen);
    assert.ok(intercepted > 0, "Complete Hangul fixture was not injected");
  });

  for (const url of new Set(screen.faces.map((face) => face.url))) {
    test(`${screen.name}: verifier rejects stalled-font ${url} within font deadline`, async ({ page }) => {
      const pattern = `**${url}`;
      const held = [];
      const responses = [];
      const failures = [];
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      const onResponse = (response) => {
        if (new URL(response.url()).pathname === url) responses.push(response);
      };
      const onFailure = (request) => {
        if (new URL(request.url()).pathname === url) failures.push(request);
      };
      const holdFont = (route) => {
        const request = route.request();
        assert.equal(new URL(request.url()).pathname, url);
        assert.equal(request.resourceType(), "font");
        // No response, failure or automatic release until verification finishes.
        // Keep each handler promise so teardown waits for every explicit abort.
        const pending = gate.then(() => route.abort("aborted"));
        held.push({ request, pending });
        return pending;
      };
      page.on("response", onResponse);
      page.on("requestfailed", onFailure);
      await page.route(pattern, holdFont);
      try {
        const started = performance.now();
        await assert.rejects(() => verifyFonts(page, screen), (error) => {
          // A navigation/evaluate/whole-test TimeoutError must never satisfy
          // this negative test, nor may system-font fallback pass verification.
          assert.ok(error instanceof assert.AssertionError, String(error));
          assert.ok(error.message.includes(`${screen.name}: ${url} (`), error.message);
          assert.match(error.message, /Error: Font load timed out/);
          return true;
        });
        const elapsed = performance.now() - started;
        assert.ok(elapsed >= fontLoadTimeoutMs, `Font deadline fired early: ${elapsed}ms`);
        assert.ok(elapsed < fontLoadTimeoutMs + 15_000,
          `Verifier did not fail promptly at the font deadline: ${elapsed}ms`);
        assert.ok(held.length > 0, `No font request was stalled: ${url}`);
        assert.equal(responses.length, 0, `Stalled font received a response: ${url}`);
        assert.equal(failures.length, 0, `Stalled font failed before cleanup: ${url}`);
        const families = screen.faces.filter((face) => face.url === url).map((face) => face.family);
        const statuses = await page.evaluate((families) => [...document.fonts]
          .filter((face) => face.status === "loading" &&
            families.includes(face.family.replace(/^['"]|['"]$/g, "")))
          .map((face) => face.status), families);
        assert.ok(statuses.length > 0, `No FontFace still loading at the deadline: ${url}`);
      } finally {
        release();
        try {
          await Promise.all(held.map(({ pending }) => pending));
        } finally {
          await page.unroute(pattern, holdFont);
          page.off("response", onResponse);
          page.off("requestfailed", onFailure);
        }
      }
    });

    test(`${screen.name}: verifier reports only one missing Hangul character ${url}`, async ({ page }) => {
      const intercepted = new Set();
      await page.route("**/fonts/**", async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        intercepted.add(pathname);
        await route.fulfill({
          status: 200, contentType: "font/woff2",
          body: pathname === url ? fixtures.partial : fixtures.complete,
        });
      });
      let inspected = false;
      await assert.rejects(() => verifyFonts(page, screen, [...composedCharacters], (results) => {
        // Inspect every face/weight, not just the first failing assertion.
        const expectedCount = screen.faces.reduce((sum, face) => sum + face.weights.length, 0);
        assert.equal(results.length, expectedCount);
        for (const result of results) {
          assert.deepEqual(result.fallbackCharacters,
            result.url === url ? [fixtures.missingCharacter] : [],
            `${result.descriptor}: all retained Hangul glyphs must still render`);
        }
        inspected = true;
      }), (error) => {
        assert.ok(inspected, `Decode, transport and per-character checks must finish before rejection: ${error.stack}`);
        assert.ok(error instanceof assert.AssertionError);
        assert.ok(error.message.includes(url), error.message);
        assert.match(error.message, /missing Hangul glyphs \/ font fallback/);
        assert.deepEqual(error.actual, [fixtures.missingCharacter]);
        assert.deepEqual(error.expected, []);
        return true;
      });
      assert.ok(intercepted.has(url), `Partial Hangul fixture was not injected: ${url}`);
      for (const face of screen.faces) {
        assert.ok(intercepted.has(face.url), `Companion font was not injected: ${face.url}`);
      }
    });

    test(`${screen.name}: composed-only cmap renders intact NFD graphemes ${url}`, async ({ page }) => {
      let intercepted = 0;
      await page.route(`**${url}`, async (route) => {
        intercepted++;
        // No jamo cmap entries or Hangul GSUB: browser canonical composition
        // alone must make NFC and unmodified NFD render the same B outline.
        await route.fulfill({ status: 200, contentType: "font/woff2", body: completeHangul });
      });
      await verifyFonts(page, screen);
      assert.ok(intercepted > 0, `Complete Hangul fixture was not injected: ${url}`);
    });

    test(`${screen.name}: complete font renders isolated compatibility jamo ${url}`, async ({ page }) => {
      let intercepted = 0;
      await page.route(`**${url}`, async (route) => {
        intercepted++;
        await route.fulfill({ status: 200, contentType: "font/woff2", body: fixtures.complete });
      });
      await verifyFonts(page, screen, compatibilityJamo);
      assert.ok(intercepted > 0, `Complete compatibility jamo fixture was not injected: ${url}`);
    });

    test(`${screen.name}: isolated compatibility-jamo probe detects exactly one missing mapping ${url}`, async ({ page }) => {
      const intercepted = new Set();
      await page.route("**/fonts/**", async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        intercepted.add(pathname);
        await route.fulfill({
          status: 200, contentType: "font/woff2",
          body: pathname === url ? fixtures.isolatedPartial : fixtures.complete,
        });
      });
      let inspected = false;
      await assert.rejects(() => verifyFonts(page, screen, compatibilityJamo, (results) => {
        const expectedCount = screen.faces.reduce((sum, face) => sum + face.weights.length, 0);
        assert.equal(results.length, expectedCount);
        for (const result of results) {
          assert.deepEqual(result.fallbackCharacters,
            result.url === url ? [fixtures.isolatedMissingCharacter] : [],
            `${result.descriptor}: only the removed compatibility jamo may fall back`);
        }
        inspected = true;
      }), (error) => {
        assert.ok(inspected, `Per-character checks must finish before rejection: ${error.stack}`);
        assert.ok(error instanceof assert.AssertionError);
        assert.ok(error.message.includes(url), error.message);
        assert.match(error.message, /missing Hangul glyphs \/ font fallback/);
        assert.deepEqual(error.actual, [fixtures.isolatedMissingCharacter]);
        assert.deepEqual(error.expected, []);
        return true;
      });
      assert.ok(fixtures.isolatedPartial, "Missing compatibility-jamo fixture was not generated");
      assert.ok(intercepted.has(url), `Missing compatibility-jamo fixture was not injected: ${url}`);
      for (const face of screen.faces) {
        assert.ok(intercepted.has(face.url), `Companion font was not injected: ${face.url}`);
      }
    });

    test(`${screen.name}: NFD-only probe detects one missing composed glyph ${url}`, async ({ page }) => {
      let intercepted = 0;
      await page.route(`**${url}`, async (route) => {
        intercepted++;
        await route.fulfill({ status: 200, contentType: "font/woff2", body: missingHangul });
      });
      // No NFC probes: a regression that only scans 가-힣 must fail this test.
      const nfd = hangulGraphemes.filter((cluster) => cluster !== cluster.normalize("NFC"));
      await assert.rejects(() => verifyFonts(page, screen, nfd), (error) => {
        assert.ok(error instanceof assert.AssertionError);
        assert.ok(error.message.includes(url), error.message);
        assert.match(error.message, /missing Hangul glyphs \/ font fallback/);
        assert.deepEqual(error.actual, [omittedGrapheme.normalize("NFD")]);
        return true;
      });
      assert.ok(intercepted > 0, `Missing NFD fixture was not injected: ${url}`);
    });

    for (const form of ["NFC", "NFD"]) {
      test(`${screen.name}: verifier rejects decodable Latin-only ${form} ${url}`, async ({ page }) => {
        let intercepted = 0;
        await page.route(`**${url}`, async (route) => {
          intercepted++;
          // Valid SFNT without Hangul: only the glyph check should reject it.
          await route.fulfill({ status: 200, contentType: "font/woff2", body: fixtures.latin });
        });
        const probes = hangulGraphemes.filter((cluster) =>
          cluster === cluster.normalize("NFC") ? form === "NFC" : form === "NFD");
        await assert.rejects(() => verifyFonts(page, screen, probes), (error) => {
          assert.ok(error instanceof assert.AssertionError);
          assert.ok(error.message.includes(url), error.message);
          assert.match(error.message, /missing Hangul glyphs \/ font fallback/);
          assert.deepEqual(error.actual, probes);
          return true;
        });
        assert.ok(intercepted > 0, `Latin-only fixture was not injected: ${url}`);
      });
    }

    test(`${screen.name}: verifier rejects connection-aborted ${url}`, async ({ page }) => {
      let intercepted = 0;
      const failed = [];
      const responded = [];
      // Install before navigation in a fresh context; no loaded font or cached
      // response may substitute for the request whose connection we abort.
      page.on("requestfailed", (request) => {
        if (new URL(request.url()).pathname === url) failed.push(request);
      });
      page.on("response", (response) => {
        if (new URL(response.url()).pathname === url) responded.push(response);
      });
      await page.route(`**${url}`, async (route) => {
        assert.equal(new URL(route.request().url()).pathname, url);
        assert.equal(route.request().resourceType(), "font");
        intercepted++;
        // Unlike a 404, this produces a transport failure without an HTTP response.
        await route.abort("connectionreset");
      });
      await assert.rejects(() => verifyFonts(page, screen), (error) => {
        assert.ok(error instanceof assert.AssertionError);
        assert.ok(error.message.includes(url), error.message);
        assert.match(error.message, /NetworkError|no matching FontFace|not loaded|check failed|font network failures/);
        return true;
      });
      assert.ok(intercepted > 0, `Connection abort was not injected: ${url}`);
      assert.ok(failed.length > 0, `No failed font request observed: ${url}`);
      for (const request of failed) {
        assert.equal(request.resourceType(), "font");
        assert.ok(request.failure()?.errorText, `Missing transport failure: ${url}`);
      }
      assert.equal(responded.length, 0, `Aborted request returned an HTTP response: ${url}`);
    });

    test(`${screen.name}: verifier rejects interrupted-download ${url}`, async ({ page }) => {
      const bytes = readFileSync(new URL(`../../client/public${url}`, import.meta.url));
      assert.ok(bytes.length > 4096, `Font must exceed the partial body: ${url}`);
      const transport = await interruptedFont(bytes);
      let intercepted = 0;
      const responses = [];
      const failed = [];
      page.on("response", (response) => {
        if (response.url() === transport.url) responses.push(response);
      });
      page.on("requestfailed", (request) => {
        if (request.url() === transport.url) failed.push(request);
      });
      try {
        await page.route(`**${url}`, async (route) => {
          assert.equal(new URL(route.request().url()).pathname, url);
          assert.equal(route.request().resourceType(), "font");
          intercepted++;
          // Redirect the actual browser font request to an isolated real socket.
          // route.fetch/fulfill would buffer the body and hide a partial transfer.
          await route.fulfill({ status: 302, headers: { location: transport.url } });
        });
        await assert.rejects(() => verifyFonts(page, screen), (error) => {
          assert.ok(error instanceof assert.AssertionError);
          assert.ok(error.message.includes(url), error.message);
          assert.match(error.message, /NetworkError|no matching FontFace|not loaded|check failed|font network failures/);
          return true;
        });
        assert.ok(intercepted > 0, `Partial download was not injected: ${url}`);
        assert.ok(transport.transfers.length > 0, `No partial transfer started: ${url}`);
        for (const transfer of transport.transfers) {
          assert.equal(transfer.sent, 4096, `No font prefix was sent: ${url}`);
          assert.ok(transfer.sent < bytes.length, `Full font was sent: ${url}`);
          assert.equal(transfer.interrupted, true, `Connection was not interrupted: ${url}`);
        }
        assert.ok(responses.length > 0, `Browser never received font headers: ${url}`);
        for (const response of responses) {
          assert.equal(response.request().resourceType(), "font");
          assert.equal(response.status(), 200);
          assert.match(response.headers()["content-type"], /font\/woff2/i);
          assert.equal(Number(response.headers()["content-length"]), bytes.length);
          // requestfailed is the terminal transport event. In Chromium,
          // response.finished() can remain pending for a routed redirect whose
          // destination body is interrupted, even after that failure event.
          assert.ok(failed.includes(response.request()), `Partial response did not fail: ${url}`);
          assert.ok(response.request().failure()?.errorText, `Partial response completed: ${url}`);
        }
        assert.ok(failed.length > 0, `Browser did not report incomplete transfer: ${url}`);
        for (const request of failed) {
          assert.equal(request.resourceType(), "font");
          assert.ok(request.failure()?.errorText, `No transport failure: ${url}`);
        }
      } finally {
        await transport.close();
      }
    });

    // A MIME-only negative control: use the exact local font, not an HTML
    // substitute or corrupt header, and change only the transmission type.
    for (const mime of ["application/octet-stream", "text/plain"]) {
      test(`${screen.name}: verifier rejects wrong-mime ${mime} ${url}`, async ({ page }) => {
        const expectedBytes = readFileSync(new URL(`../../client/public${url}`, import.meta.url));
        assert.equal(expectedBytes.toString("ascii", 0, 4), "wOF2");
        const delivered = [];
        await page.route(`**${url}`, async (route) => {
          assert.equal(new URL(route.request().url()).pathname, url);
          const response = await route.fetch();
          assert.equal(response.status(), 200, `${url}: original HTTP status`);
          const bytes = await response.body();
          assert.deepEqual(bytes, expectedBytes, `${url}: original WOFF2 bytes`);
          await route.fulfill({ status: 200, contentType: mime, body: bytes });
        });
        page.on("response", (response) => {
          if (response.request().resourceType() === "font" &&
              new URL(response.url()).pathname === url) delivered.push(response);
        });

        await assert.rejects(() => verifyFonts(page, screen), (error) => {
          assert.ok(error instanceof assert.AssertionError);
          // An unrelated decode/status/network failure must not pass this test.
          assert.equal(error.operator, "match");
          assert.equal(error.actual, mime);
          assert.ok(error.message.includes(`${screen.name}: ${url} MIME type`), error.message);
          return true;
        });
        assert.ok(delivered.length > 0, `MIME fault was not injected: ${url}`);
        for (const response of delivered) {
          assert.equal(response.status(), 200);
          assert.equal(response.headers()["content-type"], mime);
          assert.equal(await response.finished(), null);
        }
        // WebKit's protocol response.body() can UTF-8 re-encode text/plain
        // bodies. Read raw bytes in the browser instead; use the same route.
        const raw = await page.evaluate(async (url) => {
          const response = await fetch(url, { cache: "no-store" });
          const bytes = await response.arrayBuffer();
          const digest = await crypto.subtle.digest("SHA-256", bytes);
          return {
            status: response.status,
            mime: response.headers.get("content-type"),
            length: bytes.byteLength,
            hash: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""),
          };
        }, url);
        assert.deepEqual(raw, {
          status: 200,
          mime,
          length: expectedBytes.length,
          hash: createHash("sha256").update(expectedBytes).digest("hex"),
        }, `${url}: browser received unchanged WOFF2 bytes with only MIME altered`);
      });
    }

    for (const fault of ["missing", "corrupt", "html-fallback"]) {
      test(`${screen.name}: verifier rejects ${fault} ${url}`, async ({ page }) => {
        let intercepted = 0;
        await page.route(`**${url}`, async (route) => {
          assert.equal(new URL(route.request().url()).pathname, url);
          intercepted++;
          if (fault === "missing") {
            await route.fulfill({ status: 404, contentType: "text/plain", body: "Font not found" });
          } else if (fault === "html-fallback") {
            await route.fulfill({
              status: 200,
              contentType: "text/html; charset=utf-8",
              body: '<!doctype html><html><head><title>SPA fallback</title></head><body><div id="root"></div></body></html>',
            });
          } else {
            const response = await route.fetch();
            assert.equal(response.status(), 200);
            const bytes = Buffer.from(await response.body());
            // Keep the header/length intact but destroy the compressed tables.
            bytes.fill(0, 48);
            await route.fulfill({ status: 200, contentType: "font/woff2", body: bytes });
          }
        });
        await assert.rejects(() => verifyFonts(page, screen), (error) => {
          assert.ok(error instanceof assert.AssertionError);
          assert.ok(error.message.includes(url), error.message);
          assert.match(error.message, /NetworkError|no matching FontFace|not loaded|check failed/);
          return true;
        });
        assert.ok(intercepted > 0, `Fault was not injected: ${url}`);
      });
    }
  }
}
