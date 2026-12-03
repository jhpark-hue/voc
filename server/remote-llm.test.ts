import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertNoInlineSecrets, generateRemote, generateWithRegisteredLLM, isPublicAddress,
  publicModel, remoteConfigSchema, RemoteLLMUnavailableError, validateExternalUrl,
  validateRemoteModel,
} from "./remote-llm";
import type { LanguageModel } from "../shared/schema";

const model = (id: string, priority = "primary", active = "true"): LanguageModel => ({
  id, name: id, type: "generation", modelPath: id, priority, isActive: active, order: "0",
  config: { provider: "openai-compatible", baseUrl: "https://api.example.com/v1", apiKeyEnv: "TEST_LLM_API_KEY" },
  description: null, createdAt: new Date(), updatedAt: new Date(),
});

test("blocks private, reserved, loopback, metadata and IPv6 destinations", () => {
  for (const address of ["127.0.0.1", "192.0.2.10", "192.0.2.10", "192.0.2.10",
    "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "224.0.0.1"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress("8.8.8.8"), true);
});

test("requires HTTPS without credentials, redirects, query credentials or custom ports", () => {
  for (const url of ["http://api.example.com/v1", "https://user:pass@api.example.com/v1",
    "https://127.0.0.1/v1", "https://localhost/v1", "https://api.example.com:8443/v1",
    "https://api.example.com/v1?api_key=demo", "https://api.example.com/#demo"]) {
    assert.throws(() => validateExternalUrl(url));
  }
  assert.doesNotThrow(() => validateExternalUrl("https://api.example.com/custom/v1"));
});

test("accepts Replit provider without external credentials; rejects inline keys and invalid secret references", () => {
  assert.deepEqual(remoteConfigSchema.parse({ provider: "replit" }), { provider: "replit" });
  assert.throws(() => assertNoInlineSecrets({ nested: { apiKey: "test-placeholder-not-a-real-key" } }));
  assert.throws(() => remoteConfigSchema.parse({ ...model("m").config, apiKeyEnv: "SESSION_SECRET" }));
  assert.throws(() => validateRemoteModel({ type: "embedding", modelPath: "m", config: { provider: "replit" } }));
  assert.throws(() => validateRemoteModel({ type: "generation", modelPath: " ", config: { provider: "replit" } }));
});

test("redacts legacy credentials recursively but retains environment variable names", () => {
  const redacted = publicModel({ ...model("m"), config: {
    apiKey: "test-placeholder", nested: { token: "test-placeholder" }, apiKeyEnv: "TEST_LLM_API_KEY",
  } });
  assert.equal(redacted.config?.apiKey, "[REDACTED]");
  assert.equal(redacted.config?.nested.token, "[REDACTED]");
  assert.equal(redacted.config?.apiKeyEnv, "TEST_LLM_API_KEY");
});

test("external invocation uses configured model and server secret; refuses missing credentials and malformed response", async () => {
  const old = process.env.TEST_LLM_API_KEY;
  delete process.env.TEST_LLM_API_KEY;
  try {
    await assert.rejects(generateRemote(model("custom-model"), "hello"), /Secrets/);
    process.env.TEST_LLM_API_KEY = "test-placeholder-not-a-real-key";
    const result = await generateRemote(model("custom-model"), "hello", 99999, async (url, key, body: any, managed) => {
      assert.equal(url.href, "https://api.example.com/v1/chat/completions");
      assert.equal(key, "test-placeholder-not-a-real-key");
      assert.equal(managed, false);
      assert.equal(body.model, "custom-model");
      assert.equal(body.messages[0].content, "hello");
      assert.equal(body.max_completion_tokens, 4096);
      return { choices: [{ message: { content: "connected" } }] };
    });
    assert.equal(result, "connected");
    await assert.rejects(generateRemote(model("m"), "hello", 16, async () => ({ choices: [] })), /빈 응답/);
  } finally {
    if (old === undefined) delete process.env.TEST_LLM_API_KEY;
    else process.env.TEST_LLM_API_KEY = old;
  }
});

test("managed invocation uses runtime configuration, not an external form URL", async () => {
  const oldBase = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  const oldKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  try {
    process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = "https://managed.example.com/v1";
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "test-placeholder-not-a-real-key";
    await generateRemote({ modelPath: "managed-model", config: { provider: "replit" } }, "hello", 16,
      async (url, _key, body: any, managed) => {
        assert.equal(url.hostname, "managed.example.com");
        assert.equal(body.model, "managed-model");
        assert.equal(managed, true);
        return { choices: [{ message: { content: "OK" } }] };
      });
  } finally {
    if (oldBase === undefined) delete process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    else process.env.AI_INTEGRATIONS_OPENAI_BASE_URL = oldBase;
    if (oldKey === undefined) delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    else process.env.AI_INTEGRATIONS_OPENAI_API_KEY = oldKey;
  }
});

test("honors active flags, priority and fallback; explicit error when all configured providers fail", async () => {
  const calls: string[] = [];
  const managedDisabled = { ...model("managed", "primary", "false"), config: { provider: "replit" } };
  const getModels = async () => [model("fallback", "fallback"), model("off", "primary", "false"),
    model("primary"), managedDisabled];
  const response = await generateWithRegisteredLLM("hello", 30, { getModels, generate: async m => {
    calls.push(m.modelPath);
    if (m.modelPath === "primary") throw new Error("provider failure");
    return "fallback result";
  } });
  assert.equal(response, "fallback result");
  assert.deepEqual(calls, ["primary", "fallback"]);
  await assert.rejects(generateWithRegisteredLLM("hello", 30, {
    getModels, generate: async () => { throw new Error("provider failure"); },
  }), RemoteLLMUnavailableError);
  assert.equal(await generateWithRegisteredLLM("hello", 30, {
    getModels: async () => [managedDisabled], generate: async () => { throw new Error("must not call"); },
  }), null);
});
