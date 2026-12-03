import type { Locator, Page } from "@playwright/test";
import { test as layoutTest, expect } from "./fixtures";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const test = layoutTest.extend<{
  assignment: {
    requests: string[];
    bodies: unknown[];
    pending: Map<string, ReturnType<typeof deferred<number>>[]>;
    joins: string[];
  };
}>({
  assignment: async ({ page }, use) => {
    const sessions = ["waiting-a", "waiting-b"].map((id) => ({
      id, userName: id === "waiting-a" ? "검사 고객 A" : "검사 고객 B",
      status: "active", assignedAgent: null as string | null,
      createdAt: "2026-01-01T00:00:00.000Z",
    }));
    const requests: string[] = [];
    const bodies: unknown[] = [];
    const joins: string[] = [];
    const pending = new Map<string, ReturnType<typeof deferred<number>>[]>();
    await page.routeWebSocket("**/ws/chat?*", (socket) => {
      socket.onMessage((message) => {
        const data = JSON.parse(String(message));
        if (data.type === "join") joins.push(data.sessionId);
      });
    });
    await page.route("**/api/aicc/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() === "GET" && path === "/api/aicc/sessions") {
        return route.fulfill({ json: sessions });
      }
      if (request.method() === "POST" && path === "/api/aicc/ws-token") {
        return route.fulfill({ json: { token: "isolated-browser-test" } });
      }
      if (request.method() === "GET" && /^\/api\/aicc\/sessions\/waiting-[ab]\/messages$/.test(path)) {
        return route.fulfill({ json: [] });
      }
      const session = sessions.find((item) => path === `/api/aicc/sessions/${item.id}`);
      if (request.method() === "PATCH" && session) {
        requests.push(session.id);
        bodies.push(request.postDataJSON());
        const gate = deferred<number>();
        pending.set(session.id, [...(pending.get(session.id) ?? []), gate]);
        // The test, not a timing assumption, decides when the slow save completes.
        const status = await gate.promise;
        if (status === 200) session.assignedAgent = "layout-admin";
        return route.fulfill({
          status,
          json: status === 200 ? session : { message: "Deliberate save failure" },
        });
      }
      return route.fallback();
    });
    try {
      await use({ requests, bodies, pending, joins });
    } finally {
      for (const gates of pending.values()) {
        for (const gate of gates) gate.resolve(500);
      }
      await page.unrouteAll({ behavior: "wait" });
    }
  },
});

async function openChat(page: Page) {
  await page.goto("/aicc/chat");
  await expect(page.getByTestId("button-start-session-waiting-a")).toBeEnabled();
  // Count distinct success toast elements across their whole lifetime, not just
  // visible toasts (the app intentionally keeps only one toast at a time).
  await page.evaluate(() => {
    const successes = new Set<Element>();
    const scan = () => {
      document.querySelectorAll("li[data-state]").forEach((element) => {
        if (element.textContent?.includes("상담을 시작했습니다.")) successes.add(element);
      });
    };
    new MutationObserver(scan).observe(document.body, { subtree: true, childList: true });
    (window as unknown as { successToastCount: () => number }).successToastCount =
      () => { scan(); return successes.size; };
  });
}

async function successCount(page: Page) {
  return page.evaluate(() =>
    (window as unknown as { successToastCount: () => number }).successToastCount());
}

async function burst(card: Locator, first: "button" | "card") {
  await card.evaluate((element, entry) => {
    const button = element.querySelector("button")!;
    const card = element as HTMLElement;
    // All events in the same JS turn exercise the ref guard before React renders.
    if (entry === "button") button.click();
    else card.click();
    button.click();
    card.click();
    button.click();
    card.click();
  }, first);
}

for (const first of ["button", "card"] as const) {
  test(`slow save: ${first} first, repeated button/card entry saves and notifies once`, async ({ page, assignment }) => {
    await openChat(page);
    const card = page.getByTestId("card-session-waiting-a");
    const button = page.getByTestId("button-start-session-waiting-a");
    await burst(card, first);
    await expect.poll(() => assignment.requests).toEqual(["waiting-a"]);
    await expect(button).toBeDisabled();
    await expect(button).toHaveText("시작 중...");
    await expect(card).toHaveAttribute("aria-busy", "true");
    await expect(card).toHaveAttribute("aria-disabled", "true");
    // Include events after the pending-state render; disabled card clicks are ignored.
    await card.dispatchEvent("click");
    await button.dispatchEvent("click");
    expect(await successCount(page)).toBe(0);
    assignment.pending.get("waiting-a")![0].resolve(200);
    await expect(page.getByText("상담을 시작했습니다.", { exact: true })).toBeVisible();
    await expect(card).toHaveAttribute("aria-busy", "false");
    await expect(button).toHaveCount(0);
    await expect.poll(() => assignment.joins).toEqual(["waiting-a"]);
    expect(assignment.requests).toEqual(["waiting-a"]);
    expect(assignment.bodies).toEqual([{ assignedAgent: "layout-admin", status: "active" }]);
    expect(await successCount(page)).toBe(1);
  });
}

test("failed save unlocks the same session and permits one successful retry", async ({ page, assignment }) => {
  await openChat(page);
  const card = page.getByTestId("card-session-waiting-a");
  const button = page.getByTestId("button-start-session-waiting-a");
  await burst(card, "button");
  await expect.poll(() => assignment.requests.length).toBe(1);
  assignment.pending.get("waiting-a")![0].resolve(500);
  await expect(page.getByText("상담 시작 실패", { exact: true })).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(card).toHaveAttribute("aria-busy", "false");
  await expect(card).toHaveAttribute("aria-disabled", "false");
  expect(await successCount(page)).toBe(0);
  await burst(card, "card");
  await expect.poll(() => assignment.requests).toEqual(["waiting-a", "waiting-a"]);
  await expect(button).toBeDisabled();
  assignment.pending.get("waiting-a")![1].resolve(200);
  await expect(page.getByText("상담을 시작했습니다.", { exact: true })).toBeVisible();
  await expect(button).toHaveCount(0);
  expect(assignment.requests).toEqual(["waiting-a", "waiting-a"]);
  expect(await successCount(page)).toBe(1);
});

test("another waiting session can start while the first save remains pending", async ({ page, assignment }) => {
  await openChat(page);
  const cardA = page.getByTestId("card-session-waiting-a");
  const cardB = page.getByTestId("card-session-waiting-b");
  await burst(cardA, "button");
  await expect.poll(() => assignment.requests).toEqual(["waiting-a"]);
  await expect(page.getByTestId("button-start-session-waiting-b")).toBeEnabled();
  await burst(cardB, "card");
  await expect.poll(() => assignment.requests).toEqual(["waiting-a", "waiting-b"]);
  assignment.pending.get("waiting-b")![0].resolve(200);
  await expect.poll(() => successCount(page)).toBe(1);
  await expect(cardB).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("button-start-session-waiting-a")).toBeDisabled();
  await expect(cardA).toHaveAttribute("aria-busy", "true");
  assignment.pending.get("waiting-a")![0].resolve(200);
  await expect(cardA).toHaveAttribute("aria-busy", "false");
  await expect.poll(() => successCount(page)).toBe(2);
  expect(assignment.requests).toEqual(["waiting-a", "waiting-b"]);
});
