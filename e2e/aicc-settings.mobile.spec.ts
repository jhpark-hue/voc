import { expect, test, type Locator, type Page } from "@playwright/test";
import { ADMIN, DEPARTMENT } from "./support/data";
import { REQUIRED_AICC_SETTINGS } from "../shared/aicc-settings";

async function settleFonts(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function boxInViewport(locator: Locator, page: Page) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(box!.width).toBeGreaterThan(0);
  expect(box!.height).toBeGreaterThan(0);
  expect(box!.x, "left edge inside viewport").toBeGreaterThanOrEqual(0);
  expect(box!.y, "top edge inside viewport").toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, "right edge inside viewport").toBeLessThanOrEqual(viewport.width + 1);
  expect(box!.y + box!.height, "bottom edge inside viewport").toBeLessThanOrEqual(viewport.height + 1);
  return box!;
}

async function expectUncovered(locator: Locator, timeout = 10_000) {
  // Visibility alone does not detect an overlay intercepting a touch.
  await expect.poll(() => locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return hit === element || (hit !== null && element.contains(hit));
  }), { timeout, message: "touch target center must be uncovered" }).toBe(true);
}

async function expectHeaderSeparation(title: Locator, button: Locator, page: Page) {
  const titleBox = await boxInViewport(title, page);
  const buttonBox = await boxInViewport(button, page);
  expect(titleBox.y + titleBox.height, "title must not overlap chat button").toBeLessThanOrEqual(buttonBox.y);
  expect(buttonBox.y - (titleBox.y + titleBox.height), "header gap must be at least 8px").toBeGreaterThanOrEqual(8);
}

test.describe("authenticated mobile settings", () => {
  test.beforeEach(async ({ page }) => {
    expect((await page.request.get("/api/aicc/settings")).status()).toBe(401);
    const login = await page.request.post("/api/auth/login", { data: ADMIN });
    expect(login.ok()).toBe(true);
    expect((await login.json()).user.role).toBe("admin");
    const me = await page.request.get("/api/auth/me");
    expect(me.ok()).toBe(true);
    expect((await me.json()).user.username).toBe(ADMIN.username);
    for (const setting of REQUIRED_AICC_SETTINGS) {
      const response = await page.request.patch(`/api/aicc/settings/browser-${setting.featureName}`, {
        data: { isEnabled: setting.isEnabled },
      });
      expect(response.ok()).toBe(true);
    }
  });

  test("phone header stays in the first viewport and chat management is tappable", async ({ page }, testInfo) => {
    await page.goto("/aicc/settings");
    const title = page.getByRole("heading", { level: 1, name: "AI 상담센터", exact: true });
    const button = page.getByRole("button", { name: "채팅 세션 관리", exact: true });
    await settleFonts(page);
    await expectHeaderSeparation(title, button, page);
    await expectUncovered(button);
    await testInfo.attach("authenticated-phone-header", {
      body: await page.screenshot(), contentType: "image/png",
    });
    await button.tap();
    await expect(page).toHaveURL(/\/aicc\/chat$/);
    await expect(page.getByRole("heading", { level: 1, name: "채팅 세션 관리", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "채팅 세션 관리", exact: true })).toBeVisible();
  });

  test("all feature switches stay inside their cards and persist real taps", async ({ page }) => {
    await page.goto("/aicc/settings");
    await expect(page.getByRole("switch")).toHaveCount(REQUIRED_AICC_SETTINGS.length);
    await settleFonts(page);
    for (const setting of REQUIRED_AICC_SETTINGS) {
      const card = page.locator(`[data-feature-name="${setting.featureName}"]`);
      const toggle = card.getByRole("switch");
      await toggle.evaluate((element) => element.scrollIntoView({
        behavior: "instant", block: "center", inline: "nearest",
      }));
      const toggleBox = await boxInViewport(toggle, page);
      const cardBox = (await card.boundingBox())!;
      expect(toggleBox.x).toBeGreaterThanOrEqual(cardBox.x);
      expect(toggleBox.x + toggleBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
      await expectUncovered(toggle);
      await expect(toggle).toHaveAttribute("aria-checked", setting.isEnabled);
      const nextEnabled = setting.isEnabled === "true" ? "false" : "true";
      const [response] = await Promise.all([
        page.waitForResponse((response) =>
          response.url().endsWith(`/api/aicc/settings/browser-${setting.featureName}`) &&
          response.request().method() === "PATCH"),
        // Touch coordinates use the visual viewport, unlike DOM hit-testing.
        page.touchscreen.tap(toggleBox.x + toggleBox.width / 2, toggleBox.y + toggleBox.height / 2),
      ]);
      expect(response.request().postDataJSON()).toEqual({ isEnabled: nextEnabled });
      expect(response.ok()).toBe(true);
      await expect(toggle).toHaveAttribute("aria-checked", nextEnabled);
      await expect(toggle).toBeEnabled();
    }
    await page.reload();
    for (const setting of REQUIRED_AICC_SETTINGS) {
      await expect(page.locator(`[data-feature-name="${setting.featureName}"]`).getByRole("switch"))
        .toHaveAttribute("aria-checked", setting.isEnabled === "true" ? "false" : "true");
    }
  });

  test("the browser fixture keeps anonymous and non-admin access restricted", async ({ page }) => {
    await page.context().clearCookies();
    expect((await page.request.get("/api/aicc/settings")).status()).toBe(401);
    await page.goto("/aicc/settings");
    await expect(page).toHaveURL(/\/login$/);
    const login = await page.request.post("/api/auth/login", { data: DEPARTMENT });
    expect(login.ok()).toBe(true);
    expect((await page.request.patch("/api/aicc/settings/browser-stt", {
      data: { isEnabled: "true" },
    })).status()).toBe(403);
  });
});

// No login hooks, network requests, product CSS changes or business data here.
// Each test receives a fresh about:blank page which Playwright disposes.
test.describe("mobile header detector controls", () => {
  test.beforeEach(async ({ page }) => {
    await page.setContent(`
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        body { margin: 0; }
        h1 { position: absolute; left: 16px; top: 24px; width: 260px;
             height: 40px; line-height: 40px; font-size: 24px; margin: 0; }
        button { position: absolute; left: 16px; top: 88px; width: 260px; height: 48px; }
      </style>
      <h1>AI 상담센터</h1>
      <button onclick="this.dataset.taps = String(Number(this.dataset.taps || 0) + 1)">
        <span>채팅 세션 관리</span>
      </button>
    `);
  });

  const titleOf = (page: Page) => page.getByRole("heading", { name: "AI 상담센터", exact: true });
  const buttonOf = (page: Page) => page.getByRole("button", { name: "채팅 세션 관리", exact: true });
  async function healthy(page: Page) {
    await expectHeaderSeparation(titleOf(page), buttonOf(page), page);
    await expectUncovered(buttonOf(page));
  }

  test("healthy disposable header passes geometry, hit-testing and an unforced tap", async ({ page }) => {
    await healthy(page);
    await buttonOf(page).tap();
    await expect(buttonOf(page)).toHaveAttribute("data-taps", "1");
  });

  test("overlay is rejected by the shared hit-test and unforced touch action", async ({ page }) => {
    await healthy(page);
    await buttonOf(page).evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const overlay = document.createElement("div");
      overlay.id = "touch-blocker";
      Object.assign(overlay.style, {
        position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px`,
        zIndex: "100", background: "rgba(255,0,0,0.2)", pointerEvents: "auto",
      });
      document.body.append(overlay);
    });
    // Still visible and inside the viewport: only occlusion/actionability fails.
    await boxInViewport(buttonOf(page), page);
    await expect(expectUncovered(buttonOf(page), 300))
      .rejects.toThrow(/touch target center must be uncovered/);
    await expect(buttonOf(page).tap({ timeout: 500 }))
      .rejects.toThrow(/intercepts pointer events/);
    await expect(buttonOf(page)).not.toHaveAttribute("data-taps", /.+/);
    await page.locator("#touch-blocker").evaluate((node) => node.remove());
    await healthy(page);
    await buttonOf(page).tap();
    await expect(buttonOf(page)).toHaveAttribute("data-taps", "1");
  });

  test("title overlapping the chat button is rejected by shared separation checks", async ({ page }) => {
    await healthy(page);
    await titleOf(page).evaluate((node) => { node.style.top = "80px"; });
    // Both boxes still fit, so the failure must be the overlap condition.
    await boxInViewport(titleOf(page), page);
    await boxInViewport(buttonOf(page), page);
    await expect(expectHeaderSeparation(titleOf(page), buttonOf(page), page))
      .rejects.toThrow(/title must not overlap chat button/);
    await titleOf(page).evaluate((node) => { node.style.top = "24px"; });
    await healthy(page);
  });

  for (const target of ["title", "button"] as const) {
    for (const edge of ["left", "right", "top", "bottom"] as const) {
      test(`${target} partially outside ${edge} viewport edge is rejected`, async ({ page }) => {
        await healthy(page);
        const locator = target === "title" ? titleOf(page) : buttonOf(page);
        await locator.evaluate((node, edge) => {
          const rect = node.getBoundingClientRect();
          // Keep most of the target visible; visibility alone must not suffice.
          if (edge === "left") node.style.left = "-12px";
          if (edge === "right") node.style.left = `${innerWidth - rect.width + 12}px`;
          if (edge === "top") node.style.top = "-12px";
          if (edge === "bottom") node.style.top = `${innerHeight - rect.height + 12}px`;
        }, edge);
        await expect(locator).toBeVisible();
        await expect(boxInViewport(locator, page))
          .rejects.toThrow(new RegExp(`${edge} edge inside viewport`));
        await locator.evaluate((node, target) => {
          node.style.left = "16px";
          node.style.top = target === "title" ? "24px" : "88px";
        }, target);
        await healthy(page);
      });
    }
  }
});
