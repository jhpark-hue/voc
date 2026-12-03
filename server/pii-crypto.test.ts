import assert from "node:assert/strict";
import test from "node:test";
import {
  decryptPii,
  encryptPii,
  FatalCryptoError,
  isEncrypted,
  validatePiiEncryptionKey,
} from "./pii-crypto";

const ORIGINAL_KEY = process.env.PII_ENCRYPTION_KEY;
const KEY_A = Buffer.alloc(32, 0x11).toString("base64");
const KEY_B = Buffer.alloc(32, 0x22).toString("base64");

test.afterEach(() => {
  if (ORIGINAL_KEY === undefined) {
    delete process.env.PII_ENCRYPTION_KEY;
  } else {
    process.env.PII_ENCRYPTION_KEY = ORIGINAL_KEY;
  }
});

test("AES-256-GCM encrypts and decrypts PII with field-bound authentication", () => {
  process.env.PII_ENCRYPTION_KEY = KEY_A;
  const plaintext = "홍길동 / 010-1234-5678";
  const aad = "petition:petition-1:contact";
  const encrypted = encryptPii(plaintext, aad);

  assert.equal(isEncrypted(encrypted), true);
  assert.equal(encrypted.includes(plaintext), false);
  assert.equal(decryptPii(encrypted, aad), plaintext);
  assert.throws(() => decryptPii(encrypted, "petition:petition-2:contact"), FatalCryptoError);
});

test("random IVs produce different ciphertext for the same value", () => {
  process.env.PII_ENCRYPTION_KEY = KEY_A;
  const first = encryptPii("same-value", "petition:p1:name");
  const second = encryptPii("same-value", "petition:p1:name");

  assert.notEqual(first, second);
});

test("tampering and the wrong key fail closed", () => {
  process.env.PII_ENCRYPTION_KEY = KEY_A;
  const encrypted = encryptPii("sensitive", "petition:p1:content");
  const last = encrypted.at(-1);
  const tampered = encrypted.slice(0, -1) + (last === "A" ? "B" : "A");

  assert.throws(() => decryptPii(tampered, "petition:p1:content"), FatalCryptoError);

  process.env.PII_ENCRYPTION_KEY = KEY_B;
  assert.throws(() => decryptPii(encrypted, "petition:p1:content"), FatalCryptoError);
});

test("missing, malformed, and incorrectly sized keys are rejected", () => {
  delete process.env.PII_ENCRYPTION_KEY;
  assert.throws(() => validatePiiEncryptionKey(), FatalCryptoError);

  process.env.PII_ENCRYPTION_KEY = "not-base64";
  assert.throws(() => validatePiiEncryptionKey(), FatalCryptoError);

  process.env.PII_ENCRYPTION_KEY = Buffer.alloc(16).toString("base64");
  assert.throws(() => validatePiiEncryptionKey(), FatalCryptoError);
});