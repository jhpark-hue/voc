import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import express from "express";
import session from "express-session";
import bcrypt from "bcrypt";
import { setupAuth } from "./auth";
import { createAiccRouter } from "./aicc-routes";
import { installRequestBodyParsers } from "./request-body";
import { MemStorage } from "./mem-storage";
import { drainAndSave } from "./shutdown";
import type { AiccStorage, IStorage } from "./mem-storage";

async function listen(t: test.TestContext, app: express.Express) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

test("inactive accounts cannot log in and revocation invalidates an existing session", async t => {
  const user = { id: "test-admin", username: "test-admin", password: await bcrypt.hash("synthetic-password", 4),
    role: "admin", isActive: "false", department: null };
  const auth = setupAuth({ getUserByUsername: async () => user, getUser: async () => user } as unknown as IStorage);
  const app = express();
  app.use(express.json());
  app.use(session({ secret: "isolated-test-session-only", resave: false, saveUninitialized: false }));
  app.use(auth.initialize()); app.use(auth.session());
  app.post("/login", auth.authenticate("local"), (_req, res) => res.sendStatus(200));
  app.get("/private", (req, res) => res.sendStatus(req.isAuthenticated() ? 200 : 401));
  const base = await listen(t, app);
  const login = () => fetch(`${base}/login`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: user.username, password: "synthetic-password" }) });
  assert.equal((await login()).status, 401);
  user.isActive = "true";
  const success = await login(); assert.equal(success.status, 200);
  const cookie = success.headers.get("set-cookie")!.split(";")[0];
  assert.equal((await fetch(`${base}/private`, { headers: { cookie } })).status, 200);
  user.isActive = "false";
  assert.equal((await fetch(`${base}/private`, { headers: { cookie } })).status, 401);
});

test("message mutation blocks departments, selects admin identity and applies the real inflated-body limit", async t => {
  const writes: any[] = [];
  const storage = new Proxy({}, { get(_target, method) {
    if (method === "createChatMessage") return async (input: any) => { writes.push(input); return { ...input, id: "test-message" }; };
    throw new Error(`Unexpected storage access: ${String(method)}`);
  }}) as AiccStorage;
  const app = express(); installRequestBodyParsers(app);
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => true) as any;
    req.user = { id: "admin-id", username: "Server admin", role: req.headers["x-test-role"] || "admin" } as any;
    next();
  });
  app.use("/api/aicc", createAiccRouter(storage));
  app.post("/api/bulk-test", (_req, res) => res.sendStatus(201));
  app.use(((error, _req, res, _next) => res.sendStatus(error.status || 500)) as express.ErrorRequestHandler);
  const base = await listen(t, app);
  const body = { sessionId: "test-session", senderId: "forged", senderName: "Forged", senderType: "customer", content: "test" };
  const post = (url: string, data: string | Buffer, headers = {}) => fetch(`${base}${url}`, {
    method: "POST", headers: { "content-type": "application/json", ...headers }, body: data as any,
  });
  assert.equal((await post("/api/aicc/messages", JSON.stringify(body), { "x-test-role": "department" })).status, 403);
  assert.equal((await post("/api/aicc/sessions/test-session/mark-read", "{}", { "x-test-role": "department" })).status, 403);
  assert.equal(writes.length, 0);
  assert.equal((await post("/api/aicc/messages", JSON.stringify(body))).status, 201);
  assert.deepEqual(writes[0], { ...body, senderId: "admin-id", senderName: "Server admin", senderType: "agent" });
  const prefix = JSON.stringify({ ...body, content: "" });
  const exact = JSON.stringify({ ...body, content: "x".repeat(100 * 1024 - Buffer.byteLength(prefix)) });
  assert.equal(Buffer.byteLength(exact), 100 * 1024);
  assert.equal((await post("/api/aicc/messages", gzipSync(exact), { "content-encoding": "gzip" })).status, 201);
  const oversized = exact.replace('"content":"', '"content":"x');
  assert.equal((await post("/api/aicc/messages", gzipSync(oversized), { "content-encoding": "gzip" })).status, 413);
  assert.equal(writes.length, 2);
  assert.equal((await post("/api/bulk-test", oversized)).status, 201);
  assert.equal((await post("/api/aicc/messages", JSON.stringify(body))).status, 201);
});

async function memoryFixture(t: test.TestContext) {
  const directory = await mkdtemp(path.join(process.cwd(), "node_modules/.conversion-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // Constructor-free fixture: no real snapshot, bootstrap, PII key or singleton.
  const store = Object.create(MemStorage.prototype) as any;
  Object.assign(store, { initialized: true, snapshotPath: path.join(directory, "snapshot.json"),
    saveTimer: null, snapshotQueue: Promise.resolve(), petitionCounter: 1, users: new Map(), petitions: new Map(),
    chatSessions: new Map([["session", { id: "session", status: "active", metadata: null }]]) });
  store._buildSnapshotData = () => ({ petitions: [...store.petitions.values()], chatSessions: [...store.chatSessions.values()] });
  return store as MemStorage & { snapshotPath: string; petitions: Map<string, any>; chatSessions: Map<string, any> };
}
const petitionInput = { name: "Synthetic", contact: "000", title: "Test", content: "Test", category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const };

test("conversion rolls back failed persistence and retry/reload keep exactly one linked petition", async t => {
  const store: any = await memoryFixture(t);
  const persist = store._saveSnapshotSync.bind(store);
  let attempts = 0;
  store._saveSnapshotSync = () => { if (++attempts <= 2) throw new Error("injected disk failure"); persist(); };
  for (let i = 0; i < 2; i++) {
    await assert.rejects(store.convertChatSessionToPetition("session", petitionInput), /injected disk failure/);
    assert.equal(store.petitions.size, 0);
    assert.equal(store.chatSessions.get("session").status, "active");
  }
  const [first, second] = await Promise.all([
    store.convertChatSessionToPetition("session", petitionInput), store.convertChatSessionToPetition("session", petitionInput),
  ]);
  assert.equal(first.id, second.id); assert.equal(store.petitions.size, 1);
  const snapshot = JSON.parse(await readFile(store.snapshotPath, "utf8"));
  assert.equal(snapshot.chatSessions[0].metadata.convertedPetitionId, snapshot.petitions[0].id);
  const reloaded: any = await memoryFixture(t);
  reloaded.petitions = new Map(snapshot.petitions.map((p: any) => [p.id, p]));
  reloaded.chatSessions = new Map(snapshot.chatSessions.map((s: any) => [s.id, s]));
  assert.equal((await reloaded.convertChatSessionToPetition("session", petitionInput)).id, first.id);
  assert.equal(reloaded.petitions.size, 1);
});

test("snapshot writes serialize, and a failed write does not poison later conversion", async t => {
  const store: any = await memoryFixture(t);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let active = 0, maximum = 0;
  store.writeSnapshotAsync = async () => { maximum = Math.max(maximum, ++active); await gate; active--; };
  const a = store.flushSnapshotAsync(); const b = store.flushSnapshotAsync();
  await Promise.resolve(); assert.equal(active, 1);
  release(); await Promise.all([a, b]); assert.equal(maximum, 1);
  store.writeSnapshotAsync = async () => { throw new Error("injected writer error"); };
  await assert.rejects(store.flushSnapshotAsync(), /injected writer error/);
  assert.ok((await store.convertChatSessionToPetition("session", petitionInput)).id);
});

test("business message storage rejects nonexistent sessions without mutation", async t => {
  const store: any = await memoryFixture(t);
  store.chatMessages = new Map();
  await assert.rejects(store.createChatMessage({ sessionId: "missing", senderType: "agent", content: "test" }), /Chat session not found/);
  assert.equal(store.chatMessages.size, 0);
});

test("shutdown drains accepted requests before its final save and propagates save failure", async t => {
  const app = express();
  const events: string[] = [];
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  app.get("/pending", async (_req, res) => { entered(); await gate; events.push("request-finished"); res.sendStatus(200); });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const response = fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/pending`);
  await started;
  const stopping = drainAndSave(server, () => events.push("connections-closed"), async () => {
    events.push("saved"); throw new Error("injected final save failure");
  });
  const rejected = assert.rejects(stopping, /injected final save failure/);
  assert.deepEqual(events, ["connections-closed"]);
  release(); assert.equal((await response).status, 200); await rejected;
  assert.deepEqual(events, ["connections-closed", "request-finished", "saved"]);
});
