import { test, expect } from "./fixtures";
import { createServer, type ServerResponse } from "node:http";

test.use({ authRole: "anonymous" });

for (const path of ["/customer-chat", "/aicc/customer-chat"]) {
  for (const { label, value } of [
    { label: "empty name", value: "" },
    { label: "ASCII spaces", value: "   " },
    { label: "full-width spaces", value: "\u3000\u3000" },
  ]) {
    for (const action of ["click", "enter"] as const) {
      test(`${path}: initial ${label} ${action} stays disconnected until a valid name`, async ({ page }) => {
        const creations: unknown[] = [];
        const frames: Record<string, unknown>[] = [];
        const sockets: string[] = [];
        let tokens = 0;
        const sessionId = "initial-valid-customer-session";
        await page.route("**/api/aicc/public-settings", (route) => route.fulfill({ json: [] }));
        await page.route("**/api/aicc/sessions", async (route) => {
          expect(route.request().method()).toBe("POST");
          creations.push(route.request().postDataJSON());
          // Every request succeeds: there is no prior server/network failure.
          await route.fulfill({ status: 201, json: { id: sessionId, status: "active" } });
        });
        await page.route("**/api/aicc/ws-token", async (route) => {
          expect(route.request().method()).toBe("POST");
          tokens++;
          await route.fulfill({ json: { token: "isolated-customer-token" } });
        });
        await page.routeWebSocket(/.*/, (socket) => {
          const pathname = new URL(socket.url()).pathname;
          if (pathname === "/") return; // Isolate Vite HMR without counting it as chat.
          sockets.push(pathname);
          expect(pathname).toBe("/ws/chat");
          socket.onMessage((raw) => {
            const frame = JSON.parse(String(raw));
            frames.push(frame);
            if (frame.type === "join") {
              socket.send(JSON.stringify({ type: "session_started", sessionId }));
            }
          });
        });

        // Each name/action combination gets a fresh page, before any submission.
        await page.goto(path);
        const name = page.getByTestId("input-customer-name");
        const start = page.getByTestId("button-start-chat");
        const submit = async () => {
          if (action === "click") await start.click();
          else await name.press("Enter");
        };
        await name.fill(value);
        await expect(start).toBeEnabled();
        await submit();
        await expect(page.getByText("고객명 입력 필요", { exact: true })).toBeVisible();
        await expect(page.getByText("고객명을 입력해주세요.", { exact: true })).toBeVisible();
        await expect(name).toHaveValue(value);
        await expect(name).toBeEnabled();
        await expect(start).toBeEnabled();
        await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
        await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
        await expect(page.getByTestId("input-message")).toHaveCount(0);
        // Let queued effects run before asserting that no connection was attempted.
        await page.waitForTimeout(500);
        expect(creations).toEqual([]);
        expect(tokens).toBe(0);
        expect(sockets).toEqual([]);
        expect(frames).toEqual([]);

        await name.fill("정상 첫 상담 고객");
        await submit();
        await expect(page.getByTestId("input-message")).toBeEnabled();
        await expect.poll(() => frames.filter((frame) => frame.type === "join")).toEqual([{
          type: "join", sessionId, senderId: `customer-${sessionId}`, senderName: "정상 첫 상담 고객",
        }]);
        await page.getByTestId("input-message").fill("첫 상담 정상 전송");
        await page.getByTestId("button-send").click();
        await expect.poll(() => frames.filter((frame) => frame.type === "message").length).toBe(1);
        expect(frames.find((frame) => frame.type === "message")).toMatchObject({
          sessionId, content: "첫 상담 정상 전송",
        });
        expect(creations).toEqual([{ userName: "정상 첫 상담 고객" }]);
        expect(tokens).toBe(1);
        expect(sockets).toEqual(["/ws/chat"]);
        expect(frames.filter((frame) => frame.type === "join")).toHaveLength(1);
      });
    }
  }
}

for (const path of ["/customer-chat", "/aicc/customer-chat"]) {
  for (const status of [201, 400]) {
    for (const oldResponseTiming of ["pending", "connected"] as const) {
      test(`${path}: remounted creation ignores old ${status} response while new request is ${oldResponseTiming}`, async ({ page }) => {
        const originalName = "이전 화면 고객";
        const newName = "새 화면 고객";
        const sessionId = "remounted-customer-session";
        const creations: unknown[] = [];
        const sockets: string[] = [];
        const frames: Record<string, unknown>[] = [];
        let tokens = 0;
        let releaseOld!: () => void;
        let releaseNew!: () => void;
        const oldGate = new Promise<void>((resolve) => { releaseOld = resolve; });
        const newGate = new Promise<void>((resolve) => { releaseNew = resolve; });
        await page.route("**/api/aicc/public-settings", (route) => route.fulfill({ json: [] }));
        await page.route("**/api/aicc/sessions", async (route) => {
          expect(route.request().method()).toBe("POST");
          creations.push(route.request().postDataJSON());
          const isOld = creations.length === 1;
          await (isOld ? oldGate : newGate);
          await route.fulfill({
            status: isOld ? status : 201,
            json: isOld
              ? status === 201
                ? { id: "obsolete-customer-session", status: "active" }
                : { message: "Obsolete creation rejected" }
              : { id: sessionId, status: "active" },
          });
        });
        await page.route("**/api/aicc/ws-token", async (route) => {
          expect(route.request().method()).toBe("POST");
          tokens++;
          await route.fulfill({ json: { token: "isolated-customer-token" } });
        });
        await page.routeWebSocket(/.*/, (socket) => {
          const pathname = new URL(socket.url()).pathname;
          if (pathname === "/") return; // Isolate Vite HMR too.
          sockets.push(pathname);
          expect(pathname).toBe("/ws/chat");
          socket.onMessage((raw) => {
            const frame = JSON.parse(String(raw));
            frames.push(frame);
            if (frame.type === "join") {
              socket.send(JSON.stringify({ type: "session_started", sessionId: frame.sessionId }));
            }
          });
        });
        const finishNew = async () => {
          releaseNew();
          await expect(page.getByTestId("input-message")).toBeEnabled();
          await expect.poll(() => frames.filter((frame) => frame.type === "join")).toEqual([{
            type: "join", sessionId, senderId: `customer-${sessionId}`, senderName: newName,
          }]);
        };
        try {
          await page.goto(path);
          await page.getByTestId("input-customer-name").fill(originalName);
          await page.getByTestId("button-start-chat").click();
          await expect.poll(() => creations).toEqual([{ userName: originalName }]);
          await page.evaluate(() => {
            history.pushState(null, "", "/customer-session-remount-destination");
            window.dispatchEvent(new PopStateEvent("popstate"));
          });
          await expect(page.getByRole("heading", { name: "404 Page Not Found" })).toBeVisible();
          await expect(page.getByTestId("div-name-input-screen")).toHaveCount(0);
          // Keep the same document and unresolved fetch alive across both navigations.
          await page.evaluate((destination) => {
            history.pushState(null, "", destination);
            window.dispatchEvent(new PopStateEvent("popstate"));
          }, path);
          const name = page.getByTestId("input-customer-name");
          const start = page.getByTestId("button-start-chat");
          await expect(name).toHaveValue("");
          await name.fill(newName);
          await start.click();
          await expect.poll(() => creations).toEqual([
            { userName: originalName }, { userName: newName },
          ]);
          await expect(start).toBeDisabled();
          expect(tokens).toBe(0);
          expect(sockets).toEqual([]);
          expect(frames).toEqual([]);
          if (oldResponseTiming === "connected") await finishNew();

          const oldResponse = page.waitForResponse((response) =>
            response.request().method() === "POST"
            && new URL(response.url()).pathname === "/api/aicc/sessions"
            && response.request().postDataJSON().userName === originalName);
          releaseOld();
          const response = await oldResponse;
          expect(response.status()).toBe(status);
          expect(await response.finished()).toBeNull();
          await page.waitForTimeout(500); // Let the old fetch continuation and effects settle.
          expect(await page.getByText("세션 생성 실패", { exact: true }).count()).toBe(0);
          expect(await page.getByText("Obsolete creation rejected", { exact: true }).count()).toBe(0);
          expect(new URL(page.url()).pathname).toBe(path);
          if (oldResponseTiming === "pending") {
            await expect(name).toHaveValue(newName);
            await expect(name).toBeEnabled();
            await expect(start).toBeDisabled();
            await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
            expect(await page.getByTestId("div-waiting-screen").count()).toBe(0);
            expect(await page.getByTestId("input-message").count()).toBe(0);
            expect(tokens).toBe(0);
            expect(sockets).toEqual([]);
            expect(frames).toEqual([]);
            await finishNew();
          }
          await expect(page.getByTestId("input-message")).toBeEnabled();
          expect(await page.getByTestId("div-name-input-screen").count()).toBe(0);
          expect(await page.getByText("세션 생성 실패", { exact: true }).count()).toBe(0);
          expect(creations).toEqual([{ userName: originalName }, { userName: newName }]);
          expect(tokens).toBe(1);
          expect(sockets).toEqual(["/ws/chat"]);
          expect(frames.filter((frame) => frame.type === "join")).toEqual([{
            type: "join", sessionId, senderId: `customer-${sessionId}`, senderName: newName,
          }]);
        } finally {
          releaseOld();
          releaseNew();
        }
      });
    }
  }
}

for (const path of ["/customer-chat", "/aicc/customer-chat"]) {
  for (const status of [201, 400]) {
    test(`${path}: creation response ${status} after unmount cannot reconnect or change destination`, async ({ page }) => {
      const creations: unknown[] = [];
      const sockets: string[] = [];
      const frames: unknown[] = [];
      let tokens = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      await page.route("**/api/aicc/public-settings", (route) => route.fulfill({ json: [] }));
      await page.route("**/api/aicc/sessions", async (route) => {
        expect(route.request().method()).toBe("POST");
        creations.push(route.request().postDataJSON());
        await gate;
        await route.fulfill({
          status,
          json: status === 201
            ? { id: "unmounted-customer-session", status: "active" }
            : { message: "Session creation rejected" },
        });
      });
      await page.route("**/api/aicc/ws-token", async (route) => {
        tokens++;
        await route.fulfill({ json: { token: "isolated-customer-token" } });
      });
      await page.routeWebSocket(/.*/, (socket) => {
        const pathname = new URL(socket.url()).pathname;
        if (pathname === "/") return; // Isolate Vite HMR without opening a real socket.
        sockets.push(pathname);
        socket.onMessage((raw) => { frames.push(JSON.parse(String(raw))); });
      });

      try {
        await page.goto(path);
        await page.getByTestId("input-customer-name").fill("화면 이탈 고객");
        await page.getByTestId("button-start-chat").click();
        await expect.poll(() => creations).toEqual([{ userName: "화면 이탈 고객" }]);
        await expect(page.getByTestId("button-start-chat")).toBeDisabled();
        expect(tokens).toBe(0);
        expect(sockets).toEqual([]);

        // SPA navigation is essential: a full reload would destroy the pending
        // callback rather than exercise cleanup of the customer component.
        await page.evaluate(() => {
          history.pushState(null, "", "/customer-session-unmount-destination");
          window.dispatchEvent(new PopStateEvent("popstate"));
        });
        const destination = page.getByRole("heading", { name: "404 Page Not Found" });
        await expect(destination).toBeVisible();
        await expect(page.getByTestId("div-name-input-screen")).toHaveCount(0);
        const responsePromise = page.waitForResponse((response) =>
          response.request().method() === "POST"
          && new URL(response.url()).pathname === "/api/aicc/sessions");
        release();
        const response = await responsePromise;
        expect(response.status()).toBe(status);
        expect(await response.finished()).toBeNull();
        // Allow the fetch continuation, React effects and any socket join to run.
        await page.waitForTimeout(500);
        await expect(page).toHaveURL(/\/customer-session-unmount-destination$/);
        await expect(destination).toBeVisible();
        await expect(page.getByTestId("div-name-input-screen")).toHaveCount(0);
        await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
        await expect(page.getByTestId("input-message")).toHaveCount(0);
        expect(await page.getByText("세션 생성 실패", { exact: true }).count()).toBe(0);
        expect(creations).toEqual([{ userName: "화면 이탈 고객" }]);
        expect(tokens).toBe(0);
        expect(sockets).toEqual([]);
        expect(frames).toEqual([]);
      } finally {
        release();
      }
    });
  }
}

for (const path of ["/customer-chat", "/aicc/customer-chat"]) {
  test(`${path}: name edited during pending creation survives rejection and is used on retry`, async ({ page }) => {
    const creations: unknown[] = [];
    const frames: Record<string, unknown>[] = [];
    const sockets: string[] = [];
    const originalName = "최초 요청 고객";
    const editedName = "  대기 중 수정 고객  ";
    const sessionId = "edited-name-retry-session";
    let tokens = 0;
    let release!: () => void;
    const responseGate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/aicc/public-settings", (route) => route.fulfill({ json: [] }));
    await page.route("**/api/aicc/sessions", async (route) => {
      expect(route.request().method()).toBe("POST");
      creations.push(route.request().postDataJSON());
      if (creations.length === 1) {
        await responseGate;
        await route.fulfill({ status: 400, json: { message: "Session creation rejected" } });
      } else {
        await route.fulfill({ status: 201, json: { id: sessionId, status: "active" } });
      }
    });
    await page.route("**/api/aicc/ws-token", async (route) => {
      expect(route.request().method()).toBe("POST");
      tokens++;
      await route.fulfill({ json: { token: "isolated-customer-token" } });
    });
    await page.routeWebSocket(/.*/, (socket) => {
      const pathname = new URL(socket.url()).pathname;
      if (pathname === "/") return; // Keep Vite HMR isolated and idle.
      sockets.push(pathname);
      expect(pathname).toBe("/ws/chat");
      socket.onMessage((raw) => {
        const frame = JSON.parse(String(raw));
        frames.push(frame);
        if (frame.type === "join") {
          socket.send(JSON.stringify({ type: "session_started", sessionId }));
        }
      });
    });

    try {
      await page.goto(path);
      const name = page.getByTestId("input-customer-name");
      const start = page.getByTestId("button-start-chat");
      await name.fill(originalName);
      await start.click();
      // Prove the original payload was sent before editing, while its response is held.
      await expect.poll(() => creations).toEqual([{ userName: originalName }]);
      await expect(start).toBeDisabled();
      await expect(name).toBeEnabled();
      await name.fill(editedName);
      await expect(name).toHaveValue(editedName);
      await expect(start).toBeDisabled();
      expect(tokens).toBe(0);
      expect(sockets).toEqual([]);
      expect(frames).toEqual([]);

      const failedResponse = page.waitForResponse((response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === "/api/aicc/sessions");
      release();
      const response = await failedResponse;
      expect(response.status()).toBe(400);
      expect(await response.finished()).toBeNull();
      await expect(page.getByText("세션 생성 실패", { exact: true })).toBeVisible();
      await expect(start).toBeEnabled();
      await expect(name).toBeEnabled();
      await expect(name).toHaveValue(editedName);
      await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
      await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
      await expect(page.getByTestId("input-message")).toHaveCount(0);
      await page.waitForTimeout(500);
      await expect(name).toHaveValue(editedName);
      await expect(start).toBeEnabled();
      expect(creations).toEqual([{ userName: originalName }]);
      expect(tokens).toBe(0);
      expect(sockets).toEqual([]);
      expect(frames).toEqual([]);

      // Do not refill the input: retry must use the edit made before the failure.
      await start.click();
      await expect(page.getByTestId("input-message")).toBeEnabled();
      await expect.poll(() => frames.filter((frame) => frame.type === "join")).toEqual([{
        type: "join", sessionId, senderId: `customer-${sessionId}`, senderName: editedName.trim(),
      }]);
      await page.waitForTimeout(500);
      expect(creations).toEqual([{ userName: originalName }, { userName: editedName.trim() }]);
      expect(tokens).toBe(1);
      expect(sockets).toEqual(["/ws/chat"]);
      expect(frames.filter((frame) => frame.type === "join")).toEqual([{
        type: "join", sessionId, senderId: `customer-${sessionId}`, senderName: editedName.trim(),
      }]);
    } finally {
      release();
    }
  });
}

for (const path of ["/customer-chat", "/aicc/customer-chat"]) {
  for (const { action, retryAfterFailure } of (["click", "enter", "same-turn-submit"] as const)
    .flatMap((action) => [false, true].map((retryAfterFailure) => ({ action, retryAfterFailure })))) {
    test(`${path}: ${retryAfterFailure ? "network failure then delayed retry" : "delayed creation"} preserves submitted name and ignores repeated ${action}`, async ({ page }) => {
      const creations: unknown[] = [];
      const frames: Record<string, unknown>[] = [];
      const sockets: string[] = [];
      const sessionId = `delayed-session-${retryAfterFailure ? 2 : 1}`;
      const expectedCreations = [
        ...(retryAfterFailure ? [{ userName: "실패 요청 고객" }] : []),
        { userName: "연속 입력 고객" },
      ];
      let tokens = 0;
      let release!: () => void;
      const responseGate = new Promise<void>((resolve) => { release = resolve; });
      await page.route("**/api/aicc/public-settings", (route) => route.fulfill({ json: [] }));
      await page.route("**/api/aicc/sessions", async (route) => {
        expect(route.request().method()).toBe("POST");
        creations.push(route.request().postDataJSON());
        if (retryAfterFailure && creations.length === 1) {
          await route.abort("failed");
          return;
        }
        const id = `delayed-session-${creations.length}`;
        await responseGate;
        await route.fulfill({ status: 201, json: { id, status: "active" } });
      });
      await page.route("**/api/aicc/ws-token", async (route) => {
        tokens++;
        await route.fulfill({ json: { token: "isolated-customer-token" } });
      });
      await page.routeWebSocket(/.*/, (socket) => {
        const url = new URL(socket.url());
        if (url.pathname === "/") return;
        sockets.push(url.pathname);
        expect(url.pathname).toBe("/ws/chat");
        socket.onMessage((raw) => {
          const frame = JSON.parse(String(raw));
          frames.push(frame);
          if (frame.type === "join") {
            socket.send(JSON.stringify({ type: "session_started", sessionId: frame.sessionId }));
          }
        });
      });

      await page.goto(path);
      const name = page.getByTestId("input-customer-name");
      const start = page.getByTestId("button-start-chat");
      if (retryAfterFailure) {
        await name.fill("실패 요청 고객");
        const failed = page.waitForEvent("requestfailed", (request) =>
          request.method() === "POST" && new URL(request.url()).pathname === "/api/aicc/sessions");
        await start.click();
        const request = await failed;
        expect(request.failure()).not.toBeNull();
        expect(await request.response()).toBeNull();
        await expect(page.getByText("세션 생성 실패", { exact: true })).toBeVisible();
        await expect(start).toBeEnabled();
        await expect(name).toHaveValue("실패 요청 고객");
        expect(creations).toEqual([{ userName: "실패 요청 고객" }]);
        expect(tokens).toBe(0);
        expect(sockets).toEqual([]);
        expect(frames).toEqual([]);
      }
      await name.fill("  연속 입력 고객  ");
      await expect(start).toBeEnabled();
      try {
        if (action === "click") {
          const box = (await start.boundingBox())!;
          // Raw mouse clicks do not wait for a disabled button to become enabled.
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        } else if (action === "enter") {
          await name.press("Enter");
          await name.press("Enter");
          await name.press("Enter");
        } else {
          // Exercise the handler before React can commit its disabled state.
          await name.evaluate((input) => {
            const form = input.closest("form")!;
            form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
            form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
          });
        }
        await expect.poll(() => creations.length).toBe(expectedCreations.length);
        // The draft stays editable, but must not change the identity being created.
        await expect(name).toBeEnabled();
        await name.fill("응답 대기 중 수정한 고객");
        await expect(name).toHaveValue("응답 대기 중 수정한 고객");
        // Repeat again after the retry request is demonstrably in flight.
        if (retryAfterFailure) {
          if (action === "click") {
            const box = (await start.boundingBox())!;
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
          } else if (action === "enter") {
            await name.press("Enter");
            await name.press("Enter");
          } else {
            await name.evaluate((input) => {
              const form = input.closest("form")!;
              form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
              form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
            });
          }
        }
        await page.waitForTimeout(500);
        expect(creations).toEqual(expectedCreations);
        await expect(start).toBeDisabled();
        await expect(name).toBeEnabled();
        await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
        await expect(page.getByTestId("input-message")).toHaveCount(0);
        await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
        expect(tokens).toBe(0);
        expect(sockets).toEqual([]);
        expect(frames).toEqual([]);
      } finally {
        release();
      }

      await expect(page.getByTestId("input-message")).toBeEnabled();
      await expect.poll(() => frames.filter((frame) => frame.type === "join")).toEqual([{
        type: "join", sessionId,
        senderId: `customer-${sessionId}`, senderName: "연속 입력 고객",
      }]);
      await page.getByTestId("input-message").fill("한 상담방으로 전송");
      await page.getByTestId("button-send").click();
      await expect.poll(() => frames.filter((frame) => frame.type === "message").length).toBe(1);
      await page.waitForTimeout(500);
      expect(creations).toEqual(expectedCreations);
      expect(tokens).toBe(1);
      expect(sockets).toEqual(["/ws/chat"]);
      expect(frames.filter((frame) => frame.type === "join")).toHaveLength(1);
      expect(frames.filter((frame) => frame.type === "message")).toHaveLength(1);
      expect(frames.find((frame) => frame.type === "message")).toMatchObject({
        sessionId, content: "한 상담방으로 전송",
      });
    });
  }
}

const rejectedResponses = [
  {
    label: "JSON error",
    response: { status: 400, json: { id: "rejected-session", message: "Invalid session creation request" } },
  },
  {
    label: "empty body",
    response: { status: 400, contentType: "application/json", body: "" },
  },
  {
    label: "non-JSON body",
    response: { status: 400, contentType: "text/html", body: "<html><body>Invalid session creation request</body></html>" },
  },
  {
    label: "HTTP 201 with empty body",
    response: { status: 201, contentType: "application/json", body: "" },
  },
  {
    label: "HTTP 201 with malformed JSON",
    // A completed transfer with invalid JSON, not an interrupted body read.
    response: { status: 201, contentType: "application/json", body: '{"id":"rejected-session","status":' },
  },
  {
    label: "network failure",
    response: null,
  },
  ...[
    { label: "missing ID", json: { status: "active" } },
    { label: "empty ID", json: { id: "", status: "active" } },
    { label: "whitespace-only ID", json: { id: " \t\n ", status: "active" } },
    { label: "numeric ID", json: { id: 123, status: "active" } },
    { label: "object ID", json: { id: { value: "rejected-session" }, status: "active" } },
  ].map(({ label, json }) => ({
    label: `HTTP 201 with ${label}`,
    response: { status: 201, json },
  })),
];

for (const path of ["/customer-chat", "/aicc/customer-chat"]) {
  test(`${path}: two customer tabs isolate creation failures and final retries`, async ({ context }) => {
    // Use context-wide guards: a second page does not inherit the page fixture's routes.
    const unexpectedRequests: string[] = [];
    const pageErrors: string[] = [];
    await context.route("**/api/**", async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      if (request.method() === "GET" && pathname === "/api/auth/me") {
        return route.fulfill({ status: 401, json: { message: "Not authenticated" } });
      }
      if (request.method() === "GET" && pathname === "/api/aicc/public-settings") {
        return route.fulfill({ json: [] });
      }
      unexpectedRequests.push(`${request.method()} ${pathname}`);
      return route.abort("blockedbyclient");
    });
    const tabs = await Promise.all([context.newPage(), context.newPage()]);
    const states = tabs.map((page, index) => ({
      page,
      name: `격리 고객 ${index + 1}`,
      sessionId: `isolated-tab-session-${index + 1}`,
      failures: index === 0
        ? ["network", "http"] as const
        : ["malformed", "network", "http"] as const,
      creations: [] as unknown[],
      frames: [] as Record<string, unknown>[],
      sockets: [] as string[],
      tokens: 0,
      closes: 0,
    }));
    try {
      for (const state of states) {
        const { page } = state;
        page.on("pageerror", (error) => pageErrors.push(error.message));
        await page.route("**/api/aicc/sessions", async (route) => {
          expect(route.request().method()).toBe("POST");
          state.creations.push(route.request().postDataJSON());
          const failure = state.failures[state.creations.length - 1];
          if (failure === "network") return route.abort("failed");
          if (failure === "http") {
            return route.fulfill({ status: 400, json: { id: "rejected-session", message: "Invalid request" } });
          }
          if (failure === "malformed") {
            return route.fulfill({ status: 201, contentType: "application/json", body: '{"id":"rejected-session",' });
          }
          return route.fulfill({ status: 201, json: { id: state.sessionId, status: "active" } });
        });
        await page.route("**/api/aicc/ws-token", async (route) => {
          expect(route.request().method()).toBe("POST");
          state.tokens++;
          return route.fulfill({ json: { token: `isolated-token-${state.sessionId}` } });
        });
        await page.routeWebSocket(/.*/, (socket) => {
          const pathname = new URL(socket.url()).pathname;
          if (pathname === "/") return; // Isolate Vite HMR without connecting upstream.
          state.sockets.push(pathname);
          expect(pathname).toBe("/ws/chat");
          socket.onClose(() => {
            state.closes++;
            socket.close();
          });
          socket.onMessage((raw) => {
            const frame = JSON.parse(String(raw));
            state.frames.push(frame);
            if (frame.type === "join") {
              socket.send(JSON.stringify({ type: "session_started", sessionId: state.sessionId }));
            }
          });
        });
      }
      await Promise.all(states.map(async ({ page, name }) => {
        await page.goto(path);
        await page.getByTestId("input-customer-name").fill(name);
      }));
      expect(tabs[0].context()).toBe(tabs[1].context());

      const fail = async (state: typeof states[number], attempt: number) => {
        const { page } = state;
        const outcome = state.failures[attempt - 1] === "network"
          ? page.waitForEvent("requestfailed", (request) =>
            request.method() === "POST" && new URL(request.url()).pathname === "/api/aicc/sessions")
          : page.waitForResponse((response) =>
            response.request().method() === "POST" && new URL(response.url()).pathname === "/api/aicc/sessions");
        await page.getByTestId("button-start-chat").click();
        await outcome;
        await expect(page.getByText("세션 생성 실패", { exact: true })).toBeVisible();
        await expect(page.getByTestId("input-customer-name")).toHaveValue(state.name);
        await expect(page.getByTestId("button-start-chat")).toBeEnabled();
        await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
        await expect(page.getByTestId("input-message")).toHaveCount(0);
        await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
        expect(state.creations).toEqual(Array.from({ length: attempt }, () => ({ userName: state.name })));
        expect(state.tokens).toBe(0);
        expect(state.sockets).toEqual([]);
        expect(state.frames).toEqual([]);
      };
      const retry = async (state: typeof states[number]) => {
        await state.page.getByTestId("button-start-chat").click();
        await expect(state.page.getByTestId("input-message")).toBeEnabled();
        await expect.poll(() => state.frames).toEqual([{
          type: "join", sessionId: state.sessionId,
          senderId: `customer-${state.sessionId}`, senderName: state.name,
        }]);
      };
      const send = async (state: typeof states[number]) => {
        await state.page.getByTestId("input-message").fill(`${state.name}의 메시지`);
        await state.page.getByTestId("button-send").click();
        await expect.poll(() => state.frames.filter((frame) => frame.type === "message").length).toBe(1);
      };

      // Both tabs fail with different response sequences; neither may consume the other's retry.
      await Promise.all(states.map((state) => fail(state, 1)));
      await Promise.all(states.map((state) => fail(state, 2)));
      await retry(states[0]);
      await fail(states[1], 3);
      // A successful connection must remain usable while the other tab shows its error.
      await expect(states[0].page.getByTestId("input-message")).toBeEnabled();
      await expect(states[0].page.getByTestId("div-name-input-screen")).toHaveCount(0);
      await send(states[0]);
      await retry(states[1]);
      await send(states[1]);
      // Include queued effects/automatic retries in the exact-count assertions.
      await tabs[0].waitForTimeout(500);
      for (const state of states) {
        expect(state.creations).toEqual(Array.from({ length: state.failures.length + 1 }, () => ({ userName: state.name })));
        expect(state.tokens).toBe(1);
        expect(state.sockets).toEqual(["/ws/chat"]);
        expect(state.closes).toBe(0);
        expect(state.frames.filter((frame) => frame.type === "join")).toEqual([{
          type: "join", sessionId: state.sessionId,
          senderId: `customer-${state.sessionId}`, senderName: state.name,
        }]);
        expect(state.frames.filter((frame) => frame.type === "message")).toEqual([
          expect.objectContaining({ sessionId: state.sessionId, content: `${state.name}의 메시지` }),
        ]);
        expect(state.frames.every((frame) => frame.sessionId === state.sessionId)).toBe(true);
        await expect(state.page.getByTestId("input-message")).toBeEnabled();
      }
      expect(unexpectedRequests).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await Promise.all(tabs.map((page) => page.close()));
    }
  });
}

const scenarios = ["/customer-chat", "/aicc/customer-chat"].flatMap((path) =>
  [
    ...rejectedResponses.flatMap((rejected) =>
      (rejected.response === null ? [false, true] : [false]).map((blankNameRetry) =>
        ({ path, label: rejected.label, failures: [rejected.response], blankNameRetry, enterRetry: false }))),
    { path, label: "two consecutive network failures", failures: [null, null], blankNameRetry: false, enterRetry: false },
    { path, label: "network failure", failures: [null], blankNameRetry: false, enterRetry: true },
    {
      path,
      label: "network failure then HTTP 400 then HTTP 201 malformed JSON",
      failures: [
        null,
        { status: 400, json: { id: "rejected-session", message: "Invalid session creation request" } },
        { status: 201, contentType: "application/json", body: '{"id":"rejected-session","status":' },
      ],
      blankNameRetry: false,
      enterRetry: false,
    },
  ]);

for (const { path, label, failures, blankNameRetry, enterRetry } of scenarios) {
  test(`${path}: ${label} rejection ${enterRetry ? "can be retried with Enter in the customer name input" : blankNameRetry ? "blocks whitespace name submissions before a valid retry" : "never joins a room and can be retried"}`, async ({ page }) => {
    const failureCount = failures.length;
    const creations: unknown[] = [];
    const frames: Record<string, unknown>[] = [];
    const sockets: string[] = [];
    let tokens = 0;
    const sessionId = "accepted-customer-session";
    await page.route("**/api/aicc/public-settings", (route) =>
      route.fulfill({ json: [] }));
    await page.route("**/api/aicc/sessions", async (route) => {
      expect(route.request().method()).toBe("POST");
      creations.push(route.request().postDataJSON());
      const rejection = failures[creations.length - 1];
      // No HTTP response: exercise fetch rejection separately from HTTP 400.
      if (rejection === null) {
        await route.abort("failed");
        return;
      }
      await route.fulfill(creations.length <= failureCount
        ? rejection!
        : { status: 201, json: { id: sessionId, status: "active" } });
    });
    await page.route("**/api/aicc/ws-token", async (route) => {
      expect(route.request().method()).toBe("POST");
      tokens++;
      await route.fulfill({ json: { token: "isolated-customer-token" } });
    });
    await page.routeWebSocket(/.*/, (socket) => {
      const url = new URL(socket.url());
      if (url.pathname === "/") return; // Vite HMR stays isolated.
      sockets.push(url.pathname);
      expect(url.pathname).toBe("/ws/chat");
      socket.onMessage((raw) => {
        const frame = JSON.parse(String(raw));
        frames.push(frame);
        if (frame.type === "join") {
          socket.send(JSON.stringify({ type: "session_started", sessionId }));
        }
      });
    });

    await page.goto(path);
    const name = page.getByTestId("input-customer-name");
    const start = page.getByTestId("button-start-chat");
    await name.fill("  재시도 고객  ");
    await expect(start).toBeEnabled();
    for (let attempt = 1; attempt <= failureCount; attempt++) {
      const rejection = failures[attempt - 1];
      const networkFailure = rejection === null
        ? page.waitForEvent("requestfailed", (request) =>
          request.method() === "POST" && new URL(request.url()).pathname === "/api/aicc/sessions")
        : null;
      const httpResponse = rejection !== null
        ? page.waitForResponse((response) =>
          response.request().method() === "POST" && new URL(response.url()).pathname === "/api/aicc/sessions")
        : null;
      await start.click();
      if (networkFailure) {
        const request = await networkFailure;
        expect(request.failure()).not.toBeNull();
        expect(await request.response()).toBeNull();
      }
      if (httpResponse) {
        const response = await httpResponse;
        expect(response.status()).toBe(rejection!.status);
        expect(await response.finished()).toBeNull();
      }
      await expect(page.getByText("세션 생성 실패", { exact: true })).toBeVisible();
      await expect(page.getByText("고객명을 확인한 뒤 ‘상담 시작’ 버튼을 눌러 다시 시도해주세요.", { exact: true })).toBeVisible();
      await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
      await expect(name).toHaveValue("  재시도 고객  ");
      await expect(start).toBeEnabled();
      await expect(page.getByTestId("input-message")).toHaveCount(0);
      await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
      // Allow queued effects and automatic retries to run before checking isolation.
      await page.waitForTimeout(500);
      expect(creations).toEqual(Array.from({ length: attempt }, () => ({ userName: "재시도 고객" })));
      expect(tokens).toBe(0);
      expect(sockets).toEqual([]);
      expect(frames).toEqual([]);
    }

    if (blankNameRetry) {
      await name.fill("   ");
      for (const action of ["click", "enter"] as const) {
        await expect(start).toBeEnabled();
        if (action === "click") {
          await start.click();
        } else {
          await name.press("Enter");
        }
        await expect(page.getByText("고객명 입력 필요", { exact: true })).toBeVisible();
        await expect(page.getByText("고객명을 입력해주세요.", { exact: true })).toBeVisible();
        await expect(name).toHaveValue("   ");
        await expect(name).toBeEnabled();
        await expect(start).toBeEnabled();
        await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
        await expect(page.getByTestId("input-message")).toHaveCount(0);
        await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
        // Observe each submission separately, including queued async effects.
        await page.waitForTimeout(500);
        expect(creations).toEqual(Array.from({ length: failureCount }, () => ({ userName: "재시도 고객" })));
        expect(tokens).toBe(0);
        expect(sockets).toEqual([]);
        expect(frames).toEqual([]);
      }
    }

    await name.fill("정상 재시도 고객");
    if (enterRetry) {
      // Recovery after a rejected fetch, not repeated Enter during initial creation.
      await name.press("Enter");
    } else {
      await start.click();
    }
    await expect(page.getByTestId("input-message")).toBeEnabled();
    await expect.poll(() => frames.filter((frame) => frame.type === "join")).toEqual([{
      type: "join", sessionId, senderId: `customer-${sessionId}`, senderName: "정상 재시도 고객",
    }]);
    await page.getByTestId("input-message").fill("정상 상담 메시지");
    await page.getByTestId("button-send").click();
    await expect.poll(() => frames.filter((frame) => frame.type === "message").length).toBe(1);
    expect(frames.find((frame) => frame.type === "message")).toMatchObject({
      sessionId, content: "정상 상담 메시지",
    });
    // Catch queued duplicate creations, token requests, joins, or messages.
    if (enterRetry) await page.waitForTimeout(500);
    expect(frames.filter((frame) => frame.type === "message")).toHaveLength(1);
    expect(JSON.stringify(frames)).not.toContain("rejected-session");
    expect(tokens).toBe(1);
    expect(sockets).toEqual(["/ws/chat"]);
    expect(frames.filter((frame) => frame.type === "join")).toHaveLength(1);
    expect(creations).toEqual([
      ...Array.from({ length: failureCount }, () => ({ userName: "재시도 고객" })),
      { userName: "정상 재시도 고객" },
    ]);
  });
}

for (const path of ["/customer-chat", "/aicc/customer-chat"]) {
  for (const outcome of ["retry", "complete after unmount", "fail after unmount"] as const) {
  const label = outcome === "retry"
    ? "HTTP 201 interrupted body releases creation lock and permits retry"
    : `HTTP 201 body ${outcome} cannot reconnect or notify`;
  test(`${path}: ${label}`, async ({ page }) => {
    const partialBody = '{"id":"interrupted-session","status":';
    const remainingBody = '"active"}';
    let pendingResponse: ServerResponse | undefined;
    let bytesWritten = 0;
    const receivedBodies: string[] = [];
    const server = createServer((request, response) => {
      response.setHeader("Access-Control-Allow-Origin", "http://127.0.0.1:5173");
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader("Access-Control-Allow-Headers", "content-type");
      response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      if (request.method === "OPTIONS") {
        response.writeHead(204).end();
        return;
      }
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        receivedBodies.push(body);
        pendingResponse = response;
        response.writeHead(201, {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(partialBody + remainingBody),
        });
        response.flushHeaders();
        response.write(partialBody, () => { bytesWritten = Buffer.byteLength(partialBody); });
        // Release only after fetch resolved and json() started (and, when requested, unmount).
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port");
    const target = `http://127.0.0.1:${address.port}/interrupted-session`;
    try {
      await page.addInitScript(() => {
        const originalFetch = window.fetch.bind(window);
        const observation = { status: 0, reading: false, error: "" };
        const terminal = { settled: false, failureToastSeen: false };
        Object.assign(window, { creationBodyObservation: observation, creationBodyTerminal: terminal });
        const watchToasts = () => {
          new MutationObserver(() => {
            if (document.body.textContent?.includes("세션 생성 실패")) terminal.failureToastSeen = true;
          }).observe(document.body, { childList: true, subtree: true, characterData: true });
        };
        document.addEventListener("DOMContentLoaded", watchToasts, { once: true });
        window.fetch = async (...args) => {
          const response = await originalFetch(...args);
          if (String(args[0]).includes("/api/aicc/sessions")) {
            observation.status = response.status;
            const originalJson = response.json.bind(response);
            response.json = async () => {
              observation.reading = true;
              try {
                return await originalJson();
              } catch (error) {
                observation.error = error instanceof Error ? error.name : String(error);
                throw error;
              } finally {
                terminal.settled = true;
              }
            };
          }
          return response;
        };
      });
      const observation = () => page.evaluate(() =>
        (window as unknown as { creationBodyObservation: { status: number; reading: boolean; error: string } })
          .creationBodyObservation);
      const creations: unknown[] = [];
      const frames: Record<string, unknown>[] = [];
      const sockets: string[] = [];
      let tokens = 0;
      await page.route("**/api/aicc/public-settings", (route) => route.fulfill({ json: [] }));
      await page.route("**/api/aicc/sessions", async (route) => {
        expect(route.request().method()).toBe("POST");
        creations.push(route.request().postDataJSON());
        if (creations.length === 1) {
          // Redirect, rather than route.fetch/fulfill, preserves streaming in the browser.
          await route.fulfill({ status: 307, headers: { location: target } });
        } else {
          await route.fulfill({ status: 201, json: { id: "retry-session", status: "active" } });
        }
      });
      await page.route("**/api/aicc/ws-token", async (route) => {
        tokens++;
        await route.fulfill({ json: { token: "isolated-customer-token" } });
      });
      await page.routeWebSocket(/.*/, (socket) => {
        const pathname = new URL(socket.url()).pathname;
        if (pathname === "/") return;
        sockets.push(pathname);
        expect(pathname).toBe("/ws/chat");
        socket.onMessage((raw) => {
          const frame = JSON.parse(String(raw));
          frames.push(frame);
          if (frame.type === "join") {
            socket.send(JSON.stringify({ type: "session_started", sessionId: frame.sessionId }));
          }
        });
      });
      await page.goto(path);
      const name = page.getByTestId("input-customer-name");
      const start = page.getByTestId("button-start-chat");
      await name.fill("  본문 중단 고객  ");
      await start.click();
      await expect.poll(observation).toEqual({ status: 201, reading: true, error: "" });
      await expect.poll(() => bytesWritten).toBe(Buffer.byteLength(partialBody));
      await expect(start).toBeDisabled();
      expect(tokens).toBe(0);
      expect(sockets).toEqual([]);
      expect(frames).toEqual([]);
      if (outcome !== "retry") {
        // Keep this document alive so the pending json() continuation runs after cleanup.
        await page.evaluate(() => {
          history.pushState(null, "", "/customer-session-unmount-destination");
          window.dispatchEvent(new PopStateEvent("popstate"));
        });
        const destination = page.getByRole("heading", { name: "404 Page Not Found" });
        await expect(destination).toBeVisible();
        await expect(page.getByTestId("div-name-input-screen")).toHaveCount(0);
        const terminal = () => page.evaluate(() =>
          (window as unknown as {
            creationBodyTerminal: { settled: boolean; failureToastSeen: boolean };
          }).creationBodyTerminal);
        expect(await terminal()).toEqual({ settled: false, failureToastSeen: false });
        if (outcome === "complete after unmount") {
          const finished = page.waitForEvent("requestfinished", (request) => request.url() === target);
          pendingResponse!.end(remainingBody);
          await finished;
        } else {
          const failed = page.waitForEvent("requestfailed", (request) => request.url() === target);
          pendingResponse!.destroy();
          expect((await failed).failure()).not.toBeNull();
        }
        await expect.poll(async () => (await terminal()).settled).toBe(true);
        expect(await observation()).toEqual({
          status: 201, reading: true, error: outcome === "fail after unmount" ? "TypeError" : "",
        });
        // Let fetch continuations, React effects and socket joins run; remember even transient toasts.
        await page.waitForTimeout(500);
        await expect(page).toHaveURL(/\/customer-session-unmount-destination$/);
        await expect(destination).toBeVisible();
        expect(await terminal()).toEqual({ settled: true, failureToastSeen: false });
        expect(await page.getByText("세션 생성 실패", { exact: true }).count()).toBe(0);
        await expect(page.getByTestId("div-name-input-screen")).toHaveCount(0);
        await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
        await expect(page.getByTestId("input-message")).toHaveCount(0);
        expect(creations).toEqual([{ userName: "본문 중단 고객" }]);
        expect(receivedBodies.map((body) => JSON.parse(body))).toEqual(creations);
        expect(tokens).toBe(0);
        expect(sockets).toEqual([]);
        expect(frames).toEqual([]);
        return;
      }
      const failed = page.waitForEvent("requestfailed", (request) => request.url() === target);
      pendingResponse!.destroy();
      expect((await failed).failure()).not.toBeNull();
      // SyntaxError would indicate completed invalid JSON; TypeError is a body transport failure.
      await expect.poll(observation).toEqual({ status: 201, reading: true, error: "TypeError" });
      await expect(page.getByText("세션 생성 실패", { exact: true })).toBeVisible();
      await expect(page.getByText("고객명을 확인한 뒤 ‘상담 시작’ 버튼을 눌러 다시 시도해주세요.", { exact: true })).toBeVisible();
      await expect(page.getByTestId("div-name-input-screen")).toBeVisible();
      await expect(name).toHaveValue("  본문 중단 고객  ");
      await expect(start).toBeEnabled();
      await expect(page.getByTestId("div-waiting-screen")).toHaveCount(0);
      await expect(page.getByTestId("input-message")).toHaveCount(0);
      await page.waitForTimeout(500);
      expect(creations).toEqual([{ userName: "본문 중단 고객" }]);
      expect(receivedBodies.map((body) => JSON.parse(body))).toEqual(creations);
      expect(tokens).toBe(0);
      expect(sockets).toEqual([]);
      expect(frames).toEqual([]);

      await start.click();
      await expect(page.getByTestId("input-message")).toBeEnabled();
      await expect.poll(() => frames.filter((frame) => frame.type === "join")).toEqual([{
        type: "join", sessionId: "retry-session", senderId: "customer-retry-session",
        senderName: "본문 중단 고객",
      }]);
      await page.getByTestId("input-message").fill("재시도 후 정상 전송");
      await page.getByTestId("button-send").click();
      await expect.poll(() => frames.filter((frame) => frame.type === "message").length).toBe(1);
      expect(frames.find((frame) => frame.type === "message")).toMatchObject({
        sessionId: "retry-session", content: "재시도 후 정상 전송",
      });
      expect(JSON.stringify(frames)).not.toContain("interrupted-session");
      expect(tokens).toBe(1);
      expect(sockets).toEqual(["/ws/chat"]);
      expect(creations).toEqual([{ userName: "본문 중단 고객" }, { userName: "본문 중단 고객" }]);
    } finally {
      pendingResponse?.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
  }
}
