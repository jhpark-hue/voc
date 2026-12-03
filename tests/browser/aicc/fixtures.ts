import { test as base, expect } from "@playwright/test";
import { REQUIRED_AICC_SETTINGS } from "../../../shared/aicc-settings";

export const regularStatistics = {
  totalSessions: "42",
  activeSessions: "7",
  sttUsageCount: "31",
  ttsUsageCount: "29",
  avgResponseTime: "1.2",
  avgSessionDuration: "180",
  aiResolvedRate: "87",
  satisfactionScore: "4.6",
};

// Every unit-bearing card must wrap without losing any characters.
export const longStatistics = {
  totalSessions: "12345678901234567890",
  activeSessions: "98765432109876543210",
  sttUsageCount: "11223344556677889900",
  ttsUsageCount: "99887766554433221100",
  avgResponseTime: "123456789012345.6789",
  avgSessionDuration: "740740734074040",
  aiResolvedRate: "123456789012345.67",
  satisfactionScore: "123456789012345.6789",
};

type Options = {
  statistics: typeof regularStatistics;
  authRole: "admin" | "department" | "anonymous";
};

export const test = base.extend<Options>({
  statistics: [regularStatistics, { option: true }],
  authRole: ["admin", { option: true }],
  page: async ({ page, statistics, authRole }, use) => {
    const unexpectedRequests: string[] = [];
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (request.method() !== "GET") {
        unexpectedRequests.push(`${request.method()} ${path}`);
        return route.fulfill({ status: 405, json: { message: "Read-only layout fixture" } });
      }
      switch (path) {
        case "/api/auth/me":
          return route.fulfill(authRole === "anonymous"
            ? { status: 401, json: { message: "Not authenticated" } }
            : { json: { user: {
              id: "layout-admin", username: "layout-admin", name: "레이아웃 검사",
              role: authRole, department: null,
            } } });
        case "/api/aicc/settings":
          return route.fulfill({ json: REQUIRED_AICC_SETTINGS.map((setting, i) => ({
            ...setting, id: `layout-setting-${i}`,
          })) });
        case "/api/aicc/statistics": {
          const now = await page.evaluate(() => new Date().toISOString());
          return route.fulfill({ json: [{
            ...statistics, id: "layout-statistics", date: now.slice(0, 10), createdAt: now,
          }] });
        }
        case "/api/petitions":
          return route.fulfill({ json: [] });
        case "/api/petitions/pending-count":
          return route.fulfill({ json: { count: 0 } });
        default:
          unexpectedRequests.push(`${request.method()} ${path}`);
          return route.fulfill({ status: 501, json: { message: "Missing layout fixture" } });
      }
    });
    try {
      await use(page);
    } finally {
      await page.unrouteAll({ behavior: "wait" });
    }
    expect(unexpectedRequests, "All API requests must have explicit, read-only fixtures").toEqual([]);
    expect(pageErrors, "The full settings page must render without JavaScript errors").toEqual([]);
  },
});

export { expect };
