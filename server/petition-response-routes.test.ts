import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { registerPetitionResponseRoutes } from "./petition-response-routes";

async function fixture(t: test.TestContext) {
  const state: any = { calls: [], writes: [], lookups: 0, stored: undefined, failSave: false,
    generate: async () => ({ response: "안내드립니다 😀 확인해주세요.", analysis: { confidence: 83 }, explanationData: { similarCases: [] } }) };
  const petition = { id: "p1", content: "합성 민원", department: "영업기획처", category: "환불",
    categoryMain: "요금", categorySub: "취소", categoryDetail: null, collaborativeDepartments: [] as string[] };
  const storage = {
    getPetition: async (id: string) => { state.lookups++; return id === "missing" ? undefined : { ...petition, id, content: id === "p2" ? "다른 합성 민원" : petition.content }; },
    getAllResponseTemplates: async () => [],
    getResponseByPetitionId: async () => state.stored,
    createResponse: async (input: any) => {
      if (state.failSave) throw new Error("synthetic save failure");
      state.writes.push({ kind: "create", input }); state.stored = { ...input, id: "response-1" }; return state.stored;
    },
    updateResponse: async (id: string, input: any) => {
      if (state.failSave) throw new Error("synthetic save failure");
      state.writes.push({ kind: "update", id, input }); state.stored = { ...state.stored, ...input }; return state.stored;
    },
  };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => Boolean(req.headers["x-test-role"])) as any;
    if (req.headers["x-test-role"]) req.user = { id: "test-user", role: req.headers["x-test-role"],
      department: req.headers["x-test-department"] ? decodeURIComponent(String(req.headers["x-test-department"])) : undefined } as any;
    next();
  });
  registerPetitionResponseRoutes(app, { storage: storage as any,
    generatePetitionResponse: (async (...args: any[]) => { state.calls.push(args); return state.generate(...args); }) as any,
    milvusVectorStore: { searchSimilar: async () => [] },
  });
  app.use(((error, _req, res, _next) => res.status(500).json({ message: "synthetic server error" })) as express.ErrorRequestHandler);
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (id = "p1", stream = false, role: string | null = "admin", body: any = {}, department?: string) => fetch(
    `${base}/api/petitions/${id}/generate-response${stream ? "-stream" : ""}`, {
      method: "POST", headers: { "content-type": "application/json", ...(role ? { "x-test-role": role } : {}),
        ...(department ? { "x-test-department": encodeURIComponent(department) } : {}) }, body: JSON.stringify(body),
    });
  return { state, petition, post, base };
}

for (const stream of [false, true]) {
  test(`${stream ? "SSE" : "JSON"} generation rejects anonymous and unrelated department callers before inference`, async t => {
    const { state, post } = await fixture(t);
    assert.equal((await post("p1", stream, null)).status, 401); assert.equal(state.lookups, 0);
    assert.equal((await post("p1", stream, "department", {}, "인재경영처")).status, 403);
    assert.equal((await post("p1", stream, "approver", {}, "영업기획처")).status, 403);
    assert.equal(state.calls.length, 0); assert.equal(state.writes.length, 0);
  });
  test(`${stream ? "SSE" : "JSON"} generation validates options and missing petitions before opening a success stream`, async t => {
    const { state, post } = await fixture(t);
    assert.equal((await post("missing", stream)).status, 404);
    const bad = await post("p1", stream, "admin", { length: "unbounded" });
    assert.equal(bad.status, 400); assert.match(bad.headers.get("content-type")!, /json/);
    assert.equal(state.calls.length, 0); assert.equal(state.writes.length, 0);
  });
}

test("assigned department response forwards settings and hierarchy, creates once, then updates the same response", async t => {
  const { state, post } = await fixture(t);
  const first = await post("p1", false, "department", { tone: "empathetic", length: "short" }, "영업기획처");
  assert.equal(first.status, 200); const saved = await first.json();
  assert.deepEqual(state.calls[0], ["합성 민원", "영업기획처", "환불", "empathetic", "short", { categoryMain: "요금", categorySub: "취소", categoryDetail: undefined }]);
  assert.equal((await post()).status, 200);
  assert.deepEqual(state.writes.map((write: any) => write.kind), ["create", "update"]);
  assert.equal(state.writes[1].id, saved.id);
});

test("collaborative generation reports the failed department while retaining the successful primary answer", async t => {
  const { state, petition, post } = await fixture(t);
  petition.collaborativeDepartments = ["디지털혁신처"];
  state.generate = async (_content: string, department: string) => {
    if (department === "디지털혁신처") throw new Error("synthetic collaborator outage");
    return { response: "주관 부서 합성 답변", analysis: {}, explanationData: {} };
  };
  const response = await post(); assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.content, "주관 부서 합성 답변"); assert.match(body.warnings[0], /디지털혁신처/);
});

test("model and save errors do not persist a fabricated success and release the retry lock", async t => {
  const { state, post } = await fixture(t);
  const success = state.generate;
  state.generate = async () => { throw new Error("synthetic model outage"); };
  assert.equal((await post()).status, 500); assert.equal(state.writes.length, 0);
  state.generate = success; state.failSave = true;
  assert.equal((await post()).status, 500); assert.equal(state.writes.length, 0);
  state.failSave = false; assert.equal((await post()).status, 200); assert.equal(state.writes.length, 1);
});

function events(text: string) {
  return text.trim().split("\n\n").map(block => ({ name: block.split("\n")[0].slice(7), data: JSON.parse(block.split("\n")[1].slice(6)) }));
}
test("SSE emits valid Unicode tokens, saves exactly the accumulated answer and completes after persistence", async t => {
  const { state, post } = await fixture(t);
  const response = await post("p1", true); assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /text\/event-stream/);
  const received = events(await response.text());
  assert.equal(received.at(-1)!.name, "complete");
  const tokens = received.filter(e => e.name === "token");
  for (const token of tokens) assert.doesNotMatch(token.data.accumulated, /[\uD800-\uDFFF]/u);
  assert.equal(tokens.map(e => e.data.token).join(""), state.stored.content);
  assert.equal(tokens.at(-1)!.data.accumulated, received.at(-1)!.data.response.content);
  assert.equal(state.writes.length, 1);
});

test("SSE inference failure emits error without complete or a stored answer", async t => {
  const { state, post } = await fixture(t);
  state.generate = async () => { throw new Error("synthetic inference error"); };
  const received = events(await (await post("p1", true)).text());
  assert.equal(received.at(-1)!.name, "error"); assert.ok(!received.some(e => e.name === "complete"));
  assert.equal(state.writes.length, 0);
});

test("overlapping JSON and SSE requests share one per-petition generation lock, without blocking other petitions", async t => {
  const { state, post } = await fixture(t);
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.after(() => release());
  state.generate = async (content: string) => { if (content === "합성 민원") { entered(); await gate; } return { response: "합성 답변", analysis: {}, explanationData: {} }; };
  const pending = post(); await started;
  assert.equal((await post("p1", true)).status, 409);
  assert.equal((await post("p2")).status, 200);
  release(); assert.equal((await pending).status, 200);
  assert.equal(state.calls.length, 2);
});
