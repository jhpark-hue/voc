import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  loadPublicAiccSettings,
  parsePublicAiccSettings,
  PublicAiccSettingsNotice,
} from "./public-aicc-settings";

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("non-array settings responses fail without a TypeError and show guidance", async () => {
  await assert.rejects(
    loadPublicAiccSettings(async () => response({ featureName: "stt" })),
    (error: Error) => {
      assert.equal(error.name, "Error");
      assert.match(error.message, /not an array/);
      assert.doesNotMatch(error.message, /TypeError/);
      return true;
    },
  );

  const markup = renderToStaticMarkup(<PublicAiccSettingsNotice status="error" />);
  assert.match(markup, /role="status"/);
  assert.match(markup, /상담 서비스 설정을 불러오지 못했습니다/);
});

test("failed settings responses fail without parsing and show guidance", async () => {
  let jsonWasRead = false;
  const failedResponse = {
    ok: false,
    status: 503,
    json: async () => {
      jsonWasRead = true;
      return { error: "unavailable" };
    },
  } as Response;

  await assert.rejects(
    loadPublicAiccSettings(async () => failedResponse),
    /request failed \(503\)/,
  );
  assert.equal(jsonWasRead, false);

  const markup = renderToStaticMarkup(<PublicAiccSettingsNotice status="error" />);
  assert.match(markup, /잠시 후 새로고침해주세요/);
});

test("valid public settings accept only the documented names and boolean strings", () => {
  assert.deepEqual(
    parsePublicAiccSettings([
      { featureName: "stt", isEnabled: "true" },
      { featureName: "tts", isEnabled: "false" },
      { featureName: "offline_mode", isEnabled: "true" },
    ]),
    [
      { featureName: "stt", isEnabled: "true" },
      { featureName: "tts", isEnabled: "false" },
      { featureName: "offline_mode", isEnabled: "true" },
    ],
  );
});

for (const [name, payload] of [
  ["unknown feature", [{ featureName: "realtime_chat", isEnabled: "true" }]],
  ["invalid enabled value", [{ featureName: "stt", isEnabled: "yes" }]],
  [
    "duplicate feature",
    [
      { featureName: "tts", isEnabled: "true" },
      { featureName: "tts", isEnabled: "false" },
    ],
  ],
] as const) {
  test(`${name} is rejected instead of being interpreted as disabled`, () => {
    assert.throws(() => parsePublicAiccSettings(payload), /AICC settings response/);
  });
}

test("contract violations from a successful response show customer guidance", async () => {
  await assert.rejects(
    loadPublicAiccSettings(async () =>
      response([{ featureName: "offline_mode", isEnabled: "enabled" }]),
    ),
    /public contract/,
  );

  const markup = renderToStaticMarkup(<PublicAiccSettingsNotice status="error" />);
  assert.match(markup, /role="status"/);
  assert.match(markup, /상담 서비스 설정을 불러오지 못했습니다/);
});