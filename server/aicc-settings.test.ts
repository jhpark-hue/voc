import assert from "node:assert/strict";
import test from "node:test";
import type { AiccSetting } from "@shared/schema";
import {
  canonicalizeAiccSettings,
  ensureRequiredAiccSettings,
  REQUIRED_AICC_SETTINGS,
} from "./aicc-settings";

function setting(
  id: string,
  featureName: string,
  isEnabled: string,
  updatedAt: string,
  createdAt = "2026-01-01T00:00:00.000Z",
): AiccSetting {
  return {
    id,
    featureName,
    isEnabled,
    config: null,
    description: null,
    createdAt: new Date(createdAt),
    updatedAt: new Date(updatedAt),
  };
}

test("keeps one AICC setting per feature and uses the latest update", () => {
  const result = canonicalizeAiccSettings([
    setting("old-stt", "stt", "false", "2026-01-01T00:00:00.000Z"),
    setting("tts", "tts", "true", "2026-01-02T00:00:00.000Z"),
    setting("new-stt", "stt", "true", "2026-01-03T00:00:00.000Z"),
  ]);

  assert.equal(result.removedCount, 1);
  assert.equal(result.settings.length, 2);
  assert.equal(result.settings.find((item) => item.featureName === "stt")?.isEnabled, "true");
  assert.equal(new Set(result.settings.map((item) => item.featureName)).size, result.settings.length);
});

test("resolves equal timestamps deterministically regardless of input order", () => {
  const first = setting("a", "offline_mode", "false", "2026-01-01T00:00:00.000Z");
  const second = setting("b", "offline_mode", "true", "2026-01-01T00:00:00.000Z");

  assert.equal(canonicalizeAiccSettings([first, second]).settings[0].id, "b");
  assert.equal(canonicalizeAiccSettings([second, first]).settings[0].id, "b");
});

test("storage initialization and settings repair use the same required defaults", async () => {
  const { MemStorage } = await import("./mem-storage");
  const storage = Object.create(MemStorage.prototype) as MemStorage & {
    aiccSettings: Map<string, AiccSetting>;
    saveSnapshot: () => void;
  };

  const original = setting("original-id", "stt", "false", "2026-01-02T00:00:00.000Z");
  storage.aiccSettings = new Map();
  storage.initializeDefaultAiccSettings();

  const initialized = Array.from(storage.aiccSettings.values()).map(
    ({ featureName, isEnabled, description }) => ({ featureName, isEnabled, description }),
  );
  const repaired: typeof initialized = [];

  await ensureRequiredAiccSettings([], async (required) => {
    repaired.push({ ...required });
    return setting(
      `repaired-${required.featureName}`,
      required.featureName,
      required.isEnabled,
      "2026-01-01T00:00:00.000Z",
    );
  });

  assert.deepEqual(initialized, REQUIRED_AICC_SETTINGS);
  assert.deepEqual(repaired, REQUIRED_AICC_SETTINGS);
});

test("concurrent duplicate creates reject one request and keep one storage record", async () => {
  const { MemStorage } = await import("./mem-storage");
  const storage = Object.create(MemStorage.prototype) as MemStorage & {
    aiccSettings: Map<string, AiccSetting>;
    saveSnapshot: () => void;
  };
  storage.aiccSettings = new Map();
  storage.saveSnapshot = () => undefined;

  const results = await Promise.allSettled([
    storage.createAiccSetting({ featureName: "stt", isEnabled: "false" }),
    storage.createAiccSetting({ featureName: "stt", isEnabled: "true" }),
  ]);

  const settings = await storage.getAllAiccSettings();
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal(settings.length, 1);
  assert.equal(settings[0].featureName, "stt");
});

test("concurrent conflicting renames cannot create duplicate feature names", async () => {
  const { MemStorage } = await import("./mem-storage");
  const storage = Object.create(MemStorage.prototype) as MemStorage & {
    aiccSettings: Map<string, AiccSetting>;
    saveSnapshot: () => void;
  };
  storage.aiccSettings = new Map([
    ["one", setting("one", "stt", "false", "2026-01-01T00:00:00.000Z")],
    ["two", setting("two", "tts", "true", "2026-01-01T00:00:00.000Z")],
  ]);
  storage.saveSnapshot = () => undefined;

  const results = await Promise.allSettled([
    storage.updateAiccSetting("one", { featureName: "offline_mode" }),
    storage.updateAiccSetting("two", { featureName: "offline_mode" }),
  ]);
  const settings = await storage.getAllAiccSettings();

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal(settings.filter((item) => item.featureName === "offline_mode").length, 1);
  assert.equal(new Set(settings.map((item) => item.featureName)).size, settings.length);
});

test("storage updates cannot replace system-managed setting fields", async () => {
  const { MemStorage } = await import("./mem-storage");
  const storage = Object.create(MemStorage.prototype) as MemStorage & {
    aiccSettings: Map<string, AiccSetting>;
    saveSnapshot: () => void;
  };
  const original = setting("original-id", "stt", "false", "2026-01-02T00:00:00.000Z");
  storage.aiccSettings = new Map([[original.id, original]]);
  storage.saveSnapshot = () => undefined;

  const updated = await storage.updateAiccSetting(original.id, {
    description: "updated",
    id: "replacement-id",
    createdAt: new Date("2030-01-01T00:00:00.000Z"),
    updatedAt: new Date("2030-01-01T00:00:00.000Z"),
  } as never);

  assert.equal(updated?.id, original.id);
  assert.equal(updated?.createdAt, original.createdAt);
  assert.equal(updated?.description, "updated");
  assert.notEqual(updated?.updatedAt.toISOString(), "2030-01-01T00:00:00.000Z");
});

test("storage rejects invalid feature names and enabled values", async () => {
  const { MemStorage } = await import("./mem-storage");
  const storage = Object.create(MemStorage.prototype) as MemStorage & {
    aiccSettings: Map<string, AiccSetting>;
    saveSnapshot: () => void;
  };
  storage.aiccSettings = new Map([
    ["one", setting("one", "stt", "false", "2026-01-01T00:00:00.000Z")],
  ]);
  storage.saveSnapshot = () => undefined;

  await assert.rejects(
    storage.createAiccSetting({ featureName: "unknown" as "stt", isEnabled: "true" }),
  );
  await assert.rejects(
    storage.createAiccSetting({ featureName: "tts", isEnabled: "yes" as "true" }),
  );
  await assert.rejects(
    storage.updateAiccSetting("one", { isEnabled: "yes" } as never),
  );
  await assert.rejects(
    storage.updateAiccSetting("one", { featureName: "unknown" } as never),
  );
  assert.deepEqual(await storage.getAllAiccSettings(), [
    setting("one", "stt", "false", "2026-01-01T00:00:00.000Z"),
  ]);
});
