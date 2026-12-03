/**
 * Real React, Passport and AICC routes with disposable in-memory data.
 * Never imports the business storage singleton or starts external services.
 */
import express, { type ErrorRequestHandler } from "express";
import session from "express-session";
import bcrypt from "bcrypt";
import { randomBytes } from "node:crypto";
import { createServer } from "vite";
import type { AiccSetting, AiccStatistic, User } from "../../shared/schema";
import { REQUIRED_AICC_SETTINGS } from "../../shared/aicc-settings";
import { setupAuth } from "../../server/auth";
import { createAiccRouter } from "../../server/aicc-routes";
import { requireAuth } from "../../server/middleware";
import type { AiccStorage, IStorage } from "../../server/storage";
import viteConfig from "../../vite.config";
import { ADMIN, DEPARTMENT } from "./data";

if (process.env.NODE_ENV !== "test") {
  throw new Error("Browser fixture server must only run in NODE_ENV=test");
}
const users: User[] = await Promise.all(
  [ADMIN, DEPARTMENT].map(async (account, index) => ({
    id: `browser-user-${index}`,
    username: account.username,
    password: await bcrypt.hash(account.password, 4),
    role: index === 0 ? "admin" : "department",
    department: null,
    isActive: "true",
  })),
);
const settings = new Map<string, AiccSetting>(
  REQUIRED_AICC_SETTINGS.map((setting) => {
    const id = `browser-${setting.featureName}`;
    return [id, {
      ...setting, id, config: null, createdAt: new Date(), updatedAt: new Date(),
    }];
  }),
);
const statistic: AiccStatistic = {
  id: "browser-statistic", date: new Date().toISOString().slice(0, 10),
  totalSessions: "42", activeSessions: "0", sttUsageCount: "31",
  ttsUsageCount: "29", avgResponseTime: "1.2", avgSessionDuration: "180",
  aiResolvedRate: "87", satisfactionScore: "4.6", createdAt: new Date(),
};
// Opt-in recovery scenarios are confined to this disposable test server.
// The real statistics router still performs auth, serialization and errors.
let statisticsSteps: ("failure" | "previous" | "recovered")[] = [];
const implementedStorage = {
  getUser: async (id: string) => users.find((user) => user.id === id),
  getUserByUsername: async (username: string) =>
    users.find((user) => user.username === username),
  getAllAiccSettings: async () => [...settings.values()],
  getAiccSettingByFeature: async (name: string) =>
    [...settings.values()].find((setting) => setting.featureName === name),
  updateAiccSetting: async (id, updates) => {
    const current = settings.get(id);
    if (!current) return undefined;
    const updated = { ...current, ...updates, updatedAt: new Date() };
    settings.set(id, updated);
    return updated;
  },
  getAiccStatisticByDate: async (date) => statistic.date === date ? statistic : undefined,
  getAllAiccStatistics: async () => {
    const step = statisticsSteps.shift();
    if (step === "failure") throw new Error("Injected disposable statistics failure");
    return [{
      ...statistic, date: new Date().toISOString().slice(0, 10),
      totalSessions: step === "recovered" ? "84" : statistic.totalSessions,
    }];
  },
  getAllChatSessions: async () => [],
} satisfies Pick<IStorage, "getUser" | "getUserByUsername"> & Partial<AiccStorage>;
const storage = new Proxy(implementedStorage, {
  get(target, method: string) {
    if (method in target) return Reflect.get(target, method);
    return () => { throw new Error(`Unexpected browser storage call: ${method}`); };
  },
}) as unknown as IStorage;

const app = express();
app.use(express.json());
app.use(session({
  secret: randomBytes(32).toString("hex"),
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: false },
}));
const passport = setupAuth(storage);
app.use(passport.initialize());
app.use(passport.session());
app.post("/api/auth/login", passport.authenticate("local"), (req, res) => {
  const { password: _, ...user } = req.user as User;
  res.json({ user });
});
app.post("/api/auth/logout", (req, res, next) => {
  req.logout((error) => {
    if (error) return next(error);
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("connect.sid");
      res.json({ message: "로그아웃되었습니다." });
    });
  });
});
app.get("/api/auth/me", requireAuth, (req, res) => {
  const { password: _, ...user } = req.user as User;
  res.json({ user });
});
app.get("/api/petitions", requireAuth, (_req, res) => res.json([]));
app.get("/api/petitions/pending-count", requireAuth, (_req, res) => res.json({ count: 0 }));
if (process.env.AICC_STATISTICS_RECOVERY === "1") {
  app.post("/__e2e/statistics-scenario", requireAuth, (req, res) => {
    if (!["initial", "previous"].includes(req.body.scenario)) {
      return res.status(400).json({ error: "Unknown statistics scenario" });
    }
    statisticsSteps = req.body.scenario === "initial"
      ? ["failure", "recovered"]
      : ["previous", "failure", "recovered"];
    res.json({ ready: true });
  });
}
app.use("/api/aicc", createAiccRouter(storage));
app.use("/api", (req, res) => {
  res.status(501).json({ error: `Unsupported browser fixture API: ${req.method} ${req.path}` });
});
app.get("/__e2e/health", (_req, res) => res.json({ ready: true }));
app.use(((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: String(error) });
}) satisfies ErrorRequestHandler);
const vite = await createServer({
  ...viteConfig,
  configFile: false,
  server: { middlewareMode: true, hmr: false, allowedHosts: true },
  appType: "spa",
});
app.use(vite.middlewares);
const server = app.listen(5100, "127.0.0.1", () => {
  console.log("Isolated mobile browser fixture ready on 5100");
});
async function close() {
  await vite.close();
  server.close(() => process.exit(0));
}
process.on("SIGTERM", close);
process.on("SIGINT", close);
