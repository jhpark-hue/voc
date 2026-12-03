import * as bcrypt from "bcrypt";

export const MIN_BOOTSTRAP_PASSWORD_LENGTH = 12;
export const LEGACY_BOOTSTRAP_PASSWORD = "1234";
const REJECTED_PASSWORDS = new Set([
  "password", "password123", "changeme", "change-me", "admin", "administrator",
  "department", "initialpassword", "replace_me", "replace-with-a-generated-password",
]);

export type BootstrapRole = "admin" | "department";

function envName(role: BootstrapRole): "INITIAL_ADMIN_PASSWORD" | "INITIAL_DEPARTMENT_PASSWORD" {
  return role === "admin" ? "INITIAL_ADMIN_PASSWORD" : "INITIAL_DEPARTMENT_PASSWORD";
}

/**
 * Resolve a bootstrap password without ever logging or returning a password value
 * from an error. Existing installations may continue using legacy hashes until
 * an operator explicitly supplies the corresponding rotation variable.
 */
export function resolveBootstrapPassword(
  role: BootstrapRole,
  options: { nodeEnv?: string; required?: boolean; env?: NodeJS.ProcessEnv } = {},
): string | undefined {
  const env = options.env ?? process.env;
  const name = envName(role);
  const supplied = env[name];
  if (supplied !== undefined && supplied.trim() !== supplied) {
    throw new Error(`${name} must not contain leading or trailing whitespace`);
  }
  if (supplied !== undefined) {
    const normalized = supplied.toLowerCase().replace(/[\s_-]+/g, "");
    if (supplied.length < MIN_BOOTSTRAP_PASSWORD_LENGTH) {
      throw new Error(`${name} must be at least ${MIN_BOOTSTRAP_PASSWORD_LENGTH} characters`);
    }
    if (REJECTED_PASSWORDS.has(supplied.toLowerCase()) ||
        normalized.includes("replace") || normalized.includes("example") ||
        normalized.includes("your") || normalized.includes("changeme") ||
        /^(.)\1+$/.test(supplied) || /^(0123456789|1234567890|qwerty)/i.test(supplied)) {
      throw new Error(`${name} must not use a placeholder or predictable password`);
    }
    return supplied;
  }
  if (!options.required) return undefined;
  throw new Error(`${name} is required when the ${role} bootstrap account must be created`);
}

export function isLegacyBootstrapHash(hash: string): boolean {
  try {
    return bcrypt.compareSync(LEGACY_BOOTSTRAP_PASSWORD, hash);
  } catch {
    return false;
  }
}

export function shouldRotateLegacyHash(
  role: BootstrapRole,
  hash: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const configured = env[envName(role)];
  return configured !== undefined &&
    resolveBootstrapPassword(role, { env, required: false }) !== undefined &&
    isLegacyBootstrapHash(hash);
}

export function bootstrapPasswordForHashRotation(
  role: BootstrapRole,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  return resolveBootstrapPassword(role, { env, required: false });
}

export function passwordForBootstrapHashRotation(
  role: BootstrapRole,
  hash: string,
  options: {
    force?: boolean;
    nodeEnv?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): string | undefined {
  const env = options.env ?? process.env;
  if (options.force) {
    return resolveBootstrapPassword(role, {
      env,
      nodeEnv: options.nodeEnv,
      required: true,
    });
  }
  if (!isLegacyBootstrapHash(hash)) return undefined;
  return bootstrapPasswordForHashRotation(role, env);
}

type BootstrapHashRecord = {
  id: string;
  role: string;
  password: string;
};

export function isPackagedSeedBootstrapHash(
  user: BootstrapHashRecord,
  seedUsers: BootstrapHashRecord[],
): boolean {
  if (user.role !== "admin" && user.role !== "department") return false;
  return seedUsers.some((seed) =>
    seed.id === user.id &&
    seed.role === user.role &&
    seed.password === user.password);
}