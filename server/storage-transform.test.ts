import assert from "node:assert/strict";
import test from "node:test";
import { CURRENT_PII_ENCRYPTION_VERSION, encryptSnapshotPii, restoreSnapshotPii } from "./storage-transform";
import { encryptJson, encryptPii, FatalCryptoError } from "./pii-crypto";

const key = Buffer.alloc(32, 7).toString("base64");
const fixture = () => ({
  schemaVersion: 1,
  users: [{ id: "u1", username: "Alice" }],
  petitions: [{ id: "p1", name: "Alice", contact: "010", title: "T", content: "C" }],
  responses: [{ id: "r1", content: "reply", aiAnalysis: { pii: "x" }, collaborativeResponses: [{ content: "x" }] }],
});

test.beforeEach(() => { process.env.PII_ENCRYPTION_KEY = key; });

test("manifest encrypts fields and restores JSON types", () => {
  const encrypted = encryptSnapshotPii(fixture());
  assert.equal(encrypted.piiEncryptionVersion, CURRENT_PII_ENCRYPTION_VERSION);
  assert.equal(JSON.stringify(encrypted).includes("Alice"), false);
  const restored = restoreSnapshotPii(encrypted);
  assert.deepEqual(restored.snapshot, { ...fixture(), piiEncryptionVersion: CURRENT_PII_ENCRYPTION_VERSION });
});

test("prefix-like legacy plaintext is not inferred as ciphertext", () => {
  const old = fixture();
  old.petitions[0].name = "enc:v1:not-ciphertext";
  const restored = restoreSnapshotPii(old);
  assert.equal(restored.legacy, true);
  assert.equal(restored.snapshot.petitions[0].name, old.petitions[0].name);
});

test("nullable transitional fields and mixed state are handled safely", () => {
  const old = fixture() as any;
  old.petitions[0].contact = null;
  for (const field of ["name", "title", "content"]) {
    old.petitions[0][field] = encryptPii(old.petitions[0][field], `petition:p1:${field}`);
  }
  old.responses[0].content = encryptPii(old.responses[0].content, "response:r1:content");
  const encrypted = old;
  const transitional = JSON.parse(JSON.stringify(encrypted));
  assert.equal(restoreSnapshotPii(encrypted).legacy, true);
  transitional.petitions[0].name = "plaintext";
  assert.throws(() => restoreSnapshotPii(transitional), FatalCryptoError);
});

test("markerless V0 ignores later plaintext fields and migrates through v2", () => {
  const original: any = fixture();
  original.chatMessages = [{ id: "m1", senderName: "Agent", content: "hello", voiceData: null, aiMetadata: { note: "private" } }];
  original.callRecords = [{
    id: "c1", customerName: "Caller", customerPhone: "555", recordingUrl: null,
    transcript: "words", summary: null,
  }];
  const v0 = JSON.parse(JSON.stringify(original));
  for (const field of ["name", "contact", "title", "content"]) {
    v0.petitions[0][field] = encryptPii(v0.petitions[0][field], `petition:p1:${field}`);
  }
  v0.responses[0].content = encryptPii(v0.responses[0].content, "response:r1:content");
  for (const field of ["customerName", "customerPhone", "transcript"]) {
    v0.callRecords[0][field] = encryptPii(v0.callRecords[0][field], `call-record:c1:${field}`);
  }
  const restored = restoreSnapshotPii(v0);
  assert.equal(restored.migrationRequired, true);
  assert.deepEqual(restored.snapshot, original);
  const v2 = encryptSnapshotPii(restored.snapshot);
  const roundtrip = restoreSnapshotPii(v2).snapshot as any;
  assert.equal(roundtrip.users[0].username, original.users[0].username);
  assert.deepEqual(roundtrip.chatMessages[0].aiMetadata, original.chatMessages[0].aiMetadata);
  assert.equal(roundtrip.callRecords[0].recordingUrl, null);
});

test("unknown versions and tampering fail closed", () => {
  const encrypted = encryptSnapshotPii(fixture()) as any;
  encrypted.piiEncryptionVersion = 9;
  assert.throws(() => restoreSnapshotPii(encrypted), FatalCryptoError);
  const valid = encryptSnapshotPii(fixture()) as any;
  valid.piiEncryptionVersion = CURRENT_PII_ENCRYPTION_VERSION;
  valid.petitions[0].name = valid.petitions[0].name.slice(0, -1) + "x";
  assert.throws(() => restoreSnapshotPii(valid), FatalCryptoError);
});

test("v1 partial manifest restores then migrates newly protected plaintext to v2", () => {
  const v1: any = fixture();
  v1.piiEncryptionVersion = 1;
  v1.users[0].username = encryptPii(v1.users[0].username, "users:u1:username");
  for (const field of ["name", "contact", "title", "content"]) {
    v1.petitions[0][field] = encryptPii(v1.petitions[0][field], `petitions:p1:${field}`);
  }
  v1.responses[0].content = encryptPii(v1.responses[0].content, "responses:r1:content");
  v1.responses[0].collaborativeResponses = encryptJson(v1.responses[0].collaborativeResponses, "responses:r1:collaborativeResponses");
  const restored = restoreSnapshotPii(v1);
  assert.equal(restored.migrationRequired, true);
  assert.deepEqual(restored.snapshot.responses[0].aiAnalysis, { pii: "x" });
  const v2 = encryptSnapshotPii(restored.snapshot);
  assert.equal(v2.piiEncryptionVersion, CURRENT_PII_ENCRYPTION_VERSION);
  assert.deepEqual(restoreSnapshotPii(v2).snapshot.responses[0].aiAnalysis, { pii: "x" });
});