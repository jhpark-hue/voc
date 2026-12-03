import assert from "node:assert/strict";
import test from "node:test";
import * as bcrypt from "bcrypt";
import {
  isPackagedSeedBootstrapHash,
  LEGACY_BOOTSTRAP_PASSWORD,
  passwordForBootstrapHashRotation,
  resolveBootstrapPassword,
  shouldRotateLegacyHash,
} from "./bootstrap-credentials";

const valid = "a-secure-initial-password";

test("production rejects missing and short required credentials", () => {
  assert.throws(() => resolveBootstrapPassword("admin", {
    nodeEnv: "production", required: true, env: {},
  }), /INITIAL_ADMIN_PASSWORD/);
  assert.throws(() => resolveBootstrapPassword("department", {
    nodeEnv: "production", required: true,
    env: { INITIAL_DEPARTMENT_PASSWORD: "too-short" },
  }), /12 characters/);
});

test("valid production credentials are accepted", () => {
  assert.equal(resolveBootstrapPassword("admin", {
    nodeEnv: "production", required: true,
    env: { INITIAL_ADMIN_PASSWORD: valid },
  }), valid);
});

test("empty, template, and predictable credentials are rejected", () => {
  for (const value of ["", "replace_with_a_generated_password", "password123", "123456789012", "aaaaaaaaaaaa"]) {
    assert.throws(() => resolveBootstrapPassword("admin", {
      nodeEnv: "production", required: true,
      env: { INITIAL_ADMIN_PASSWORD: value },
    }), /password|placeholder|predictable|characters/i);
  }
});

test("development also requires configured bootstrap credentials", () => {
  assert.throws(() => resolveBootstrapPassword("admin", { required: true, env: {} }), /INITIAL_ADMIN_PASSWORD/);
});

test("legacy rotation only occurs for explicitly supplied corresponding variable", async () => {
  const legacyHash = await bcrypt.hash(LEGACY_BOOTSTRAP_PASSWORD, 4);
  assert.equal(shouldRotateLegacyHash("admin", legacyHash, {}), false);
  assert.equal(shouldRotateLegacyHash("admin", legacyHash, {
    INITIAL_ADMIN_PASSWORD: valid,
  }), true);
  assert.equal(shouldRotateLegacyHash("department", legacyHash, {
    INITIAL_ADMIN_PASSWORD: valid,
  }), false);
  const changedHash = await bcrypt.hash("already-changed", 4);
  assert.equal(shouldRotateLegacyHash("admin", changedHash, {
    INITIAL_ADMIN_PASSWORD: valid,
  }), false);
});

test("every packaged seed account is forced to configured bootstrap credentials", () => {
  const snapshot = {
    bootstrapCredentialVersion: 0,
    users: [
      { id: "test-admin", role: "admin", password: bcrypt.hashSync("retired-fixture-admin", 4) },
      { id: "test-department", role: "department", password: bcrypt.hashSync("retired-fixture-department", 4) },
    ],
  };
  assert.equal(snapshot.bootstrapCredentialVersion, 0);
  const env = {
    NODE_ENV: "production",
    INITIAL_ADMIN_PASSWORD: "secure-admin-bootstrap-value",
    INITIAL_DEPARTMENT_PASSWORD: "secure-department-bootstrap-value",
  };
  const bootstrapUsers = snapshot.users.filter(({ role }) =>
    role === "admin" || role === "department");
  assert.ok(bootstrapUsers.length > 1);
  for (const user of bootstrapUsers) {
    const role = user.role === "admin" ? "admin" : "department";
    const password = passwordForBootstrapHashRotation(role, user.password, {
      force: true,
      nodeEnv: "production",
      env,
    });
    assert.equal(password, role === "admin"
      ? env.INITIAL_ADMIN_PASSWORD
      : env.INITIAL_DEPARTMENT_PASSWORD);
    assert.equal(bcrypt.compareSync(password!, user.password), false);
  }
});

test("markerless upgrades rotate unchanged packaged hashes but preserve changed passwords", async () => {
  const snapshot = {
    bootstrapCredentialVersion: 0,
    users: [
      { id: "test-admin", role: "admin", password: bcrypt.hashSync("retired-fixture-admin", 4) },
      { id: "test-department", role: "department", password: bcrypt.hashSync("retired-fixture-department", 4) },
    ],
  };
  const seededDepartment = snapshot.users.find(({ role }) => role === "department");
  assert.ok(seededDepartment);
  assert.equal(
    isPackagedSeedBootstrapHash(seededDepartment!, snapshot.users),
    true,
  );
  const changedDepartment = {
    ...seededDepartment!,
    password: await bcrypt.hash("user-changed-password", 4),
  };
  assert.equal(
    isPackagedSeedBootstrapHash(changedDepartment, snapshot.users),
    false,
  );
});