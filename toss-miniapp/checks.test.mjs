import test from "node:test";
import assert from "node:assert/strict";
import { draft, types } from "./voice.mjs";

test("문의 유형별 요청과 입력 보존", () => {
  for (const type in types) {
    const d = draft(type, "오늘", "도움 요청", "", "간결하게");
    assert.ok(d.includes(types[type][1]) && d.includes("도움 요청"));
  }
  assert.throws(() => draft("교환·환불", "", " ", "", ""));
});
