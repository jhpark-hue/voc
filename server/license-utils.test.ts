import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { generateLicenseKey, validateLicenseKey } from "./license-utils";
import type { LicensePayload } from "@shared/schema";

const payload: LicensePayload = {
  organizationName: "Test organization",
  licenseType: "lite",
  issuedAt: "2025-01-01T00:00:00.000Z",
  expiresAt: "2099-01-01T00:00:00.000Z",
  features: ["basic"],
};

function withEnv(mode: string | undefined, secret: string | undefined, run: () => void) {
  const previousMode = process.env.NODE_ENV;
  const previousSecret = process.env.LICENSE_SECRET;
  try {
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
    if (secret === undefined) delete process.env.LICENSE_SECRET;
    else process.env.LICENSE_SECRET = secret;
    run();
  } finally {
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
    if (previousSecret === undefined) delete process.env.LICENSE_SECRET;
    else process.env.LICENSE_SECRET = previousSecret;
  }
}

test("production and unspecified environments reject unsafe signing configuration", () => {
  for (const mode of ["production", undefined, "staging"]) {
    for (const secret of [undefined, "", "   ", "short",
      "AI_RAR_DEFAULT_LICENSE_SECRET_CHANGE_IN_PRODUCTION_2025",
      "replace_with_a_long_license_secret_placeholder"]) {
      withEnv(mode, secret, () => {
        assert.throws(() => generateLicenseKey(payload), /서명 설정 오류/);
        const result = validateLicenseKey("anything");
        assert.equal(result.valid, false);
        assert.match(result.error!, /서명 설정 오류/);
        if (secret?.trim()) assert.ok(!result.error!.includes(secret));
      });
    }
  }
});

test("development defaults stay compatible but cannot migrate into production", () => {
  let legacy = "";
  withEnv("development", undefined, () => {
    legacy = generateLicenseKey(payload);
    assert.equal(validateLicenseKey(legacy).valid, true);
  });
  withEnv("test", undefined, () => assert.equal(validateLicenseKey(legacy).valid, true));
  withEnv("production", undefined, () => assert.equal(validateLicenseKey(legacy).valid, false));
  withEnv("production", randomBytes(32).toString("hex"), () => {
    assert.equal(validateLicenseKey(legacy).valid, false);
    assert.equal(validateLicenseKey(generateLicenseKey(payload)).valid, true);
  });
});

test("same-key licenses survive while rotated-key licenses require reissue", () => {
  const oldSecret = randomBytes(32).toString("hex");
  const newSecret = randomBytes(32).toString("hex");
  let oldLicense = "";
  withEnv("production", oldSecret, () => { oldLicense = generateLicenseKey(payload); });
  withEnv("production", oldSecret, () => assert.equal(validateLicenseKey(oldLicense).valid, true));
  withEnv("production", newSecret, () => {
    assert.equal(validateLicenseKey(oldLicense).valid, false);
    const result = validateLicenseKey(generateLicenseKey(payload));
    assert.equal(result.valid, true);
    assert.deepEqual(result.license, payload);
  });
});

test("malformed input and invalid signatures never expose supplied content", () => {
  withEnv("production", randomBytes(32).toString("hex"), () => {
    const sensitiveInput = "private-test-input";
    const malformed = `${Buffer.from(sensitiveInput).toString("base64url")}.signature`;
    const result = validateLicenseKey(malformed);
    assert.equal(result.valid, false);
    assert.ok(!result.error!.includes(sensitiveInput));
    assert.equal(validateLicenseKey(`${generateLicenseKey(payload)}tampered`).valid, false);
    assert.equal(validateLicenseKey(generateLicenseKey({
      ...payload, expiresAt: "2000-01-01T00:00:00.000Z",
    })).valid, false);
  });
});
