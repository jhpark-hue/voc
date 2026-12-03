import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("without database configuration or tables local model lookup and generation routing survive", () => {
  // Isolated process: never reads the developer's database or saved credentials.
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    import assert from "node:assert/strict";
    const { listRemoteModels, deleteRemoteModel, saveRemoteModel } =
      await import("./server/remote-model-store.ts");
    const { generateWithRegisteredLLM } = await import("./server/remote-llm.ts");
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { pathToFileURL } = await import("node:url");
    const { randomBytes } = await import("node:crypto");
    const originalCwd = process.cwd();
    const storageUrl = pathToFileURL(join(originalCwd, "server/storage.ts")).href;
    const isolatedDir = mkdtempSync(join(tmpdir(), "local-model-regression-"));
    process.on("exit", () => {
      process.chdir(originalCwd);
      rmSync(isolatedDir, { recursive: true, force: true });
    });
    process.chdir(isolatedDir);
    process.env.PII_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.INITIAL_ADMIN_PASSWORD = randomBytes(24).toString("hex");
    process.env.INITIAL_DEPARTMENT_PASSWORD = randomBytes(24).toString("hex");
    const { storage } = await import(storageUrl);
    const models = await storage.getAllLanguageModels();
    assert.ok(models.length > 0);
    assert.equal((await storage.getLanguageModel(models[0].id)).id, models[0].id);
    assert.equal(await generateWithRegisteredLLM("hello", 10), null);
    const local = { id: "local", type: "generation", config: {}, isActive: "true" };
    for (const setting of [undefined, "false", "invalid"]) {
      if (setting === undefined) delete process.env.REMOTE_LLM_STORAGE_ENABLED;
      else process.env.REMOTE_LLM_STORAGE_ENABLED = setting;
      assert.deepEqual(await listRemoteModels(), []);
      assert.equal(await deleteRemoteModel("local"), false);
      await assert.rejects(saveRemoteModel(local), /REMOTE_LLM_STORAGE_ENABLED/);
      assert.equal(await generateWithRegisteredLLM("hello", 10, {
        getModels: async () => [local, ...await listRemoteModels()],
        generate: async () => { throw new Error("must not call remote"); },
      }), null);
    }
    // Once opted in, configuration failures must not silently fall back.
    process.env.REMOTE_LLM_STORAGE_ENABLED = "true";
    await assert.rejects(listRemoteModels(), /DATABASE_URL is not set/);
  `], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH, NODE_ENV: "test" },
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr);
});
