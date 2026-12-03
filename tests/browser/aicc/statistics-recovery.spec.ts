import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { ADMIN } from "../../../e2e/support/data";
import { enlargeText } from "./enlarge-text";
import { measureLayout } from "./measure-layout";
import { measureStatisticsFeedback } from "./measure-statistics-feedback";

const title = "오늘의 통계를 불러오지 못했습니다.";
const description = "실제 사용량을 확인할 수 없습니다. 네트워크 연결을 확인한 뒤 다시 시도해주세요.";
const viewports = [
  { width: 375, height: 812 },
  { width: 820, height: 1180 },
  { width: 1440, height: 1000 },
];
const sectionOf = (page: Page) => page.getByTestId("aicc-today-section");

// Restore before measuring another React state: newly mounted px-sized nodes
// need a fresh baseline, while surviving nodes must not be doubled twice.
async function enlargeState(page: Page) {
  const original = await page.evaluateHandle(() =>
    Array.from(document.querySelectorAll<HTMLElement>("html, body, body *")).map((node) => ({
      node, value: node.style.getPropertyValue("font-size"),
      priority: node.style.getPropertyPriority("font-size"),
    })));
  await enlargeText(page);
  return async () => {
    await original.evaluate((entries) => {
      for (const { node, value, priority } of entries) {
        if (value) node.style.setProperty("font-size", value, priority);
        else node.style.removeProperty("font-size");
      }
    });
    await original.dispose();
  };
}

async function attachGeometry(page: Page, info: TestInfo, state: string) {
  const section = sectionOf(page);
  const feedback = await measureStatisticsFeedback(section);
  const grid = section.getByTestId("aicc-today-stats");
  const cards = await grid.count() ? await measureLayout(grid) : null;
  await info.attach(`${state}-geometry`, {
    body: JSON.stringify({ feedback, cards }, null, 2), contentType: "application/json",
  });
  return { feedback, cards };
}

test.beforeEach(async ({ page }) => {
  // Real Passport session, disposable accounts/storage; no business data.
  expect((await page.request.post("/api/auth/login", { data: ADMIN })).ok()).toBe(true);
  // Only the authentication API is fixed in the browser. Statistics, settings,
  // React Query retries and the client route guard are the actual application.
  await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user: {
    id: "browser-user-0", username: ADMIN.username, role: "admin", department: null,
  } } }));
});

test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus || !await sectionOf(page).count()) return;
  await attachGeometry(page, info, "failed");
});

for (const viewport of viewports) {
  for (const scenario of ["initial", "previous"] as const) {
    test(`${viewport.width}x${viewport.height} ${scenario}: 200% error and retry recover without clipping`, async ({ page }, info) => {
      const pageErrors: string[] = [];
      const unexpectedWrites: string[] = [];
      const statisticsResponses: number[] = [];
      const unexpectedFailures: string[] = [];
      page.on("response", (response) => {
        const path = new URL(response.url()).pathname;
        if (path === "/api/aicc/statistics") {
          statisticsResponses.push(response.status());
        } else if (path.startsWith("/api/") && response.status() >= 400) {
          unexpectedFailures.push(`${response.status()} ${path}`);
        }
      });
      page.on("pageerror", (error) => pageErrors.push(error.message));
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/api/") && request.method() !== "GET") {
          unexpectedWrites.push(`${request.method()} ${request.url()}`);
        }
      });
      await page.setViewportSize(viewport);
      expect((await page.request.post("/__e2e/statistics-scenario", { data: { scenario } })).ok()).toBe(true);
      await page.goto("/aicc/settings");
      const section = sectionOf(page);
      const values = section.getByTestId("aicc-stat-value");
      if (scenario === "previous") {
        await expect(values.first()).toHaveText("42");
        // Force a real refetch of the same mounted query, not a page reload
        // (which would lose the previous successful data and timestamp).
        await page.evaluate(async () => {
          const modulePath = "/src/lib/queryClient.ts";
          const { queryClient } = await import(/* @vite-ignore */ modulePath);
          await queryClient.invalidateQueries({ queryKey: ["/api/aicc/statistics"] });
        });
      }
      const alert = section.getByRole("alert");
      await expect(alert).toContainText(title);
      await expect(alert).toContainText(description);
      await expect(page).toHaveURL(/\/aicc\/settings$/);
      await page.evaluate(async () => {
        await document.fonts.ready;
        if (!document.fonts.check('28px "Pretendard GOV Variable"')) throw new Error("Statistics font did not load");
      });
      const previous = section.getByLabel("마지막 정상 조회 통계");
      let timestamp: string | null = null;
      if (scenario === "previous") {
        await expect(previous).toContainText("오래된 데이터입니다.");
        await expect(previous).toContainText("오늘의 최신 수치가 아니며, 마지막 정상 조회(");
        await expect(previous).toContainText(") 결과를 참고용으로 표시합니다.");
        await expect(values.first()).toHaveText("42");
        await expect(values).toHaveCount(8);
        timestamp = await previous.locator("time").getAttribute("datetime");
        expect(Number.isFinite(Date.parse(timestamp!))).toBe(true);
        await expect(previous.locator("time")).not.toBeEmpty();
      } else {
        await expect(previous).toHaveCount(0);
        await expect(values).toHaveCount(0);
        await expect(section.locator("time")).toHaveCount(0);
      }
      const baseline = await measureStatisticsFeedback(section);
      await info.attach("error-text-100-baseline", {
        body: JSON.stringify(baseline, null, 2), contentType: "application/json",
      });
      expect(baseline.issues).toEqual([]);
      const restore = await enlargeState(page);
      const { feedback, cards } = await attachGeometry(page, info, "error-text-200");
      expect(feedback.viewport).toEqual(baseline.viewport);
      expect(feedback.measurements.length).toBe(baseline.measurements.length);
      for (const [index, text] of feedback.measurements.entries()) {
        const original = baseline.measurements[index];
        expect(text.content).toBe(original.content);
        expect(text.fontSize).toBeCloseTo(original.fontSize * 2, 2);
        expect(text.fragments.length).toBeGreaterThan(0);
        expect(Math.max(...text.fragments.map((r) => r.height)))
          .toBeGreaterThan(Math.max(...original.fragments.map((r) => r.height)) * 1.8);
      }
      expect(feedback.issues).toEqual([]);
      if (cards) expect(cards.issues).toEqual([]);
      if (timestamp) await expect(previous.locator("time")).toHaveAttribute("datetime", timestamp);
      await info.attach("error-text-200", { body: await section.screenshot(), contentType: "image/png" });
      const retry = alert.getByRole("button", { name: "다시 시도", exact: true });
      await expect(retry).toBeEnabled();
      await retry.scrollIntoViewIfNeeded();
      expect(await retry.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 &&
          rect.bottom <= innerHeight && !!hit && button.contains(hit);
      }), "enlarged retry must be inside the viewport and uncovered").toBe(true);
      const response = page.waitForResponse((r) =>
        new URL(r.url()).pathname === "/api/aicc/statistics" && r.request().method() === "GET");
      await retry.click(); // Never force: the real enlarged button must be usable.
      expect((await response).ok()).toBe(true);
      await expect(values.first()).toHaveText("84");
      await expect(alert).toHaveCount(0);
      await expect(previous).toHaveCount(0);
      await expect(section.locator("time")).toHaveCount(0);
      await restore();
      const grid = section.getByTestId("aicc-today-stats");
      const recoveredBaseline = await measureLayout(grid);
      const restoreRecovered = await enlargeState(page);
      const recovered = (await attachGeometry(page, info, "recovered-text-200")).cards!;
      expect(recovered.viewport).toEqual(recoveredBaseline.viewport);
      expect(recovered.cards).toBe(8);
      expect(recovered.values).toEqual(["84", "0", "31", "29", "1.2", "3", "87", "4.6"]);
      expect(recovered.units).toEqual(["", "", "", "", "초", "분", "%", "/ 5"]);
      for (const [index, card] of recovered.measurements.entries()) {
        for (const [textIndex, text] of card.text.entries()) {
          const original = recoveredBaseline.measurements[index].text[textIndex];
          expect(text.fontSize).toBeCloseTo(original.fontSize * 2, 2);
          expect(Math.max(...text.fragments.map((r) => r.height)))
            .toBeGreaterThan(Math.max(...original.fragments.map((r) => r.height)) * 1.8);
        }
      }
      expect(recovered.issues).toEqual([]);
      await info.attach("recovered-text-200", { body: await section.screenshot(), contentType: "image/png" });
      await restoreRecovered();
      expect(pageErrors).toEqual([]);
      expect(unexpectedWrites).toEqual([]);
      expect(unexpectedFailures).toEqual([]);
      expect(statisticsResponses).toEqual(scenario === "initial" ? [500, 200] : [200, 500, 200]);
    });
  }
}

test.describe("enlarged feedback geometry detector controls", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    // Disposable document only: never mutate production CSS to make it pass.
    await page.setContent(`
      <style>
        body { margin: 0; font: 14px/1.5 sans-serif; }
        section { margin: 16px; padding: 12px; border: 1px solid; }
        button { font: inherit; padding: 12px; margin-top: 20px; }
      </style>
      <section data-testid="aicc-today-section">
        <div role="alert">
          <div>통계 조회 실패</div><div>연결 확인 후 재시도</div>
          <button>다시 시도</button>
        </div>
      </section>
    `);
    await enlargeText(page);
    expect((await measureStatisticsFeedback(sectionOf(page))).issues).toEqual([]);
  });

  test("rejects enlarged text clipped by a fixed-height ancestor", async ({ page }) => {
    await sectionOf(page).getByRole("alert").evaluate((node) => {
      Object.assign(node.style, { height: "25px", overflow: "hidden" });
    });
    expect((await measureStatisticsFeedback(sectionOf(page))).issues)
      .toContain("feedback 0 text clipped");
  });

  test("rejects overlapping enlarged descriptions", async ({ page }) => {
    await sectionOf(page).getByRole("alert").evaluate((node) => {
      const [title, description] = node.querySelectorAll<HTMLElement>("div");
      const a = title.getBoundingClientRect();
      const b = description.getBoundingClientRect();
      description.style.transform = `translateY(${a.top - b.top}px)`;
    });
    expect((await measureStatisticsFeedback(sectionOf(page))).issues)
      .toContain("feedback 0 text overlap");
  });

  test("rejects enlarged retry text leaving the section and viewport", async ({ page }) => {
    await sectionOf(page).getByRole("button").evaluate((node) => {
      node.style.transform = "translateX(350px)";
    });
    const { issues } = await measureStatisticsFeedback(sectionOf(page));
    expect(issues).toContain("feedback 2 outside section");
    expect(issues).toContain("feedback 2 outside viewport");
  });
});
