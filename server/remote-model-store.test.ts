import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { listRemoteModels, saveRemoteModel, deleteRemoteModel } from "./remote-model-store";
import type { LanguageModel } from "../shared/schema";

test("remote model survives independent database reads, activation changes and deletion", {
  skip: process.env.REMOTE_LLM_STORAGE_ENABLED !== "true",
}, async () => {
  const { closeDatabaseConnection } = await import("./db");
  const id = randomUUID();
  const fixture: LanguageModel = {
    id, name: "LLM persistence test (temporary)", type: "generation", modelPath: "test-model",
    priority: "primary", isActive: "true", order: "0", description: null,
    config: { provider: "replit" }, createdAt: new Date(), updatedAt: new Date(),
  };
  try {
    await saveRemoteModel(fixture);
    const read = (await listRemoteModels()).find(m => m.id === id);
    assert.equal(read?.modelPath, "test-model");
    assert.deepEqual(read?.config, { provider: "replit" });
    await saveRemoteModel({ ...fixture, isActive: "false", priority: "fallback", updatedAt: new Date() });
    const reread = (await listRemoteModels()).find(m => m.id === id);
    assert.equal(reread?.isActive, "false");
    assert.equal(reread?.priority, "fallback");
    assert.equal(await deleteRemoteModel(id), true);
    assert.equal((await listRemoteModels()).some(m => m.id === id), false);
    assert.equal(await deleteRemoteModel(id), false);
  } finally {
    await deleteRemoteModel(id);
    await closeDatabaseConnection();
  }
});
