import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, getEventListeners, once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import express from "express";
import { WebSocket } from "ws";
import { createAiccRouter } from "./aicc-routes";
import type { AiccStorage } from "./storage";
import type { ChatSession } from "@shared/schema";
import type { AICCWebSocketServer } from "./websocket";

// Load the production implementation without initializing the real storage singleton.
let Server: typeof AICCWebSocketServer;
let isolatedRouter: typeof createAiccRouter;
let messageStorage: Pick<AiccStorage, "createChatMessage">;
let storageAccesses: string[];
let testStorage: Pick<AiccStorage, "createChatSession" | "closeChatSession" | "getActiveChatSessions" | "getUser">;
test.before(async () => {
  const directory = await mkdtemp(path.join(process.cwd(), "node_modules/.aicc-ws-test-"));
  try {
    const outfile = path.join(directory, "websocket.mjs");
    await build({
      stdin: {
        contents: `
          export { AICCWebSocketServer } from "./server/websocket";
          export { createAiccRouter } from "./server/aicc-routes";
          export { storage as testStorage, storageAccesses } from "./server/storage";
        `,
        resolveDir: process.cwd(),
        loader: "ts",
      },
      outfile,
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      plugins: [{
        name: "isolate-storage",
        setup(builder) {
          builder.onResolve({ filter: /^\.\/(?:server\/)?storage$/ }, () => ({
            path: "storage",
            namespace: "test-storage",
          }));
          builder.onLoad({ filter: /.*/, namespace: "test-storage" }, () => ({
            contents: `
              export const storageAccesses = [];
              function unexpectedAccess(method) {
                storageAccesses.push(String(method));
                throw new Error('Unexpected storage access: ' + String(method));
              }
              export const storage = new Proxy({
                getUser() { return unexpectedAccess('getUser'); },
                createChatMessage() { return unexpectedAccess('createChatMessage'); },
                createChatSession() { return unexpectedAccess('createChatSession'); },
                closeChatSession() { return unexpectedAccess('closeChatSession'); },
                getActiveChatSessions() { return unexpectedAccess('getActiveChatSessions'); }
              }, {
                get(target, method) {
                  if (Object.hasOwn(target, method)) return target[method];
                  return unexpectedAccess(method);
                }
              });
            `,
            loader: "js",
          }));
        },
      }],
    });
    const isolated = await import(pathToFileURL(outfile).href);
    Server = isolated.AICCWebSocketServer;
    messageStorage = isolated.testStorage;
    testStorage = isolated.testStorage;
    isolatedRouter = isolated.createAiccRouter;
    storageAccesses = isolated.storageAccesses;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

type Client = {
  ws: Pick<WebSocket, "readyState" | "send" | "terminate" | "ping">;
  sessionId?: string;
  userId?: string;
  isAlive: boolean;
};
type Internals = {
  clients: Map<string, Client>;
  sessions: Map<string, Set<string>>;
  handleMessage(id: string, message: {
    type: "join" | "agent_join" | "leave" | "end_session" | "chat" | "message" | "voice";
    sessionId?: string;
    senderId?: string;
    senderName?: string;
    content?: string;
    voiceData?: { audioData?: string; duration?: number };
  }): Promise<void>;
  handleDisconnect(id: string): void;
  sendToClient(id: string, data: unknown): void;
};
function fixture(t: TestContext) {
  const http = createServer();
  const server = new Server(http);
  const state = server as unknown as Internals;
  const errors = t.mock.method(console, "error", () => {});
  t.after(() => server.close());

  function participant(
    id: string,
    mode: "ok" | "throw" | "async" | "terminate-throw" = "ok",
    sessionId = "session",
    userId = id,
  ) {
    const received: unknown[] = [];
    let callback: ((error?: Error) => void) | undefined;
    let attempts = 0;
    let terminations = 0;
    const ws = {
      readyState: WebSocket.OPEN,
      ping() {},
      send(payload: string, done?: (error?: Error) => void) {
        attempts++;
        if (mode === "throw" || mode === "terminate-throw") throw new Error("send failed");
        if (mode === "async") callback = done;
        else {
          received.push(JSON.parse(payload));
          done?.();
        }
      },
      terminate() {
        terminations++;
        // Simulate a synchronous close event as well as a later duplicate event.
        state.handleDisconnect(id);
        if (mode === "terminate-throw") throw new Error("terminate failed");
      },
    };
    state.clients.set(id, { ws: ws as Client["ws"], sessionId, userId, isAlive: true });
    if (!state.sessions.has(sessionId)) state.sessions.set(sessionId, new Set());
    state.sessions.get(sessionId)!.add(id);
    return {
      received,
      fail: () => callback!(new Error("async send failed")),
      attempts: () => attempts,
      terminations: () => terminations,
    };
  }
  return { http, server, state, errors, participant };
}

// Real deadlines must keep running while tests advance the production clock.
function networkEvent(emitter: WebSocket, name: string) {
  return once(emitter, name, { signal: AbortSignal.timeout(3000) });
}

function networkClose(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.CLOSED) return Promise.resolve();
  // Unlike events.once("close"), this must not reject on an earlier error.
  // Tests that inject errors observe and assert them separately.
  return new Promise((resolve, reject) => {
    const deadline = AbortSignal.timeout(3000);
    const cleanup = () => {
      ws.off("close", closed);
      deadline.removeEventListener("abort", expired);
    };
    const closed = () => { cleanup(); resolve(); };
    const expired = () => {
      cleanup();
      reject(new Error("Timed out waiting for WebSocket close"));
    };
    ws.once("close", closed);
    deadline.addEventListener("abort", expired, { once: true });
  });
}

// Capture the real clock before MockTimers replaces the globals. The watchdog
// both keeps AbortSignal.timeout's unref'ed timer alive and bounds regressions.
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;

test("networkEvent rejects with AbortError after three real seconds with frozen mocked timers and restores listeners", async t => {
  const emitter = new EventEmitter();
  const existingMessage = () => {};
  const existingError = () => {};
  emitter.on("message", existingMessage);
  emitter.on("error", existingError);
  const messagesBefore = emitter.listeners("message");
  const errorsBefore = emitter.listeners("error");
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const bounded = new Promise<never>((_resolve, reject) => {
    watchdog = realSetTimeout(() => reject(new Error("Real event-wait watchdog expired")), 6000);
  });
  try {
    const started = performance.now();
    let settled = false;
    const waiting = networkEvent(emitter as unknown as WebSocket, "message");
    void waiting.then(() => { settled = true; }, () => { settled = true; });
    assert.equal(emitter.listenerCount("message"), messagesBefore.length + 1);
    assert.equal(emitter.listenerCount("error"), errorsBefore.length + 1);

    // Fake time cannot expire this wait. With no event and no further ticks,
    // its real deadline must still reject rather than hang the test process.
    t.mock.timers.tick(60000);
    await Promise.resolve();
    assert.equal(settled, false);
    await assert.rejects(Promise.race([waiting, bounded]), {
      name: "AbortError",
      code: "ABORT_ERR",
    });
    const elapsed = performance.now() - started;
    assert.ok(elapsed >= 2900 && elapsed < 5500, `real deadline elapsed ${elapsed}ms`);
    assert.deepEqual(emitter.listeners("message"), messagesBefore);
    assert.deepEqual(emitter.listeners("error"), errorsBefore);
  } finally {
    realClearTimeout(watchdog);
  }
});

function closeWaitFixture(t: TestContext, readyState: number = WebSocket.OPEN) {
  const ws = Object.assign(new EventEmitter(), { readyState });
  const existingClose = () => {};
  const existingError = () => {};
  ws.on("close", existingClose);
  ws.on("error", existingError);
  const signals: AbortSignal[] = [];
  const timeout = AbortSignal.timeout;
  const deadlines = t.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    const signal = timeout(milliseconds);
    signals.push(signal);
    return signal;
  });
  return {
    ws,
    wait: () => networkClose(ws as unknown as WebSocket),
    signals,
    deadlines,
    assertClean() {
      assert.deepEqual(ws.listeners("close"), [existingClose]);
      assert.deepEqual(ws.listeners("error"), [existingError]);
      for (const signal of signals) {
        assert.deepEqual(getEventListeners(signal, "abort"), []);
      }
    },
  };
}

test("networkClose rejects after three real seconds with frozen mocked timers and removes listeners", async t => {
  const f = closeWaitFixture(t);
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const bounded = new Promise<never>((_resolve, reject) => {
    watchdog = realSetTimeout(() => reject(new Error("Real close-wait watchdog expired")), 6000);
  });
  try {
    const started = performance.now();
    let settled = false;
    const waiting = f.wait();
    void waiting.then(() => { settled = true; }, () => { settled = true; });
    assert.equal(f.ws.listenerCount("close"), 2);
    assert.equal(getEventListeners(f.signals[0], "abort").length, 1);
    assert.deepEqual(f.deadlines.mock.calls[0].arguments, [3000]);

    // Advancing fake time must not trigger the real deadline; leaving it frozen
    // afterwards must not prevent the deadline from rejecting either.
    t.mock.timers.tick(60000);
    await Promise.resolve();
    assert.equal(settled, false);
    await assert.rejects(Promise.race([waiting, bounded]), {
      message: "Timed out waiting for WebSocket close",
    });
    const elapsed = performance.now() - started;
    assert.ok(elapsed >= 2900 && elapsed < 5500, `real deadline elapsed ${elapsed}ms`);
    assert.equal(f.signals[0].aborted, true);
    f.assertClean();
    f.ws.emit("close"); // A late event must not reinstall a removed listener.
    f.assertClean();
  } finally {
    realClearTimeout(watchdog);
  }
});

test("networkClose isolates concurrent close and real-timeout waits on independent sockets", async t => {
  const sockets = [WebSocket.OPEN, WebSocket.OPEN].map(readyState => {
    const ws = Object.assign(new EventEmitter(), { readyState });
    const existingClose = () => {};
    const existingError = () => {};
    ws.on("close", existingClose);
    ws.on("error", existingError);
    return { ws, existingClose, existingError };
  });
  const deadlines: { signal: AbortSignal; existingAbort: () => void }[] = [];
  const timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    assert.equal(milliseconds, 3000);
    const signal = timeout(milliseconds);
    const existingAbort = () => {};
    signal.addEventListener("abort", existingAbort);
    deadlines.push({ signal, existingAbort });
    return signal;
  });
  const assertClean = (index: number) => {
    const { ws, existingClose, existingError } = sockets[index];
    const { signal, existingAbort } = deadlines[index];
    assert.deepEqual(ws.listeners("close"), [existingClose]);
    assert.deepEqual(ws.listeners("error"), [existingError]);
    assert.deepEqual(getEventListeners(signal, "abort"), [existingAbort]);
  };
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const bounded = new Promise<never>((_resolve, reject) => {
    watchdog = realSetTimeout(() => reject(new Error("Concurrent close-wait watchdog expired")), 6000);
  });
  try {
    const started = performance.now();
    const successful = networkClose(sockets[0].ws as unknown as WebSocket);
    const expiring = networkClose(sockets[1].ws as unknown as WebSocket);
    // Attach a rejection observer immediately, including if an earlier assertion fails.
    const timedOut = assert.rejects(Promise.race([expiring, bounded]), {
      message: "Timed out waiting for WebSocket close",
    });
    void timedOut.catch(() => {});
    assert.equal(deadlines.length, 2);
    assert.notEqual(deadlines[0].signal, deadlines[1].signal);
    for (const { ws } of sockets) assert.equal(ws.listenerCount("close"), 2);
    for (const { signal } of deadlines) {
      assert.equal(getEventListeners(signal, "abort").length, 2);
    }
    const pendingCloseListeners = sockets[1].ws.listeners("close");
    const pendingAbortListeners = getEventListeners(deadlines[1].signal, "abort");
    sockets[0].ws.emit("close");
    await Promise.race([successful, bounded]);
    assertClean(0);
    assert.equal(deadlines[0].signal.aborted, false);
    assert.equal(deadlines[1].signal.aborted, false);
    assert.deepEqual(sockets[1].ws.listeners("close"), pendingCloseListeners);
    assert.deepEqual(getEventListeners(deadlines[1].signal, "abort"), pendingAbortListeners);

    await timedOut;
    const elapsed = performance.now() - started;
    assert.ok(elapsed >= 2900 && elapsed < 5500, `real deadline elapsed ${elapsed}ms`);
    assert.equal(deadlines[1].signal.aborted, true);
    assertClean(0);
    assertClean(1);
  } finally {
    realClearTimeout(watchdog);
    for (const { signal, existingAbort } of deadlines) {
      signal.removeEventListener("abort", existingAbort);
    }
  }
});

test("networkClose resolves immediately for an already closed socket without adding listeners or deadlines", async t => {
  const f = closeWaitFixture(t, WebSocket.CLOSED);
  await f.wait();
  assert.equal(f.deadlines.mock.callCount(), 0);
  f.assertClean();
});

test("networkClose waits through error until close and removes only its own listeners", async t => {
  const f = closeWaitFixture(t);
  const error = new Error("expected transport error before close");
  const observed = once(f.ws, "error");
  let settled = false;
  const waiting = f.wait();
  void waiting.then(() => { settled = true; }, () => { settled = true; });
  f.ws.emit("error", error);
  assert.deepEqual(await observed, [error]);
  await Promise.resolve();
  assert.equal(settled, false, "error alone must neither resolve nor reject close waiting");
  assert.equal(f.ws.listenerCount("close"), 2);
  assert.equal(getEventListeners(f.signals[0], "abort").length, 1);
  f.ws.emit("close");
  await waiting;
  assert.equal(f.signals[0].aborted, false, "close must finish before the deadline");
  f.assertClean();
});

async function authenticatedNetworkFixture(
  t: TestContext,
  configureApp?: (app: express.Express) => void,
) {
  // Only production heartbeat/token timers are mocked, never network deadlines.
  // Mock the heartbeat interval only. Mocking setTimeout also intercepts
  // undici/socket scheduling and can stall a second real HTTP token request.
  t.mock.timers.enable({ apis: ["setInterval"] });
  const accessesBefore = storageAccesses.length;
  const routeAccesses: string[] = [];
  const rejectingStorage = new Proxy({} as AiccStorage, {
    get(_target, method) {
      routeAccesses.push(String(method));
      throw new Error(`Unexpected route storage access: ${String(method)}`);
    },
  });
  const app = express();
  const http = createServer(app);
  const server = new Server(http);
  const state = server as unknown as Internals;
  const clients: WebSocket[] = [];
  configureApp?.(app);
  app.use("/api/aicc", isolatedRouter(rejectingStorage, () => server));
  http.on("upgrade", (request, socket, head) => server.handleUpgrade(request, socket, head));
  t.after(async () => {
    try {
      await Promise.all(clients.map(ws => {
        const closed = networkClose(ws);
        if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
        return closed;
      }));
    } finally {
      try {
        server.close();
        await new Promise<void>((resolve, reject) =>
          http.close(error => error ? reject(error) : resolve()));
      } finally {
        assert.equal(storageAccesses.length, accessesBefore, "WebSocket must not access business storage");
        assert.deepEqual(routeAccesses, [], "token route must not access business storage");
      }
    }
  });
  const listening = once(http, "listening", { signal: AbortSignal.timeout(3000) });
  http.listen(0, "127.0.0.1");
  await listening;
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const origin = `http://127.0.0.1:${address.port}`;

  async function connect(sessionId: string) {
    // Real single-use anonymous tokens avoid business-storage lookups.
    const response = await fetch(`${origin}/api/aicc/ws-token`, {
      method: "POST", signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, 200, "WebSocket token request must succeed");
    const { wsUrl } = await response.json();
    assert.equal(typeof wsUrl, "string");
    // The installed @types/ws predates the runtime autoPong option.
    const options: WebSocket.ClientOptions & { autoPong: boolean } = { autoPong: false };
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}${wsUrl}`, options);
    clients.push(ws);
    const [data] = await networkEvent(ws, "message");
    const connected = JSON.parse(data.toString());
    assert.equal(connected.type, "connected", "the token must be accepted by production authentication");
    const serverClient = state.clients.get(connected.clientId)!;
    assert.ok(serverClient);
    assert.match(serverClient.userId!, /^anonymous-/);
    const joined = networkEvent(ws, "message");
    ws.send(JSON.stringify({ type: "join", sessionId }));
    const [joinedData] = await joined;
    assert.equal(JSON.parse(joinedData.toString()).type, "joined");
    return { ws, serverWs: serverClient.ws as WebSocket, id: connected.clientId as string };
  }

  return { server, state, connect, event: networkEvent, closed: networkClose, http, clients, routeAccesses };
}

// These intentionally failing tests run only in isolated Node test processes.
// A nonzero exit alone is not enough: require the original error, cleanup
// observations, and natural process exit rather than a watchdog termination.
const fixtureFailureCase = process.env.AICC_FIXTURE_FAILURE_CASE;
const fixtureFailureTestName = "authenticated network fixture failure child";
if (fixtureFailureCase) {
  let observeCleanup: (() => Promise<void>) | undefined;
  // Register outside the child test's context so a failing fixture hook cannot
  // prevent independent resource observations.
  test.after(async () => { await observeCleanup?.(); });
  test(fixtureFailureTestName, async t => {
    const [failure, storageViolation] = fixtureFailureCase.split(":");
    assert.ok(failure === "token" || failure === "joined");
    assert.ok(["none", "websocket", "route"].includes(storageViolation));
    const f = await authenticatedNetworkFixture(t, app => {
      if (failure === "token") {
        app.post("/api/aicc/ws-token", (_req, res) => res.status(503).json({
          error: "Injected token response failure",
        }));
      }
    });
    if (failure === "joined") {
      const send = f.state.sendToClient.bind(f.state);
      t.mock.method(f.state, "sendToClient", (id, data) => {
        if ((data as { type?: string }).type === "joined") {
          console.log("FIXTURE_JOINED_SUPPRESSED");
          return;
        }
        send(id, data);
      });
    }
    // Negative controls make the actual teardown assertions fail, rather than
    // merely trusting a log saying that storage validation ran.
    if (storageViolation === "websocket") storageAccesses.push("injected forbidden access");
    if (storageViolation === "route") f.routeAccesses.push("injected forbidden access");
    observeCleanup = async () => {
      assert.equal(f.http.listening, false, "HTTP listener must be closed");
      const count = await new Promise<number>((resolve, reject) =>
        f.http.getConnections((error, connections) => error ? reject(error) : resolve(connections)));
      assert.equal(count, 0, "HTTP connections must be released");
      assert.equal(f.clients.length, failure === "joined" ? 1 : 0);
      assert.ok(f.clients.every(ws => ws.readyState === WebSocket.CLOSED));
      assert.equal(f.state.clients.size, 0);
      assert.equal(f.state.sessions.size, 0);
      console.log("FIXTURE_RESOURCES_RELEASED");
    };
    try {
      await f.connect("fixture-failure-room");
    } catch (error) {
      console.log(`FIXTURE_SETUP_FAILED: ${(error as Error).message}`);
      // Node 20 reports the test-body error instead of a simultaneous hook
      // error. Consume only the expected setup failure in negative controls
      // so a skipped storage assertion would incorrectly exit zero.
      if (storageViolation === "none") throw error;
      return;
    }
    assert.fail("Injected fixture preparation failure did not occur");
  });
} else {
  for (const failure of ["token", "joined"]) {
    for (const storageViolation of ["none", "websocket", "route"]) {
      test(`authenticatedNetworkFixture cleans up ${failure} failure with ${storageViolation} storage violation`, async () => {
        const env: NodeJS.ProcessEnv = { ...process.env, AICC_FIXTURE_FAILURE_CASE: `${failure}:${storageViolation}` };
        // A child test runner must not inherit its parent's worker context.
        delete env.NODE_TEST_CONTEXT;
        const child = spawn(process.execPath, [
          "--import", "tsx", "--test", "--test-reporter=tap",
          `--test-name-pattern=^${fixtureFailureTestName}$`,
          fileURLToPath(import.meta.url),
        ], { env, stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        child.stdout.setEncoding("utf8").on("data", chunk => { output += chunk; });
        child.stderr.setEncoding("utf8").on("data", chunk => { output += chunk; });
        let timedOut = false;
        const watchdog = realSetTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, 15000);
        try {
          const [code, signal] = await once(child, "close");
          assert.equal(timedOut, false, `Fixture process leaked resources:\n${output}`);
          assert.equal(signal, null, output);
          assert.equal(code, 1, output);
          assert.match(output, /not ok .*authenticated network fixture failure child/);
          assert.match(output, /FIXTURE_RESOURCES_RELEASED/);
          if (failure === "token") {
            assert.match(output, /FIXTURE_SETUP_FAILED: WebSocket token request must succeed/);
          } else {
            assert.match(output, /FIXTURE_JOINED_SUPPRESSED/);
            assert.match(output, /FIXTURE_SETUP_FAILED: The operation was aborted/);
          }
          if (storageViolation === "none") {
            assert.doesNotMatch(output, /hookFailed|must not access business storage/);
          } else {
            assert.match(output, /hookFailed/);
            assert.ok(output.includes(storageViolation === "websocket"
              ? "WebSocket must not access business storage"
              : "token route must not access business storage"), output);
          }
        } finally {
          realClearTimeout(watchdog);
          if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        }
      });
    }
  }
}

function delayedSessionCreation(t: TestContext) {
  const records = new Map<string, ChatSession>([
    ["old-session", { id: "old-session", status: "active" } as ChatSession],
  ]);
  let complete!: (session: ChatSession) => void;
  let reject!: (error: Error) => void;
  const pending = new Promise<ChatSession>((onResolve, onReject) => {
    complete = onResolve;
    reject = onReject;
  });
  const create = t.mock.method(testStorage, "createChatSession", () => pending);
  const close = t.mock.method(testStorage, "closeChatSession", async (id: string) => {
    const session = records.get(id);
    if (!session) return undefined;
    const closed = { ...session, status: "closed", endedAt: new Date(), updatedAt: new Date() };
    records.set(id, closed);
    return closed;
  });
  t.mock.method(testStorage, "getActiveChatSessions", async () =>
    [...records.values()].filter(session => session.status === "active"));
  const resolve = (session: ChatSession) => {
    records.set(session.id, { ...session, status: "active" });
    complete(records.get(session.id)!);
  };
  return { create, close, records, resolve, reject };
}

for (const messageType of ["chat", "message", "voice"] as const) {
  for (const joinType of ["join", "agent_join"] as const) {
    test(`${messageType} saving during ${joinType} migration broadcasts only to the original room`, async (t) => {
      const { state, participant, errors } = fixture(t);
      const moving = participant("moving", "ok", "old-session");
      const oldPeer = participant("old-peer", "ok", "old-session");
      const newPeer = participant("new-peer", "ok", "new-session");
      const voiceData = { audioData: "dGVzdA==", duration: 2 };
      const expected = {
        sessionId: "old-session",
        senderType: "customer",
        senderId: "moving",
        senderName: "참여자",
        messageType: messageType === "voice" ? "voice" : "text",
        content: messageType === "voice" ? "[음성 메시지]" : "이전 상담 메시지",
        ...(messageType === "voice" ? { voiceData } : {}),
        isRead: "false",
      };
      let finishSave!: (message: Awaited<ReturnType<AiccStorage["createChatMessage"]>>) => void;
      const saved = new Promise<Awaited<ReturnType<AiccStorage["createChatMessage"]>>>((resolve) => {
        finishSave = resolve;
      });
      const save = t.mock.method(messageStorage, "createChatMessage", () => saved);

      const sending = state.handleMessage("moving", {
        type: messageType,
        senderId: "moving",
        senderName: "참여자",
        content: "이전 상담 메시지",
        voiceData,
      });
      assert.equal(save.mock.callCount(), 1);
      assert.deepEqual(save.mock.calls[0].arguments, [expected]);
      assert.deepEqual(oldPeer.received, [], "No message before persistence completes");

      await state.handleMessage("moving", { type: joinType, sessionId: "new-session" });
      assert.equal(state.clients.get("moving")!.sessionId, "new-session");
      assert.deepEqual([...state.sessions.get("old-session")!], ["old-peer"]);
      assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer", "moving"]);
      moving.received.length = 0;
      newPeer.received.length = 0;

      const storedMessage = {
        ...expected,
        id: "saved-message",
        senderType: "customer",
        voiceData: messageType === "voice" ? voiceData : null,
        aiMetadata: null,
        createdAt: new Date(0),
      };
      finishSave(storedMessage);
      await sending;

      assert.deepEqual(oldPeer.received, [{
        type: "message",
        message: { ...storedMessage, createdAt: storedMessage.createdAt.toISOString() },
      }]);
      assert.deepEqual(newPeer.received, [], "The new room must not receive the old message");
      assert.deepEqual(moving.received, [], "The sender has already left the original room");
      assert.equal(save.mock.callCount(), 1);
      assert.equal(errors.mock.callCount(), 0);
    });
  }
}

for (const messageType of ["message", "voice"] as const) {
  for (const removal of ["leave", "disconnect"] as const) {
    for (const hasPeer of [false, true]) {
      test(`${messageType} saving during ${removal} only reaches remaining original-room participants (peer: ${hasPeer})`, async (t) => {
        const { server, state, participant } = fixture(t);
        const sender = participant("sender", "ok", "original-session");
        const originalPeer = hasPeer
          ? participant("original-peer", "ok", "original-session")
          : undefined;
        const unrelatedPeer = participant("unrelated-peer", "ok", "unrelated-session");
        const voiceData = { audioData: "dGVzdA==", duration: 2 };
        const content = messageType === "voice" ? "[음성 메시지]" : "저장 중 나간 메시지";
        const expectedSave = {
          sessionId: "original-session",
          senderType: "customer",
          senderId: "sender",
          senderName: "참여자",
          messageType: messageType === "voice" ? "voice" : "text",
          content,
          ...(messageType === "voice" ? { voiceData } : {}),
          isRead: "false",
        };
        let finishSave!: (
          message: Awaited<ReturnType<AiccStorage["createChatMessage"]>>,
        ) => void;
        const saved = new Promise<Awaited<ReturnType<AiccStorage["createChatMessage"]>>>(
          resolve => { finishSave = resolve; },
        );
        const save = t.mock.method(messageStorage, "createChatMessage", () => saved);

        const sending = state.handleMessage("sender", {
          type: messageType,
          senderId: "sender",
          senderName: "참여자",
          content,
          ...(messageType === "voice" ? { voiceData } : {}),
        });
        assert.equal(save.mock.callCount(), 1);
        assert.deepEqual(save.mock.calls[0].arguments, [expectedSave]);
        assert.deepEqual(originalPeer?.received ?? [], [], "No message before persistence completes");

        if (removal === "leave") {
          await state.handleMessage("sender", { type: "leave", senderId: "sender" });
          assert.equal(state.clients.get("sender")!.sessionId, undefined);
        } else {
          state.handleDisconnect("sender");
          assert.equal(state.clients.has("sender"), false);
        }
        assert.deepEqual(
          [...(state.sessions.get("original-session") ?? [])],
          hasPeer ? ["original-peer"] : [],
        );
        if (!hasPeer) assert.equal(state.sessions.has("original-session"), false);

        if (originalPeer) originalPeer.received.length = 0;
        unrelatedPeer.received.length = 0;
        sender.received.length = 0;

        const createdAt = new Date(0);
        const storedMessage = {
          ...expectedSave,
          id: "saved-message",
          voiceData: messageType === "voice" ? voiceData : null,
          aiMetadata: null,
          createdAt,
        };
        finishSave(storedMessage);
        await sending;

        const deliveredMessage = {
          type: "message",
          message: { ...storedMessage, createdAt: createdAt.toISOString() },
        };
        assert.deepEqual(originalPeer?.received ?? [], hasPeer ? [deliveredMessage] : []);
        assert.deepEqual(unrelatedPeer.received, [], "An unrelated room must not receive the message");
        assert.deepEqual(sender.received, [], "A departed sender must not receive the message");
        assert.equal(state.sessions.has("original-session"), hasPeer);
        assert.deepEqual([...state.sessions.get("unrelated-session")!], ["unrelated-peer"]);
        assert.equal(server.getActiveSessionCount(), hasPeer ? 2 : 1);
        assert.equal(save.mock.callCount(), 1);
      });
    }
  }
}

for (const messageType of ["chat", "message", "voice"] as const) {
  for (const removal of ["leave", "disconnect"] as const) {
    for (const hasPeer of [false, true]) {
      test(`${messageType} save rejected after ${removal} never broadcasts or restores a room (peer: ${hasPeer})`, async (t) => {
        const { server, state, participant, errors } = fixture(t);
        const sender = participant("sender", "ok", "original-session");
        const originalPeer = hasPeer
          ? participant("original-peer", "ok", "original-session")
          : undefined;
        const unrelatedPeer = participant("unrelated-peer", "ok", "unrelated-session");
        const voiceData = { audioData: "dGVzdA==", duration: 2 };
        let rejectSave!: (error: Error) => void;
        const pending = new Promise<Awaited<ReturnType<AiccStorage["createChatMessage"]>>>(
          (_resolve, reject) => { rejectSave = reject; },
        );
        const save = t.mock.method(messageStorage, "createChatMessage", () => pending);
        const sending = state.handleMessage("sender", {
          type: messageType,
          senderId: "sender",
          senderName: "참여자",
          content: "저장 실패 메시지",
          ...(messageType === "voice" ? { voiceData } : {}),
        });
        assert.equal(save.mock.callCount(), 1);
        assert.deepEqual(save.mock.calls[0].arguments, [{
          sessionId: "original-session",
          senderType: "customer",
          senderId: "sender",
          senderName: "참여자",
          messageType: messageType === "voice" ? "voice" : "text",
          content: messageType === "voice" ? "[음성 메시지]" : "저장 실패 메시지",
          ...(messageType === "voice" ? { voiceData } : {}),
          isRead: "false",
        }]);
        assert.deepEqual(sender.received, []);
        assert.deepEqual(originalPeer?.received ?? [], []);
        assert.deepEqual(unrelatedPeer.received, []);

        if (removal === "leave") {
          await state.handleMessage("sender", { type: "leave", senderId: "sender" });
          assert.equal(state.clients.get("sender")!.sessionId, undefined);
        } else {
          state.handleDisconnect("sender");
          assert.equal(state.clients.has("sender"), false);
        }
        const expectedRooms = [
          ...(hasPeer ? [["original-session", ["original-peer"]]] : []),
          ["unrelated-session", ["unrelated-peer"]],
        ];
        const rooms = () => [...state.sessions].map(([id, members]) => [id, [...members]]);
        assert.deepEqual(rooms(), expectedRooms);
        // Preserve departure notices: rejection must not add any delivery attempts.
        const peerNotices = [...(originalPeer?.received ?? [])];
        const peerAttempts = originalPeer?.attempts() ?? 0;
        const unrelatedAttempts = unrelatedPeer.attempts();
        const senderAttempts = sender.attempts();
        const failure = new Error("delayed message storage unavailable");

        rejectSave(failure);
        await assert.doesNotReject(sending);

        assert.equal(errors.mock.callCount(), 1, "The rejected save must be handled and logged");
        assert.equal(errors.mock.calls[0].arguments[1], failure);
        assert.deepEqual(originalPeer?.received ?? [], peerNotices);
        assert.equal(originalPeer?.attempts() ?? 0, peerAttempts);
        assert.deepEqual(unrelatedPeer.received, []);
        assert.equal(unrelatedPeer.attempts(), unrelatedAttempts);
        assert.equal(sender.received.some(value => (value as { type: string }).type === "message"), false);
        if (removal === "disconnect") assert.equal(sender.attempts(), senderAttempts);
        assert.equal(state.clients.get("sender")?.sessionId, undefined);
        assert.equal(state.clients.has("sender"), removal === "leave");
        assert.deepEqual(rooms(), expectedRooms, "A failed save must not recreate an empty room");
        assert.equal(server.getActiveSessionCount(), hasPeer ? 2 : 1);
        assert.equal(save.mock.callCount(), 1, "Departure must not retry persistence");
      });
    }
  }
}

for (const messageType of ["chat", "message", "voice"] as const) {
  test(`${messageType} save failure still notifies the original connected sender`, async (t) => {
    const { state, participant, errors } = fixture(t);
    const sender = participant("sender");
    const peer = participant("peer");
    t.mock.method(messageStorage, "createChatMessage", async () => {
      throw new Error("storage unavailable");
    });

    await state.handleMessage("sender", {
      type: messageType,
      senderId: "sender",
      content: "메시지",
      ...(messageType === "voice" ? { voiceData: { audioData: "dGVzdA==", duration: 2 } } : {}),
    });

    const notification = sender.received[0] as { type: string; error: string; timestamp: string };
    assert.equal(sender.received.length, 1);
    assert.ok(Number.isFinite(Date.parse(notification.timestamp)));
    assert.deepEqual(notification, {
      type: "error",
      error: messageType === "voice" ? "Failed to send voice message" : "Failed to send message",
      timestamp: notification.timestamp,
    });
    assert.deepEqual(peer.received, []);
    assert.deepEqual([...state.sessions.get("session")!], ["sender", "peer"]);
    assert.equal(errors.mock.callCount(), 1);
  });

  for (const hasPeer of [false, true]) {
    test(`${messageType} late save failure cannot reach a reused client ID (peer: ${hasPeer})`, async (t) => {
      const { server, state, participant, errors } = fixture(t);
      const sender = participant("sender", "ok", "original-session");
      const originalPeer = hasPeer
        ? participant("original-peer", "ok", "original-session")
        : undefined;
      const newPeer = participant("new-peer", "ok", "new-session");
      let rejectSave!: (error: Error) => void;
      const pending = new Promise<Awaited<ReturnType<AiccStorage["createChatMessage"]>>>(
        (_resolve, reject) => { rejectSave = reject; },
      );
      const save = t.mock.method(messageStorage, "createChatMessage", () => pending);
      const sending = state.handleMessage("sender", {
        type: messageType,
        senderId: "sender",
        content: "저장 중인 메시지",
        ...(messageType === "voice"
          ? { voiceData: { audioData: "dGVzdA==", duration: 2 } }
          : {}),
      });
      assert.equal(save.mock.callCount(), 1);
      assert.equal(save.mock.calls[0].arguments[0].sessionId, "original-session");

      state.handleDisconnect("sender");
      assert.equal(state.clients.has("sender"), false);
      assert.deepEqual(originalPeer?.received ?? [], hasPeer
        ? [{ type: "user_disconnected", userId: "sender" }]
        : []);
      const replacement = participant("sender", "ok", "new-session");
      const replacementClient = state.clients.get("sender");
      const clientsBefore = [...state.clients.entries()];
      const roomsBefore = [...state.sessions.entries()].map(([id, members]) => [id, [...members]]);
      const originalNotices = [...(originalPeer?.received ?? [])];

      rejectSave(new Error("storage unavailable"));
      await sending;

      assert.deepEqual(replacement.received, [], "Old save errors must not reach the replacement connection");
      assert.equal(replacement.attempts(), 0);
      assert.deepEqual(sender.received, []);
      assert.deepEqual(newPeer.received, []);
      assert.deepEqual(originalPeer?.received ?? [], originalNotices);
      assert.equal(state.clients.get("sender"), replacementClient);
      assert.deepEqual([...state.clients.entries()], clientsBefore);
      assert.deepEqual(
        [...state.sessions.entries()].map(([id, members]) => [id, [...members]]),
        roomsBefore,
      );
      assert.equal(state.sessions.has("original-session"), hasPeer);
      assert.deepEqual([...(state.sessions.get("original-session") ?? [])], hasPeer ? ["original-peer"] : []);
      assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer", "sender"]);
      assert.equal(server.getActiveSessionCount(), hasPeer ? 2 : 1);
      assert.equal(save.mock.callCount(), 1);
      assert.equal(errors.mock.callCount(), 1, "The storage failure must still be logged");
    });
  }
}

for (const messageType of ["chat", "message", "voice"] as const) {
  test(`${messageType} save rejected after server shutdown cannot notify or restore rooms`, async (t) => {
    const { server, state, participant, errors } = fixture(t);
    const participants = [
      participant("sender"),
      participant("peer"),
      participant("unrelated", "ok", "other-session"),
    ];
    let rejectSave!: (error: Error) => void;
    const pending = new Promise<Awaited<ReturnType<AiccStorage["createChatMessage"]>>>(
      (_resolve, reject) => { rejectSave = reject; },
    );
    const save = t.mock.method(messageStorage, "createChatMessage", () => pending);
    const sending = state.handleMessage("sender", {
      type: messageType,
      senderId: "sender",
      content: "종료 전 저장",
      ...(messageType === "voice"
        ? { voiceData: { audioData: "dGVzdA==", duration: 2 } }
        : {}),
    });
    assert.equal(save.mock.callCount(), 1, "Shutdown must occur while persistence is pending");
    assert.equal(state.clients.size, 3);
    assert.equal(state.sessions.size, 2);

    // Exercise whole-server shutdown, not leave or per-client disconnect.
    server.close();
    const assertShutdown = () => {
      assert.equal(state.clients.size, 0);
      assert.equal(state.sessions.size, 0);
      assert.equal(server.getActiveClientCount(), 0);
      assert.equal(server.getActiveSessionCount(), 0);
      for (const client of participants) {
        assert.equal(client.terminations(), 1);
        assert.equal(client.attempts(), 0, "Even a send attempt after shutdown is forbidden");
        assert.deepEqual(client.received, []);
      }
    };
    assertShutdown();
    const failure = new Error("storage failed after server shutdown");
    rejectSave(failure);
    await assert.doesNotReject(sending);
    // Let detached rejections surface through node:test's unhandled-rejection detection.
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(errors.mock.callCount(), 1);
    assert.equal(errors.mock.calls[0].arguments[1], failure);
    assert.equal(save.mock.callCount(), 1, "Shutdown must not retry the failed save");
    assertShutdown();
    server.close();
    assertShutdown();
  });
}

test("authentication completing after server shutdown cannot register a connection", async (t) => {
  // Keep network timers real; the token-expiry timer must not keep this test alive.
  const originalSetTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (...args: Parameters<typeof setTimeout>) =>
    originalSetTimeout(...args).unref());
  const app = express();
  const http = createServer(app);
  const server = new Server(http);
  const state = server as unknown as Internals;
  let release!: (user: Awaited<ReturnType<AiccStorage["getUser"]>>) => void;
  let started!: () => void;
  const lookupStarted = new Promise<void>(resolve => { started = resolve; });
  const pending = new Promise<Awaited<ReturnType<AiccStorage["getUser"]>>>(resolve => {
    release = resolve;
  });
  t.mock.method(testStorage, "getUser", () => { started(); return pending; });
  app.use((req, _res, next) => {
    req.user = { id: "shutdown-user" } as Express.User;
    next();
  });
  app.use("/api/aicc", isolatedRouter(testStorage as AiccStorage, () => server));
  http.on("upgrade", (request, socket, head) => server.handleUpgrade(request, socket, head));
  let ws: WebSocket | undefined;
  t.after(async () => {
    release(undefined);
    ws?.terminate();
    server.close();
    await new Promise<void>((resolve, reject) =>
      http.close(error => error ? reject(error) : resolve()));
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/aicc/ws-token`, { method: "POST" });
  assert.equal(response.status, 200);
  const { wsUrl } = await response.json();
  ws = new WebSocket(`ws://127.0.0.1:${address.port}${wsUrl}`);
  const received: unknown[] = [];
  ws.on("message", data => received.push(data));
  await Promise.all([
    once(ws, "open", { signal: AbortSignal.timeout(3000) }),
    lookupStarted,
  ]);
  const wss = (server as unknown as { wss: import("ws").WebSocketServer }).wss;
  const transport = [...wss.clients][0];
  assert.ok(transport);
  const send = t.mock.method(transport, "send");
  const closed = once(ws, "close", { signal: AbortSignal.timeout(3000) });
  const serverClosed = once(wss, "close", { signal: AbortSignal.timeout(3000) });
  server.close();
  await Promise.all([closed, serverClosed]);
  release({ id: "shutdown-user", isActive: "true" } as Awaited<ReturnType<AiccStorage["getUser"]>>);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(ws.readyState, WebSocket.CLOSED);
  assert.equal(send.mock.callCount(), 0);
  assert.deepEqual(received, []);
  assert.equal(state.clients.size, 0);
  assert.equal(state.sessions.size, 0);
});

for (const messageType of ["text", "voice"] as const) {
  test(`${messageType} saves completing out of order stay in their original sessions`, async (t) => {
    const { state, participant, errors } = fixture(t);
    const moving = participant("moving", "ok", "first-session");
    const firstPeer = participant("first-peer", "ok", "first-session");
    const secondPeer = participant("second-peer", "ok", "second-session");
    const voiceData = { audioData: "c2Vjb25k", duration: 3 };
    const contents = ["첫 상담 메시지", "두 번째 상담 메시지"];
    type StoredMessage = Awaited<ReturnType<AiccStorage["createChatMessage"]>>;
    const finishSaves: Array<(message: StoredMessage) => void> = [];
    const pendingSaves = [0, 1].map(() => new Promise<StoredMessage>((resolve) => {
      finishSaves.push(resolve);
    }));
    let saveIndex = 0;
    const save = t.mock.method(messageStorage, "createChatMessage", () => pendingSaves[saveIndex++]);
    const makePayload = (index: number) => ({
      type: messageType === "text" ? "message" as const : "voice" as const,
      senderId: "moving",
      senderName: "참여자",
      content: contents[index],
      ...(messageType === "voice" ? { voiceData } : {}),
    });

    const firstSending = state.handleMessage("moving", makePayload(0));
    assert.equal(save.mock.callCount(), 1);
    assert.equal(save.mock.calls[0].arguments[0].sessionId, "first-session");

    await state.handleMessage("moving", { type: "join", sessionId: "second-session" });
    assert.equal(state.clients.get("moving")!.sessionId, "second-session");
    moving.received.length = 0;
    firstPeer.received.length = 0;
    secondPeer.received.length = 0;

    const secondSending = state.handleMessage("moving", makePayload(1));
    assert.equal(save.mock.callCount(), 2);
    assert.equal(save.mock.calls[1].arguments[0].sessionId, "second-session");

    const storedFor = (index: number, sessionId: string): StoredMessage => ({
      ...save.mock.calls[index].arguments[0],
      id: `saved-${index}`,
      sessionId,
      senderType: "customer",
      voiceData: messageType === "voice" ? voiceData : null,
      aiMetadata: null,
      createdAt: new Date(index),
    }) as StoredMessage;

    // Complete the newer room's save first, then the older room's save.
    finishSaves[1](storedFor(1, "second-session"));
    await secondSending;
    finishSaves[0](storedFor(0, "first-session"));
    await firstSending;

    const expectedMessage = (index: number, sessionId: string) => ({
      type: "message",
      message: {
        id: `saved-${index}`,
        sessionId,
        senderType: "customer",
        senderId: "moving",
        senderName: "참여자",
        messageType,
        content: messageType === "voice" ? "[음성 메시지]" : contents[index],
        voiceData: messageType === "voice" ? voiceData : null,
        aiMetadata: null,
        isRead: "false",
        createdAt: new Date(index).toISOString(),
      },
    });
    const firstMessage = expectedMessage(0, "first-session");
    const secondMessage = expectedMessage(1, "second-session");

    assert.deepEqual(firstPeer.received, [firstMessage]);
    assert.deepEqual(secondPeer.received, [secondMessage]);
    assert.deepEqual(moving.received, [secondMessage]);
    assert.equal(firstPeer.received.length, 1);
    assert.equal(secondPeer.received.length, 1);
    assert.equal(moving.received.length, 1);
    assert.deepEqual(
      save.mock.calls.map((call) => call.arguments[0].sessionId),
      ["first-session", "second-session"],
    );
    assert.deepEqual(
      [firstMessage.message.sessionId, secondMessage.message.sessionId],
      ["first-session", "second-session"],
    );
    assert.equal(errors.mock.callCount(), 0);
  });
}

// Keep this separate from room moves: saves on one unchanged connection must
// settle independently, even when text and voice share the same room.
for (const textType of ["chat", "message"] as const) {
  for (const failedType of ["text", "voice"] as const) {
    for (const failureFirst of [true, false]) {
      test(`same-room mixed saves (${textType}, failed ${failedType}, failure first: ${failureFirst}) preserve delivery and membership`, async (t) => {
        const { server, state, participant, errors } = fixture(t);
        const sender = participant("sender");
        const peer = participant("peer");
        const outsider = participant("outsider", "ok", "other-session");
        const clientsBefore = [...state.clients];
        const rooms = () => [...state.sessions].map(([id, members]) => [id, [...members]]);
        const roomsBefore = rooms();
        const voiceData = { audioData: "dGVzdA==", duration: 2 };
        type StoredMessage = Awaited<ReturnType<AiccStorage["createChatMessage"]>>;
        const gates = [0, 1, 2].map(() => {
          let resolve!: (value: StoredMessage) => void;
          let reject!: (error: Error) => void;
          const promise = new Promise<StoredMessage>((yes, no) => {
            resolve = yes;
            reject = no;
          });
          return { promise, resolve, reject };
        });
        let saveIndex = 0;
        const save = t.mock.method(messageStorage, "createChatMessage", () => gates[saveIndex++].promise);
        const payload = (type: "text" | "voice", content: string) => ({
          type: type === "text" ? textType : "voice" as const,
          senderId: "sender",
          senderName: "참여자",
          ...(type === "voice" ? { voiceData } : { content }),
        });
        const sends = [
          state.handleMessage("sender", payload("text", "첫 텍스트")),
          state.handleMessage("sender", payload("voice", "")),
        ];
        const inputFor = (type: "text" | "voice", content: string) => ({
          sessionId: "session", senderType: "customer",
          senderId: "sender", senderName: "참여자", messageType: type,
          content: type === "voice" ? "[음성 메시지]" : content,
          ...(type === "voice" ? { voiceData } : {}),
          isRead: "false",
        });
        assert.deepEqual(save.mock.calls.map(call => call.arguments), [
          [inputFor("text", "첫 텍스트")], [inputFor("voice", "")],
        ]);
        const stored = (index: number): StoredMessage => ({
          ...save.mock.calls[index].arguments[0],
          id: `mixed-${index}`,
          voiceData: index === 1 ? voiceData : null,
          aiMetadata: null,
          createdAt: new Date(index),
        }) as StoredMessage;
        const frame = (index: number) => ({
          type: "message",
          message: { ...stored(index), createdAt: new Date(index).toISOString() },
        });
        const expectedSender: unknown[] = [];
        const expectedPeer: unknown[] = [];
        const check = () => {
          const senderFrames = sender.received.map(value => {
            const message = value as { type: string; timestamp?: string };
            if (message.type !== "error") return value;
            assert.equal(typeof message.timestamp, "string");
            assert.ok(Number.isFinite(Date.parse(message.timestamp!)));
            const { timestamp, ...errorFrame } = message;
            return errorFrame;
          });
          assert.deepEqual(senderFrames, expectedSender);
          assert.deepEqual(peer.received, expectedPeer);
          assert.deepEqual(outsider.received, []);
          assert.equal(sender.attempts(), expectedSender.length);
          assert.equal(peer.attempts(), expectedPeer.length);
          assert.equal(outsider.attempts(), 0);
          assert.deepEqual(rooms(), roomsBefore);
          assert.equal(server.getActiveClientCount(), 3);
          assert.equal(server.getActiveSessionCount(), 2);
          for (const [id, client] of clientsBefore) {
            assert.equal(state.clients.get(id), client);
            assert.equal(client.sessionId, id === "outsider" ? "other-session" : "session");
          }
        };
        check();
        const failedIndex = failedType === "text" ? 0 : 1;
        const successIndex = 1 - failedIndex;
        const failure = new Error("one mixed save failed");
        for (const index of failureFirst ? [failedIndex, successIndex] : [successIndex, failedIndex]) {
          if (index === failedIndex) {
            gates[index].reject(failure);
            expectedSender.push({
              type: "error",
              error: failedType === "voice" ? "Failed to send voice message" : "Failed to send message",
            });
          } else {
            gates[index].resolve(stored(index));
            expectedSender.push(frame(index));
            expectedPeer.push(frame(index));
          }
          await assert.doesNotReject(sends[index]);
          check();
        }
        assert.equal(errors.mock.callCount(), 1);
        assert.equal(errors.mock.calls[0].arguments[1], failure);
        assert.equal(save.mock.callCount(), 2, "Neither save is retried automatically");

        const following = state.handleMessage("sender", payload("text", "후속 텍스트"));
        assert.equal(save.mock.callCount(), 3);
        assert.deepEqual(save.mock.calls[2].arguments, [inputFor("text", "후속 텍스트")]);
        check(); // The follow-up must also wait for persistence.
        gates[2].resolve(stored(2));
        await assert.doesNotReject(following);
        expectedSender.push(frame(2));
        expectedPeer.push(frame(2));
        check();
        assert.equal(errors.mock.callCount(), 1);
        assert.equal(save.mock.callCount(), 3);
      });
    }
  }
}

test("real heartbeat mixes synchronous ping throw with held reverse transport errors without losing the survivor", { timeout: 10000 }, async (t) => {
  const { server, state, connect, event, closed } = await authenticatedNetworkFixture(t);
  const errors = t.mock.method(console, "error", () => {});
  // Put the immediate failure between delayed writes: neither side of the
  // synchronous throw may prevent the rest of this interval from running.
  const first = { ...await connect("mixed-delayed-first"), sessionId: "mixed-delayed-first" };
  const immediate = { ...await connect("mixed-immediate"), sessionId: "mixed-immediate" };
  const last = { ...await connect("mixed-delayed-last"), sessionId: "mixed-delayed-last" };
  const healthy = await connect("mixed-survivor");
  const failed = [first, immediate, last].map(connection => ({
    ...connection,
    failure: new Error(`injected mixed ping failure: ${connection.sessionId}`),
    terminate: t.mock.method(connection.serverWs, "terminate"),
    completed: Promise.all([closed(connection.serverWs), closed(connection.ws)]),
  }));
  const clientDeletes = t.mock.method(state.clients, "delete");
  const roomDeletes = t.mock.method(state.sessions, "delete");
  const immediatePing = t.mock.method(immediate.serverWs, "ping", () => {
    throw failed[1].failure;
  });
  const held: { id: string; complete: () => void; duplicate: () => void }[] = [];
  const completionOrder: string[] = [];
  for (const connection of [failed[0], failed[2]]) {
    // Keep the production ping/sender path for delayed failures; only hold
    // completion of the actual transport write, unlike the immediate throw.
    const transport = connection.serverWs as unknown as {
      _socket: { write: (...args: any[]) => unknown };
      _sender: { onerror(error: Error): void };
    };
    const originalWrite = transport._socket.write;
    let awaitingPayload = false;
    transport._socket.write = function (frame: unknown, ...args: unknown[]) {
      if (Buffer.isBuffer(frame) && frame.length > 0 && (frame[0] & 0x0f) === 0x09) {
        awaitingPayload = true;
        return true;
      }
      if (awaitingPayload) {
        awaitingPayload = false;
        const callback = args.find(argument => typeof argument === "function") as
          ((error?: Error) => void) | undefined;
        assert.ok(callback, "real ping write must provide a completion callback");
        held.push({
          id: connection.id,
          complete: () => {
            completionOrder.push(connection.id);
            transport._sender.onerror(connection.failure);
            callback(connection.failure);
          },
          duplicate: () => callback(connection.failure),
        });
        return true;
      }
      return Reflect.apply(originalWrite, this, [frame, ...args]);
    };
    t.after(() => { transport._socket.write = originalWrite; });
  }

  let healthyPings = 0;
  healthy.ws.on("ping", data => { healthyPings++; healthy.ws.pong(data); });
  const firstPong = event(healthy.serverWs, "pong");
  assert.doesNotThrow(() => t.mock.timers.tick(30000));
  assert.equal(immediatePing.mock.callCount(), 1);
  assert.deepEqual(held.map(write => write.id), [first.id, last.id]);
  assert.equal(clientDeletes.mock.callCount(), 1);
  assert.equal(roomDeletes.mock.callCount(), 1);
  assert.equal(state.clients.has(immediate.id), false);
  assert.equal(failed[1].terminate.mock.callCount(), 1);
  await Promise.all([firstPong, failed[1].completed]);
  assert.deepEqual(completionOrder, [], "delayed failures must still be pending");
  assert.equal(server.getActiveClientCount(), 3);
  assert.equal(server.getActiveSessionCount(), 3);

  const removed = new Set([immediate.id]);
  for (const write of [...held].reverse()) {
    write.complete();
    write.duplicate();
    removed.add(write.id);
    for (const connection of failed) {
      assert.equal(state.clients.has(connection.id), !removed.has(connection.id));
      assert.deepEqual([...(state.sessions.get(connection.sessionId) ?? [])],
        removed.has(connection.id) ? [] : [connection.id]);
      assert.equal(connection.terminate.mock.callCount(), removed.has(connection.id) ? 1 : 0);
    }
    assert.equal(clientDeletes.mock.callCount(), removed.size);
    assert.equal(roomDeletes.mock.callCount(), removed.size);
    assert.equal(state.clients.get(healthy.id)!.isAlive, true);
  }
  assert.deepEqual(completionOrder, [last.id, first.id]);
  await Promise.all(failed.map(connection => connection.completed));
  for (const write of held) write.duplicate();

  const nextPong = event(healthy.serverWs, "pong");
  t.mock.timers.tick(30000);
  await nextPong;
  for (const write of held) write.duplicate();
  assert.equal(healthyPings, 2, "the survivor must respond in both actual network cycles");
  assert.equal(healthy.ws.readyState, WebSocket.OPEN);
  assert.equal(state.clients.get(healthy.id)!.isAlive, true);
  assert.equal(server.getActiveClientCount(), 1);
  assert.equal(server.getActiveSessionCount(), 1);
  assert.deepEqual([...state.sessions.get("mixed-survivor")!], [healthy.id]);
  const joined = event(healthy.ws, "message");
  healthy.ws.send(JSON.stringify({ type: "join", sessionId: "mixed-survivor" }));
  const [joinedData] = await joined;
  assert.equal(JSON.parse(joinedData.toString()).type, "joined");
  const message = event(healthy.ws, "message");
  const marker = { type: "session_started", sessionId: "mixed-survivor" };
  server.broadcastToSession("mixed-survivor", marker);
  const [data] = await message;
  assert.deepEqual(JSON.parse(data.toString()), marker);

  assert.equal(immediatePing.mock.callCount(), 1);
  assert.equal(clientDeletes.mock.callCount(), 3);
  assert.equal(roomDeletes.mock.callCount(), 3);
  for (const connection of failed) {
    assert.equal(connection.ws.readyState, WebSocket.CLOSED);
    assert.equal(connection.terminate.mock.callCount(), 1);
    assert.equal(clientDeletes.mock.calls.filter(call => call.arguments[0] === connection.id).length, 1);
    assert.equal(roomDeletes.mock.calls.filter(call => call.arguments[0] === connection.sessionId).length, 1);
    const pingErrors = errors.mock.calls.filter(call =>
      call.arguments[0] === "[AICC WebSocket] Heartbeat ping failed:" &&
      call.arguments[1].clientId === connection.id);
    assert.deepEqual(pingErrors.map(call => call.arguments), [[
      "[AICC WebSocket] Heartbeat ping failed:",
      { clientId: connection.id, sessionId: connection.sessionId },
      connection.failure,
    ]], "late duplicate callbacks must not report the same failure again");
  }
});

test("mixed real ping writes completed in reverse order preserve pong responders in a shared room", { timeout: 10000 }, async (t) => {
  const { server, state, connect, event, closed } = await authenticatedNetworkFixture(t);
  const errors = t.mock.method(console, "error", () => {});
  const sessionId = "mixed-heartbeat-room";
  const connections = [];
  for (const fails of [false, true, false, true]) {
    connections.push({ ...await connect(sessionId), fails });
  }
  const clientDeletes = t.mock.method(state.clients, "delete");
  const roomDeletes = t.mock.method(state.sessions, "delete");
  const heldWrites: { id: string; complete: () => Promise<void> }[] = [];
  const completionOrder: string[] = [];
  const observations = connections.map(connection => {
    const { serverWs, ws, id, fails } = connection;
    const terminate = t.mock.method(serverWs, "terminate");
    const messages: unknown[] = [];
    ws.on("message", data => {
      const message = JSON.parse(data.toString());
      // Earlier joins may still be in flight when observation starts.
      if (message.type !== "user_joined") messages.push(message);
    });
    let pings = 0;
    ws.on("ping", () => { pings++; });
    const failure = new Error(`mixed ping failure ${id}`);
    const completed = fails
      ? Promise.all([event(serverWs, "error"), closed(serverWs), closed(ws)])
      : Promise.resolve();
    const transport = serverWs as unknown as {
      _socket: { write: (...args: any[]) => unknown };
      _sender: { onerror(error: Error): void };
    };
    const originalWrite = transport._socket.write;
    let header: unknown[] | undefined;
    let intercepted = false;
    // Keep the production ping and sender; hold only the first transport write.
    transport._socket.write = function (frame: unknown, ...args: unknown[]) {
      if (!intercepted && Buffer.isBuffer(frame) && frame.length > 0 &&
          (frame[0] & 0x0f) === 0x09) {
        intercepted = true;
        header = [frame, ...args];
        return true;
      }
      if (header) {
        const savedHeader = header;
        header = undefined;
        const callback = args.find(argument => typeof argument === "function") as
          ((error?: Error) => void) | undefined;
        assert.ok(callback, "the real ping payload must carry a completion callback");
        const socket = this;
        heldWrites.push({
          id,
          async complete() {
            completionOrder.push(id);
            if (fails) {
              transport._sender.onerror(failure);
              callback(failure);
            } else {
              // Deliver the actual frame and report its real write result, but
              // deliberately leave pong under the client's explicit control.
              await new Promise<void>((resolve, reject) => {
                Reflect.apply(originalWrite, socket, savedHeader);
                Reflect.apply(originalWrite, socket, [frame, ...args.map(argument =>
                  argument === callback ? (error?: Error) => {
                    callback(error);
                    if (error) reject(error);
                    else resolve();
                  } : argument)]);
              });
            }
          },
        });
        return true;
      }
      return Reflect.apply(originalWrite, this, [frame, ...args]);
    };
    t.after(() => { transport._socket.write = originalWrite; });
    return { ...connection, terminate, messages, completed, pings: () => pings };
  });

  t.mock.timers.tick(30000);
  const registrationOrder = connections.map(connection => connection.id);
  assert.deepEqual(heldWrites.map(write => write.id), registrationOrder);
  assert.deepEqual(completionOrder, []);
  assert.equal(clientDeletes.mock.callCount(), 0);
  for (const { id } of connections) assert.equal(state.clients.get(id)!.isAlive, false);

  const removed = new Set<string>();
  const responded = new Set<string>();
  for (const write of [...heldWrites].reverse()) {
    const connection = observations.find(connection => connection.id === write.id)!;
    const ping = connection.fails ? undefined : event(connection.ws, "ping");
    await write.complete();
    if (connection.fails) {
      await connection.completed;
      removed.add(connection.id);
      assert.equal(connection.ws.readyState, WebSocket.CLOSED);
    } else {
      await ping;
      assert.equal(state.clients.get(connection.id)!.isAlive, false,
        "a successful write callback and delivered ping must not substitute for pong");
      const pong = event(connection.serverWs, "pong");
      connection.ws.pong();
      await pong;
      responded.add(connection.id);
    }
    const remaining = registrationOrder.filter(id => !removed.has(id));
    assert.deepEqual([...state.clients.keys()], remaining);
    assert.deepEqual([...state.sessions.get(sessionId)!], remaining);
    assert.equal(server.getActiveClientCount(), remaining.length);
    assert.equal(server.getActiveSessionCount(), 1);
    assert.equal(clientDeletes.mock.callCount(), removed.size);
    assert.equal(roomDeletes.mock.callCount(), 0, "the shared room must never be removed");
    for (const id of remaining) {
      assert.equal(state.clients.get(id)!.isAlive, responded.has(id),
        "one completion must not change another connection's liveness");
    }
  }
  assert.deepEqual(completionOrder, [...registrationOrder].reverse());
  const survivors = observations.filter(connection => !connection.fails);
  const nextPongs = survivors.map(connection => {
    connection.ws.on("ping", data => connection.ws.pong(data));
    return event(connection.serverWs, "pong");
  });
  t.mock.timers.tick(30000);
  for (const { id } of survivors) assert.equal(state.clients.get(id)!.isAlive, false);
  await Promise.all(nextPongs);
  const marker = { type: "session_started", sessionId };
  const delivered = survivors.map(connection => event(connection.ws, "message"));
  server.broadcastToSession(sessionId, marker);
  for (const [data] of await Promise.all(delivered)) {
    assert.deepEqual(JSON.parse(data.toString()), marker);
  }
  for (const connection of observations) {
    assert.equal(connection.terminate.mock.callCount(), connection.fails ? 1 : 0);
    assert.equal(connection.pings(), connection.fails ? 0 : 2);
    assert.equal(clientDeletes.mock.calls.filter(call => call.arguments[0] === connection.id).length,
      connection.fails ? 1 : 0);
    if (!connection.fails) {
      assert.equal(connection.ws.readyState, WebSocket.OPEN);
      assert.equal(state.clients.get(connection.id)!.isAlive, true);
      assert.deepEqual(connection.messages, [
        { type: "user_disconnected" }, { type: "user_disconnected" }, marker,
      ], "each failed peer must notify surviving participants exactly once");
    }
  }
  assert.equal(errors.mock.calls.filter(call =>
    call.arguments[0] === "[AICC WebSocket] Heartbeat ping failed:").length, 2);
  assert.equal(server.getActiveClientCount(), 2);
  assert.equal(server.getActiveSessionCount(), 1);
  assert.deepEqual([...state.sessions.get(sessionId)!], survivors.map(connection => connection.id));
  assert.equal(clientDeletes.mock.callCount(), 2);
  assert.equal(roomDeletes.mock.callCount(), 0);
});

for (const hasPeer of [false, true]) {
  test(`disconnect during session creation cannot restore membership (peer: ${hasPeer})`, async (t) => {
    const { server, state, participant } = fixture(t);
    const moving = participant("moving", "ok", "old-session");
    const oldPeer = hasPeer ? participant("old-peer", "ok", "old-session") : undefined;
    const saving = delayedSessionCreation(t);

    const joining = state.handleMessage("moving", { type: "join", senderId: "moving" });
    assert.equal(saving.create.mock.callCount(), 1);
    assert.equal(state.clients.get("moving")!.sessionId, "old-session");
    state.handleDisconnect("moving");
    const activeSessions = server.getActiveSessionCount();
    const memberships = [...state.sessions].map(([id, members]) => [id, [...members]]);
    const peerMessages = [...(oldPeer?.received ?? [])];

    saving.resolve({ id: "created-session" } as ChatSession);
    await joining;

    assert.equal(state.clients.has("moving"), false);
    assert.equal(server.getActiveClientCount(), hasPeer ? 1 : 0);
    assert.equal(server.getActiveSessionCount(), activeSessions);
    assert.equal(activeSessions, hasPeer ? 1 : 0);
    assert.deepEqual([...state.sessions].map(([id, members]) => [id, [...members]]), memberships);
    assert.equal(state.sessions.has("created-session"), false);
    assert.deepEqual(saving.close.mock.calls.map(call => call.arguments), [["created-session"]]);
    assert.deepEqual((await testStorage.getActiveChatSessions()).map(session => session.id), ["old-session"]);
    assert.equal(saving.records.get("created-session")!.status, "closed");
    assert.ok(saving.records.get("created-session")!.endedAt instanceof Date);
    assert.deepEqual(moving.received, []);
    assert.deepEqual(oldPeer?.received ?? [], peerMessages);
  });
}

for (const leaveType of ["leave", "end_session"] as const) {
  for (const membership of ["none", "alone", "with-peer"] as const) {
    test(`${leaveType} during session creation cancels pending membership (${membership})`, async (t) => {
      const { server, state, participant } = fixture(t);
      const moving = participant("moving", "ok", "old-session");
      const client = state.clients.get("moving")!;
      if (membership === "none") {
        state.sessions.delete("old-session");
        client.sessionId = undefined;
      }
      const peer = membership === "with-peer"
        ? participant("old-peer", "ok", "old-session") : undefined;
      const saving = delayedSessionCreation(t);
      const joining = state.handleMessage("moving", { type: "join", senderId: "moving" });
      assert.equal(saving.create.mock.callCount(), 1);

      await state.handleMessage("moving", { type: leaveType, senderId: "moving" });
      assert.equal(client.ws.readyState, WebSocket.OPEN);
      assert.equal(client.sessionId, undefined);
      const memberships = [...state.sessions].map(([id, members]) => [id, [...members]]);
      const peerMessages = [...(peer?.received ?? [])];
      const activeRooms = server.getActiveSessionCount();
      assert.equal(activeRooms, peer ? 1 : 0);

      saving.resolve({ id: "created-session" } as ChatSession);
      await joining;

      assert.equal(state.clients.get("moving"), client);
      assert.equal(client.sessionId, undefined);
      assert.equal(server.getActiveClientCount(), peer ? 2 : 1);
      assert.equal(server.getActiveSessionCount(), activeRooms);
      assert.deepEqual([...state.sessions].map(([id, members]) => [id, [...members]]), memberships);
      assert.equal(state.sessions.has("created-session"), false);
      assert.deepEqual(moving.received, []);
      assert.deepEqual(peer?.received ?? [], peerMessages);
      assert.equal(saving.close.mock.callCount(), 0);
      assert.equal(saving.records.get("created-session")!.status, "active");

      // Cancellation belongs to earlier requests, not the still-open connection.
      await state.handleMessage("moving", {
        type: "join", sessionId: "retry-session", senderId: "moving",
      });
      assert.equal(client.sessionId, "retry-session");
      assert.deepEqual([...state.sessions.get("retry-session")!], ["moving"]);
      assert.deepEqual(moving.received, [{
        type: "joined", sessionId: "retry-session", message: "채팅에 참여했습니다",
      }]);
    });
  }
}

for (const nextType of ["join", "agent_join", "create"] as const) {
  test(`delayed creation cannot override newer ${nextType} participation`, async (t) => {
    const { server, state, participant } = fixture(t);
    const moving = participant("moving", "ok", "old-session");
    const oldPeer = participant("old-peer", "ok", "old-session");
    const newPeer = participant("new-peer", "ok", "new-session");
    const saving = delayedSessionCreation(t);
    const first = state.handleMessage("moving", {
      type: "join", senderId: "stale-user", senderName: "이전 참여자",
    });
    assert.equal(saving.create.mock.callCount(), 1);
    assert.equal(state.clients.get("moving")!.sessionId, "old-session");

    let completeLatest!: (session: ChatSession) => void;
    if (nextType === "create") {
      const pending = new Promise<ChatSession>(resolve => { completeLatest = resolve; });
      saving.create.mock.mockImplementation(() => pending);
    }
    const latest = state.handleMessage("moving", {
      type: nextType === "agent_join" ? "agent_join" : "join",
      ...(nextType === "create" ? {} : { sessionId: "new-session" }),
      senderId: "latest-user", senderName: "최신 참여자",
    });
    if (nextType === "create") {
      assert.equal(saving.create.mock.callCount(), 2);
      assert.equal(state.clients.get("moving")!.sessionId, "old-session");
      assert.deepEqual(moving.received, []);
      const session = { id: "new-session", status: "active" } as ChatSession;
      saving.records.set(session.id, session);
      completeLatest(session);
    }
    await latest;
    const expectedNotice = nextType === "agent_join"
      ? { type: "agent_joined", agentId: "latest-user", agentName: "최신 참여자" }
      : { type: "user_joined", userId: "latest-user", userName: "최신 참여자" };
    const expectedReply = nextType === "agent_join" ? expectedNotice
      : { type: "joined", sessionId: "new-session", message: "채팅에 참여했습니다" };
    assert.deepEqual(moving.received, [expectedReply]);
    assert.deepEqual(newPeer.received, [expectedNotice]);
    const latestClient = { ...state.clients.get("moving")! };

    saving.resolve({ id: "stale-session" } as ChatSession);
    await first;

    assert.deepEqual(state.clients.get("moving"), latestClient);
    assert.equal(state.clients.get("moving")!.sessionId, "new-session");
    assert.deepEqual([...state.sessions].map(([id, members]) => [id, [...members]]), [
      ["old-session", ["old-peer"]], ["new-session", ["new-peer", "moving"]],
    ]);
    assert.equal(server.getActiveClientCount(), 3);
    assert.equal(server.getActiveSessionCount(), 2);
    assert.deepEqual(saving.close.mock.calls.map(call => call.arguments), [["stale-session"]]);
    assert.equal(saving.records.get("stale-session")!.status, "closed");
    assert.deepEqual(moving.received, [expectedReply]);
    assert.deepEqual(newPeer.received, [expectedNotice]);
    assert.deepEqual(oldPeer.received, []);
    server.broadcastToSession("stale-session", { type: "stale_notice" });
    server.broadcastToSession("old-session", { type: "old_notice" });
    server.broadcastToSession("new-session", { type: "latest_notice" });
    assert.deepEqual(moving.received, [expectedReply, { type: "latest_notice" }]);
    assert.deepEqual(newPeer.received, [expectedNotice, { type: "latest_notice" }]);
    assert.deepEqual(oldPeer.received, [{ type: "old_notice" }]);
  });
}

test("a closing connection cannot join after session creation completes", async (t) => {
  const { server, state, participant } = fixture(t);
  const moving = participant("moving", "ok", "old-session");
  const saving = delayedSessionCreation(t);
  const joining = state.handleMessage("moving", { type: "join", senderId: "moving" });
  state.clients.get("moving")!.ws.readyState = WebSocket.CLOSING;

  saving.resolve({ id: "created-session" } as ChatSession);
  await joining;

  assert.deepEqual([...state.sessions.get("old-session")!], ["moving"]);
  assert.equal(state.clients.get("moving")!.sessionId, "old-session");
  assert.equal(state.sessions.has("created-session"), false);
  assert.equal(server.getActiveSessionCount(), 1);
  assert.deepEqual(saving.close.mock.calls.map(call => call.arguments), [["created-session"]]);
  assert.deepEqual((await testStorage.getActiveChatSessions()).map(session => session.id), ["old-session"]);
  assert.deepEqual(moving.received, []);
});

test("failed session creation preserves existing membership and reports an error", async (t) => {
  const { server, state, participant } = fixture(t);
  const moving = participant("moving", "ok", "old-session");
  const oldPeer = participant("old-peer", "ok", "old-session");
  const saving = delayedSessionCreation(t);
  const joining = state.handleMessage("moving", { type: "join", senderId: "new-user" });
  assert.deepEqual([...state.sessions.get("old-session")!], ["moving", "old-peer"]);

  saving.reject(new Error("storage unavailable"));
  await joining;

  assert.equal(state.clients.get("moving")!.sessionId, "old-session");
  assert.equal(state.clients.get("moving")!.userId, "moving");
  assert.deepEqual([...state.sessions.get("old-session")!], ["moving", "old-peer"]);
  assert.equal(server.getActiveSessionCount(), 1);
  assert.equal(server.getActiveClientCount(), 2);
  assert.equal(saving.close.mock.callCount(), 0);
  assert.deepEqual((await testStorage.getActiveChatSessions()).map(session => session.id), ["old-session"]);
  assert.equal(moving.received.length, 1);
  assert.equal((moving.received[0] as { type: string }).type, "error");
  assert.equal((moving.received[0] as { error: string }).error, "Failed to create chat session");
  assert.deepEqual(oldPeer.received, []);
  server.broadcastToSession("old-session", { type: "still_joined" });
  assert.deepEqual(moving.received[1], { type: "still_joined" });
});

test("successful session creation moves a still-connected participant only after saving", async (t) => {
  const { server, state, participant } = fixture(t);
  const moving = participant("moving", "ok", "old-session");
  const saving = delayedSessionCreation(t);
  const joining = state.handleMessage("moving", {
    type: "join", senderId: "moving", senderName: "참여자",
  });
  assert.deepEqual(saving.create.mock.calls[0].arguments, [{
    userId: "moving", userName: "참여자", status: "active",
  }]);
  assert.deepEqual([...state.sessions.get("old-session")!], ["moving"]);
  assert.deepEqual(moving.received, []);

  saving.resolve({ id: "created-session" } as ChatSession);
  await joining;

  assert.equal(state.clients.get("moving")!.sessionId, "created-session");
  assert.equal(state.sessions.has("old-session"), false);
  assert.deepEqual([...state.sessions.get("created-session")!], ["moving"]);
  assert.equal(server.getActiveSessionCount(), 1);
  assert.equal(saving.close.mock.callCount(), 0);
  assert.deepEqual((await testStorage.getActiveChatSessions()).map(session => session.id),
    ["old-session", "created-session"]);
  assert.deepEqual(moving.received, [{
    type: "joined", sessionId: "created-session", message: "채팅에 참여했습니다",
  }]);
});

test("abandoned session cleanup failure is logged without restoring membership", async (t) => {
  const { server, state, participant, errors } = fixture(t);
  const moving = participant("moving", "ok", "old-session");
  const saving = delayedSessionCreation(t);
  saving.close.mock.mockImplementation(async () => { throw new Error("close unavailable"); });
  const joining = state.handleMessage("moving", { type: "join", senderId: "moving" });
  state.handleDisconnect("moving");
  saving.resolve({ id: "created-session" } as ChatSession);
  await joining;

  assert.equal(server.getActiveSessionCount(), 0);
  assert.equal(server.getActiveClientCount(), 0);
  assert.deepEqual(moving.received, []);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(errors.mock.calls[0].arguments[0], "[AICC WebSocket] Failed to close abandoned session:");
  assert.deepEqual(errors.mock.calls[0].arguments[1], { sessionId: "created-session" });
  assert.equal(saving.records.get("old-session")!.status, "active");
});

for (const type of ["join", "agent_join"] as const) {
  test(`${type} room migration isolates notifications, rejoin and disconnect`, async (t) => {
    const { server, state, participant } = fixture(t);
    const moving = participant("moving", "ok", "old-session");
    const oldPeer = participant("old-peer", "ok", "old-session");
    const newPeer = participant("new-peer", "ok", "new-session");
    const join = { type, sessionId: "new-session", senderId: "moving", senderName: "참여자" };

    await state.handleMessage("moving", join);
    assert.equal(state.clients.get("moving")!.sessionId, "new-session");
    assert.deepEqual([...state.sessions.get("old-session")!], ["old-peer"]);
    assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer", "moving"]);
    assert.equal(server.getActiveSessionCount(), 2);
    assert.equal(newPeer.received.length, 1);
    assert.equal((newPeer.received[0] as { type: string }).type,
      type === "join" ? "user_joined" : "agent_joined");

    moving.received.length = 0;
    newPeer.received.length = 0;
    const oldNotice = { type: "session_started", sessionId: "old-session" };
    const newNotice = { type: "session_started", sessionId: "new-session" };
    server.broadcastToSession("old-session", oldNotice);
    server.broadcastToSession("new-session", newNotice);
    assert.deepEqual(moving.received, [newNotice]);
    assert.deepEqual(oldPeer.received, [oldNotice]);
    assert.deepEqual(newPeer.received, [newNotice]);

    // Rejoining the current room must not duplicate membership or notifications.
    await state.handleMessage("moving", join);
    assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer", "moving"]);
    assert.equal(server.getActiveSessionCount(), 2);
    moving.received.length = 0;
    oldPeer.received.length = 0;
    newPeer.received.length = 0;
    server.broadcastToSession("old-session", oldNotice);
    server.broadcastToSession("new-session", newNotice);
    assert.deepEqual(moving.received, [newNotice]);
    assert.deepEqual(newPeer.received, [newNotice]);

    oldPeer.received.length = 0;
    newPeer.received.length = 0;
    state.handleDisconnect("moving");
    state.handleDisconnect("moving");
    assert.equal(state.clients.has("moving"), false);
    assert.deepEqual([...state.sessions.get("old-session")!], ["old-peer"]);
    assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer"]);
    assert.deepEqual(oldPeer.received, []);
    assert.equal(newPeer.received.length, 1);
    assert.equal((newPeer.received[0] as { type: string }).type, "user_disconnected");
    server.broadcastToSession("old-session", oldNotice);
    server.broadcastToSession("new-session", newNotice);
    assert.deepEqual(moving.received, [newNotice]);
    state.handleDisconnect("old-peer");
    state.handleDisconnect("new-peer");
    assert.equal(server.getActiveSessionCount(), 0);
  });

  for (const nextType of ["join", "agent_join"] as const) {
    test(`${type} then ${nextType} room migration removes empty rooms`, async (t) => {
      const { server, state, participant } = fixture(t);
      const moving = participant("moving", "ok", "initial-session");
      await state.handleMessage("moving", { type, sessionId: "old-session" });
      assert.equal(state.sessions.has("initial-session"), false);
      await state.handleMessage("moving", { type: nextType, sessionId: "new-session" });
      assert.equal(state.sessions.has("old-session"), false);
      assert.deepEqual([...state.sessions.get("new-session")!], ["moving"]);
      assert.equal(server.getActiveSessionCount(), 1);

      // The sole participant can also rejoin without losing the room.
      await state.handleMessage("moving", { type: nextType, sessionId: "new-session" });
      moving.received.length = 0;
      server.broadcastToSession("old-session", { type: "old_notice" });
      server.broadcastToSession("new-session", { type: "new_notice" });
      assert.deepEqual(moving.received, [{ type: "new_notice" }]);
      state.handleDisconnect("moving");
      assert.equal(server.getActiveSessionCount(), 0);
      assert.equal(server.getActiveClientCount(), 0);
    });
  }

  test(`${type} room migration followed by leave removes the final membership`, async (t) => {
    const { server, state, participant } = fixture(t);
    const moving = participant("moving", "ok", "old-session");
    await state.handleMessage("moving", { type, sessionId: "new-session" });
    await state.handleMessage("moving", { type: "leave" });
    assert.equal(state.clients.get("moving")!.sessionId, undefined);
    assert.equal(server.getActiveSessionCount(), 0);
    moving.received.length = 0;
    server.broadcastToSession("old-session", { type: "old_notice" });
    server.broadcastToSession("new-session", { type: "new_notice" });
    assert.deepEqual(moving.received, []);
    state.handleDisconnect("moving");
    assert.equal(server.getActiveClientCount(), 0);
  });
}

for (const mode of ["throw", "terminate-throw"] as const) {
  test(`session_started reaches every healthy participant after ${mode}`, (t) => {
    const { server, state, errors, participant } = fixture(t);
    const failed = participant("failed", mode);
    const customer = participant("customer");
    const otherFailed = participant("other-failed", "throw");
    const agent = participant("agent");
    const unrelated = participant("unrelated", "ok", "other-session");
    const message = { type: "session_started", sessionId: "session" };

    assert.doesNotThrow(() => server.broadcastToSession("session", message));
    assert.deepEqual(customer.received, [message]);
    assert.deepEqual(agent.received, [message]);
    assert.deepEqual(unrelated.received, []);
    assert.deepEqual([...state.sessions.get("session")!], ["customer", "agent"]);
    assert.equal(server.getActiveClientCount(), 3);
    assert.equal(failed.terminations(), 1);
    assert.equal(otherFailed.terminations(), 1);
    assert.ok(errors.mock.calls.some(({ arguments: args }) =>
      args[0] === "[AICC WebSocket] Send failed:" &&
      args[1].clientId === "failed" && args[1].sessionId === "session"));

    state.handleDisconnect("failed");
    server.broadcastToSession("session", message);
    assert.equal(failed.attempts(), 1);
    assert.deepEqual(customer.received, [message, message]);
    assert.deepEqual(agent.received, [message, message]);
  });
}

test("asynchronous send errors remove only the failed connection, once", (t) => {
  const { server, state, participant, errors } = fixture(t);
  const failed = participant("failed", "async");
  const healthy = participant("healthy");
  const message = { type: "session_started" };
  server.broadcastToSession("session", message);
  assert.deepEqual(healthy.received, [message]);
  failed.fail();
  failed.fail();
  state.handleDisconnect("failed");
  assert.equal(failed.terminations(), 1);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(state.clients.has("failed"), false);
  server.broadcastToSession("session", message);
  assert.deepEqual(healthy.received, [message, message]);
  assert.equal(failed.attempts(), 1);
});

test("a failed last participant removes the empty session and direct sends are isolated", (t) => {
  const { server, state, participant } = fixture(t);
  participant("failed", "throw");
  assert.doesNotThrow(() => state.sendToClient("failed", { type: "connected" }));
  assert.equal(server.getActiveClientCount(), 0);
  assert.equal(server.getActiveSessionCount(), 0);
  assert.doesNotThrow(() => server.broadcastToSession("session", { type: "message" }));
});

test("excluded participants, missing clients and non-open sockets are not sent to", (t) => {
  const { server, state, participant, errors } = fixture(t);
  const excluded = participant("excluded", "throw");
  const closed = participant("closed", "throw");
  state.clients.get("closed")!.ws = { ...state.clients.get("closed")!.ws, readyState: WebSocket.CLOSED };
  state.sessions.get("session")!.add("missing");
  const healthy = participant("healthy");
  const message = { type: "typing" };
  server.broadcastToSession("session", message, "excluded");
  assert.deepEqual(healthy.received, [message]);
  assert.equal(excluded.attempts(), 0);
  assert.equal(closed.attempts(), 0);
  assert.equal(errors.mock.callCount(), 0);
});

test("serialization errors are not misclassified as a broken connection", (t) => {
  const { server, state, participant } = fixture(t);
  const healthy = participant("healthy");
  const circular: { self?: unknown } = {};
  circular.self = circular;
  assert.throws(() => server.broadcastToSession("session", circular), TypeError);
  assert.equal(state.clients.has("healthy"), true);
  assert.equal(healthy.terminations(), 0);
});

test("normal disconnect removes the client before notifying and is idempotent", (t) => {
  const { server, state, participant } = fixture(t);
  participant("leaving");
  participant("failed", "throw");
  const healthy = participant("healthy");
  state.handleDisconnect("leaving");
  state.handleDisconnect("leaving");
  assert.deepEqual(healthy.received, [{
    type: "user_disconnected",
    userId: "leaving",
  }]);
  assert.equal(server.getActiveClientCount(), 1);
  state.handleDisconnect("healthy");
  assert.equal(server.getActiveSessionCount(), 0);
});

for (const failure of ["ping", "terminate", "ping-and-terminate"] as const) {
  test(`heartbeat isolates ${failure} errors and continues this and the next interval`, (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { server, state, participant, errors } = fixture(t);
    const failed = participant("failed");
    const healthy = participant("healthy");
    const unrelated = participant("unrelated", "ok", "other-session");
    const failedClient = state.clients.get("failed")!;
    const pingError = new Error("heartbeat ping failed");
    const terminateError = new Error("heartbeat terminate failed");
    const badPing = t.mock.method(failedClient.ws, "ping", () => { throw pingError; });
    // Throw BEFORE any close event: heartbeat must perform its own cleanup.
    const badTerminate = t.mock.method(failedClient.ws, "terminate", () => {
      assert.equal(state.clients.has("failed"), false);
      assert.equal(state.sessions.get("session")?.has("failed"), false);
      if (failure !== "ping") throw terminateError;
    });
    if (failure === "terminate") failedClient.isAlive = false;
    const healthyPing = t.mock.method(state.clients.get("healthy")!.ws, "ping", () => {});
    const unrelatedPing = t.mock.method(state.clients.get("unrelated")!.ws, "ping", () => {});

    assert.doesNotThrow(() => t.mock.timers.tick(30000));
    assert.equal(badPing.mock.callCount(), failure === "terminate" ? 0 : 1);
    assert.equal(badTerminate.mock.callCount(), 1);
    assert.equal(healthyPing.mock.callCount(), 1);
    assert.equal(unrelatedPing.mock.callCount(), 1);
    assert.equal(state.clients.has("failed"), false);
    assert.deepEqual([...state.sessions.get("session")!], ["healthy"]);
    assert.equal(server.getActiveClientCount(), 2);
    assert.equal(state.clients.get("healthy")!.isAlive, false);
    const disconnected = { type: "user_disconnected", userId: "failed" };
    assert.deepEqual(healthy.received, [disconnected]);
    assert.deepEqual(unrelated.received, []);
    assert.equal(errors.mock.callCount(), failure === "ping-and-terminate" ? 2 : 1);
    for (const { arguments: args } of errors.mock.calls) {
      assert.deepEqual(args[1], { clientId: "failed", sessionId: "session" });
      assert.equal(args[2], args[0] === "[AICC WebSocket] Heartbeat ping failed:" ? pingError : terminateError);
    }

    // Simulate pongs and a late close from the already removed socket.
    state.clients.get("healthy")!.isAlive = true;
    state.clients.get("unrelated")!.isAlive = true;
    state.handleDisconnect("failed");
    assert.doesNotThrow(() => t.mock.timers.tick(30000));
    assert.equal(healthyPing.mock.callCount(), 2);
    assert.equal(unrelatedPing.mock.callCount(), 2);
    assert.equal(badTerminate.mock.callCount(), 1);
    assert.equal(badPing.mock.callCount(), failure === "terminate" ? 0 : 1);
    assert.equal(failed.terminations(), 0);
    assert.deepEqual(healthy.received, [disconnected]);
    assert.equal(server.getActiveClientCount(), 2);
  });
}

for (const terminationFails of [false, true]) {
  test(`delayed ping errors clean up once and preserve other participants when terminate ${terminationFails ? "throws" : "closes"}`, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { server, state, participant, errors } = fixture(t);
    const failed = participant("failed");
    const healthy = participant("healthy");
    const unrelated = participant("unrelated", "ok", "other-session");
    const failedClient = state.clients.get("failed")!;
    const pingError = new Error("asynchronous ping failed");
    let done!: (error?: Error) => void;
    const badPing = t.mock.method(failedClient.ws, "ping", (callback: typeof done) => {
      done = callback;
    });
    const terminateError = new Error("terminate failed");
    const badTerminate = terminationFails
      ? t.mock.method(failedClient.ws, "terminate", () => {
        assert.equal(state.clients.has("failed"), false);
        throw terminateError;
      })
      : undefined;
    const healthyPing = t.mock.method(state.clients.get("healthy")!.ws, "ping", () => {});
    const unrelatedPing = t.mock.method(state.clients.get("unrelated")!.ws, "ping", () => {});

    t.mock.timers.tick(30000);
    assert.equal(state.clients.has("failed"), true, "Wait for the asynchronous result");
    assert.equal(healthyPing.mock.callCount(), 1);
    assert.equal(unrelatedPing.mock.callCount(), 1);
    await Promise.resolve().then(() => done(pingError));
    done(pingError);
    state.handleDisconnect("failed");
    assert.equal(state.clients.has("failed"), false);
    assert.deepEqual([...state.sessions.get("session")!], ["healthy"]);
    const disconnected = { type: "user_disconnected", userId: "failed" };
    assert.deepEqual(healthy.received, [disconnected]);
    assert.deepEqual(unrelated.received, []);
    assert.equal(failed.terminations(), terminationFails ? 0 : 1);
    assert.equal(errors.mock.callCount(), terminationFails ? 2 : 1);
    assert.deepEqual(errors.mock.calls[0].arguments, [
      "[AICC WebSocket] Heartbeat ping failed:",
      { clientId: "failed", sessionId: "session" },
      pingError,
    ]);
    if (terminationFails) {
      assert.deepEqual(errors.mock.calls[1].arguments, [
        "[AICC WebSocket] Heartbeat terminate failed:",
        { clientId: "failed", sessionId: "session" },
        terminateError,
      ]);
      assert.equal(badTerminate!.mock.callCount(), 1);
    }

    state.clients.get("healthy")!.isAlive = true;
    state.clients.get("unrelated")!.isAlive = true;
    t.mock.timers.tick(30000);
    assert.equal(healthyPing.mock.callCount(), 2);
    assert.equal(unrelatedPing.mock.callCount(), 2);
    assert.equal(badPing.mock.callCount(), 1);
    assert.deepEqual(healthy.received, [disconnected]);
    assert.equal(server.getActiveClientCount(), 2);
  });
}

for (const joinType of ["join", "agent_join"] as const) {
  test(`delayed ping errors after ${joinType} migration clean up only the current room`, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { server, state, participant, errors } = fixture(t);
    const moving = participant("moving", "ok", "old-session");
    const oldPeer = participant("old-peer", "ok", "old-session");
    const newPeer = participant("new-peer", "ok", "new-session");
    const movingClient = state.clients.get("moving")!;
    const pingError = new Error("asynchronous ping failed after room migration");
    let done!: (error?: Error) => void;
    const movingPing = t.mock.method(movingClient.ws, "ping", (callback: typeof done) => {
      done = callback;
    });
    const movingTerminate = t.mock.method(movingClient.ws, "terminate", () => {
      assert.equal(state.clients.has("moving"), false);
      assert.equal(state.sessions.get("new-session")?.has("moving"), false);
    });
    const oldPeerPing = t.mock.method(state.clients.get("old-peer")!.ws, "ping", () => {});
    const newPeerPing = t.mock.method(state.clients.get("new-peer")!.ws, "ping", () => {});

    t.mock.timers.tick(30000);
    assert.equal(movingPing.mock.callCount(), 1);
    assert.equal(state.clients.has("moving"), true, "Wait for the asynchronous ping result");
    assert.equal(oldPeerPing.mock.callCount(), 1);
    assert.equal(newPeerPing.mock.callCount(), 1);

    assert.deepEqual([...state.sessions.get("old-session")!], ["moving", "old-peer"]);
    await state.handleMessage("moving", {
      type: joinType,
      sessionId: "new-session",
      senderId: "moving",
      senderName: "참여자",
    });
    assert.equal(state.clients.get("moving")?.sessionId, "new-session");
    assert.deepEqual([...state.sessions.get("old-session")!], ["old-peer"]);
    assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer", "moving"]);
    moving.received.length = 0;
    oldPeer.received.length = 0;
    newPeer.received.length = 0;

    await Promise.resolve().then(() => done(pingError));
    done(pingError);
    state.handleDisconnect("moving");

    assert.equal(state.clients.has("moving"), false);
    assert.deepEqual([...state.sessions.get("old-session")!], ["old-peer"]);
    assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer"]);
    assert.equal(server.getActiveClientCount(), 2);
    assert.equal(server.getActiveSessionCount(), 2);
    assert.equal(movingTerminate.mock.callCount(), 1);
    const disconnected = {
      type: "user_disconnected",
      userId: "moving",
      ...(joinType === "join" ? { userName: "참여자" } : {}),
    };
    assert.deepEqual(oldPeer.received, [], "The previous room must not receive a disconnect notice");
    assert.deepEqual(newPeer.received, [disconnected]);
    assert.equal(errors.mock.callCount(), 1, "The duplicate callback must not repeat cleanup");
    assert.deepEqual(errors.mock.calls[0].arguments, [
      "[AICC WebSocket] Heartbeat ping failed:",
      { clientId: "moving", sessionId: "new-session" },
      pingError,
    ]);

    state.clients.get("old-peer")!.isAlive = true;
    state.clients.get("new-peer")!.isAlive = true;
    t.mock.timers.tick(30000);
    assert.equal(oldPeerPing.mock.callCount(), 2);
    assert.equal(newPeerPing.mock.callCount(), 2);
    assert.equal(state.clients.has("old-peer"), true);
    assert.equal(state.clients.has("new-peer"), true);
    assert.equal(movingPing.mock.callCount(), 1);
    assert.equal(movingTerminate.mock.callCount(), 1);
    assert.deepEqual(oldPeer.received, []);
    assert.deepEqual(newPeer.received, [disconnected]);
  });
}

test("delayed ping errors after leave clean up once without notifying the previous room", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { server, state, participant, errors } = fixture(t);
  const leaving = participant("leaving");
  const peer = participant("peer");
  const unrelated = participant("unrelated", "ok", "other-session");
  const leavingClient = state.clients.get("leaving")!;
  const peerClient = state.clients.get("peer")!;
  const unrelatedClient = state.clients.get("unrelated")!;
  let done!: (error?: Error) => void;
  const leavingPing = t.mock.method(leavingClient.ws, "ping", (callback: typeof done) => {
    done = callback;
  });
  const peerPing = t.mock.method(peerClient.ws, "ping", () => {});
  const unrelatedPing = t.mock.method(unrelatedClient.ws, "ping", () => {});
  const deletions = t.mock.method(state.clients, "delete");
  const pingError = new Error("asynchronous ping failed after leave");

  t.mock.timers.tick(30000);
  assert.equal(leavingPing.mock.callCount(), 1);
  assert.equal(peerPing.mock.callCount(), 1);
  assert.equal(unrelatedPing.mock.callCount(), 1);
  await state.handleMessage("leaving", {
    type: "leave",
    senderId: "leaving",
    senderName: "참여자",
  });
  assert.equal(state.clients.get("leaving"), leavingClient, "Leave keeps the transport connected");
  assert.equal(leavingClient.sessionId, undefined);
  assert.deepEqual([...state.sessions.get("session")!], ["peer"]);
  const left = { type: "user_left", userId: "leaving", userName: "참여자" };
  assert.deepEqual(peer.received, [left], "The explicit leave notice is expected");
  assert.deepEqual(unrelated.received, []);
  assert.equal(deletions.mock.callCount(), 0);
  assert.equal(leaving.terminations(), 0);

  await Promise.resolve().then(() => done(pingError));
  done(pingError);
  state.handleDisconnect("leaving"); // A later close event must also be harmless.
  assert.equal(state.clients.has("leaving"), false);
  assert.equal(deletions.mock.callCount(), 1);
  assert.deepEqual(deletions.mock.calls[0].arguments, ["leaving"]);
  assert.equal(leaving.terminations(), 1);
  assert.equal(errors.mock.callCount(), 1);
  assert.deepEqual(errors.mock.calls[0].arguments, [
    "[AICC WebSocket] Heartbeat ping failed:",
    { clientId: "leaving", sessionId: undefined },
    pingError,
  ]);
  assert.deepEqual(peer.received, [left], "No disconnect notice may reach the former room");
  assert.deepEqual(unrelated.received, []);

  peerClient.isAlive = true;
  unrelatedClient.isAlive = true;
  t.mock.timers.tick(30000);
  done(pingError);
  assert.equal(leavingPing.mock.callCount(), 1);
  assert.equal(peerPing.mock.callCount(), 2);
  assert.equal(unrelatedPing.mock.callCount(), 2);
  assert.equal(deletions.mock.callCount(), 1);
  assert.equal(leaving.terminations(), 1);
  assert.equal(peer.terminations(), 0);
  assert.equal(unrelated.terminations(), 0);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(state.clients.get("peer"), peerClient);
  assert.equal(state.clients.get("unrelated"), unrelatedClient);
  assert.deepEqual([...state.sessions.get("session")!], ["peer"]);
  assert.deepEqual([...state.sessions.get("other-session")!], ["unrelated"]);
  assert.equal(server.getActiveClientCount(), 2);
  assert.equal(server.getActiveSessionCount(), 2);
  assert.deepEqual(peer.received, [left]);
  assert.deepEqual(unrelated.received, []);
  assert.deepEqual(leaving.received, []);
});

for (const joinType of ["join", "agent_join"] as const) {
  test(`successful delayed ping and real pong after ${joinType} migration preserve membership and the next heartbeat`, { timeout: 10000 }, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
    const { http, server, state, participant, errors } = fixture(t);
    const accessesBefore = storageAccesses.length;
    const app = express();
    app.use("/api/aicc", isolatedRouter(testStorage as AiccStorage, () => server));
    http.on("request", app);
    http.on("upgrade", (request, socket, head) => server.handleUpgrade(request, socket, head));
    let ws: WebSocket | undefined;
    t.after(async () => {
      if (ws && ws.readyState !== WebSocket.CLOSED) {
        const closed = once(ws, "close");
        ws.terminate();
        await closed;
      }
      await new Promise<void>((resolve, reject) =>
        http.close(error => error ? reject(error) : resolve()));
      assert.equal(storageAccesses.length, accessesBefore);
    });
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const address = http.address();
    assert.ok(address && typeof address === "object");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/aicc/ws-token`, { method: "POST" });
    assert.equal(response.status, 200);
    const { wsUrl } = await response.json();
    const options: WebSocket.ClientOptions & { autoPong: boolean } = { autoPong: false };
    ws = new WebSocket(`ws://127.0.0.1:${address.port}${wsUrl}`, options);
    const event = (socket: WebSocket, name: string) =>
      once(socket, name, { signal: AbortSignal.timeout(3000) });
    const [connectedData] = await event(ws, "message");
    const connected = JSON.parse(connectedData.toString());
    assert.equal(connected.type, "connected");
    const id = connected.clientId as string;
    const client = state.clients.get(id)!;
    const serverWs = client.ws as WebSocket;
    await state.handleMessage(id, { type: "join", sessionId: "old-session", senderId: id });
    const oldPeer = participant("old-peer", "ok", "old-session");
    const newPeer = participant("new-peer", "ok", "new-session");
    const originalPing = serverWs.ping.bind(serverWs);
    let done!: (error?: Error) => void;
    const ping = t.mock.method(serverWs, "ping", (callback: typeof done) => {
      // Hold the transport completion while still sending a real ping frame.
      done = callback;
      originalPing();
    });
    const terminate = t.mock.method(serverWs, "terminate", () => {});
    const firstPing = event(ws, "ping");
    t.mock.timers.tick(30000);
    await firstPing;
    assert.equal(ping.mock.callCount(), 1);
    assert.equal(client.isAlive, false);
    await state.handleMessage(id, { type: joinType, sessionId: "new-session", senderId: id });
    oldPeer.received.length = 0;
    newPeer.received.length = 0;

    const assertMembership = () => {
      assert.equal(state.clients.get(id), client);
      assert.equal(client.sessionId, "new-session");
      assert.deepEqual([...state.sessions.get("old-session")!], ["old-peer"]);
      assert.deepEqual([...state.sessions.get("new-session")!], ["new-peer", id]);
      assert.equal(server.getActiveClientCount(), 3);
      assert.equal(server.getActiveSessionCount(), 2);
      assert.equal(ws!.readyState, WebSocket.OPEN);
      assert.equal(serverWs.readyState, WebSocket.OPEN);
      assert.equal(terminate.mock.callCount(), 0);
      // Node can emit its one-time MockTimers warning during the first network wait.
      assert.deepEqual(errors.mock.calls
        .filter(call => String(call.arguments[0]).startsWith("[AICC"))
        .map(call => call.arguments), []);
      assert.deepEqual(oldPeer.received, [], "No stale-room notification after migration");
      assert.deepEqual(newPeer.received, [], "No spurious disconnect in the current room");
    };
    await Promise.resolve().then(() => done());
    assert.equal(client.isAlive, false, "Successful write alone is not a pong");
    assertMembership();
    const firstPong = event(serverWs, "pong");
    ws.pong();
    await firstPong;
    assert.equal(client.isAlive, true);
    assertMembership();

    state.clients.get("old-peer")!.isAlive = true;
    state.clients.get("new-peer")!.isAlive = true;
    const nextPing = event(ws, "ping");
    t.mock.timers.tick(30000);
    await nextPing;
    assert.equal(ping.mock.callCount(), 2);
    assert.equal(client.isAlive, false, "The next heartbeat must start a new response cycle");
    await Promise.resolve().then(() => done());
    const nextPong = event(serverWs, "pong");
    ws.pong();
    await nextPong;
    assert.equal(client.isAlive, true);
    assertMembership();
    terminate.mock.restore();
  });
}

test("real delayed ping write error after leave never notifies the previous room", { timeout: 10000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const accessesBefore = storageAccesses.length;
  const app = express();
  const http = createServer(app);
  const server = new Server(http);
  const state = server as unknown as Internals;
  const clients: WebSocket[] = [];
  const errors = t.mock.method(console, "error", () => {});
  app.use("/api/aicc", isolatedRouter(testStorage as AiccStorage, () => server));
  http.on("upgrade", (request, socket, head) => server.handleUpgrade(request, socket, head));
  t.after(async () => {
    await Promise.all(clients.filter(ws => ws.readyState !== WebSocket.CLOSED).map(ws => {
      const closed = once(ws, "close");
      ws.terminate();
      return closed;
    }));
    server.close();
    await new Promise<void>((resolve, reject) =>
      http.close(error => error ? reject(error) : resolve()));
    assert.equal(storageAccesses.length, accessesBefore, "No business storage access");
  });
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const event = (ws: WebSocket, name: string) =>
    once(ws, name, { signal: AbortSignal.timeout(3000) });
  async function connect(sessionId: string) {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/aicc/ws-token`, { method: "POST" });
    assert.equal(response.status, 200);
    const { wsUrl } = await response.json();
    const options: WebSocket.ClientOptions & { autoPong: boolean } = { autoPong: false };
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}${wsUrl}`, options);
    clients.push(ws);
    const [data] = await event(ws, "message");
    const connected = JSON.parse(data.toString());
    assert.equal(connected.type, "connected");
    const client = state.clients.get(connected.clientId)!;
    assert.ok(client);
    const joined = event(ws, "message");
    ws.send(JSON.stringify({ type: "join", sessionId }));
    assert.equal(JSON.parse((await joined)[0].toString()).type, "joined");
    ws.on("ping", data => ws.pong(data));
    return { ws, client, serverWs: client.ws as WebSocket, id: connected.clientId as string };
  }
  const leaving = await connect("previous-room");
  const peer = await connect("previous-room");
  const healthy = await connect("other-room");
  const peerMessages: unknown[] = [];
  const healthyMessages: unknown[] = [];
  peer.ws.on("message", data => peerMessages.push(JSON.parse(data.toString())));
  healthy.ws.on("message", data => healthyMessages.push(JSON.parse(data.toString())));
  const sequence: string[] = [];
  let done: ((error?: Error) => void) | undefined;
  let awaitingPayload = false;
  let intercepted = 0;
  // Keep the actual ping method, sender, frame delivery and pong handling.
  // Only hold its socket write callback, not the client's incoming leave frame.
  const transport = leaving.serverWs as unknown as {
    _socket: { write: (...args: any[]) => unknown };
  };
  const originalWrite = transport._socket.write;
  transport._socket.write = function(frame: unknown, ...args: unknown[]) {
    const isPing = Buffer.isBuffer(frame) && frame.length > 0 && (frame[0] & 0x0f) === 0x09;
    if (isPing || awaitingPayload) {
      const index = args.findIndex(argument => typeof argument === "function");
      awaitingPayload = index === -1;
      if (index !== -1) {
        done = args[index] as typeof done;
        intercepted++;
        sequence.push("ping-held");
        args[index] = () => {};
      }
    }
    return Reflect.apply(originalWrite, this, [frame, ...args]);
  };
  t.after(() => { transport._socket.write = originalWrite; });
  const firstPongs = [leaving, peer, healthy].map(({ serverWs }) => event(serverWs, "pong"));
  t.mock.timers.tick(30000);
  await Promise.all(firstPongs);
  assert.equal(intercepted, 1);
  assert.ok(done);

  const left = event(peer.ws, "message");
  leaving.ws.send(JSON.stringify({ type: "leave", senderId: leaving.id, senderName: "참여자" }));
  const leaveNotice = { type: "user_left", userId: leaving.id, userName: "참여자" };
  assert.deepEqual(JSON.parse((await left)[0].toString()), leaveNotice);
  sequence.push("user_left");
  assert.equal(leaving.client.sessionId, undefined);
  assert.deepEqual([...state.sessions.get("previous-room")!], [peer.id]);

  const serverClosed = new Promise<void>(resolve => leaving.serverWs.once("close", () => {
    sequence.push("close");
    resolve();
  }));
  const clientClosed = event(leaving.ws, "close");
  const failure = new Error("delayed ping write failed after leave");
  sequence.push("ping-error");
  done(failure);
  await Promise.all([serverClosed, clientClosed]);
  done(failure); // Duplicate completion after the actual close must be harmless.
  assert.deepEqual(sequence, ["ping-held", "user_left", "ping-error", "close"]);
  assert.equal(state.clients.has(leaving.id), false);
  assert.equal(leaving.ws.readyState, WebSocket.CLOSED);
  assert.deepEqual(errors.mock.calls
    .filter(call => String(call.arguments[0]).startsWith("[AICC WebSocket]"))
    .map(call => call.arguments), [[
      "[AICC WebSocket] Heartbeat ping failed:",
      { clientId: leaving.id, sessionId: undefined },
      failure,
    ]]);

  const nextPongs = [peer, healthy].map(({ serverWs }) => event(serverWs, "pong"));
  t.mock.timers.tick(30000);
  await Promise.all(nextPongs);
  for (const [survivor, room] of [[peer, "previous-room"], [healthy, "other-room"]] as const) {
    assert.equal(survivor.ws.readyState, WebSocket.OPEN);
    assert.equal(state.clients.get(survivor.id), survivor.client);
    assert.equal(survivor.client.isAlive, true);
    assert.deepEqual([...state.sessions.get(room)!], [survivor.id]);
    // Ordered frames after close and the next heartbeat drain any stale notices.
    const delivered = event(survivor.ws, "message");
    const marker = { type: "session_started", sessionId: room };
    server.broadcastToSession(room, marker);
    assert.deepEqual(JSON.parse((await delivered)[0].toString()), marker);
  }
  assert.deepEqual(peerMessages, [leaveNotice, { type: "session_started", sessionId: "previous-room" }]);
  assert.deepEqual(healthyMessages, [{ type: "session_started", sessionId: "other-room" }]);
  assert.equal(intercepted, 1);
  assert.equal(server.getActiveClientCount(), 2);
  assert.equal(server.getActiveSessionCount(), 2);
});

test("an asynchronous ping error removes the final participant and empty session once", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { server, state, participant, errors } = fixture(t);
  const failed = participant("failed", "ok", "sole-session");
  let done!: (error?: Error) => void;
  t.mock.method(state.clients.get("failed")!.ws, "ping", (callback: typeof done) => {
    done = callback;
  });
  t.mock.timers.tick(30000);
  await Promise.resolve().then(() => done(new Error("late ping failure")));
  done(new Error("duplicate failure"));
  state.handleDisconnect("failed");
  t.mock.timers.tick(30000);
  assert.equal(failed.terminations(), 1);
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(server.getActiveClientCount(), 0);
  assert.equal(server.getActiveSessionCount(), 0);
  assert.equal(state.sessions.has("sole-session"), false);
});

for (const removedBy of ["close", "timeout", "send-error"] as const) {
  test(`ping errors arriving after ${removedBy} do not repeat cleanup or affect a replacement connection`, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { state, participant, errors } = fixture(t);
    const failed = participant("failed", removedBy === "send-error" ? "throw" : "ok");
    let done!: (error?: Error) => void;
    t.mock.method(state.clients.get("failed")!.ws, "ping", (callback: typeof done) => {
      done = callback;
    });
    t.mock.timers.tick(30000);
    if (removedBy === "close") state.handleDisconnect("failed");
    else if (removedBy === "timeout") t.mock.timers.tick(30000);
    else state.sendToClient("failed", { type: "message" });
    assert.equal(state.clients.has("failed"), false);
    assert.equal(state.sessions.has("session"), false);
    const previousErrors = errors.mock.callCount();
    const previousTerminations = failed.terminations();
    await Promise.resolve().then(() => done(new Error("late ping failure")));
    const replacement = participant("failed");
    const replacementClient = state.clients.get("failed")!;
    done(new Error("duplicate late ping failure"));
    assert.equal(errors.mock.callCount(), previousErrors);
    assert.equal(failed.terminations(), previousTerminations);
    assert.equal(replacement.terminations(), 0);
    assert.equal(state.clients.get("failed"), replacementClient);
    assert.deepEqual([...state.sessions.get("session")!], ["failed"]);
  });
}

for (const authFails of [false, true]) {
  test(`shutdown closes a real socket awaiting authentication that later ${authFails ? "rejects" : "resolves"}`, { timeout: 10000 }, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    let resolveUser!: (user: Awaited<ReturnType<AiccStorage["getUser"]>>) => void;
    let rejectUser!: (error: Error) => void;
    const pendingUser = new Promise<Awaited<ReturnType<AiccStorage["getUser"]>>>((resolve, reject) => {
      resolveUser = resolve;
      rejectUser = reject;
    });
    let lookupStarted!: () => void;
    const lookup = new Promise<void>(resolve => { lookupStarted = resolve; });
    t.mock.method(testStorage, "getUser", () => {
      lookupStarted();
      return pendingUser;
    });
    const errors = t.mock.method(console, "error", () => {});
    const app = express();
    const http = createServer(app);
    const server = new Server(http);
    const state = server as unknown as Internals;
    app.use((req, _res, next) => {
      req.user = { id: "shutdown-auth-user" };
      next();
    });
    app.use("/api/aicc", isolatedRouter(testStorage as AiccStorage, () => server));
    http.on("upgrade", (req, socket, head) => server.handleUpgrade(req, socket, head));
    t.after(async () => {
      server.close();
      await new Promise<void>(resolve => http.close(() => resolve()));
    });
    http.listen(0, "127.0.0.1");
    await once(http, "listening");
    const address = http.address();
    assert.ok(address && typeof address === "object");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/aicc/ws-token`, { method: "POST" });
    assert.equal(response.status, 200);
    const { wsUrl } = await response.json();
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}${wsUrl}`);
    t.after(() => ws.terminate());
    const received: unknown[] = [];
    ws.on("message", data => received.push(JSON.parse(data.toString())));
    await Promise.all([lookup, once(ws, "open")]);
    const wss = (server as unknown as { wss: import("ws").WebSocketServer }).wss;
    const socket = [...wss.clients][0];
    assert.ok(socket);
    const terminate = t.mock.method(socket, "terminate");
    const closed = once(ws, "close");
    const serverClosed = once(wss, "close");
    server.close();
    await Promise.all([closed, serverClosed]);
    assert.equal(terminate.mock.callCount(), 1);
    if (authFails) rejectUser(new Error("late authentication failure"));
    else resolveUser({ id: "shutdown-auth-user", isActive: "true" } as NonNullable<Awaited<ReturnType<AiccStorage["getUser"]>>>);
    // The authentication continuation was registered before this await.
    await pendingUser.catch(() => {});
    t.mock.timers.tick(120000);
    assert.equal(ws.readyState, WebSocket.CLOSED);
    assert.equal(wss.clients.size, 0);
    assert.equal(server.getActiveClientCount(), 0);
    assert.equal(server.getActiveSessionCount(), 0);
    assert.deepEqual([...state.clients], []);
    assert.deepEqual([...state.sessions], []);
    assert.deepEqual(received, []);
    assert.equal(terminate.mock.callCount(), 1);
    assert.equal(errors.mock.callCount(), 0);
  });
}

for (const terminationFails of [false, true]) {
  test(`server shutdown ignores duplicate delayed ping errors when terminate ${terminationFails ? "throws" : "closes"}`, async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { server, state, participant, errors } = fixture(t);
    const pending = participant("pending");
    const peer = participant("peer");
    const unrelated = participant("unrelated", "ok", "other-session");
    const client = state.clients.get("pending")!;
    let done!: (error?: Error) => void;
    const ping = t.mock.method(client.ws, "ping", (callback: typeof done) => {
      done = callback;
    });
    const peerPing = t.mock.method(state.clients.get("peer")!.ws, "ping", () => {});
    const unrelatedPing = t.mock.method(state.clients.get("unrelated")!.ws, "ping", () => {});
    const terminate = t.mock.method(client.ws, "terminate", () => {
      assert.equal(server.getActiveClientCount(), 0);
      assert.equal(server.getActiveSessionCount(), 0);
      if (terminationFails) throw new Error("shutdown terminate failed");
      state.handleDisconnect("pending");
    });
    const clear = t.mock.method(globalThis, "clearInterval");
    const timer = (server as unknown as { heartbeatInterval: NodeJS.Timeout }).heartbeatInterval;

    t.mock.timers.tick(30000);
    assert.equal(ping.mock.callCount(), 1);
    assert.equal(typeof done, "function");
    server.close();
    assert.equal(clear.mock.callCount(), 1);
    assert.equal(clear.mock.calls[0].arguments[0], timer);
    assert.equal(server.getActiveClientCount(), 0);
    assert.equal(server.getActiveSessionCount(), 0);
    assert.equal(terminate.mock.callCount(), 1);
    assert.equal(peer.terminations(), 1);
    assert.equal(unrelated.terminations(), 1);
    assert.equal(errors.mock.callCount(), terminationFails ? 1 : 0);
    const errorsAtShutdown = errors.mock.callCount();

    await Promise.resolve().then(() => done(new Error("late shutdown ping failure")));
    done(new Error("duplicate shutdown ping failure"));
    state.handleDisconnect("pending");
    t.mock.timers.tick(120000);
    server.close();

    assert.equal(server.getActiveClientCount(), 0);
    assert.equal(server.getActiveSessionCount(), 0);
    assert.deepEqual([...state.clients], []);
    assert.deepEqual([...state.sessions], []);
    assert.equal(terminate.mock.callCount(), 1);
    assert.equal(peer.terminations(), 1);
    assert.equal(unrelated.terminations(), 1);
    assert.equal(ping.mock.callCount(), 1);
    assert.equal(peerPing.mock.callCount(), 1);
    assert.equal(unrelatedPing.mock.callCount(), 1);
    assert.equal(clear.mock.callCount(), 1);
    assert.equal(errors.mock.callCount(), errorsAtShutdown);
    assert.deepEqual(pending.received, []);
    assert.deepEqual(peer.received, []);
    assert.deepEqual(unrelated.received, []);
  });
}

test("successful ping callbacks do not count as pong responses or remove a healthy connection", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { state, participant, errors } = fixture(t);
  const healthy = participant("healthy");
  const client = state.clients.get("healthy")!;
  const ping = t.mock.method(client.ws, "ping", (done: (error?: Error) => void) => done());
  t.mock.timers.tick(30000);
  assert.equal(client.isAlive, false);
  client.isAlive = true;
  t.mock.timers.tick(30000);
  assert.equal(ping.mock.callCount(), 2);
  assert.equal(state.clients.get("healthy"), client);
  assert.equal(healthy.terminations(), 0);
  assert.equal(errors.mock.callCount(), 0);
});

test("heartbeat cleans empty sessions despite terminate errors and expires unresponsive clients next cycle", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { server, state, participant, errors } = fixture(t);
  participant("inactive", "ok", "empty-after-cleanup");
  const inactive = state.clients.get("inactive")!;
  inactive.isAlive = false;
  t.mock.method(inactive.ws, "terminate", () => { throw new Error("terminate failed"); });
  const unresponsive = participant("unresponsive", "ok", "unresponsive-session");
  const closed = participant("closed", "ok", "closed-session");
  state.clients.get("closed")!.ws.readyState = WebSocket.CLOSED;
  const closedPing = t.mock.method(state.clients.get("closed")!.ws, "ping", () => {});
  assert.doesNotThrow(() => t.mock.timers.tick(30000));
  assert.equal(state.sessions.has("empty-after-cleanup"), false);
  assert.equal(unresponsive.terminations(), 0);
  assert.equal(closedPing.mock.callCount(), 0);
  assert.equal(errors.mock.callCount(), 1);

  assert.doesNotThrow(() => t.mock.timers.tick(30000));
  assert.equal(unresponsive.terminations(), 1);
  assert.equal(closed.terminations(), 1);
  assert.equal(server.getActiveClientCount(), 0);
  assert.equal(server.getActiveSessionCount(), 0);
  assert.doesNotThrow(() => t.mock.timers.tick(30000));
  assert.equal(errors.mock.callCount(), 1);
});

for (const sharedSession of [false, true]) {
  test(`real authenticated heartbeat keeps pong responder and expires silent peer in ${sharedSession ? "a shared room" : "separate rooms"}`, { timeout: 10000 }, async (t) => {
    // Only advance the production heartbeat/token timers, not the network.
    // No isAlive assignments or direct heartbeat/disconnect handler calls.
    const { server, state, connect, event, closed } = await authenticatedNetworkFixture(t);

    const healthy = await connect("healthy-room");
    const silent = await connect(sharedSession ? "healthy-room" : "silent-room");
    let healthyPings = 0;
    let silentPings = 0;
    healthy.ws.on("ping", data => {
      healthyPings++;
      healthy.ws.pong(data);
    });
    silent.ws.on("ping", () => { silentPings++; }); // Deliberately no pong.
    assert.equal(server.getActiveClientCount(), 2);
    assert.equal(server.getActiveSessionCount(), sharedSession ? 1 : 2);

    const firstPong = event(healthy.serverWs, "pong");
    const silentPing = event(silent.ws, "ping");
    t.mock.timers.tick(30000);
    await Promise.all([firstPong, silentPing]);
    assert.equal(state.clients.get(healthy.id)!.isAlive, true, "real pong must mark the responder alive");
    assert.equal(state.clients.get(silent.id)!.isAlive, false);
    assert.equal(healthy.ws.readyState, WebSocket.OPEN);
    assert.equal(silent.ws.readyState, WebSocket.OPEN, "one missed response gets a full cycle to arrive");
    assert.equal(server.getActiveClientCount(), 2);
    assert.equal(server.getActiveSessionCount(), sharedSession ? 1 : 2);

    const silentClosed = closed(silent.ws);
    const silentServerClosed = closed(silent.serverWs);
    const secondPong = event(healthy.serverWs, "pong");
    t.mock.timers.tick(30000);
    await Promise.all([silentClosed, silentServerClosed, secondPong]);
    assert.equal(silent.ws.readyState, WebSocket.CLOSED);
    assert.equal(healthy.ws.readyState, WebSocket.OPEN);
    assert.equal(server.getActiveClientCount(), 1);
    assert.equal(server.getActiveSessionCount(), 1);
    assert.deepEqual([...state.sessions.keys()], ["healthy-room"]);
    assert.deepEqual([...state.sessions.get("healthy-room")!], [healthy.id]);
    assert.equal(state.clients.has(silent.id), false);
    assert.equal(healthyPings, 2);
    assert.equal(silentPings, 1, "expired connections must not receive another ping");

    // The survivor remains usable after the silent peer's close event and another cycle.
    const thirdPong = event(healthy.serverWs, "pong");
    t.mock.timers.tick(30000);
    await thirdPong;
    assert.equal(healthyPings, 3);
    assert.equal(server.getActiveClientCount(), 1);
    assert.equal(server.getActiveSessionCount(), 1);
    const notice = event(healthy.ws, "message");
    server.broadcastToSession("healthy-room", { type: "session_started", sessionId: "healthy-room" });
    const [noticeData] = await notice;
    assert.deepEqual(JSON.parse(noticeData.toString()), {
      type: "session_started", sessionId: "healthy-room",
    });
    const healthyClosed = closed(healthy.ws);
    const healthyServerClosed = closed(healthy.serverWs);
    healthy.ws.close();
    await Promise.all([healthyClosed, healthyServerClosed]);
    assert.equal(server.getActiveClientCount(), 0);
    assert.equal(server.getActiveSessionCount(), 0);
  });
}

for (const failureRooms of [
  ["transport-failure-room"],
  ["failure-room-a", "failure-room-b", "failure-room-c"],
  ["shared-failure-room", "shared-failure-room", "separate-failure-room"],
]) {
for (const reverseCompletion of failureRooms.length > 1 ? [false, true] : [false]) {
test(`real ping transport errors clean each failed connection once (${failureRooms.join(", ")}; ${reverseCompletion ? "held reverse completion with duplicates" : "queued completion"})`, { timeout: 10000 }, async (t) => {
  const { server, state, connect, event, closed } = await authenticatedNetworkFixture(t);
  const errors = t.mock.method(console, "error", () => {});

  const failedConnections = [];
  for (const sessionId of failureRooms) {
    failedConnections.push({ ...await connect(sessionId), sessionId });
  }
  const healthy = await connect("surviving-room");
  const clientDeletes = t.mock.method(state.clients, "delete");
  const roomDeletes = t.mock.method(state.sessions, "delete");
  const heldWrites: { id: string; complete: () => void; duplicate: () => void }[] = [];
  const completionOrder: string[] = [];
  const failures = failedConnections.map((failed, index) => {
  const terminate = t.mock.method(failed.serverWs, "terminate");
  const failure = new Error(`injected ping transport failure ${index}`);
  const sequence: string[] = [];
  // events.once rejects on any "error" event, so observe close independently
  // while explicitly awaiting the expected error below.
  const failedClose = closed(failed.serverWs);
  const failedClientClose = closed(failed.ws);
  const failureEvent = event(failed.serverWs, "error");
  failed.serverWs.on("close", () => sequence.push("close"));
  failed.serverWs.on("error", () => sequence.push("error"));

  // Intercept only the real server socket's outgoing ping frame. The production
  // WebSocket ping method and its sender remain in use.
  const transport = failed.serverWs as unknown as {
    _socket: { write: (...args: any[]) => unknown };
    _sender: { onerror(error: Error): void };
  };
  const originalWrite = transport._socket.write;
  let injectedPings = 0;
  let awaitingPingPayloadCallback = false;
  transport._socket.write = function (frame: unknown, ...args: unknown[]) {
    if (Buffer.isBuffer(frame) && frame.length > 0 && (frame[0] & 0x0f) === 0x09) {
      awaitingPingPayloadCallback = true;
      return true;
    }
    if (awaitingPingPayloadCallback) {
      awaitingPingPayloadCallback = false;
      injectedPings++;
      const callback = args.find(argument => typeof argument === "function") as
        | ((error?: Error) => void)
        | undefined;
      assert.ok(callback, "real ping writes must provide their completion callback");
      const complete = () => {
        completionOrder.push(failed.id);
        // Match the transport-error event followed by the ping write callback;
        // the server's termination then produces the real close event.
        transport._sender.onerror(failure);
        callback(failure);
        sequence.push("ping-callback");
      };
      if (reverseCompletion) {
        heldWrites.push({ id: failed.id, complete, duplicate: () => callback(failure) });
      } else {
        queueMicrotask(complete);
      }
      return true;
    }
    return Reflect.apply(originalWrite, this, [frame, ...args]);
  };
  t.after(() => {
    transport._socket.write = originalWrite;
  });
  return {
    failed, failure, sequence, terminate,
    injectedPings: () => injectedPings,
    completed: Promise.all([failureEvent, failedClose, failedClientClose]),
  };
  });

  healthy.ws.on("ping", data => healthy.ws.pong(data));
  const healthyPong = event(healthy.serverWs, "pong");
  assert.doesNotThrow(() => t.mock.timers.tick(30000));
  // All failing writes are intercepted in one tick, before network close completes.
  assert.deepEqual(failures.map(failure => failure.injectedPings()), failureRooms.map(() => 1));
  if (reverseCompletion) {
    const registrationOrder = failedConnections.map(failed => failed.id);
    assert.deepEqual(heldWrites.map(write => write.id), registrationOrder);
    await healthyPong;
    assert.deepEqual(completionOrder, [], "no failure may complete before explicitly released");
    assert.equal(clientDeletes.mock.callCount(), 0);
    assert.equal(roomDeletes.mock.callCount(), 0);
    assert.equal(server.getActiveClientCount(), failures.length + 1);
    const released = new Set<string>();
    for (const write of [...heldWrites].reverse()) {
      write.complete();
      write.duplicate();
      released.add(write.id);
      assert.equal(clientDeletes.mock.callCount(), released.size);
      for (const failed of failedConnections) {
        assert.equal(state.clients.has(failed.id), !released.has(failed.id),
          "out-of-order failure must remove only its own connection");
        const remaining = failedConnections.filter(peer =>
          peer.sessionId === failed.sessionId && !released.has(peer.id)).map(peer => peer.id);
        assert.deepEqual([...(state.sessions.get(failed.sessionId) ?? [])], remaining);
        assert.equal(roomDeletes.mock.calls.filter(call =>
          call.arguments[0] === failed.sessionId).length, remaining.length === 0 ? 1 : 0);
      }
      assert.equal(state.clients.get(healthy.id)!.isAlive, true);
    }
    assert.deepEqual(completionOrder, [...registrationOrder].reverse());
  }
  await Promise.all([...failures.map(failure => failure.completed), healthyPong]);
  // Replay retained write callbacks after actual close events as well.
  for (const write of heldWrites) write.duplicate();

  const websocketErrors = errors.mock.calls.filter(call =>
    typeof call.arguments[0] === "string" && call.arguments[0].startsWith("[AICC WebSocket]"),
  );
  assert.equal(websocketErrors.length, failures.length * 2);
  for (const { failed, failure, sequence, terminate, completed } of failures) {
  assert.deepEqual(sequence, ["error", "ping-callback", "close"]);
  assert.equal((await completed)[0][0], failure, "each socket must emit its own error object");
  assert.equal(terminate.mock.callCount(), 1);
  assert.equal(failed.ws.readyState, WebSocket.CLOSED);
  assert.equal(state.clients.has(failed.id), false);
  assert.equal(clientDeletes.mock.calls.filter(call => call.arguments[0] === failed.id).length, 1);
  assert.equal(state.sessions.has(failed.sessionId), false, "the now-empty room must be removed");
  const socketErrors = websocketErrors.filter(call =>
    call.arguments[0] === `[AICC WebSocket] Client error (${failed.id}):`);
  assert.equal(socketErrors.length, 1);
  assert.equal(socketErrors[0].arguments[1], failure);
  const pingErrors = websocketErrors.filter(call =>
    call.arguments[0] === "[AICC WebSocket] Heartbeat ping failed:" &&
    call.arguments[1].clientId === failed.id);
  assert.equal(pingErrors.length, 1);
  assert.deepEqual(pingErrors[0].arguments, [
    "[AICC WebSocket] Heartbeat ping failed:",
    { clientId: failed.id, sessionId: failed.sessionId },
    failure,
  ]);
  }
  for (const sessionId of new Set(failureRooms)) {
    assert.equal(roomDeletes.mock.calls.filter(call => call.arguments[0] === sessionId).length, 1);
  }
  assert.equal(clientDeletes.mock.callCount(), failures.length);
  assert.equal(roomDeletes.mock.callCount(), new Set(failureRooms).size);
  assert.equal(server.getActiveClientCount(), 1);
  assert.equal(server.getActiveSessionCount(), 1);
  assert.equal(state.clients.has(healthy.id), true);
  assert.equal(state.clients.get(healthy.id)!.isAlive, true);

  // Exercise incoming application traffic and its response, not just server broadcasts.
  const rejoined = event(healthy.ws, "message");
  healthy.ws.send(JSON.stringify({ type: "join", sessionId: "surviving-room" }));
  const [joinedData] = await rejoined;
  assert.equal(JSON.parse(joinedData.toString()).type, "joined");

  const healthyMessage = event(healthy.ws, "message");
  server.broadcastToSession("surviving-room", { type: "session_started", sessionId: "surviving-room" });
  const [messageData] = await healthyMessage;
  assert.deepEqual(JSON.parse(messageData.toString()), {
    type: "session_started",
    sessionId: "surviving-room",
  });

  const nextHealthyPong = event(healthy.serverWs, "pong");
  t.mock.timers.tick(30000);
  await nextHealthyPong;
  for (const write of heldWrites) write.duplicate();
  assert.equal(server.getActiveClientCount(), 1);
  assert.equal(server.getActiveSessionCount(), 1);
  assert.deepEqual([...state.sessions.get("surviving-room")!], [healthy.id]);
  assert.equal(state.clients.get(healthy.id)!.isAlive, true);
  assert.equal(clientDeletes.mock.callCount(), failures.length);
  assert.equal(roomDeletes.mock.callCount(), new Set(failureRooms).size);
  assert.equal(errors.mock.calls.filter(call =>
    typeof call.arguments[0] === "string" &&
    call.arguments[0].startsWith("[AICC WebSocket]")).length, failures.length * 2);
  for (const { sequence, terminate } of failures) {
    assert.deepEqual(sequence, ["error", "ping-callback", "close"]);
    assert.equal(terminate.mock.callCount(), 1);
  }
});
}
}

for (const hasPeer of [false, true]) {
test(`real ping transport callback errors and socket events clean only the failed connection once (peer: ${hasPeer})`, { timeout: 10000 }, async (t) => {
  const { server, state, connect, event, closed } = await authenticatedNetworkFixture(t);
  const errors = t.mock.method(console, "error", () => {});

  const failed = await connect("transport-failure-room");
  const peer = hasPeer ? await connect("transport-failure-room") : undefined;
  const healthy = await connect("surviving-room");
  const peerMessages: unknown[] = [];
  const healthyMessages: unknown[] = [];
  peer?.ws.on("message", data => peerMessages.push(JSON.parse(data.toString())));
  healthy.ws.on("message", data => healthyMessages.push(JSON.parse(data.toString())));
  const failure = new Error("injected ping transport failure");
  const sequence: string[] = [];
  // events.once rejects on any "error" event, so observe close independently
  // while explicitly awaiting the expected error below.
  const failedClose = closed(failed.serverWs);
  const failedClientClose = closed(failed.ws);
  const failureEvent = event(failed.serverWs, "error");
  failed.serverWs.on("close", () => sequence.push("close"));
  failed.serverWs.on("error", () => sequence.push("error"));

  // Intercept only the real server socket's outgoing ping frame. The production
  // WebSocket ping method and its sender remain in use.
  const transport = failed.serverWs as unknown as {
    _socket: { write: (...args: any[]) => unknown };
    _sender: { onerror(error: Error): void };
  };
  const originalWrite = transport._socket.write;
  let injectedPings = 0;
  let awaitingPingPayloadCallback = false;
  transport._socket.write = function (frame: unknown, ...args: unknown[]) {
    if (Buffer.isBuffer(frame) && frame.length > 0 && (frame[0] & 0x0f) === 0x09) {
      awaitingPingPayloadCallback = true;
      return true;
    }
    if (awaitingPingPayloadCallback) {
      awaitingPingPayloadCallback = false;
      injectedPings++;
      const callback = args.find(argument => typeof argument === "function") as
        | ((error?: Error) => void)
        | undefined;
      assert.ok(callback, "real ping writes must provide their completion callback");
      queueMicrotask(() => {
        // Match the transport-error event followed by the ping write callback;
        // the server's termination then produces the real close event.
        transport._sender.onerror(failure);
        callback(failure);
        sequence.push("ping-callback");
      });
      return true;
    }
    return Reflect.apply(originalWrite, this, [frame, ...args]);
  };
  t.after(() => {
    transport._socket.write = originalWrite;
  });

  healthy.ws.on("ping", data => healthy.ws.pong(data));
  peer?.ws.on("ping", data => peer.ws.pong(data));
  const peerPong = peer ? event(peer.serverWs, "pong") : Promise.resolve();
  const healthyPong = event(healthy.serverWs, "pong");
  assert.doesNotThrow(() => t.mock.timers.tick(30000));
  await Promise.all([failureEvent, failedClose, failedClientClose, healthyPong, peerPong]);

  assert.deepEqual(sequence, ["error", "ping-callback", "close"]);
  assert.equal(injectedPings, 1, "the deterministic failure must occur at the real ping write");
  assert.equal(failed.ws.readyState, WebSocket.CLOSED);
  assert.equal(state.clients.has(failed.id), false);
  assert.equal(state.sessions.has("transport-failure-room"), hasPeer, "only an empty room is removed");
  assert.equal(server.getActiveClientCount(), hasPeer ? 2 : 1);
  assert.equal(server.getActiveSessionCount(), hasPeer ? 2 : 1);
  assert.equal(state.clients.has(healthy.id), true);
  const websocketErrors = errors.mock.calls.filter(call =>
    typeof call.arguments[0] === "string" && call.arguments[0].startsWith("[AICC WebSocket]"),
  );
  assert.equal(websocketErrors.length, 2, "the socket error and ping callback error are each reported once");
  assert.equal(websocketErrors[0].arguments[0], `[AICC WebSocket] Client error (${failed.id}):`);
  assert.deepEqual(websocketErrors[1].arguments, [
    "[AICC WebSocket] Heartbeat ping failed:",
    { clientId: failed.id, sessionId: "transport-failure-room" },
    failure,
  ]);

  const healthyMessage = event(healthy.ws, "message");
  server.broadcastToSession("surviving-room", { type: "session_started", sessionId: "surviving-room" });
  const [messageData] = await healthyMessage;
  assert.deepEqual(JSON.parse(messageData.toString()), {
    type: "session_started",
    sessionId: "surviving-room",
  });

  const nextHealthyPong = event(healthy.serverWs, "pong");
  const nextPeerPong = peer ? event(peer.serverWs, "pong") : Promise.resolve();
  t.mock.timers.tick(30000);
  await Promise.all([nextHealthyPong, nextPeerPong]);
  if (peer) {
    assert.equal(peer.ws.readyState, WebSocket.OPEN);
    assert.equal(state.clients.get(peer.id)!.isAlive, true);
    assert.deepEqual([...state.sessions.get("transport-failure-room")!], [peer.id]);
    // A post-close, post-heartbeat frame is an ordered delivery barrier: all
    // disconnect notices must have arrived before this frame on the same socket.
    const marker = { type: "session_started", sessionId: "transport-failure-room" };
    const delivered = event(peer.ws, "message");
    server.broadcastToSession("transport-failure-room", marker);
    const [data] = await delivered;
    assert.deepEqual(JSON.parse(data.toString()), marker);
    assert.deepEqual(peerMessages, [{ type: "user_disconnected" }, marker],
      "the error, failed ping callback and real close must produce exactly one notice");
  }
  assert.equal(healthy.ws.readyState, WebSocket.OPEN);
  assert.equal(state.clients.get(healthy.id)!.isAlive, true);
  const finalHealthyMessage = event(healthy.ws, "message");
  const finalMarker = { type: "session_ended", sessionId: "surviving-room" };
  server.broadcastToSession("surviving-room", finalMarker);
  const [finalData] = await finalHealthyMessage;
  assert.deepEqual(JSON.parse(finalData.toString()), finalMarker);
  assert.deepEqual(healthyMessages, [{
    type: "session_started", sessionId: "surviving-room",
  }, finalMarker], "the other room must not receive disconnect notices or the peer room's marker");
  assert.equal(server.getActiveClientCount(), hasPeer ? 2 : 1);
  assert.equal(server.getActiveSessionCount(), hasPeer ? 2 : 1);
  assert.deepEqual([...state.sessions.get("surviving-room")!], [healthy.id]);
});
}

for (const previousAgent of [null, "previous-agent"]) {
test(`assignment API ${previousAgent ? "replaces an existing agent" : "assigns an agent"} once and delivers to every healthy participant`, async (t) => {
  const { server: websocket, participant } = fixture(t);
  participant("failed", "throw");
  const customer = participant("customer-device-1", "ok", "session", "customer-user");
  const customerSecondDevice = participant("customer-device-2", "ok", "session", "customer-user");
  const agent = participant("agent-device-1", "ok", "session", "agent-user");
  const agentSecondDevice = participant("agent-device-2", "ok", "session", "agent-user");
  const unrelated = participant("unrelated", "ok", "other-session");
  let saves = 0;
  let session: ChatSession = {
    id: "session", petitionId: null, userId: null, userName: "test",
    status: "active", assignedDepartment: null, assignedAgent: previousAgent,
    startedAt: new Date(0), endedAt: null, metadata: null,
    createdAt: new Date(0), updatedAt: new Date(0),
  };
  const original = { ...session };
  const storage = {
    getUser: async (id) => {
      assert.equal(id, "agent");
      return {
        id, username: id, password: "unused-test-password",
        role: "admin", department: null, isActive: "true",
      };
    },
    updateChatSession: async (id, updates) => {
      saves++;
      assert.equal(id, session.id);
      assert.equal(session.assignedAgent, previousAgent);
      assert.deepEqual(updates, { assignedAgent: "agent" });
      for (const recipient of [customer, customerSecondDevice, agent, agentSecondDevice]) {
        assert.deepEqual(recipient.received, [], "participants must not be notified before saving");
      }
      session = { ...session, ...updates };
      return session;
    },
  } satisfies Partial<AiccStorage>;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => true) as typeof req.isAuthenticated;
    req.user = { role: "admin" } as Express.User;
    next();
  });
  app.use("/api/aicc", createAiccRouter(storage as AiccStorage, () => websocket));
  const http = app.listen(0, "127.0.0.1");
  t.after(() => http.close());
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/aicc/sessions/session`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ assignedAgent: "agent" }),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify({
    ...original, assignedAgent: "agent",
  })));
  assert.equal(session.assignedAgent, "agent");
  assert.equal(saves, 1);
  const expected = [{ type: "session_started", sessionId: session.id }];
  for (const recipient of [customer, customerSecondDevice, agent, agentSecondDevice]) {
    assert.deepEqual(recipient.received, expected);
    assert.equal(recipient.attempts(), 1);
  }
  assert.deepEqual(unrelated.received, []);
  assert.equal(unrelated.attempts(), 0);
});
}

test("assignment API notifies a participant after they reconnect between agent replacements", async (t) => {
  const { server: websocket, state, participant } = fixture(t);
  const disconnectedCustomer = participant("customer-old-connection", "ok", "session", "customer-user");
  const persistentAgent = participant("persistent-agent-connection", "ok", "session", "agent-user");
  let saves = 0;
  let session: ChatSession = {
    id: "session", petitionId: null, userId: null, userName: "test",
    status: "active", assignedDepartment: null, assignedAgent: "old-agent",
    startedAt: new Date(0), endedAt: null, metadata: null,
    createdAt: new Date(0), updatedAt: new Date(0),
  };
  const expectedAgents = ["first-replacement", "second-replacement"];
  const storage = {
    getUser: async (id) => {
      assert.ok(expectedAgents.includes(id));
      return {
        id, username: id, password: "unused-test-password",
        role: "admin", department: null, isActive: "true",
      };
    },
    updateChatSession: async (id: string, updates: Partial<ChatSession>) => {
      assert.equal(id, session.id);
      assert.equal(session.assignedAgent, saves === 0 ? "old-agent" : expectedAgents[saves - 1]);
      assert.deepEqual(updates, { assignedAgent: expectedAgents[saves] });
      session = { ...session, ...updates };
      saves++;
      return session;
    },
  } satisfies Partial<AiccStorage>;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => true) as typeof req.isAuthenticated;
    req.user = { role: "admin" } as Express.User;
    next();
  });
  app.use("/api/aicc", createAiccRouter(storage as AiccStorage, () => websocket));
  const http = app.listen(0, "127.0.0.1");
  t.after(() => http.close());
  await once(http, "listening");
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const patchAssignment = (assignedAgent: string) => fetch(
    `http://127.0.0.1:${address.port}/api/aicc/sessions/session`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assignedAgent }),
    },
  );
  const firstResponse = await patchAssignment(expectedAgents[0]);
  assert.equal(firstResponse.status, 200);
  assert.equal((await firstResponse.json()).assignedAgent, expectedAgents[0]);
  const firstNotice = { type: "session_started", sessionId: session.id };
  assert.deepEqual(disconnectedCustomer.received, [firstNotice]);
  assert.deepEqual(persistentAgent.received, [firstNotice]);
  assert.equal(saves, 1);

  state.handleDisconnect("customer-old-connection");
  const disconnectedAttempts = disconnectedCustomer.attempts();
  assert.equal(state.clients.has("customer-old-connection"), false);

  const reconnectedCustomer = participant(
    "customer-new-connection",
    "ok",
    "temporary-session",
    "customer-user",
  );
  await state.handleMessage("customer-new-connection", {
    type: "join",
    sessionId: session.id,
    senderId: "customer-user",
    senderName: "test customer",
  });
  assert.equal(state.clients.get("customer-new-connection")?.sessionId, session.id);
  assert.ok(state.sessions.get(session.id)?.has("customer-new-connection"));
  assert.ok(!state.sessions.get(session.id)?.has("customer-old-connection"));

  // Isolate the second replacement's messages from the first event and rejoin notices.
  persistentAgent.received.length = 0;
  reconnectedCustomer.received.length = 0;
  const persistentAgentAttempts = persistentAgent.attempts();
  const reconnectedCustomerAttempts = reconnectedCustomer.attempts();
  const secondResponse = await patchAssignment(expectedAgents[1]);
  assert.equal(secondResponse.status, 200);
  assert.equal((await secondResponse.json()).assignedAgent, expectedAgents[1]);
  assert.equal(session.assignedAgent, expectedAgents[1]);
  assert.equal(saves, 2);
  assert.deepEqual(reconnectedCustomer.received, [firstNotice]);
  assert.deepEqual(persistentAgent.received, [firstNotice]);
  assert.equal(reconnectedCustomer.attempts(), reconnectedCustomerAttempts + 1);
  assert.equal(persistentAgent.attempts(), persistentAgentAttempts + 1);
  assert.equal(disconnectedCustomer.attempts(), disconnectedAttempts);
});
