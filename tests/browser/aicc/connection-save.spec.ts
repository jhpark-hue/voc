import type { WebSocketRoute } from "@playwright/test";
import { test as isolatedTest, expect } from "./fixtures";

type Failure = "token" | "close";
type Session = {
  id: string;
  userName: string;
  status: string;
  assignedAgent: string | null;
  createdAt: string;
};

type ConnectionWindow = Window & {
  releaseChatConnection: () => void;
  pendingChatState: () => number;
  tokenRequests: number;
  tokenBodiesRead: number;
  tokenErrorBodiesRead: number;
  historyErrorBodiesRead: number;
  historyBodiesRead: number;
};
type HistoryMessage = {
  id: string;
  sessionId: string;
  senderType: string;
  senderName: string;
  content: string;
  createdAt: string;
};

const test = isolatedTest.extend<{
  failure: Failure;
  savedAssignment: boolean;
  holdToken: boolean;
  secondSavedSession: boolean;
  connection: {
    writes: { method: string; path: string; body: unknown }[];
    tokens: number;
    sockets: WebSocketRoute[];
    joins: string[];
    messages: { socketIndex: number; type: string; content: string }[];
    savedLists: Session[][];
    releaseToken: (success: boolean) => void;
    gateSocket: () => Promise<void>;
    historyReads: string[];
    historyFailure: boolean;
    historyMessages: HistoryMessage[];
    historyGate: Promise<void> | null;
  };
}>({
  failure: ["token", { option: true }],
  savedAssignment: [false, { option: true }],
  holdToken: [false, { option: true }],
  secondSavedSession: [false, { option: true }],
  connection: async ({ page, failure, savedAssignment, holdToken, secondSavedSession }, use) => {
    const sessions: Session[] = [{
      id: "waiting-reconnect", userName: "격리된 대기 고객",
      status: "active", assignedAgent: savedAssignment ? "layout-admin" : null,
      createdAt: "2026-01-01T00:00:00.000Z",
    }];
    if (secondSavedSession) sessions.push({
      id: "independent-reconnect", userName: "격리된 두 번째 고객",
      status: "active", assignedAgent: "layout-admin",
      createdAt: "2026-01-01T00:01:00.000Z",
    });
    let releaseToken!: (success: boolean) => void;
    const tokenResult = new Promise<boolean>((resolve) => { releaseToken = resolve; });
    const state = {
      writes: [] as { method: string; path: string; body: unknown }[],
      tokens: 0,
      sockets: [] as WebSocketRoute[],
      joins: [] as string[],
      messages: [] as { socketIndex: number; type: string; content: string }[],
      savedLists: [] as Session[][],
      releaseToken,
      gateSocket: async () => { await gateSocket(); },
      historyReads: [] as string[],
      historyFailure: false,
      historyMessages: [] as HistoryMessage[],
      historyGate: null as Promise<void> | null,
    };
    const gateSocket = () => page.evaluate(() => {
        // Install after navigation, on top of Playwright's routed socket mock.
        // Gate its open event/state because routeWebSocket opens immediately.
        const NativeWebSocket = window.WebSocket;
        let first = true;
        class GatedWebSocket extends NativeWebSocket {
          private held = false;
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            if (new URL(String(url), location.href).pathname !== "/ws/chat" || !first) return;
            first = false;
            this.held = true;
            let state = this.readyState;
            Object.defineProperty(this, "readyState", {
              get: () => this.held && state !== NativeWebSocket.CLOSED
                ? NativeWebSocket.CONNECTING : state,
              set: (value: number) => { state = value; },
            });
            this.addEventListener("open", (event) => {
              if (this.held) event.stopImmediatePropagation();
            });
            const controls = window as unknown as ConnectionWindow;
            controls.pendingChatState = () => this.readyState;
            controls.releaseChatConnection = () => {
              this.held = false;
              this.dispatchEvent(new Event("open"));
            };
          }
        }
        window.WebSocket = GatedWebSocket;
      });
    const unexpectedSockets: string[] = [];
    await page.routeWebSocket("**/*", (socket) => {
      const path = new URL(socket.url()).pathname;
      // Vite also opens a root-path HMR socket. Keep it isolated and idle;
      // closing it would trigger the dev client's reconnection polling.
      if (path === "/") return;
      if (path !== "/ws/chat") {
        unexpectedSockets.push(socket.url());
        socket.close();
        return;
      }
      state.sockets.push(socket);
      socket.onMessage((message) => {
        const data = JSON.parse(String(message));
        if (data.type === "message") {
          state.messages.push({ ...data, socketIndex: state.sockets.indexOf(socket) });
        }
        if (data.type !== "join") return;
        state.joins.push(data.sessionId);
      });
    });
    await page.route("**/api/aicc/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const method = request.method();
      if (method === "POST" && path === "/api/aicc/ws-token") {
        state.tokens++;
        const success = state.tokens === 1 && holdToken
          ? await tokenResult : !(state.tokens === 1 && failure === "token");
        return route.fulfill(!success
          ? { status: 503, json: { message: "Deliberate token failure" } }
          : { json: { token: "isolated-reconnection-token" } });
      }
      if (method === "GET" && path === "/api/aicc/sessions") {
        state.savedLists.push(structuredClone(sessions));
        return route.fulfill({ json: sessions });
      }
      if (method === "GET" && /^\/api\/aicc\/sessions\/(waiting-reconnect|created-reconnect|independent-reconnect)\/messages$/.test(path)) {
        state.historyReads.push(path);
        const failed = state.historyFailure;
        if (state.historyGate) await state.historyGate;
        return route.fulfill(failed
          ? { status: 503, json: { message: "Deliberate history failure" } }
          : { json: state.historyMessages });
      }
      if (method !== "GET") {
        state.writes.push({ method, path, body: request.postDataJSON() });
      }
      if (method === "POST" && path === "/api/aicc/sessions") {
        const body = request.postDataJSON();
        const session = {
          id: "created-reconnect", userName: body.userName,
          assignedAgent: body.assignedAgent, status: "active",
          createdAt: "2026-01-01T00:00:00.000Z",
        };
        sessions.push(session);
        return route.fulfill({ json: session });
      }
      if (method === "PATCH" && path === "/api/aicc/sessions/waiting-reconnect") {
        Object.assign(sessions[0], request.postDataJSON());
        return route.fulfill({ json: sessions[0] });
      }
      // The base fixture rejects everything not explicitly isolated here.
      return route.fallback();
    });
    await page.addInitScript(() => {
      const controls = window as unknown as ConnectionWindow;
      controls.tokenRequests = 0;
      controls.tokenBodiesRead = 0;
      controls.tokenErrorBodiesRead = 0;
      controls.historyErrorBodiesRead = 0;
      controls.historyBodiesRead = 0;
      const nativeFetch = window.fetch;
      window.fetch = async (...args) => {
        const isToken = String(args[0]) === "/api/aicc/ws-token";
        const isHistory = /^\/api\/aicc\/sessions\/[^/]+\/messages$/.test(String(args[0]));
        if (isToken) controls.tokenRequests++;
        const response = await nativeFetch(...args);
        if (isHistory) {
          const readJson = response.json.bind(response);
          response.json = async () => {
            const body = await readJson();
            controls.historyBodiesRead++;
            return body;
          };
          const readText = response.text.bind(response);
          response.text = async () => {
            const body = await readText();
            if (!response.ok) controls.historyErrorBodiesRead++;
            return body;
          };
        }
        if (isToken) {
          const readText = response.text.bind(response);
          response.text = async () => {
            const body = await readText();
            if (!response.ok) controls.tokenErrorBodiesRead++;
            return body;
          };
          const readJson = response.json.bind(response);
          response.json = async () => {
            const body = await readJson();
            controls.tokenBodiesRead++;
            return body;
          };
        }
        return response;
      };
      const notices = new Set<string>();
      const scan = () => document.querySelectorAll("li[data-state]").forEach((element) => {
        notices.add(element.textContent ?? "");
      });
      new MutationObserver(scan).observe(document, { subtree: true, childList: true });
      (window as unknown as { recordedNotices: () => string[] }).recordedNotices =
        () => { scan(); return [...notices]; };
    });
    try {
      await use(state);
    } finally {
      releaseToken(false);
    }
    expect(unexpectedSockets, "No socket may reach a real server").toEqual([]);
  },
});

test.describe("ended session during history loading", () => {
  test.use({ savedAssignment: true, secondSavedSession: true, failure: "close" });

  for (const failed of [false, true]) {
    test(`late history ${failed ? "failure" : "success"} cannot restore an ended session`, async ({ page, connection }) => {
      await page.goto("/aicc/chat");
      const first = page.getByTestId("card-session-waiting-reconnect");
      const second = page.getByTestId("card-session-independent-reconnect");
      await second.click();
      await expect.poll(() => connection.joins).toEqual(["independent-reconnect"]);
      await expect.poll(() => page.evaluate(() =>
        (window as unknown as ConnectionWindow).historyBodiesRead)).toBe(1);
      connection.historyFailure = failed;
      connection.historyMessages = [{
        id: "late-ended-history", sessionId: "waiting-reconnect",
        senderType: "customer", senderName: "종료 고객",
        content: "종료 후 도착한 과거 대화", createdAt: "2026-01-01T00:00:00.000Z",
      }];
      let release!: () => void;
      connection.historyGate = new Promise<void>(resolve => { release = resolve; });
      try {
        await first.click();
        await expect.poll(() => connection.historyReads.length).toBe(2);
        await expect.poll(() => connection.joins).toEqual(["independent-reconnect", "waiting-reconnect"]);
        await second.click();
        connection.sockets[1].send(JSON.stringify({
          type: "message", message: { ...connection.historyMessages[0], id: "unread-before-end" },
        }));
        await expect(first.getByText("1", { exact: true })).toBeVisible();
        connection.sockets[1].send(JSON.stringify({ type: "end_session" }));
        await expect(page.getByText("1개 연결", { exact: true })).toBeVisible();
        await expect(first.getByText("1", { exact: true })).toHaveCount(0);
      } finally {
        release();
      }
      await expect.poll(() => page.evaluate((failed) => {
        const state = window as unknown as ConnectionWindow;
        return failed ? state.historyErrorBodiesRead : state.historyBodiesRead;
      }, failed)).toBe(failed ? 1 : 2);
      // Drain the fetch continuation and React commit before negative assertions.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(resolve))));
      expect(await page.getByText("1개 연결", { exact: true }).count()).toBe(1);
      expect(await page.getByTestId("messages-load-error").count()).toBe(0);
      expect(await page.getByText("종료 후 도착한 과거 대화", { exact: true }).count()).toBe(0);
      expect(await first.getByText("1", { exact: true }).count()).toBe(0);
      await expect(second.getByText("연결됨", { exact: true })).toBeVisible();
      await page.getByTestId("input-message").fill("다른 상담은 계속 전송");
      await page.getByTestId("button-send-message").click();
      await expect.poll(() => connection.messages).toEqual([expect.objectContaining({
        socketIndex: 0, type: "message", content: "다른 상담은 계속 전송",
      })]);
      expect(connection.historyReads).toHaveLength(2);
      expect(connection.tokens).toBe(2);
      expect(connection.writes).toEqual([]);
      const notices = await page.evaluate(() =>
        (window as unknown as { recordedNotices: () => string[] }).recordedNotices());
      expect(notices.join("\n")).not.toMatch(/대화.*(?:실패|불러오지 못)|상담 시작 실패/);
    });
  }
});

test.describe("leaving the agent screen during history loading", () => {
  test.use({ savedAssignment: true, failure: "close" });

  test("a late history 503 cannot notify or issue extra requests after navigation", async ({ page, connection }) => {
    connection.historyFailure = true;
    let release!: () => void;
    connection.historyGate = new Promise<void>(resolve => { release = resolve; });
    const historyPath = "/api/aicc/sessions/waiting-reconnect/messages";
    try {
      await page.goto("/aicc/chat");
      const card = page.getByTestId("card-session-waiting-reconnect");
      await card.click();
      await expect.poll(() => connection.historyReads).toEqual([historyPath]);
      await expect.poll(() => connection.joins).toEqual(["waiting-reconnect"]);
      await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
      expect(await page.evaluate(() =>
        (window as unknown as ConnectionWindow).historyErrorBodiesRead)).toBe(0);
      expect(connection.writes).toEqual([]);
      const listReads = connection.savedLists.length;

      // Unmount without replacing the document, so the pending fetch survives.
      await page.getByRole("button", { name: "뒤로", exact: true }).click();
      await expect(page).toHaveURL(/\/aicc\/settings$/);
      await expect(card).toHaveCount(0);
      const historyResponse = page.waitForResponse(response =>
        new URL(response.url()).pathname === historyPath);
      release();
      expect((await historyResponse).status()).toBe(503);
      // apiRequest consumes error bodies as text before its catch continuation.
      await expect.poll(() => page.evaluate(() =>
        (window as unknown as ConnectionWindow).historyErrorBodiesRead)).toBe(1);
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));

      const notices = await page.evaluate(() =>
        (window as unknown as { recordedNotices: () => string[] }).recordedNotices());
      expect(notices.join("\n")).not.toMatch(/대화.*(?:실패|불러오지 못)|메시지.*(?:실패|불러오지 못)|Deliberate history failure/);
      await expect(page.getByTestId("messages-load-error")).toHaveCount(0);
      await expect(page.getByText(/대화 이력을 불러오지 못했습니다/)).toHaveCount(0);
      await expect(page).toHaveURL(/\/aicc\/settings$/);
      expect(connection.historyReads).toEqual([historyPath]);
      expect(connection.savedLists).toHaveLength(listReads);
      expect(connection.writes).toEqual([]);
      expect(connection.tokens).toBe(1);
      expect(connection.sockets).toHaveLength(1);
      expect(connection.joins).toEqual(["waiting-reconnect"]);
      expect(connection.messages).toEqual([]);
    } finally {
      // Also unblock route teardown when an assertion before navigation fails.
      release();
    }
  });
});

test.describe("leaving the agent screen during token issuance", () => {
  test.use({ savedAssignment: true, holdToken: true, failure: "close" });

  test("returning to the same card keeps only the new connection after a late token", async ({ page, connection }) => {
    await page.goto("/aicc/chat");
    const card = page.getByTestId("card-session-waiting-reconnect");
    const input = page.getByTestId("input-message");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("button-start-session-waiting-reconnect")).toHaveCount(0);
    await card.click();
    await expect.poll(() => connection.tokens).toBe(1);
    expect(connection.sockets).toHaveLength(0);
    expect(connection.joins).toEqual([]);

    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await expect(page).toHaveURL(/\/aicc\/settings$/);
    await expect(card).toHaveCount(0);
    // Same-document history navigation remounts the page without cancelling
    // the held fetch. A second page.goto would hide the stale-response race.
    await page.goBack();
    await expect(page).toHaveURL(/\/aicc\/chat$/);
    await expect(card).toBeVisible();
    await card.click();
    await expect.poll(() => connection.tokens).toBe(2);
    await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
    await expect.poll(() => connection.joins).toEqual(["waiting-reconnect"]);
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as ConnectionWindow).tokenBodiesRead)).toBe(1);
    expect(connection.sockets).toHaveLength(1);
    expect(connection.writes).toEqual([]);

    connection.releaseToken(true);
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as ConnectionWindow).tokenBodiesRead)).toBe(2);
    // Drain the old continuation before checking for extra routed sockets.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
    await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
    await expect(input).toBeEnabled();
    await input.fill("화면 복귀 후 연결 유지 확인");
    await page.getByTestId("button-send-message").click();
    await expect.poll(() => connection.messages).toEqual([expect.objectContaining({
      type: "message", socketIndex: 0, content: "화면 복귀 후 연결 유지 확인",
    })]);
    await card.click();
    await expect(input).toBeEnabled();
    expect(await page.evaluate(() =>
      (window as unknown as ConnectionWindow).tokenRequests)).toBe(2);
    expect(connection.tokens).toBe(2);
    expect(connection.sockets).toHaveLength(1);
    expect(connection.joins).toEqual(["waiting-reconnect"]);
    expect(connection.writes).toEqual([]);
    await expect(card).toHaveCount(1);
    await expect(page.getByTestId("button-start-session-waiting-reconnect")).toHaveCount(0);
  });

  for (const success of [true, false]) {
  test(`a late token ${success ? "success" : "503 failure"} cannot notify, connect or save after navigation`, async ({ page, connection }) => {
    await page.goto("/aicc/chat");
    const card = page.getByTestId("card-session-waiting-reconnect");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("button-start-session-waiting-reconnect")).toHaveCount(0);
    await card.click();
    await expect.poll(() => connection.tokens).toBe(1);
    expect(connection.sockets).toHaveLength(0);
    expect(connection.joins).toEqual([]);

    // Client-side navigation must unmount the page without destroying the
    // document: a full page.goto would cancel fetch and conceal the regression.
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await expect(page).toHaveURL(/\/aicc\/settings$/);
    await expect(card).toHaveCount(0);
    const tokenResponse = page.waitForResponse(response =>
      new URL(response.url()).pathname === "/api/aicc/ws-token");
    connection.releaseToken(success);
    expect((await tokenResponse).status()).toBe(success ? 200 : 503);
    // Errors are consumed as text by apiRequest, not via response.json().
    await expect.poll(() => page.evaluate((success) => {
      const controls = window as unknown as ConnectionWindow;
      return success ? controls.tokenBodiesRead : controls.tokenErrorBodiesRead;
    }, success)).toBe(1);
    // Let the awaiting application's continuation and routed socket messages run.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
    expect(connection.tokens).toBe(1);
    expect(connection.sockets).toHaveLength(0);
    expect(connection.joins).toEqual([]);
    expect(connection.writes).toEqual([]);
    await expect(page).toHaveURL(/\/aicc\/settings$/);
    const notices = await page.evaluate(() =>
      (window as unknown as { recordedNotices: () => string[] }).recordedNotices());
    expect(notices.join("\n")).not.toMatch(/연결 실패|WebSocket 연결에 실패했습니다/);
    await expect(page.getByText("연결 실패", { exact: true })).toHaveCount(0);
  });
  }
});

test.describe("leaving the agent screen during socket connection", () => {
  test.use({ savedAssignment: true, holdToken: false, failure: "close" });

  test("a late socket open cannot join, send, save or notify after navigation", async ({ page, connection }) => {
    await page.goto("/aicc/chat");
    const card = page.getByTestId("card-session-waiting-reconnect");
    await expect(card).toBeVisible();
    await expect(page.getByTestId("button-start-session-waiting-reconnect")).toHaveCount(0);
    await connection.gateSocket();
    await card.click();

    // Unlike token-issuance cancellation, the successful token has already
    // been consumed and a concrete socket exists, but open is still held.
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as ConnectionWindow).tokenBodiesRead)).toBe(1);
    await expect.poll(() => connection.sockets.length).toBe(1);
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as ConnectionWindow).pendingChatState())).toBe(0);
    await expect(page.getByTestId("input-message")).toBeDisabled();
    expect(connection.joins).toEqual([]);
    expect(connection.messages).toEqual([]);
    expect(connection.writes).toEqual([]);
    let clientCloses = 0;
    connection.sockets[0].onClose(() => {
      clientCloses++;
      connection.sockets[0].close();
    });

    // Preserve the document and its socket/event observers while unmounting.
    await page.getByRole("button", { name: "뒤로", exact: true }).click();
    await expect(page).toHaveURL(/\/aicc\/settings$/);
    await expect(card).toHaveCount(0);
    await page.evaluate(() =>
      (window as unknown as ConnectionWindow).releaseChatConnection());
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as ConnectionWindow).pendingChatState())).toBe(3);
    await expect.poll(() => clientCloses).toBeGreaterThanOrEqual(1);
    // Drain routed messages and any asynchronous continuation after late open.
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 100)));
    expect(connection.tokens).toBe(1);
    expect(connection.sockets).toHaveLength(1);
    expect(connection.joins).toEqual([]);
    expect(connection.messages).toEqual([]);
    expect(connection.writes).toEqual([]);
    await expect(page).toHaveURL(/\/aicc\/settings$/);
    const notices = await page.evaluate(() =>
      (window as unknown as { recordedNotices: () => string[] }).recordedNotices());
    expect(notices.join("\n")).not.toMatch(/연결 실패|WebSocket 연결에 실패했습니다/);
    await expect(page.getByText("연결 실패", { exact: true })).toHaveCount(0);
  });
});

for (const phase of ["token", "socket"] as const) {
  test.describe(`independent saved cards during pending ${phase}`, () => {
    test.use({
      savedAssignment: true, secondSavedSession: true,
      holdToken: phase === "token", failure: "close",
    });
    test("another session joins and sends while the first waits, fails and retries", async ({ page, connection }) => {
      await page.goto("/aicc/chat");
      const firstId = "waiting-reconnect";
      const secondId = "independent-reconnect";
      const first = page.getByTestId(`card-session-${firstId}`);
      const second = page.getByTestId(`card-session-${secondId}`);
      for (const id of [firstId, secondId]) {
        await expect(page.getByTestId(`card-session-${id}`)).toBeVisible();
        await expect(page.getByTestId(`button-start-session-${id}`)).toHaveCount(0);
      }
      if (phase === "socket") await connection.gateSocket();
      await first.click();
      await expect.poll(() => connection.tokens).toBe(1);
      if (phase === "socket") {
        await expect.poll(() => connection.sockets.length).toBe(1);
        await expect.poll(() => page.evaluate(() =>
          (window as unknown as ConnectionWindow).pendingChatState())).toBe(0);
      }
      await expect(page.getByTestId("input-message")).toBeDisabled();
      for (let i = 0; i < 5; i++) await first.click();
      expect(await page.evaluate(() =>
        (window as unknown as ConnectionWindow).tokenRequests)).toBe(1);

      // Crucially, the first gate is still held when the second connects.
      await second.click();
      await expect(second.getByText("연결됨", { exact: true })).toBeVisible();
      await expect.poll(() => connection.joins).toEqual([secondId]);
      await expect.poll(() => connection.tokens).toBe(2);
      const secondSocketIndex = phase === "socket" ? 1 : 0;
      const secondSocket = connection.sockets[secondSocketIndex];
      const expectedMessages: { socketIndex: number; type: string; content: string }[] = [];
      const sendOnSecond = async (content: string) => {
        await second.click();
        await expect(second.getByText("연결됨", { exact: true })).toBeVisible();
        await expect(page.getByTestId("input-message")).toBeEnabled();
        await page.getByTestId("input-message").fill(content);
        await page.getByTestId("button-send-message").click();
        expectedMessages.push({ socketIndex: secondSocketIndex, type: "message", content });
        await expect.poll(() => connection.messages).toEqual(
          expectedMessages.map(message => expect.objectContaining(message)),
        );
        expect(connection.sockets[secondSocketIndex]).toBe(secondSocket);
      };
      await sendOnSecond("첫 상담 연결 대기 중 전송");
      for (let i = 0; i < 3; i++) await first.click();
      await expect(page.getByTestId("input-message")).toBeDisabled();
      await expect(first.getByText("연결됨", { exact: true })).toHaveCount(0);
      await sendOnSecond("첫 상담 반복 선택 후 전송");
      expect(await page.evaluate(() =>
        (window as unknown as ConnectionWindow).tokenRequests)).toBe(2);
      expect(connection.sockets).toHaveLength(secondSocketIndex + 1);
      expect(connection.joins).toEqual([secondId]);

      // Fail the first attempt while the second conversation is active.
      if (phase === "token") {
        connection.releaseToken(false);
        await expect(page.getByText("WebSocket 연결에 실패했습니다.", { exact: true })).toBeVisible();
      } else {
        connection.sockets[0].close({ code: 1011, reason: "Isolated first-session failure" });
        await expect.poll(() => page.evaluate(() =>
          (window as unknown as ConnectionWindow).pendingChatState())).toBe(3);
      }
      await expect(page.getByText("격리된 두 번째 고객님과의 대화", { exact: true })).toBeVisible();
      await sendOnSecond("첫 상담 연결 실패 후 전송");
      await first.click();
      await expect(first.getByText("연결됨", { exact: true })).toBeVisible();
      await expect.poll(() => connection.joins).toEqual([secondId, firstId]);
      await expect.poll(() => connection.tokens).toBe(3);
      await page.getByTestId("input-message").fill("첫 상담 재연결 전송");
      await page.getByTestId("button-send-message").click();
      expectedMessages.push({
        socketIndex: secondSocketIndex + 1, type: "message", content: "첫 상담 재연결 전송",
      });
      await expect.poll(() => connection.messages).toEqual(
        expectedMessages.map(message => expect.objectContaining(message)),
      );
      for (let i = 0; i < 3; i++) await first.click();
      await sendOnSecond("첫 상담 재시도 성공 후 전송");
      expect(await page.evaluate(() =>
        (window as unknown as ConnectionWindow).tokenRequests)).toBe(3);
      expect(connection.tokens).toBe(3);
      expect(connection.sockets).toHaveLength(secondSocketIndex + 2);
      expect(connection.joins).toEqual([secondId, firstId]);
      expect(connection.writes, "Selecting assigned cards must never POST/PATCH assignments").toEqual([]);
    });
  });
}

for (const phase of ["token", "socket"] as const) {
  test.describe(`saved card during pending ${phase}`, () => {
    test.use({
      savedAssignment: true, holdToken: phase === "token",
      failure: "close",
    });
    for (const outcome of ["success", "failure"] as const) {
      test(`repeated selections share one connection; ${outcome} releases the lock`, async ({ page, connection }) => {
        await page.goto("/aicc/chat");
        const id = "waiting-reconnect";
        const card = page.getByTestId(`card-session-${id}`);
        await expect(card).toBeVisible();
        await expect(page.getByTestId(`button-start-session-${id}`)).toHaveCount(0);
        if (phase === "socket") await connection.gateSocket();
        await card.click();
        await expect.poll(() => connection.tokens).toBe(1);
        if (phase === "socket") {
          await expect.poll(() => connection.sockets.length).toBe(1);
          await expect.poll(() => page.evaluate(() =>
            (window as unknown as ConnectionWindow).pendingChatState())).toBe(0);
        }
        for (let i = 0; i < 5; i++) await card.click();
        // Count fetch invocations synchronously in the browser too, so a
        // duplicate request cannot hide behind network scheduling.
        expect(await page.evaluate(() =>
          (window as unknown as ConnectionWindow).tokenRequests)).toBe(1);
        expect(connection.tokens).toBe(1);
        expect(connection.sockets).toHaveLength(phase === "token" ? 0 : 1);
        expect(connection.joins).toEqual([]);
        await expect(page.getByTestId("input-message")).toBeDisabled();

        if (phase === "token") {
          connection.releaseToken(outcome === "success");
        } else if (outcome === "success") {
          await page.evaluate(() => (window as unknown as ConnectionWindow).releaseChatConnection());
        } else {
          connection.sockets[0].close({ code: 1011, reason: "Isolated connecting failure" });
        }
        if (outcome === "failure") {
          if (phase === "token") {
            await expect(page.getByText("WebSocket 연결에 실패했습니다.", { exact: true })).toBeVisible();
          } else {
            // Observe the app's close handler rather than just the mock close.
            await expect.poll(() => page.evaluate(() =>
              (window as unknown as ConnectionWindow).pendingChatState())).toBe(3);
          }
          await expect(card.getByText("연결됨", { exact: true })).toHaveCount(0);
          await card.click();
          await expect.poll(() => connection.tokens).toBe(2);
        }
        await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
        await expect.poll(() => connection.joins).toEqual([id]);
        await expect(page.getByTestId("input-message")).toBeEnabled();
        await page.getByTestId("input-message").fill("연속 선택 후 전송 확인");
        await page.getByTestId("button-send-message").click();
        await expect.poll(() => connection.messages).toEqual([expect.objectContaining({
          content: "연속 선택 후 전송 확인",
          socketIndex: phase === "socket" && outcome === "failure" ? 1 : 0,
        })]);
        for (let i = 0; i < 3; i++) await card.click();
        expect(connection.tokens).toBe(outcome === "success" ? 1 : 2);
        expect(connection.sockets).toHaveLength(phase === "socket" && outcome === "failure" ? 2 : 1);
        expect(connection.joins).toEqual([id]);
        expect(connection.writes, "A saved card must never create or reassign a session").toEqual([]);
      });
    }
  });
}

for (const failure of ["token", "close"] as const) {
  test.describe(failure, () => {
    test.use({ failure });
    for (const entry of ["new", "waiting"] as const) {
      test(`${entry}: saved assignment survives ${failure} failure and card reconnect does not save again`, async ({ page, connection }) => {
        await page.goto("/aicc/chat");
        await expect(page.getByTestId("button-start-session-waiting-reconnect")).toBeEnabled();
        if (entry === "new") {
          page.once("dialog", (dialog) => dialog.accept("격리된 새 고객"));
          await page.getByTestId("button-start-session").click();
        } else {
          await page.getByTestId("button-start-session-waiting-reconnect").click();
        }
        const id = entry === "new" ? "created-reconnect" : "waiting-reconnect";
        const card = page.getByTestId(`card-session-${id}`);
        const success = entry === "new"
          ? "새 채팅 세션이 시작되었습니다." : "상담을 시작했습니다.";
        const expectedWrites = [{
          method: entry === "new" ? "POST" : "PATCH",
          path: entry === "new" ? "/api/aicc/sessions" : `/api/aicc/sessions/${id}`,
          body: entry === "new"
            ? { userName: "격리된 새 고객", assignedAgent: "layout-admin" }
            : { assignedAgent: "layout-admin", status: "active" },
        }];
        const notices = () => page.evaluate(() =>
          (window as unknown as { recordedNotices: () => string[] }).recordedNotices());
        await expect.poll(notices).toEqual(expect.arrayContaining([expect.stringContaining(success)]));
        await expect(card).toBeVisible();
        await expect(card).toHaveAttribute("aria-busy", "false");
        await expect(page.getByTestId(`button-start-session-${id}`)).toHaveCount(0);
        await expect.poll(() => connection.savedLists.some((list) =>
          list.some((session) => session.id === id && session.assignedAgent === "layout-admin"))).toBe(true);
        expect(connection.writes).toEqual(expectedWrites);
        await expect.poll(() => connection.tokens).toBe(1);

        if (failure === "close") {
          await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
          expect(connection.joins).toEqual([id]);
          // The successful write and refreshed assigned card precede the failure.
          connection.sockets[0].close({ code: 1011, reason: "Deliberate connection failure after save" });
        } else {
          // Waiting-session entry currently requests the token before its PATCH;
          // new-session entry requests it after POST. Both must retain the save.
          await expect.poll(notices).toEqual(expect.arrayContaining([expect.stringContaining("연결 실패")]));
          expect(connection.sockets).toHaveLength(0);
          expect(connection.joins).toEqual([]);
        }
        await expect(card.getByText("연결됨", { exact: true })).toHaveCount(0);
        await expect(card.getByText("진행중", { exact: true })).toBeVisible();
        await expect(page.getByTestId("input-message")).toBeDisabled();
        expect((await notices()).join("\n")).not.toMatch(/상담 시작 실패|세션 시작 실패/);

        // Selecting the saved assignment must reconnect, not create or assign.
        await card.click();
        await expect.poll(() => connection.tokens).toBe(2);
        await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
        await expect.poll(() => connection.joins).toEqual(failure === "close" ? [id, id] : [id]);
        await expect(page.getByTestId("input-message")).toBeEnabled();
        // No session_started notification is supplied. Prove the recovered
        // socket actually works, rather than only checking a connected badge.
        await page.getByTestId("input-message").fill("재연결 전송 확인");
        await page.getByTestId("button-send-message").click();
        await expect.poll(() => connection.messages).toEqual([expect.objectContaining({
          type: "message", socketIndex: failure === "close" ? 1 : 0,
          content: "재연결 전송 확인",
        })]);
        await expect(page.getByText(
          `${entry === "new" ? "격리된 새 고객" : "격리된 대기 고객"}님과의 대화`, { exact: true },
        )).toBeVisible();
        expect(connection.joins).toEqual(failure === "close" ? [id, id] : [id]);
        expect(connection.sockets).toHaveLength(failure === "close" ? 2 : 1);
        // Re-selecting an already open card must not even request another token.
        await card.click();
        await expect(page.getByTestId("input-message")).toBeEnabled();
        expect(connection.tokens).toBe(2);
        expect(connection.writes).toEqual(expectedWrites);
        await expect(card).toHaveCount(1);
        await expect(page.getByTestId(`button-start-session-${id}`)).toHaveCount(0);
        expect((await notices()).join("\n")).not.toMatch(/상담 시작 실패|세션 시작 실패/);
      });
    }
  });
}

test.describe("history lookup after socket recovery", () => {
  test.use({ failure: "close" });
  for (const entry of ["new", "waiting"] as const) {
    test(`${entry}: history failure preserves messages and retry only reloads history`, async ({ page, connection }, testInfo) => {
      await page.goto("/aicc/chat");
      await expect(page.getByTestId("button-start-session-waiting-reconnect")).toBeEnabled();
      if (entry === "new") {
        page.once("dialog", (dialog) => dialog.accept("격리된 새 고객"));
        await page.getByTestId("button-start-session").click();
      } else {
        await page.getByTestId("button-start-session-waiting-reconnect").click();
      }
      const id = entry === "new" ? "created-reconnect" : "waiting-reconnect";
      const card = page.getByTestId(`card-session-${id}`);
      const expectedWrites = [{
        method: entry === "new" ? "POST" : "PATCH",
        path: entry === "new" ? "/api/aicc/sessions" : `/api/aicc/sessions/${id}`,
        body: entry === "new"
          ? { userName: "격리된 새 고객", assignedAgent: "layout-admin" }
          : { assignedAgent: "layout-admin", status: "active" },
      }];
      await expect(card).toHaveAttribute("aria-busy", "false");
      await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
      await expect.poll(() => connection.joins).toEqual([id]);
      await expect.poll(() => connection.savedLists.some(list =>
        list.some(session => session.id === id && session.assignedAgent === "layout-admin"))).toBe(true);
      const oldMessage = {
        id: "history-old", sessionId: id, senderType: "customer", senderName: "격리 고객",
        content: "재연결 전부터 보이던 대화입니다", createdAt: "2026-01-01T00:01:00.000Z",
      };
      connection.sockets[0].send(JSON.stringify({ type: "message", message: oldMessage }));
      await expect(page.getByText(oldMessage.content, { exact: true })).toBeVisible();
      const initialReads = connection.historyReads.length;
      connection.historyFailure = true;
      connection.sockets[0].close({ code: 1011, reason: "Deliberate disconnect before history reload" });
      await expect(page.getByTestId("input-message")).toBeDisabled();

      await card.click();
      await expect.poll(() => connection.joins).toEqual([id, id]);
      await expect(card.getByText("연결됨", { exact: true })).toBeVisible();
      await expect(page.getByTestId("input-message")).toBeEnabled();
      const alert = page.getByTestId("messages-load-error");
      const retry = page.getByTestId("button-retry-messages");
      await expect(alert).toHaveAttribute("role", "alert");
      await expect(alert).toContainText("대화 이력을 불러오지 못했습니다.");
      await expect(alert).toContainText("이전 대화가 모두 표시되지 않을 수 있습니다.");
      await expect(page.getByText(oldMessage.content, { exact: true })).toBeVisible();
      expect(connection.historyReads).toHaveLength(initialReads + 1);
      expect(connection.writes).toEqual(expectedWrites);

      // Another failed GET must leave the warning and the existing conversation.
      await retry.click();
      await expect.poll(() => connection.historyReads.length).toBe(initialReads + 2);
      await expect(retry).toBeEnabled();
      await expect(alert).toBeVisible();
      await expect(page.getByText(oldMessage.content, { exact: true })).toBeVisible();
      await testInfo.attach(`${entry}-history-error`, {
        body: await page.screenshot(), contentType: "image/png",
      });

      const missedMessage = {
        ...oldMessage, id: "history-missed", content: "연결이 끊긴 동안 저장된 대화입니다",
        createdAt: "2026-01-01T00:02:00.000Z",
      };
      const liveMessage = {
        ...oldMessage, id: "history-live", content: "이력 조회 중 도착한 실시간 대화입니다",
        createdAt: "2026-01-01T00:03:00.000Z",
      };
      connection.historyFailure = false;
      connection.historyMessages = [oldMessage, missedMessage];
      let release!: () => void;
      connection.historyGate = new Promise<void>(resolve => { release = resolve; });
      try {
        // Same-turn repeated activation must still produce a single GET.
        await retry.evaluate(button => {
          (button as HTMLButtonElement).click();
          (button as HTMLButtonElement).click();
        });
        await expect.poll(() => connection.historyReads.length).toBe(initialReads + 3);
        await expect(retry).toBeDisabled();
        await expect(retry).toHaveText("대화 이력 불러오는 중...");
        await expect(alert).toBeVisible();
        await expect(page.getByText(oldMessage.content, { exact: true })).toBeVisible();
        connection.sockets[1].send(JSON.stringify({ type: "message", message: liveMessage }));
        await expect(page.getByText(liveMessage.content, { exact: true })).toBeVisible();
      } finally {
        release();
      }
      await expect(alert).toHaveCount(0);
      for (const message of [oldMessage, missedMessage, liveMessage]) {
        await expect(page.getByText(message.content, { exact: true })).toHaveCount(1);
      }
      await page.getByTestId("input-message").fill("이력 복구 후 전송 확인");
      await page.getByTestId("button-send-message").click();
      await expect.poll(() => connection.messages).toEqual([expect.objectContaining({
        socketIndex: 1, type: "message", content: "이력 복구 후 전송 확인",
      })]);
      await card.click();
      expect(connection.historyReads).toHaveLength(initialReads + 3);
      expect(connection.tokens).toBe(2);
      expect(connection.sockets).toHaveLength(2);
      expect(connection.joins).toEqual([id, id]);
      expect(connection.writes).toEqual(expectedWrites);
      const notices = await page.evaluate(() =>
        (window as unknown as { recordedNotices: () => string[] }).recordedNotices());
      expect(notices.join("\n")).not.toMatch(/연결 실패|상담 시작 실패|세션 시작 실패/);
    });
  }
});
