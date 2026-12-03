import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { request, type Server, createServer, type ClientRequest } from "node:http";
import { fileURLToPath } from "node:url";
import { gzipSync, gunzipSync } from "node:zlib";
import test from "node:test";
import express from "express";
import { createAiccRouter } from "./aicc-routes";
import type { AiccStorage } from "./storage";
import { createChatSessionSchema, insertAiccStatisticSchema, insertChatMessageSchema, insertChatSessionSchema, updateChatSessionSchema } from "@shared/schema";
import type {
  AiccSetting,
  AiccStatistic,
  ChatMessage,
  ChatSession,
  InsertAiccStatistic,
  InsertChatSession,
  User,
} from "@shared/schema";

type TestContext = Parameters<typeof test>[1] extends (context: infer T) => unknown ? T : never;

// Keep transport observation separate from each scenario's storage/event assertions.
function disconnectablePost(
  t: TestContext,
  url: string,
  headers: Record<string, string> = {},
  onResponse?: () => void,
  makeRequest: typeof request = request,
) {
  const client = makeRequest(url, {
    method: "POST", agent: false,
    headers: { "content-type": "application/json", ...headers },
  });
  const errors: Error[] = [];
  const failed = new Promise<void>((resolve) => {
    client.on("error", (error) => { errors.push(error); resolve(); });
  });
  // events.once(close) would reject on the intentional error before close arrives.
  const closed = new Promise<void>((resolve) => client.once("close", resolve));
  client.on("response", (response) => { onResponse?.(); response.resume(); });
  t.after(() => client.destroy());
  return {
    client,
    async disconnect(serverClosed: Promise<void>) {
      client.destroy();
      await Promise.all([closed, failed, serverClosed]);
      assert.equal(errors.length, 1);
      assert.equal((errors[0] as NodeJS.ErrnoException).code, "ECONNRESET");
    },
  };
}

// Drive the real helper with controlled transport events. Network scenarios below
// still use node:http; these controls specifically guard the helper's assertions.
function controlledDisconnect(t: TestContext, errorCodes: string[]) {
  const transport = new EventEmitter();
  let destroyed = false;
  const client = Object.assign(transport, {
    destroy() {
      if (!destroyed) {
        destroyed = true;
        for (const code of errorCodes) {
          transport.emit("error", Object.assign(new Error("controlled disconnect"), { code }));
        }
        transport.emit("close");
      }
      return client;
    },
  });
  const makeRequest = t.mock.fn(() => client as unknown as ClientRequest);
  const result = disconnectablePost(
    t, "http://127.0.0.1/controlled", {}, undefined, makeRequest as typeof request,
  );
  assert.equal(makeRequest.mock.callCount(), 1);
  return result;
}

test("disconnectablePost accepts exactly one ECONNRESET with both sides closed", {
  timeout: 2000,
}, async (t) => {
  const client = controlledDisconnect(t, ["ECONNRESET"]);
  await client.disconnect(Promise.resolve());
});

for (const { label, codes, actual, expected } of [
  { label: "an unexpected error code", codes: ["EPIPE"], actual: "EPIPE", expected: "ECONNRESET" },
  { label: "duplicate ECONNRESET errors", codes: ["ECONNRESET", "ECONNRESET"], actual: 2, expected: 1 },
  { label: "an extra error after ECONNRESET", codes: ["ECONNRESET", "EPIPE"], actual: 2, expected: 1 },
]) {
  test(`disconnectablePost rejects ${label}`, { timeout: 2000 }, async (t) => {
    const client = controlledDisconnect(t, codes);
    await assert.rejects(client.disconnect(Promise.resolve()), {
      name: "AssertionError", code: "ERR_ASSERTION", actual, expected,
    });
  });
}

test("disconnectablePost waits for server close after client error and close", {
  timeout: 2000,
}, async (t) => {
  const client = controlledDisconnect(t, ["ECONNRESET"]);
  let closeServer!: () => void;
  const serverClosed = new Promise<void>((resolve) => { closeServer = resolve; });
  let settled = false;
  const disconnect = client.disconnect(serverClosed).finally(() => { settled = true; });
  try {
    // A full event-loop turn drains the helper's promise continuations without
    // using a sleep or resolving the server gate prematurely.
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(settled, false, "Client close alone must not complete disconnection");
  } finally {
    closeServer();
    await disconnect;
  }
  assert.equal(settled, true, "Server close releases the waiting disconnect");
});

function observeDisconnectedResponse(
  res: express.Response,
  serverClosed: { resolve: () => void },
  responseAttempted: { resolve: () => void },
  checkResponse: (body: unknown) => void,
  onClose?: () => void,
) {
  res.once("close", () => {
    onClose?.();
    serverClosed.resolve();
  });
  const json = res.json.bind(res);
  res.json = (body) => {
    checkResponse(body);
    const result = json(body);
    // Resolve only after the real response method has returned.
    responseAttempted.resolve();
    return result;
  };
}

function teardownDisconnectServer(t: TestContext, server: Server, release = () => {}) {
  t.after(() => {
    try {
      release();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
}

test("disconnected response observation signals repeated close only once without completing a response", async (t) => {
  const events: string[] = [];
  const json = t.mock.fn();
  const response = Object.assign(new EventEmitter(), { json });
  const onClose = t.mock.fn(() => { events.push("onClose"); });
  const serverClosed = { resolve: t.mock.fn(() => { events.push("serverClosed"); }) };
  const responseAttempted = { resolve: t.mock.fn() };
  const checkResponse = t.mock.fn();
  observeDisconnectedResponse(
    response as unknown as express.Response,
    serverClosed,
    responseAttempted,
    checkResponse,
    onClose,
  );

  response.emit("close");
  response.emit("close");
  await new Promise<void>((resolve) => setImmediate(resolve));
  response.emit("close");
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(onClose.mock.callCount(), 1);
  assert.equal(serverClosed.resolve.mock.callCount(), 1);
  assert.deepEqual(events, ["onClose", "serverClosed"]);
  assert.equal(responseAttempted.resolve.mock.callCount(), 0,
    "Closing the connection must not signal a response attempt");
  assert.equal(checkResponse.mock.callCount(), 0);
  assert.equal(json.mock.callCount(), 0);
});

for (const closeTiming of ["before", "after"] as const) {
  test(`disconnected response observation separates close ${closeTiming} successful json`, async (t) => {
    const events: string[] = [];
    const body = { success: true };
    const result = {};
    const closeEvents = ["onClose", "serverClosed"];
    const responseEvents = ["check", "json", "responseAttempted"];
    const onClose = t.mock.fn(() => { events.push("onClose"); });
    const serverClosed = { resolve: t.mock.fn(() => { events.push("serverClosed"); }) };
    const responseAttempted = { resolve: t.mock.fn(() => { events.push("responseAttempted"); }) };
    const checkResponse = t.mock.fn((value: unknown) => {
      assert.equal(value, body);
      events.push("check");
    });
    const json = t.mock.fn(function (this: unknown, value: unknown) {
      assert.equal(this, response);
      assert.equal(value, body);
      assert.equal(responseAttempted.resolve.mock.callCount(), 0,
        "Response completion must wait for json to return, regardless of close");
      events.push("json");
      return result;
    });
    const response = Object.assign(new EventEmitter(), { json });
    observeDisconnectedResponse(
      response as unknown as express.Response,
      serverClosed, responseAttempted, checkResponse, onClose,
    );

    const closeRepeatedly = async () => {
      const attemptsBeforeClose = responseAttempted.resolve.mock.callCount();
      response.emit("close");
      response.emit("close");
      await new Promise<void>((resolve) => setImmediate(resolve));
      response.emit("close");
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.equal(onClose.mock.callCount(), 1);
      assert.equal(serverClosed.resolve.mock.callCount(), 1);
      assert.equal(response.listenerCount("close"), 0, "The once listener must be removed");
      assert.equal(responseAttempted.resolve.mock.callCount(), attemptsBeforeClose,
        "Close must neither complete a pending response nor complete it again");
    };

    if (closeTiming === "before") {
      await closeRepeatedly();
      assert.deepEqual(events, closeEvents);
      assert.equal(checkResponse.mock.callCount(), 0);
      assert.equal(json.mock.callCount(), 0);
    }

    assert.equal(response.json(body), result);
    assert.equal(responseAttempted.resolve.mock.callCount(), 1);
    assert.equal(checkResponse.mock.callCount(), 1);
    assert.equal(json.mock.callCount(), 1);
    if (closeTiming === "after") {
      assert.deepEqual(events, responseEvents);
      assert.equal(onClose.mock.callCount(), 0);
      assert.equal(serverClosed.resolve.mock.callCount(), 0);
      await closeRepeatedly();
    } else {
      // A later close must not re-arm the listener after a successful json call.
      await closeRepeatedly();
    }
    assert.deepEqual(events, closeTiming === "before"
      ? [...closeEvents, ...responseEvents]
      : [...responseEvents, ...closeEvents]);
  });
}

for (const firstClosedIndex of [0, 1] as const) {
  test(`disconnected response observation isolates two responses when response ${firstClosedIndex} closes first`, async (t) => {
    const events: string[] = [];
    const observers = ["first", "second"].map((id) => {
      const body = { response: id };
      const result = { sent: id };
      const onClose = t.mock.fn(() => { events.push(`${id}:onClose`); });
      const serverClosed = { resolve: t.mock.fn(() => { events.push(`${id}:serverClosed`); }) };
      const responseAttempted = { resolve: t.mock.fn(() => { events.push(`${id}:responseAttempted`); }) };
      const checkResponse = t.mock.fn((value: unknown) => {
        assert.equal(value, body, "Each observer checks only its own body");
        events.push(`${id}:check`);
      });
      const json = t.mock.fn(function (this: unknown, value: unknown) {
        assert.equal(this, response, "Each original json retains its own receiver");
        assert.equal(value, body);
        assert.equal(responseAttempted.resolve.mock.callCount(), 0,
          "This response must not complete before its own json returns");
        events.push(`${id}:json`);
        return result;
      });
      const response = Object.assign(new EventEmitter(), { json });
      observeDisconnectedResponse(
        response as unknown as express.Response,
        serverClosed, responseAttempted, checkResponse, onClose,
      );
      return { id, body, result, response, json, onClose, serverClosed, responseAttempted, checkResponse };
    });
    const firstClosed = observers[firstClosedIndex];
    const firstSent = observers[1 - firstClosedIndex];
    const assertState = (observer: typeof firstClosed, closed: number, sent: number) => {
      assert.equal(observer.onClose.mock.callCount(), closed, `${observer.id}: onClose`);
      assert.equal(observer.serverClosed.resolve.mock.callCount(), closed, `${observer.id}: serverClosed`);
      assert.equal(observer.responseAttempted.resolve.mock.callCount(), sent, `${observer.id}: responseAttempted`);
      assert.equal(observer.checkResponse.mock.callCount(), sent, `${observer.id}: check`);
      assert.equal(observer.json.mock.callCount(), sent, `${observer.id}: json`);
      assert.equal(observer.response.listenerCount("close"), 1 - closed, `${observer.id}: close listener`);
    };
    assertState(firstClosed, 0, 0);
    assertState(firstSent, 0, 0);

    firstClosed.response.emit("close");
    assertState(firstClosed, 1, 0);
    assertState(firstSent, 0, 0);

    assert.equal(firstSent.response.json(firstSent.body), firstSent.result);
    assertState(firstClosed, 1, 0);
    assertState(firstSent, 0, 1);

    firstSent.response.emit("close");
    assertState(firstClosed, 1, 0);
    assertState(firstSent, 1, 1);

    assert.equal(firstClosed.response.json(firstClosed.body), firstClosed.result);
    const expectedEvents = [
      `${firstClosed.id}:onClose`, `${firstClosed.id}:serverClosed`,
      `${firstSent.id}:check`, `${firstSent.id}:json`, `${firstSent.id}:responseAttempted`,
      `${firstSent.id}:onClose`, `${firstSent.id}:serverClosed`,
      `${firstClosed.id}:check`, `${firstClosed.id}:json`, `${firstClosed.id}:responseAttempted`,
    ];
    assertState(firstClosed, 1, 1);
    assertState(firstSent, 1, 1);
    assert.deepEqual(events, expectedEvents);

    // Later duplicate closes must not signal either observer again.
    await new Promise<void>((resolve) => setImmediate(resolve));
    firstClosed.response.emit("close");
    firstSent.response.emit("close");
    await new Promise<void>((resolve) => setImmediate(resolve));
    assertState(firstClosed, 1, 1);
    assertState(firstSent, 1, 1);
    assert.deepEqual(events, expectedEvents);
  });
}

for (const failedIndex of [0, 1] as const) {
  test(`disconnected response observation isolates json failure and retry for response ${failedIndex}`, async (t) => {
    const failure = new Error("injected isolated json failure");
    const events: string[] = [];
    const observers = ["first", "second"].map((id, index) => {
      const body = { response: id, attempt: "initial" };
      const retryBody = { response: id, attempt: "retry" };
      const result = { sent: id };
      const serverClosed = { resolve: t.mock.fn() };
      const onClose = t.mock.fn();
      const responseAttempted = { resolve: t.mock.fn(() => { events.push(`${id}:completed`); }) };
      const checkResponse = t.mock.fn((value: unknown) => {
        assert.equal(value, json.mock.callCount() === 0 ? body : retryBody);
        events.push(`${id}:check`);
      });
      let attempts = 0;
      const json = t.mock.fn(function (this: unknown, value: unknown) {
        assert.equal(this, response, "The original json keeps its own receiver");
        assert.equal(value, attempts === 0 ? body : retryBody);
        assert.equal(responseAttempted.resolve.mock.callCount(), 0,
          "Completion must wait for this response's json to return");
        attempts++;
        events.push(`${id}:json`);
        if (index === failedIndex && attempts === 1) throw failure;
        return result;
      });
      const response = Object.assign(new EventEmitter(), { json });
      observeDisconnectedResponse(
        response as unknown as express.Response,
        serverClosed, responseAttempted, checkResponse, onClose,
      );
      return { id, body, retryBody, result, response, json, checkResponse, responseAttempted, serverClosed, onClose };
    });
    const failed = observers[failedIndex];
    const healthy = observers[1 - failedIndex];
    const assertState = (observer: typeof failed, attempts: number, completed: number) => {
      assert.equal(observer.json.mock.callCount(), attempts, `${observer.id}: original json`);
      assert.equal(observer.checkResponse.mock.callCount(), attempts, `${observer.id}: checks`);
      assert.equal(observer.responseAttempted.resolve.mock.callCount(), completed, `${observer.id}: completion`);
      assert.equal(observer.serverClosed.resolve.mock.callCount(), 0, `${observer.id}: server close`);
      assert.equal(observer.onClose.mock.callCount(), 0, `${observer.id}: close callback`);
      assert.equal(observer.response.listenerCount("close"), 1, `${observer.id}: close listener retained`);
    };

    assert.throws(() => failed.response.json(failed.body), (error) => error === failure);
    assertState(failed, 1, 0);
    assertState(healthy, 0, 0);

    assert.equal(healthy.response.json(healthy.body), healthy.result);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assertState(failed, 1, 0);
    assertState(healthy, 1, 1);
    const beforeRetry = [
      `${failed.id}:check`, `${failed.id}:json`,
      `${healthy.id}:check`, `${healthy.id}:json`, `${healthy.id}:completed`,
    ];
    assert.deepEqual(events, beforeRetry);

    assert.equal(failed.response.json(failed.retryBody), failed.result);
    assertState(failed, 2, 1);
    assertState(healthy, 1, 1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assertState(failed, 2, 1);
    assertState(healthy, 1, 1);
    assert.deepEqual(events, [
      ...beforeRetry, `${failed.id}:check`, `${failed.id}:json`, `${failed.id}:completed`,
    ]);
  });
}

for (const failingIndex of [0, 1] as const) {
  test(`disconnected response observation isolates onClose failure in response ${failingIndex}`, async (t) => {
    const failure = new Error("injected observer onClose failure");
    const events: string[] = [];
    const observers = ["first", "second"].map((id, index) => {
      const body = { response: id };
      const result = { sent: id };
      const onClose = t.mock.fn(() => {
        events.push(`${id}:onClose`);
        if (index === failingIndex) throw failure;
      });
      const serverClosed = { resolve: t.mock.fn(() => { events.push(`${id}:serverClosed`); }) };
      const responseAttempted = { resolve: t.mock.fn(() => { events.push(`${id}:responseAttempted`); }) };
      const checkResponse = t.mock.fn((value: unknown) => {
        assert.equal(value, body);
        events.push(`${id}:check`);
      });
      const json = t.mock.fn(function (this: unknown, value: unknown) {
        assert.equal(this, response);
        assert.equal(value, body);
        assert.equal(responseAttempted.resolve.mock.callCount(), 0,
          "Completion must wait for this response's json to return");
        events.push(`${id}:json`);
        return result;
      });
      const response = Object.assign(new EventEmitter(), { json });
      observeDisconnectedResponse(
        response as unknown as express.Response,
        serverClosed, responseAttempted, checkResponse, onClose,
      );
      return { id, body, result, response, json, onClose, serverClosed, responseAttempted, checkResponse };
    });
    const failed = observers[failingIndex];
    const healthy = observers[1 - failingIndex];
    const assertState = (observer: typeof failed, closed: number, signaled: number, sent: number) => {
      assert.equal(observer.onClose.mock.callCount(), closed, `${observer.id}: onClose`);
      assert.equal(observer.serverClosed.resolve.mock.callCount(), signaled, `${observer.id}: serverClosed`);
      assert.equal(observer.responseAttempted.resolve.mock.callCount(), sent, `${observer.id}: responseAttempted`);
      assert.equal(observer.checkResponse.mock.callCount(), sent, `${observer.id}: check`);
      assert.equal(observer.json.mock.callCount(), sent, `${observer.id}: json`);
    };

    assert.throws(() => failed.response.emit("close"), (error) => error === failure,
      "The exact onClose failure must propagate without changing the same-response policy");
    assertState(failed, 1, 0, 0);
    assertState(healthy, 0, 0, 0);
    assert.deepEqual(events, [`${failed.id}:onClose`]);

    healthy.response.emit("close");
    assertState(failed, 1, 0, 0);
    assertState(healthy, 1, 1, 0);
    assert.deepEqual(events, [
      `${failed.id}:onClose`, `${healthy.id}:onClose`, `${healthy.id}:serverClosed`,
    ]);

    assert.equal(healthy.response.json(healthy.body), healthy.result);
    assertState(failed, 1, 0, 0);
    assertState(healthy, 1, 1, 1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assertState(failed, 1, 0, 0);
    assertState(healthy, 1, 1, 1);
    assert.deepEqual(events, [
      `${failed.id}:onClose`, `${healthy.id}:onClose`, `${healthy.id}:serverClosed`,
      `${healthy.id}:check`, `${healthy.id}:json`, `${healthy.id}:responseAttempted`,
    ]);
  });
}

test("disconnected response observation completes only after json returns", () => {
  const events: string[] = [];
  const body = { success: true };
  const result = {};
  const response = Object.assign(new EventEmitter(), {
    json(this: unknown, value: unknown) {
      assert.equal(this, response, "The original json receiver is preserved");
      assert.equal(value, body);
      assert.deepEqual(events, ["check"], "Completion must not precede json");
      events.push("json");
      return result;
    },
  });
  observeDisconnectedResponse(
    response as unknown as express.Response,
    { resolve() { events.push("closed"); } },
    { resolve() { events.push("completed"); } },
    (value) => { assert.equal(value, body); events.push("check"); },
  );
  assert.equal(response.json(body), result);
  assert.deepEqual(events, ["check", "json", "completed"]);
});

test("disconnected response observation does not send or complete when checkResponse throws", async (t) => {
  const failure = new Error("injected response check failure");
  const body = { success: true };
  const json = t.mock.fn((_body: unknown) => ({}));
  const response = Object.assign(new EventEmitter(), { json });
  const serverClosed = { resolve: t.mock.fn() };
  const responseAttempted = { resolve: t.mock.fn() };
  const checkResponse = t.mock.fn((_body: unknown) => { throw failure; });
  observeDisconnectedResponse(
    response as unknown as express.Response,
    serverClosed,
    responseAttempted,
    checkResponse,
  );

  assert.throws(() => response.json(body), (error) => error === failure,
    "The exact check failure must propagate to the caller");
  assert.equal(checkResponse.mock.callCount(), 1);
  assert.equal(checkResponse.mock.calls[0].arguments[0], body);
  assert.equal(json.mock.callCount(), 0, "A failed check must prevent the original json call");
  assert.equal(responseAttempted.resolve.mock.callCount(), 0,
    "A failed check must not signal response completion");

  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(json.mock.callCount(), 0, "The failed response must not be sent later");
  assert.equal(responseAttempted.resolve.mock.callCount(), 0,
    "The failed response must remain incomplete after promise continuations drain");
  assert.equal(serverClosed.resolve.mock.callCount(), 0);
});

test("disconnected response observation does not complete when json throws", async () => {
  const failure = new Error("injected json failure");
  const events: string[] = [];
  const response = Object.assign(new EventEmitter(), {
    json() { events.push("json"); throw failure; },
  });
  observeDisconnectedResponse(
    response as unknown as express.Response,
    { resolve() { events.push("closed"); } },
    { resolve() { events.push("completed"); } },
    () => { events.push("check"); },
  );
  assert.throws(() => response.json(), (error) => error === failure);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["check", "json"]);
});

test("disconnected response observation completes only the successful retry after json throws", async () => {
  const failure = new Error("injected first json failure");
  const firstBody = { attempt: "failed" };
  const retryBody = { attempt: "successful" };
  const retryResult = { sent: retryBody };
  const events: string[] = [];
  const checkedBodies: unknown[] = [];
  const sentBodies: unknown[] = [];
  let completions = 0;
  const response = Object.assign(new EventEmitter(), {
    json(this: unknown, body: unknown) {
      assert.equal(this, response, "Both attempts preserve the original json receiver");
      sentBodies.push(body);
      assert.equal(completions, 0, "Neither attempt completes before json returns");
      if (sentBodies.length === 1) {
        assert.equal(body, firstBody);
        events.push("json:failed");
        throw failure;
      }
      assert.equal(body, retryBody);
      events.push("json:successful");
      return retryResult;
    },
  });
  observeDisconnectedResponse(
    response as unknown as express.Response,
    { resolve() { events.push("closed"); } },
    { resolve() { completions++; events.push("completed"); } },
    (body) => { checkedBodies.push(body); events.push("check"); },
  );

  const notReturned = Symbol("json did not return");
  let firstResult: unknown = notReturned;
  assert.throws(() => { firstResult = response.json(firstBody); }, (error) => error === failure);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(firstResult, notReturned, "The failed attempt must not return a success value");
  assert.equal(completions, 0);
  assert.deepEqual(events, ["check", "json:failed"]);
  assert.deepEqual(checkedBodies, [firstBody]);
  assert.deepEqual(sentBodies, [firstBody]);

  assert.equal(response.json(retryBody), retryResult, "The retry returns its own original json result");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(completions, 1, "Only the successful retry signals completion");
  assert.deepEqual(events, ["check", "json:failed", "check", "json:successful", "completed"]);
  assert.deepEqual(checkedBodies, [firstBody, retryBody]);
  assert.deepEqual(sentBodies, [firstBody, retryBody]);
  assert.equal(checkedBodies[0], firstBody);
  assert.equal(checkedBodies[1], retryBody);
});

// Run the failing hook in isolation: a body failure must never supply its exit code.
const releaseFailureChild = process.env.AICC_RELEASE_FAILURE_CONTRACT === "1";
const releaseFailureTestName = "disconnect teardown release failure child";
let verifyReleaseFailureCleanup: (() => Promise<void>) | undefined;
if (releaseFailureChild) {
  // A root hook observes resources even when the child test's after hook fails.
  test.after(async () => {
    assert.ok(verifyReleaseFailureCleanup, "The child body must finish setup");
    await verifyReleaseFailureCleanup();
    console.log("RELEASE_FAILURE_CLEANUP_VERIFIED");
  });
}

test(releaseFailureTestName, { skip: !releaseFailureChild, timeout: 5000 }, async (t) => {
  const server = createServer();
  const received = once(server, "request");
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const client = request(`http://127.0.0.1:${address.port}/`, { agent: false });
  client.on("error", () => {}); // Reset is expected when the live connection is closed.
  const clientClosed = new Promise<void>((resolve) => client.once("close", resolve));
  const serverClosed = new Promise<void>((resolve) => server.once("close", resolve));
  let releaseCalls = 0;
  verifyReleaseFailureCleanup = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      assert.equal(releaseCalls, 1);
      assert.equal(server.listening, false, "The listening server must be closed");
      await Promise.race([
        Promise.all([clientClosed, serverClosed]),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Live connection cleanup timed out")), 2000);
        }),
      ]);
      assert.equal(client.destroyed, true);
      assert.equal(server.address(), null);
    } finally {
      clearTimeout(timer);
      client.destroy();
      server.closeAllConnections();
      server.close();
    }
  };
  teardownDisconnectServer(t, server, () => {
    releaseCalls += 1;
    throw new Error("INJECTED_RELEASE_FAILURE");
  });
  client.end();
  await received;
  assert.equal(server.listening, true);
  assert.equal(client.destroyed, false, "Cleanup must exercise a live connection");
  console.log("RELEASE_FAILURE_BODY_PASSED");
});

test("disconnect teardown closes connections and listener despite release failure", { timeout: 20000 }, () => {
  const env = { ...process.env, AICC_RELEASE_FAILURE_CONTRACT: "1" };
  // Do not let Node mistake the isolated runner for its parent's test worker.
  delete (env as NodeJS.ProcessEnv).NODE_TEST_CONTEXT;
  const child = spawnSync(process.execPath, [
    "--import", "tsx", "--test", "--test-reporter=tap",
    `--test-name-pattern=^${releaseFailureTestName}$`,
    fileURLToPath(import.meta.url),
  ], {
    env,
    encoding: "utf8",
    timeout: 15000,
  });
  const output = `${child.stdout}\n${child.stderr}`;
  assert.equal(child.error, undefined, output);
  assert.equal(child.signal, null, output);
  assert.equal(child.status, 1, output);
  assert.match(output, /RELEASE_FAILURE_BODY_PASSED/);
  assert.match(output, /RELEASE_FAILURE_CLEANUP_VERIFIED/);
  assert.match(output, /failureType: 'hookFailed'/);
  assert.match(output, /INJECTED_RELEASE_FAILURE/);
  assert.match(output, /# fail 1\b/);
  assert.doesNotMatch(output, /failureType: 'testCodeFailure'|Live connection cleanup timed out/);
});

function rejectUnexpectedStorageCall(methodName: string) {
  return async (..._args: unknown[]): Promise<never> => {
    throw new Error(`Unexpected storage method call: ${methodName}`);
  };
}

const rejectingStorage = {
  getUser: rejectUnexpectedStorageCall("getUser"),
  createPetition: rejectUnexpectedStorageCall("createPetition"),
  convertChatSessionToPetition: rejectUnexpectedStorageCall("convertChatSessionToPetition"),
  getPetition: rejectUnexpectedStorageCall("getPetition"),
  getAiccSettingByFeature: rejectUnexpectedStorageCall("getAiccSettingByFeature"),
  getAllAiccSettings: rejectUnexpectedStorageCall("getAllAiccSettings"),
  createAiccSetting: rejectUnexpectedStorageCall("createAiccSetting"),
  updateAiccSetting: rejectUnexpectedStorageCall("updateAiccSetting"),
  getChatSession: rejectUnexpectedStorageCall("getChatSession"),
  getAllChatSessions: rejectUnexpectedStorageCall("getAllChatSessions"),
  getActiveChatSessions: rejectUnexpectedStorageCall("getActiveChatSessions"),
  createChatSession: rejectUnexpectedStorageCall("createChatSession"),
  updateChatSession: rejectUnexpectedStorageCall("updateChatSession"),
  closeChatSession: rejectUnexpectedStorageCall("closeChatSession"),
  getChatMessagesBySession: rejectUnexpectedStorageCall("getChatMessagesBySession"),
  createChatMessage: rejectUnexpectedStorageCall("createChatMessage"),
  markMessagesAsRead: rejectUnexpectedStorageCall("markMessagesAsRead"),
  getAiccStatisticByDate: rejectUnexpectedStorageCall("getAiccStatisticByDate"),
  getAllAiccStatistics: rejectUnexpectedStorageCall("getAllAiccStatistics"),
  createAiccStatistic: rejectUnexpectedStorageCall("createAiccStatistic"),
  updateAiccStatistic: rejectUnexpectedStorageCall("updateAiccStatistic"),
} satisfies AiccStorage;

function parseAdminMessage(body: unknown) {
  return { ...insertChatMessageSchema.parse(body), senderType: "agent", senderId: "admin-id", senderName: "admin" };
}

function activeAgent(id: string): User {
  return {
    id,
    username: id,
    password: "unused-test-password",
    role: "admin",
    department: null,
    isActive: "true",
  };
}

const assignmentUsers = new Map([
  "agent-id", "first-agent", "second-agent", "retry-agent-id",
  "original-agent-id", "replacement-agent-id", "saved-agent", "missing-agent",
].map((id) => [id, activeAgent(id)]));

function createTestStorage(overrides: Partial<AiccStorage>): AiccStorage {
  const observedSessions = new Map<string, ChatSession | undefined>();
  const storage: AiccStorage = {
    ...rejectingStorage,
    getUser: async (id) => assignmentUsers.get(id),
    ...overrides,
  };
  // Route tests inject failures at each call. The real atomicity/rollback
  // contract is exercised separately against MemStorage without its singleton.
  if (!overrides.convertChatSessionToPetition) {
    const lookup = storage.getChatSession;
    storage.getChatSession = async (id) => {
      const session = await lookup(id);
      observedSessions.set(id, session);
      return session;
    };
    storage.convertChatSessionToPetition = async (sessionId, input) => {
      const petition = await storage.createPetition(input);
      await storage.updateChatSession(sessionId, {
        status: 'converted_to_petition',
        metadata: { ...observedSessions.get(sessionId)?.metadata, convertedPetitionId: petition.id },
      });
      return petition;
    };
  }
  return storage;
}

test("unused storage methods identify the unexpected method call", async () => {
  const storage = createTestStorage({});
  await assert.rejects(storage.getChatSession("missing"), /getChatSession/);
});

test("session mutation is protected while the public usage boundary validates input", async (t) => {
  const baseUrl = await startTestServer(t, createTestStorage({}));

  const mutationResponse = await fetch(`${baseUrl}/sessions/any-session`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ assignedAgent: "agent-id" }),
  });
  assert.equal(mutationResponse.status, 401);

  const usageResponse = await fetch(`${baseUrl}/statistics/increment-stt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ unexpected: true }),
  });
  assert.equal(usageResponse.status, 400);
  assert.deepEqual(await usageResponse.json(), { error: "A valid sessionId is required" });
});

test("anonymous session lookup returns 401 without reading storage", async (t) => {
  const sessionLookups: string[] = [];
  const storage = createTestStorage({
    getChatSession: async (id) => {
      sessionLookups.push(id);
      return undefined;
    },
  });
  const baseUrl = await startTestServer(t, storage);

  const response = await fetch(`${baseUrl}/sessions/private-session`);

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  assert.deepEqual(sessionLookups, [], "Authentication must run before reading the session");
});

test("anonymous message lookup returns 401 without reading storage", async (t) => {
  const messageLookups: string[] = [];
  const storage = createTestStorage({
    getChatMessagesBySession: async (sessionId) => {
      messageLookups.push(sessionId);
      return [];
    },
  });
  const baseUrl = await startTestServer(t, storage);

  const response = await fetch(`${baseUrl}/sessions/private-session/messages`);

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  assert.deepEqual(messageLookups, [], "Authentication must run before reading messages");
});

test("anonymous mark-read returns 401 without changing message read state", async (t) => {
  const markedSessions: string[] = [];
  const storage = createTestStorage({
    markMessagesAsRead: async (sessionId) => {
      markedSessions.push(sessionId);
    },
  });
  const baseUrl = await startTestServer(t, storage);

  const response = await fetch(`${baseUrl}/sessions/private-session/mark-read`, {
    method: "POST",
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  assert.deepEqual(markedSessions, [], "Authentication must run before marking messages as read");
});

test("anonymous message creation returns 401 without writing storage", async (t) => {
  const createChatMessage = t.mock.fn(rejectUnexpectedStorageCall("createChatMessage"));
  const baseUrl = await startTestServer(t, createTestStorage({ createChatMessage }));
  const message = {
    sessionId: "private-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "상담 문의입니다.",
  };
  assert.ok(insertChatMessageSchema.safeParse(message).success, "The message body must be valid");

  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(message),
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  assert.deepEqual(createChatMessage.mock.calls, [], "Authentication must run before writing messages");
});

test("anonymous invalid message creation returns only 401 before schema validation without writing storage", async (t) => {
  const createChatMessage = t.mock.fn(rejectUnexpectedStorageCall("createChatMessage"));
  const baseUrl = await startTestServer(t, createTestStorage({ createChatMessage }));
  const message = {};
  assert.equal(insertChatMessageSchema.safeParse(message).success, false,
    "The message body must be missing required fields");

  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(message),
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  assert.deepEqual(createChatMessage.mock.calls, [], "Authentication must run before writing messages");
});

test("authenticated message creation saves the parsed body exactly once and returns the stored message", async (t) => {
  const body = {
    sessionId: "private-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "상담 문의입니다.",
    id: "client-supplied-id",
    createdAt: "2000-01-01T00:00:00.000Z",
  };
  const parsedBody = parseAdminMessage(body);
  assert.equal("id" in parsedBody, false);
  assert.equal("createdAt" in parsedBody, false);
  const storedMessage: ChatMessage = {
    id: "stored-message-id",
    sessionId: body.sessionId,
    senderType: body.senderType,
    senderId: null,
    senderName: body.senderName,
    messageType: body.messageType,
    content: body.content,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );

  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
});

test("authenticated message creation recovers after a storage failure with one write per request", async (t) => {
  const body = {
    sessionId: "retry-message-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "다시 보내는 상담 문의입니다.",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-retry-message",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const storageError = new Error("Message storage temporarily unavailable");
  let attempts = 0;
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    attempts += 1;
    if (attempts === 1) throw storageError;
    return storedMessage;
  });
  t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const sendMessage = () => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  const failedResponse = await sendMessage();
  assert.equal(failedResponse.status, 400);
  assert.deepEqual(await failedResponse.json(), { error: storageError.message });
  assert.equal(createChatMessage.mock.callCount(), 1, "Failed requests must not retry storage internally");
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);

  const retryResponse = await sendMessage();
  assert.equal(retryResponse.status, 201);
  assert.deepEqual(await retryResponse.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 2, "The next request must add exactly one storage call");
  assert.deepEqual(createChatMessage.mock.calls[1].arguments, [parsedBody]);
});

test("authenticated message retry saves edited content instead of the failed request body", async (t) => {
  const originalBody = {
    sessionId: "edited-retry-message-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "수정 전 상담 문의입니다.",
  };
  const editedBody = { ...originalBody, content: "수정한 최신 상담 문의입니다." };
  const storedMessage: ChatMessage = {
    ...editedBody,
    id: "stored-edited-retry-message",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const storageError = new Error("Message storage temporarily unavailable");
  let attempts = 0;
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async (message) => {
    attempts += 1;
    if (attempts === 1) throw storageError;
    return { ...storedMessage, content: message.content };
  });
  t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const sendMessage = (body: typeof originalBody) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  const failedResponse = await sendMessage(originalBody);
  assert.equal(failedResponse.status, 400);
  assert.deepEqual(await failedResponse.json(), { error: storageError.message });
  assert.equal(createChatMessage.mock.callCount(), 1, "Failed requests must not retry storage internally");
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parseAdminMessage(originalBody)]);

  const retryResponse = await sendMessage(editedBody);
  assert.equal(retryResponse.status, 201);
  const savedResponse = await retryResponse.json();
  assert.deepEqual(savedResponse, {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.notEqual(savedResponse.content, originalBody.content, "The response must not reuse the failed content");
  assert.equal(createChatMessage.mock.callCount(), 2, "The edited request must add exactly one storage call");
  assert.deepEqual(createChatMessage.mock.calls[1].arguments, [parseAdminMessage(editedBody)]);
  assert.notEqual(createChatMessage.mock.calls[1].arguments[0].content, originalBody.content);
});

for (const sameSession of [false, true]) {
test(`concurrent authenticated messages in ${sameSession ? "the same session" : "different sessions"} keep their stored results when saves finish in reverse order`, {
  timeout: 5000,
}, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
  }
  const requests = ["first", "second"].map((key, index) => {
    const body = {
      sessionId: sameSession ? "shared-message-session" : `${key}-session`,
      senderType: "user",
      senderName: `${key} customer`,
      messageType: "text",
      content: `${key} 상담 문의입니다.`,
    };
    const stored: ChatMessage = {
      ...body,
      id: `${key}-stored-message`,
      senderId: null,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: new Date(`2026-01-01T12:00:0${index}.000Z`),
    };
    return {
      body, parsed: parseAdminMessage(body), stored,
      entered: deferred(), release: deferred(), responded: false,
    };
  });
  const completed: string[] = [];
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async (body) => {
    const pending = requests.find((entry) => entry.body.content === body.content);
    assert.ok(pending, "Only the two expected messages may be saved");
    assert.deepEqual(body, pending.parsed);
    pending.entered.resolve();
    await pending.release.promise;
    completed.push(pending.stored.id);
    return pending.stored;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    for (const entry of requests) entry.release.resolve();
  });
  const send = async (entry: typeof requests[number]) => {
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(entry.body),
      signal: controller.signal,
    });
    entry.responded = true;
    return { status: response.status, body: await response.json() };
  };
  const firstResponse = send(requests[0]);
  void firstResponse.catch(() => {});
  // Start the second request while the first is still blocked in storage.
  await requests[0].entered.promise;
  const secondResponse = send(requests[1]);
  void secondResponse.catch(() => {});
  await requests[1].entered.promise;

  const assertStorageCalls = () => {
    assert.equal(createChatMessage.mock.callCount(), 2);
    for (const entry of requests) {
      assert.deepEqual(
        createChatMessage.mock.calls
          .filter((call) => call.arguments[0].content === entry.body.content)
          .map((call) => call.arguments),
        [[entry.parsed]],
        "Each parsed message must be saved exactly once",
      );
    }
  };
  assertStorageCalls();
  assert.deepEqual(completed, []);
  assert.deepEqual(requests.map((entry) => entry.responded), [false, false]);

  requests[1].release.resolve();
  assert.deepEqual(await secondResponse, {
    status: 201, body: JSON.parse(JSON.stringify(requests[1].stored)),
  });
  assert.deepEqual(completed, [requests[1].stored.id]);
  assert.equal(requests[0].responded, false, "The first request must still wait for its own save");

  requests[0].release.resolve();
  assert.deepEqual(await firstResponse, {
    status: 201, body: JSON.parse(JSON.stringify(requests[0].stored)),
  });
  assert.deepEqual(completed, [requests[1].stored.id, requests[0].stored.id]);
  assertStorageCalls();
});
}

test("concurrent message creation keeps a delayed failure separate from a later successful save", {
  timeout: 5_000,
}, async (t) => {
  const firstBody = {
    sessionId: "overlapping-message-session",
    senderType: "user",
    senderName: "First customer",
    messageType: "text",
    content: "먼저 요청했지만 저장에 실패할 메시지",
  };
  const secondBody = {
    ...firstBody,
    senderName: "Second customer",
    content: "나중에 요청했지만 먼저 저장될 메시지",
  };
  const parsedFirst = parseAdminMessage(firstBody);
  const parsedSecond = parseAdminMessage(secondBody);
  const storedMessage: ChatMessage = {
    ...secondBody,
    id: "stored-second-message",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  let enteredFirst!: () => void;
  const firstEntered = new Promise<void>((resolve) => { enteredFirst = resolve; });
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const storageError = new Error("First overlapping message save failed");
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async (message) => {
    if (message.content === firstBody.content) {
      enteredFirst();
      await firstGate;
      throw storageError;
    }
    assert.deepEqual(message, parsedSecond);
    return storedMessage;
  });
  t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    releaseFirst();
  });
  const send = async (body: typeof firstBody) => {
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    return { status: response.status, body: await response.json() };
  };
  let firstSettled = false;
  const firstResponse = send(firstBody).finally(() => { firstSettled = true; });
  // Keep cleanup failures observed if an assertion stops the test early.
  void Promise.allSettled([firstResponse]);
  await firstEntered;
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedFirst]);

  const secondResponse = await send(secondBody);
  assert.deepEqual(secondResponse, {
    status: 201,
    body: { ...storedMessage, createdAt: storedMessage.createdAt.toISOString() },
  });
  assert.equal(firstSettled, false, "The first request must remain pending until its save is released");
  const assertSeparateWrites = () => {
    assert.equal(createChatMessage.mock.callCount(), 2, "Each request must write exactly once");
    assert.deepEqual(createChatMessage.mock.calls.map((call) => call.arguments), [
      [parsedFirst],
      [parsedSecond],
    ]);
  };
  assertSeparateWrites();

  releaseFirst();
  assert.deepEqual(await firstResponse, {
    status: 400,
    body: { error: storageError.message },
  });
  assertSeparateWrites();
});

test("invalid message creation does not disturb an authenticated message awaiting storage", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-valid-message-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "저장 완료를 기다리는 정상 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-pending-valid-message",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const storageGate = new Promise<void>((resolve) => { release = resolve; });
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    entered();
    await storageGate;
    return storedMessage;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  const send = async (payload: unknown) => {
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { status: response.status, body: await response.json() };
  };
  let validSettled = false;
  const validResponse = send(body).finally(() => { validSettled = true; });
  // Observe cleanup rejection even if an assertion ends the test early.
  void Promise.allSettled([validResponse]);
  await storageEntered;
  const assertSingleValidWrite = () => {
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  };
  assertSingleValidWrite();
  assert.equal(validSettled, false);

  const { content: _omittedContent, ...invalidBody } = body;
  assert.equal(insertChatMessageSchema.safeParse(invalidBody).success, false);
  const invalidResponse = await send(invalidBody);
  assert.equal(invalidResponse.status, 400);
  assert.equal(typeof invalidResponse.body.error, "string");
  assert.ok(invalidResponse.body.error.length > 0);
  assertSingleValidWrite();
  assert.equal(validSettled, false, "Invalid input must not settle the pending valid request");

  release();
  assert.deepEqual(await validResponse, {
    status: 201,
    body: { ...storedMessage, createdAt: storedMessage.createdAt.toISOString() },
  });
  assertSingleValidWrite();
});

test("anonymous message creation is rejected independently while an authenticated save is pending", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-authenticated-message-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "인증된 요청의 저장을 기다리는 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const anonymousBody = { ...body, content: "저장되면 안 되는 비인증 메시지" };
  assert.ok(insertChatMessageSchema.safeParse(anonymousBody).success);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-pending-authenticated-message",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const storageGate = new Promise<void>((resolve) => { release = resolve; });
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    entered();
    await storageGate;
    return storedMessage;
  });
  const storage = createTestStorage({ createChatMessage });
  const authenticatedUrl = await startTestServer(t, storage, undefined, true);
  const anonymousUrl = await startTestServer(t, storage);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  const send = async (baseUrl: string, payload: typeof body) => {
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { status: response.status, body: await response.json() };
  };
  let authenticatedSettled = false;
  const authenticatedResponse = send(authenticatedUrl, body)
    .finally(() => { authenticatedSettled = true; });
  // Observe cleanup rejection even if an assertion ends the test early.
  void Promise.allSettled([authenticatedResponse]);
  await storageEntered;
  const assertSingleAuthenticatedWrite = () => {
    assert.equal(createChatMessage.mock.callCount(), 1,
      "Only the authenticated request may write to the shared storage");
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  };
  assertSingleAuthenticatedWrite();
  assert.equal(authenticatedSettled, false);

  assert.deepEqual(await send(anonymousUrl, anonymousBody), {
    status: 401,
    body: { message: "인증이 필요합니다." },
  });
  assertSingleAuthenticatedWrite();
  assert.equal(authenticatedSettled, false,
    "Rejecting the anonymous request must not settle the pending authenticated request");

  release();
  assert.deepEqual(await authenticatedResponse, {
    status: 201,
    body: { ...storedMessage, createdAt: storedMessage.createdAt.toISOString() },
  });
  assertSingleAuthenticatedWrite();
});

test("malformed JSON does not disturb an authenticated message awaiting storage", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-message-json-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "JSON 파싱 오류와 무관하게 저장될 정상 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-json-isolation",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const storageGate = new Promise<void>((resolve) => { release = resolve; });
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    entered();
    await storageGate;
    return storedMessage;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  const send = (payload: string) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
    signal: controller.signal,
  });
  let validSettled = false;
  const validResponse = send(JSON.stringify(body)).finally(() => { validSettled = true; });
  // Observe cleanup rejection if an assertion ends the test before release.
  void Promise.allSettled([validResponse]);
  await storageEntered;
  const assertSingleValidWrite = () => {
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  };
  assertSingleValidWrite();
  assert.equal(validSettled, false);

  // Truncate otherwise valid JSON so this exercises the parser, not schema validation.
  const malformedBody = JSON.stringify(body).slice(0, -1);
  assert.throws(() => JSON.parse(malformedBody), SyntaxError);
  const invalidResponse = await send(malformedBody);
  assert.equal(invalidResponse.status, 400);
  // Express's default parser error response is HTML, not the router's JSON error.
  assert.match(invalidResponse.headers.get("content-type") ?? "", /text\/html/);
  assert.ok((await invalidResponse.text()).length > 0);
  assertSingleValidWrite();
  assert.equal(validSettled, false, "A JSON parsing error must not settle the pending valid request");

  release();
  const response = await validResponse;
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assertSingleValidWrite();
});

test("malformed JSON stays separate from a pending message save failure and successful retry", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-message-json-failure-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "JSON 오류와 저장 실패를 구분할 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-after-json-and-save-failure",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const storageError = new Error("Unique pending message storage failure after malformed JSON");
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let rejectSave!: (error: Error) => void;
  let release!: () => void;
  const storageGate = new Promise<void>((resolve, reject) => {
    release = resolve;
    rejectSave = reject;
  });
  let attempts = 0;
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    if (++attempts === 1) {
      entered();
      await storageGate;
    }
    return storedMessage;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  const send = (payload: string) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
    signal: controller.signal,
  });
  let validSettled = false;
  const validResponse = send(JSON.stringify(body)).finally(() => { validSettled = true; });
  void Promise.allSettled([validResponse]);
  await storageEntered;
  const assertWrites = (count: number) => {
    assert.equal(createChatMessage.mock.callCount(), count);
    assert.deepEqual(
      createChatMessage.mock.calls.map((call) => call.arguments),
      Array.from({ length: count }, () => [parsedBody]),
    );
  };
  assertWrites(1);
  assert.equal(validSettled, false);

  const malformedBody = JSON.stringify(body).slice(0, -1);
  assert.throws(() => JSON.parse(malformedBody), SyntaxError);
  const invalidResponse = await send(malformedBody);
  assert.equal(invalidResponse.status, 400);
  assert.match(invalidResponse.headers.get("content-type") ?? "", /text\/html/);
  const parserErrorBody = await invalidResponse.text();
  assert.ok(parserErrorBody.length > 0);
  assert.equal(parserErrorBody.includes(storageError.message), false);
  assertWrites(1);
  assert.equal(validSettled, false, "Parser rejection must leave the valid save pending");

  rejectSave(storageError);
  const failedResponse = await validResponse;
  assert.equal(failedResponse.status, 400);
  assert.match(failedResponse.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await failedResponse.json(), { error: storageError.message });
  assertWrites(1);

  const retryResponse = await send(JSON.stringify(body));
  assert.equal(retryResponse.status, 201);
  assert.deepEqual(await retryResponse.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assertWrites(2);
});

test("corrupt gzip stays separate from a pending message save failure and successful retry", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-message-gzip-failure-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "압축 손상과 저장 실패를 구분할 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-after-gzip-and-save-failure",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const storageError = new Error("Unique pending message storage failure after corrupt gzip");
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let rejectSave!: (error: Error) => void;
  let release!: () => void;
  const storageGate = new Promise<void>((resolve, reject) => {
    release = resolve;
    rejectSave = reject;
  });
  let attempts = 0;
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    if (++attempts === 1) {
      entered();
      await storageGate;
    }
    return storedMessage;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  const send = (payload: string | Buffer, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: payload,
      signal: controller.signal,
    });
  let validSettled = false;
  const validResponse = send(JSON.stringify(body)).finally(() => { validSettled = true; });
  void Promise.allSettled([validResponse]);
  await storageEntered;
  const assertWrites = (count: number) => {
    assert.equal(createChatMessage.mock.callCount(), count);
    assert.deepEqual(
      createChatMessage.mock.calls.map((call) => call.arguments),
      Array.from({ length: count }, () => [parsedBody]),
    );
  };
  assertWrites(1);
  assert.equal(validSettled, false);

  // Corrupt only the gzip CRC trailer: the original JSON and schema are valid,
  // and both compressed and expanded bodies are well below the parser limit.
  const json = JSON.stringify(body);
  const corruptGzip = gzipSync(json);
  assert.equal(gunzipSync(corruptGzip).toString("utf8"), json);
  assert.ok(Buffer.byteLength(json) < 100 * 1024);
  assert.ok(corruptGzip.length < 100 * 1024);
  corruptGzip[corruptGzip.length - 8] ^= 0xff;
  assert.throws(() => gunzipSync(corruptGzip), { code: "Z_DATA_ERROR" });
  const invalidResponse = await send(corruptGzip, { "content-encoding": "gzip" });
  assert.equal(invalidResponse.status, 400);
  assert.match(invalidResponse.headers.get("content-type") ?? "", /text\/html/);
  const decompressionErrorBody = await invalidResponse.text();
  assert.ok(decompressionErrorBody.length > 0);
  assert.equal(decompressionErrorBody.includes(storageError.message), false);
  assertWrites(1);
  assert.equal(validSettled, false, "Decompression rejection must leave the valid save pending");

  rejectSave(storageError);
  const failedResponse = await validResponse;
  assert.equal(failedResponse.status, 400);
  assert.match(failedResponse.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await failedResponse.json(), { error: storageError.message });
  assertWrites(1);

  const retryResponse = await send(json);
  assert.equal(retryResponse.status, 201);
  assert.deepEqual(await retryResponse.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assertWrites(2);
});

for (const primitive of ["valid JSON string", null]) {
  test(`strict JSON rejects ${primitive === null ? "null" : "a string"} independently of a pending message save failure and retry`, {
    timeout: 5_000,
  }, async (t) => {
    const body = {
      sessionId: "pending-message-strict-json-session",
      senderType: "user",
      senderName: "Test customer",
      messageType: "text",
      content: "원시값 파싱 오류와 저장 실패를 구분할 메시지",
    };
    const parsedBody = parseAdminMessage(body);
    const storedMessage: ChatMessage = {
      ...body,
      id: "stored-message-after-strict-json-failure",
      senderId: null,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: new Date("2026-01-01T12:00:00.000Z"),
    };
    const storageError = new Error("Unique pending message storage failure after strict JSON rejection");
    let entered!: () => void;
    const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
    let rejectSave!: (error: Error) => void;
    let release!: () => void;
    const storageGate = new Promise<void>((resolve, reject) => {
      release = resolve;
      rejectSave = reject;
    });
    let attempts = 0;
    const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
      if (++attempts === 1) {
        entered();
        await storageGate;
      }
      return storedMessage;
    });
    const baseUrl = await startTestServer(
      t, createTestStorage({ createChatMessage }), undefined, true,
    );
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      release();
    });
    const send = (payload: string) => fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
      signal: controller.signal,
    });
    let validSettled = false;
    const validResponse = send(JSON.stringify(body)).finally(() => { validSettled = true; });
    void Promise.allSettled([validResponse]);
    await storageEntered;
    const assertWrites = (count: number) => {
      assert.equal(createChatMessage.mock.callCount(), count);
      assert.deepEqual(
        createChatMessage.mock.calls.map((call) => call.arguments),
        Array.from({ length: count }, () => [parsedBody]),
      );
    };
    assertWrites(1);
    assert.equal(validSettled, false);

    // Unlike truncated JSON, this is syntactically valid. express.json's
    // default strict mode rejects it before the router's schema validation.
    const primitiveBody = JSON.stringify(primitive);
    assert.equal(JSON.parse(primitiveBody), primitive);
    const invalidResponse = await send(primitiveBody);
    assert.equal(invalidResponse.status, 400);
    assert.match(invalidResponse.headers.get("content-type") ?? "", /text\/html/);
    const parserErrorBody = await invalidResponse.text();
    assert.ok(parserErrorBody.length > 0);
    assert.equal(parserErrorBody.includes(storageError.message), false);
    assertWrites(1);
    assert.equal(validSettled, false, "Strict parser rejection must leave the valid save pending");

    rejectSave(storageError);
    const failedResponse = await validResponse;
    assert.equal(failedResponse.status, 400);
    assert.match(failedResponse.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await failedResponse.json(), { error: storageError.message });
    assertWrites(1);

    const retryResponse = await send(JSON.stringify(body));
    assert.equal(retryResponse.status, 201);
    assert.deepEqual(await retryResponse.json(), {
      ...storedMessage,
      createdAt: storedMessage.createdAt.toISOString(),
    });
    assertWrites(2);
  });

test("unsupported JSON charset does not disturb an authenticated message awaiting storage", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-message-charset-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "문자 인코딩 오류와 무관하게 저장될 정상 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-charset-isolation",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const storageGate = new Promise<void>((resolve) => { release = resolve; });
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    entered();
    await storageGate;
    return storedMessage;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  const send = (payload: string, contentType = "application/json") => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": contentType },
    body: payload,
    signal: controller.signal,
  });
  let validSettled = false;
  const validResponse = send(JSON.stringify(body)).finally(() => { validSettled = true; });
  // Observe cleanup rejection if an assertion ends the test before release.
  void Promise.allSettled([validResponse]);
  await storageEntered;
  const assertSingleValidWrite = () => {
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  };
  assertSingleValidWrite();
  assert.equal(validSettled, false);

  // ASCII is valid in both encodings: only the unsupported charset triggers rejection.
  const unsupportedBody = JSON.stringify({ ...body, content: "Unsupported charset message" });
  assert.ok(insertChatMessageSchema.safeParse(JSON.parse(unsupportedBody)).success);
  const unsupportedResponse = await send(unsupportedBody, "application/json; charset=iso-8859-1");
  assert.equal(unsupportedResponse.status, 415);
  assert.match(unsupportedResponse.headers.get("content-type") ?? "", /text\/html/);
  assert.ok((await unsupportedResponse.text()).length > 0);
  assertSingleValidWrite();
  assert.equal(validSettled, false, "A charset rejection must not settle the pending valid request");

  release();
  const response = await validResponse;
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assertSingleValidWrite();
});

}

test("oversized JSON does not disturb an authenticated message awaiting storage", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-message-size-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "큰 요청과 무관하게 저장될 정상 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-size-isolation",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const storageGate = new Promise<void>((resolve) => { release = resolve; });
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    entered();
    await storageGate;
    return storedMessage;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  const send = (payload: string) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
    signal: controller.signal,
  });
  let validSettled = false;
  const validResponse = send(JSON.stringify(body)).finally(() => { validSettled = true; });
  // Observe cleanup rejection if an assertion ends the test before release.
  void Promise.allSettled([validResponse]);
  await storageEntered;
  const assertSingleValidWrite = () => {
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  };
  assertSingleValidWrite();
  assert.equal(validSettled, false);

  // Valid JSON and schema input exceeding express.json()'s default 100 KiB limit.
  const oversizedBody = JSON.stringify({ ...body, content: "x".repeat(101 * 1024) });
  assert.ok(Buffer.byteLength(oversizedBody, "utf8") > 100 * 1024);
  assert.ok(insertChatMessageSchema.safeParse(JSON.parse(oversizedBody)).success);
  const oversizedResponse = await send(oversizedBody);
  assert.equal(oversizedResponse.status, 413);
  // Consume the parser's HTML error response without assuming router JSON.
  assert.match(oversizedResponse.headers.get("content-type") ?? "", /text\/html/);
  assert.ok((await oversizedResponse.text()).length > 0);
  assertSingleValidWrite();
  assert.equal(validSettled, false, "An oversized request must not settle the pending valid request");

  release();
  const response = await validResponse;
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assertSingleValidWrite();
});

test("valid gzip JSON within the parser limit stores the original authenticated message exactly once", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "valid-message-gzip-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "압축 후에도 보존될 메시지 🙂\n".repeat(1024),
  };
  const parsedBody = parseAdminMessage(body);
  const jsonBody = JSON.stringify(body);
  const compressedBody = gzipSync(jsonBody);
  assert.ok(Buffer.byteLength(jsonBody, "utf8") < 100 * 1024,
    "The inflated JSON must fit express.json()'s default 100 KiB limit");
  assert.ok(compressedBody.byteLength < Buffer.byteLength(jsonBody, "utf8"));
  assert.equal(gunzipSync(compressedBody).toString("utf8"), jsonBody);

  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-valid-gzip",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: compressedBody,
    signal: controller.signal,
  });

  assert.equal(response.status, 201);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
});

test("concatenated gzip members store the complete authenticated message exactly once", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "multi-member-gzip-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "첫 번째 조각의 메시지 🙂\n".repeat(128)
      + "두 번째 조각도 보존합니다 끝",
  };
  const parsedBody = parseAdminMessage(body);
  const jsonBody = JSON.stringify(body);
  // Split inside content so neither member alone is a complete JSON document.
  const splitIndex = jsonBody.indexOf("두 번째");
  assert.ok(splitIndex > 0 && splitIndex < jsonBody.length);
  const parts = [jsonBody.slice(0, splitIndex), jsonBody.slice(splitIndex)];
  const compressedBody = Buffer.concat(parts.map((part) => gzipSync(part)));
  assert.ok(Buffer.byteLength(jsonBody, "utf8") < 100 * 1024,
    "The combined inflated JSON must fit the default parser limit");
  assert.ok(compressedBody.byteLength < 100 * 1024);
  assert.equal(gunzipSync(compressedBody).toString("utf8"), jsonBody);

  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-multi-member-gzip",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: compressedBody,
    signal: controller.signal,
  });

  assert.equal(response.status, 201);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
});

test("concatenated gzip members exceeding the combined parser limit reject without saving and permit a smaller retry", {
  timeout: 5_000,
}, async (t) => {
  const limit = 100 * 1024;
  const retryBody = {
    sessionId: "multi-member-gzip-limit-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "재시도 메시지 🙂".repeat(128),
  };
  const oversizedBody = { ...retryBody, content: "한".repeat(40 * 1024) };
  // Each member fits separately, but only their concatenation is valid JSON.
  const compressMembers = (body: typeof retryBody, oversized: boolean) => {
    const json = Buffer.from(JSON.stringify(body), "utf8");
    assert.deepEqual(parseAdminMessage(JSON.parse(json.toString("utf8"))),
      parseAdminMessage(body));
    assert.ok(oversized ? json.length > limit : json.length < limit);
    const splitIndex = Math.floor(json.length / 2);
    const parts = [json.subarray(0, splitIndex), json.subarray(splitIndex)];
    const members = parts.map((part) => {
      assert.ok(part.length > 0 && part.length < limit,
        "Every member's inflated bytes must be below 100 KiB");
      const member = gzipSync(part);
      assert.deepEqual(gunzipSync(member), part);
      return member;
    });
    const compressed = Buffer.concat(members);
    assert.ok(compressed.length < limit, "Wire size must not cause the rejection");
    assert.deepEqual(gunzipSync(compressed), json,
      "All members must decompress to the complete valid JSON before sending");
    return compressed;
  };
  const oversizedGzip = compressMembers(oversizedBody, true);
  const retryGzip = compressMembers(retryBody, false);
  const parsedRetry = parseAdminMessage(retryBody);
  const storedMessage: ChatMessage = {
    ...retryBody,
    id: "stored-message-after-multi-member-limit",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const send = (body: Buffer) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body,
    signal: controller.signal,
  });

  const rejected = await send(oversizedGzip);
  assert.equal(rejected.status, 413);
  await rejected.text();
  assert.equal(createChatMessage.mock.callCount(), 0,
    "The combined inflated size must prevent even a partial save");

  const accepted = await send(retryGzip);
  assert.equal(accepted.status, 201);
  assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await accepted.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedRetry]);
});

for (const { label, character, offsets } of [
  { label: "Hangul", character: "한", offsets: [1, 2] },
  { label: "emoji", character: "🙂", offsets: [1, 2, 3] },
]) {
  for (const { offset, emptyMember } of offsets.flatMap((offset) => [
    { offset, emptyMember: false },
    { offset, emptyMember: true },
  ])) {
    test(`gzip members split ${offset} byte(s) into a ${label} character${emptyMember ? " with a valid empty member between the split bytes" : ""} preserve the authenticated message exactly once`, {
      timeout: 5_000,
    }, async (t) => {
      const body = {
        sessionId: `utf8-member-${label}-${offset}`,
        senderType: "user",
        senderName: "Test customer",
        messageType: "text",
        content: "원문 시작: 한글과 이모지 🙂 모두 보존\n마지막 메시지",
      };
      const parsedBody = parseAdminMessage(body);
      const jsonBuffer = Buffer.from(JSON.stringify(body), "utf8");
      const characterBytes = Buffer.from(character, "utf8");
      const characterStart = jsonBuffer.indexOf(characterBytes);
      assert.ok(characterStart >= 0);
      assert.ok(offset > 0 && offset < characterBytes.length);
      const splitIndex = characterStart + offset;
      assert.equal(jsonBuffer[splitIndex] & 0xc0, 0x80,
        "The second member must start with a UTF-8 continuation byte");
      // Slice raw bytes, not strings: each member contains an incomplete character.
      const parts = [jsonBuffer.subarray(0, splitIndex), jsonBuffer.subarray(splitIndex)];
      assert.notEqual(parts.map((part) => part.toString("utf8")).join(""),
        jsonBuffer.toString("utf8"), "Decoding members independently must lose the split character");
      const members = parts.map((part) => gzipSync(part));
      if (emptyMember) {
        const compressedEmpty = gzipSync(Buffer.alloc(0));
        assert.ok(compressedEmpty.length > 0, "An empty member must contain a valid gzip envelope");
        assert.deepEqual(gunzipSync(compressedEmpty), Buffer.alloc(0));
        members.splice(1, 0, compressedEmpty);
      }
      const compressedBody = Buffer.concat(members);
      assert.ok(jsonBuffer.length < 100 * 1024);
      assert.deepEqual(gunzipSync(compressedBody), jsonBuffer);

      const storedMessage: ChatMessage = {
        ...body,
        id: `stored-utf8-member-${label}-${offset}`,
        senderId: null,
        voiceData: null,
        aiMetadata: null,
        isRead: "false",
        createdAt: new Date("2026-01-01T12:00:00.000Z"),
      };
      const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
        async () => storedMessage,
      );
      const baseUrl = await startTestServer(
        t, createTestStorage({ createChatMessage }), undefined, true,
      );
      const controller = new AbortController();
      t.after(() => controller.abort());
      const response = await fetch(`${baseUrl}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "content-encoding": "gzip" },
        body: compressedBody,
        signal: controller.signal,
      });

      assert.equal(response.status, 201);
      assert.match(response.headers.get("content-type") ?? "", /application\/json/);
      assert.deepEqual(await response.json(), {
        ...storedMessage,
        createdAt: storedMessage.createdAt.toISOString(),
      });
      assert.equal(createChatMessage.mock.callCount(), 1);
      assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
    });
  }
}

for (const { label, character } of [
  { label: "Hangul", character: "한" },
  { label: "emoji", character: "🙂" },
]) {
  test(`one ${label} character split across consecutive gzip members preserves the authenticated message exactly once`, {
    timeout: 5_000,
  }, async (t) => {
    const body = {
      sessionId: `consecutive-utf8-${label}`,
      senderType: "user",
      senderName: "Test customer",
      messageType: "text",
      content: `원문 시작: ${character}\n마지막 메시지도 보존`,
    };
    const parsedBody = parseAdminMessage(body);
    const jsonBuffer = Buffer.from(JSON.stringify(body), "utf8");
    const characterBytes = Buffer.from(character, "utf8");
    const characterStart = jsonBuffer.indexOf(characterBytes);
    assert.ok(characterStart >= 0);
    assert.ok(characterBytes.length >= 3);
    // Every internal byte boundary of the SAME character is a member boundary.
    // The first/last members retain the JSON prefix/suffix; middle members
    // contain exactly one continuation byte, not a standalone UTF-8 character.
    const boundaries = Array.from(
      { length: characterBytes.length - 1 },
      (_, index) => characterStart + index + 1,
    );
    for (const boundary of boundaries) {
      assert.equal(jsonBuffer[boundary] & 0xc0, 0x80);
    }
    const cuts = [0, ...boundaries, jsonBuffer.length];
    const parts = cuts.slice(0, -1).map((start, index) =>
      jsonBuffer.subarray(start, cuts[index + 1]));
    assert.equal(parts.length, characterBytes.length);
    for (const part of parts.slice(1, -1)) {
      assert.equal(part.length, 1);
    }
    assert.deepEqual(Buffer.concat(parts), jsonBuffer);
    assert.notEqual(parts.map((part) => part.toString("utf8")).join(""),
      jsonBuffer.toString("utf8"), "Independent member decoding must corrupt the split character");
    const compressedBody = Buffer.concat(parts.map((part) => gzipSync(part)));
    assert.ok(jsonBuffer.length < 100 * 1024);
    assert.deepEqual(gunzipSync(compressedBody), jsonBuffer);

    const storedMessage: ChatMessage = {
      ...body,
      id: `stored-consecutive-utf8-${label}`,
      senderId: null,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: new Date("2026-01-01T12:00:00.000Z"),
    };
    const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
      async () => storedMessage,
    );
    const baseUrl = await startTestServer(
      t, createTestStorage({ createChatMessage }), undefined, true,
    );
    const controller = new AbortController();
    t.after(() => controller.abort());
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body: compressedBody,
      signal: controller.signal,
    });

    assert.equal(response.status, 201);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await response.json(), {
      ...storedMessage,
      createdAt: storedMessage.createdAt.toISOString(),
    });
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  });
}

for (const character of ["한", "🙂"]) {
 for (const trailerField of ["CRC", "ISIZE"] as const) {
  test(`corrupt ${trailerField} in an empty gzip member between split UTF-8 bytes of ${character} rejects without saving and permits an exact retry`, {
    timeout: 5_000,
  }, async (t) => {
    const body = {
      sessionId: `empty-member-${trailerField.toLowerCase()}-session`,
      senderType: "user",
      senderName: "Test customer",
      messageType: "text",
      content: `원문: ${character}\n뒤쪽 메시지도 정확히 보존`,
    };
    const parsedBody = parseAdminMessage(body);
    const jsonBuffer = Buffer.from(JSON.stringify(body), "utf8");
    const characterStart = jsonBuffer.indexOf(Buffer.from(character, "utf8"));
    assert.ok(characterStart >= 0);
    const splitIndex = characterStart + 1;
    assert.equal(jsonBuffer[splitIndex] & 0xc0, 0x80,
      "The trailing member must begin inside the same UTF-8 character");
    const parts = [jsonBuffer.subarray(0, splitIndex), jsonBuffer.subarray(splitIndex)];
    assert.notEqual(parts.map((part) => part.toString("utf8")).join(""),
      jsonBuffer.toString("utf8"));
    const [firstMember, lastMember] = parts.map((part) => gzipSync(part));
    assert.deepEqual(gunzipSync(firstMember), parts[0]);
    assert.deepEqual(gunzipSync(lastMember), parts[1]);
    const emptyMember = gzipSync(Buffer.alloc(0));
    assert.deepEqual(gunzipSync(emptyMember), Buffer.alloc(0));
    const corruptEmpty = Buffer.from(emptyMember);
    // Change exactly one trailer byte, preserving the other field and deflate data.
    const corruptIndex = emptyMember.length - (trailerField === "CRC" ? 8 : 4);
    corruptEmpty[corruptIndex] ^= 0xff;
    assert.deepEqual(corruptEmpty.subarray(0, corruptIndex), emptyMember.subarray(0, corruptIndex));
    assert.deepEqual(corruptEmpty.subarray(corruptIndex + 1), emptyMember.subarray(corruptIndex + 1));
    if (trailerField === "ISIZE") {
      assert.equal(emptyMember.readUInt32LE(emptyMember.length - 4), 0);
      assert.notEqual(corruptEmpty.readUInt32LE(corruptEmpty.length - 4), 0);
      assert.deepEqual(corruptEmpty.subarray(-8, -4), emptyMember.subarray(-8, -4),
        "The empty member's CRC must remain intact");
    }
    assert.throws(() => gunzipSync(corruptEmpty), { code: "Z_DATA_ERROR" });
    const corruptGzip = Buffer.concat([firstMember, corruptEmpty, lastMember]);
    const validGzip = Buffer.concat([firstMember, emptyMember, lastMember]);
    assert.ok(jsonBuffer.length < 100 * 1024);
    assert.ok(corruptGzip.length < 100 * 1024);
    assert.throws(() => gunzipSync(corruptGzip), { code: "Z_DATA_ERROR" });
    assert.deepEqual(gunzipSync(validGzip), jsonBuffer);

    const storedMessage: ChatMessage = {
      ...body,
      id: `stored-message-after-empty-member-${trailerField.toLowerCase()}-failure`,
      senderId: null,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: new Date("2026-01-01T12:00:00.000Z"),
    };
    const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
      async () => storedMessage,
    );
    const baseUrl = await startTestServer(
      t, createTestStorage({ createChatMessage }), undefined, true,
    );
    const controller = new AbortController();
    t.after(() => controller.abort());
    const send = (payload: Buffer) => fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body: payload,
      signal: controller.signal,
    });

    const rejected = await send(corruptGzip);
    assert.equal(rejected.status, 400);
    await rejected.text();
    assert.equal(createChatMessage.mock.callCount(), 0,
      `A valid trailing member must not hide the empty member's ${trailerField} failure`);

    const accepted = await send(validGzip);
    assert.equal(accepted.status, 201);
    assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await accepted.json(), {
      ...storedMessage,
      createdAt: storedMessage.createdAt.toISOString(),
    });
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  });
 }
}

for (const character of ["한", "🙂"]) {
  test(`reserved FLG bit in an empty gzip member between split UTF-8 bytes of ${character} rejects without saving and permits a header-only retry`, {
    timeout: 5_000,
  }, async (t) => {
    const body = {
      sessionId: "empty-member-flg-session",
      senderType: "user",
      senderName: "Test customer",
      messageType: "text",
      content: `원문: ${character}\n뒤쪽 메시지도 정확히 보존`,
    };
    const parsedBody = parseAdminMessage(body);
    const jsonBuffer = Buffer.from(JSON.stringify(body), "utf8");
    const characterStart = jsonBuffer.indexOf(Buffer.from(character, "utf8"));
    assert.ok(characterStart >= 0);
    const splitIndex = characterStart + 1;
    assert.equal(jsonBuffer[splitIndex] & 0xc0, 0x80);
    const parts = [jsonBuffer.subarray(0, splitIndex), jsonBuffer.subarray(splitIndex)];
    assert.notEqual(parts.map((part) => part.toString("utf8")).join(""),
      jsonBuffer.toString("utf8"), "Independent decoding must lose the split character");
    const [firstMember, lastMember] = parts.map((part) => gzipSync(part));
    assert.deepEqual(gunzipSync(firstMember), parts[0]);
    assert.deepEqual(gunzipSync(lastMember), parts[1]);
    const emptyMember = gzipSync(Buffer.alloc(0));
    assert.deepEqual(gunzipSync(emptyMember), Buffer.alloc(0));
    const validGzip = Buffer.concat([firstMember, emptyMember, lastMember]);
    assert.deepEqual(gunzipSync(validGzip), jsonBuffer);
    assert.ok(jsonBuffer.length < 100 * 1024);
    assert.ok(validGzip.length < 100 * 1024);

    // FLG is byte 3 of the middle member; bit 5 is reserved by gzip.
    const flagIndex = firstMember.length + 3;
    assert.equal(validGzip[flagIndex] & 0xe0, 0);
    const corruptGzip = Buffer.from(validGzip);
    corruptGzip[flagIndex] |= 0x20;
    assert.equal(corruptGzip[flagIndex] ^ validGzip[flagIndex], 0x20);
    assert.deepEqual(corruptGzip.subarray(0, flagIndex), validGzip.subarray(0, flagIndex));
    assert.deepEqual(corruptGzip.subarray(flagIndex + 1), validGzip.subarray(flagIndex + 1),
      "Deflate bytes, CRC, ISIZE and the trailing member must remain unchanged");
    assert.throws(() => gunzipSync(corruptGzip), { code: "Z_DATA_ERROR" });

    const storedMessage: ChatMessage = {
      ...body,
      id: "stored-message-after-empty-member-flg-failure",
      senderId: null,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: new Date("2026-01-01T12:00:00.000Z"),
    };
    const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
      async () => storedMessage,
    );
    const baseUrl = await startTestServer(
      t, createTestStorage({ createChatMessage }), undefined, true,
    );
    const controller = new AbortController();
    t.after(() => controller.abort());
    const send = (payload: Buffer) => fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body: payload,
      signal: controller.signal,
    });

    const rejected = await send(corruptGzip);
    assert.equal(rejected.status, 400);
    await rejected.text();
    assert.equal(createChatMessage.mock.callCount(), 0,
      "A valid trailing member must not hide the empty member's invalid header");

    const restoredGzip = Buffer.from(corruptGzip);
    restoredGzip[flagIndex] = validGzip[flagIndex];
    assert.deepEqual(restoredGzip, validGzip,
      "Retry must restore only the header, not replace any payload or trailer bytes");
    assert.deepEqual(gunzipSync(restoredGzip), jsonBuffer);
    const accepted = await send(restoredGzip);
    assert.equal(accepted.status, 201);
    assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await accepted.json(), {
      ...storedMessage,
      createdAt: storedMessage.createdAt.toISOString(),
    });
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  });
}

test("corrupt CRC in the second gzip member rejects without saving and permits a valid member stream retry", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "second-member-crc-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "첫 번째 조각의 메시지 🙂\n".repeat(128)
      + "두 번째 조각까지 정확히 저장합니다",
  };
  const parsedBody = parseAdminMessage(body);
  const jsonBody = JSON.stringify(body);
  // Neither member is a complete JSON document; together they form one valid message.
  const splitIndex = jsonBody.indexOf("두 번째");
  assert.ok(splitIndex > 0 && splitIndex < jsonBody.length);
  const firstMember = gzipSync(jsonBody.slice(0, splitIndex));
  const secondMember = gzipSync(jsonBody.slice(splitIndex));
  const validGzip = Buffer.concat([firstMember, secondMember]);
  assert.ok(Buffer.byteLength(jsonBody, "utf8") < 100 * 1024);
  assert.ok(validGzip.byteLength < 100 * 1024);
  assert.equal(gunzipSync(validGzip).toString("utf8"), jsonBody);

  // Change only one CRC byte in the second member, leaving its ISIZE untouched.
  const corruptSecondMember = Buffer.from(secondMember);
  corruptSecondMember[corruptSecondMember.length - 8] ^= 0xff;
  const corruptGzip = Buffer.concat([firstMember, corruptSecondMember]);
  assert.deepEqual(corruptGzip.subarray(0, firstMember.length), firstMember);
  assert.throws(() => gunzipSync(corruptGzip), { code: "Z_DATA_ERROR" });

  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-after-second-member-crc-failure",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const send = (payload: Buffer) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: payload,
    signal: controller.signal,
  });

  const rejected = await send(corruptGzip);
  assert.equal(rejected.status, 400);
  await rejected.text();
  assert.equal(createChatMessage.mock.callCount(), 0,
    "A valid first member must not allow any partial message save");

  const accepted = await send(validGzip);
  assert.equal(accepted.status, 201);
  assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await accepted.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
});

for (const trailerField of ["CRC", "ISIZE"] as const) {
test(`corrupt ${trailerField} in the final gzip member after consecutive internal UTF-8 boundaries rejects without saving and permits an exact retry`, {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: `final-member-utf8-${trailerField.toLowerCase()}-session`,
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "원문 시작: 🙂\n마지막 조각까지 정확히 저장합니다",
  };
  const parsedBody = parseAdminMessage(body);
  const jsonBuffer = Buffer.from(JSON.stringify(body), "utf8");
  const characterBytes = Buffer.from("🙂", "utf8");
  const characterStart = jsonBuffer.indexOf(characterBytes);
  assert.ok(characterStart >= 0);
  assert.equal(characterBytes.length, 4);
  // Split the SAME character at all three internal byte boundaries.
  const boundaries = [1, 2, 3].map((offset) => characterStart + offset);
  for (const boundary of boundaries) {
    assert.equal(jsonBuffer[boundary] & 0xc0, 0x80);
  }
  const cuts = [0, ...boundaries, jsonBuffer.length];
  const parts = cuts.slice(0, -1).map((start, index) =>
    jsonBuffer.subarray(start, cuts[index + 1]));
  assert.equal(parts.length, 4);
  for (const part of parts.slice(1, -1)) assert.equal(part.length, 1);
  assert.deepEqual(Buffer.concat(parts), jsonBuffer);
  assert.notEqual(parts.map((part) => part.toString("utf8")).join(""),
    jsonBuffer.toString("utf8"));
  const members = parts.map((part) => {
    const member = gzipSync(part);
    assert.deepEqual(gunzipSync(member), part);
    return member;
  });
  const validGzip = Buffer.concat(members);
  assert.ok(jsonBuffer.length < 100 * 1024);
  assert.ok(validGzip.length < 100 * 1024);
  assert.deepEqual(gunzipSync(validGzip), jsonBuffer);

  const prefix = Buffer.concat(members.slice(0, -1));
  const finalMember = members[members.length - 1];
  const corruptFinalMember = Buffer.from(finalMember);
  const corruptOffset = finalMember.length - (trailerField === "CRC" ? 8 : 4);
  assert.equal(finalMember.readUInt32LE(finalMember.length - 4), parts[parts.length - 1].length);
  corruptFinalMember[corruptOffset] ^= 0xff;
  // Only one byte of the selected trailer field changes.
  assert.deepEqual(corruptFinalMember.subarray(0, corruptOffset), finalMember.subarray(0, corruptOffset));
  assert.deepEqual(corruptFinalMember.subarray(corruptOffset + 1), finalMember.subarray(corruptOffset + 1));
  if (trailerField === "ISIZE") {
    assert.deepEqual(corruptFinalMember.subarray(-8, -4), finalMember.subarray(-8, -4),
      "The final member's CRC must remain intact");
    assert.notEqual(corruptFinalMember.readUInt32LE(finalMember.length - 4),
      parts[parts.length - 1].length, "Only the declared inflated size must be invalid");
  }
  const corruptGzip = Buffer.concat([prefix, corruptFinalMember]);
  assert.deepEqual(corruptGzip.subarray(0, prefix.length), prefix);
  assert.deepEqual(gunzipSync(prefix), Buffer.concat(parts.slice(0, -1)));
  assert.throws(() => gunzipSync(corruptGzip), { code: "Z_DATA_ERROR" });

  const storedMessage: ChatMessage = {
    ...body,
    id: `stored-message-after-final-member-utf8-${trailerField.toLowerCase()}-failure`,
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const send = (payload: Buffer) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: payload,
    signal: controller.signal,
  });

  const rejected = await send(corruptGzip);
  assert.equal(rejected.status, 400);
  await rejected.text();
  assert.equal(createChatMessage.mock.callCount(), 0,
    `Passing several internal UTF-8 boundaries must not allow a save before the final ${trailerField} check`);

  const accepted = await send(validGzip);
  assert.equal(accepted.status, 201);
  assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await accepted.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
});
}

test("concatenated gzip members exceeding the combined inflated limit reject without saving", {
  timeout: 5_000,
}, async (t) => {
  const limit = 100 * 1024;
  const body = {
    sessionId: "oversized-multi-member-gzip-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "x".repeat(120 * 1024),
  };
  parseAdminMessage(body);
  const jsonBody = JSON.stringify(body);
  const splitIndex = Math.floor(jsonBody.length / 2);
  const parts = [jsonBody.slice(0, splitIndex), jsonBody.slice(splitIndex)];
  for (const part of parts) {
    assert.ok(Buffer.byteLength(part, "utf8") < limit,
      "Each inflated member must individually fit the parser limit");
  }
  const compressedBody = Buffer.concat(parts.map((part) => gzipSync(part)));
  assert.ok(compressedBody.byteLength < limit,
    "The wire payload must fit the limit so rejection depends on inflation");
  const inflatedBody = gunzipSync(compressedBody);
  assert.equal(inflatedBody.byteLength, Buffer.byteLength(jsonBody, "utf8"));
  assert.ok(inflatedBody.byteLength > limit,
    "The combined inflated JSON must exceed the parser limit");
  assert.equal(inflatedBody.toString("utf8"), jsonBody);
  assert.deepEqual(JSON.parse(inflatedBody.toString("utf8")), body);

  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => { throw new Error("Oversized multi-member gzip must not reach storage"); },
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: compressedBody,
    signal: controller.signal,
  });

  assert.equal(response.status, 413);
  assert.ok((await response.text()).length > 0);
  assert.equal(createChatMessage.mock.callCount(), 0);
});

test("valid gzip UTF-16LE JSON preserves Korean and emoji in one authenticated message save", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "valid-message-gzip-utf16le-session",
    senderType: "user",
    senderName: "테스트 고객",
    messageType: "text",
    content: "압축 후에도 보존될 한글 메시지 🙂🚆\n".repeat(1024),
  };
  const parsedBody = parseAdminMessage(body);
  const jsonBody = JSON.stringify(body);
  const utf16Body = Buffer.from(jsonBody, "utf16le");
  const compressedBody = gzipSync(utf16Body);
  const inflatedBody = gunzipSync(compressedBody);
  assert.deepEqual(inflatedBody, utf16Body);
  assert.equal(inflatedBody.toString("utf16le"), jsonBody);
  assert.ok(inflatedBody.byteLength < 100 * 1024,
    "The inflated UTF-16LE bytes must fit express.json()'s default 100 KiB limit");
  assert.ok(compressedBody.byteLength < utf16Body.byteLength);

  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-valid-gzip-utf16le",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=utf-16le",
      "content-encoding": "gzip",
    },
    body: compressedBody,
    signal: controller.signal,
  });

  assert.equal(response.status, 201);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  assert.equal(createChatMessage.mock.calls[0].arguments[0].content, body.content);
});

for (const extraBytes of [0, 1]) {
  test(`gzip JSON at 100 KiB + ${extraBytes} byte(s) respects the inflated UTF-8 parser limit`, {
    timeout: 5_000,
  }, async (t) => {
    const limit = 100 * 1024;
    const body = {
      sessionId: "gzip-boundary-session",
      senderType: "user",
      senderName: "Test customer",
      messageType: "text",
      content: "한글 메시지 🙂\n".repeat(1024),
    };
    // Pad the complete serialized JSON, not the content's character count.
    const paddingBytes = limit - Buffer.byteLength(JSON.stringify(body), "utf8");
    assert.ok(paddingBytes > 0);
    body.content += "x".repeat(paddingBytes + extraBytes);
    const parsedBody = parseAdminMessage(body);
    const jsonBody = JSON.stringify(body);
    assert.equal(Buffer.byteLength(jsonBody, "utf8"), limit + extraBytes);
    assert.ok(jsonBody.length < limit, "UTF-8 bytes must differ from character count");
    const compressedBody = gzipSync(jsonBody);
    assert.ok(compressedBody.byteLength < 1024, "Both wire payloads must fit the limit");
    const inflatedBody = gunzipSync(compressedBody);
    assert.equal(inflatedBody.byteLength, limit + extraBytes);
    assert.equal(inflatedBody.toString("utf8"), jsonBody);

    const storedMessage: ChatMessage = {
      ...body,
      id: "stored-message-gzip-boundary",
      senderId: null,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: new Date("2026-01-01T12:00:00.000Z"),
    };
    const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
      async () => storedMessage,
    );
    const baseUrl = await startTestServer(
      t, createTestStorage({ createChatMessage }), undefined, true,
    );
    const controller = new AbortController();
    t.after(() => controller.abort());
    const response = await fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body: compressedBody,
      signal: controller.signal,
    });

    if (extraBytes === 0) {
      assert.equal(response.status, 201);
      assert.deepEqual(await response.json(), {
        ...storedMessage,
        createdAt: storedMessage.createdAt.toISOString(),
      });
      assert.equal(createChatMessage.mock.callCount(), 1);
      assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
      assert.equal(parsedBody.content, body.content);
    } else {
      assert.equal(response.status, 413);
      assert.ok((await response.text()).length > 0);
      assert.equal(createChatMessage.mock.callCount(), 0);
    }
  });

test("valid gzip with a missing required message field returns schema JSON without saving and permits a valid retry", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "schema-invalid-gzip-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "필수 항목을 보완한 정상 압축 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const { content: _content, ...invalidBody } = body;
  const invalidJson = JSON.stringify(invalidBody);
  const invalidGzip = gzipSync(invalidJson);
  assert.ok(Buffer.byteLength(invalidJson, "utf8") < 100 * 1024);
  assert.ok(invalidGzip.byteLength < 100 * 1024);
  assert.equal(gunzipSync(invalidGzip).toString("utf8"), invalidJson,
    "Decompression must succeed: this is a schema failure, not corrupt gzip");
  const validation = insertChatMessageSchema.safeParse(
    JSON.parse(gunzipSync(invalidGzip).toString("utf8")),
  );
  assert.equal(validation.success, false);
  if (validation.success) throw new Error("The missing content must fail schema validation");
  assert.deepEqual(validation.error.issues.map(({ path, code }) => ({ path, code })), [
    { path: ["content"], code: "invalid_type" },
  ]);

  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-after-gzip-schema-failure",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const send = (payload: Buffer) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: payload,
    signal: controller.signal,
  });

  const rejected = await send(invalidGzip);
  assert.equal(rejected.status, 400);
  assert.match(rejected.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await rejected.json(), { error: validation.error.message });
  assert.equal(createChatMessage.mock.callCount(), 0,
    "Successfully inflated JSON must not reach storage when required content is missing");

  const validJson = JSON.stringify(body);
  const validGzip = gzipSync(validJson);
  assert.ok(Buffer.byteLength(validJson, "utf8") < 100 * 1024);
  assert.equal(gunzipSync(validGzip).toString("utf8"), validJson);
  const accepted = await send(validGzip);
  assert.equal(accepted.status, 201);
  assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await accepted.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
});

test("valid gzip containing malformed JSON rejects without saving and permits a valid gzip retry", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "malformed-json-gzip-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "JSON 문법을 수정한 정상 압축 메시지 🙂",
  };
  const parsedBody = parseAdminMessage(body);
  const validJson = JSON.stringify(body);
  // Remove only the closing brace: the gzip stream itself remains intact.
  const invalidJson = validJson.slice(0, -1);
  const invalidGzip = gzipSync(invalidJson);
  assert.ok(Buffer.byteLength(invalidJson, "utf8") < 100 * 1024);
  assert.ok(invalidGzip.byteLength < 100 * 1024);
  const inflated = gunzipSync(invalidGzip).toString("utf8");
  assert.equal(inflated, invalidJson,
    "Decompression must succeed before JSON syntax is rejected");
  assert.throws(() => JSON.parse(inflated), SyntaxError,
    "The inflated payload must fail JSON parsing, not schema validation");

  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-after-gzip-json-failure",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
    async () => storedMessage,
  );
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => controller.abort());
  const send = (payload: Buffer) => fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: payload,
    signal: controller.signal,
  });

  const rejected = await send(invalidGzip);
  assert.equal(rejected.status, 400);
  await rejected.text();
  assert.equal(createChatMessage.mock.callCount(), 0,
    "Malformed JSON inside valid gzip must never reach storage");

  const validGzip = gzipSync(validJson);
  assert.ok(Buffer.byteLength(validJson, "utf8") < 100 * 1024);
  assert.ok(validGzip.byteLength < 100 * 1024);
  assert.equal(gunzipSync(validGzip).toString("utf8"), validJson);
  const accepted = await send(validGzip);
  assert.equal(accepted.status, 201);
  assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await accepted.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assert.equal(createChatMessage.mock.callCount(), 1);
  assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
});

for (const invalidContent of [42, { text: "객체로 전달한 내용" }]) {
  const contentType = typeof invalidContent;
  test(`valid gzip with ${contentType} content returns a schema type error without saving and permits a string retry`, {
    timeout: 5_000,
  }, async (t) => {
    const body = {
      sessionId: `wrong-content-type-gzip-${contentType}`,
      senderType: "user",
      senderName: "Test customer",
      messageType: "text",
      content: "문자열로 수정한 정상 압축 메시지",
    };
    const parsedBody = parseAdminMessage(body);
    const invalidBody = { ...body, content: invalidContent };
    const invalidJson = JSON.stringify(invalidBody);
    const invalidGzip = gzipSync(invalidJson);
    assert.ok(Buffer.byteLength(invalidJson, "utf8") < 100 * 1024);
    assert.ok(invalidGzip.byteLength < 100 * 1024);
    assert.equal(gunzipSync(invalidGzip).toString("utf8"), invalidJson);
    const validation = insertChatMessageSchema.safeParse(
      JSON.parse(gunzipSync(invalidGzip).toString("utf8")),
    );
    assert.equal(validation.success, false);
    if (validation.success) throw new Error("Non-string content must fail schema validation");
    assert.equal(validation.error.issues.length, 1);
    const issue = validation.error.issues[0];
    assert.deepEqual(issue.path, ["content"]);
    assert.equal(issue.code, "invalid_type");
    if (issue.code !== "invalid_type") throw new Error("Expected a content type error");
    assert.equal(issue.expected, "string");
    assert.equal(issue.received, contentType,
      "The field is present but has the wrong type, rather than being missing");

    const storedMessage: ChatMessage = {
      ...body,
      id: `stored-message-after-${contentType}-content`,
      senderId: null,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: new Date("2026-01-01T12:00:00.000Z"),
    };
    const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(
      async () => storedMessage,
    );
    const baseUrl = await startTestServer(
      t, createTestStorage({ createChatMessage }), undefined, true,
    );
    const controller = new AbortController();
    t.after(() => controller.abort());
    const send = (payload: Buffer) => fetch(`${baseUrl}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body: payload,
      signal: controller.signal,
    });

    const rejected = await send(invalidGzip);
    assert.equal(rejected.status, 400);
    assert.match(rejected.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await rejected.json(), { error: validation.error.message });
    assert.equal(createChatMessage.mock.callCount(), 0);

    const validJson = JSON.stringify(body);
    const validGzip = gzipSync(validJson);
    assert.ok(Buffer.byteLength(validJson, "utf8") < 100 * 1024);
    assert.equal(gunzipSync(validGzip).toString("utf8"), validJson);
    const accepted = await send(validGzip);
    assert.equal(accepted.status, 201);
    assert.match(accepted.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await accepted.json(), {
      ...storedMessage,
      createdAt: storedMessage.createdAt.toISOString(),
    });
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  });

}



}

test("oversized gzip JSON does not disturb an authenticated message awaiting storage", {
  timeout: 5_000,
}, async (t) => {
  const body = {
    sessionId: "pending-message-gzip-session",
    senderType: "user",
    senderName: "Test customer",
    messageType: "text",
    content: "압축된 큰 요청과 무관하게 저장될 정상 메시지",
  };
  const parsedBody = parseAdminMessage(body);
  const storedMessage: ChatMessage = {
    ...body,
    id: "stored-message-gzip-isolation",
    senderId: null,
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T12:00:00.000Z"),
  };
  let entered!: () => void;
  const storageEntered = new Promise<void>((resolve) => { entered = resolve; });
  let release!: () => void;
  const storageGate = new Promise<void>((resolve) => { release = resolve; });
  const createChatMessage = t.mock.fn<AiccStorage["createChatMessage"]>(async () => {
    entered();
    await storageGate;
    return storedMessage;
  });
  const baseUrl = await startTestServer(
    t, createTestStorage({ createChatMessage }), undefined, true,
  );
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    release();
  });
  let validSettled = false;
  const validResponse = fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: controller.signal,
  }).finally(() => { validSettled = true; });
  // Observe cleanup rejection if an assertion ends the test before release.
  void Promise.allSettled([validResponse]);
  await storageEntered;
  const assertSingleValidWrite = () => {
    assert.equal(createChatMessage.mock.callCount(), 1);
    assert.deepEqual(createChatMessage.mock.calls[0].arguments, [parsedBody]);
  };
  assertSingleValidWrite();
  assert.equal(validSettled, false);

  // Only the inflated body exceeds express.json()'s default 100 KiB limit.
  const oversizedBody = JSON.stringify({ ...body, content: "x".repeat(101 * 1024) });
  const compressedBody = gzipSync(oversizedBody);
  assert.ok(Buffer.byteLength(oversizedBody, "utf8") > 100 * 1024);
  assert.ok(compressedBody.byteLength < 1024, "The transmitted gzip body must be small");
  assert.equal(gunzipSync(compressedBody).toString("utf8"), oversizedBody);
  assert.ok(insertChatMessageSchema.safeParse(JSON.parse(oversizedBody)).success);
  const oversizedResponse = await fetch(`${baseUrl}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "content-encoding": "gzip" },
    body: compressedBody,
    signal: controller.signal,
  });
  assert.equal(oversizedResponse.status, 413);
  assert.match(oversizedResponse.headers.get("content-type") ?? "", /text\/html/);
  assert.ok((await oversizedResponse.text()).length > 0);
  assertSingleValidWrite();
  assert.equal(validSettled, false, "An inflated oversized request must not settle the pending valid request");

  release();
  const response = await validResponse;
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    ...storedMessage,
    createdAt: storedMessage.createdAt.toISOString(),
  });
  assertSingleValidWrite();
});

test("anonymous session lists return 401 without reading storage", async (t) => {
  const allSessionsLookup = t.mock.fn(rejectUnexpectedStorageCall("getAllChatSessions"));
  const activeSessionsLookup = t.mock.fn(rejectUnexpectedStorageCall("getActiveChatSessions"));
  const baseUrl = await startTestServer(t, createTestStorage({
    getAllChatSessions: allSessionsLookup,
    getActiveChatSessions: activeSessionsLookup,
  }));

  for (const route of ["/sessions", "/sessions?status=active"]) {
    const response = await fetch(`${baseUrl}${route}`);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  }
  assert.equal(allSessionsLookup.mock.callCount(), 0);
  assert.equal(activeSessionsLookup.mock.callCount(), 0);
});

for (const role of ["department", "approver"] as const) {
  test(`logged-in ${role} cannot read any chat session without querying storage`, async (t) => {
    const lookupMethods = [
      "getAllChatSessions",
      "getActiveChatSessions",
      "getChatSession",
      "getChatMessagesBySession",
    ] as const;
    const lookups = Object.fromEntries(lookupMethods.map((method) => [
      method,
      t.mock.fn(rejectUnexpectedStorageCall(method)),
    ]));
    const baseUrl = await startTestServer(t, createTestStorage(lookups), undefined, {
      id: `${role}-id`,
      role,
      department: "고객지원",
    });

    for (const route of [
      "/sessions",
      "/sessions?status=active",
      "/sessions/other-department-session",
      "/sessions/assigned-session/messages",
    ]) {
      const response = await fetch(`${baseUrl}${route}`);
      assert.equal(response.status, 403, `${role} must be denied ${route}`);
      assert.deepEqual(await response.json(), { message: "권한이 없습니다." });
    }
    for (const method of lookupMethods) {
      assert.equal(lookups[method].mock.callCount(), 0, `${method} must not be called`);
    }
  });
}

test("admin can read global session lists, details, and messages", async (t) => {
  const session: ChatSession = {
    id: "other-department-session",
    petitionId: null,
    userId: "customer-id",
    userName: "테스트 고객",
    status: "active",
    assignedDepartment: "다른부서",
    assignedAgent: null,
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: null,
    metadata: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const message: ChatMessage = {
    id: "private-message",
    sessionId: session.id,
    senderType: "customer",
    senderId: null,
    senderName: "테스트 고객",
    messageType: "text",
    content: "상담 내용",
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: new Date("2026-01-01T00:01:00.000Z"),
  };
  const lookups = {
    getAllChatSessions: t.mock.fn<AiccStorage["getAllChatSessions"]>(async () => [session]),
    getActiveChatSessions: t.mock.fn<AiccStorage["getActiveChatSessions"]>(async () => [session]),
    getChatSession: t.mock.fn<AiccStorage["getChatSession"]>(async (id) =>
      id === session.id ? session : undefined
    ),
    getChatMessagesBySession: t.mock.fn<AiccStorage["getChatMessagesBySession"]>(
      async (sessionId) => sessionId === session.id ? [message] : [],
    ),
  };
  const baseUrl = await startTestServer(t, createTestStorage(lookups), undefined, {
    id: "admin-id",
    role: "admin",
    department: "고객지원",
  });

  const allSessionsResponse = await fetch(`${baseUrl}/sessions`);
  assert.equal(allSessionsResponse.status, 200);
  assert.deepEqual(await allSessionsResponse.json(), JSON.parse(JSON.stringify([session])));

  const activeSessionsResponse = await fetch(`${baseUrl}/sessions?status=active`);
  assert.equal(activeSessionsResponse.status, 200);
  assert.deepEqual(await activeSessionsResponse.json(), JSON.parse(JSON.stringify([session])));

  const sessionResponse = await fetch(`${baseUrl}/sessions/${session.id}`);
  assert.equal(sessionResponse.status, 200);
  assert.deepEqual(await sessionResponse.json(), JSON.parse(JSON.stringify(session)));

  const messagesResponse = await fetch(`${baseUrl}/sessions/${session.id}/messages`);
  assert.equal(messagesResponse.status, 200);
  assert.deepEqual(await messagesResponse.json(), JSON.parse(JSON.stringify([message])));

  assert.equal(lookups.getAllChatSessions.mock.callCount(), 1);
  assert.deepEqual(lookups.getAllChatSessions.mock.calls[0].arguments, []);
  assert.equal(lookups.getActiveChatSessions.mock.callCount(), 1);
  assert.deepEqual(lookups.getActiveChatSessions.mock.calls[0].arguments, []);
  assert.equal(lookups.getChatSession.mock.callCount(), 1);
  assert.deepEqual(lookups.getChatSession.mock.calls[0].arguments, [session.id]);
  assert.equal(lookups.getChatMessagesBySession.mock.callCount(), 1);
  assert.deepEqual(lookups.getChatMessagesBySession.mock.calls[0].arguments, [session.id]);
});

test("anonymous session close returns 401 without storage changes or notifications", async (t) => {
  const storageSpies = Object.entries(rejectingStorage).map(([method, implementation]) => ({
    method,
    spy: t.mock.fn(implementation),
  }));
  const storage = createTestStorage(Object.fromEntries(
    storageSpies.map(({ method, spy }) => [method, spy]),
  ));
  const broadcastToSession = t.mock.fn();
  const getActiveSessionCount = t.mock.fn(() => 0);
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer);

  const response = await fetch(`${baseUrl}/sessions/active-session/close`, {
    method: "POST",
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  for (const { method, spy } of storageSpies) {
    assert.equal(spy.mock.callCount(), 0, `${method} must not be called`);
  }
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);
  assert.equal(getActiveSessionCount.mock.callCount(), 0);
});

test("authenticated session close calls storage once for the URL session and returns it without side effects", async (t) => {
  const sessionId = "session-to-close";
  const closedSession: ChatSession = {
    id: sessionId,
    petitionId: null,
    userId: "customer-id",
    userName: "테스트 고객",
    status: "closed",
    assignedDepartment: "고객지원",
    assignedAgent: "agent-id",
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: new Date("2026-01-01T00:10:00.000Z"),
    metadata: { initialQuery: "상담 종료 테스트" },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:10:00.000Z"),
  };
  const closeChatSession = t.mock.fn<AiccStorage["closeChatSession"]>(
    async () => closedSession,
  );
  const storageSpies = Object.entries(rejectingStorage)
    .filter(([method]) => method !== "closeChatSession")
    .map(([method, implementation]) => ({
      method,
      spy: t.mock.fn(implementation),
    }));
  const storage = createTestStorage({
    ...Object.fromEntries(storageSpies.map(({ method, spy }) => [method, spy])),
    closeChatSession,
  });
  const broadcastToSession = t.mock.fn();
  const getActiveSessionCount = t.mock.fn(() => 0);
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer, true);

  const response = await fetch(`${baseUrl}/sessions/${sessionId}/close`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "other-session", sessionId: "other-session" }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(closedSession)));
  assert.equal(closeChatSession.mock.callCount(), 1);
  assert.deepEqual(closeChatSession.mock.calls[0].arguments, [sessionId]);
  for (const { method, spy } of storageSpies) {
    assert.equal(spy.mock.callCount(), 0, `${method} must not be called`);
  }
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);
  assert.equal(getActiveSessionCount.mock.callCount(), 0);
});

for (const failure of ["not found", "save rejected"] as const) {
  test(`authenticated session close returns an error without notifications when ${failure}`, async (t) => {
    const sessionId = "session-to-close";
    const storageError = new Error("Session close could not be saved");
    const closeChatSession = t.mock.fn<AiccStorage["closeChatSession"]>(async () => {
      if (failure === "save rejected") throw storageError;
      return undefined;
    });
    const otherStorageSpies = Object.entries(rejectingStorage)
      .filter(([method]) => method !== "closeChatSession")
      .map(([method, implementation]) => ({
        method,
        spy: t.mock.fn(implementation),
      }));
    const storage = createTestStorage({
      ...Object.fromEntries(otherStorageSpies.map(({ method, spy }) => [method, spy])),
      closeChatSession,
    });
    const broadcastToSession = t.mock.fn();
    const getActiveSessionCount = t.mock.fn(() => 0);
    const getWebSocketServer = t.mock.fn(() => ({
      broadcastToSession,
      getActiveSessionCount,
    }));
    const consoleError = t.mock.method(console, "error", () => {});
    const baseUrl = await startTestServer(t, storage, getWebSocketServer, true);

    const response = await fetch(`${baseUrl}/sessions/${sessionId}/close`, {
      method: "POST",
    });

    assert.equal(response.ok, false, "A failed close must not return a success response");
    assert.equal(response.status, failure === "not found" ? 404 : 500);
    assert.deepEqual(await response.json(), {
      error: failure === "not found" ? "Session not found" : "Failed to close chat session",
    });
    assert.equal(closeChatSession.mock.callCount(), 1, "A close must not be retried implicitly");
    assert.deepEqual(closeChatSession.mock.calls[0].arguments, [sessionId]);
    for (const { method, spy } of otherStorageSpies) {
      assert.equal(spy.mock.callCount(), 0, `${method} must not be called`);
    }
    assert.equal(getWebSocketServer.mock.callCount(), 0);
    assert.equal(broadcastToSession.mock.callCount(), 0);
    assert.equal(getActiveSessionCount.mock.callCount(), 0);
    if (failure === "save rejected") {
      assert.equal(consoleError.mock.callCount(), 1);
      assert.deepEqual(consoleError.mock.calls[0].arguments, [
        "Failed to close chat session:", storageError,
      ]);
    } else {
      assert.equal(consoleError.mock.callCount(), 0);
    }
  });
}

test("authenticated session close can be retried after storage fails", async (t) => {
  const sessionId = "session-to-close";
  const closedSession: ChatSession = {
    id: sessionId,
    petitionId: null,
    userId: "customer-id",
    userName: "테스트 고객",
    status: "closed",
    assignedDepartment: "고객지원",
    assignedAgent: "agent-id",
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: new Date("2026-01-01T00:10:00.000Z"),
    metadata: { initialQuery: "상담 종료 재시도 테스트" },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:10:00.000Z"),
  };
  const storageError = new Error("Session close could not be saved");
  let saveAttempt = 0;
  const closeChatSession = t.mock.fn<AiccStorage["closeChatSession"]>(async () => {
    saveAttempt += 1;
    if (saveAttempt === 1) throw storageError;
    return closedSession;
  });
  const otherStorageSpies = Object.entries(rejectingStorage)
    .filter(([method]) => method !== "closeChatSession")
    .map(([method, implementation]) => ({
      method,
      spy: t.mock.fn(implementation),
    }));
  const storage = createTestStorage({
    ...Object.fromEntries(otherStorageSpies.map(({ method, spy }) => [method, spy])),
    closeChatSession,
  });
  const getWebSocketServer = t.mock.fn(() => {
    throw new Error("WebSocket initialization is not expected");
  });
  t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(t, storage, getWebSocketServer, true);

  const firstResponse = await fetch(`${baseUrl}/sessions/${sessionId}/close`, {
    method: "POST",
  });

  assert.equal(firstResponse.status, 500);
  assert.deepEqual(await firstResponse.json(), { error: "Failed to close chat session" });

  const retryResponse = await fetch(`${baseUrl}/sessions/${sessionId}/close`, {
    method: "POST",
  });

  assert.equal(retryResponse.status, 200);
  assert.deepEqual(await retryResponse.json(), JSON.parse(JSON.stringify(closedSession)));
  assert.equal(closeChatSession.mock.callCount(), 2);
  assert.deepEqual(
    closeChatSession.mock.calls.map((call) => call.arguments),
    [[sessionId], [sessionId]],
    "Each request must make exactly one storage call for the URL session",
  );
  for (const { method, spy } of otherStorageSpies) {
    assert.equal(spy.mock.callCount(), 0, `${method} must not be called`);
  }
  assert.equal(getWebSocketServer.mock.callCount(), 0);
});

for (const firstCompleted of ["success", "failure"] as const) {
  test(`concurrent session closes stay independent when ${firstCompleted} completes first`, {
    timeout: 5_000,
  }, async (t) => {
    function deferred<T>() {
      let resolve!: (value: T) => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<T>((complete, fail) => {
        resolve = complete;
        reject = fail;
      });
      return { promise, resolve, reject };
    }

    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const closedSession: ChatSession = {
      id: "successful-session",
      petitionId: null,
      userId: "customer-id",
      userName: "상담 종료 고객",
      status: "closed",
      assignedDepartment: "고객지원",
      assignedAgent: "agent-id",
      startedAt: timestamp,
      endedAt: timestamp,
      metadata: { initialQuery: "상담 종료 테스트" },
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const requests = {
      success: {
        id: closedSession.id,
        entered: deferred<void>(),
        save: deferred<ChatSession>(),
        responded: false,
      },
      failure: {
        id: "failed-session",
        entered: deferred<void>(),
        save: deferred<ChatSession>(),
        error: new Error("Failed to save failed-session"),
        responded: false,
      },
    };
    const closeChatSession = t.mock.fn<AiccStorage["closeChatSession"]>(async (id) => {
      const request = Object.values(requests).find((candidate) => candidate.id === id);
      assert.ok(request, `Unexpected session ID: ${id}`);
      request.entered.resolve();
      return request.save.promise;
    });
    const getWebSocketServer = t.mock.fn(() => ({
      broadcastToSession: t.mock.fn(),
      getActiveSessionCount: () => 0,
    }));
    const consoleError = t.mock.method(console, "error", () => {});
    const baseUrl = await startTestServer(
      t, createTestStorage({ closeChatSession }), getWebSocketServer, true,
    );
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      requests.success.save.resolve(closedSession);
      requests.failure.save.reject(requests.failure.error);
    });

    const send = async (key: keyof typeof requests) => {
      const request = requests[key];
      const response = await fetch(`${baseUrl}/sessions/${request.id}/close`, {
        method: "POST",
        signal: controller.signal,
      });
      request.responded = true;
      return { status: response.status, body: await response.json() };
    };
    const responses = {
      success: send("success"),
      failure: send("failure"),
    };
    void Promise.allSettled(Object.values(responses));
    await Promise.all(Object.values(requests).map((request) => request.entered.promise));

    const expectedResponses = {
      success: { status: 200, body: JSON.parse(JSON.stringify(closedSession)) },
      failure: { status: 500, body: { error: "Failed to close chat session" } },
    };
    const assertStorageCalls = () => {
      assert.equal(closeChatSession.mock.callCount(), 2);
      for (const request of Object.values(requests)) {
        assert.deepEqual(
          closeChatSession.mock.calls
            .filter((call) => call.arguments[0] === request.id)
            .map((call) => call.arguments),
          [[request.id]],
        );
      }
    };

    assertStorageCalls();
    assert.equal(requests.success.responded, false);
    assert.equal(requests.failure.responded, false);
    assert.equal(getWebSocketServer.mock.callCount(), 0);

    const secondCompleted = firstCompleted === "success" ? "failure" : "success";
    if (firstCompleted === "success") {
      requests.success.save.resolve(closedSession);
    } else {
      requests.failure.save.reject(requests.failure.error);
    }
    assert.deepEqual(await responses[firstCompleted], expectedResponses[firstCompleted]);
    assert.equal(requests[firstCompleted].responded, true);
    assert.equal(requests[secondCompleted].responded, false,
      "The other close must remain pending until its own save completes");
    assertStorageCalls();
    assert.equal(getWebSocketServer.mock.callCount(), 0);

    if (secondCompleted === "success") {
      requests.success.save.resolve(closedSession);
    } else {
      requests.failure.save.reject(requests.failure.error);
    }
    assert.deepEqual(await responses[secondCompleted], expectedResponses[secondCompleted]);
    assert.equal(requests.success.responded, true);
    assert.equal(requests.failure.responded, true);
    assertStorageCalls();
    assert.equal(getWebSocketServer.mock.callCount(), 0);
    assert.equal(consoleError.mock.callCount(), 1);
    assert.deepEqual(consoleError.mock.calls[0].arguments, [
      "Failed to close chat session:", requests.failure.error,
    ]);
    assert.notDeepEqual((await responses.failure).body, (await responses.success).body,
      "A failed close must not receive the successful close result");
  });
}




test("anonymous petition conversion returns 401 without accessing any injected storage", async (t) => {
  const storageCalls: { method: string; args: unknown[] }[] = [];
  const storage = Object.fromEntries(
    Object.keys(rejectingStorage).map((method) => [
      method,
      async (...args: unknown[]): Promise<never> => {
        storageCalls.push({ method, args });
        throw new Error(`Unexpected storage method call: ${method}`);
      },
    ]),
  ) as AiccStorage;
  const baseUrl = await startTestServer(t, storage, undefined, false);

  const response = await fetch(`${baseUrl}/sessions/session-to-convert/convert-to-petition`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "테스트 고객", contact: "000-0000-0000" }),
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  assert.deepEqual(
    storageCalls,
    [],
    "Authentication must run before session/message reads, petition creation, or any storage updates",
  );
});

for (const role of ["department", "approver", "agent", "unknown"]) {
  test(`logged-in ${role} cannot convert a petition or access session data`, async (t) => {
    const getChatSession = t.mock.fn(rejectUnexpectedStorageCall("getChatSession"));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession,
      getChatMessagesBySession,
      createPetition,
      updateChatSession,
    }), undefined, { id: `${role}-id`, role, department: "고객지원" });

    const response = await fetch(`${baseUrl}/sessions/private-session/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "테스트 고객", contact: "000-0000-0000" }),
    });

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { message: "권한이 없습니다." });
    assert.equal(getChatSession.mock.callCount(), 0, "Unauthorized callers must not read sessions");
    assert.equal(getChatMessagesBySession.mock.callCount(), 0, "Unauthorized callers must not read messages");
    assert.equal(createPetition.mock.callCount(), 0, "Unauthorized callers must not create petitions");
    assert.equal(updateChatSession.mock.callCount(), 0, "Unauthorized callers must not update session state");
  });
}

test("authenticated petition conversion returns 404 for a missing session without reading messages or saving", async (t) => {
  const sessionId = "missing-session-to-convert";
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => undefined);
  const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
  const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession,
    getChatMessagesBySession,
    createPetition,
    updateChatSession,
  }), undefined, true);

  const response = await fetch(`${baseUrl}/sessions/${sessionId}/convert-to-petition`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "테스트 고객", contact: "000-0000-0000" }),
  });

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Chat session not found" });
  assert.equal(getChatSession.mock.callCount(), 1);
  assert.deepEqual(getChatSession.mock.calls[0].arguments, [sessionId]);
  assert.equal(getChatMessagesBySession.mock.callCount(), 0, "A missing session must not trigger message reads");
  assert.equal(createPetition.mock.callCount(), 0, "A missing session must not create a petition");
  assert.equal(updateChatSession.mock.callCount(), 0, "A missing session must not change session state");
});

for (const firstCompleted of ["missing", "saved"] as const) {
  test(`concurrent missing and saved conversions stay independent when ${firstCompleted} completes first`, {
    timeout: 5_000,
  }, async (t) => {
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((complete) => { resolve = complete; });
      return { promise, resolve };
    }

    const timestamp = new Date("2026-01-01T00:00:00Z");
    const session: ChatSession = {
      id: "saved-conversion", petitionId: null, userId: null, userName: null,
      status: "active", assignedDepartment: null, assignedAgent: null,
      startedAt: timestamp, endedAt: null, metadata: { tags: ["환불"] },
      createdAt: timestamp, updatedAt: timestamp,
    };
    const requests = {
      missing: {
        id: "missing-conversion", name: "없는 상담 고객", contact: "000-1111-1111",
        entered: deferred<void>(), lookup: deferred<ChatSession | undefined>(),
        responseReceived: false,
      },
      saved: {
        id: session.id, name: "정상 상담 고객", contact: "000-2222-2222",
        entered: deferred<void>(), lookup: deferred<ChatSession | undefined>(),
        responseReceived: false,
      },
    };
    const expectedInput = {
      name: requests.saved.name, contact: requests.saved.contact,
      title: "정상 상담의 환불 요청", content: "정상 상담의 환불 요청",
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    };
    const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
      ...expectedInput, id: "saved-conversion-petition", petitionNumber: "TEST-001",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    };
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
      const request = Object.values(requests).find((candidate) => candidate.id === id);
      assert.ok(request, `Unexpected session ID: ${id}`);
      request.entered.resolve();
      return request.lookup.promise;
    });
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
      assert.equal(id, session.id, "Only the existing session may read messages");
      return [{
        id: "saved-message", sessionId: session.id, senderType: "customer", senderId: null,
        senderName: null, messageType: "text", content: expectedInput.content,
        voiceData: null, aiMetadata: null, isRead: "false", createdAt: timestamp,
      }];
    });
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      assert.deepEqual(input, expectedInput);
      return petition;
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      assert.equal(id, session.id, "Only the existing session may change state");
      return { ...session, ...updates };
    });
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      requests.missing.lookup.resolve(undefined);
      requests.saved.lookup.resolve(session);
    });
    const send = async (key: keyof typeof requests) => {
      const request = requests[key];
      const response = await fetch(`${baseUrl}/sessions/${request.id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: request.name, contact: request.contact }),
        signal: controller.signal,
      });
      request.responseReceived = true;
      return { status: response.status, body: await response.json() };
    };
    const responses = { missing: send("missing"), saved: send("saved") };
    void Promise.allSettled(Object.values(responses));
    await Promise.all(Object.values(requests).map((request) => request.entered.promise));

    function assertStorageCalls(saved: boolean) {
      assert.equal(getChatSession.mock.callCount(), 2);
      for (const request of Object.values(requests)) {
        assert.deepEqual(getChatSession.mock.calls
          .filter((call) => call.arguments[0] === request.id)
          .map((call) => call.arguments), [[request.id]]);
      }
      assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments),
        saved ? [[session.id]] : []);
      assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
        saved ? [[expectedInput]] : []);
      assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
        saved ? [[session.id, {
          status: "converted_to_petition",
          metadata: { ...session.metadata, convertedPetitionId: petition.id },
        }]] : []);
    }
    const expectedResponses = {
      missing: { status: 404, body: { error: "Chat session not found" } },
      saved: { status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petition)),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      } },
    };
    assertStorageCalls(false);
    assert.equal(requests.missing.responseReceived, false);
    assert.equal(requests.saved.responseReceived, false);

    requests[firstCompleted].lookup.resolve(firstCompleted === "saved" ? session : undefined);
    assert.deepEqual(await responses[firstCompleted], expectedResponses[firstCompleted]);
    const secondCompleted = firstCompleted === "missing" ? "saved" : "missing";
    assert.equal(requests[secondCompleted].responseReceived, false,
      "The other conversion must remain pending until its own lookup completes");
    assertStorageCalls(firstCompleted === "saved");

    requests[secondCompleted].lookup.resolve(secondCompleted === "saved" ? session : undefined);
    assert.deepEqual(await responses[secondCompleted], expectedResponses[secondCompleted]);
    assert.equal(requests.missing.responseReceived, true);
    assert.equal(requests.saved.responseReceived, true);
    assertStorageCalls(true);
  });

test("petition conversion succeeds on retry after the same session was not found", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const session: ChatSession = {
    id: "missing-then-found-conversion", petitionId: null, userId: null, userName: null,
    status: "active", assignedDepartment: null, assignedAgent: null,
    startedAt: timestamp, endedAt: null, metadata: { tags: ["환불"] },
    createdAt: timestamp, updatedAt: timestamp,
  };
  let lookups = 0;
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () =>
    ++lookups === 1 ? undefined : session);
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async () => [{
    id: "retry-message", sessionId: session.id, senderType: "customer", senderId: null,
    senderName: null, messageType: "text", content: "환불 요청", voiceData: null,
    aiMetadata: null, isRead: "false", createdAt: timestamp,
  }]);
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => ({
    ...input, id: "retry-petition", petitionNumber: "TEST-RETRY-001",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) =>
    ({ ...session, ...updates }));
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const convert = () => fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "테스트 고객", contact: "000-0000-0000" }),
  });

  const missing = await convert();
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: "Chat session not found" });
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [[session.id]]);
  assert.equal(getChatMessagesBySession.mock.callCount(), 0);
  assert.equal(createPetition.mock.callCount(), 0);
  assert.equal(updateChatSession.mock.callCount(), 0);

  const retry = await convert();
  assert.equal(retry.status, 201);
  assert.deepEqual(await retry.json(), {
    success: true,
    petition: JSON.parse(JSON.stringify(await createPetition.mock.calls[0].result)),
    message: "채팅 세션이 민원으로 전환되었습니다.",
  });
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [[session.id], [session.id]]);
  assert.equal(getChatMessagesBySession.mock.callCount(), 1);
  assert.deepEqual(getChatMessagesBySession.mock.calls[0].arguments, [session.id]);
  assert.equal(createPetition.mock.callCount(), 1);
  assert.deepEqual(createPetition.mock.calls[0].arguments, [{
    name: "테스트 고객", contact: "000-0000-0000",
    title: "환불 요청", content: "환불 요청",
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
  }]);
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.deepEqual(updateChatSession.mock.calls[0].arguments, [session.id, {
    status: "converted_to_petition",
    metadata: { ...session.metadata, convertedPetitionId: "retry-petition" },
  }]);
});
}


const petitionConversionRejectionScenarios: {
  name: string;
  error: string;
  agentOnly?: boolean;
  blankMessage?: { senderType: "customer" | "user"; content: string };
}[] = [
  { name: "no messages", error: "No messages found in this session" },
  { name: "only agent messages", error: "No customer messages found in this session", agentOnly: true },
  {
    name: "customer messages containing only spaces",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "customer", content: " \t  " },
  },
  {
    name: "customer messages containing only line breaks",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "customer", content: "\n\r\n" },
  },
  {
    name: "user messages containing only spaces",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "user", content: " \t  " },
  },
  {
    name: "user messages containing only line breaks",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "user", content: "\n\r\n" },
  },
  {
    name: "customer messages containing only Unicode NBSP (U+00A0)",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "customer", content: "\u00a0\u00a0" },
  },
  {
    name: "user messages containing only Unicode NBSP (U+00A0)",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "user", content: "\u00a0\u00a0" },
  },
  {
    name: "customer messages containing only Unicode ideographic spaces (U+3000)",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "customer", content: "\u3000\u3000" },
  },
  {
    name: "user messages containing only Unicode ideographic spaces (U+3000)",
    error: "No customer messages found in this session",
    blankMessage: { senderType: "user", content: "\u3000\u3000" },
  },
];

for (const scenario of petitionConversionRejectionScenarios) {
  test(`authenticated petition conversion rejects ${scenario.name} without creating a petition or updating the session`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const session: ChatSession = {
      id: "session-without-customer-messages",
      petitionId: null,
      userId: null,
      userName: "테스트 고객",
      status: "active",
      assignedDepartment: null,
      assignedAgent: "agent-id",
      startedAt: timestamp,
      endedAt: null,
      metadata: { contactInfo: "000-0000-0000" },
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const messages: ChatMessage[] = scenario.agentOnly ? [{
      id: "agent-message",
      sessionId: session.id,
      senderType: "agent",
      senderId: "agent-id",
      senderName: "상담원",
      messageType: "text",
      content: "안녕하세요. 무엇을 도와드릴까요?",
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: timestamp,
    }] : scenario.blankMessage ? [{
      id: "blank-customer-message",
      sessionId: session.id,
      senderType: scenario.blankMessage.senderType,
      senderId: null,
      senderName: null,
      messageType: "text",
      content: scenario.blankMessage.content,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: timestamp,
    }] : [];
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(
      async () => messages,
    );
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession,
      getChatMessagesBySession,
      createPetition,
      updateChatSession,
    }), undefined, true);

    const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "테스트 고객", contact: "000-0000-0000" }),
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: scenario.error });
    assert.equal(getChatSession.mock.callCount(), 1);
    assert.deepEqual(getChatSession.mock.calls[0].arguments, [session.id]);
    assert.equal(getChatMessagesBySession.mock.callCount(), 1);
    assert.deepEqual(getChatMessagesBySession.mock.calls[0].arguments, [session.id]);
    assert.equal(createPetition.mock.callCount(), 0, "Rejected conversion must not create a petition");
    assert.equal(updateChatSession.mock.callCount(), 0, "Rejected conversion must not change session state");
  });
}

for (const failedLookup of ["session", "messages"] as const) {
  test(`authenticated petition conversion does not save when the ${failedLookup} lookup fails`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const session: ChatSession = {
      id: `session-${failedLookup}-lookup-failure`,
      petitionId: null,
      userId: null,
      userName: "테스트 고객",
      status: "active",
      assignedDepartment: null,
      assignedAgent: "agent-id",
      startedAt: timestamp,
      endedAt: null,
      metadata: { contactInfo: "000-0000-0000" },
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const storageError = new Error(`${failedLookup} storage unavailable`);
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => {
      if (failedLookup === "session") throw storageError;
      return session;
    });
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async () => {
      if (failedLookup === "messages") throw storageError;
      return [];
    });
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const consoleError = t.mock.method(console, "error", () => {});
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession,
      getChatMessagesBySession,
      createPetition,
      updateChatSession,
    }), undefined, true);

    const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "테스트 고객", contact: "000-0000-0000" }),
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: "Failed to convert chat session to petition",
    });
    assert.equal(getChatSession.mock.callCount(), 1);
    assert.deepEqual(getChatSession.mock.calls[0].arguments, [session.id]);
    assert.equal(getChatMessagesBySession.mock.callCount(), failedLookup === "session" ? 0 : 1);
    if (failedLookup === "messages") {
      assert.deepEqual(getChatMessagesBySession.mock.calls[0].arguments, [session.id]);
    }
    assert.equal(createPetition.mock.callCount(), 0, "A failed lookup must not create a petition");
    assert.equal(updateChatSession.mock.callCount(), 0, "A failed lookup must not change session state");
    assert.deepEqual(consoleError.mock.calls[0].arguments, [
      "Failed to convert chat session to petition:",
      storageError,
    ]);
  });
}

test("authenticated petition conversion saves customer content and links the created petition using only injected storage", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const session: ChatSession = {
    id: "session-to-convert",
    petitionId: null,
    userId: "customer-id",
    userName: "상담 고객",
    status: "active",
    assignedDepartment: "고객상담",
    assignedAgent: "agent-id",
    startedAt: timestamp,
    endedAt: null,
    metadata: { contactInfo: "000-1111-2222", tags: ["환불"], initialQuery: "환불 문의" },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const messages: Awaited<ReturnType<AiccStorage["getChatMessagesBySession"]>> = [
    { senderType: "agent", content: "상담원 인사말은 민원에 포함하지 않습니다." },
    { senderType: "customer", content: "환불을 요청합니다.\n결제 후 취소했는데 아직 환불되지 않았습니다." },
    { senderType: "ai", content: "AI 안내는 민원에 포함하지 않습니다." },
    { senderType: "user", content: "환불 예정일을 알려 주세요." },
    { senderType: "system", content: "시스템 안내도 민원에 포함하지 않습니다." },
    { senderType: "customer", content: "처리 결과도 안내해 주세요." },
  ].map((message, index) => ({
    ...message,
    id: `message-${index}`,
    sessionId: session.id,
    senderId: null,
    senderName: null,
    messageType: "text",
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: timestamp,
  }));
  const expectedInput = {
    name: "전환 요청 고객",
    contact: "000-3333-4444",
    title: "환불을 요청합니다. 결제 후 취소했는데 아직 환불되지 ...",
    content: "환불을 요청합니다.\n결제 후 취소했는데 아직 환불되지 않았습니다.\n\n환불 예정일을 알려 주세요.\n\n처리 결과도 안내해 주세요.",
    category: "일반민원",
    department: "영업기획처",
    receptionType: "콜센터",
  };
  const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
    ...expectedInput,
    id: "created-petition-id",
    petitionNumber: "TEST-PETITION-001",
    categoryMain: null,
    categorySub: null,
    categoryDetail: null,
    collaborativeDepartments: null,
    status: "접수",
    dueDate: null,
    deadlineExtensionStatus: null,
    rejectionRequestStatus: null,
    rejectionRequestReason: null,
    approvalStatus: "pending",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const callOrder: string[] = [];
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => {
    callOrder.push("getChatSession");
    return session;
  });
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async () => {
    callOrder.push("getChatMessagesBySession");
    return messages;
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async () => {
    callOrder.push("createPetition");
    return petition;
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) => {
    callOrder.push("updateChatSession");
    return { ...session, ...updates };
  });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession,
    getChatMessagesBySession,
    createPetition,
    updateChatSession,
  }), undefined, { id: "admin-id", username: "admin", role: "admin", department: null });

  const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: expectedInput.name, contact: expectedInput.contact }),
  });

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), {
    success: true,
    petition: JSON.parse(JSON.stringify(petition)),
    message: "채팅 세션이 민원으로 전환되었습니다.",
  });
  assert.equal(getChatSession.mock.callCount(), 1);
  assert.deepEqual(getChatSession.mock.calls[0].arguments, [session.id]);
  assert.equal(getChatMessagesBySession.mock.callCount(), 1);
  assert.deepEqual(getChatMessagesBySession.mock.calls[0].arguments, [session.id]);
  assert.equal(createPetition.mock.callCount(), 1);
  assert.deepEqual(createPetition.mock.calls[0].arguments, [expectedInput]);
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.deepEqual(updateChatSession.mock.calls[0].arguments, [session.id, {
    status: "converted_to_petition",
    metadata: { ...session.metadata, convertedPetitionId: petition.id },
  }]);
  assert.deepEqual(callOrder, [
    "getChatSession", "getChatMessagesBySession", "createPetition", "updateChatSession",
  ]);
});

test("failed existing petition lookup takes priority over damaged identity and releases the conversion claim", async (t) => {
  t.mock.method(console, "error", () => {});
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
    id: "existing-retry-petition", petitionNumber: "TEST-IDENTITY-RETRY",
    name: "원래 고객", contact: "010-1234-5678", title: "원래 문의", content: "원래 문의 내용",
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  };
  const session: ChatSession = {
    id: "completed-identity-retry-session", petitionId: null, userId: null, userName: "원래 고객",
    status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
    metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: ["원래 태그"] },
  };
  const originalPetition = structuredClone(petition);
  const originalSession = structuredClone(session);
  let lookupAttempts = 0;
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async () => {
    if (++lookupAttempts === 1) throw new Error("existing petition lookup unavailable");
    return petition;
  });
  const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
  const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const body = JSON.stringify({ name: "손상\uD800", contact: "손상\uDC00" });

  for (let attempt = 1; attempt <= 2; attempt++) {
    const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" }, body,
    });
    assert.equal(response.status, attempt === 1 ? 500 : 200,
      "Lookup failure must precede identity validation, and retry must not retain the claim");
    assert.deepEqual(await response.json(), attempt === 1
      ? { error: "Failed to convert chat session to petition" }
      : {
        success: true, petition: JSON.parse(JSON.stringify(originalPetition)),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      });
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      Array.from({ length: attempt }, () => [originalSession.id]));
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
      Array.from({ length: attempt }, () => [originalPetition.id]));
    assert.equal(getChatMessagesBySession.mock.callCount(), 0);
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual(petition, originalPetition);
    assert.deepEqual(session, originalSession);
  }
});

for (const role of [null, "department", "approver", "agent", "unknown"] as const) {
  for (const [field, damage] of [
    ["name", "\uD800"], ["name", "\uDC00"],
    ["contact", "\uD800"], ["contact", "\uDC00"],
  ] as const) {
    test(`${role ?? "anonymous"} cannot discover completed conversion with null metadata through damaged ${field} ${JSON.stringify(damage)}`, async (t) => {
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const session: ChatSession = {
        id: "private-completed-without-id", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: null,
      };
      const originalSession = structuredClone(session);
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const otherStorageSpies = Object.entries(rejectingStorage)
        .filter(([method]) => method !== "getChatSession")
        .map(([method, implementation]) => ({ method, spy: t.mock.fn(implementation) }));
      const storage = createTestStorage({
        ...Object.fromEntries(otherStorageSpies.map(({ method, spy }) => [method, spy])),
        getChatSession,
      });
      const baseUrl = await startTestServer(t, storage, undefined,
        role === null ? false : { id: `${role}-id`, role, department: "고객지원" });

      const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: field === "name" ? damage : "정상 고객",
          contact: field === "contact" ? damage : "010-9876-5432",
        }),
      });

      assert.equal(response.status, role === null ? 401 : 403);
      assert.deepEqual(await response.json(), {
        message: role === null ? "인증이 필요합니다." : "권한이 없습니다.",
      }, "Access denial must take precedence over completed-conversion and input-validation details");
      assert.deepEqual(getChatSession.mock.calls, [], "Unauthorized callers must not read completed sessions");
      for (const { method, spy } of otherStorageSpies) {
        assert.deepEqual(spy.mock.calls, [], `${method} must not be called before authorization`);
      }
      assert.deepEqual(session, originalSession);
    });

  }
}

for (const field of ["name", "contact"] as const) {
  for (const invalid of [
    { label: "object", value: { text: "문자열이 아닌 값" } },
    { label: "array", value: ["문자열이 아닌 값"] },
    { label: "number", value: 12345 },
  ]) {
    test(`completed conversion returns existing petition before validating non-string request ${field} (${invalid.label})`, async (t) => {
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
        id: "existing-type-petition", petitionNumber: "TEST-TYPE",
        name: "원래 고객", contact: "010-1234-5678", title: "원래 문의", content: "원래 문의 내용",
        category: "일반민원", department: "영업기획처", receptionType: "콜센터",
        categoryMain: null, categorySub: null, categoryDetail: null,
        collaborativeDepartments: null, status: "접수", dueDate: null,
        deadlineExtensionStatus: null, rejectionRequestStatus: null,
        rejectionRequestReason: null, approvalStatus: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      };
      const session: ChatSession = {
        id: "completed-type-session", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: {
          convertedPetitionId: petition.id, contactInfo: petition.contact, tags: ["원래 태그"],
        },
      };
      const originalPetition = structuredClone(petition);
      const originalSession = structuredClone(session);
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async () => petition);
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const body = {
        name: field === "name" ? invalid.value : "다른 고객",
        contact: field === "contact" ? invalid.value : "010-9876-5432",
      };
      for (let attempt = 1; attempt <= 2; attempt++) {
        const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        });
        assert.equal(response.status, 200, "Existing conversion takes priority over request identity type validation");
        assert.deepEqual(await response.json(), {
          success: true, petition: JSON.parse(JSON.stringify(originalPetition)),
          message: "채팅 세션이 민원으로 전환되었습니다.",
        });
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [originalSession.id]));
        assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [originalPetition.id]));
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(petition, originalPetition);
        assert.deepEqual(session, originalSession);
      }
    });
  }
}

for (const { label, padding } of [
  { label: "NBSP", padding: "\u00A0" },
  { label: "ideographic space", padding: "\u3000" },
]) {
  test(`repeated conversions keep colliding ${label}-padded and unpadded petition IDs separate`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const petitions = ["collision-petition", `${padding}collision-petition${padding}`].map(
      (id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
        id, petitionNumber: `TEST-COLLISION-${index}`,
        name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
        title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
        category: "일반민원", department: "영업기획처", receptionType: "콜센터",
        categoryMain: null, categorySub: null, categoryDetail: null,
        collaborativeDepartments: null, status: "접수", dueDate: null,
        deadlineExtensionStatus: null, rejectionRequestStatus: null,
        rejectionRequestReason: null, approvalStatus: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      }),
    );
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `collision-session-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: {
        convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`],
      },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    assert.equal(petitionsById.size, 2);
    assert.equal(petitions[1].id.trim(), petitions[0].id,
      "Trimming the padded ID must resolve to a different, existing petition");
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);

    for (let attempt = 1; attempt <= 3; attempt++) {
      // Alternate request order while both sessions share the same stored fixture.
      const order = attempt % 2 ? [1, 0] : [0, 1];
      await Promise.all(order.map(async (index) => {
        const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
        });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
          success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
          message: "채팅 세션이 민원으로 전환되었습니다.",
        }, `Session ${index} must return its exact original petition on attempt ${attempt}`);
      }));
      for (const [mock, ids] of [
        [getChatSession, sessions.map((session) => session.id)],
        [getPetition, petitions.map((petition) => petition.id)],
      ] as const) {
        assert.deepEqual(mock.mock.calls.map((call) => call.arguments).sort(),
          ids.flatMap((id) => Array.from({ length: attempt }, () => [id])).sort());
      }
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual(sessions, originalSessions);
    }
  });
}

test("repeated conversions keep canonically equivalent NFC and NFD petition IDs separate", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
  assert.notEqual(ids[0], ids[1], "The raw IDs must be distinct");
  assert.equal(ids[0].normalize("NFC"), ids[0]);
  assert.equal(ids[1].normalize("NFD"), ids[1]);
  for (const form of ["NFC", "NFD"] as const) {
    assert.equal(ids[0].normalize(form), ids[1].normalize(form),
      `${form} normalization must collide with another stored petition`);
  }
  const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
    id, petitionNumber: `TEST-NORMALIZATION-${index}`,
    name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
    title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const sessions = petitions.map((petition, index): ChatSession => ({
    id: `normalization-session-${index}`, petitionId: null, userId: null, userName: petition.name,
    status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
    metadata: {
      convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`],
    },
  }));
  const originalPetitions = structuredClone(petitions);
  const originalSessions = structuredClone(sessions);
  const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  assert.equal(petitionsById.size, 2, "Both raw IDs must coexist in storage");
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
  const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
  const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const expectedSessionLookups: string[][] = [];
  const expectedPetitionLookups: string[][] = [];

  for (let attempt = 1; attempt <= 3; attempt++) {
    for (const index of attempt % 2 ? [1, 0] : [0, 1]) {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      }, `Session ${index} must return its raw-ID petition on attempt ${attempt}`);
      expectedSessionLookups.push([originalSessions[index].id]);
      expectedPetitionLookups.push([originalPetitions[index].id]);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual(sessions, originalSessions);
    }
  }
});

for (const { label, space } of [
  { label: "NBSP (U+00A0)", space: "\u00A0" },
  { label: "ideographic space (U+3000)", space: "\u3000" },
]) {
  test(`repeated conversion preserves internal ${label} in the existing petition ID`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
      id: `existing${space}petition`, petitionNumber: "TEST-INTERNAL-SPACE",
      name: "원래 고객", contact: "010-1234-5678", title: "원래 문의", content: "원래 문의 내용",
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    };
    const session: ChatSession = {
      id: "internal-space-session", petitionId: null, userId: null, userName: "원래 고객",
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: ["원래 태그"] },
    };
    const originalPetition = structuredClone(petition);
    const originalSession = structuredClone(session);
    assert.equal(petition.id.trim(), petition.id, "This fixture tests internal, not boundary whitespace");
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) =>
      id === originalPetition.id ? petition : undefined);
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);

    for (let attempt = 1; attempt <= 2; attempt++) {
      const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "다른 고객", contact: "010-9876-5432" }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        success: true, petition: JSON.parse(JSON.stringify(originalPetition)),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      });
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
        Array.from({ length: attempt }, () => [originalSession.id]));
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
        Array.from({ length: attempt }, () => [originalPetition.id]));
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(petition, originalPetition);
      assert.deepEqual(session, originalSession);
    }
  });
}

for (const { label, padding } of [
  { label: "NBSP", padding: "\u00A0" },
  { label: "ideographic space", padding: "\u3000" },
]) {
  test(`missing ${label}-padded converted petition never falls back to the existing trimmed ID on retry`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
      id: "collision-petition", petitionNumber: "TEST-OTHER-PETITION",
      name: "다른 고객", contact: "010-9876-5432", title: "다른 문의", content: "다른 민원 내용",
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    };
    const missingId = `${padding}${petition.id}${padding}`;
    const session: ChatSession = {
      id: "missing-padded-session", petitionId: null, userId: null, userName: "원래 고객",
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: {
        convertedPetitionId: missingId, contactInfo: "010-1234-5678", tags: ["원래 태그"],
      },
    };
    const originalSession = structuredClone(session);
    const originalPetition = structuredClone(petition);
    const petitionsById = new Map([[petition.id, petition]]);
    assert.notEqual(missingId, petition.id);
    assert.equal(missingId.trim(), petition.id);
    assert.equal(petitionsById.has(missingId), false);
    assert.equal(petitionsById.get(missingId.trim()), petition);
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);

    for (let attempt = 1; attempt <= 3; attempt++) {
      const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
      });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { error: "Converted petition not found" });
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
        Array.from({ length: attempt }, () => [originalSession.id]));
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
        Array.from({ length: attempt }, () => [missingId]));
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(session, originalSession);
      assert.deepEqual([...petitionsById.values()], [originalPetition]);
    }
  });
}

for (const failedIndex of [0, 1]) {
  test(`one-time ${failedIndex === 0 ? "NFC" : "NFD"} petition lookup failure stays isolated and retries with the raw ID`, async (t) => {
    t.mock.method(console, "error", () => {});
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[0]);
    assert.equal(ids[1].normalize("NFD"), ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.equal(ids[0].normalize(form), ids[1].normalize(form));
    }
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-UNICODE-RECOVERY-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `unicode-recovery-session-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    let failures = 0;
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
      if (id === ids[failedIndex] && failures === 0) {
        failures++;
        throw new Error("one raw petition lookup unavailable");
      }
      return petitionsById.get(id);
    });
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];

    // The other session succeeds both before and after the failed session retries.
    for (const [step, index] of [failedIndex, 1 - failedIndex, failedIndex, 1 - failedIndex].entries()) {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
      });
      assert.equal(response.status, step === 0 ? 500 : 200);
      assert.deepEqual(await response.json(), step === 0
        ? { error: "Failed to convert chat session to petition" }
        : {
          success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
          message: "채팅 세션이 민원으로 전환되었습니다.",
        });
      expectedSessionLookups.push([originalSessions[index].id]);
      expectedPetitionLookups.push([ids[index]]);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.equal(failures, 1);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions, originalSessions);
      assert.deepEqual(petitions, originalPetitions);
    }
  });
}

for (const deletedIndex of [0, 1]) {
  for (const scenario of [
    {
      label: "two consecutive raw ID lookup failures",
      errors: [new Error("First restored lookup failure"), new Error("Second restored lookup failure")],
    },
    { label: "a string raw ID lookup rejection", errors: ["Restored lookup unavailable"] },
    { label: "an undefined raw ID lookup rejection", errors: [undefined] },
  ]) {
  test(`restored ${deletedIndex === 0 ? "NFC" : "NFD"} petition retries after ${scenario.label}`, {
    timeout: 10_000,
  }, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[0]);
    assert.equal(ids[1].normalize("NFD"), ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.equal(ids[0].normalize(form), ids[1].normalize(form));
    }
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-RESTORED-RETRY-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `restored-retry-session-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    assert.equal(petitionsById.delete(ids[deletedIndex]), true);
    let expectedPetitions = structuredClone([...petitionsById.entries()]);
    const lookupErrors = scenario.errors;
    let restoredAttempts = 0;
    let restored = false;
    const consoleError = t.mock.method(console, "error", () => {});
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
      if (restored && id === ids[deletedIndex]) {
        const attempt = restoredAttempts++;
        if (attempt < lookupErrors.length) throw lookupErrors[attempt];
      }
      return petitionsById.get(id);
    });
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];
    const requestAndCheck = async (index: number, status: number, errorCount: number) => {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }),
      });
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), status === 200 ? {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      } : { error: status === 409 ? "Converted petition not found" : "Failed to convert chat session to petition" });
      expectedSessionLookups.push([originalSessions[index].id]);
      expectedPetitionLookups.push([ids[index]]);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.equal(consoleError.mock.callCount(), errorCount);
      assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments),
        lookupErrors.slice(0, errorCount).map((error) => ["Failed to convert chat session to petition:", error]));
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions, originalSessions);
      assert.deepEqual([...sessionsById.values()], originalSessions);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual([...petitionsById.entries()], expectedPetitions);
    };

    await requestAndCheck(deletedIndex, 409, 0);
    await requestAndCheck(1 - deletedIndex, 200, 0);
    const restoredPetition = structuredClone(originalPetitions[deletedIndex]);
    const restoredSnapshot = structuredClone(restoredPetition);
    petitionsById.set(ids[deletedIndex], restoredPetition);
    expectedPetitions = structuredClone([...petitionsById.entries()]);
    restored = true;
    for (let attempt = 1; attempt <= lookupErrors.length; attempt++) {
      await requestAndCheck(deletedIndex, 500, attempt);
      assert.equal(restoredAttempts, attempt);
      await requestAndCheck(1 - deletedIndex, 200, attempt);
      assert.equal(restoredAttempts, attempt);
      assert.deepEqual(restoredPetition, restoredSnapshot);
    }
    await requestAndCheck(deletedIndex, 200, lookupErrors.length);
    assert.equal(restoredAttempts, lookupErrors.length + 1);
    assert.deepEqual(restoredPetition, restoredSnapshot);
  });
  }
}

for (const lookupScenario of [
  "immediate", "delayed", "deleted during lookup", "deleted and restored during lookup", "delayed failure",
  "delayed undefined failure", "delayed string failure", "deleted during disconnected lookup",
  "disconnected undefined failure", "disconnected string failure",
] as const) {
const delayRestoredPetition = lookupScenario !== "immediate";
const disconnectDuringFailure = lookupScenario.startsWith("disconnected");
const disconnectDuringLookup = lookupScenario === "deleted during disconnected lookup" || disconnectDuringFailure;
const restoreDuringLookup = lookupScenario === "deleted and restored during lookup";
const deleteDuringLookup = lookupScenario === "deleted during lookup" || restoreDuringLookup
  || lookupScenario === "deleted during disconnected lookup";
const failRestoredPetition = lookupScenario === "delayed failure"
  || lookupScenario === "delayed undefined failure" || lookupScenario === "delayed string failure"
  || disconnectDuringFailure;
for (const changeLinkAfterFailure of (failRestoredPetition ? [false, true] : [false])) {
test(`two delayed missing-session responses release locks before restoration with a new converted petition ID (${lookupScenario})${changeLinkAfterFailure ? " and a third petition link before retry" : ""}`, {
  timeout: 10_000,
}, async (t) => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const oldPetition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
    id: "previous-linked-petition", petitionNumber: "TEST-PREVIOUS-LINK",
    name: "이전 고객", contact: "010-0000-0001",
    title: "이전 문의", content: "이전 연결의 문의 내용",
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  };
  const latestPetition = {
    ...oldPetition, id: "new-linked-petition", petitionNumber: "TEST-NEW-LINK",
    name: "복원 고객", contact: "010-0000-0002",
    title: "최신 문의", content: "새 연결에 저장된 최신 문의 내용",
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  };
  const thirdPetition = {
    ...latestPetition, id: "third-linked-petition", petitionNumber: "TEST-THIRD-LINK",
    name: "변경 고객", contact: "010-0000-0003",
    title: "제3 민원의 최신 제목", content: "연결 변경 후 반환해야 하는 전체 최신 내용",
    department: "고객지원처", status: "처리중",
    updatedAt: new Date("2026-01-04T00:00:00Z"),
  };
  const thirdSnapshot = structuredClone(thirdPetition);
  const originalSession: ChatSession = {
    id: "restored-with-new-link", petitionId: null, userId: null, userName: oldPetition.name,
    status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
    metadata: { convertedPetitionId: oldPetition.id, tags: ["원래 태그"] },
  };
  let session: ChatSession | undefined = structuredClone(originalSession);
  const otherSession = { ...structuredClone(originalSession), id: "independent-converted-session" };
  const otherSnapshot = structuredClone(otherSession);
  // Keep the old record available: a stale-ID lookup must not masquerade as a missing record.
  const petitionsById = new Map([oldPetition, latestPetition].map((petition) => [petition.id, petition]));
  const originalPetitions = structuredClone([...petitionsById.entries()]);
  let expectedPetitions = structuredClone(originalPetitions);
  let expectedLatestPetition = latestPetition;
  const gates = [0, 1].map(() => ({ entered: deferred(), release: deferred() }));
  const petitionGate = { entered: deferred(), release: deferred() };
  const serverClosed = deferred();
  const responseAttempted = deferred();
  const disconnectEvents: string[] = [];
  const lookupError = lookupScenario.endsWith("undefined failure") ? undefined
    : lookupScenario.endsWith("string failure") ? "Restored new petition lookup failed"
    : new Error("Restored new petition lookup failed");
  const consoleError = t.mock.method(console, "error", () => {});
  let delayPetition = delayRestoredPetition;
  let pendingGate: typeof gates[number] | undefined;
  t.after(() => {
    for (const gate of gates) gate.release.resolve();
    petitionGate.release.resolve();
  });
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
    if (id === otherSession.id) return otherSession;
    assert.equal(id, originalSession.id);
    const gate = pendingGate;
    if (gate) {
      pendingGate = undefined;
      gate.entered.resolve();
      await gate.release.promise;
      return undefined;
    }
    return session;
  });
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
    if (id === latestPetition.id && delayPetition) {
      delayPetition = false;
      petitionGate.entered.resolve();
      await petitionGate.release.promise;
      if (disconnectDuringLookup) disconnectEvents.push(failRestoredPetition ? "lookup rejected" : "lookup released");
      if (failRestoredPetition) throw lookupError;
    }
    return petitionsById.get(id);
  });
  const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
  const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const storage = createTestStorage({
    getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
  });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    req.isAuthenticated = () => true;
    req.user = activeAgent("admin-id");
    if (req.headers["x-test-disconnect"] === "true") {
      observeDisconnectedResponse(res, serverClosed, responseAttempted, (body) => {
        assert.equal(res.destroyed, true);
        assert.equal(res.statusCode, failRestoredPetition ? 500 : 409);
        assert.deepEqual(body, {
          error: failRestoredPetition ? "Failed to convert chat session to petition" : "Converted petition not found",
        });
        disconnectEvents.push(failRestoredPetition ? "error response" : "missing petition response");
      }, () => disconnectEvents.push("server close"));
    }
    next();
  });
  app.use("/api/aicc", createAiccRouter(storage));
  const server = app.listen(0);
  teardownDisconnectServer(t, server);
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}/api/aicc`;
  const convert = async (id = originalSession.id) => {
    const response = await fetch(`${baseUrl}/sessions/${id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "덮어쓰면 안 되는 고객", contact: "010-9999-9999" }),
      signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, body: await response.json() };
  };
  const success = (petition: typeof oldPetition) => ({
    status: 200,
    body: {
      success: true, petition: JSON.parse(JSON.stringify(petition)),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  });
  const checkNoWrites = () => {
    assert.equal(getChatMessagesBySession.mock.callCount(), 0);
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual([...petitionsById.entries()], expectedPetitions);
    assert.deepEqual([oldPetition, latestPetition], originalPetitions.map(([, petition]) => petition));
    assert.deepEqual(thirdPetition, thirdSnapshot);
  };
  // Establish the previous link before the session disappears.
  assert.deepEqual(await convert(), success(oldPetition));
  session = undefined;
  for (const [index, gate] of gates.entries()) {
    pendingGate = gate;
    let responded = false;
    const pending = convert().then((result) => { responded = true; return result; });
    void pending.catch(() => {});
    await gate.entered.promise;
    assert.deepEqual(await convert(), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assert.equal(responded, false, "Each missing lookup must stay pending until its own release");
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      Array.from({ length: index + 2 }, () => [originalSession.id]));
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), [[oldPetition.id]]);
    gate.release.resolve();
    assert.deepEqual(await pending, { status: 404, body: { error: "Chat session not found" } });
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), [[oldPetition.id]]);
    checkNoWrites();
  }
  session = {
    ...structuredClone(originalSession),
    metadata: { ...originalSession.metadata, convertedPetitionId: latestPetition.id },
  };
  let restoredSnapshot = structuredClone(session);
  if (delayRestoredPetition) {
    let responded = false;
    const disconnectedRequest = disconnectDuringLookup ? disconnectablePost(
      t, `${baseUrl}/sessions/${originalSession.id}/convert-to-petition`,
      { "x-test-disconnect": "true" }, () => { responded = true; },
    ) : undefined;
    if (disconnectedRequest) {
      disconnectedRequest.client.end(JSON.stringify({ name: "덮어쓰면 안 되는 고객", contact: "010-9999-9999" }));
    }
    const pending = disconnectedRequest ? undefined
      : convert().then((result) => { responded = true; return result; });
    void pending?.catch(() => {});
    await petitionGate.entered.promise;
    const expectedSessionCalls = Array.from({ length: 4 }, () => [originalSession.id]);
    const expectedPetitionCalls = [[oldPetition.id], [latestPetition.id]];
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.deepEqual(await convert(), {
        status: 409, body: { error: "Chat session conversion already in progress" },
      });
      assert.equal(responded, false);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionCalls);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionCalls);
      checkNoWrites();
    }
    // A separate session must finish before the new petition lookup is released.
    assert.deepEqual(await convert(otherSession.id), success(oldPetition));
    expectedSessionCalls.push([otherSession.id]);
    expectedPetitionCalls.push([oldPetition.id]);
    assert.equal(responded, false);
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionCalls);
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionCalls);
    assert.deepEqual(session, restoredSnapshot);
    assert.deepEqual(otherSession, otherSnapshot);
    checkNoWrites();
    if (deleteDuringLookup) {
      assert.equal(petitionsById.delete(latestPetition.id), true);
      expectedPetitions = structuredClone([[oldPetition.id, oldPetition]]);
      assert.equal(petitionsById.get(oldPetition.id), oldPetition);
      assert.equal(responded, false);
      checkNoWrites();
    }
    if (disconnectedRequest) {
      await disconnectedRequest.disconnect(serverClosed.promise);
      assert.deepEqual(disconnectEvents, ["server close"]);
      assert.deepEqual(await convert(), {
        status: 409, body: { error: "Chat session conversion already in progress" },
      });
      assert.equal(responded, false);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionCalls);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionCalls);
      checkNoWrites();
    }
    if (restoreDuringLookup) {
      expectedLatestPetition = {
        ...latestPetition, title: "조회 대기 중 재복원한 제목", content: "삭제 후 같은 ID로 복원한 최신 문의 내용",
        updatedAt: new Date("2026-01-04T00:00:00Z"),
      };
      assert.notDeepEqual(expectedLatestPetition, latestPetition);
      petitionsById.set(latestPetition.id, expectedLatestPetition);
      expectedPetitions = structuredClone([...petitionsById.entries()]);
      assert.equal(responded, false, "Restoration must happen before the pending lookup is released");
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionCalls);
      assert.deepEqual(session, restoredSnapshot);
      checkNoWrites();
    }
    assert.equal(consoleError.mock.callCount(), 0);
    petitionGate.release.resolve();
    if (disconnectedRequest) {
      await responseAttempted.promise;
      assert.deepEqual(disconnectEvents, failRestoredPetition
        ? ["server close", "lookup rejected", "error response"]
        : ["server close", "lookup released", "missing petition response"]);
    } else {
      assert.deepEqual(await pending, failRestoredPetition
      ? { status: 500, body: { error: "Failed to convert chat session to petition" } }
      : deleteDuringLookup && !restoreDuringLookup
      ? { status: 409, body: { error: "Converted petition not found" } }
      : success(expectedLatestPetition));
    }
    assert.equal(responded, !disconnectDuringLookup);
    assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments),
      failRestoredPetition ? [["Failed to convert chat session to petition:", lookupError]] : []);
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionCalls);
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionCalls);
    assert.deepEqual(session, restoredSnapshot);
    assert.deepEqual(otherSession, otherSnapshot);
    checkNoWrites();
    if (deleteDuringLookup && !restoreDuringLookup) {
      expectedLatestPetition = {
        ...latestPetition, title: "재복원 후 최신 제목", content: "재복원 후 갱신된 문의 내용",
        updatedAt: new Date("2026-01-03T00:00:00Z"),
      };
      petitionsById.set(latestPetition.id, expectedLatestPetition);
      expectedPetitions = structuredClone([...petitionsById.entries()]);
    }
    if (changeLinkAfterFailure) {
      // Both previous records remain readable, so stale-link reuse cannot hide
      // behind a missing record. Replace the session to require a fresh read.
      petitionsById.set(thirdPetition.id, thirdPetition);
      expectedPetitions = structuredClone([...petitionsById.entries()]);
      session = {
        ...structuredClone(session),
        metadata: { ...session.metadata, convertedPetitionId: thirdPetition.id },
      };
      restoredSnapshot = structuredClone(session);
      expectedLatestPetition = thirdPetition;
      checkNoWrites();
    }
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    assert.deepEqual(await convert(), success(expectedLatestPetition));
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      delayRestoredPetition
        ? [...Array.from({ length: 4 }, () => [originalSession.id]), [otherSession.id],
          ...Array.from({ length: attempt }, () => [originalSession.id])]
        : Array.from({ length: 3 + attempt }, () => [originalSession.id]));
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
      [[oldPetition.id], ...(delayRestoredPetition ? [[latestPetition.id], [oldPetition.id]] : []),
        ...Array.from({ length: attempt }, () => [expectedLatestPetition.id])],
      "Retries must read the current link, never reuse a previous or failed petition link");
    assert.deepEqual(session, restoredSnapshot);
    assert.deepEqual(otherSession, otherSnapshot);
    assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments),
      failRestoredPetition ? [["Failed to convert chat session to petition:", lookupError]] : []);
    checkNoWrites();
  }
  if (changeLinkAfterFailure) {
    const sessionCallsBefore = getChatSession.mock.calls.map((call) => call.arguments);
    const petitionCallsBefore = getPetition.mock.calls.map((call) => call.arguments);
    assert.deepEqual(await convert(otherSession.id), success(oldPetition));
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      [...sessionCallsBefore, [otherSession.id]]);
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
      [...petitionCallsBefore, [oldPetition.id]]);
    assert.deepEqual(session, restoredSnapshot);
    assert.deepEqual(otherSession, otherSnapshot);
    assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments),
      [["Failed to convert chat session to petition:", lookupError]]);
    checkNoWrites();
  }
});
}
}

for (const initiallyMissingNewPetition of [true]) {
test(`two delayed missing-session responses release locks before restoration with a new converted petition ID${initiallyMissingNewPetition ? " that is missing until retry" : ""}`, {
  timeout: 10_000,
}, async (t) => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const oldPetition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
    id: "previous-linked-petition", petitionNumber: "TEST-PREVIOUS-LINK",
    name: "이전 고객", contact: "010-0000-0001",
    title: "이전 문의", content: "이전 연결의 문의 내용",
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  };
  const latestPetition = {
    ...oldPetition, id: "new-linked-petition", petitionNumber: "TEST-NEW-LINK",
    name: "복원 고객", contact: "010-0000-0002",
    title: "최신 문의", content: "새 연결에 저장된 최신 문의 내용",
    updatedAt: new Date("2026-01-02T00:00:00Z"),
  };
  const originalSession: ChatSession = {
    id: "restored-with-new-link", petitionId: null, userId: null, userName: oldPetition.name,
    status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
    metadata: { convertedPetitionId: oldPetition.id, tags: ["원래 태그"] },
  };
  let session: ChatSession | undefined = structuredClone(originalSession);
  // Keep the old record available: a stale-ID lookup must not masquerade as a missing record.
  const petitionsById = new Map((initiallyMissingNewPetition ? [oldPetition] : [oldPetition, latestPetition])
    .map((petition) => [petition.id, petition]));
  const originalPetitions = structuredClone([...petitionsById.entries()]);
  const gates = [0, 1].map(() => ({ entered: deferred(), release: deferred() }));
  let pendingGate: typeof gates[number] | undefined;
  t.after(() => { for (const gate of gates) gate.release.resolve(); });
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => {
    const gate = pendingGate;
    if (gate) {
      pendingGate = undefined;
      gate.entered.resolve();
      await gate.release.promise;
      return undefined;
    }
    return session;
  });
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
  const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
  const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const convert = async () => {
    const response = await fetch(`${baseUrl}/sessions/${originalSession.id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "덮어쓰면 안 되는 고객", contact: "010-9999-9999" }),
      signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, body: await response.json() };
  };
  const success = (petition: typeof oldPetition) => ({
    status: 200,
    body: {
      success: true, petition: JSON.parse(JSON.stringify(petition)),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  });
  const checkNoWrites = (expectedPetitions = originalPetitions) => {
    assert.equal(getChatMessagesBySession.mock.callCount(), 0);
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual([...petitionsById.entries()], expectedPetitions);
  };
  // Establish the previous link before the session disappears.
  assert.deepEqual(await convert(), success(oldPetition));
  session = undefined;
  for (const [index, gate] of gates.entries()) {
    pendingGate = gate;
    let responded = false;
    const pending = convert().then((result) => { responded = true; return result; });
    void pending.catch(() => {});
    await gate.entered.promise;
    assert.deepEqual(await convert(), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assert.equal(responded, false, "Each missing lookup must stay pending until its own release");
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      Array.from({ length: index + 2 }, () => [originalSession.id]));
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), [[oldPetition.id]]);
    gate.release.resolve();
    assert.deepEqual(await pending, { status: 404, body: { error: "Chat session not found" } });
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), [[oldPetition.id]]);
    checkNoWrites();
  }
  session = {
    ...structuredClone(originalSession),
    metadata: { ...originalSession.metadata, convertedPetitionId: latestPetition.id },
  };
  const restoredSnapshot = structuredClone(session);
  if (initiallyMissingNewPetition) {
    assert.deepEqual(await convert(), {
      status: 409, body: { error: "Converted petition not found" },
    });
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      Array.from({ length: 4 }, () => [originalSession.id]));
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
      [[oldPetition.id], [latestPetition.id]],
      "A missing new link must not fall back to the still-existing previous petition");
    assert.deepEqual(session, restoredSnapshot);
    checkNoWrites();
    petitionsById.set(latestPetition.id, latestPetition);
  }
  const retryPetitions = structuredClone([...petitionsById.entries()]);
  const missingLookups = initiallyMissingNewPetition ? 1 : 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    assert.deepEqual(await convert(), success(latestPetition));
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      Array.from({ length: 3 + missingLookups + attempt }, () => [originalSession.id]));
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
      [[oldPetition.id], ...Array.from({ length: missingLookups + attempt }, () => [latestPetition.id])],
      "Restored requests must read only the new link, never the previous petition");
    assert.deepEqual(session, restoredSnapshot);
    checkNoWrites(retryPetitions);
  }
});
}

for (const rejectionKind of ["Error", "undefined and string"] as const) {
for (const failureOrder of [[0, 1], [1, 0]]) {
  for (const retryOutcome of ["immediate", "delayed success", "delayed missing session", "two delayed missing sessions", "disconnected delayed missing session", "delayed failure"] as const) {
  const delayFirstRetry = retryOutcome !== "immediate";
  const disconnectRetry = retryOutcome === "disconnected delayed missing session";
  const missingRetry = retryOutcome === "delayed missing session" || retryOutcome === "two delayed missing sessions" || disconnectRetry;
  test(`both disconnected restored NFC/NFD session lookups release only their own lock with ${rejectionKind} rejections in failure order ${failureOrder.join(",")} (${retryOutcome})`, {
    timeout: 10_000,
  }, async (t) => {
    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[0]);
    assert.equal(ids[1].normalize("NFD"), ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.equal(ids[0].normalize(form), ids[1].normalize(form));
    }
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-DUAL-DISCONNECT-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `dual-disconnect-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    const gates = sessions.map((session, index) => {
      let reject!: (error: unknown) => void;
      const promise = new Promise<never>((_resolve, fail) => { reject = fail; });
      // Cleanup can reject a gate even if setup failed before storage awaited it.
      void promise.catch(() => {});
      return {
        promise, reject, armed: false, entered: deferred(), serverClosed: deferred(),
        responseAttempted: deferred(),
        error: rejectionKind === "Error"
          ? new Error(`Session lookup failed: ${session.id}`)
          : index === 0 ? undefined : `Session lookup failed: ${session.id}`,
      };
    });
    const retryEntered = deferred();
    let resolveRetry!: () => void;
    let rejectRetry!: (error: unknown) => void;
    const retryPromise = new Promise<void>((resolve, reject) => {
      resolveRetry = resolve;
      rejectRetry = reject;
    });
    void retryPromise.catch(() => {});
    const retryError = new Error("Delayed first session retry failed");
    const retryEvents: string[] = [];
    const nextRetryEntered = deferred();
    let releaseNextRetry!: (value: undefined) => void;
    const nextRetryGate = new Promise<undefined>((resolve) => { releaseNextRetry = resolve; });
    let nextRetryArmed = false;
    let nextRetryReturned = false;
    const retryServerClosed = deferred();
    const retryResponseAttempted = deferred();
    let retryArmed = false;
    let retryReturned = false;
    const consoleError = t.mock.method(console, "error", () => {});
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
      const gate = gates[sessions.findIndex((session) => session.id === id)];
      if (gate?.armed) {
        gate.armed = false;
        gate.entered.resolve();
        return await gate.promise;
      }
      if (retryArmed && id === sessions[failureOrder[0]].id) {
        retryArmed = false;
        retryEvents.push("first retry entered");
        retryEntered.resolve();
        try {
          await retryPromise;
        } catch (error) {
          retryEvents.push("first retry rejected");
          throw error;
        }
        retryReturned = true;
        if (missingRetry) return undefined;
      }
      if (nextRetryArmed && id === sessions[failureOrder[0]].id) {
        nextRetryArmed = false;
        nextRetryEntered.resolve();
        const result = await nextRetryGate;
        nextRetryReturned = true;
        return result;
      }
      return sessionsById.get(id);
    });
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.isAuthenticated = () => true;
      req.user = activeAgent("admin-id");
      if (req.headers["x-test-retry-disconnect"] === "true") {
        observeDisconnectedResponse(res, retryServerClosed, retryResponseAttempted, (body) => {
          assert.equal(res.destroyed, true, "The missing-session response must follow server-side close");
          assert.equal(res.statusCode, 404);
          assert.deepEqual(body, { error: "Chat session not found" });
        });
      }
      const index = req.headers["x-test-disconnect"];
      if (typeof index === "string") {
        const gate = gates[Number(index)];
        observeDisconnectedResponse(res, gate.serverClosed, gate.responseAttempted, (body) => {
          assert.equal(res.destroyed, true);
          assert.equal(res.statusCode, 500);
          assert.deepEqual(body, { error: "Failed to convert chat session to petition" });
        });
      }
      next();
    });
    app.use("/api/aicc", createAiccRouter(createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    })));
    const server = app.listen(0);
    teardownDisconnectServer(t, server, () => {
      resolveRetry();
      releaseNextRetry(undefined);
      for (const gate of gates) gate.reject(gate.error);
    });
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const url = (index: number) =>
      `http://127.0.0.1:${address.port}/api/aicc/sessions/${sessions[index].id}/convert-to-petition`;
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];
    const expectedErrors: unknown[][] = [];
    let expectedPetitions = structuredClone([...petitionsById.entries()]);
    const checkState = () => {
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), expectedErrors);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions, originalSessions);
      assert.deepEqual([...sessionsById.values()], originalSessions);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual([...petitionsById.entries()], expectedPetitions);
    };
    const convert = async (
      index: number, outcome: "missing" | "locked" | "success" | "missing session" | "failure", sessionAlreadyCounted = false,
    ) => {
      const response = await fetch(url(index), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, outcome === "success" ? 200 : outcome === "failure" ? 500 : outcome === "missing session" ? 404 : 409);
      assert.deepEqual(await response.json(), outcome === "success" ? {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      } : { error: outcome === "failure" ? "Failed to convert chat session to petition"
        : outcome === "missing session" ? "Chat session not found" : outcome === "missing"
        ? "Converted petition not found" : "Chat session conversion already in progress" });
      if (outcome !== "locked") {
        if (!sessionAlreadyCounted) expectedSessionLookups.push([sessions[index].id]);
        if (outcome !== "missing session" && outcome !== "failure") expectedPetitionLookups.push([ids[index]]);
      }
      checkState();
    };
    for (const id of ids) assert.equal(petitionsById.delete(id), true);
    expectedPetitions = [];
    for (const index of [0, 1]) await convert(index, "missing");
    for (const petition of originalPetitions) petitionsById.set(petition.id, structuredClone(petition));
    expectedPetitions = structuredClone([...petitionsById.entries()]);

    const clients = [];
    for (const index of [0, 1]) {
      gates[index].armed = true;
      const client = disconnectablePost(t, url(index), { "x-test-disconnect": String(index) });
      client.client.end("{}");
      await gates[index].entered.promise;
      expectedSessionLookups.push([sessions[index].id]);
      clients.push(client);
    }
    await Promise.all(clients.map((client, index) => client.disconnect(gates[index].serverClosed.promise)));
    checkState();
    for (const index of [0, 1]) await convert(index, "locked");
    const [first, second] = failureOrder;
    let pendingRetry: Promise<void> | undefined;
    let retryResponded = false;
    for (const index of failureOrder) {
      gates[index].reject(gates[index].error);
      await gates[index].responseAttempted.promise;
      expectedErrors.push(["Failed to convert chat session to petition:", gates[index].error]);
      // Exact call history proves rejected session reads never reach getPetition.
      checkState();
      if (index === first) {
        await convert(second, "locked");
        if (delayFirstRetry) {
          retryArmed = true;
          if (disconnectRetry) {
            const client = disconnectablePost(t, url(first),
              { "x-test-retry-disconnect": "true" }, () => { retryResponded = true; });
            client.client.end("{}");
            await retryEntered.promise;
            await client.disconnect(retryServerClosed.promise);
          } else {
            pendingRetry = convert(first, missingRetry ? "missing session" : retryOutcome === "delayed failure" ? "failure" : "success", true)
              .then(() => {
                retryEvents.push("first retry responded");
                retryResponded = true;
              });
            void pendingRetry.catch(() => {});
          }
          await retryEntered.promise;
          expectedSessionLookups.push([sessions[first].id]);
          checkState();
          await convert(first, "locked");
          assert.equal(retryReturned, false);
          assert.equal(retryResponded, false);
        } else {
          await convert(first, "success");
        }
        await convert(second, "locked");
      }
    }
    if (delayFirstRetry) {
      // The second original request's finally must not clear the first retry's lock.
      await convert(first, "locked");
      await convert(second, "success");
      retryEvents.push("second retry succeeded");
      await convert(first, "locked");
      assert.equal(retryReturned, false, "The first retry must still be waiting on its separate gate");
      assert.equal(retryResponded, false, "Recovery of the second session must not complete the first retry");
      checkState();
      const petitionLookupsBeforeRelease = getPetition.mock.callCount();
      if (retryOutcome === "delayed failure") {
        assert.deepEqual(retryEvents, ["first retry entered", "second retry succeeded"]);
        expectedErrors.push(["Failed to convert chat session to petition:", retryError]);
        rejectRetry(retryError);
      } else {
        resolveRetry();
      }
      if (disconnectRetry) await retryResponseAttempted.promise;
      else await pendingRetry;
      assert.equal(retryReturned, retryOutcome !== "delayed failure");
      assert.equal(retryResponded, !disconnectRetry);
      if (missingRetry) {
        assert.equal(getPetition.mock.callCount(), petitionLookupsBeforeRelease,
          "A missing session must return 404 without reading either petition");
      }
      checkState();
      if (retryOutcome === "delayed failure") {
        assert.equal(consoleError.mock.callCount(), 3, "Only one additional error is logged for the retry");
        await convert(second, "success");
        retryEvents.push("second remained recovered after rejection");
        await convert(first, "success");
        retryEvents.push("first next retry succeeded");
        await convert(second, "success");
        retryEvents.push("second remained recovered after first recovery");
        assert.deepEqual(retryEvents, [
          "first retry entered", "second retry succeeded", "first retry rejected",
          "first retry responded", "second remained recovered after rejection",
          "first next retry succeeded", "second remained recovered after first recovery",
        ]);
      }
    }
    if (retryOutcome === "two delayed missing sessions") {
      // Unlike the single-404 case, the next request must acquire and hold a new lock.
      nextRetryArmed = true;
      let nextRetryResponded = false;
      const pendingNextRetry = convert(first, "missing session", true)
        .then(() => { nextRetryResponded = true; });
      void pendingNextRetry.catch(() => {});
      await nextRetryEntered.promise;
      expectedSessionLookups.push([sessions[first].id]);
      checkState();
      await convert(first, "locked");
      await convert(second, "success");
      await convert(first, "locked");
      assert.equal(nextRetryReturned, false, "The new lookup must wait on its own gate");
      assert.equal(nextRetryResponded, false, "Other-session recovery must not complete the new retry");
      checkState();
      const petitionLookupsBeforeRelease = getPetition.mock.callCount();
      releaseNextRetry(undefined);
      await pendingNextRetry;
      assert.equal(nextRetryReturned, true);
      assert.equal(nextRetryResponded, true);
      assert.equal(getPetition.mock.callCount(), petitionLookupsBeforeRelease,
        "The second missing-session response must not read either petition");
      checkState();
    }
    // A subsequent first-session success proves even the missing-session return
    // released its lock; the second session must remain independently usable.
    for (const index of [second, first, second]) await convert(index, "success");
  });
  }
}
}

for (const failedIndex of [0, 1]) {
  for (const disconnectAfterMissing of [false, true]) {
  for (const rejectionKind of (disconnectAfterMissing ? ["Error"] : ["Error", "undefined", "string"])) {
  test(`two delayed missing sessions followed by a delayed lookup exception (${rejectionKind}) release the ${failedIndex === 0 ? "NFC" : "NFD"} session lock${disconnectAfterMissing ? " after server-side close during the third lookup" : ""}`, {
    timeout: 10_000,
  }, async (t) => {
    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[1].normalize("NFC"));
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-MISSING-THEN-ERROR-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `missing-then-error-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact },
    }));
    const originalSessions = structuredClone(sessions);
    const originalPetitions = structuredClone(petitions);
    const lookupError = rejectionKind === "undefined" ? undefined
      : rejectionKind === "string" ? "Session lookup failed after two delayed missing sessions"
      : new Error("Session lookup failed after two delayed missing sessions");
    const events: string[] = [];
    const gates = [0, 1, 2].map(() => ({
      entered: deferred(), release: deferred(), returned: false,
    }));
    t.after(() => { for (const gate of gates) gate.release.resolve(); });
    let attempt = 0;
    const consoleError = t.mock.method(console, "error", () => {});
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
      if (id === sessions[failedIndex].id && attempt < gates.length) {
        const current = attempt++;
        const gate = gates[current];
        gate.entered.resolve();
        await gate.release.promise;
        gate.returned = true;
        if (current === 2) {
          if (disconnectAfterMissing) events.push("lookup rejected");
          throw lookupError;
        }
        return undefined;
      }
      return sessions.find((session) => session.id === id);
    });
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) =>
      petitions.find((petition) => petition.id === id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const serverClosed = deferred();
    const responseAttempted = deferred();
    const storage = createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    });
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.isAuthenticated = () => true;
      req.user = activeAgent("admin-id");
      if (req.headers["x-test-disconnect"] === "true") {
        observeDisconnectedResponse(res, serverClosed, responseAttempted, (body) => {
          assert.equal(res.destroyed, true);
          assert.equal(res.statusCode, 500);
          assert.deepEqual(body, { error: "Failed to convert chat session to petition" });
          events.push("error response");
        }, () => events.push("server close"));
      }
      next();
    });
    app.use("/api/aicc", createAiccRouter(storage));
    const server = app.listen(0);
    teardownDisconnectServer(t, server);
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}/api/aicc`;
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];
    const expectedErrors: unknown[][] = [];
    const checkState = () => {
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), expectedErrors);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions, originalSessions);
      assert.deepEqual(petitions, originalPetitions);
    };
    const convert = async (index: number, status: number) => {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), status === 200 ? {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      } : { error: status === 404 ? "Chat session not found" : status === 409
        ? "Chat session conversion already in progress" : "Failed to convert chat session to petition" });
    };
    const succeed = async (index: number) => {
      await convert(index, 200);
      expectedSessionLookups.push([sessions[index].id]);
      expectedPetitionLookups.push([ids[index]]);
      checkState();
    };
    const other = 1 - failedIndex;
    for (const [index, gate] of gates.entries()) {
      let responded = false;
      const disconnect = disconnectAfterMissing && index === 2;
      let pending: Promise<void>;
      if (disconnect) {
        const client = disconnectablePost(t,
          `${baseUrl}/sessions/${sessions[failedIndex].id}/convert-to-petition`,
          { "x-test-disconnect": "true" }, () => { responded = true; });
        client.client.end("{}");
        await gate.entered.promise;
        await client.disconnect(serverClosed.promise);
        assert.deepEqual(events, ["server close"]);
        pending = responseAttempted.promise;
      } else {
        pending = convert(failedIndex, index === 2 ? 500 : 404)
          .then(() => { responded = true; });
      }
      void pending.catch(() => {});
      await gate.entered.promise;
      expectedSessionLookups.push([sessions[failedIndex].id]);
      checkState();
      await convert(failedIndex, 409);
      checkState();
      await succeed(other);
      await convert(failedIndex, 409);
      assert.equal(gate.returned, false);
      assert.equal(responded, false);
      assert.equal(attempt, index + 1, "Duplicates must not start another storage lookup");
      checkState();
      gate.release.resolve();
      await pending;
      assert.equal(gate.returned, true);
      assert.equal(responded, !disconnect);
      if (disconnect) assert.deepEqual(events, ["server close", "lookup rejected", "error response"]);
      if (index === 2) expectedErrors.push(["Failed to convert chat session to petition:", lookupError]);
      checkState();
      await succeed(other);
    }
    // The fourth lookup must acquire the same lock and read the original raw ID.
    await succeed(failedIndex);
    if (disconnectAfterMissing) {
      events.push("same session retry succeeded");
      assert.deepEqual(events, [
        "server close", "lookup rejected", "error response", "same session retry succeeded",
      ]);
    }
    await succeed(other);
  });
  }
  }
}

for (const deletedIndex of [0, 1]) {
  for (const deleteAgainAfterFailure of [false, true]) {
  test(`restored ${deletedIndex === 0 ? "NFC" : "NFD"} petition survives a one-time session lookup failure and retries with the raw ID after disconnecting during the pending lookup${deleteAgainAfterFailure ? " even when deleted again before retry" : ""}`, {
    timeout: 10_000,
  }, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[0]);
    assert.equal(ids[1].normalize("NFD"), ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.equal(ids[0].normalize(form), ids[1].normalize(form));
    }
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-RESTORED-SESSION-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `restored-session-lookup-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    assert.equal(petitionsById.delete(ids[deletedIndex]), true);
    let expectedPetitions = structuredClone([...petitionsById.entries()]);
    const lookupError = new Error("Restored session lookup temporarily unavailable");
    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const lookupEntered = deferred();
    const releaseFailure = deferred();
    const serverClosed = deferred();
    const errorResponseAttempted = deferred();
    let failNextSessionLookup = false;
    const consoleError = t.mock.method(console, "error", () => {});
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
      if (failNextSessionLookup && id === sessions[deletedIndex].id) {
        failNextSessionLookup = false;
        lookupEntered.resolve();
        await releaseFailure.promise;
        throw lookupError;
      }
      return sessionsById.get(id);
    });
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const storage = createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    });
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.isAuthenticated = () => true;
      req.user = activeAgent("admin-id");
      if (req.headers["x-test-disconnect"] === "true") {
        observeDisconnectedResponse(res, serverClosed, errorResponseAttempted, (body) => {
          assert.equal(res.destroyed, true, "Failure response is attempted only after disconnection");
          assert.equal(res.statusCode, 500);
          assert.deepEqual(body, { error: "Failed to convert chat session to petition" });
        });
      }
      next();
    });
    app.use("/api/aicc", createAiccRouter(storage));
    const server = app.listen(0);
    teardownDisconnectServer(t, server, () => {
      releaseFailure.resolve();
    });
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}/api/aicc`;
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];
    const requestAndCheck = async (index: number, status: number, errorCount: number) => {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }),
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), status === 200 ? {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      } : { error: status === 409 ? "Converted petition not found" : "Failed to convert chat session to petition" });
      expectedSessionLookups.push([originalSessions[index].id]);
      // A session read failure must stop before any petition lookup.
      if (status !== 500) expectedPetitionLookups.push([ids[index]]);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), errorCount === 0 ? [] : [
        ["Failed to convert chat session to petition:", lookupError],
      ]);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions, originalSessions);
      assert.deepEqual([...sessionsById.values()], originalSessions);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual([...petitionsById.entries()], expectedPetitions);
    };

    await requestAndCheck(deletedIndex, 409, 0);
    await requestAndCheck(1 - deletedIndex, 200, 0);
    const restoredPetition = structuredClone(originalPetitions[deletedIndex]);
    const restoredSnapshot = structuredClone(restoredPetition);
    petitionsById.set(ids[deletedIndex], restoredPetition);
    expectedPetitions = structuredClone([...petitionsById.entries()]);
    failNextSessionLookup = true;
    {
      const url = `${baseUrl}/sessions/${sessions[deletedIndex].id}/convert-to-petition`;
      const first = disconnectablePost(t, url, { "x-test-disconnect": "true" });
      first.client.end(JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }));
      await lookupEntered.promise;
      expectedSessionLookups.push([sessions[deletedIndex].id]);
      await first.disconnect(serverClosed.promise);

      const duplicate = await fetch(url, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(duplicate.status, 409, "Disconnect must not release a pending conversion lock");
      assert.deepEqual(await duplicate.json(), { error: "Chat session conversion already in progress" });
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      // The canonically equivalent ID must remain usable while the failed lookup is pending.
      await requestAndCheck(1 - deletedIndex, 200, 0);
      const petitionCallsBeforeFailure = getPetition.mock.callCount();
      releaseFailure.resolve();
      await errorResponseAttempted.promise;
      assert.equal(getPetition.mock.callCount(), petitionCallsBeforeFailure);
      assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), [
        ["Failed to convert chat session to petition:", lookupError],
      ]);
    }
    assert.equal(failNextSessionLookup, false);
    if (deleteAgainAfterFailure) {
      // Wait for the disconnected handler's error response before deleting again:
      // the retry must read current storage rather than a cached petition or a stale lock.
      assert.equal(petitionsById.delete(ids[deletedIndex]), true);
      expectedPetitions = structuredClone([...petitionsById.entries()]);
      await requestAndCheck(deletedIndex, 409, 1);
      await requestAndCheck(1 - deletedIndex, 200, 1);
      assert.deepEqual(restoredPetition, restoredSnapshot);

      petitionsById.set(ids[deletedIndex], restoredPetition);
      expectedPetitions = structuredClone([...petitionsById.entries()]);
    }
    await requestAndCheck(1 - deletedIndex, 200, 1);
    await requestAndCheck(deletedIndex, 200, 1);
    assert.deepEqual(restoredPetition, restoredSnapshot);
  });
  }
}

for (const deletedIndex of [0, 1]) {
  for (const missingSession of [false, true]) {
  test(`restored ${deletedIndex === 0 ? "NFC" : "NFD"} petition survives a one-time ${missingSession ? "missing session" : "session lookup failure"} and retries with the raw ID`, {
    timeout: 10_000,
  }, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[0]);
    assert.equal(ids[1].normalize("NFD"), ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.equal(ids[0].normalize(form), ids[1].normalize(form));
    }
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-RESTORED-SESSION-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `restored-session-lookup-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    assert.equal(petitionsById.delete(ids[deletedIndex]), true);
    let expectedPetitions = structuredClone([...petitionsById.entries()]);
    const lookupError = new Error("Restored session lookup temporarily unavailable");
    let failNextSessionLookup = false;
    const consoleError = t.mock.method(console, "error", () => {});
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
      if (failNextSessionLookup && id === sessions[deletedIndex].id) {
        failNextSessionLookup = false;
        if (missingSession) return undefined;
        throw lookupError;
      }
      return sessionsById.get(id);
    });
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];
    const requestAndCheck = async (index: number, status: number, errorCount: number) => {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }),
      });
      assert.equal(response.status, status);
      assert.deepEqual(await response.json(), status === 200 ? {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      } : { error: status === 409 ? "Converted petition not found"
        : status === 404 ? "Chat session not found" : "Failed to convert chat session to petition" });
      expectedSessionLookups.push([originalSessions[index].id]);
      // Both absent sessions and failed session reads must stop before petition lookup.
      if (status !== 500 && status !== 404) expectedPetitionLookups.push([ids[index]]);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), errorCount === 0 ? [] : [
        ["Failed to convert chat session to petition:", lookupError],
      ]);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions, originalSessions);
      assert.deepEqual([...sessionsById.values()], originalSessions);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual([...petitionsById.entries()], expectedPetitions);
    };

    await requestAndCheck(deletedIndex, 409, 0);
    await requestAndCheck(1 - deletedIndex, 200, 0);
    const restoredPetition = structuredClone(originalPetitions[deletedIndex]);
    const restoredSnapshot = structuredClone(restoredPetition);
    petitionsById.set(ids[deletedIndex], restoredPetition);
    expectedPetitions = structuredClone([...petitionsById.entries()]);
    failNextSessionLookup = true;
    const errorCount = missingSession ? 0 : 1;
    await requestAndCheck(deletedIndex, missingSession ? 404 : 500, errorCount);
    assert.equal(failNextSessionLookup, false);
    await requestAndCheck(1 - deletedIndex, 200, errorCount);
    await requestAndCheck(deletedIndex, 200, errorCount);
    assert.deepEqual(restoredPetition, restoredSnapshot);
  });
  }
}

for (const deletedIndex of [0, 1]) {
  test(`restored ${deletedIndex === 0 ? "NFC" : "NFD"} petition returns 409 again after re-deletion without affecting its canonical equivalent`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[0]);
    assert.equal(ids[1].normalize("NFD"), ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.equal(ids[0].normalize(form), ids[1].normalize(form));
    }
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-REDELETED-UNICODE-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `redeleted-unicode-session-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];
    const restoredPetition = structuredClone(originalPetitions[deletedIndex]);

    for (const phase of ["deleted", "restored", "redeleted"] as const) {
      const restored = phase === "restored";
      if (restored) {
        petitionsById.set(ids[deletedIndex], restoredPetition);
        assert.equal(petitionsById.get(ids[deletedIndex]), restoredPetition);
      } else {
        assert.equal(petitionsById.delete(ids[deletedIndex]), true);
      }
      assert.equal(petitionsById.size, restored ? 2 : 1);
      assert.equal(petitionsById.has(ids[deletedIndex]), restored);
      for (let attempt = 1; attempt <= 3; attempt++) {
        for (const index of attempt % 2 ? [deletedIndex, 1 - deletedIndex] : [1 - deletedIndex, deletedIndex]) {
          const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
          });
          const missing = index === deletedIndex && !restored;
          assert.equal(response.status, missing ? 409 : 200, `${phase}: petition ${index}, attempt ${attempt}`);
          assert.deepEqual(await response.json(), missing
            ? { error: "Converted petition not found" }
            : {
              success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
              message: "채팅 세션이 민원으로 전환되었습니다.",
            });
          expectedSessionLookups.push([originalSessions[index].id]);
          expectedPetitionLookups.push([ids[index]]);
          assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
          assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
          assert.equal(getChatMessagesBySession.mock.callCount(), 0);
          assert.equal(createPetition.mock.callCount(), 0);
          assert.equal(updateChatSession.mock.callCount(), 0);
          assert.deepEqual(sessions, originalSessions);
          assert.deepEqual(petitions, originalPetitions);
          assert.deepEqual(restoredPetition, originalPetitions[deletedIndex]);
          assert.deepEqual([...petitionsById.entries()], restored
            ? [1 - deletedIndex, deletedIndex].map((i) => [ids[i], originalPetitions[i]])
            : [[ids[1 - deletedIndex], originalPetitions[1 - deletedIndex]]]);
        }
      }
    }
  });

}

for (const { deletedIndex, deleteAgainAfterFailure } of [0, 1].flatMap((deletedIndex) =>
  [false, true].map((deleteAgainAfterFailure) => ({ deletedIndex, deleteAgainAfterFailure })))) {
  test(`repeated conversions reject deleted ${deletedIndex === 0 ? "NFC" : "NFD"} ID, block duplicates during restored lookup, and retry after failure without blocking its canonical equivalent${deleteAgainAfterFailure ? " even when deleted again before retry" : ""}`, {
    timeout: 10_000,
  }, async (t) => {
    let lookupEntered!: () => void;
    const entered = new Promise<void>((resolve) => { lookupEntered = resolve; });
    let releaseLookup!: () => void;
    let rejectLookup!: (error: Error) => void;
    const lookupGate = new Promise<void>((resolve, reject) => {
      releaseLookup = resolve;
      rejectLookup = reject;
    });
    const controller = new AbortController();
    t.after(() => {
      releaseLookup();
      controller.abort();
    });
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const ids = ["petition-\uAC00", "petition-\u1100\u1161"];
    assert.notEqual(ids[0], ids[1]);
    assert.equal(ids[0].normalize("NFC"), ids[0]);
    assert.equal(ids[1].normalize("NFD"), ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.equal(ids[0].normalize(form), ids[1].normalize(form));
    }
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-DELETED-UNICODE-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `deleted-unicode-session-${index}`, petitionId: null, userId: null, userName: petition.name,
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    assert.equal(petitionsById.delete(ids[deletedIndex]), true);
    assert.equal(petitionsById.size, 1);
    assert.equal(petitionsById.has(ids[deletedIndex]), false);
    assert.equal(petitionsById.has(ids[1 - deletedIndex]), true);
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
    let failRestoredLookup = false;
    const lookupError = new Error("Restored petition lookup failed once");
    const consoleError = t.mock.method(console, "error", () => {});
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
      if (failRestoredLookup && id === ids[deletedIndex]) {
        failRestoredLookup = false;
        lookupEntered();
        await lookupGate;
      }
      return petitionsById.get(id);
    });
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const expectedSessionLookups: string[][] = [];
    const expectedPetitionLookups: string[][] = [];

    for (let attempt = 1; attempt <= 3; attempt++) {
      for (const index of attempt % 2 ? [deletedIndex, 1 - deletedIndex] : [1 - deletedIndex, deletedIndex]) {
        const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
        });
        assert.equal(response.status, index === deletedIndex ? 409 : 200);
        assert.deepEqual(await response.json(), index === deletedIndex
          ? { error: "Converted petition not found" }
          : {
            success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
            message: "채팅 세션이 민원으로 전환되었습니다.",
          });
        expectedSessionLookups.push([originalSessions[index].id]);
        expectedPetitionLookups.push([ids[index]]);
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
        assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(sessions, originalSessions);
        assert.deepEqual(petitions, originalPetitions);
        assert.deepEqual([...petitionsById.values()], [originalPetitions[1 - deletedIndex]]);
      }
    }

    const restoredPetition = structuredClone(originalPetitions[deletedIndex]);
    petitionsById.set(ids[deletedIndex], restoredPetition);
    const restoredSnapshot = structuredClone(restoredPetition);
    assert.equal(petitionsById.size, 2);
    assert.equal(petitionsById.get(ids[deletedIndex]), restoredPetition);

    failRestoredLookup = true;
    let restoredResponded = false;
    const pendingResponse = fetch(`${baseUrl}/sessions/${sessions[deletedIndex].id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }),
    }).then(async (response) => {
      const body = await response.json();
      restoredResponded = true;
      return { status: response.status, body };
    });
    void pendingResponse.catch(() => {});
    await entered;
    expectedSessionLookups.push([originalSessions[deletedIndex].id]);
    expectedPetitionLookups.push([ids[deletedIndex]]);

    const assertUnchanged = () => {
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual([...sessionsById.values()], originalSessions);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual([...petitionsById.entries()], [
        [ids[1 - deletedIndex], originalPetitions[1 - deletedIndex]],
        [ids[deletedIndex], restoredSnapshot],
      ]);
    };
    const assertDuplicateBlocked = async () => {
      const response = await fetch(`${baseUrl}/sessions/${sessions[deletedIndex].id}/convert-to-petition`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "중복 변경 요청 고객", contact: "010-9999-9999" }),
      });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), {
        error: "Chat session conversion already in progress",
      });
      assert.equal(restoredResponded, false);
      assert.equal(consoleError.mock.callCount(), 0);
      assertUnchanged();
    };
    await assertDuplicateBlocked();

    // The other raw ID must finish while the restored lookup is still pending.
    const otherResponse = await fetch(`${baseUrl}/sessions/${sessions[1 - deletedIndex].id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }),
    });
    assert.equal(otherResponse.status, 200);
    assert.deepEqual(await otherResponse.json(), {
      success: true, petition: JSON.parse(JSON.stringify(originalPetitions[1 - deletedIndex])),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    });
    expectedSessionLookups.push([originalSessions[1 - deletedIndex].id]);
    expectedPetitionLookups.push([ids[1 - deletedIndex]]);
    assert.equal(restoredResponded, false);
    assert.equal(consoleError.mock.callCount(), 0);
    assertUnchanged();
    // A rejected duplicate must not release the original request's lock.
    await assertDuplicateBlocked();
    rejectLookup(lookupError);
    assert.deepEqual(await pendingResponse, {
      status: 500, body: { error: "Failed to convert chat session to petition" },
    });
    assert.equal(restoredResponded, true);
    assertUnchanged();

    if (deleteAgainAfterFailure) {
      // Neither the previous object nor its canonical equivalent may replace
      // the raw ID after it disappears between the failed lookup and retry.
      assert.equal(petitionsById.delete(ids[deletedIndex]), true);
      assert.equal(petitionsById.size, 1);
    }

    // Retrying the restored ID must reach storage, not a stale conversion lock.
    for (const index of [1 - deletedIndex, deletedIndex]) {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }),
      });
      const isMissing = deleteAgainAfterFailure && index === deletedIndex;
      assert.equal(response.status, isMissing ? 409 : 200);
      assert.deepEqual(await response.json(), isMissing
        ? { error: "Converted petition not found" }
        : {
          success: true,
          petition: JSON.parse(JSON.stringify(index === deletedIndex
            ? restoredSnapshot : originalPetitions[index])),
          message: "채팅 세션이 민원으로 전환되었습니다.",
        });
      expectedSessionLookups.push([originalSessions[index].id]);
      expectedPetitionLookups.push([ids[index]]);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual([...sessionsById.values()], originalSessions);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual([...petitionsById.entries()], [
        [ids[1 - deletedIndex], originalPetitions[1 - deletedIndex]],
        ...(deleteAgainAfterFailure ? [] : [[ids[deletedIndex], restoredSnapshot]]),
      ]);
    }
    assert.equal(failRestoredLookup, false);
    assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), [
      ["Failed to convert chat session to petition:", lookupError],
    ]);

    if (deleteAgainAfterFailure) {
      assert.equal(petitionsById.has(ids[deletedIndex]), false);
      petitionsById.set(ids[deletedIndex], restoredPetition);
    }

    for (let attempt = 1; attempt <= 3; attempt++) {
      for (const index of attempt % 2 ? [deletedIndex, 1 - deletedIndex] : [1 - deletedIndex, deletedIndex]) {
        const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "복원 후 변경 요청 고객", contact: "010-9999-9999" }),
        });
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
          success: true,
          petition: JSON.parse(JSON.stringify(index === deletedIndex
            ? restoredSnapshot : originalPetitions[index])),
          message: "채팅 세션이 민원으로 전환되었습니다.",
        });
        expectedSessionLookups.push([originalSessions[index].id]);
        expectedPetitionLookups.push([ids[index]]);
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
        assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual([...sessionsById.values()], originalSessions);
        assert.deepEqual(petitions, originalPetitions);
        assert.deepEqual(restoredPetition, restoredSnapshot);
        assert.deepEqual([...petitionsById.entries()], [
          [ids[1 - deletedIndex], originalPetitions[1 - deletedIndex]],
          [ids[deletedIndex], restoredSnapshot],
        ]);
      }
    }
  });
}

test("repeated conversions keep compatibility-equivalent fullwidth and ASCII petition IDs separate", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const ids = ["petition-ABC", "petition-\uFF21\uFF22\uFF23"];
  assert.notEqual(ids[0], ids[1], "The raw IDs must be distinct");
  for (const form of ["NFC", "NFD"] as const) {
    assert.notEqual(ids[0].normalize(form), ids[1].normalize(form),
      `${form} must not make this compatibility-only fixture equivalent`);
  }
  for (const form of ["NFKC", "NFKD"] as const) {
    assert.equal(ids[1].normalize(form), ids[0],
      `${form} normalization must collide with the stored ASCII petition`);
  }
  const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
    id, petitionNumber: `TEST-COMPATIBILITY-${index}`,
    name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
    title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const sessions = petitions.map((petition, index): ChatSession => ({
    id: `compatibility-session-${index}`, petitionId: null, userId: null, userName: petition.name,
    status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
    metadata: {
      convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`],
    },
  }));
  const originalPetitions = structuredClone(petitions);
  const originalSessions = structuredClone(sessions);
  const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  assert.equal(petitionsById.size, 2, "Both raw IDs must coexist in storage");
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => petitionsById.get(id));
  const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
  const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const expectedSessionLookups: string[][] = [];
  const expectedPetitionLookups: string[][] = [];

  for (let attempt = 1; attempt <= 3; attempt++) {
    for (const index of attempt % 2 ? [1, 0] : [0, 1]) {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      }, `Session ${index} must return its raw-ID petition on attempt ${attempt}`);
      expectedSessionLookups.push([originalSessions[index].id]);
      expectedPetitionLookups.push([originalPetitions[index].id]);
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(petitions, originalPetitions);
      assert.deepEqual(sessions, originalSessions);
    }
  }
});

for (const { failFullwidthLookup, completionIndices, duplicateIndex } of [false, true].flatMap(
  (failFullwidthLookup) => [[0, 1], [1, 0]].flatMap((completionIndices) =>
    (failFullwidthLookup ? [undefined] : [undefined, 0, 1]).map((duplicateIndex) => ({
      failFullwidthLookup, completionIndices, duplicateIndex,
    }))),
)) {
  test(`concurrent fullwidth and ASCII petition lookups stay isolated${failFullwidthLookup ? " with fullwidth lookup failure" : ""} in completion order ${completionIndices.join(",")} with duplicate target ${duplicateIndex ?? "none"}`, {
    timeout: 10_000,
  }, async (t) => {
    const deferred = () => {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => { resolve = done; });
      return { promise, resolve };
    };
    const ids = ["petition-ABC", "petition-\uFF21\uFF22\uFF23"];
    assert.notEqual(ids[0], ids[1]);
    for (const form of ["NFC", "NFD"] as const) {
      assert.notEqual(ids[0].normalize(form), ids[1].normalize(form));
    }
    for (const form of ["NFKC", "NFKD"] as const) {
      assert.equal(ids[1].normalize(form), ids[0]);
    }
    const requests = ids.map(() => ({ entered: deferred(), gate: deferred(), responded: false }));
    const lookupError = new Error("Injected concurrent fullwidth petition lookup failure");
    const errorLog = t.mock.method(console, "error", () => {});
    const controller = new AbortController();
    t.after(() => {
      for (const request of requests) request.gate.resolve();
      controller.abort();
    });
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
      id, petitionNumber: `TEST-CONCURRENT-COMPATIBILITY-${index}`,
      name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
      title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = petitions.map((petition, index): ChatSession => ({
      id: `concurrent-compatibility-session-${index}`, petitionId: null, userId: null,
      userName: petition.name, status: "converted_to_petition",
      assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`] },
    }));
    const originalPetitions = structuredClone(petitions);
    const originalSessions = structuredClone(sessions);
    const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
    const sessionsById = new Map(sessions.map((session) => [session.id, session]));
    assert.equal(petitionsById.size, 2);
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
      const index = ids.indexOf(id);
      assert.notEqual(index, -1, `Unexpected raw petition ID: ${id}`);
      requests[index].entered.resolve();
      await requests[index].gate.promise;
      if (failFullwidthLookup && index === 1) throw lookupError;
      return petitionsById.get(id);
    });
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const assertUnchanged = () => {
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
        originalSessions.map((session) => [session.id]));
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), ids.map((id) => [id]));
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions, originalSessions);
      assert.deepEqual([...sessionsById.values()], originalSessions);
      assert.deepEqual([...petitionsById.values()], originalPetitions);
    };
    const send = async (index: number, original = true) => {
      const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: `변경 요청 고객 ${index}`, contact: "010-9999-9999" }),
      });
      const body = await response.json();
      if (original) requests[index].responded = true;
      return { status: response.status, body };
    };
    const firstResponse = send(0);
    void firstResponse.catch(() => {});
    await requests[0].entered.promise;
    const secondResponse = send(1);
    void secondResponse.catch(() => {});
    await requests[1].entered.promise;
    assert.deepEqual(requests.map((request) => request.responded), [false, false]);
    assertUnchanged();

    if (duplicateIndex !== undefined) {
      assert.deepEqual(await send(duplicateIndex, false), {
        status: 409,
        body: { error: "Chat session conversion already in progress" },
      }, "Only the duplicate of the pending session must be rejected");
      assert.deepEqual(requests.map((request) => request.responded), [false, false],
        "Rejecting a duplicate must not finish either original request");
      assertUnchanged();
    }

    const responses = [firstResponse, secondResponse];
    for (const [position, index] of completionIndices.entries()) {
      requests[index].gate.resolve();
      assert.deepEqual(await responses[index], failFullwidthLookup && index === 1 ? {
        status: 500,
        body: { error: "Failed to convert chat session to petition" },
      } : {
        status: 200,
        body: {
          success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
          message: "채팅 세션이 민원으로 전환되었습니다.",
        },
      });
      const completed = completionIndices.slice(0, position + 1);
      assert.deepEqual(requests.map((request) => request.responded),
        requests.map((_, i) => completed.includes(i)),
        "Only requests whose individual lookup gates opened may respond");
      assert.deepEqual(errorLog.mock.calls.map((call) => call.arguments),
        failFullwidthLookup && completed.includes(1)
          ? [["Failed to convert chat session to petition:", lookupError]]
          : []);
      assertUnchanged();
    }
  });
}

test("fullwidth petition lookup failure releases its conversion lock without mixing ASCII IDs on retry", {
  timeout: 10_000,
}, async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const ids = ["petition-ABC", "petition-\uFF21\uFF22\uFF23"];
  assert.notEqual(ids[0], ids[1]);
  for (const form of ["NFC", "NFD"] as const) {
    assert.notEqual(ids[0].normalize(form), ids[1].normalize(form));
  }
  for (const form of ["NFKC", "NFKD"] as const) {
    assert.equal(ids[1].normalize(form), ids[0]);
  }
  const petitions = ids.map((id, index): Awaited<ReturnType<AiccStorage["createPetition"]>> => ({
    id, petitionNumber: `TEST-COMPATIBILITY-RETRY-${index}`,
    name: `원래 고객 ${index}`, contact: `010-1234-567${index}`,
    title: `원래 문의 ${index}`, content: `서로 다른 문의 내용 ${index}`,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const sessions = petitions.map((petition, index): ChatSession => ({
    id: `compatibility-retry-session-${index}`, petitionId: null, userId: null, userName: petition.name,
    status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
    metadata: {
      convertedPetitionId: petition.id, contactInfo: petition.contact, tags: [`원래 태그 ${index}`],
    },
  }));
  const originalPetitions = structuredClone(petitions);
  const originalSessions = structuredClone(sessions);
  const petitionsById = new Map(petitions.map((petition) => [petition.id, petition]));
  const sessionsById = new Map(sessions.map((session) => [session.id, session]));
  assert.equal(petitionsById.size, 2, "Both raw IDs must coexist throughout the retry");
  const lookupError = new Error("Injected fullwidth petition lookup failure");
  const errorLog = t.mock.method(console, "error", () => {});
  let fullwidthLookups = 0;
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessionsById.get(id));
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
    if (id === ids[1] && ++fullwidthLookups === 1) throw lookupError;
    return petitionsById.get(id);
  });
  const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
  const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const expectedSessionLookups: string[][] = [];
  const expectedPetitionLookups: string[][] = [];

  for (const [attempt, index] of [1, 0, 1].entries()) {
    const response = await fetch(`${baseUrl}/sessions/${sessions[index].id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "변경 요청 고객", contact: "010-9999-9999" }),
    });
    assert.equal(response.status, attempt === 0 ? 500 : 200);
    assert.deepEqual(await response.json(), attempt === 0
      ? { error: "Failed to convert chat session to petition" }
      : {
        success: true, petition: JSON.parse(JSON.stringify(originalPetitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      });
    expectedSessionLookups.push([originalSessions[index].id]);
    expectedPetitionLookups.push([ids[index]]);
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedSessionLookups);
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), expectedPetitionLookups);
    assert.equal(getChatMessagesBySession.mock.callCount(), 0);
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual(sessions, originalSessions);
    assert.deepEqual([...petitionsById.values()], originalPetitions);
    assert.deepEqual(errorLog.mock.calls.map((call) => call.arguments), [
      ["Failed to convert chat session to petition:", lookupError],
    ]);
  }
  assert.equal(fullwidthLookups, 2, "Retry must query the original fullwidth ID again");
});

for (const field of ["name", "contact", "metadata.contactInfo"] as const) {
  for (const firstCompleted of ["damaged", "valid"] as const) {
    test(`damaged identity ${field} keeps conversion locks independent when ${firstCompleted} finishes first`, {
      timeout: 10_000,
    }, async (t) => {
      const deferred = () => {
        let resolve!: () => void;
        const promise = new Promise<void>((done) => { resolve = done; });
        return { promise, resolve };
      };
      const damagedEntered = deferred();
      const damagedGate = deferred();
      const validEntered = deferred();
      const validGate = deferred();
      t.after(() => { damagedGate.resolve(); validGate.resolve(); });
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const sessions = new Map<string, ChatSession>(["damaged", "valid"].map((id) => [id, {
        id, petitionId: null, userId: null, userName: "고객", status: "active",
        assignedDepartment: null, assignedAgent: null, startedAt: timestamp, endedAt: null,
        createdAt: timestamp, updatedAt: timestamp,
        metadata: { tags: [id], contactInfo: id === "damaged" && field === "metadata.contactInfo"
          ? "\uD800" : "010-1234-5678" },
      }]));
      const originals = structuredClone(sessions);
      const bodyFor = (id: string) => ({
        name: id === "damaged" && field === "name" ? "\uD800" : `${id} 고객 😀`,
        contact: id === "damaged" && field === "contact" ? "\uDC00" : "010-9876-5432",
      });
      const saved: Awaited<ReturnType<AiccStorage["createPetition"]>>[] = [];
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
        if (id === "damaged") {
          damagedEntered.resolve();
          await damagedGate.promise;
        }
        return sessions.get(id);
      });
      const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
        validEntered.resolve();
        await validGate.promise;
        const petition = { ...input, id: "valid-petition" } as Awaited<ReturnType<AiccStorage["createPetition"]>>;
        saved.push(petition);
        return petition;
      });
      const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
        const session = { ...sessions.get(id)!, ...updates };
        sessions.set(id, session);
        return session;
      });
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, createPetition, updateChatSession,
        getPetition: async (id) => saved.find((petition) => petition.id === id),
        getChatMessagesBySession: async (id) => [{
          id: `${id}-message`, sessionId: id, senderType: "customer", content: `${id} 문의`,
          senderId: null, senderName: null, messageType: "text", voiceData: null,
          aiMetadata: null, isRead: "false", createdAt: timestamp,
        }],
      }), undefined, true);
      const send = async (id: string) => {
        const response = await fetch(`${baseUrl}/sessions/${id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify(bodyFor(id)), signal: AbortSignal.timeout(5000),
        });
        return { status: response.status, body: await response.json() };
      };
      const conflict = { status: 409, body: { error: "Chat session conversion already in progress" } };
      const rejected = {
        status: 400,
        body: {
          error: "Petition identity contains invalid Unicode", field,
          message: "이름 또는 연락처에 손상된 문자가 있어 민원으로 전환할 수 없습니다. 해당 값을 확인해 주세요.",
        },
      };
      const damaged = send("damaged");
      await damagedEntered.promise;
      const valid = send("valid");
      await validEntered.promise;
      assert.deepEqual(await send("damaged"), conflict);
      assert.deepEqual(await send("valid"), conflict);
      assert.equal(getChatSession.mock.callCount(), 2, "Duplicate requests must not enter storage");
      assert.deepEqual(sessions, originals);
      assert.equal(saved.length, 0);
      assert.equal(updateChatSession.mock.callCount(), 0);

      if (firstCompleted === "damaged") {
        damagedGate.resolve();
        assert.deepEqual(await damaged, rejected);
        assert.deepEqual(await send("damaged"), rejected, "Rejection releases only its own lock");
        assert.deepEqual(await send("valid"), conflict, "The valid save remains locked");
        assert.equal(saved.length, 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        validGate.resolve();
      } else {
        validGate.resolve();
        assert.equal((await valid).status, 201, "Valid conversion finishes while damaged lookup is pending");
        const repeated = await send("valid");
        assert.equal(repeated.status, 200, "Success releases its own lock");
        assert.equal(repeated.body.petition.id, "valid-petition");
        assert.deepEqual(await send("damaged"), conflict, "The damaged lookup remains locked");
        damagedGate.resolve();
      }
      assert.deepEqual(await damaged, rejected);
      assert.deepEqual(await send("damaged"), rejected);
      const success = await valid;
      assert.equal(success.status, 201);
      assert.deepEqual(success.body, {
        success: true, petition: saved[0], message: "채팅 세션이 민원으로 전환되었습니다.",
      });
      assert.equal(createPetition.mock.callCount(), 1);
      assert.equal(saved.length, 1);
      assert.deepEqual(createPetition.mock.calls[0].arguments, [{
        ...bodyFor("valid"), title: "valid 문의", content: "valid 문의",
        category: "일반민원", department: "영업기획처", receptionType: "콜센터",
      }]);
      const updates = {
        status: "converted_to_petition",
        metadata: { ...originals.get("valid")!.metadata, convertedPetitionId: "valid-petition" },
      };
      assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [["valid", updates]]);
      assert.deepEqual(sessions.get("valid"), { ...originals.get("valid"), ...updates });
      assert.deepEqual(sessions.get("damaged"), originals.get("damaged"), "Rejected consultation must never be saved");
    });
  }
}

for (const scenario of [
  {
    length: 29,
    content: " \n1234567890\n123456789012345678 \n ",
    normalizedTitle: "1234567890 123456789012345678",
    expectedTitle: "1234567890 123456789012345678",
  },
  {
    length: 30,
    content: " \n1234567890\n1234567890123456789 \n ",
    normalizedTitle: "1234567890 1234567890123456789",
    expectedTitle: "1234567890 1234567890123456789",
  },
  {
    length: 31,
    content: " \n1234567890\n12345678901234567890 \n ",
    normalizedTitle: "1234567890 12345678901234567890",
    expectedTitle: "1234567890 1234567890123456789...",
  },
  {
    length: 29,
    content: " \r\nCRLF123456\r\n123456789012345678 \r\n ",
    normalizedTitle: "CRLF123456 123456789012345678",
    expectedTitle: "CRLF123456 123456789012345678",
  },
  {
    length: 30,
    content: " \rCR12345678\r1234567890123456789 \r ",
    normalizedTitle: "CR12345678 1234567890123456789",
    expectedTitle: "CR12345678 1234567890123456789",
  },
  {
    length: 31,
    content: " \r\nMIX1234567\r\n12345678\r12345\n12345 \r ",
    normalizedTitle: "MIX1234567 12345678 12345 12345",
    expectedTitle: "MIX1234567 12345678 12345 1234...",
  },
  // Count visible grapheme clusters, not UTF-16 units or individual code points:
  // ZWJ families, skin-tone modifiers, flags and combining marks stay together.
  ...["한", "😀", "👨‍👩‍👧‍👦", "👍🏽", "🇰🇷", "e\u0301"].flatMap((character) => [
    {
      length: 29,
      normalizedTitle: "가".repeat(28) + character,
      expectedTitle: "가".repeat(28) + character,
    },
    {
      length: 30,
      normalizedTitle: "가".repeat(29) + character,
      expectedTitle: "가".repeat(29) + character,
    },
    {
      length: 31,
      normalizedTitle: "가".repeat(29) + character + "끝",
      expectedTitle: "가".repeat(29) + character + "...",
    },
    {
      length: 31,
      normalizedTitle: "가".repeat(30) + character,
      expectedTitle: "가".repeat(30) + "...",
    },
  ].map((scenario) => ({
    ...scenario,
    content: ` \n${scenario.normalizedTitle} \n `,
  }))),
  {
    length: 31,
    content: ` \n${"😀".repeat(29)}𠮷끝 \n `,
    normalizedTitle: `${"😀".repeat(29)}𠮷끝`,
    expectedTitle: `${"😀".repeat(29)}𠮷...`,
  },
]) {
  test(`petition conversion truncates only beyond 30 normalized graphemes: ${scenario.length} ${scenario.normalizedTitle}`, async (t) => {
    assert.equal(
      [...new Intl.Segmenter("ko", { granularity: "grapheme" }).segment(scenario.normalizedTitle)].length,
      scenario.length,
    );
    assert.ok(scenario.content.length > 30, "Raw length must not decide truncation");
    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const session: ChatSession = {
      id: `title-boundary-${scenario.length}`,
      petitionId: null, userId: null, userName: "고객", status: "active",
      assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, metadata: null,
      createdAt: timestamp, updatedAt: timestamp,
    };
    const message: ChatMessage = {
      id: "boundary-message", sessionId: session.id,
      senderType: "customer", content: scenario.content,
      senderId: null, senderName: null, messageType: "text",
      voiceData: null, aiMetadata: null, isRead: "false", createdAt: timestamp,
    };
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => ({
      ...input,
      id: "boundary-petition", petitionNumber: "TEST-BOUNDARY",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) => ({
      ...session, ...updates,
    }));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession: async () => session,
      getChatMessagesBySession: async () => [message],
      createPetition,
      updateChatSession,
    }), undefined, true);

    const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "고객", contact: "000-0000-0000" }),
    });

    assert.equal(response.status, 201);
    assert.equal(createPetition.mock.callCount(), 1);
    const savedInput = createPetition.mock.calls[0].arguments[0];
    assert.equal(savedInput.title, scenario.expectedTitle);
    for (const character of savedInput.title) {
      const codePoint = character.codePointAt(0)!;
      assert.ok(codePoint < 0xD800 || codePoint > 0xDFFF, "Never save an unpaired surrogate");
    }
    assert.doesNotMatch(savedInput.title, /[\r\n]/, "Titles must remain on one line");
    assert.equal(
      Buffer.from(savedInput.title, "utf8").toString("utf8"),
      savedInput.title,
      "Saved title must not contain unpaired UTF-16 surrogates",
    );
    assert.equal(savedInput.content, scenario.content, "Preserve every original newline and surrounding space");
    const result = await response.json();
    assert.equal(result.petition.title, scenario.expectedTitle);
    assert.equal(result.petition.content, scenario.content);
    assert.equal(updateChatSession.mock.callCount(), 1);
    assert.deepEqual(updateChatSession.mock.calls[0].arguments, [session.id, {
      status: "converted_to_petition",
      metadata: { convertedPetitionId: "boundary-petition" },
    }]);
  });
}

for (const bodyIds of [
  { sessionId: "body-session" },
  { id: "body-id-session" },
  { sessionId: "body-session", id: "body-id-session" },
]) {
  test(`petition conversion rejects a missing URL session despite existing body ${Object.keys(bodyIds).join(" and ")}`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const originalSessions: ChatSession[] = ["body-session", "body-id-session"].map((id) => ({
      id,
      petitionId: null,
      userId: null,
      userName: id,
      status: "active",
      assignedDepartment: null,
      assignedAgent: null,
      startedAt: timestamp,
      endedAt: null,
      metadata: { contactInfo: "000-0000-0000", initialQuery: id },
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
    const sessions = new Map(originalSessions.map((session) => [session.id, structuredClone(session)]));
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);

    const response = await fetch(`${baseUrl}/sessions/missing-url-session/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...bodyIds, name: "테스트 고객", contact: "000-0000-0000" }),
    });

    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Chat session not found" });
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [["missing-url-session"]]);
    assert.equal(getChatMessagesBySession.mock.callCount(), 0, "A missing URL session must not read messages");
    assert.equal(createPetition.mock.callCount(), 0, "A missing URL session must not create a petition");
    assert.equal(updateChatSession.mock.callCount(), 0, "A missing URL session must not change session state");
    assert.deepEqual([...sessions.values()], originalSessions, "Body-targeted sessions must remain unchanged");
  });

  test(`petition conversion targets only the URL session despite body ${Object.keys(bodyIds).join(" and ")}`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const originalSessions: ChatSession[] = ["url-session", "body-session", "body-id-session"].map((id) => ({
      id,
      petitionId: null,
      userId: null,
      userName: id,
      status: "active",
      assignedDepartment: null,
      assignedAgent: null,
      startedAt: timestamp,
      endedAt: null,
      metadata: { contactInfo: "000-0000-0000", initialQuery: id },
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
    const sessions = new Map(originalSessions.map((session) => [session.id, structuredClone(session)]));
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => [{
      id: `message-${id}`,
      sessionId: id,
      senderType: "customer",
      senderId: null,
      senderName: null,
      messageType: "text",
      content: `Customer content for ${id}`,
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: timestamp,
    }]);
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => ({
      ...input,
      id: "url-session-petition",
    } as Awaited<ReturnType<AiccStorage["createPetition"]>>));
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      const session = sessions.get(id);
      assert.ok(session, "Only an existing session can be updated");
      const updated = { ...session, ...updates };
      sessions.set(id, updated);
      return updated;
    });
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);

    const response = await fetch(`${baseUrl}/sessions/url-session/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...bodyIds, name: "테스트 고객", contact: "000-0000-0000" }),
    });

    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.success, true);
    assert.equal(result.petition.id, "url-session-petition");
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [["url-session"]]);
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), [["url-session"]]);
    assert.equal(createPetition.mock.callCount(), 1);
    assert.equal(createPetition.mock.calls[0].arguments[0].content, "Customer content for url-session");
    const expectedUpdates = {
      status: "converted_to_petition",
      metadata: { ...originalSessions[0].metadata, convertedPetitionId: "url-session-petition" },
    };
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [["url-session", expectedUpdates]]);
    assert.deepEqual(sessions.get("url-session"), { ...originalSessions[0], ...expectedUpdates });
    for (const otherSession of originalSessions.slice(1)) {
      assert.deepEqual(sessions.get(otherSession.id), otherSession, "Body-targeted sessions must remain unchanged");
    }
  });
}

for (const scenario of [
  {
    name: "uses the session contact when the request omits name and contact",
    sessionContact: "000-1111-2222",
    expectedContact: "000-1111-2222",
  },
  {
    name: "uses the fallback contact when neither request nor session has a contact",
    sessionContact: undefined,
    expectedContact: "000-0000-0000",
  },
]) {
  test(`authenticated petition conversion ${scenario.name}`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const session: ChatSession = {
      id: "session-with-default-petition-fields",
      petitionId: null,
      userId: "customer-id",
      userName: "상담 고객",
      status: "active",
      assignedDepartment: null,
      assignedAgent: null,
      startedAt: timestamp,
      endedAt: null,
      metadata: scenario.sessionContact
        ? { contactInfo: scenario.sessionContact }
        : {},
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const messages: ChatMessage[] = [{
      id: "customer-message",
      sessionId: session.id,
      senderType: "customer",
      senderId: null,
      senderName: null,
      messageType: "text",
      content: "상담 내용을 민원으로 전환해 주세요.",
      voiceData: null,
      aiMetadata: null,
      isRead: "false",
      createdAt: timestamp,
    }];
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(
      async () => messages,
    );
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => ({
      ...input,
      id: "created-petition-id",
    } as Awaited<ReturnType<AiccStorage["createPetition"]>>));
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(
      async (_id, updates) => ({ ...session, ...updates }),
    );
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession,
      getChatMessagesBySession,
      createPetition,
      updateChatSession,
    }), undefined, true);

    const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });

    assert.equal(response.status, 201);
    assert.equal(createPetition.mock.callCount(), 1);
    const [petitionInput] = createPetition.mock.calls[0].arguments;
    assert.equal(petitionInput.name, "콜센터 고객");
    assert.equal(petitionInput.contact, scenario.expectedContact);
  });
}

test("authenticated petition conversion leaves the session unchanged when petition creation fails", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const session: ChatSession = {
    id: "session-petition-save-failure",
    petitionId: null,
    userId: "customer-id",
    userName: "상담 고객",
    status: "active",
    assignedDepartment: "고객상담",
    assignedAgent: "agent-id",
    startedAt: timestamp,
    endedAt: null,
    metadata: { contactInfo: "000-1111-2222" },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const messages: ChatMessage[] = [{
    id: "customer-message",
    sessionId: session.id,
    senderType: "customer",
    senderId: "customer-id",
    senderName: "상담 고객",
    messageType: "text",
    content: "환불을 요청합니다.",
    voiceData: null,
    aiMetadata: null,
    isRead: "false",
    createdAt: timestamp,
  }];
  const petitionError = new Error("Petition storage unavailable");
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(
    async () => messages,
  );
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async () => {
    throw petitionError;
  });
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const consoleError = t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession,
    getChatMessagesBySession,
    createPetition,
    updateChatSession,
  }), undefined, true);

  const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "테스트 고객", contact: "000-0000-0000" }),
  });

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: "Failed to convert chat session to petition",
  });
  assert.equal(getChatSession.mock.callCount(), 1);
  assert.deepEqual(getChatSession.mock.calls[0].arguments, [session.id]);
  assert.equal(getChatMessagesBySession.mock.callCount(), 1);
  assert.deepEqual(getChatMessagesBySession.mock.calls[0].arguments, [session.id]);
  assert.equal(createPetition.mock.callCount(), 1, "Petition creation must not be retried implicitly");
  assert.equal(updateChatSession.mock.callCount(), 0, "A failed petition save must not convert the session");
  assert.deepEqual(consoleError.mock.calls[0].arguments, [
    "Failed to convert chat session to petition:", petitionError,
  ]);
});

for (const completionOrder of [["failure", "success"], ["success", "failure"]] as const) {
  test(`different URL conversions isolate petition save failure when ${completionOrder.join(" then ")} completes`, {
    timeout: 10_000,
  }, async (t) => {
    function deferred() {
      let resolve!: () => void;
      const promise = new Promise<void>((complete) => { resolve = complete; });
      return { promise, resolve };
    }
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const requests = {
      failure: { id: "failed-conversion", content: "failed request", entered: deferred(), save: deferred(), responded: false },
      success: { id: "successful-conversion", content: "successful request", entered: deferred(), save: deferred(), responded: false },
    };
    const originals = new Map(Object.values(requests).map((request): [string, ChatSession] => [request.id, {
      id: request.id, petitionId: null, userId: null, userName: request.id,
      status: "active", assignedDepartment: "고객상담", assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, metadata: { tags: [request.id] },
      createdAt: timestamp, updatedAt: timestamp,
    }]));
    const sessions = new Map([...originals].map(([id, session]) => [id, structuredClone(session)]));
    const expectedInputs = Object.fromEntries(Object.entries(requests).map(([key, request]) => [key, {
      name: request.id, contact: "000-0000-0000", title: request.content, content: request.content,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
    }]));
    const petition = {
      ...expectedInputs.success, id: "successful-petition", petitionNumber: "TEST-SUCCESS",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    };
    const petitionError = new Error("Only the failed consultation cannot save");
    const completed: string[] = [];
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
      const request = Object.values(requests).find((candidate) => candidate.id === id);
      assert.ok(request, `Unexpected message lookup: ${id}`);
      return [{
        id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
        senderName: null, messageType: "text", content: request.content, voiceData: null,
        aiMetadata: null, isRead: "false", createdAt: timestamp,
      }];
    });
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      const key = input.content === requests.failure.content ? "failure" : "success";
      assert.deepEqual(input, expectedInputs[key]);
      requests[key].entered.resolve();
      await requests[key].save.promise;
      completed.push(key);
      if (key === "failure") throw petitionError;
      return petition;
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      const session = sessions.get(id);
      assert.ok(session, `Unexpected session update: ${id}`);
      const updated = { ...session, ...updates };
      sessions.set(id, updated);
      return updated;
    });
    const consoleError = t.mock.method(console, "error", () => {});
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      for (const request of Object.values(requests)) request.save.resolve();
    });
    const send = async (key: keyof typeof requests) => {
      const request = requests[key];
      const response = await fetch(`${baseUrl}/sessions/${request.id}/convert-to-petition`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: request.id, contact: expectedInputs[key].contact }),
      });
      request.responded = true;
      return { status: response.status, body: await response.json() };
    };
    const failure = send("failure");
    void failure.catch(() => {});
    await requests.failure.entered.promise;
    const success = send("success");
    void success.catch(() => {});
    await requests.success.entered.promise;
    const responses = { failure, success };
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual(sessions, originals);
    assert.equal(requests.failure.responded, false);
    assert.equal(requests.success.responded, false);
    const expectedResponses = {
      failure: { status: 500, body: { error: "Failed to convert chat session to petition" } },
      success: { status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petition)),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      } },
    };
    const successUpdate = {
      status: "converted_to_petition",
      metadata: { ...originals.get(requests.success.id)!.metadata, convertedPetitionId: petition.id },
    };
    const [early, late] = completionOrder;
    for (const key of completionOrder) {
      requests[key].save.resolve();
      assert.deepEqual(await responses[key], expectedResponses[key]);
      const successFinished = requests.success.responded;
      assert.deepEqual(sessions.get(requests.failure.id), originals.get(requests.failure.id));
      assert.deepEqual(sessions.get(requests.success.id), {
        ...originals.get(requests.success.id), ...(successFinished ? successUpdate : {}),
      });
      assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
        successFinished ? [[requests.success.id, successUpdate]] : []);
      if (key === early) {
        assert.equal(requests[late].responded, false, "The other request must remain blocked");
        assert.deepEqual(sessions.get(requests[late].id), originals.get(requests[late].id));
      }
    }
    assert.deepEqual(completed, completionOrder);
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
      [[expectedInputs.failure], [expectedInputs.success]], "Each request saves once without implicit retries");
    const expectedLookups = [[requests.failure.id], [requests.success.id]];
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedLookups);
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), expectedLookups);
    assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), [
      ["Failed to convert chat session to petition:", petitionError],
    ]);
  });
}

test("three conversions stay independently locked after petition creation while session status saves finish in reverse order", { timeout: 10_000 }, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => { resolve = complete; });
    return { promise, resolve };
  }
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const requests = ["first", "middle", "last"].map((id) => ({
    id, content: `${id} customer message`, entered: deferred(), save: deferred(), responded: false,
  }));
  const originals: ChatSession[] = requests.map(({ id }) => ({
    id, petitionId: null, userId: null, userName: id, status: "active",
    assignedDepartment: "고객상담", assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, metadata: { tags: [id] },
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const sessions = new Map(originals.map((session) => [session.id, structuredClone(session)]));
  const inputs = requests.map(({ id, content }) => ({
    name: id, contact: "000-0000-0000", title: content, content,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
  }));
  const petitions = inputs.map((input, index) => ({
    ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const expectedUpdate = (index: number) => ({
    status: "converted_to_petition",
    metadata: { ...originals[index].metadata, convertedPetitionId: petitions[index].id },
  });
  const created: string[] = [];
  const completed: string[] = [];
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
    const request = requests.find((candidate) => candidate.id === id);
    assert.ok(request);
    return [{
      id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: request.content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const index = inputs.findIndex((candidate) => candidate.content === input.content);
    assert.notEqual(index, -1);
    assert.deepEqual(input, inputs[index]);
    created.push(requests[index].id);
    return petitions[index];
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const index = requests.findIndex((request) => request.id === id);
    assert.notEqual(index, -1);
    assert.ok(created.includes(id), "Petition creation must finish before the status-save gate");
    assert.deepEqual(updates, expectedUpdate(index));
    requests[index].entered.resolve();
    // Deliberately block status persistence, not createPetition.
    await requests[index].save.promise;
    const updated = { ...originals[index], ...updates };
    sessions.set(id, updated);
    completed.push(id);
    return updated;
  });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    requests.forEach((request) => request.save.resolve());
  });
  const send = async (index: number) => {
    const response = await fetch(`${baseUrl}/sessions/${requests[index].id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: inputs[index].name, contact: inputs[index].contact }),
    });
    return { status: response.status, body: await response.json() };
  };
  const pending = [];
  for (const [index, request] of requests.entries()) {
    const response = send(index).then((result) => { request.responded = true; return result; });
    void response.catch(() => {});
    pending.push(response);
    await request.entered.promise;
  }
  assert.deepEqual(created, requests.map(({ id }) => id));
  assert.deepEqual(completed, []);
  const assertStorageCalls = () => {
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), requests.map(({ id }) => [id]));
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), requests.map(({ id }) => [id]));
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments), inputs.map((input) => [input]));
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
      requests.map(({ id }, index) => [id, expectedUpdate(index)]));
  };
  const assertPendingLocked = async (index: number) => {
    assert.deepEqual(await send(index), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assertStorageCalls();
    assert.equal(requests[index].responded, false);
    assert.deepEqual(sessions.get(requests[index].id), originals[index]);
  };
  assertStorageCalls();
  for (const index of [0, 1, 2]) await assertPendingLocked(index);
  const completionOrder = [2, 1, 0];
  for (const [position, index] of completionOrder.entries()) {
    requests[index].save.resolve();
    const response = await pending[index];
    assert.deepEqual(response, {
      status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      },
    });
    assert.equal(response.body.petition.id, sessions.get(requests[index].id)!.metadata?.convertedPetitionId);
    assert.deepEqual(sessions.get(requests[index].id), { ...originals[index], ...expectedUpdate(index) });
    assert.deepEqual(completed, completionOrder.slice(0, position + 1).map((i) => requests[i].id));
    assertStorageCalls();
    for (const remaining of completionOrder.slice(position + 1)) await assertPendingLocked(remaining);
  }
  assert.ok(requests.every((request) => request.responded));
  assert.equal(createPetition.mock.callCount(), 3, "Reverse status saves must not create extra petitions");
});

test("completed conversion without a retained petition ID returns already converted while two status saves remain locked", { timeout: 10_000 }, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => { resolve = complete; });
    return { promise, resolve };
  }
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const requests = ["first", "middle", "last"].map((id) => ({
    id, entered: deferred(), save: deferred(), responded: false,
  }));
  const originals: ChatSession[] = requests.map(({ id }) => ({
    id, petitionId: null, userId: null, userName: id, status: "active",
    assignedDepartment: null, assignedAgent: null,
    startedAt: timestamp, endedAt: null, metadata: { tags: [id] },
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const sessions = new Map(originals.map((session) => [session.id, structuredClone(session)]));
  const petitions = requests.map(({ id }) => ({
    id: `petition-${id}`, petitionNumber: `TEST-${id}`,
    name: id, contact: "000-0000-0000", title: id, content: id,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getPetition = t.mock.fn(rejectUnexpectedStorageCall("getPetition"));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => [{
    id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
    senderName: null, messageType: "text", content: id, voiceData: null,
    aiMetadata: null, isRead: "false", createdAt: timestamp,
  }]);
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const petition = petitions.find((candidate) => candidate.content === input.content);
    assert.ok(petition);
    return petition;
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const index = requests.findIndex((request) => request.id === id);
    assert.notEqual(index, -1);
    assert.deepEqual(updates, {
      status: "converted_to_petition",
      metadata: { tags: [id], convertedPetitionId: petitions[index].id },
    });
    requests[index].entered.resolve();
    await requests[index].save.promise;
    const saved = { ...originals[index], ...updates };
    sessions.set(id, saved);
    return saved;
  });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    requests.forEach((request) => request.save.resolve());
  });
  const send = async (index: number) => {
    const response = await fetch(`${baseUrl}/sessions/${requests[index].id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: requests[index].id, contact: "000-0000-0000" }),
    });
    return { status: response.status, body: await response.json() };
  };
  const pending = requests.map((request, index) => {
    const response = send(index).then((result) => { request.responded = true; return result; });
    void response.catch(() => {});
    return response;
  });
  await Promise.all(requests.map((request) => request.entered.promise));
  assert.ok(requests.every((request) => !request.responded));
  const assertCompleted = async (index: number) => {
    assert.deepEqual(await pending[index], {
      status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      },
    });
    assert.equal(sessions.get(requests[index].id)!.metadata?.convertedPetitionId, petitions[index].id);
  };
  requests[1].save.resolve();
  await assertCompleted(1);
  // Model a legacy completed record without its conversion ID. Records retaining
  // the ID intentionally return the existing petition (200), not this 409.
  const completed = { ...sessions.get("middle")!, metadata: { tags: ["middle"] } };
  sessions.set("middle", completed);
  assert.deepEqual(await send(1), {
    status: 409, body: { error: "Chat session already converted to petition" },
  });
  for (const index of [0, 2]) {
    assert.deepEqual(await send(index), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assert.equal(requests[index].responded, false);
    assert.deepEqual(sessions.get(requests[index].id), originals[index]);
  }
  assert.equal(getChatSession.mock.callCount(), 4, "Only the completed retry may read storage");
  assert.equal(getPetition.mock.callCount(), 0);
  assert.equal(getChatMessagesBySession.mock.callCount(), 3);
  assert.equal(createPetition.mock.callCount(), 3);
  assert.equal(updateChatSession.mock.callCount(), 3);
  for (const index of [2, 0]) {
    requests[index].save.resolve();
    await assertCompleted(index);
  }
  assert.ok(requests.every((request) => request.responded));
  assert.deepEqual(sessions.get("middle"), completed);
  assert.equal(createPetition.mock.callCount(), 3, "Retries must not create another petition");
  assert.equal(updateChatSession.mock.callCount(), 3, "Retries must not repeat status saves");
});

for (const completionOrder of [[0, 1], [0, 1, 2], [2, 1, 0]]) {
test(`failed URL conversion retries while other petition saves remain independently locked in order ${completionOrder.join(",")}`, { timeout: 10_000 }, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => { resolve = complete; });
    return { promise, resolve };
  }
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const [failedIndex, ...pendingOrder] = completionOrder;
  const requests = completionOrder.map((_, index) => index === failedIndex ? "retry-session" : `pending-session-${index}`).map((id) => ({
    id, content: `Content for ${id}`, entered: deferred(), save: deferred(), responded: false,
  }));
  const originals = new Map(requests.map(({ id }): [string, ChatSession] => [id, {
    id, petitionId: null, userId: null, userName: id, status: "active",
    assignedDepartment: "고객상담", assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, metadata: { tags: [id] },
    createdAt: timestamp, updatedAt: timestamp,
  }]));
  const sessions = new Map([...originals].map(([id, session]) => [id, structuredClone(session)]));
  const inputs = requests.map(({ id, content }) => ({
    name: id, contact: "000-0000-0000", title: content, content,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
  }));
  const petitions = inputs.map((input, index) => ({
    ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const saveError = new Error("First save fails only for retry-session");
  let failed = false;
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
    const request = requests.find((candidate) => candidate.id === id);
    assert.ok(request);
    return [{
      id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: request.content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const index = requests.findIndex((request) => request.content === input.content);
    assert.notEqual(index, -1);
    assert.deepEqual(input, inputs[index]);
    requests[index].entered.resolve();
    await requests[index].save.promise;
    if (index === failedIndex && !failed) {
      failed = true;
      throw saveError;
    }
    return petitions[index];
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const session = sessions.get(id);
    assert.ok(session);
    const updated = { ...session, ...updates };
    sessions.set(id, updated);
    return updated;
  });
  const consoleError = t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    requests.forEach((request) => request.save.resolve());
  });
  const send = async (index: number) => {
    const response = await fetch(`${baseUrl}/sessions/${requests[index].id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: inputs[index].name, contact: inputs[index].contact }),
    });
    return { status: response.status, body: await response.json() };
  };
  const pending = [];
  for (let index = 0; index < requests.length; index++) {
    const response = send(index).then((result) => { requests[index].responded = true; return result; });
    void response.catch(() => {});
    pending.push(response);
    await requests[index].entered.promise;
  }
  assert.deepEqual(sessions, originals);
  assert.equal(updateChatSession.mock.callCount(), 0);
  const assertPendingLocked = async (index: number) => {
    const counts = [getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
      .map((mock) => mock.mock.callCount());
    assert.deepEqual(await send(index), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assert.deepEqual([getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
      .map((mock) => mock.mock.callCount()), counts, "Duplicates must not reach storage");
    assert.equal(requests[index].responded, false);
    assert.deepEqual(sessions.get(requests[index].id), originals.get(requests[index].id));
  };
  const expectedResponse = (index: number) => ({
    status: 201, body: {
      success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  });
  const expectedUpdate = (index: number) => [requests[index].id, {
    status: "converted_to_petition",
    metadata: { ...originals.get(requests[index].id)!.metadata, convertedPetitionId: petitions[index].id },
  }] as const;
  for (let index = 0; index < requests.length; index++) await assertPendingLocked(index);
  requests[failedIndex].save.resolve();
  assert.deepEqual(await pending[failedIndex], {
    status: 500, body: { error: "Failed to convert chat session to petition" },
  });
  assert.deepEqual(sessions, originals);
  assert.equal(updateChatSession.mock.callCount(), 0);
  assert.equal(createPetition.mock.callCount(), requests.length, "No implicit retry after failure");
  for (const index of pendingOrder) await assertPendingLocked(index);
  const assertSavedResponse = (index: number, response: Awaited<ReturnType<typeof send>>) => {
    assert.deepEqual(response, expectedResponse(index));
    assert.equal(response.body.petition.id, sessions.get(requests[index].id)!.metadata?.convertedPetitionId);
    assert.deepEqual(sessions.get(requests[index].id), {
      ...originals.get(requests[index].id), ...expectedUpdate(index)[1],
    });
  };
  assertSavedResponse(failedIndex, await send(failedIndex));
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [expectedUpdate(failedIndex)]);
  for (const index of pendingOrder) await assertPendingLocked(index);
  for (const [position, index] of pendingOrder.entries()) {
    await assertPendingLocked(index);
    requests[index].save.resolve();
    assertSavedResponse(index, await pending[index]);
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
      completionOrder.slice(0, position + 2).map(expectedUpdate));
    assert.equal(createPetition.mock.callCount(), requests.length + 1);
    for (const remaining of pendingOrder.slice(position + 1)) {
      await assertPendingLocked(remaining);
    }
  }
  assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
    [...inputs.map((input) => [input]), [inputs[failedIndex]]]);
  const lookups = [...requests.map(({ id }) => [id]), [requests[failedIndex].id]];
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), lookups);
  assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), lookups);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
    completionOrder.map(expectedUpdate));
  requests.forEach(({ id }, index) => {
    assert.deepEqual(sessions.get(id), { ...originals.get(id), ...expectedUpdate(index)[1] });
  });
  assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), [
    ["Failed to convert chat session to petition:", saveError],
  ]);
});
}

for (const completedBeforeBurst of [false, true]) {
test(completedBeforeBurst
  ? "completed URL conversion bursts preserve two other pending petition saves and return the existing petition"
  : "duplicate URL conversion bursts leave all three original petition saves pending and isolated", {
  timeout: 10_000,
}, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => { resolve = complete; });
    return { promise, resolve };
  }
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const requests = [0, 1, 2].map((index) => ({
    id: `duplicate-burst-session-${index}`, content: `Customer request ${index}`,
    entered: deferred(), save: deferred(), settled: false,
  }));
  const originals = new Map(requests.map(({ id }): [string, ChatSession] => [id, {
    id, petitionId: null, userId: null, userName: id, status: "active",
    assignedDepartment: "고객상담", assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, metadata: { tags: [id] },
    createdAt: timestamp, updatedAt: timestamp,
  }]));
  const sessions = structuredClone(originals);
  const inputs = requests.map(({ id, content }) => ({
    name: id, contact: "000-0000-0000", title: content, content,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
  }));
  const petitions = inputs.map((input, index) => ({
    ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const lookupEntered = deferred();
  const lookupRelease = deferred();
  let pauseLookup = completedBeforeBurst;
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
    assert.equal(id, petitions[1].id, "Only the completed session's petition may be retrieved");
    if (pauseLookup) {
      lookupEntered.resolve();
      await lookupRelease.promise;
    }
    return petitions[1];
  });
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
    const request = requests.find((candidate) => candidate.id === id);
    assert.ok(request);
    return [{
      id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: request.content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const index = requests.findIndex((request) => request.content === input.content);
    assert.notEqual(index, -1);
    assert.deepEqual(input, inputs[index]);
    requests[index].entered.resolve();
    await requests[index].save.promise;
    return petitions[index];
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const session = sessions.get(id);
    assert.ok(session);
    const updated = { ...session, ...updates };
    sessions.set(id, updated);
    return updated;
  });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession, getPetition,
  }), undefined, true);
  t.after(() => {
    lookupRelease.resolve();
    requests.forEach((request) => request.save.resolve());
  });
  const send = async (index: number) => {
    const response = await fetch(`${baseUrl}/sessions/${requests[index].id}/convert-to-petition`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: inputs[index].name, contact: inputs[index].contact }),
    });
    return { status: response.status, body: await response.json() };
  };
  const pending = requests.map((request, index) => {
    const response = send(index).finally(() => { request.settled = true; });
    void response.catch(() => {});
    return response;
  });
  await Promise.all(requests.map((request) => request.entered.promise));
  const assertOriginalsPending = () => {
    assert.deepEqual(requests.map((request) => request.settled), [false, false, false]);
    assert.equal(createPetition.mock.callCount(), 3, "Only the three originals may save");
    assert.equal(getChatSession.mock.callCount(), 3);
    assert.equal(getChatMessagesBySession.mock.callCount(), 3);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual(sessions, originals);
  };
  assertOriginalsPending();
  const savedResponse = (index: number, status: number) => ({
    status, body: {
      success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  });
  const assertTwoPending = async () => {
    assert.deepEqual(requests.map((request) => request.settled), [false, true, false]);
    assert.equal(createPetition.mock.callCount(), 3);
    assert.equal(getChatMessagesBySession.mock.callCount(), 3);
    assert.equal(updateChatSession.mock.callCount(), 1);
    for (const index of [0, 2]) {
      assert.deepEqual(sessions.get(requests[index].id), originals.get(requests[index].id));
      assert.deepEqual(await send(index), {
        status: 409, body: { error: "Chat session conversion already in progress" },
      }, "Completed-session retries must not release another session's lock");
    }
    assert.equal(createPetition.mock.callCount(), 3);
    assert.equal(getChatMessagesBySession.mock.callCount(), 3);
  };
  let existingLookup: ReturnType<typeof send> | undefined;
  if (completedBeforeBurst) {
    requests[1].save.resolve();
    assert.deepEqual(await pending[1], savedResponse(1, 201));
    await assertTwoPending();
    // Hold the existing-petition lookup so the burst deterministically exercises 409.
    existingLookup = send(1);
    void existingLookup.catch(() => {});
    await lookupEntered.promise;
  }
  // A second burst also checks that finishing the first burst did not release its lock.
  for (let burst = 0; burst < 2; burst++) {
    const duplicates = await Promise.all(Array.from({ length: 4 }, () => send(1)));
    for (const response of duplicates) {
      assert.deepEqual(response, {
        status: 409, body: { error: "Chat session conversion already in progress" },
      });
    }
    if (completedBeforeBurst) {
      await assertTwoPending();
      assert.equal(getPetition.mock.callCount(), 1);
      assert.equal(getChatSession.mock.callCount(), 4);
    } else {
      assertOriginalsPending();
    }
  }
  if (completedBeforeBurst) {
    pauseLookup = false;
    lookupRelease.resolve();
    assert.deepEqual(await existingLookup, savedResponse(1, 200));
    for (let retry = 0; retry < 2; retry++) {
      assert.deepEqual(await send(1), savedResponse(1, 200));
      await assertTwoPending();
    }
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
      Array.from({ length: 3 }, () => [petitions[1].id]));
  }
  const completionOrder = completedBeforeBurst ? [1, 2, 0] : [2, 1, 0];
  for (const [position, index] of completionOrder.entries()) {
    if (completedBeforeBurst && position === 0) continue;
    requests[index].save.resolve();
    assert.deepEqual(await pending[index], {
      status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      },
    });
    assert.deepEqual(sessions.get(requests[index].id), {
      ...originals.get(requests[index].id)!,
      status: "converted_to_petition",
      metadata: { tags: [requests[index].id], convertedPetitionId: petitions[index].id },
    });
    assert.equal(updateChatSession.mock.callCount(), position + 1);
    for (const remaining of completionOrder.slice(position + 1)) {
      assert.equal(requests[remaining].settled, false);
      assert.deepEqual(sessions.get(requests[remaining].id), originals.get(requests[remaining].id));
      assert.deepEqual(await send(remaining), {
        status: 409, body: { error: "Chat session conversion already in progress" },
      });
    }
  }
  assert.equal(createPetition.mock.callCount(), 3);
  assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments[0])
    .sort((a, b) => a.content.localeCompare(b.content)), inputs);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
    completionOrder.map((index) => [requests[index].id, {
      status: "converted_to_petition",
      metadata: { tags: [requests[index].id], convertedPetitionId: petitions[index].id },
    }]));
  assert.equal(getChatMessagesBySession.mock.callCount(), 3);
  assert.deepEqual(requests.map((request) => request.settled), [true, true, true]);
  if (completedBeforeBurst) {
    assert.deepEqual(await send(1), savedResponse(1, 200));
    assert.equal(getPetition.mock.callCount(), 4);
    assert.equal(createPetition.mock.callCount(), 3);
    assert.equal(updateChatSession.mock.callCount(), 3);
  } else {
    assert.equal(getPetition.mock.callCount(), 0);
  }
});
}

for (const { pendingCount, freshSession } of [
  { pendingCount: 2, freshSession: true },
]) {
test(`${freshSession ? "a fourth URL conversion succeeds after another fails" : "failed URL conversion retries"} while ${pendingCount} other petition saves remain independently locked`, { timeout: 10_000 }, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => { resolve = complete; });
    return { promise, resolve };
  }
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const requests = [
    "retry-session",
    ...Array.from({ length: pendingCount }, (_, i) => `pending-session-${i}`),
    ...(freshSession ? ["fresh-session"] : []),
  ].map((id) => ({
    id, content: `Content for ${id}`, entered: deferred(), save: deferred(), responded: false,
  }));
  const originals = new Map(requests.map(({ id }): [string, ChatSession] => [id, {
    id, petitionId: null, userId: null, userName: id, status: "active",
    assignedDepartment: "고객상담", assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, metadata: { tags: [id] },
    createdAt: timestamp, updatedAt: timestamp,
  }]));
  const sessions = new Map([...originals].map(([id, session]) => [id, structuredClone(session)]));
  const inputs = requests.map(({ id, content }) => ({
    name: id, contact: "000-0000-0000", title: content, content,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
  }));
  const petitions = inputs.map((input, index) => ({
    ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const saveError = new Error("First save fails only for retry-session");
  let failed = false;
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
    const request = requests.find((candidate) => candidate.id === id);
    assert.ok(request);
    return [{
      id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: request.content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const index = requests.findIndex((request) => request.content === input.content);
    assert.notEqual(index, -1);
    assert.deepEqual(input, inputs[index]);
    requests[index].entered.resolve();
    await requests[index].save.promise;
    if (index === 0 && !failed) {
      failed = true;
      throw saveError;
    }
    return petitions[index];
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const session = sessions.get(id);
    assert.ok(session);
    const updated = { ...session, ...updates };
    sessions.set(id, updated);
    return updated;
  });
  const consoleError = t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    requests.forEach((request) => request.save.resolve());
  });
  const send = async (index: number) => {
    const response = await fetch(`${baseUrl}/sessions/${requests[index].id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: inputs[index].name, contact: inputs[index].contact }),
    });
    return { status: response.status, body: await response.json() };
  };
  const first = send(0);
  void first.catch(() => {});
  await requests[0].entered.promise;
  const pending = [];
  for (let index = 1; index <= pendingCount; index++) {
    const response = send(index).then((result) => { requests[index].responded = true; return result; });
    void response.catch(() => {});
    pending.push(response);
    await requests[index].entered.promise;
  }
  assert.deepEqual(sessions, originals);
  assert.equal(updateChatSession.mock.callCount(), 0);
  requests[0].save.resolve();
  assert.deepEqual(await first, {
    status: 500, body: { error: "Failed to convert chat session to petition" },
  });
  assert.deepEqual(sessions, originals);
  assert.equal(createPetition.mock.callCount(), pendingCount + 1, "No implicit retry after failure");
  const assertPendingLocked = async (index: number) => {
    const counts = [getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
      .map((mock) => mock.mock.callCount());
    assert.deepEqual(await send(index), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assert.deepEqual([getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
      .map((mock) => mock.mock.callCount()), counts, "Duplicates must not reach storage");
    assert.equal(requests[index].responded, false);
    assert.deepEqual(sessions.get(requests[index].id), originals.get(requests[index].id));
  };
  const expectedResponse = (index: number) => ({
    status: 201, body: {
      success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  });
  const expectedUpdate = (index: number) => [requests[index].id, {
    status: "converted_to_petition",
    metadata: { ...originals.get(requests[index].id)!.metadata, convertedPetitionId: petitions[index].id },
  }] as const;
  for (let index = 1; index <= pendingCount; index++) await assertPendingLocked(index);
  const independentIndex = freshSession ? requests.length - 1 : 0;
  requests[independentIndex].save.resolve();
  assert.deepEqual(await send(independentIndex), expectedResponse(independentIndex));
  const completed = [independentIndex];
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
    completed.map(expectedUpdate));
  // The fresh success must not release either of the two unrelated save locks.
  for (let index = 1; index <= pendingCount; index++) await assertPendingLocked(index);
  for (let index = 1; index <= pendingCount; index++) {
    await assertPendingLocked(index);
    requests[index].save.resolve();
    assert.deepEqual(await pending[index - 1], expectedResponse(index));
    completed.push(index);
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
      completed.map(expectedUpdate));
    for (let remaining = index + 1; remaining <= pendingCount; remaining++) {
      await assertPendingLocked(remaining);
    }
  }
  const saveOrder = [...Array.from({ length: pendingCount + 1 }, (_, index) => index), independentIndex];
  assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
    saveOrder.map((index) => [inputs[index]]));
  const lookups = saveOrder.map((index) => [requests[index].id]);
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), lookups);
  assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), lookups);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
    completed.map(expectedUpdate));
  requests.forEach(({ id }, index) => {
    assert.deepEqual(sessions.get(id), completed.includes(index)
      ? { ...originals.get(id), ...expectedUpdate(index)[1] }
      : originals.get(id));
  });
  assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), [
    ["Failed to convert chat session to petition:", saveError],
  ]);
});
}

test("failed URL conversion reacquires its lock while retry petition save is pending", { timeout: 10_000 }, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => { resolve = complete; });
    return { promise, resolve };
  }
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const requests = ["retry-session", "pending-session"].map((id) => ({
    id, content: `Content for ${id}`, entered: deferred(), save: deferred(),
  }));
  const originals = new Map(requests.map(({ id }): [string, ChatSession] => [id, {
    id, petitionId: null, userId: null, userName: id, status: "active",
    assignedDepartment: "고객상담", assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, metadata: { tags: [id] },
    createdAt: timestamp, updatedAt: timestamp,
  }]));
  const sessions = new Map([...originals].map(([id, session]) => [id, structuredClone(session)]));
  const inputs = requests.map(({ id, content }) => ({
    name: id, contact: "000-0000-0000", title: content, content,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
  }));
  const petitions = inputs.map((input, index) => ({
    ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const saveError = new Error("First save fails only for retry-session");
  const retryEntered = deferred();
  const retrySave = deferred();
  let failed = false;
  let retryResponded = false;
  let pendingResponded = false;
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
    const request = requests.find((candidate) => candidate.id === id);
    assert.ok(request);
    return [{
      id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: request.content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const index = requests.findIndex((request) => request.content === input.content);
    assert.notEqual(index, -1);
    assert.deepEqual(input, inputs[index]);
    requests[index].entered.resolve();
    await requests[index].save.promise;
    if (index === 0 && !failed) {
      failed = true;
      throw saveError;
    }
    if (index === 0) {
      retryEntered.resolve();
      await retrySave.promise;
    }
    return petitions[index];
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const session = sessions.get(id);
    assert.ok(session);
    const updated = { ...session, ...updates };
    sessions.set(id, updated);
    return updated;
  });
  const consoleError = t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    requests.forEach((request) => request.save.resolve());
    retrySave.resolve();
  });
  const send = async (index: number) => {
    const response = await fetch(`${baseUrl}/sessions/${requests[index].id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: inputs[index].name, contact: inputs[index].contact }),
    });
    return { status: response.status, body: await response.json() };
  };
  const first = send(0);
  void first.catch(() => {});
  await requests[0].entered.promise;
  const pending = send(1).then((response) => { pendingResponded = true; return response; });
  void pending.catch(() => {});
  await requests[1].entered.promise;
  assert.deepEqual(sessions, originals);
  assert.equal(updateChatSession.mock.callCount(), 0);
  requests[0].save.resolve();
  assert.deepEqual(await first, {
    status: 500, body: { error: "Failed to convert chat session to petition" },
  });
  assert.deepEqual(sessions, originals);
  assert.equal(createPetition.mock.callCount(), 2, "No implicit retry after failure");
  const assertPendingLocked = async () => {
    const counts = [getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
      .map((mock) => mock.mock.callCount());
    assert.deepEqual(await send(1), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assert.deepEqual([getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
      .map((mock) => mock.mock.callCount()), counts, "Duplicates must not reach storage");
    assert.equal(pendingResponded, false);
    assert.deepEqual(sessions.get(requests[1].id), originals.get(requests[1].id));
  };
  const expectedResponse = (index: number) => ({
    status: 201, body: {
      success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  });
  const expectedUpdate = (index: number) => [requests[index].id, {
    status: "converted_to_petition",
    metadata: { ...originals.get(requests[index].id)!.metadata, convertedPetitionId: petitions[index].id },
  }] as const;
  await assertPendingLocked();
  const retry = send(0).then((response) => { retryResponded = true; return response; });
  void retry.catch(() => {});
  await retryEntered.promise;
  assert.equal(createPetition.mock.callCount(), 3, "Retry must reacquire the lock and enter storage once");
  assert.equal(updateChatSession.mock.callCount(), 0);
  assert.deepEqual(sessions, originals);
  const retryCounts = [getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
    .map((mock) => mock.mock.callCount());
  assert.deepEqual(await send(0), {
    status: 409, body: { error: "Chat session conversion already in progress" },
  });
  assert.deepEqual([getChatSession, getChatMessagesBySession, createPetition, updateChatSession]
    .map((mock) => mock.mock.callCount()), retryCounts, "A duplicate during retry must not reach storage");
  assert.equal(retryResponded, false, "Retry must remain pending until its separate save gate opens");
  assert.deepEqual(sessions, originals);
  await assertPendingLocked();
  retrySave.resolve();
  assert.deepEqual(await retry, expectedResponse(0));
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [expectedUpdate(0)]);
  await assertPendingLocked();
  requests[1].save.resolve();
  assert.deepEqual(await pending, expectedResponse(1));
  assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
    [[inputs[0]], [inputs[1]], [inputs[0]]]);
  const lookups = [[requests[0].id], [requests[1].id], [requests[0].id]];
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), lookups);
  assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), lookups);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
    [expectedUpdate(0), expectedUpdate(1)]);
  requests.forEach(({ id }, index) => {
    assert.deepEqual(sessions.get(id), { ...originals.get(id), ...expectedUpdate(index)[1] });
  });
  assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), [
    ["Failed to convert chat session to petition:", saveError],
  ]);
});

for (const completionOrder of [[0, 1], [1, 0]] as const) {
}

for (const completionOrder of [[0, 1], [1, 0]] as const) {
  test(`different URL conversions keep both petition save errors isolated in order ${completionOrder.join(",")}`, {
    timeout: 10_000,
  }, async (t) => {
    function deferred() {
      let resolve!: () => void;
      const promise = new Promise<void>((complete) => { resolve = complete; });
      return { promise, resolve };
    }
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const requests = [0, 1].map((index) => ({
      id: `both-fail-session-${index}`,
      content: `Customer request ${index}`,
      error: new Error(`Petition save failed for session ${index}`),
      entered: deferred(), save: deferred(), responded: false,
    }));
    const originals = new Map(requests.map((request): [string, ChatSession] => [request.id, {
      id: request.id, petitionId: null, userId: null, userName: request.id,
      status: "active", assignedDepartment: "고객상담", assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, metadata: { tags: [request.id] },
      createdAt: timestamp, updatedAt: timestamp,
    }]));
    const sessions = structuredClone(originals);
    const inputs = requests.map((request) => ({
      name: request.id, contact: "000-0000-0000", title: request.content, content: request.content,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
    }));
    const completed: number[] = [];
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
      const request = requests.find((candidate) => candidate.id === id);
      assert.ok(request, `Unexpected message lookup: ${id}`);
      return [{
        id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
        senderName: null, messageType: "text", content: request.content, voiceData: null,
        aiMetadata: null, isRead: "false", createdAt: timestamp,
      }];
    });
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      const index = requests.findIndex((request) => request.content === input.content);
      assert.notEqual(index, -1, "Only the two expected requests may save");
      assert.deepEqual(input, inputs[index]);
      const request = requests[index];
      request.entered.resolve();
      await request.save.promise;
      completed.push(index);
      throw request.error;
    });
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const consoleError = t.mock.method(console, "error", () => {});
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      for (const request of requests) request.save.resolve();
    });
    const send = async (index: number) => {
      const request = requests[index];
      const response = await fetch(`${baseUrl}/sessions/${request.id}/convert-to-petition`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: request.id, contact: inputs[index].contact }),
      });
      request.responded = true;
      return { status: response.status, body: await response.json() };
    };
    const responses: ReturnType<typeof send>[] = [];
    for (const index of [0, 1]) {
      const response = send(index);
      void response.catch(() => {});
      responses.push(response);
      await requests[index].entered.promise;
    }
    assert.deepEqual(requests.map((request) => request.responded), [false, false]);
    assert.deepEqual(completed, []);
    assert.equal(consoleError.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual(sessions, originals);
    for (const [position, index] of completionOrder.entries()) {
      requests[index].save.resolve();
      assert.deepEqual(await responses[index], {
        status: 500, body: { error: "Failed to convert chat session to petition" },
      });
      assert.deepEqual(completed, completionOrder.slice(0, position + 1));
      assert.deepEqual(sessions, originals, "Neither failure may mutate either original session");
      assert.equal(updateChatSession.mock.callCount(), 0);
      const expectedErrors = completionOrder.slice(0, position + 1).map((i) => requests[i].error);
      assert.equal(consoleError.mock.callCount(), expectedErrors.length);
      expectedErrors.forEach((error, logIndex) => {
        const args = consoleError.mock.calls[logIndex].arguments;
        assert.equal(args.length, 2);
        assert.equal(args[0], "Failed to convert chat session to petition:");
        assert.strictEqual(args[1], error, "Log must contain this request's exact error object");
      });
      if (position === 0) {
        assert.equal(requests[completionOrder[1]].responded, false, "Other save must remain pending");
      }
    }
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
      inputs.map((input) => [input]), "Both requests save exactly once without implicit retries");
    const lookups = requests.map((request) => [request.id]);
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), lookups);
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), lookups);
  });
}

test("duplicate conversion without customer speech rejects safely and releases the lock for retry", {
  timeout: 10000,
}, async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const original: ChatSession = {
    id: "no-customer-duplicate", petitionId: null, userId: null, userName: null,
    status: "active", assignedDepartment: null, assignedAgent: null,
    startedAt: timestamp, endedAt: null, metadata: { tags: ["preserve"] },
    createdAt: timestamp, updatedAt: timestamp,
  };
  let session = structuredClone(original);
  const message = (senderType: string, content: string): ChatMessage => ({
    id: `${session.id}-${senderType}`, sessionId: session.id, senderType,
    senderId: null, senderName: null, messageType: "text", content,
    voiceData: null, aiMetadata: null, isRead: "false", createdAt: timestamp,
  });
  const messages = [message("agent", "상담원 안내"), message("system", "상담 시작")];
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
  let messageLookups = 0;
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async () => {
    if (++messageLookups === 1) {
      enter();
      await gate;
    }
    return messages;
  });
  const input = {
    name: "고객", contact: "test-contact", title: "환불 요청", content: "환불 요청",
    category: "일반민원", department: "영업기획처", receptionType: "콜센터",
  };
  const petition = {
    ...input, id: "retry-petition", petitionNumber: "TEST-001",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  };
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async () => petition);
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) => {
    session = { ...session, ...updates };
    return session;
  });
  const controller = new AbortController();
  t.after(() => { release(); controller.abort(); });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const convert = async () => {
    const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: input.name, contact: input.contact }),
    });
    return { status: response.status, body: await response.json() };
  };
  const first = convert();
  void first.catch(() => {});
  await entered;
  try {
    assert.deepEqual(await convert(), {
      status: 409, body: { error: "Chat session conversion already in progress" },
    });
    assert.equal(getChatSession.mock.callCount(), 1);
    assert.equal(getChatMessagesBySession.mock.callCount(), 1);
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual(session, original);
  } finally {
    release();
  }
  assert.deepEqual(await first, {
    status: 400, body: { error: "No customer messages found in this session" },
  });
  assert.equal(createPetition.mock.callCount(), 0);
  assert.equal(updateChatSession.mock.callCount(), 0);
  assert.deepEqual(session, original);

  messages.push(message("customer", input.content));
  assert.deepEqual(await convert(), {
    status: 201,
    body: {
      success: true, petition: JSON.parse(JSON.stringify(petition)),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  }, "The no-customer rejection must release the lock for a corrected retry");
  const updates = {
    status: "converted_to_petition",
    metadata: { ...original.metadata, convertedPetitionId: petition.id },
  };
  assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments), [[input]]);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [[session.id, updates]]);
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [[session.id], [session.id]]);
  assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), [[session.id], [session.id]]);
  assert.deepEqual(session, { ...original, ...updates });
});

test("repeated duplicate bursts during one session link save leave two other petition creates pending", { timeout: 10_000 }, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
  }
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const requests = [0, 1, 2].map((index) => ({
    id: `mixed-stage-burst-${index}`, content: `Customer request ${index}`,
    entered: deferred(), release: deferred(), settled: false,
  }));
  const originals: ChatSession[] = requests.map(({ id }) => ({
    id, petitionId: null, userId: null, userName: id, status: "active",
    assignedDepartment: "고객상담", assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, metadata: { tags: [id] },
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const sessions = new Map(originals.map((session) => [session.id, structuredClone(session)]));
  const inputs = requests.map(({ id, content }) => ({
    name: id, contact: "000-0000-0000", title: content, content,
    category: "일반민원", department: "영업기획처", receptionType: "콜센터" as const,
  }));
  const petitions = inputs.map((input, index) => ({
    ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const expectedUpdate = (index: number) => ({
    status: "converted_to_petition",
    metadata: { ...originals[index].metadata, convertedPetitionId: petitions[index].id },
  });
  const created: string[] = [];
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
    const request = requests.find((entry) => entry.id === id);
    assert.ok(request);
    return [{
      id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: request.content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const index = inputs.findIndex((entry) => entry.content === input.content);
    assert.notEqual(index, -1);
    assert.deepEqual(input, inputs[index]);
    if (index !== 0) {
      requests[index].entered.resolve();
      await requests[index].release.promise;
    }
    created.push(requests[index].id);
    return petitions[index];
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const index = requests.findIndex((entry) => entry.id === id);
    assert.notEqual(index, -1);
    assert.ok(created.includes(id));
    assert.deepEqual(updates, expectedUpdate(index));
    if (index === 0) {
      requests[index].entered.resolve();
      await requests[index].release.promise;
    }
    const updated = { ...originals[index], ...updates };
    sessions.set(id, updated);
    return updated;
  });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  t.after(() => requests.forEach((request) => request.release.resolve()));
  const send = async (index: number) => {
    const response = await fetch(`${baseUrl}/sessions/${requests[index].id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: inputs[index].name, contact: inputs[index].contact }),
    });
    return { status: response.status, body: await response.json() };
  };
  const pending = requests.map((request, index) => {
    const response = send(index).finally(() => { request.settled = true; });
    void response.catch(() => {});
    return response;
  });
  await Promise.all(requests.map((request) => request.entered.promise));
  const assertMixedStages = () => {
    assert.deepEqual(created, [requests[0].id], "Only the first petition has finished creation");
    assert.equal(createPetition.mock.callCount(), 3);
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
      [[requests[0].id, expectedUpdate(0)]]);
    assert.equal(getChatSession.mock.callCount(), 3);
    assert.equal(getChatMessagesBySession.mock.callCount(), 3);
    assert.deepEqual(requests.map((request) => request.settled), [false, false, false]);
    for (const [index, request] of requests.entries()) {
      assert.deepEqual(sessions.get(request.id), originals[index]);
    }
  };
  assertMixedStages();
  for (let burst = 0; burst < 2; burst++) {
    const responses = await Promise.all(Array.from({ length: 4 }, () => send(0)));
    for (const response of responses) {
      assert.deepEqual(response, {
        status: 409, body: { error: "Chat session conversion already in progress" },
      });
    }
    assertMixedStages();
  }
  const order = [2, 0, 1];
  for (const [position, index] of order.entries()) {
    requests[index].release.resolve();
    assert.deepEqual(await pending[index], {
      status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      },
    });
    assert.deepEqual(sessions.get(requests[index].id), { ...originals[index], ...expectedUpdate(index) });
    for (const remaining of order.slice(position + 1)) {
      assert.equal(requests[remaining].settled, false);
      assert.deepEqual(sessions.get(requests[remaining].id), originals[remaining]);
    }
    assert.equal(createPetition.mock.callCount(), 3);
  }
  assert.deepEqual(requests.map((request) => request.settled), [true, true, true]);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
    [0, 2, 1].map((index) => [requests[index].id, expectedUpdate(index)]));
  assert.equal(getChatSession.mock.callCount(), 3);
  assert.equal(getChatMessagesBySession.mock.callCount(), 3);
});

for (const scenario of [
  { label: "lone high surrogate", contents: ["문의 \uD800"] },
  { label: "lone low surrogate", contents: ["\uDC00 문의"] },
  { label: "damage beyond title cutoff", contents: ["가".repeat(40) + "\uDFFF"] },
  { label: "valid pair adjacent to damage", contents: ["😀\uD800👨‍👩‍👧‍👦"] },
  { label: "reversed surrogate pair", contents: ["\uDC00\uD800"] },
  { label: "surrogates split across messages", contents: ["문의 \uD83D", "\uDE00 답변"] },
]) {
  test(`conversion rejects ${scenario.label} before writes and permits corrected source retry`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const original: ChatSession = {
      id: "damaged-unicode-session", petitionId: null, userId: null, userName: "고객",
      status: "active", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, metadata: { tags: ["original"] },
      createdAt: timestamp, updatedAt: timestamp,
    };
    let session = structuredClone(original);
    const messages: ChatMessage[] = scenario.contents.map((content, index) => ({
      id: `damaged-${index}`, sessionId: session.id, senderType: index ? "user" : "customer",
      content, senderId: null, senderName: null, messageType: "text",
      voiceData: null, aiMetadata: null, isRead: "false", createdAt: timestamp,
    }));
    const originalMessages = structuredClone(messages);
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      assert.equal(Buffer.from(input.content, "utf8").toString("utf8"), input.content);
      return {
        ...input, id: "unicode-petition", petitionNumber: "TEST-UNICODE",
        categoryMain: null, categorySub: null, categoryDetail: null,
        collaborativeDepartments: null, status: "접수", dueDate: null,
        deadlineExtensionStatus: null, rejectionRequestStatus: null,
        rejectionRequestReason: null, approvalStatus: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      };
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) => {
      session = { ...session, ...updates };
      return session;
    });
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession: async () => session,
      getChatMessagesBySession: async () => messages,
      createPetition, updateChatSession,
    }), undefined, true);
    const send = () => fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await send();
      assert.equal(response.status, 400, "Invalid source must not cause a 500 or leave a 409 lock");
      assert.deepEqual(await response.json(), {
        error: "Customer messages contain invalid Unicode",
        message: "상담 원문에 손상된 문자가 있어 민원으로 전환할 수 없습니다. 원문을 확인해 주세요.",
      });
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(session, original);
      assert.deepEqual(messages, originalMessages, "Do not silently sanitize source messages");
    }
    // Simulate a source correction outside this endpoint; valid Unicode,
    // replacement characters and decomposed text must remain byte-for-byte intact.
    const corrected = "  정상 😀 𠮷 👨‍👩‍👧‍👦 e\u0301 \uFFFD\r\n내용  ";
    messages.splice(0, messages.length, { ...originalMessages[0], content: corrected });
    const response = await send();
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.petition.content, corrected);
    assert.equal(createPetition.mock.calls[0].arguments[0].content, corrected);
    assert.equal(createPetition.mock.callCount(), 1);
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [[session.id, {
      status: "converted_to_petition",
      metadata: { tags: ["original"], convertedPetitionId: "unicode-petition" },
    }]]);
    assert.equal(session.metadata?.convertedPetitionId, result.petition.id);
  });
}

test("conversion preserves customer/user source despite lone surrogates in agent/system messages", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const original: ChatSession = {
    id: "mixed-unicode-session", petitionId: null, userId: null, userName: "고객",
    status: "active", assignedDepartment: null, assignedAgent: "agent-id",
    startedAt: timestamp, endedAt: null, metadata: { tags: ["original"] },
    createdAt: timestamp, updatedAt: timestamp,
  };
  let session = structuredClone(original);
  const customerContent = "  고객 원문 😀 e\u0301\r\n\n내용  ";
  const userContent = "\t추가 문의 𠮷 👨‍👩‍👧‍👦 \uFFFD  \n";
  const messages: ChatMessage[] = [
    { senderType: "agent", content: "상담원 \uD800 안내" },
    { senderType: "customer", content: customerContent },
    { senderType: "system", content: "시스템 \uDC00 알림" },
    { senderType: "user", content: userContent },
    { senderType: "agent", content: "추가 \uDFFF 안내" },
    { senderType: "system", content: "종료 \uDBFF 알림" },
  ].map((message, index) => ({
    ...message, id: `mixed-${index}`, sessionId: session.id,
    senderId: null, senderName: null, messageType: "text",
    voiceData: null, aiMetadata: null, isRead: "false", createdAt: timestamp,
  }));
  const originalMessages = structuredClone(messages);
  const expectedContent = `${customerContent}\n\n${userContent}`;
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => ({
    ...input, id: "mixed-unicode-petition", petitionNumber: "TEST-MIXED-UNICODE",
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) => {
    session = { ...session, ...updates };
    return session;
  });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession: async () => session,
    getChatMessagesBySession: async () => messages,
    createPetition, updateChatSession,
  }), undefined, true);

  const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.success, true);
  assert.equal(result.petition.id, "mixed-unicode-petition");
  assert.equal(result.petition.content, expectedContent);
  assert.equal(createPetition.mock.callCount(), 1);
  assert.equal(createPetition.mock.calls[0].arguments[0].content, expectedContent);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [[original.id, {
    status: "converted_to_petition",
    metadata: { ...original.metadata, convertedPetitionId: result.petition.id },
  }]]);
  assert.deepEqual(session, {
    ...original, status: "converted_to_petition",
    metadata: { ...original.metadata, convertedPetitionId: result.petition.id },
  });
  assert.deepEqual(messages, originalMessages, "Neither customer nor non-customer source may be sanitized");
});

for (const { label, padding } of [
  { label: "unmodified ID", padding: "" },
  { label: "NBSP-padded ID", padding: "\u00A0" },
  { label: "ideographic-space-padded ID", padding: "\u3000" },
]) {
  for (const [field, damage] of [
    ["name", "\uD800"], ["name", "\uDC00"],
    ["contact", "\uD800"], ["contact", "\uDC00"],
  ] as const) {
    test(`completed conversion returns existing petition with ${label} before validating damaged request ${field} ${JSON.stringify(damage)}`, async (t) => {
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
        id: `${padding}existing-identity-petition${padding}`, petitionNumber: "TEST-IDENTITY",
        name: "원래 고객", contact: "010-1234-5678", title: "원래 문의", content: "원래 문의 내용",
        category: "일반민원", department: "영업기획처", receptionType: "콜센터",
        categoryMain: null, categorySub: null, categoryDetail: null,
        collaborativeDepartments: null, status: "접수", dueDate: null,
        deadlineExtensionStatus: null, rejectionRequestStatus: null,
        rejectionRequestReason: null, approvalStatus: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      };
      const session: ChatSession = {
        id: "completed-identity-session", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: {
          convertedPetitionId: petition.id, contactInfo: petition.contact, tags: ["원래 태그"],
        },
      };
      const originalPetition = structuredClone(petition);
      const originalSession = structuredClone(session);
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) =>
        id === originalPetition.id ? petition : undefined);
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const body = {
        name: field === "name" ? `손상${damage}` : "다른 고객",
        contact: field === "contact" ? `손상${damage}` : "010-9876-5432",
      };
      for (let attempt = 1; attempt <= 2; attempt++) {
        const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        });
        assert.equal(response.status, 200, "Existing conversion takes priority over request identity validation");
        assert.deepEqual(await response.json(), {
          success: true, petition: JSON.parse(JSON.stringify(originalPetition)),
          message: "채팅 세션이 민원으로 전환되었습니다.",
        });
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [session.id]));
        assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [originalPetition.id]));
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(petition, originalPetition);
        assert.deepEqual(session, originalSession);
      }
    });
  }
}

for (const field of ["name", "contact", "metadata.contactInfo"] as const) {
  for (const damage of ["\uD800", "\uDC00", "\uDC00\uD800", "😀\uD800𠮷"]) {
    test(`conversion rejects damaged identity ${field} ${JSON.stringify(damage)} without writes`, async (t) => {
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const session: ChatSession = {
        id: "identity-session", petitionId: null, userId: null, userName: "고객",
        status: "active", assignedDepartment: null, assignedAgent: null,
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: { contactInfo: field === "metadata.contactInfo" ? damage : "010-1234-5678" },
      };
      const original = structuredClone(session);
      const body = {
        name: field === "name" ? damage : "정상 고객",
        contact: field === "contact" ? damage : "010-9876-5432",
      };
      const createPetition = t.mock.fn(async (data: Parameters<AiccStorage["createPetition"]>[0]) =>
        ({ id: "identity-petition", ...data }) as Awaited<ReturnType<AiccStorage["createPetition"]>>);
      const updateChatSession = t.mock.fn(async (_id: string, updates: Partial<ChatSession>) =>
        Object.assign(session, updates));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession: async () => session,
        getChatMessagesBySession: async () => [{
          id: "message", sessionId: session.id, senderType: "customer", content: "정상 문의",
          senderId: null, senderName: null, messageType: "text", voiceData: null,
          aiMetadata: null, isRead: "false", createdAt: timestamp,
        }],
        createPetition, updateChatSession,
      }), undefined, true);
      const send = () => fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await send();
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), {
          error: "Petition identity contains invalid Unicode", field,
          message: "이름 또는 연락처에 손상된 문자가 있어 민원으로 전환할 수 없습니다. 해당 값을 확인해 주세요.",
        });
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(session, original);
      }
      const valid = "  정상 😀 𠮷 👨‍👩‍👧‍👦 e\u0301 \uFFFD  ";
      body.name = valid;
      body.contact = valid;
      session.metadata = { contactInfo: valid };
      const response = await send();
      assert.equal(response.status, 201);
      assert.equal(createPetition.mock.callCount(), 1);
      assert.equal(createPetition.mock.calls[0].arguments[0].name, valid);
      assert.equal(createPetition.mock.calls[0].arguments[0].contact, valid);
      assert.equal(updateChatSession.mock.callCount(), 1);
      assert.equal(session.metadata?.contactInfo, valid);
    });
  }
}

for (const scenario of [
  { body: {}, metadata: null, name: "콜센터 고객", contact: "000-0000-0000" },
  { body: { name: "", contact: "" }, metadata: { contactInfo: "" }, name: "콜센터 고객", contact: "000-0000-0000" },
  { body: { name: null, contact: null }, metadata: { contactInfo: "연락 😀 𠮷 \uFFFD" }, name: "콜센터 고객", contact: "연락 😀 𠮷 \uFFFD" },
  { body: { name: "홍길동", contact: "010-1234-5678" }, metadata: { contactInfo: "02-123-4567" }, name: "홍길동", contact: "010-1234-5678" },
]) {
  test(`conversion preserves identity defaults and precedence ${JSON.stringify(scenario.body)}`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const session: ChatSession = {
      id: "identity-defaults", petitionId: null, userId: null, userName: "고객",
      status: "active", assignedDepartment: null, assignedAgent: null,
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: scenario.metadata,
    };
    const createPetition = t.mock.fn(async (data: Parameters<AiccStorage["createPetition"]>[0]) =>
      ({ id: "defaults-petition", ...data }) as Awaited<ReturnType<AiccStorage["createPetition"]>>);
    const updateChatSession = t.mock.fn(async () => session);
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession: async () => session,
      getChatMessagesBySession: async () => [{
        id: "message", sessionId: session.id, senderType: "customer", content: "문의",
        senderId: null, senderName: null, messageType: "text", voiceData: null,
        aiMetadata: null, isRead: "false", createdAt: timestamp,
      }],
      createPetition, updateChatSession,
    }), undefined, true);
    const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(scenario.body),
    });
    assert.equal(response.status, 201);
    assert.equal(createPetition.mock.callCount(), 1);
    assert.equal(createPetition.mock.calls[0].arguments[0].name, scenario.name);
    assert.equal(createPetition.mock.calls[0].arguments[0].contact, scenario.contact);
    assert.deepEqual(updateChatSession.mock.calls[0].arguments, [session.id, {
      status: "converted_to_petition",
      metadata: { ...scenario.metadata, convertedPetitionId: "defaults-petition" },
    }]);
  });
}

for (const pausedStage of ["lookup", "create", "update"] as const) {
  test(`concurrent conversion while ${pausedStage} is pending creates only one petition`, { timeout: 10000 }, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    let session: ChatSession = {
      id: "concurrent-conversion", petitionId: null, userId: null, userName: null,
      status: "active", assignedDepartment: null, assignedAgent: null,
      startedAt: timestamp, endedAt: null, metadata: null,
      createdAt: timestamp, updatedAt: timestamp,
    };
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    t.after(() => release());
    const pause = async (stage: typeof pausedStage) => {
      if (stage === pausedStage) { enter(); await gate; }
    };
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => {
      await pause("lookup");
      return session;
    });
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async () => [{
      id: "message", sessionId: session.id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: "환불 요청", voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }]);
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      await pause("create");
      return {
        ...input, id: "only-petition", petitionNumber: "TEST-001",
        categoryMain: null, categorySub: null, categoryDetail: null,
        collaborativeDepartments: null, status: "접수", dueDate: null,
        deadlineExtensionStatus: null, rejectionRequestStatus: null,
        rejectionRequestReason: null, approvalStatus: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      };
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) => {
      await pause("update");
      session = { ...session, ...updates };
      return session;
    });
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const convert = () => fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    const first = convert();
    await entered;
    try {
      const concurrent = await convert();
      assert.equal(concurrent.status, 409);
      assert.deepEqual(await concurrent.json(), { error: "Chat session conversion already in progress" });
      assert.equal(getChatSession.mock.callCount(), 1);
    } finally {
      release();
    }
    const success = await first;
    assert.equal(success.status, 201);
    assert.equal((await success.json()).petition.id, "only-petition");
    assert.equal(createPetition.mock.callCount(), 1);
    assert.equal(updateChatSession.mock.callCount(), 1);
    assert.equal(getChatMessagesBySession.mock.callCount(), 1);
    assert.equal(session.metadata?.convertedPetitionId, "only-petition");
  });
}

test("disconnect during conversion status save keeps the lock until the original petition is linked", {
  timeout: 10000,
}, async (t) => {
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
  };
  const entered = deferred();
  const gate = deferred();
  const disconnected = deferred();
  const completed = deferred();
  const timestamp = new Date("2026-01-01T00:00:00Z");
  const original: ChatSession = {
    id: "disconnect-status-save", petitionId: null, userId: null, userName: null,
    status: "active", assignedDepartment: null, assignedAgent: null,
    startedAt: timestamp, endedAt: null, metadata: { tags: ["preserve"] },
    createdAt: timestamp, updatedAt: timestamp,
  };
  let session = structuredClone(original);
  const savedPetitions: Awaited<ReturnType<AiccStorage["createPetition"]>>[] = [];
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async () => [{
    id: "message", sessionId: session.id, senderType: "customer", senderId: null,
    senderName: null, messageType: "text", content: "환불 요청", voiceData: null,
    aiMetadata: null, isRead: "false", createdAt: timestamp,
  }]);
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const petition = {
      ...input, id: `saved-petition-${savedPetitions.length + 1}`, petitionNumber: "TEST-001",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    };
    savedPetitions.push(petition);
    return petition;
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (_id, updates) => {
    entered.resolve();
    await gate.promise;
    session = { ...session, ...updates };
    return session;
  });
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) =>
    savedPetitions.find((petition) => petition.id === id));
  const app = express();
  app.use(express.json());
  let firstRequest = true;
  app.use((req, res, next) => {
    req.isAuthenticated = () => true;
    req.user = activeAgent("admin-id");
    if (firstRequest) {
      firstRequest = false;
      observeDisconnectedResponse(res, disconnected, completed, () => {});
    }
    next();
  });
  app.use("/api/aicc", createAiccRouter(createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession, getPetition,
  })));
  const server = app.listen(0);
  teardownDisconnectServer(t, server, () => gate.resolve());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const url = `http://127.0.0.1:${address.port}/api/aicc/sessions/${session.id}/convert-to-petition`;
  const first = disconnectablePost(t, url);
  first.client.end("{}");
  await entered.promise;
  assert.equal(createPetition.mock.callCount(), 1, "Creation finished before status saving paused");
  assert.equal(savedPetitions.length, 1);
  assert.deepEqual(session, original, "Only the session update is held");
  await first.disconnect(disconnected.promise);

  const convert = () => fetch(url, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    signal: AbortSignal.timeout(5000),
  });
  const duplicate = await convert();
  assert.equal(duplicate.status, 409);
  assert.deepEqual(await duplicate.json(), { error: "Chat session conversion already in progress" });
  assert.equal(createPetition.mock.callCount(), 1);
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.equal(getChatSession.mock.callCount(), 1);
  assert.equal(getChatMessagesBySession.mock.callCount(), 1);
  assert.equal(getPetition.mock.callCount(), 0);
  assert.deepEqual(session, original);

  gate.resolve();
  await completed.promise;
  const updates = {
    status: "converted_to_petition",
    metadata: { ...original.metadata, convertedPetitionId: savedPetitions[0].id },
  };
  assert.deepEqual(session, { ...original, ...updates });
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [[session.id, updates]]);
  const retry = await convert();
  assert.equal(retry.status, 200, "The completed conversion releases its lock and returns the original petition");
  assert.deepEqual(await retry.json(), {
    success: true, petition: JSON.parse(JSON.stringify(savedPetitions[0])),
    message: "채팅 세션이 민원으로 전환되었습니다.",
  });
  assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), [[savedPetitions[0].id]]);
  assert.equal(createPetition.mock.callCount(), 1);
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.equal(getChatMessagesBySession.mock.callCount(), 1);
});

for (const { pausedStage, completionIndices } of [
  { pausedStage: "save", completionIndices: [1, 0] },
  { pausedStage: "messages", completionIndices: [0, 1] },
  { pausedStage: "messages", completionIndices: [1, 0] },
] as const) {
test(`long multiline customer conversions keep normalized titles and original content isolated when concurrent ${pausedStage} finish in order ${completionIndices.join(",")}`, {
  timeout: 10_000,
}, async (t) => {
  function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((complete) => { resolve = complete; });
    return { promise, resolve };
  }

  const timestamp = new Date("2026-01-01T00:00:00Z");
  const requests = ["first", "second"].map((key) => ({
    id: `${key}-conversion`,
    name: `${key} customer`,
    contact: key === "first" ? "000-1111-1111" : "000-2222-2222",
    content: ` \t\n ${key} customer opening\nline two with details\n\n${key} user follow-up\nwith another line\n\n${key} customer final request\n\n${key} user final clarification \t\n `,
    title: key === "first" ? "first customer opening line tw..." : "second customer opening line t...",
    messages: [
      { senderType: "agent", content: `${key} agent greeting excluded` },
      { senderType: "customer", content: ` \t\n ${key} customer opening\nline two with details` },
      { senderType: "user", content: `${key} user follow-up\nwith another line` },
      { senderType: "agent", content: `${key} agent advice excluded` },
      { senderType: "customer", content: `${key} customer final request` },
      { senderType: "user", content: `${key} user final clarification \t\n ` },
      { senderType: "agent", content: `${key} agent farewell excluded` },
    ],
    petitionId: `${key}-petition`,
    entered: deferred(),
    save: deferred(),
    responded: false,
  }));
  const [first, second] = requests;
  for (const request of requests) {
    const opening = request.messages.find((message) => message.senderType === "customer")!.content;
    assert.ok(opening.replace(/\n/g, " ").trim().length > 30,
      "Each consultation must independently exercise truncation of a long customer opening");
    assert.notEqual(request.content, request.content.trim(),
      "Whitespace must remain in the content while title generation trims it");
  }
  assert.notEqual(first.title, second.title, "Distinct titles must expose cross-session contamination");
  const originals: ChatSession[] = requests.map((request) => ({
    id: request.id, petitionId: null, userId: null, userName: request.name,
    status: "active", assignedDepartment: null, assignedAgent: null,
    startedAt: timestamp, endedAt: null,
    metadata: { initialQuery: request.content, tags: [request.id] },
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const sessions = new Map(originals.map((session) => [session.id, structuredClone(session)]));
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
    const request = requests.find((candidate) => candidate.id === id);
    assert.ok(request, `Unexpected message lookup: ${id}`);
    if (pausedStage === "messages") {
      request.entered.resolve();
      await request.save.promise;
    }
    return request.messages.map((message, index) => ({
      id: `message-${id}-${index}`, sessionId: id, senderType: message.senderType, senderId: null,
      senderName: null, messageType: "text", content: message.content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }));
  });
  const expectedInputs = requests.map((request) => ({
    name: request.name, contact: request.contact, title: request.title,
    content: request.content, category: "일반민원", department: "영업기획처",
    receptionType: "콜센터",
  }));
  const petitions = expectedInputs.map((input, index) => ({
    ...input, id: requests[index].petitionId, petitionNumber: `TEST-${index}`,
    categoryMain: null, categorySub: null, categoryDetail: null,
    collaborativeDepartments: null, status: "접수", dueDate: null,
    deadlineExtensionStatus: null, rejectionRequestStatus: null,
    rejectionRequestReason: null, approvalStatus: "pending",
    createdAt: timestamp, updatedAt: timestamp,
  }));
  const completionOrder: string[] = [];
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    const index = requests.findIndex((request) => request.content === input.content);
    assert.notEqual(index, -1, "Petition content must come from a URL session");
    assert.deepEqual(input, expectedInputs[index]);
    if (pausedStage === "save") {
      requests[index].entered.resolve();
      await requests[index].save.promise;
    }
    completionOrder.push(requests[index].id);
    return petitions[index];
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const session = sessions.get(id);
    assert.ok(session, `Unexpected session update: ${id}`);
    const updated = { ...session, ...updates };
    sessions.set(id, updated);
    return updated;
  });
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
  }), undefined, true);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    for (const request of requests) request.save.resolve();
  });
  const send = async (request: typeof first) => {
    const response = await fetch(`${baseUrl}/sessions/${request.id}/convert-to-petition`, {
      method: "POST", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: request.name, contact: request.contact }),
    });
    request.responded = true;
    return { status: response.status, body: await response.json() };
  };
  // Start the second request only once the first storage operation is blocked, proving overlap
  // without relying on sleeps or the network's request scheduling.
  const firstResponse = send(first);
  void firstResponse.catch(() => {});
  await first.entered.promise;
  const secondResponse = send(second);
  void secondResponse.catch(() => {});
  await second.entered.promise;
  assert.deepEqual(
    createPetition.mock.calls.map((call) => call.arguments),
    pausedStage === "save" ? expectedInputs.map((input) => [input]) : [],
  );
  assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), [[first.id], [second.id]]);
  assert.equal(updateChatSession.mock.callCount(), 0);
  assert.equal(first.responded, false);
  assert.equal(second.responded, false);

  const expectedResponse = (index: number) => ({
    status: 201,
    body: {
      success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    },
  });
  const expectedUpdate = (index: number) => ({
    status: "converted_to_petition",
    metadata: { ...originals[index].metadata, convertedPetitionId: requests[index].petitionId },
  });
  const responses = [firstResponse, secondResponse];
  const [early, late] = completionIndices;
  requests[early].save.resolve();
  assert.deepEqual(await responses[early], expectedResponse(early));
  assert.equal(requests[late].responded, false, "The other request must remain blocked on its own gate");
  assert.deepEqual(sessions.get(requests[late].id), originals[late], "The other consultation must remain unchanged");
  assert.deepEqual(sessions.get(requests[early].id), { ...originals[early], ...expectedUpdate(early) });
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [[requests[early].id, expectedUpdate(early)]]);
  if (pausedStage === "messages") {
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments), [[expectedInputs[early]]]);
  }

  if (pausedStage === "save") {
    // Completing B must release only B's lock, not A's pending creation.
    const duplicate = await fetch(`${baseUrl}/sessions/${requests[late].id}/convert-to-petition`, {
      method: "POST", signal: AbortSignal.timeout(2_000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: requests[late].name, contact: requests[late].contact }),
    });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(await duplicate.json(), { error: "Chat session conversion already in progress" });
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [[first.id], [second.id]]);
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), [[first.id], [second.id]]);
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
      expectedInputs.map((input) => [input]), "The duplicate must not create another petition");
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
      [[requests[early].id, expectedUpdate(early)]]);
    assert.equal(requests[late].responded, false, "A must still be waiting for its save");
    assert.deepEqual(sessions.get(requests[late].id), originals[late]);
  }

  requests[late].save.resolve();
  assert.deepEqual(await responses[late], expectedResponse(late));
  assert.deepEqual(completionOrder, completionIndices.map((index) => requests[index].id));
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
    completionIndices.map((index) => [requests[index].id, expectedUpdate(index)]));
  if (pausedStage === "messages") {
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
      completionIndices.map((index) => [expectedInputs[index]]));
  }
  for (const [index, request] of requests.entries()) {
    assert.deepEqual(sessions.get(request.id), { ...originals[index], ...expectedUpdate(index) });
    const savedInput = createPetition.mock.calls.find((call) => call.arguments[0].name === request.name)!.arguments[0];
    assert.equal(savedInput.content, request.content, "Customer/user messages must retain their order and exact newlines");
    assert.equal(savedInput.title, request.title, "Each title must use its own consultation's first 30 characters");
    assert.equal(savedInput.title.length, 33, "The 30-character title prefix must be followed by an ellipsis");
    assert.equal(savedInput.title, savedInput.title.trim(), "Title generation must trim leading whitespace before truncation");
    assert.ok(savedInput.title.endsWith("..."), "Long titles must end with exactly the expected ellipsis");
    assert.ok(!savedInput.title.includes("\n"), "Title newlines must be normalized to spaces");
    const excludedMessages = [
      ...request.messages.filter((message) => message.senderType === "agent"),
      ...requests[1 - index].messages,
    ];
    for (const message of excludedMessages) {
      assert.ok(!savedInput.content.includes(message.content), `Unexpected message in ${request.id}: ${message.content}`);
    }
  }
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [[first.id], [second.id]]);
  assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), [[first.id], [second.id]]);
  assert.equal(createPetition.mock.callCount(), 2);
});
}

for (const lookupOutcome of ["failure", "empty"] as const) {
for (const completionOrder of ["failure-first", "success-first"] as const) {
  test(`message lookup ${lookupOutcome} isolates concurrent conversions and releases retry lock (${completionOrder})`, { timeout: 10000 }, async (t) => {
    function deferred() {
      let resolve!: () => void;
      const promise = new Promise<void>((complete) => { resolve = complete; });
      return { promise, resolve };
    }
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const requests = ["failing", "healthy"].map((key, index) => ({
      id: `${key}-lookup-conversion`, name: `${key} customer`,
      contact: `000-0000-000${index}`, content: `${key} message`,
      entered: deferred(), release: deferred(), responded: false,
    }));
    const [failing, healthy] = requests;
    const originals: ChatSession[] = requests.map((request) => ({
      id: request.id, petitionId: null, userId: null, userName: request.name,
      status: "active", assignedDepartment: null, assignedAgent: null,
      startedAt: timestamp, endedAt: null,
      metadata: { tags: [request.id], contactInfo: request.contact },
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = new Map(originals.map((session) => [session.id, structuredClone(session)]));
    const inputs = requests.map((request) => ({
      name: request.name, contact: request.contact, title: request.content,
      content: request.content, category: "일반민원", department: "영업기획처",
      receptionType: "콜센터",
    }));
    const petitions = inputs.map((input, index) => ({
      ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const lookupError = new Error("Injected message lookup failure");
    let failLookup = true;
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => sessions.get(id));
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
      const request = requests.find((entry) => entry.id === id);
      assert.ok(request, `Unexpected message lookup: ${id}`);
      request.entered.resolve();
      await request.release.promise;
      if (id === failing.id && failLookup) {
        if (lookupOutcome === "empty") return [];
        throw lookupError;
      }
      return [{
        id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
        senderName: null, messageType: "text", content: request.content, voiceData: null,
        aiMetadata: null, isRead: "false", createdAt: timestamp,
      }];
    });
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      const index = inputs.findIndex((expected) => expected.content === input.content);
      assert.notEqual(index, -1);
      assert.deepEqual(input, inputs[index]);
      return petitions[index];
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      const session = sessions.get(id);
      assert.ok(session);
      const updated = { ...session, ...updates };
      sessions.set(id, updated);
      return updated;
    });
    const consoleError = t.mock.method(console, "error", () => {});
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      requests.forEach((request) => request.release.resolve());
    });
    const send = async (request: typeof failing) => {
      const response = await fetch(`${baseUrl}/sessions/${request.id}/convert-to-petition`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: request.name, contact: request.contact }),
      });
      request.responded = true;
      return { status: response.status, body: await response.json() };
    };
    const failedResponse = send(failing);
    void failedResponse.catch(() => {});
    await failing.entered.promise;
    const healthyResponse = send(healthy);
    void healthyResponse.catch(() => {});
    await healthy.entered.promise;
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.equal(failing.responded, false);
    assert.equal(healthy.responded, false);

    const expectedSuccess = (index: number) => ({
      status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      },
    });
    const expectedUpdate = (index: number) => ({
      status: "converted_to_petition",
      metadata: { ...originals[index].metadata, convertedPetitionId: petitions[index].id },
    });
    const assertFailure = async () => {
      failing.release.resolve();
      assert.deepEqual(await failedResponse, lookupOutcome === "empty" ? {
        status: 400, body: { error: "No messages found in this session" },
      } : {
        status: 500, body: { error: "Failed to convert chat session to petition" },
      });
      assert.deepEqual(sessions.get(failing.id), originals[0]);
    };
    const assertSuccess = async () => {
      healthy.release.resolve();
      assert.deepEqual(await healthyResponse, expectedSuccess(1));
      assert.deepEqual(sessions.get(healthy.id), { ...originals[1], ...expectedUpdate(1) });
    };
    if (completionOrder === "failure-first") {
      await assertFailure();
      assert.equal(healthy.responded, false);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(sessions.get(healthy.id), originals[1]);
      await assertSuccess();
    } else {
      await assertSuccess();
      assert.equal(failing.responded, false);
      assert.deepEqual(sessions.get(failing.id), originals[0]);
      await assertFailure();
    }
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments), [[inputs[1]]]);
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [
      [healthy.id, expectedUpdate(1)],
    ]);
    assert.deepEqual(consoleError.mock.calls.map((call) => call.arguments), lookupOutcome === "empty" ? [] : [
      ["Failed to convert chat session to petition:", lookupError],
    ]);

    failLookup = false;
    assert.deepEqual(await send(failing), expectedSuccess(0), "Retry must not retain the failed conversion lock");
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments), [[inputs[1]], [inputs[0]]]);
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [
      [healthy.id, expectedUpdate(1)], [failing.id, expectedUpdate(0)],
    ]);
    for (const [index, request] of requests.entries()) {
      assert.deepEqual(sessions.get(request.id), { ...originals[index], ...expectedUpdate(index) });
    }
    const expectedLookups = [[failing.id], [healthy.id], [failing.id]];
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), expectedLookups);
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), expectedLookups);
    assert.equal(consoleError.mock.callCount(), lookupOutcome === "empty" ? 0 : 1);
  });
}
}

for (const scenario of [
  { name: "non-customer messages", blankMessage: undefined },
  ...petitionConversionRejectionScenarios.filter((scenario) => scenario.blankMessage),
]) {
for (const completionOrder of ["no-customer-first", "healthy-first"] as const) {
  test(`${scenario.name} isolate concurrent conversions and allow retry (${completionOrder})`, { timeout: 10000 }, async (t) => {
    function deferred() {
      let resolve!: () => void;
      const promise = new Promise<void>((complete) => { resolve = complete; });
      return { promise, resolve };
    }
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const requests = ["no-customer", "healthy"].map((key) => ({
      id: `${key}-conversion`, name: `${key} customer`, contact: `${key}-contact`,
      content: `${key} customer message`, entered: deferred(), release: deferred(), responded: false,
    }));
    const [missing, healthy] = requests;
    const originals: ChatSession[] = requests.map((request) => ({
      id: request.id, petitionId: null, userId: null, userName: request.name,
      status: "active", assignedDepartment: null, assignedAgent: null,
      startedAt: timestamp, endedAt: null, metadata: { tags: [request.id] },
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = new Map(originals.map((session) => [session.id, structuredClone(session)]));
    const message = (id: string, senderType: string, content: string): ChatMessage => ({
      id: `${id}-${senderType}`, sessionId: id, senderType, senderId: null,
      senderName: null, messageType: "text", content, voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    });
    const messages = new Map(requests.map((request) => [
      request.id, [
        message(request.id, "agent", `${request.id} agent-only text`),
        message(request.id, "system", `${request.id} system-only text`),
        ...(request === healthy ? [message(request.id, "customer", request.content)] : []),
        ...(request === missing && scenario.blankMessage
          ? [message(request.id, scenario.blankMessage.senderType, scenario.blankMessage.content)]
          : []),
      ],
    ]));
    const initialCustomerMessages = messages.get(missing.id)!.filter((entry) =>
      entry.senderType === "customer" || entry.senderType === "user");
    assert.equal(initialCustomerMessages.length, scenario.blankMessage ? 1 : 0,
      "blank customer/user speech must be distinct from absent customer speech");
    assert.ok(initialCustomerMessages.every((entry) => entry.content.trim() === ""));
    const inputs = requests.map((request) => ({
      name: request.name, contact: request.contact, title: request.content,
      content: request === missing && scenario.blankMessage
        ? `${scenario.blankMessage.content}\n\n${request.content}`
        : request.content,
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    }));
    const petitions = inputs.map((input, index) => ({
      ...input, id: `petition-${requests[index].id}`, petitionNumber: `TEST-${index}`,
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
      const request = requests.find((entry) => entry.id === id);
      assert.ok(request);
      request.entered.resolve();
      await request.release.promise;
      return messages.get(id)!;
    });
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      const index = inputs.findIndex((expected) => expected.content === input.content);
      assert.notEqual(index, -1);
      assert.deepEqual(input, inputs[index]);
      return petitions[index];
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      const session = sessions.get(id);
      assert.ok(session);
      const updated = { ...session, ...updates };
      sessions.set(id, updated);
      return updated;
    });
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession: async (id) => sessions.get(id),
      getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      requests.forEach((request) => request.release.resolve());
    });
    const send = async (request: typeof missing) => {
      const response = await fetch(`${baseUrl}/sessions/${request.id}/convert-to-petition`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: request.name, contact: request.contact }),
      });
      request.responded = true;
      return { status: response.status, body: await response.json() };
    };
    const pending = requests.map((request) => {
      const response = send(request);
      void response.catch(() => {});
      return response;
    });
    await Promise.all(requests.map((request) => request.entered.promise));
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.ok(requests.every((request) => !request.responded));
    const expectedSuccess = (index: number) => ({
      status: 201, body: {
        success: true, petition: JSON.parse(JSON.stringify(petitions[index])),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      },
    });
    const expectedUpdate = (index: number) => ({
      status: "converted_to_petition",
      metadata: { ...originals[index].metadata, convertedPetitionId: petitions[index].id },
    });
    const order = completionOrder === "no-customer-first" ? [0, 1] : [1, 0];
    for (const [position, index] of order.entries()) {
      requests[index].release.resolve();
      assert.deepEqual(await pending[index], index === 0 ? {
        status: 400, body: { error: "No customer messages found in this session" },
      } : expectedSuccess(1));
      const healthyFinished = healthy.responded;
      assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
        healthyFinished ? [[inputs[1]]] : []);
      assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
        healthyFinished ? [[healthy.id, expectedUpdate(1)]] : []);
      assert.deepEqual(sessions.get(missing.id), originals[0]);
      if (position === 0) {
        assert.equal(requests[order[1]].responded, false);
        assert.deepEqual(sessions.get(requests[order[1]].id), originals[order[1]]);
      }
    }
    messages.get(missing.id)!.push({
      ...message(missing.id, scenario.blankMessage?.senderType ?? "customer", missing.content),
      id: `${missing.id}-retry-message`,
    });
    assert.deepEqual(await send(missing), expectedSuccess(0), "400 must release the conversion lock");
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments), [[inputs[1]], [inputs[0]]]);
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [
      [healthy.id, expectedUpdate(1)], [missing.id, expectedUpdate(0)],
    ]);
    for (const [index, request] of requests.entries()) {
      assert.deepEqual(sessions.get(request.id), { ...originals[index], ...expectedUpdate(index) });
      assert.equal(getChatMessagesBySession.mock.calls.filter((call) =>
        call.arguments[0] === request.id).length, index === 0 ? 2 : 1);
    }
  });
}
}

for (const contactScenario of [
  "both omitted", "one explicit", "one missing default", "explicit with fallback",
  "both empty", "both null", "empty and null",
] as const) {
for (const completionIndices of [[0, 1], [1, 0]] as const) {
  const hasExplicitContact = contactScenario === "one explicit" || contactScenario === "explicit with fallback";
  const hasMissingDefault = contactScenario === "one missing default" || contactScenario === "explicit with fallback";
  const description = contactScenario === "both omitted"
    ? "omitted request contacts keep each session's default contact"
    : contactScenario === "both empty"
    ? "explicit empty-string contacts keep each session's default contact"
    : contactScenario === "both null"
    ? "explicit null contacts keep each session's default contact"
    : contactScenario === "empty and null"
    ? "mixed empty-string and null contacts keep each session's default contact"
    : contactScenario === "explicit with fallback"
    ? "a contactless session keeps the final fallback isolated from another request's explicit contact"
    : contactScenario === "one missing default"
    ? "omitted request contacts keep the fallback isolated from the other session's contact"
    : "mixed request contacts prioritize the explicit contact and retain the other session's default contact";
  test(`${description} when concurrent message lookups finish in order ${completionIndices.join(",")}`, {
    timeout: 10_000,
  }, async (t) => {
    function deferred() {
      let resolve!: () => void;
      const promise = new Promise<void>((complete) => { resolve = complete; });
      return { promise, resolve };
    }

    const timestamp = new Date("2026-01-01T00:00:00Z");
    const requests = ["first", "second"].map((key, index) => ({
      id: `${key}-default-contact`,
      contact: index === 0 ? "000-1111-1111"
        : hasMissingDefault ? undefined : "000-2222-2222",
      expectedContact: index === 0
        ? hasExplicitContact ? "000-3333-3333" : "000-1111-1111"
        : hasMissingDefault ? "000-0000-0000" : "000-2222-2222",
      requestContact: contactScenario === "both empty" ? ""
        : contactScenario === "both null" ? null
        : contactScenario === "empty and null" ? (index === 0 ? "" : null)
        : hasExplicitContact && index === 0 ? "000-3333-3333" : undefined,
      content: `${key} customer request`,
      entered: deferred(),
      gate: deferred(),
      responded: false,
    }));
    const originals: ChatSession[] = requests.map((request) => ({
      id: request.id, petitionId: null, userId: null, userName: null,
      status: "active", assignedDepartment: null, assignedAgent: null,
      startedAt: timestamp, endedAt: null,
      metadata: request.contact === undefined ? {} : { contactInfo: request.contact },
      createdAt: timestamp, updatedAt: timestamp,
    }));
    const sessions = new Map(originals.map((session) => [session.id, structuredClone(session)]));
    const expectedInputs = requests.map((request) => ({
      name: "콜센터 고객", contact: request.expectedContact, title: request.content,
      content: request.content, category: "일반민원", department: "영업기획처",
      receptionType: "콜센터",
    }));
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
      const request = requests.find((candidate) => candidate.id === id);
      assert.ok(request, `Unexpected message lookup: ${id}`);
      request.entered.resolve();
      await request.gate.promise;
      return [{
        id: `message-${id}`, sessionId: id, senderType: "customer", senderId: null,
        senderName: null, messageType: "text", content: request.content, voiceData: null,
        aiMetadata: null, isRead: "false", createdAt: timestamp,
      }];
    });
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      const index = requests.findIndex((request) => request.content === input.content);
      assert.notEqual(index, -1);
      assert.deepEqual(input, expectedInputs[index]);
      return { ...input, id: `petition-${requests[index].id}` } as Awaited<ReturnType<AiccStorage["createPetition"]>>;
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      const session = sessions.get(id);
      assert.ok(session);
      const updated = { ...session, ...updates };
      sessions.set(id, updated);
      return updated;
    });
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession: async (id) => sessions.get(id),
      getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      for (const request of requests) request.gate.resolve();
    });
    const send = async (request: typeof requests[number]) => {
      const response = await fetch(`${baseUrl}/sessions/${request.id}/convert-to-petition`, {
        method: "POST", signal: controller.signal,
        headers: { "content-type": "application/json" },
        // Only undefined is omitted; empty strings and null are sent explicitly.
        body: JSON.stringify(request.requestContact === undefined ? {} : { contact: request.requestContact }),
      });
      const body = await response.json();
      request.responded = true;
      return { status: response.status, body };
    };
    const firstResponse = send(requests[0]);
    void firstResponse.catch(() => {});
    await requests[0].entered.promise;
    const secondResponse = send(requests[1]);
    void secondResponse.catch(() => {});
    await requests[1].entered.promise;
    assert.equal(createPetition.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.deepEqual(requests.map((request) => request.responded), [false, false]);

    const responses = [firstResponse, secondResponse];
    for (const [position, index] of completionIndices.entries()) {
      requests[index].gate.resolve();
      assert.deepEqual(await responses[index], {
        status: 201,
        body: {
          success: true,
          petition: { ...expectedInputs[index], id: `petition-${requests[index].id}` },
          message: "채팅 세션이 민원으로 전환되었습니다.",
        },
      });
      const completed = completionIndices.slice(0, position + 1);
      assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments),
        completed.map((i) => [expectedInputs[i]]));
      assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments),
        completed.map((i) => [requests[i].id, {
          status: "converted_to_petition",
          metadata: { ...originals[i].metadata, convertedPetitionId: `petition-${requests[i].id}` },
        }]));
      if (position === 0) {
        const pending = completionIndices[1];
        assert.equal(requests[pending].responded, false);
        assert.deepEqual(sessions.get(requests[pending].id), originals[pending]);
      }
    }
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments),
      requests.map((request) => [request.id]));
    assert.equal(createPetition.mock.callCount(), 2);
  });
}
}

test("lost success response after both saves returns the existing petition on retry", { timeout: 10000 }, async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00Z");
  let session: ChatSession = {
    id: "lost-conversion-response", petitionId: null, userId: null, userName: null,
    status: "active", assignedDepartment: null, assignedAgent: null,
    startedAt: timestamp, endedAt: null, metadata: { tags: ["환불"] },
    createdAt: timestamp, updatedAt: timestamp,
  };
  const savedPetitions: Awaited<ReturnType<AiccStorage["createPetition"]>>[] = [];
  const order: string[] = [];
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) => {
    assert.equal(id, session.id);
    order.push("session");
    return structuredClone(session);
  });
  const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async () => {
    order.push("messages");
    return [{
      id: "message", sessionId: session.id, senderType: "customer", senderId: null,
      senderName: null, messageType: "text", content: "환불 요청", voiceData: null,
      aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
  });
  const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
    order.push("create");
    const petition = {
      ...input, id: `saved-petition-${savedPetitions.length + 1}`, petitionNumber: "TEST-001",
      categoryMain: null, categorySub: null, categoryDetail: null,
      collaborativeDepartments: null, status: "접수", dueDate: null,
      deadlineExtensionStatus: null, rejectionRequestStatus: null,
      rejectionRequestReason: null, approvalStatus: "pending",
      createdAt: timestamp, updatedAt: timestamp,
    };
    savedPetitions.push(petition);
    return structuredClone(petition);
  });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    assert.equal(id, session.id);
    order.push("update");
    session = { ...session, ...structuredClone(updates) };
    return structuredClone(session);
  });
  const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
    order.push("petition");
    assert.equal(id, savedPetitions[0].id);
    return structuredClone(savedPetitions.find((petition) => petition.id === id));
  });
  let lostBody: unknown;
  const baseUrl = await startTestServer(t, createTestStorage({
    getChatSession, getChatMessagesBySession, createPetition, updateChatSession, getPetition,
  }), undefined, true, (body) => {
    order.push("drop-response");
    lostBody = body;
  });
  const convert = () => fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  });

  await assert.rejects(convert(), /fetch failed/);
  assert.deepEqual(order, ["session", "messages", "create", "update", "drop-response"]);
  assert.equal(session.status, "converted_to_petition");
  assert.deepEqual(session.metadata, { tags: ["환불"], convertedPetitionId: savedPetitions[0].id });
  const committedSession = structuredClone(session);
  const expected = {
    success: true, petition: JSON.parse(JSON.stringify(savedPetitions[0])),
    message: "채팅 세션이 민원으로 전환되었습니다.",
  };
  assert.deepEqual(JSON.parse(JSON.stringify(lostBody)), expected);
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await convert();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), expected);
  }
  assert.equal(savedPetitions.length, 1);
  assert.equal(createPetition.mock.callCount(), 1);
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.equal(getChatMessagesBySession.mock.callCount(), 1);
  assert.equal(getPetition.mock.callCount(), 2);
  assert.deepEqual(session, committedSession);
  assert.deepEqual(order.slice(5), ["session", "petition", "session", "petition"]);
});

for (const field of ["name", "contact"] as const) {
  for (const damage of ["\uD800", "\uDC00"]) {
    test(`missing converted petition takes precedence over damaged request ${field} ${JSON.stringify(damage)}`, async (t) => {
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const session: ChatSession = {
        id: "missing-identity-session", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: {
          convertedPetitionId: "missing-identity-petition",
          contactInfo: "010-1234-5678", tags: ["원래 태그"],
        },
      };
      const originalSession = structuredClone(session);
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async () => undefined);
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const body = {
        name: field === "name" ? damage : "정상 고객",
        contact: field === "contact" ? damage : "010-9876-5432",
      };

      for (let attempt = 1; attempt <= 2; attempt++) {
        const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: "Converted petition not found" });
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [originalSession.id]));
        assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [originalSession.metadata!.convertedPetitionId]));
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(session, originalSession);
      }
    });
  }
}

for (const field of ["name", "contact"] as const) {
  for (const damage of ["\uD800", "\uDC00"]) {
    test(`pending missing converted petition lookup rejects overlapping damaged ${field} ${JSON.stringify(damage)}`, { timeout: 10_000 }, async (t) => {
      function deferred() {
        let resolve!: () => void;
        const promise = new Promise<void>((done) => { resolve = done; });
        return { promise, resolve };
      }
      const entered = deferred();
      const release = deferred();
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const session: ChatSession = {
        id: "pending-missing-session", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: {
          convertedPetitionId: "pending-missing-petition",
          contactInfo: "010-1234-5678", tags: ["원래 태그"],
        },
      };
      const originalSession = structuredClone(session);
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async () => {
        entered.resolve();
        await release.promise;
        return undefined;
      });
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const controller = new AbortController();
      t.after(() => {
        release.resolve();
        controller.abort();
      });
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const send = async (body: { name: string; contact: string }) => {
        const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
          method: "POST", signal: controller.signal,
          headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
      };
      const damagedBody = {
        name: field === "name" ? damage : "정상 고객",
        contact: field === "contact" ? damage : "010-9876-5432",
      };
      const assertUnchanged = (lookups: number) => {
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: lookups }, () => [originalSession.id]));
        assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
          Array.from({ length: lookups }, () => [originalSession.metadata!.convertedPetitionId]));
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(session, originalSession);
      };
      let responded = false;
      const pending = send({ name: "정상 고객", contact: "010-9876-5432" })
        .then((result) => { responded = true; return result; });
      void pending.catch(() => {});
      await entered.promise;
      assert.equal(responded, false);
      assertUnchanged(1);

      assert.deepEqual(await send(damagedBody), {
        status: 409, body: { error: "Chat session conversion already in progress" },
      });
      assert.equal(responded, false, "The first lookup must remain pending during the duplicate request");
      assertUnchanged(1);

      release.resolve();
      const missing = { status: 409, body: { error: "Converted petition not found" } };
      assert.deepEqual(await pending, missing);
      assertUnchanged(1);
      assert.deepEqual(await send(damagedBody), missing);
      assertUnchanged(2);
    });
  }
}

for (const field of ["name", "contact"] as const) {
  for (const damage of ["\uD800", "\uDC00"]) {
    test(`converted petition lookup failure takes precedence over damaged request ${field} ${JSON.stringify(damage)} and recovers`, async (t) => {
      t.mock.method(console, "error", () => {});
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const petition: Awaited<ReturnType<AiccStorage["createPetition"]>> = {
        id: "lookup-recovery-petition", petitionNumber: "TEST-LOOKUP",
        name: "원래 고객", contact: "010-1234-5678", title: "원래 문의", content: "원래 문의 내용",
        category: "일반민원", department: "영업기획처", receptionType: "콜센터",
        categoryMain: null, categorySub: null, categoryDetail: null,
        collaborativeDepartments: null, status: "접수", dueDate: null,
        deadlineExtensionStatus: null, rejectionRequestStatus: null,
        rejectionRequestReason: null, approvalStatus: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      };
      const session: ChatSession = {
        id: "lookup-recovery-session", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: {
          convertedPetitionId: petition.id, contactInfo: petition.contact, tags: ["원래 태그"],
        },
      };
      const originalSession = structuredClone(session);
      const originalPetition = structuredClone(petition);
      let lookupRecovered = false;
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async () => {
        if (!lookupRecovered) throw new Error("linked petition lookup unavailable");
        return petition;
      });
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const body = {
        name: field === "name" ? damage : "다른 고객",
        contact: field === "contact" ? damage : "010-9876-5432",
      };
      const convert = () => fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const assertPreserved = (attempts: number) => {
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempts }, () => [originalSession.id]));
        assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempts }, () => [originalPetition.id]));
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(session, originalSession);
        assert.deepEqual(petition, originalPetition);
      };

      const failed = await convert();
      assert.equal(failed.status, 500, "Lookup exceptions must not become identity 400 or missing-petition 409");
      assert.deepEqual(await failed.json(), { error: "Failed to convert chat session to petition" });
      assertPreserved(1);

      lookupRecovered = true;
      const recovered = await convert();
      assert.equal(recovered.status, 200, "The failed lookup must release the same session for retry");
      assert.deepEqual(await recovered.json(), {
        success: true, petition: JSON.parse(JSON.stringify(originalPetition)),
        message: "채팅 세션이 민원으로 전환되었습니다.",
      });
      assertPreserved(2);
    });
  }
}

for (const [field, damage] of [
  ["name", "\uD800"], ["name", "\uDC00"],
  ["contact", "\uD800"], ["contact", "\uDC00"],
] as const) {
  test(`zero-width space (U+200B) conversion ID is looked up unchanged despite damaged ${field} ${JSON.stringify(damage)}`, async (t) => {
    const convertedPetitionId = "\u200B";
    // Unlike NBSP and ideographic space, U+200B survives JavaScript trim.
    assert.equal(convertedPetitionId.trim(), convertedPetitionId);
    assert.equal("\u00A0".trim(), "");
    assert.equal("\u3000".trim(), "");
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const session: ChatSession = {
      id: "zero-width-conversion-id", petitionId: null, userId: null, userName: "원래 고객",
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId, contactInfo: "010-1234-5678", tags: ["원래 태그"] },
    };
    const originalSession = structuredClone(session);
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async () => undefined);
    const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const body = {
      name: field === "name" ? damage : "정상 고객",
      contact: field === "contact" ? damage : "010-9876-5432",
    };

    for (let attempt = 1; attempt <= 2; attempt++) {
      const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 409);
      assert.deepEqual(await response.json(), { error: "Converted petition not found" });
      assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
        Array.from({ length: attempt }, () => [originalSession.id]));
      assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments),
        Array.from({ length: attempt }, () => [convertedPetitionId]));
      assert.equal(getChatMessagesBySession.mock.callCount(), 0);
      assert.equal(createPetition.mock.callCount(), 0);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.deepEqual(session, originalSession);
    }
  });
}

for (const { label, metadata } of [
  { label: "null", metadata: null },
  { label: "object", metadata: { contactInfo: "010-1234-5678", tags: ["원래 태그"] } },
  { label: "empty conversion ID", metadata: { convertedPetitionId: "", contactInfo: "010-1234-5678", tags: ["원래 태그"] } },
  { label: "whitespace-only conversion ID", metadata: { convertedPetitionId: " \t\r\n ", contactInfo: "010-1234-5678", tags: ["원래 태그"] } },
  { label: "NBSP (U+00A0) conversion ID", metadata: { convertedPetitionId: "\u00A0", contactInfo: "010-1234-5678", tags: ["원래 태그"] } },
  { label: "ideographic space (U+3000) conversion ID", metadata: { convertedPetitionId: "\u3000", contactInfo: "010-1234-5678", tags: ["원래 태그"] } },
]) {
  for (const [field, damage] of [
    ["name", "\uD800"], ["name", "\uDC00"],
    ["contact", "\uD800"], ["contact", "\uDC00"],
  ] as const) {
    test(`completed conversion without an ID and ${label} metadata takes precedence over damaged request ${field} ${JSON.stringify(damage)}`, async (t) => {
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const session: ChatSession = {
        id: "completed-without-id", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: structuredClone(metadata),
      };
      const originalSession = structuredClone(session);
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const getPetition = t.mock.fn(rejectUnexpectedStorageCall("getPetition"));
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const body = {
        name: field === "name" ? damage : "정상 고객",
        contact: field === "contact" ? damage : "010-9876-5432",
      };

      for (let attempt = 1; attempt <= 2; attempt++) {
        const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: "Chat session already converted to petition" });
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [originalSession.id]));
        assert.equal(getPetition.mock.callCount(), 0);
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(session, originalSession);
      }
    });
  }
}

for (const field of ["name", "contact"] as const) {
  for (const invalid of [
    { label: "object", value: { text: "문자열이 아닌 값" } },
    { label: "array", value: ["문자열이 아닌 값"] },
    { label: "number", value: 123 },
  ]) {
    test(`completed conversion without an ID takes precedence over non-string request ${field} (${invalid.label})`, async (t) => {
      const timestamp = new Date("2026-01-01T00:00:00Z");
      const session: ChatSession = {
        id: "completed-without-id-invalid-type", petitionId: null, userId: null, userName: "원래 고객",
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
        startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
        metadata: { contactInfo: "010-1234-5678", tags: ["원래 태그"] },
      };
      const originalSession = structuredClone(session);
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => session);
      const getPetition = t.mock.fn(rejectUnexpectedStorageCall("getPetition"));
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const body = {
        name: field === "name" ? invalid.value : "정상 고객",
        contact: field === "contact" ? invalid.value : "010-9876-5432",
      };

      for (let attempt = 1; attempt <= 2; attempt++) {
        const response = await fetch(`${baseUrl}/sessions/${session.id}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, 409);
        assert.deepEqual(await response.json(), { error: "Chat session already converted to petition" });
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [originalSession.id]));
        assert.equal(getPetition.mock.callCount(), 0);
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
        assert.deepEqual(session, originalSession);
      }
    });
  }
}

for (const field of ["name", "contact"] as const) {
  for (const invalid of [
    { label: "object", value: { text: "문자열이 아닌 값" } },
    { label: "array", value: ["문자열이 아닌 값"] },
    { label: "number", value: 123 },
  ]) {
    test(`missing session takes precedence over non-string request ${field} (${invalid.label})`, async (t) => {
      const sessionId = "missing-session-invalid-type";
      const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => undefined);
      const getPetition = t.mock.fn(rejectUnexpectedStorageCall("getPetition"));
      const getChatMessagesBySession = t.mock.fn(rejectUnexpectedStorageCall("getChatMessagesBySession"));
      const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const baseUrl = await startTestServer(t, createTestStorage({
        getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
      }), undefined, true);
      const body = {
        name: field === "name" ? invalid.value : "정상 고객",
        contact: field === "contact" ? invalid.value : "010-9876-5432",
      };

      for (let attempt = 1; attempt <= 2; attempt++) {
        const response = await fetch(`${baseUrl}/sessions/${sessionId}/convert-to-petition`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, 404);
        assert.deepEqual(await response.json(), { error: "Chat session not found" });
        assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
          Array.from({ length: attempt }, () => [sessionId]));
        assert.equal(getPetition.mock.callCount(), 0);
        assert.equal(getChatMessagesBySession.mock.callCount(), 0);
        assert.equal(createPetition.mock.callCount(), 0);
        assert.equal(updateChatSession.mock.callCount(), 0);
      }
    });
  }
}

for (const convertedPetitionId of ["", " \t\r\n "]) {
  test(`rejecting blank conversion ID ${JSON.stringify(convertedPetitionId)} does not block another session`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const rejected: ChatSession = {
      id: "blank-id-session", petitionId: null, userId: null, userName: "원래 고객",
      status: "converted_to_petition", assignedDepartment: null, assignedAgent: "agent-id",
      startedAt: timestamp, endedAt: null, createdAt: timestamp, updatedAt: timestamp,
      metadata: { convertedPetitionId, contactInfo: "010-1234-5678", tags: ["원래 태그"] },
    };
    const originalRejected = structuredClone(rejected);
    const originalNormal: ChatSession = {
      ...structuredClone(rejected), id: "normal-after-blank-id", status: "active",
      metadata: { contactInfo: "010-9876-5432", tags: ["정상 상담"] },
    };
    let normal = structuredClone(originalNormal);
    const messages: ChatMessage[] = [{
      id: "normal-message", sessionId: normal.id, senderType: "customer",
      content: "정상 상담 문의", senderId: null, senderName: null, messageType: "text",
      voiceData: null, aiMetadata: null, isRead: "false", createdAt: timestamp,
    }];
    let savedPetition: Awaited<ReturnType<AiccStorage["createPetition"]>> | undefined;
    const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async (id) =>
      id === rejected.id ? rejected : id === normal.id ? normal : undefined);
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async (id) => {
      assert.equal(id, savedPetition?.id);
      return savedPetition;
    });
    const getChatMessagesBySession = t.mock.fn<AiccStorage["getChatMessagesBySession"]>(async (id) => {
      assert.equal(id, normal.id);
      return messages;
    });
    const createPetition = t.mock.fn<AiccStorage["createPetition"]>(async (input) => {
      savedPetition = {
        ...input, id: "normal-petition", petitionNumber: "TEST-NORMAL",
        categoryMain: null, categorySub: null, categoryDetail: null,
        collaborativeDepartments: null, status: "접수", dueDate: null,
        deadlineExtensionStatus: null, rejectionRequestStatus: null,
        rejectionRequestReason: null, approvalStatus: "pending",
        createdAt: timestamp, updatedAt: timestamp,
      };
      return savedPetition;
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      assert.equal(id, normal.id);
      normal = { ...normal, ...updates };
      return normal;
    });
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession, getPetition, getChatMessagesBySession, createPetition, updateChatSession,
    }), undefined, true);
    const convert = (id: string) => fetch(`${baseUrl}/sessions/${id}/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "정상 고객", contact: "010-9876-5432" }),
    });

    const refused = await convert(rejected.id);
    assert.equal(refused.status, 409);
    assert.deepEqual(await refused.json(), { error: "Chat session already converted to petition" });
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [[rejected.id]]);
    for (const mock of [getPetition, getChatMessagesBySession, createPetition, updateChatSession]) {
      assert.equal(mock.mock.callCount(), 0, "Rejection must not read messages/petitions or write storage");
    }
    assert.deepEqual(rejected, originalRejected);
    assert.deepEqual(normal, originalNormal);

    const created = await convert(normal.id);
    assert.equal(created.status, 201);
    const createdBody = await created.json();
    assert.deepEqual(createdBody, {
      success: true, petition: JSON.parse(JSON.stringify(savedPetition)),
      message: "채팅 세션이 민원으로 전환되었습니다.",
    });
    assert.equal(getPetition.mock.callCount(), 0);
    const repeated = await convert(normal.id);
    assert.equal(repeated.status, 200);
    assert.deepEqual(await repeated.json(), createdBody);
    assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments),
      [[rejected.id], [normal.id], [normal.id]]);
    assert.deepEqual(getPetition.mock.calls.map((call) => call.arguments), [["normal-petition"]]);
    assert.deepEqual(getChatMessagesBySession.mock.calls.map((call) => call.arguments), [[normal.id]]);
    assert.deepEqual(createPetition.mock.calls.map((call) => call.arguments), [[{
      name: "정상 고객", contact: "010-9876-5432", title: "정상 상담 문의", content: "정상 상담 문의",
      category: "일반민원", department: "영업기획처", receptionType: "콜센터",
    }]]);
    const expectedUpdate = {
      status: "converted_to_petition",
      metadata: { ...originalNormal.metadata, convertedPetitionId: "normal-petition" },
    };
    assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [[normal.id, expectedUpdate]]);
    assert.deepEqual(normal, { ...originalNormal, ...expectedUpdate });
    assert.deepEqual(rejected, originalRejected);
  });
}

for (const hasPetitionId of [false, true]) {
  test(`completed conversion with ${hasPetitionId ? "missing petition" : "missing conversion ID"} cannot create another petition`, async (t) => {
    const timestamp = new Date("2026-01-01T00:00:00Z");
    const getPetition = t.mock.fn<AiccStorage["getPetition"]>(async () => undefined);
    const createPetition = t.mock.fn(rejectUnexpectedStorageCall("createPetition"));
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession: async () => ({
        id: "completed", petitionId: null, userId: null, userName: null,
        status: "converted_to_petition", assignedDepartment: null, assignedAgent: null,
        startedAt: timestamp, endedAt: null,
        metadata: hasPetitionId ? { convertedPetitionId: "missing" } : null,
        createdAt: timestamp, updatedAt: timestamp,
      }),
      getPetition, createPetition,
    }), undefined, true);
    const response = await fetch(`${baseUrl}/sessions/completed/convert-to-petition`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: hasPetitionId ? "Converted petition not found" : "Chat session already converted to petition",
    });
    assert.equal(getPetition.mock.callCount(), hasPetitionId ? 1 : 0);
    assert.equal(createPetition.mock.callCount(), 0);
  });
}

test("failed conversion lookup releases its claim so the same session can be retried", async (t) => {
  t.mock.method(console, "error", () => {});
  let attempts = 0;
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(async () => {
    if (++attempts === 1) throw new Error("lookup unavailable");
    return undefined;
  });
  const baseUrl = await startTestServer(t, createTestStorage({ getChatSession }), undefined, true);
  const convert = () => fetch(`${baseUrl}/sessions/retry-conversion/convert-to-petition`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  });
  assert.equal((await convert()).status, 500);
  assert.equal((await convert()).status, 404);
  assert.equal((await convert()).status, 404);
  assert.equal(getChatSession.mock.callCount(), 3);
});

// Characterization of the current limitation, not the desired retry contract.
async function startTestServer(
  t: TestContext,
  storage: AiccStorage,
  getWebSocketServer?: Parameters<typeof createAiccRouter>[1],
  authenticated: boolean | Pick<User, "id" | "role" | "department"> = false,
  dropConversionSuccess?: (body: unknown) => void,
): Promise<string> {
  const app = express();
  app.use(express.json());
  if (dropConversionSuccess) {
    app.use((req, res, next) => {
      const json = res.json.bind(res);
      res.json = (body) => {
        if (req.path.endsWith("/convert-to-petition") && res.statusCode === 201) {
          dropConversionSuccess(body);
          res.destroy();
          return res;
        }
        return json(body);
      };
      next();
    });
  }
  app.use((req, _res, next) => {
    req.isAuthenticated = () => Boolean(authenticated);
    if (authenticated) {
      req.user = (authenticated === true
        ? { id: "admin-id", username: "admin", role: "admin", department: null }
        : authenticated) as Express.User;
    }
    next();
  });
  app.use("/api/aicc", createAiccRouter(storage, getWebSocketServer));

  const server = app.listen(0);
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}/api/aicc`;
}

async function withPublicSettingsServer(
  t: TestContext,
  settings: Awaited<ReturnType<AiccStorage["getAllAiccSettings"]>>,
) {
  return startTestServer(t, createTestStorage({
    getAllAiccSettings: async () => settings,
  }));
}

async function withAdminSettingsServer(t: TestContext) {
  const existing: AiccSetting = {
    id: "setting-stt",
    featureName: "stt",
    isEnabled: "false",
    config: null,
    description: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const settings = new Map([[existing.id, existing]]);
  return startTestServer(t, createTestStorage({
    createAiccSetting: async (input) => {
      if (Array.from(settings.values()).some((item) => item.featureName === input.featureName)) {
        throw new Error(`AICC setting already exists for feature: ${input.featureName}`);
      }
      const created = { ...existing, ...input, id: "created" } as AiccSetting;
      settings.set(created.id, created);
      return created;
    },
    updateAiccSetting: async (id, updates) => {
      const current = settings.get(id);
      if (!current) return undefined;
      const updated = { ...current, ...updates };
      settings.set(id, updated);
      return updated;
    },
  }), undefined, true);
}

test("public settings stay anonymous and limited while full settings stay protected", async (t) => {
  const baseUrl = await withPublicSettingsServer(t, [
    {
      id: "setting-stt",
      featureName: "stt",
      isEnabled: "true",
      description: "internal description",
      config: { provider: "internal-provider" },
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
    {
      id: "setting-realtime",
      featureName: "realtime_chat",
      isEnabled: "true",
      description: "must not be public",
      config: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
  ]);

  const publicResponse = await fetch(`${baseUrl}/public-settings`);
  assert.equal(publicResponse.status, 200);
  assert.deepEqual(await publicResponse.json(), [
    { featureName: "stt", isEnabled: "true" },
  ]);

  const protectedResponse = await fetch(`${baseUrl}/settings`);
  assert.equal(protectedResponse.status, 401);
  assert.deepEqual(await protectedResponse.json(), { message: "인증이 필요합니다." });
});

for (const invalidSettings of [
  [
    {
      id: "bad-value",
      featureName: "stt",
      isEnabled: "yes",
      description: null,
      config: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
  ],
  [
    {
      id: "first",
      featureName: "tts",
      isEnabled: "true",
      description: null,
      config: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
    {
      id: "duplicate",
      featureName: "tts",
      isEnabled: "false",
      description: null,
      config: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    },
  ],
] satisfies Awaited<ReturnType<AiccStorage["getAllAiccSettings"]>>[]) {
  test("invalid or duplicate public settings return an availability error", async (t) => {
    const baseUrl = await withPublicSettingsServer(t, invalidSettings);
    const response = await fetch(`${baseUrl}/public-settings`);

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: "AICC settings unavailable",
      message: "상담 서비스 설정을 불러올 수 없습니다.",
    });
  });
}

test("settings create rejects invalid feature names and duplicate features with 400", async (t) => {
  const baseUrl = await withAdminSettingsServer(t);
  const invalidResponse = await fetch(`${baseUrl}/settings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ featureName: "unknown", isEnabled: "true" }),
  });
  assert.equal(invalidResponse.status, 400);
  assert.match((await invalidResponse.json()).error, /Invalid enum value/);

  const duplicateResponse = await fetch(`${baseUrl}/settings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ featureName: "stt", isEnabled: "true" }),
  });
  assert.equal(duplicateResponse.status, 400);
  assert.deepEqual(await duplicateResponse.json(), {
    error: "AICC setting already exists for feature: stt",
  });
});

test("settings update rejects invalid feature names and enabled strings with 400", async (t) => {
  const baseUrl = await withAdminSettingsServer(t);
  for (const body of [{ isEnabled: "yes" }, { featureName: "unknown" }]) {
    const response = await fetch(`${baseUrl}/settings/setting-stt`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    assert.equal(response.status, 400);
    const responseBody = await response.json();
    assert.equal(responseBody.error, "Invalid AICC setting update");
    assert.match(responseBody.details[0].message, /Invalid enum value/);
  }
});

for (const role of ["department", "approver", "agent", "unknown"]) {
  test(`logged-in ${role} cannot change sessions or trigger start notifications`, async (t) => {
    const getChatSession = t.mock.fn(rejectUnexpectedStorageCall("getChatSession"));
    const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
    const broadcastToSession = t.mock.fn();
    const getWebSocketServer = t.mock.fn(() => ({
      broadcastToSession,
      getActiveSessionCount: () => 0,
    }));
    const caller = { id: "non-admin-id", role, department: "고객지원" };
    const baseUrl = await startTestServer(t, createTestStorage({
      getChatSession,
      updateChatSession,
    }), getWebSocketServer, caller);

    for (const updates of [
      { assignedAgent: caller.id, assignedDepartment: caller.department, status: "active" },
      { assignedAgent: "other-agent" },
      { assignedAgent: null },
      { status: "completed" },
    ]) {
      // Deny regardless of whether the session exists, belongs to this user,
      // or shares their department: those facts cannot grant assignment rights.
      for (const id of ["own-session", "same-department-session", "other-session", "missing-session"]) {
        const response = await fetch(`${baseUrl}/sessions/${id}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(updates),
        });
        assert.equal(response.status, 403);
        assert.deepEqual(await response.json(), { message: "권한이 없습니다." });
      }
    }
    assert.equal(getChatSession.mock.callCount(), 0);
    assert.equal(updateChatSession.mock.callCount(), 0);
    assert.equal(getWebSocketServer.mock.callCount(), 0);
    assert.equal(broadcastToSession.mock.callCount(), 0);
  });
}

test("admin can claim, replace, and release agents across departments and current assignees", async (t) => {
  const session: ChatSession = {
    id: "cross-department-session",
    sessionType: "chat",
    customerName: null,
    customerIp: null,
    status: "active",
    assignedDepartment: "다른부서",
    assignedAgent: null,
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: null,
    metadata: null,
  };
  let persistedSession = { ...session };
  const caller = { id: "admin-id", role: "admin", department: "고객지원" };
  const assignedUsers = new Set([caller.id, "other-admin-id"]);
  const getUser = t.mock.fn<AiccStorage["getUser"]>(async (id) =>
    assignedUsers.has(id) ? activeAgent(id) : undefined
  );
  const updateChatSession = t.mock.fn(async (id: string, updates: Partial<InsertChatSession>) => {
    assert.equal(id, session.id);
    persistedSession = { ...persistedSession, ...updates };
    return persistedSession;
  });
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(t, createTestStorage({
    getUser,
    updateChatSession,
  }), getWebSocketServer, caller);

  for (const [index, assignedAgent] of [caller.id, "other-admin-id", null].entries()) {
    const updates = { assignedAgent };
    const response = await fetch(`${baseUrl}/sessions/${session.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(updates),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(persistedSession)));
    assert.equal(persistedSession.assignedAgent, assignedAgent);
    assert.deepEqual(updateChatSession.mock.calls[index].arguments, [session.id, updates]);
    assert.equal(broadcastToSession.mock.callCount(), Math.min(index + 1, 2));
  }
  assert.equal(updateChatSession.mock.callCount(), 3);
  assert.deepEqual(getUser.mock.calls.map((call) => call.arguments), [
    [caller.id],
    ["other-admin-id"],
  ]);
  assert.equal(getWebSocketServer.mock.callCount(), 2);
  for (const call of broadcastToSession.mock.calls) {
    assert.deepEqual(call.arguments, [session.id, { type: "session_started", sessionId: session.id }]);
  }
});

test("session updates reject protected and unknown fields before storage or notifications", async (t) => {
  const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession: t.mock.fn(),
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(t, createTestStorage({
    updateChatSession,
  }), getWebSocketServer, true);

  for (const [field, value] of Object.entries({
    id: "replacement-id",
    createdAt: "2000-01-01T00:00:00.000Z",
    updatedAt: "2099-01-01T00:00:00.000Z",
    startedAt: "2000-01-01T00:00:00.000Z",
    endedAt: "2099-01-01T00:00:00.000Z",
    userId: "another-user",
    petitionId: "another-petition",
    unexpectedField: true,
  })) {
    const response = await fetch(`${baseUrl}/sessions/original-id`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assignedAgent: "agent-id", [field]: value }),
    });

    assert.equal(response.status, 400, field);
    const body = await response.json();
    assert.equal(body.error, "Invalid chat session update");
    assert.ok(body.details.some((issue: { code: string; keys?: string[] }) =>
      issue.code === "unrecognized_keys" && issue.keys?.includes(field)), field);
  }
  assert.equal(updateChatSession.mock.callCount(), 0);
  assert.equal(getWebSocketServer.mock.callCount(), 0);
});

test("session updates reject wrong types in allowed fields before storage or notifications", async (t) => {
  const storageSpies = Object.entries(rejectingStorage).map(([method, implementation]) => ({
    method,
    spy: t.mock.fn(implementation),
  }));
  const storage = createTestStorage(Object.fromEntries(
    storageSpies.map(({ method, spy }) => [method, spy]),
  ));
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer, true);
  const cases = [
    { updates: { status: {} }, path: ["status"], expected: "string", received: "object" },
    { updates: { assignedDepartment: ["support"] }, path: ["assignedDepartment"], expected: "string", received: "array" },
    { updates: { assignedAgent: 123 }, path: ["assignedAgent"], expected: "string", received: "number" },
    { updates: { userName: 123 }, path: ["userName"], expected: "string", received: "number" },
    { updates: { metadata: [] }, path: ["metadata"], expected: "object", received: "array" },
    { updates: { metadata: { tags: "support" } }, path: ["metadata", "tags"], expected: "array", received: "string" },
    { updates: { metadata: { tags: [123] } }, path: ["metadata", "tags", 0], expected: "string", received: "number" },
    { updates: { metadata: { satisfaction: "5" } }, path: ["metadata", "satisfaction"], expected: "number", received: "string" },
    { updates: { metadata: { resolvedByAI: "true" } }, path: ["metadata", "resolvedByAI"], expected: "boolean", received: "string" },
  ];

  for (const { updates, path, expected, received } of cases) {
    await t.test(`${path.join(".")} rejects ${received}`, async () => {
      // Include a valid assignment so a skipped validation could also notify.
      const body = { assignedAgent: "agent-id", ...updates };
      assert.equal(updateChatSessionSchema.safeParse(body).success, false);
      const response = await fetch(`${baseUrl}/sessions/original-id`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

      assert.equal(response.status, 400);
      const responseBody = await response.json();
      assert.equal(responseBody.error, "Invalid chat session update");
      assert.ok(Array.isArray(responseBody.details));
      assert.deepEqual(responseBody.details.map((issue: {
        code: string; path: (string | number)[]; expected: string; received: string;
      }) => ({
        code: issue.code, path: issue.path, expected: issue.expected, received: issue.received,
      })), [{ code: "invalid_type", path, expected, received }]);
      for (const { method, spy } of storageSpies) {
        assert.equal(spy.mock.callCount(), 0, `${method} must not be called`);
      }
      assert.equal(getWebSocketServer.mock.callCount(), 0);
      assert.equal(broadcastToSession.mock.callCount(), 0);
    });
  }
});

test("session business edits preserve storage identity, timestamps and assignment response", async (t) => {
  const original: ChatSession = {
    id: "original-id",
    petitionId: null,
    userId: "customer-id",
    userName: "기존 고객",
    status: "waiting",
    assignedDepartment: null,
    assignedAgent: null,
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    endedAt: null,
    metadata: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const updatedAt = new Date("2026-01-02T00:00:00.000Z");
  const updates = {
    assignedAgent: "agent-id",
    assignedDepartment: "고객지원",
    status: "active",
    userName: "수정 고객",
    metadata: { tags: ["상담"], satisfaction: 5 },
  };
  const updateChatSession = t.mock.fn(async (id: string, data: Partial<ChatSession>) => {
    assert.equal(id, original.id);
    assert.deepEqual(data, updates);
    return { ...original, ...data, updatedAt };
  });
  const broadcastToSession = t.mock.fn();
  const baseUrl = await startTestServer(t, createTestStorage({
    updateChatSession,
  }), () => ({ broadcastToSession, getActiveSessionCount: () => 0 }), true);

  const response = await fetch(`${baseUrl}/sessions/${original.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(updates),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify({
    ...original, ...updates, updatedAt,
  })));
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.equal(broadcastToSession.mock.callCount(), 1);
  assert.deepEqual(broadcastToSession.mock.calls[0].arguments, [
    original.id, { type: "session_started", sessionId: original.id },
  ]);
});

for (const { route, method } of [
  { route: "/sessions", method: "getAllChatSessions" },
  { route: "/sessions?status=active", method: "getActiveChatSessions" },
] as const) {
  for (const fails of [false, true]) {
    test(`authenticated GET ${route} returns ${fails ? "500 without internal error details" : "200 with an empty list"} using only ${method}`, async (t) => {
      const storageError = new Error("INTERNAL_ONLY: chat database connection failed");
      const storageSpies = Object.entries(rejectingStorage).map(([name, implementation]) => ({
        name,
        spy: t.mock.fn(name === method
          ? async (): Promise<ChatSession[]> => {
            if (fails) throw storageError;
            return [];
          }
          : implementation),
      }));
      const storage = createTestStorage(Object.fromEntries(
        storageSpies.map(({ name, spy }) => [name, spy]),
      ));
      const baseUrl = await startTestServer(t, storage, undefined, true);

      const response = await fetch(`${baseUrl}${route}`);
      const body = await response.text();

      assert.equal(response.status, fails ? 500 : 200);
      assert.deepEqual(JSON.parse(body), fails
        ? { error: "Failed to get chat sessions" }
        : []);
      assert.ok(!body.includes(storageError.message), "Internal error details must not be exposed");
      assert.ok(!body.includes(storageError.stack!), "Internal error stack must not be exposed");
      for (const { name, spy } of storageSpies) {
        assert.equal(spy.mock.callCount(), name === method ? 1 : 0,
          `${name} must ${name === method ? "be called exactly once" : "not be called"}`);
        if (name === method) {
          assert.deepEqual(spy.mock.calls[0].arguments, []);
        }
      }
    });
  }
}

test("public creation rejects timestamps without changing the internal insert contract", () => {
  const timestamp = new Date("2000-01-01T00:00:00.000Z");
  assert.equal(insertChatSessionSchema.safeParse({
    startedAt: timestamp, endedAt: timestamp,
  }).success, true);
  assert.equal(createChatSessionSchema.safeParse({ userName: "고객" }).success, true);

  for (const field of ["startedAt", "endedAt"]) {
    for (const value of [timestamp, timestamp.toISOString(), null, 0, "", {}, []]) {
      const result = createChatSessionSchema.safeParse({ [field]: value });
      assert.equal(result.success, false, `${field} must reject ${JSON.stringify(value)}`);
      if (!result.success) assert.deepEqual(result.error.issues[0].path, [field]);
    }
  }
});

test("public creation rejects supplied timestamps before any storage access", async (t) => {
  const calls = Object.keys(rejectingStorage).map((name) => ({
    name,
    spy: t.mock.fn(rejectUnexpectedStorageCall(name)),
  }));
  const storage = createTestStorage(Object.fromEntries(calls.map(({ name, spy }) => [name, spy])));
  const baseUrl = await startTestServer(t, storage);

  const payloads: Record<string, unknown>[] = [];
  for (const field of ["startedAt", "endedAt"]) {
    for (const value of ["2000-01-01T00:00:00.000Z", "2099-01-01T00:00:00.000Z", null, 0, "", {}, []]) {
      payloads.push({ [field]: value });
    }
  }
  payloads.push({ startedAt: "2000-01-01T00:00:00.000Z", endedAt: "2099-01-01T00:00:00.000Z" });

  for (const payload of payloads) {
    const response = await fetch(`${baseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userName: "고객", assignedAgent: "agent-id", ...payload }),
    });
    assert.equal(response.status, 400, JSON.stringify(payload));
    const body = await response.json();
    const issues = JSON.parse(body.error);
    for (const field of Object.keys(payload)) {
      assert.ok(issues.some((issue: { path: string[] }) => issue.path[0] === field));
    }
  }
  for (const { name, spy } of calls) {
    assert.equal(spy.mock.callCount(), 0, `${name} must not run for rejected creation`);
  }
});

test("public creation rejects non-active states before any storage access", async (t) => {
  const calls = Object.entries(rejectingStorage).map(([name, implementation]) => ({
    name, spy: t.mock.fn(implementation),
  }));
  const storage = createTestStorage(Object.fromEntries(calls.map(({ name, spy }) => [name, spy])));
  const baseUrl = await startTestServer(t, storage);
  for (const status of ["closed", "transferred", "converted_to_petition", "completed", "unknown", "", " active ", "ACTIVE", null, 0, true, {}, []]) {
    const response = await fetch(`${baseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userName: "고객", assignedAgent: "agent-id", status }),
    });
    assert.equal(response.status, 400, JSON.stringify(status));
    const issues = JSON.parse((await response.json()).error);
    assert.ok(issues.some((issue: { path: string[] }) => issue.path[0] === "status"));
  }
  for (const { name, spy } of calls) {
    assert.equal(spy.mock.callCount(), 0, `${name} must not run for rejected status`);
  }
});

for (const rejectedStatus of ["closed", "transferred"] as const) {
  test(`public ${rejectedStatus} creation does not affect a pending active creation`, {
    timeout: 30_000,
  }, async (t) => {
    const { MemStorage } = await import("./mem-storage");
    const sessionStore = Object.create(MemStorage.prototype);
    sessionStore.chatSessions = new Map<string, ChatSession>();
    const saveSnapshot = t.mock.fn();
    sessionStore.saveSnapshot = saveSnapshot;
    let entered!: () => void;
    const saveEntered = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void;
    const saveGate = new Promise<void>((resolve) => { release = resolve; });
    const createChatSession = t.mock.fn<AiccStorage["createChatSession"]>(async (input) => {
      entered();
      await saveGate;
      return MemStorage.prototype.createChatSession.call(sessionStore, input);
    });
    const otherCalls = Object.entries(rejectingStorage)
      .filter(([name]) => name !== "createChatSession")
      .map(([name, implementation]) => ({ name, spy: t.mock.fn(implementation) }));
    const storage = createTestStorage({
      ...Object.fromEntries(otherCalls.map(({ name, spy }) => [name, spy])),
      createChatSession,
    });
    const baseUrl = await startTestServer(t, storage);
    const controller = new AbortController();
    t.after(() => {
      release();
      controller.abort();
    });
    const send = (body: Record<string, unknown>) => fetch(`${baseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const activePayload = {
      status: "active",
      userName: "정상 고객",
      metadata: { initialQuery: "정상 상담 요청" },
    };
    let activeResponded = false;
    const activeResponse = send(activePayload).then((response) => {
      activeResponded = true;
      return response;
    });
    void activeResponse.catch(() => {});
    await saveEntered;

    const rejectedResponse = await send({
      status: rejectedStatus,
      userName: "거절 고객",
      metadata: { initialQuery: "거절할 상담 요청" },
    });
    assert.equal(rejectedResponse.status, 400);
    const issues = JSON.parse((await rejectedResponse.json()).error);
    assert.ok(issues.some((issue: { path: string[] }) => issue.path[0] === "status"));
    assert.equal(activeResponded, false, "The active request must still await its own save");
    assert.equal(sessionStore.chatSessions.size, 0);
    assert.equal(saveSnapshot.mock.callCount(), 0);
    assert.equal(createChatSession.mock.callCount(), 1);
    assert.deepEqual(createChatSession.mock.calls[0].arguments, [
      { ...activePayload, userId: null, petitionId: null },
    ]);

    release();
    const response = await activeResponse;
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.equal(typeof created.id, "string");
    assert.ok(created.id.length > 0);
    assert.equal(created.status, "active");
    assert.equal(created.endedAt, null);
    assert.equal(created.userName, activePayload.userName);
    assert.deepEqual(created.metadata, activePayload.metadata);
    assert.equal(sessionStore.chatSessions.size, 1);
    assert.deepEqual(
      JSON.parse(JSON.stringify(sessionStore.chatSessions.get(created.id))),
      created,
    );
    assert.equal(createChatSession.mock.callCount(), 1);
    assert.equal(saveSnapshot.mock.callCount(), 1);
    for (const { name, spy } of otherCalls) {
      assert.equal(spy.mock.callCount(), 0, `${name} must not run for either creation`);
    }
  });
}

test("public creation status policy does not restrict internal insert or authenticated update schemas", () => {
  assert.equal(createChatSessionSchema.parse({}).status, "active");
  assert.equal(createChatSessionSchema.parse({ status: "active" }).status, "active");
  for (const status of ["closed", "transferred", "custom-status"]) {
    assert.equal(insertChatSessionSchema.parse({ status }).status, status);
    assert.equal(updateChatSessionSchema.parse({ status }).status, status);
  }
});

test("public active creation can be closed through the authenticated API", async (t) => {
  const { MemStorage } = await import("./mem-storage");
  const sessionStore = Object.create(MemStorage.prototype);
  sessionStore.chatSessions = new Map<string, ChatSession>();
  const saveSnapshot = t.mock.fn();
  sessionStore.saveSnapshot = saveSnapshot;
  const storage = createTestStorage({
    createChatSession: (input) => MemStorage.prototype.createChatSession.call(sessionStore, input),
    closeChatSession: (id) => MemStorage.prototype.closeChatSession.call(sessionStore, id),
  });
  const publicUrl = await startTestServer(t, storage);
  const authenticatedUrl = await startTestServer(t, storage, undefined, true);
  for (const payload of [{}, { status: "active" }]) {
    const response = await fetch(`${publicUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userName: "고객", ...payload }),
    });
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.equal(created.status, "active");
    assert.equal(created.endedAt, null);
    const beforeClose = Date.now();
    const closedResponse = await fetch(`${authenticatedUrl}/sessions/${created.id}/close`, { method: "POST" });
    const afterClose = Date.now();
    assert.equal(closedResponse.status, 200);
    const closed = await closedResponse.json();
    assert.equal(closed.id, created.id);
    assert.equal(closed.status, "closed");
    assert.equal(closed.startedAt, created.startedAt);
    assert.ok(Date.parse(closed.endedAt) >= beforeClose && Date.parse(closed.endedAt) <= afterClose);
    assert.equal(sessionStore.chatSessions.get(created.id).status, "closed");
    assert.equal(sessionStore.chatSessions.get(created.id).endedAt.toISOString(), closed.endedAt);
  }
  assert.equal(saveSnapshot.mock.callCount(), 4);
});

for (const identity of [false, { id: "customer-id", role: "user", department: null }, true] as const) {
  const label = identity === false ? "anonymous" : identity === true ? "admin" : "customer";
  test(`${label} creation rejects foreign identity and existing petition links before storage`, async (t) => {
    const spies = Object.entries(rejectingStorage).map(([name, implementation]) => ({
      name, spy: t.mock.fn(implementation),
    }));
    const storage = createTestStorage(Object.fromEntries(spies.map(({ name, spy }) => [name, spy])));
    const getWebSocketServer = t.mock.fn(() => null);
    const baseUrl = await startTestServer(t, storage, getWebSocketServer, identity);
    for (const body of [
      { userId: "other-user" },
      { userId: "" },
      { petitionId: "other-petition" },
      { petitionId: "nonexistent-petition" },
      { petitionId: "" },
      { userId: "other-user", petitionId: "other-petition" },
    ]) {
      const response = await fetch(`${baseUrl}/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userName: "고객", assignedAgent: "agent-id", ...body }),
      });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), {
        error: body.userId != null
          ? "Cannot create a session for another user"
          : "Cannot link an existing petition during session creation",
      });
    }
    for (const { name, spy } of spies) {
      assert.equal(spy.mock.callCount(), 0, `${name} must not run before authorization`);
    }
    assert.equal(getWebSocketServer.mock.callCount(), 0);
  });

  test(`${label} creation saves only the server-selected identity and no petition link`, async (t) => {
    const { MemStorage } = await import("./mem-storage");
    const sessionStore = Object.create(MemStorage.prototype);
    sessionStore.chatSessions = new Map<string, ChatSession>();
    sessionStore.saveSnapshot = t.mock.fn();
    const createChatSession = t.mock.fn<AiccStorage["createChatSession"]>(
      (input) => MemStorage.prototype.createChatSession.call(sessionStore, input),
    );
    const baseUrl = await startTestServer(t, createTestStorage({ createChatSession }), undefined, identity);
    const expectedId = identity === false ? null : identity === true ? "admin-id" : identity.id;
    const bodies = [{}, { userId: null, petitionId: null }, ...(expectedId ? [{ userId: expectedId }] : [])];
    for (const body of bodies) {
      const response = await fetch(`${baseUrl}/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userName: "고객", ...body }),
      });
      assert.equal(response.status, 201);
      const saved = await response.json();
      assert.equal(saved.userId, expectedId);
      assert.equal(saved.petitionId, null);
      assert.equal(saved.status, "active");
      assert.equal(sessionStore.chatSessions.get(saved.id).userId, expectedId);
    }
    assert.equal(createChatSession.mock.callCount(), bodies.length);
    for (const call of createChatSession.mock.calls) {
      assert.equal(call.arguments[0].userId, expectedId);
      assert.equal(call.arguments[0].petitionId, null);
    }
  });

}

test("public creation without timestamps uses server time and leaves the session open", async (t) => {
  // Exercise the real creation method with an isolated map and no snapshot I/O.
  const { MemStorage } = await import("./mem-storage");
  const sessionStore = Object.create(MemStorage.prototype);
  sessionStore.chatSessions = new Map<string, ChatSession>();
  const saveSnapshot = t.mock.fn();
  sessionStore.saveSnapshot = saveSnapshot;
  const createChatSession = t.mock.fn<AiccStorage["createChatSession"]>(
    (input) => MemStorage.prototype.createChatSession.call(sessionStore, input),
  );
  const baseUrl = await startTestServer(t, createTestStorage({ createChatSession }));
  const before = Date.now();
  const response = await fetch(`${baseUrl}/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userName: "고객", metadata: { initialQuery: "상담 요청" } }),
  });
  const after = Date.now();
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.userName, "고객");
  assert.deepEqual(body.metadata, { initialQuery: "상담 요청" });
  assert.equal(body.status, "active");
  assert.equal(body.endedAt, null);
  assert.ok(Date.parse(body.startedAt) >= before && Date.parse(body.startedAt) <= after);
  assert.equal(body.startedAt, body.createdAt);
  assert.equal(body.startedAt, body.updatedAt);
  assert.equal(createChatSession.mock.callCount(), 1);
  const input = createChatSession.mock.calls[0].arguments[0];
  assert.equal(Object.hasOwn(input, "startedAt"), false);
  assert.equal(Object.hasOwn(input, "endedAt"), false);
  assert.equal(saveSnapshot.mock.callCount(), 1);
  assert.equal(sessionStore.chatSessions.size, 1);
  const saved = await sessionStore.getChatSession(body.id);
  assert.equal(saved.startedAt.toISOString(), body.startedAt);
  assert.equal(saved.endedAt, null);
});

test("session create and lookup use only the injected storage", async (t) => {
  const sessions = new Map<string, ChatSession>();
  const getUser = t.mock.fn<AiccStorage["getUser"]>(async (id) => {
    assert.equal(id, "agent-id");
    return activeAgent(id);
  });
  const storage = createTestStorage({
    getUser,
    createChatSession: async (input: InsertChatSession) => {
      const timestamp = new Date();
      const session: ChatSession = {
        id: "session-in-memory",
        petitionId: input.petitionId ?? null,
        userId: input.userId ?? null,
        userName: input.userName ?? null,
        status: input.status ?? "active",
        assignedDepartment: input.assignedDepartment ?? null,
        assignedAgent: input.assignedAgent ?? null,
        startedAt: input.startedAt ?? timestamp,
        endedAt: input.endedAt ?? null,
        metadata: input.metadata ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      sessions.set(session.id, session);
      return session;
    },
    getChatSession: async (id) => sessions.get(id),
  });
  const baseUrl = await startTestServer(t, storage, undefined, true);
  const publicBaseUrl = await startTestServer(t, storage);

  for (const assignment of [{}, { assignedAgent: null }, { assignedAgent: "agent-id" }]) {
    const createResponse = await fetch(`${publicBaseUrl}/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userName: "격리 테스트 사용자", ...assignment }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.assignedAgent, assignment.assignedAgent ?? null);
    assert.equal(getUser.mock.callCount(), assignment.assignedAgent ? 1 : 0);

    const lookupResponse = await fetch(`${baseUrl}/sessions/${created.id}`);
    assert.equal(lookupResponse.status, 200);
    assert.equal((await lookupResponse.json()).userName, "격리 테스트 사용자");
  }
  assert.deepEqual(getUser.mock.calls.map((call) => call.arguments), [["agent-id"]]);
});

test("invalid session assignment requests return 400 without storage or notifications", async (t) => {
  const storageSpies = Object.entries(rejectingStorage).map(([method, implementation]) => ({
    method,
    spy: t.mock.fn(implementation),
  }));
  const storage = createTestStorage(Object.fromEntries(
    storageSpies.map(({ method, spy }) => [method, spy]),
  ));
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer, true);
  const invalidBodies = [
    { assignedAgent: 123 },
    { assignedAgent: 0 },
    { assignedAgent: true },
    { assignedAgent: false },
    { assignedAgent: [] },
    { assignedAgent: ["agent-id"] },
    { assignedAgent: {} },
    { assignedAgent: { id: "agent-id" } },
    [],
    [{ assignedAgent: "agent-id" }],
  ];

  for (const body of invalidBodies) {
    const response = await fetch(`${baseUrl}/sessions/active-session`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

    assert.equal(response.status, 400, JSON.stringify(body));
    const responseBody = await response.json();
    // Shared schema errors are the current contract, including assignment
    // failures. Do not restore the retired per-field error response here.
    assert.equal(responseBody.error, "Invalid chat session update");
    assert.ok(Array.isArray(responseBody.details), JSON.stringify(body));
    const isArrayBody = Array.isArray(body);
    const invalidValue = isArrayBody ? body : body.assignedAgent;
    assert.deepEqual(responseBody.details.map((issue: {
      code: string; path: string[]; expected: string; received: string;
    }) => ({
      code: issue.code,
      path: issue.path,
      expected: issue.expected,
      received: issue.received,
    })), [{
      code: "invalid_type",
      path: isArrayBody ? [] : ["assignedAgent"],
      expected: isArrayBody ? "object" : "string",
      received: Array.isArray(invalidValue) ? "array" : typeof invalidValue,
    }], JSON.stringify(body));
    for (const { method, spy } of storageSpies) {
      assert.equal(spy.mock.callCount(), 0, `${method} must not be called`);
    }
    assert.equal(getWebSocketServer.mock.callCount(), 0);
    assert.equal(broadcastToSession.mock.callCount(), 0);
  }
});

test("ineligible assignment targets are rejected on update and public creation before saving or notifying", async (t) => {
  const cases: { name: string; id: string; user: User | undefined }[] = [
    { name: "missing user", id: "unknown-agent", user: undefined },
    { name: "empty id", id: "", user: undefined },
    { name: "whitespace id", id: "   ", user: undefined },
    ...["department", "approver", "customer", "unknown"].map((role) => ({
      name: `${role} role`,
      id: `${role}-user`,
      user: { ...activeAgent(`${role}-user`), role },
    })),
    ...["false", "", "TRUE"].map((isActive) => ({
      name: `inactive admin (${isActive})`,
      id: "inactive-admin",
      user: { ...activeAgent("inactive-admin"), isActive },
    })),
  ];

  for (const { name, id, user, method } of cases.flatMap((entry) =>
    ["PATCH", "POST"].map((method) => ({ ...entry, method })),
  )) {
    await t.test(`${method}: ${name}`, async (t) => {
      const getUser = t.mock.fn<AiccStorage["getUser"]>(async () => user);
      const updateChatSession = t.mock.fn(rejectUnexpectedStorageCall("updateChatSession"));
      const createChatSession = t.mock.fn(rejectUnexpectedStorageCall("createChatSession"));
      const broadcastToSession = t.mock.fn();
      const getWebSocketServer = t.mock.fn(() => ({
        broadcastToSession,
        getActiveSessionCount: () => 0,
      }));
      const baseUrl = await startTestServer(
        t, createTestStorage({ getUser, updateChatSession, createChatSession }),
        getWebSocketServer, method === "PATCH",
      );

      const response = await fetch(`${baseUrl}/sessions${method === "PATCH" ? "/existing-session" : ""}`, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ assignedAgent: id, status: "active" }),
      });

      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), {
        error: "Assigned agent must be an active admin user",
      });
      assert.deepEqual(getUser.mock.calls.map((call) => call.arguments), [[id]]);
      assert.equal(updateChatSession.mock.callCount(), 0);
      assert.equal(createChatSession.mock.callCount(), 0);
      assert.equal(getWebSocketServer.mock.callCount(), 0);
      assert.equal(broadcastToSession.mock.callCount(), 0);
    });
  }
});

test("session assignment, null unassignment and updates without assignment remain supported", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  let session: ChatSession = {
    id: "active-session",
    petitionId: null,
    userId: null,
    userName: "테스트 고객",
    status: "active",
    assignedDepartment: null,
    assignedAgent: null,
    startedAt: timestamp,
    endedAt: null,
    metadata: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    assert.equal(id, session.id);
    assert.equal(getUser.mock.callCount(), 1, "Validate the target before saving");
    session = { ...session, ...updates };
    return session;
  });
  const getUser = t.mock.fn<AiccStorage["getUser"]>(async (id) => activeAgent(id));
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(
    t, createTestStorage({ getUser, updateChatSession }), getWebSocketServer, true,
  );
  const updates = [
    { assignedAgent: "agent-id" },
    { assignedAgent: null },
    { status: "waiting" },
  ];

  for (const [index, body] of updates.entries()) {
    const response = await fetch(`${baseUrl}/sessions/${session.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, 200);
    const updated = await response.json();
    assert.equal(updated.assignedAgent, index === 0 ? "agent-id" : null);
    assert.equal(updated.status, index === 2 ? "waiting" : "active");
    assert.equal(updateChatSession.mock.callCount(), index + 1);
    assert.deepEqual(getUser.mock.calls.map((call) => call.arguments), [["agent-id"]],
      "Unassignment and unrelated edits must not look up users");
    assert.deepEqual(updateChatSession.mock.calls[index].arguments, [session.id, body]);
    assert.equal(getWebSocketServer.mock.callCount(), 1);
    assert.equal(broadcastToSession.mock.callCount(), 1);
  }
  assert.deepEqual(broadcastToSession.mock.calls[0].arguments, [
    session.id, { type: "session_started", sessionId: session.id },
  ]);
});

test("a missing session assignment can be retried successfully for the same id on the same router", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const sessionId = "retry-session";
  const assignment = { assignedAgent: "agent-id", status: "active" };
  let savedSession: ChatSession | undefined;
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async () => savedSession);
  const broadcastToSession = t.mock.fn();
  const websocket = { broadcastToSession, getActiveSessionCount: () => 0 };
  const getWebSocketServer = t.mock.fn(() => websocket);
  const baseUrl = await startTestServer(
    t, createTestStorage({ updateChatSession }), getWebSocketServer, true,
  );
  const request = {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(assignment),
  };

  const missingResponse = await fetch(`${baseUrl}/sessions/${sessionId}`, request);
  assert.equal(missingResponse.status, 404);
  assert.deepEqual(await missingResponse.json(), { error: "Session not found" });
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.deepEqual(updateChatSession.mock.calls[0].arguments, [sessionId, assignment]);
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);

  // Only make storage succeed after the first response has been fully consumed.
  savedSession = {
    id: sessionId,
    petitionId: null,
    userId: null,
    userName: "재시도 테스트 고객",
    status: "active",
    assignedDepartment: "고객지원",
    assignedAgent: "agent-id",
    startedAt: timestamp,
    endedAt: null,
    metadata: null,
    createdAt: timestamp,
    updatedAt: new Date("2026-01-02T00:00:00.000Z"),
  };

  const retryResponse = await fetch(`${baseUrl}/sessions/${sessionId}`, request);
  assert.equal(retryResponse.status, 200);
  assert.deepEqual(await retryResponse.json(), JSON.parse(JSON.stringify(savedSession)));
  assert.equal(updateChatSession.mock.callCount(), 2);
  assert.deepEqual(updateChatSession.mock.calls[1].arguments, [sessionId, assignment]);
  assert.equal(getWebSocketServer.mock.callCount(), 1);
  assert.deepEqual(getWebSocketServer.mock.calls[0].arguments, []);
  assert.equal(broadcastToSession.mock.callCount(), 1);
  assert.deepEqual(broadcastToSession.mock.calls[0].arguments, [
    sessionId, { type: "session_started", sessionId },
  ]);
});

test("a missing assignment retried by another agent does not reuse the failed request", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const sessionId = "different-agent-retry-session";
  const firstAssignment = { assignedAgent: "agent-a", status: "active" };
  const retryAssignment = { assignedAgent: "agent-b", status: "active" };
  const savedSession: ChatSession = {
    id: sessionId,
    petitionId: null,
    userId: null,
    userName: "담당자 재시도 고객",
    status: "active",
    assignedDepartment: "고객지원",
    assignedAgent: "agent-b",
    startedAt: timestamp,
    endedAt: null,
    metadata: null,
    createdAt: timestamp,
    updatedAt: new Date("2026-01-02T00:00:00.000Z"),
  };
  let saveAttempt = 0;
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(
    async () => saveAttempt++ === 0 ? undefined : savedSession,
  );
  const getUser = t.mock.fn<AiccStorage["getUser"]>(async (id) => activeAgent(id));
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(
    t, createTestStorage({ getUser, updateChatSession }), getWebSocketServer, true,
  );
  const sendAssignment = (assignment: typeof firstAssignment) => fetch(`${baseUrl}/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(assignment),
  });

  const missingResponse = await sendAssignment(firstAssignment);
  assert.equal(missingResponse.status, 404);
  assert.deepEqual(await missingResponse.json(), { error: "Session not found" });
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [
    [sessionId, firstAssignment],
  ]);
  assert.deepEqual(getUser.mock.calls.map((call) => call.arguments), [["agent-a"]]);
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);

  const retryResponse = await sendAssignment(retryAssignment);
  assert.equal(retryResponse.status, 200);
  assert.deepEqual(await retryResponse.json(), JSON.parse(JSON.stringify(savedSession)));
  assert.equal(savedSession.assignedAgent, retryAssignment.assignedAgent);
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [
    [sessionId, firstAssignment],
    [sessionId, retryAssignment],
  ]);
  assert.deepEqual(getUser.mock.calls.map((call) => call.arguments), [["agent-a"], ["agent-b"]]);
  assert.equal(getWebSocketServer.mock.callCount(), 1);
  assert.equal(broadcastToSession.mock.callCount(), 1);
  assert.deepEqual(broadcastToSession.mock.calls[0].arguments, [
    sessionId, { type: "session_started", sessionId },
  ]);
});

test("a failed assignment notification does not prevent a later session assignment on the same router", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const sessions = new Map<string, ChatSession>(
    ["first-session", "second-session"].map((id) => [id, {
      id,
      petitionId: null,
      userId: null,
      userName: "테스트 고객",
      status: "waiting",
      assignedDepartment: null,
      assignedAgent: null,
      startedAt: timestamp,
      endedAt: null,
      metadata: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    }]),
  );
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
    const current = sessions.get(id);
    assert.ok(current, "Both requests must update an existing session");
    const updated = { ...current, ...updates };
    sessions.set(id, updated);
    return updated;
  });
  const notificationError = new Error("First assignment notification failed");
  const delivered: Array<{ id: string; message: unknown }> = [];
  const broadcastToSession = t.mock.fn((id: string, message: unknown) => {
    if (id === "first-session") throw notificationError;
    delivered.push({ id, message });
  });
  // Every lookup returns this exact object; neither router nor transport is reset.
  const websocket = { broadcastToSession, getActiveSessionCount: () => 0 };
  const getWebSocketServer = t.mock.fn(() => websocket);
  const errorLog = t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(
    t, createTestStorage({ updateChatSession }), getWebSocketServer, true,
  );
  const assignments = [
    { id: "first-session", updates: { assignedAgent: "first-agent", status: "active" } },
    { id: "second-session", updates: { assignedAgent: "second-agent", status: "active" } },
  ];

  // Consume and check the first response before issuing the second request.
  for (const [index, { id, updates }] of assignments.entries()) {
    const response = await fetch(`${baseUrl}/sessions/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(updates),
    });
    assert.equal(response.status, 200, "Notification failure must not undo a successful save");
    assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(sessions.get(id))));
    assert.equal(sessions.get(id)?.assignedAgent, updates.assignedAgent);
    assert.equal(sessions.get(id)?.status, "active");
    assert.equal(updateChatSession.mock.callCount(), index + 1, "No storage retry is needed");
    assert.deepEqual(updateChatSession.mock.calls[index].arguments, [id, updates]);
    assert.equal(getWebSocketServer.mock.callCount(), index + 1);
    assert.equal(broadcastToSession.mock.callCount(), index + 1);
    assert.deepEqual(broadcastToSession.mock.calls[index].arguments, [
      id, { type: "session_started", sessionId: id },
    ]);
    assert.equal(errorLog.mock.callCount(), 1, "Only the first notification must log an error");
    assert.ok(errorLog.mock.calls[0].arguments.includes(notificationError));
    assert.deepEqual(delivered, index === 0 ? [] : [{
      id: "second-session",
      message: { type: "session_started", sessionId: "second-session" },
    }]);
  }
  assert.equal(sessions.get("first-session")?.assignedAgent, "first-agent");
});

test("concurrent saved assignments retain their responses and separate notification errors", { timeout: 10_000 }, async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const cases = ["first", "second"].map((name) => ({
    id: `${name}-session`,
    updates: { assignedAgent: `${name}-agent` },
    error: new Error(`${name} notification failed`),
    saved: {
      id: `${name}-session`,
      petitionId: null,
      userId: null,
      userName: `${name} customer`,
      status: "active",
      assignedDepartment: null,
      assignedAgent: `${name}-agent`,
      startedAt: timestamp,
      endedAt: null,
      metadata: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    } satisfies ChatSession,
  }));
  const pending = new Map<string, (session: ChatSession) => void>();
  let bothStarted!: () => void;
  const bothStartedPromise = new Promise<void>((resolve) => { bothStarted = resolve; });
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>((id) =>
    new Promise((resolve) => {
      pending.set(id, resolve);
      if (pending.size === cases.length) bothStarted();
    }),
  );
  const broadcastToSession = t.mock.fn((id: string, _message: unknown) => {
    const entry = cases.find((entry) => entry.id === id);
    assert.ok(entry, "Only the saved session may be notified");
    throw entry.error;
  });
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const errorLog = t.mock.method(console, "error", () => {});
  const baseUrl = await startTestServer(
    t, createTestStorage({ updateChatSession }), getWebSocketServer, true,
  );
  const requests = cases.map(({ id, updates }) => fetch(`${baseUrl}/sessions/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(updates),
    signal: AbortSignal.timeout(5_000),
  }));
  try {
    await Promise.race([
      bothStartedPromise,
      ...requests.map((request) => request.then(() => {
        assert.fail("Neither request may complete before both saves are pending");
      })),
    ]);
    assert.equal(updateChatSession.mock.callCount(), 2);
    for (const entry of cases) {
      assert.equal(updateChatSession.mock.calls.filter((call) =>
        call.arguments[0] === entry.id
        && JSON.stringify(call.arguments[1]) === JSON.stringify(entry.updates),
      ).length, 1);
    }
    assert.equal(getWebSocketServer.mock.callCount(), 0);
    assert.equal(broadcastToSession.mock.callCount(), 0);
    assert.equal(errorLog.mock.callCount(), 0);

    // Finish in reverse order to expose accidental sharing of request state.
    for (const [completed, index] of [1, 0].entries()) {
      const entry = cases[index];
      pending.get(entry.id)!(entry.saved);
      const response = await requests[index];
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(entry.saved)));
      assert.equal(getWebSocketServer.mock.callCount(), completed + 1);
      assert.equal(broadcastToSession.mock.callCount(), completed + 1);
      assert.deepEqual(broadcastToSession.mock.calls[completed].arguments, [
        entry.id, { type: "session_started", sessionId: entry.id },
      ]);
      assert.equal(errorLog.mock.callCount(), completed + 1);
      assert.deepEqual(errorLog.mock.calls[completed].arguments, [
        `[AICC] Failed to notify session ${entry.id} after update:`, entry.error,
      ]);
      assert.equal(errorLog.mock.calls[completed].arguments[1], entry.error);
    }
  } finally {
    for (const entry of cases) pending.get(entry.id)?.(entry.saved);
    await Promise.allSettled(requests);
  }
});

test("session assignment recovers after two consecutive save failures without stale errors or notifications", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const updates = { assignedAgent: "retry-agent-id" };
  const saved: ChatSession = {
    id: "retry-session",
    petitionId: null,
    userId: null,
    userName: "테스트 고객",
    status: "active",
    assignedDepartment: null,
    assignedAgent: updates.assignedAgent,
    startedAt: timestamp,
    endedAt: null,
    metadata: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const storageErrors = [
    new Error("First assignment save failed"),
    new Error("Second assignment save failed"),
  ];
  let saveAttempts = 0;
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async () => {
    const error = storageErrors[saveAttempts++];
    if (error) throw error;
    return saved;
  });
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(
    t, createTestStorage({ updateChatSession }), getWebSocketServer, true,
  );

  for (const [index, error] of storageErrors.entries()) {
    const response = await fetch(`${baseUrl}/sessions/${saved.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(updates),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: error.message });
    assert.equal(updateChatSession.mock.callCount(), index + 1);
    assert.deepEqual(updateChatSession.mock.calls[index].arguments, [saved.id, updates]);
    assert.equal(getWebSocketServer.mock.callCount(), 0);
    assert.equal(broadcastToSession.mock.callCount(), 0);
  }

  const response = await fetch(`${baseUrl}/sessions/${saved.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(updates),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(saved)));
  assert.equal(updateChatSession.mock.callCount(), 3);
  assert.deepEqual(updateChatSession.mock.calls[2].arguments, [saved.id, updates]);
  assert.equal(getWebSocketServer.mock.callCount(), 1);
  assert.equal(broadcastToSession.mock.callCount(), 1);
  assert.deepEqual(broadcastToSession.mock.calls[0].arguments, [
    saved.id, { type: "session_started", sessionId: saved.id },
  ]);
});

test("failed agent replacement preserves the existing assignment without websocket lookup or notification", async (t) => {
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const session: ChatSession = {
    id: "assigned-session",
    petitionId: null,
    userId: "customer-id",
    userName: "테스트 고객",
    status: "active",
    assignedDepartment: "고객지원",
    assignedAgent: "original-agent-id",
    startedAt: timestamp,
    endedAt: null,
    metadata: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const originalResponse = JSON.parse(JSON.stringify(session));
  const sessions = new Map([[session.id, session]]);
  const getChatSession = t.mock.fn<AiccStorage["getChatSession"]>(
    async (id) => sessions.get(id),
  );
  const storageError = new Error("Agent replacement could not be saved");
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async () => {
    throw storageError;
  });
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(
    t, createTestStorage({ getChatSession, updateChatSession }), getWebSocketServer, true,
  );

  const initialResponse = await fetch(`${baseUrl}/sessions/${session.id}`);
  assert.equal(initialResponse.status, 200);
  assert.deepEqual(await initialResponse.json(), originalResponse);

  const replacement = { assignedAgent: "replacement-agent-id" };
  const response = await fetch(`${baseUrl}/sessions/${session.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(replacement),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: storageError.message });
  assert.equal(updateChatSession.mock.callCount(), 1);
  assert.deepEqual(updateChatSession.mock.calls[0].arguments, [session.id, replacement]);
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);

  const lookupResponse = await fetch(`${baseUrl}/sessions/${session.id}`);
  assert.equal(lookupResponse.status, 200);
  const persistedSession = await lookupResponse.json();
  assert.equal(persistedSession.assignedAgent, "original-agent-id");
  assert.deepEqual(persistedSession, originalResponse);
  assert.deepEqual(getChatSession.mock.calls.map((call) => call.arguments), [
    [session.id], [session.id],
  ]);
  assert.equal(updateChatSession.mock.callCount(), 1, "The lookup must not retry replacement");
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);
});

test("missing assignment does not trigger a start notification on a later ordinary update", async (t) => {
  const sessionId = "missing-assignment-session";
  const timestamp = new Date("2026-01-01T00:00:00.000Z");
  const savedSession: ChatSession = {
    id: sessionId,
    petitionId: null,
    userId: "customer-id",
    userName: "수정된 고객",
    status: "active",
    assignedDepartment: "고객지원",
    assignedAgent: null,
    startedAt: timestamp,
    endedAt: null,
    metadata: null,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const assignmentUpdates = { assignedAgent: "agent-id" };
  const ordinaryUpdates = { userName: savedSession.userName };
  const savedResults: Array<ChatSession | undefined> = [undefined, savedSession];
  const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(
    async () => savedResults.shift(),
  );
  const broadcastToSession = t.mock.fn();
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount: () => 0,
  }));
  const baseUrl = await startTestServer(
    t, createTestStorage({ updateChatSession }), getWebSocketServer, true,
  );

  const failedAssignmentResponse = await fetch(`${baseUrl}/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(assignmentUpdates),
  });
  assert.equal(failedAssignmentResponse.status, 404);
  assert.deepEqual(await failedAssignmentResponse.json(), { error: "Session not found" });
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [
    [sessionId, assignmentUpdates],
  ]);
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);

  const ordinaryUpdateResponse = await fetch(`${baseUrl}/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(ordinaryUpdates),
  });
  assert.equal(ordinaryUpdateResponse.status, 200);
  assert.deepEqual(await ordinaryUpdateResponse.json(), JSON.parse(JSON.stringify(savedSession)));
  assert.deepEqual(updateChatSession.mock.calls.map((call) => call.arguments), [
    [sessionId, assignmentUpdates],
    [sessionId, ordinaryUpdates],
  ]);
  assert.equal(getWebSocketServer.mock.callCount(), 0);
  assert.equal(broadcastToSession.mock.callCount(), 0);
});

for (const failureOrder of [[0, 1], [1, 0]]) {
  test(`concurrent assignment failures keep their own errors when saves reject in order ${failureOrder.join(", ")}`, { timeout: 10_000 }, async (t) => {
    const assignments = ["first", "second"].map((name) => {
      let rejectSave!: (error: Error) => void;
      let markEntered!: () => void;
      const save = new Promise<ChatSession>((_resolve, reject) => {
        rejectSave = reject;
      });
      const entered = new Promise<void>((resolve) => {
        markEntered = resolve;
      });
      return {
        id: `${name}-session`,
        updates: { assignedAgent: `${name}-agent` },
        error: new Error(`${name} assignment could not be saved`),
        save,
        entered,
        rejectSave,
        markEntered,
        responded: false,
      };
    });
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      const assignment = assignments.find((entry) => entry.id === id);
      assert.ok(assignment, `Unexpected session: ${id}`);
      assert.deepEqual(updates, assignment.updates);
      assignment.markEntered();
      return await assignment.save;
    });
    const broadcastToSession = t.mock.fn();
    const getActiveSessionCount = t.mock.fn(() => 0);
    const getWebSocketServer = t.mock.fn(() => ({
      broadcastToSession,
      getActiveSessionCount,
    }));
    const baseUrl = await startTestServer(
      t, createTestStorage({ updateChatSession }), getWebSocketServer, true,
    );
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      for (const assignment of assignments) assignment.rejectSave(assignment.error);
    });
    const responses = assignments.map((assignment) =>
      fetch(`${baseUrl}/sessions/${assignment.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(assignment.updates),
        signal: controller.signal,
      }).then(async (response) => {
        assignment.responded = true;
        return { status: response.status, body: await response.json() };
      }),
    );
    // Observe both requests immediately, including if the test must abort them.
    const allResponses = Promise.allSettled(responses);
    const assertNoNotifications = () => {
      assert.equal(getWebSocketServer.mock.callCount(), 0);
      assert.equal(broadcastToSession.mock.callCount(), 0);
      assert.equal(getActiveSessionCount.mock.callCount(), 0);
    };

    await Promise.all(assignments.map((assignment) => assignment.entered));
    assert.equal(updateChatSession.mock.callCount(), 2);
    for (const assignment of assignments) {
      assert.equal(assignment.responded, false, "Both requests must wait for their own save");
      assert.equal(updateChatSession.mock.calls.filter((call) =>
        call.arguments[0] === assignment.id
        && JSON.stringify(call.arguments[1]) === JSON.stringify(assignment.updates),
      ).length, 1);
    }
    assertNoNotifications();

    const [first, second] = failureOrder;
    assignments[first].rejectSave(assignments[first].error);
    assert.deepEqual(await responses[first], {
      status: 400,
      body: { error: assignments[first].error.message },
    });
    assert.equal(assignments[second].responded, false, "The other save must still be pending");
    assertNoNotifications();

    assignments[second].rejectSave(assignments[second].error);
    assert.deepEqual(await responses[second], {
      status: 400,
      body: { error: assignments[second].error.message },
    });
    await allResponses;
    assert.equal(updateChatSession.mock.callCount(), 2, "Failures must not retry either save");
    assertNoNotifications();
  });

for (const firstCompleted of ["missing", "saved"] as const) {
  test(`concurrent missing and saved assignments stay independent when ${firstCompleted} completes first`, {
    timeout: 5_000,
  }, async (t) => {
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((complete) => { resolve = complete; });
      return { promise, resolve };
    }

    const timestamp = new Date("2026-01-01T00:00:00.000Z");
    const savedSession: ChatSession = {
      id: "saved-session",
      petitionId: null,
      userId: "saved-customer",
      userName: "정상 배정 고객",
      status: "active",
      assignedDepartment: "고객지원",
      assignedAgent: "saved-agent",
      startedAt: timestamp,
      endedAt: null,
      metadata: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    const requests = {
      missing: {
        id: "missing-session",
        updates: { assignedAgent: "missing-agent" },
        entered: deferred<void>(),
        save: deferred<ChatSession | undefined>(),
        responseReceived: false,
      },
      saved: {
        id: savedSession.id,
        updates: { assignedAgent: savedSession.assignedAgent },
        entered: deferred<void>(),
        save: deferred<ChatSession | undefined>(),
        responseReceived: false,
      },
    };
    const updateChatSession = t.mock.fn<AiccStorage["updateChatSession"]>(async (id, updates) => {
      const request = Object.values(requests).find((candidate) => candidate.id === id);
      assert.ok(request, `Unexpected session ID: ${id}`);
      assert.deepEqual(updates, request.updates);
      request.entered.resolve();
      return request.save.promise;
    });
    const broadcastToSession = t.mock.fn();
    const getWebSocketServer = t.mock.fn(() => ({
      broadcastToSession,
      getActiveSessionCount: () => 0,
    }));
    const baseUrl = await startTestServer(
      t, createTestStorage({ updateChatSession }), getWebSocketServer, true,
    );
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      requests.missing.save.resolve(undefined);
      requests.saved.save.resolve(savedSession);
    });
    const send = async (key: keyof typeof requests) => {
      const request = requests[key];
      const response = await fetch(`${baseUrl}/sessions/${request.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request.updates),
        signal: controller.signal,
      });
      request.responseReceived = true;
      return { status: response.status, body: await response.json() };
    };
    const responses = { missing: send("missing"), saved: send("saved") };
    // Observe rejections even if an earlier assertion fails before awaiting the responses.
    void Promise.allSettled(Object.values(responses));
    await Promise.all(Object.values(requests).map((request) => request.entered.promise));

    function assertStorageCalls() {
      assert.equal(updateChatSession.mock.callCount(), 2);
      for (const request of Object.values(requests)) {
        assert.deepEqual(
          updateChatSession.mock.calls
            .filter((call) => call.arguments[0] === request.id)
            .map((call) => call.arguments),
          [[request.id, request.updates]],
        );
      }
    }
    function assertNotifications(expectedCount: number) {
      assert.equal(getWebSocketServer.mock.callCount(), expectedCount);
      assert.deepEqual(
        broadcastToSession.mock.calls.map((call) => call.arguments),
        expectedCount === 0 ? [] : [
          [savedSession.id, { type: "session_started", sessionId: savedSession.id }],
        ],
      );
    }
    const expectedResponses = {
      missing: { status: 404, body: { error: "Session not found" } },
      saved: { status: 200, body: JSON.parse(JSON.stringify(savedSession)) },
    };

    // Both PATCH handlers have reached their own unresolved storage operation.
    assertStorageCalls();
    assert.equal(requests.missing.responseReceived, false);
    assert.equal(requests.saved.responseReceived, false);
    assertNotifications(0);

    requests[firstCompleted].save.resolve(firstCompleted === "saved" ? savedSession : undefined);
    assert.deepEqual(await responses[firstCompleted], expectedResponses[firstCompleted]);
    const secondCompleted = firstCompleted === "missing" ? "saved" : "missing";
    assert.equal(requests[firstCompleted].responseReceived, true);
    assert.equal(requests[secondCompleted].responseReceived, false,
      "The other PATCH must remain pending until its own storage operation completes");
    assertStorageCalls();
    assertNotifications(firstCompleted === "saved" ? 1 : 0);

    requests[secondCompleted].save.resolve(secondCompleted === "saved" ? savedSession : undefined);
    assert.deepEqual(await responses[secondCompleted], expectedResponses[secondCompleted]);
    assert.equal(requests.missing.responseReceived, true);
    assert.equal(requests.saved.responseReceived, true);
    assertStorageCalls();
    assertNotifications(1);
  });
}

}

for (const path of ["/statistics", "/statistics/2026-01-15"]) {
test(`anonymous GET ${path} returns 401 without storage or websocket access`, async (t) => {
  const storageSpies = Object.entries(rejectingStorage).map(([method, implementation]) => ({
    method,
    spy: t.mock.fn(implementation),
  }));
  const storage = createTestStorage(Object.fromEntries(
    storageSpies.map(({ method, spy }) => [method, spy]),
  ));
  const broadcastToSession = t.mock.fn();
  const getActiveSessionCount = t.mock.fn(() => 0);
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer);

  const response = await fetch(`${baseUrl}${path}`);

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });
  for (const { method, spy } of storageSpies) {
    assert.deepEqual(spy.mock.calls, [], `${method} must not be called before authentication`);
  }
  assert.deepEqual(getWebSocketServer.mock.calls, []);
  assert.deepEqual(getActiveSessionCount.mock.calls, []);
  assert.deepEqual(broadcastToSession.mock.calls, []);
});
}

test("anonymous POST /statistics returns 401 without storage or websocket access, unlike public usage routes", async (t) => {
  const storageSpies = Object.entries(rejectingStorage).map(([method, implementation]) => ({
    method,
    spy: t.mock.fn(implementation),
  }));
  const storage = createTestStorage(Object.fromEntries(
    storageSpies.map(({ method, spy }) => [method, spy]),
  ));
  const broadcastToSession = t.mock.fn();
  const getActiveSessionCount = t.mock.fn(() => 0);
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer, false);
  // Prove the request is valid so input rejection cannot mask missing authentication.
  const body = insertAiccStatisticSchema.parse({
    date: "2026-01-15",
    totalSessions: "10",
    activeSessions: "2",
    avgResponseTime: "3",
    avgSessionDuration: "120",
    aiResolvedRate: "80",
    satisfactionScore: "4",
    sttUsageCount: "5",
    ttsUsageCount: "6",
  });

  const response = await fetch(`${baseUrl}/statistics`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { message: "인증이 필요합니다." });

  // These public endpoints reach input validation rather than the authentication guard.
  for (const path of ["/statistics/increment-stt", "/statistics/increment-tts"]) {
    const usageResponse = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(usageResponse.status, 400, `${path} must remain public`);
    assert.deepEqual(await usageResponse.json(), { error: "A valid sessionId is required" });
  }

  for (const { method, spy } of storageSpies) {
    assert.deepEqual(spy.mock.calls, [], `${method} must not be called`);
  }
  assert.deepEqual(getWebSocketServer.mock.calls, []);
  assert.deepEqual(getActiveSessionCount.mock.calls, []);
  assert.deepEqual(broadcastToSession.mock.calls, []);
});

test("authenticated GET /statistics/:date returns only the requested statistic without other storage or websocket access", async (t) => {
  const date = "2026-01-15";
  const statistic: AiccStatistic = {
    id: "requested-date-statistic",
    date,
    totalSessions: "37",
    activeSessions: "4",
    avgResponseTime: "12",
    avgSessionDuration: "180",
    aiResolvedRate: "73",
    satisfactionScore: "4.5",
    sttUsageCount: "9",
    ttsUsageCount: "11",
    createdAt: new Date("2026-01-15T23:00:00.000Z"),
  };
  const getAiccStatisticByDate = t.mock.fn(async (_date: string) => statistic);
  const storageSpies = Object.entries(rejectingStorage)
    .filter(([method]) => method !== "getAiccStatisticByDate")
    .map(([method, implementation]) => ({
      method,
      spy: t.mock.fn(implementation),
    }));
  const storage = createTestStorage({
    ...Object.fromEntries(storageSpies.map(({ method, spy }) => [method, spy])),
    getAiccStatisticByDate,
  });
  const broadcastToSession = t.mock.fn();
  const getActiveSessionCount = t.mock.fn(() => 99);
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer, true);

  const response = await fetch(`${baseUrl}/statistics/${date}`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ...statistic,
    createdAt: statistic.createdAt!.toISOString(),
  });
  assert.equal(getAiccStatisticByDate.mock.callCount(), 1);
  assert.deepEqual(getAiccStatisticByDate.mock.calls[0].arguments, [date]);
  for (const { method, spy } of storageSpies) {
    assert.deepEqual(spy.mock.calls, [], `${method} must not be called for a date lookup`);
  }
  assert.deepEqual(getWebSocketServer.mock.calls, []);
  assert.deepEqual(getActiveSessionCount.mock.calls, []);
  assert.deepEqual(broadcastToSession.mock.calls, []);
});

for (const scenario of [
  { name: "missing", status: 404, error: "Statistic not found" },
  { name: "rejected", status: 500, error: "Failed to get AICC statistic" },
] as const) {
test(`authenticated date statistic ${scenario.name} lookup is read-only and allows another date to succeed`, async (t) => {
  const failedDate = "2026-01-15";
  const successfulDate = "2026-01-16";
  const statistic: AiccStatistic = {
    id: "date-statistic",
    date: successfulDate,
    totalSessions: "10",
    activeSessions: "2",
    avgResponseTime: "3",
    avgSessionDuration: "120",
    aiResolvedRate: "80",
    satisfactionScore: "4",
    sttUsageCount: "5",
    ttsUsageCount: "6",
    createdAt: new Date("2026-01-16T12:00:00.000Z"),
  };
  const getAiccStatisticByDate = t.mock.fn(async (date: string) => {
    if (date === failedDate) {
      if (scenario.name === "rejected") throw new Error("Injected statistic lookup failure");
      return undefined;
    }
    assert.equal(date, successfulDate);
    return statistic;
  });
  const storageSpies = Object.entries(rejectingStorage)
    .filter(([method]) => method !== "getAiccStatisticByDate")
    .map(([method, implementation]) => ({ method, spy: t.mock.fn(implementation) }));
  const storage = createTestStorage({
    ...Object.fromEntries(storageSpies.map(({ method, spy }) => [method, spy])),
    getAiccStatisticByDate,
  });
  const broadcastToSession = t.mock.fn();
  const getActiveSessionCount = t.mock.fn(() => 0);
  const getWebSocketServer = t.mock.fn(() => ({
    broadcastToSession,
    getActiveSessionCount,
  }));
  const baseUrl = await startTestServer(t, storage, getWebSocketServer, true);
  const assertReadOnly = () => {
    for (const { method, spy } of storageSpies) {
      assert.deepEqual(spy.mock.calls, [], `${method} must not be called by a date lookup`);
    }
    assert.deepEqual(getWebSocketServer.mock.calls, []);
    assert.deepEqual(getActiveSessionCount.mock.calls, []);
    assert.deepEqual(broadcastToSession.mock.calls, []);
  };

  const failedResponse = await fetch(`${baseUrl}/statistics/${failedDate}`);
  assert.equal(failedResponse.status, scenario.status);
  assert.deepEqual(await failedResponse.json(), { error: scenario.error });
  assert.deepEqual(getAiccStatisticByDate.mock.calls.map(({ arguments: args }) => args), [[failedDate]]);
  assertReadOnly();

  const successfulResponse = await fetch(`${baseUrl}/statistics/${successfulDate}`);
  assert.equal(successfulResponse.status, 200);
  assert.deepEqual(await successfulResponse.json(), {
    ...statistic,
    createdAt: statistic.createdAt!.toISOString(),
  });
  assert.deepEqual(getAiccStatisticByDate.mock.calls.map(({ arguments: args }) => args), [
    [failedDate], [successfulDate],
  ]);
  assertReadOnly();
});
}


test("statistics routes use injected sessions, statistics, and websocket state", async (t) => {
  const statistics = new Map<string, AiccStatistic>();
  const today = new Date().toISOString().split("T")[0];
  let websocketLookups = 0;
  const storage = createTestStorage({
    getChatSession: async (id) => ({
      id,
      petitionId: null,
      userId: null,
      userName: "usage test",
      status: "active",
      assignedDepartment: null,
      assignedAgent: null,
      startedAt: new Date(),
      endedAt: null,
      metadata: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    getAiccStatisticByDate: async (date) =>
      Array.from(statistics.values()).find((statistic) => statistic.date === date),
    getAllAiccStatistics: async () => Array.from(statistics.values()),
    getAllChatSessions: async () => [
      { id: "today-session", createdAt: `${today}T01:00:00.000Z` },
    ] as ChatSession[],
    createAiccStatistic: async (input: InsertAiccStatistic) => {
      const statistic: AiccStatistic = {
        id: "stat-in-memory",
        date: input.date,
        totalSessions: input.totalSessions ?? "0",
        activeSessions: input.activeSessions ?? "0",
        avgResponseTime: input.avgResponseTime ?? "0",
        avgSessionDuration: input.avgSessionDuration ?? "0",
        aiResolvedRate: input.aiResolvedRate ?? "0",
        satisfactionScore: input.satisfactionScore ?? "0",
        sttUsageCount: input.sttUsageCount ?? "0",
        ttsUsageCount: input.ttsUsageCount ?? "0",
        createdAt: new Date(),
      };
      statistics.set(statistic.id, statistic);
      return statistic;
    },
    updateAiccStatistic: async (id, updates) => {
      const current = statistics.get(id);
      if (!current) return undefined;
      const updated = { ...current, ...updates };
      statistics.set(id, updated);
      return updated;
    },
  });
  const baseUrl = await startTestServer(
    t,
    storage,
    () => ({
      broadcastToSession: () => {},
      getActiveSessionCount: () => {
        websocketLookups += 1;
        return 3;
      },
    }),
    true,
  );

  const response = await fetch(`${baseUrl}/statistics`);
  assert.equal(response.status, 200);
  const [created] = await response.json();
  assert.equal(created.totalSessions, "1");
  assert.equal(created.activeSessions, "3");

  const sttResponse = await fetch(`${baseUrl}/statistics/increment-stt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: "usage-session" }),
  });
  assert.equal(sttResponse.status, 200);
  assert.deepEqual(await sttResponse.json(), { success: true, count: 1 });

  const ttsResponse = await fetch(`${baseUrl}/statistics/increment-tts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: "usage-session" }),
  });
  assert.equal(ttsResponse.status, 200);
  assert.deepEqual(await ttsResponse.json(), { success: true, count: 1 });
  assert.equal(websocketLookups, 3);
});
