import * as crypto from "crypto";

const PREFIX = "enc:v1:";
const IV_BYTES = 12;
const KEY_BYTES = 32;

export class FatalCryptoError extends Error {
  readonly code = "PII_CRYPTO_FATAL";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FatalCryptoError";
  }
}

function keyFromEnvironment(): Buffer {
  const encoded = process.env.PII_ENCRYPTION_KEY;
  if (!encoded) throw new FatalCryptoError("PII_ENCRYPTION_KEY is required");
  let key: Buffer;
  try { key = Buffer.from(encoded, "base64"); } catch (error) {
    throw new FatalCryptoError("PII_ENCRYPTION_KEY must be base64", { cause: error });
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
    throw new FatalCryptoError("PII_ENCRYPTION_KEY must be valid base64");
  }
  if (key.length !== KEY_BYTES) {
    throw new FatalCryptoError("PII_ENCRYPTION_KEY must decode to exactly 32 bytes");
  }
  return key;
}

export function validatePiiEncryptionKey(): void {
  keyFromEnvironment();
}

export function isEncrypted(value: unknown): value is string {
  if (typeof value !== "string" || !value.startsWith(PREFIX)) return false;
  const parts = value.slice(PREFIX.length).split(".");
  if (parts.length !== 3) return false;
  try {
    const decoded = parts.map(part => Buffer.from(part, "base64"));
    const canonical = parts.every((part, index) => decoded[index].toString("base64") === part);
    return canonical && decoded[0].length === IV_BYTES && decoded[1].length === 16;
  } catch {
    return false;
  }
}

/** Encrypts one snapshot field. The field path is authenticated, not secret. */
export function encryptPii(value: string, fieldPath: string): string {
  const key = keyFromEnvironment();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(fieldPath, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + [iv, tag, ciphertext].map(part => part.toString("base64")).join(".");
}

export function decryptPii(value: string, fieldPath: string): string {
  const key = keyFromEnvironment();
  if (!isEncrypted(value)) throw new FatalCryptoError("Unencrypted protected snapshot field");
  const parts = value.slice(PREFIX.length).split(".");
  if (parts.length !== 3) throw new FatalCryptoError("Invalid encrypted snapshot value");
  try {
    const iv = Buffer.from(parts[0], "base64");
    const tag = Buffer.from(parts[1], "base64");
    const ciphertext = Buffer.from(parts[2], "base64");
    if (iv.length !== IV_BYTES || tag.length !== 16) throw new Error("Invalid ciphertext");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(fieldPath, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch (error) {
    throw new FatalCryptoError("Authenticated snapshot decryption failed", { cause: error });
  }
}

export function encryptJson(value: unknown, fieldPath: string): string {
  return encryptPii(JSON.stringify(value), fieldPath);
}

export function decryptJson(value: string, fieldPath: string): unknown {
  const plaintext = decryptPii(value, fieldPath);
  try {
    return JSON.parse(plaintext);
  } catch (error) {
    throw new FatalCryptoError("Encrypted JSON snapshot field is malformed", { cause: error });
  }
}