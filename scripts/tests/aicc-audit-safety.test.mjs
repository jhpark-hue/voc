import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { inspectAuditInput } from "../lib/aicc-audit-safety.mjs";

const markers = [
  "SYNTHETIC_NAME_가상사람", "SYNTHETIC_CONTACT_000-0000-0000",
  "SYNTHETIC_BODY_비공개내용", "sk-test-SYNTHETIC-KEY-NOT-A-REAL-SECRET",
];
const ciphertext = "enc:v1:U1lOVEhFVElD.SYNTHETIC_TAG.SYNTHETIC_CIPHER";
function fixture() {
  return {
    petitions: [{
      id: "P1", petitionNumber: "TEST-1", receptionType: "콜센터",
      createdAt: "2026-01-01T00:00:00Z", status: "received",
      name: markers[0], contact: markers[1], title: markers[2], content: markers[2],
    }],
    chatSessions: [{
      id: "S1", petitionId: null, status: "converted_to_petition",
      createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:01:00Z",
      userName: markers[0],
      metadata: { convertedPetitionId: "P1", contact: markers[1], nested: markers },
    }],
    callRecords: [{
      id: "R1", petitionId: "P1", convertedToPetition: true,
      customerName: markers[0], customerPhone: markers[1], transcript: markers[2],
      summary: markers[2], metadata: { apiKey: markers[3] },
    }],
    chatMessages: [{ senderName: markers[0], content: markers[2] }],
    callCenterIntegrations: [{ apiKey: markers[3], apiSecret: markers[3] }],
  };
}
function run(request, raw = false) {
  const child = spawnSync(process.execPath, [
    new URL("./fixtures/aicc-audit-safety-runner.mjs", import.meta.url).pathname,
  ], {
    input: raw ? request : JSON.stringify(request), encoding: "utf8", timeout: 5000,
    // Never inherit real keys or other application secrets into the child.
    env: { NODE_ENV: "test" },
  });
  assert.ifError(child.error);
  assert.equal(child.signal, null);
  for (const marker of [...markers, ciphertext]) {
    assert.equal((child.stdout + child.stderr).includes(marker), false, "sensitive marker leaked");
  }
  return child;
}
function rejected(request, raw = false) {
  const child = run(request, raw);
  assert.equal(child.status, 1);
  assert.equal(child.stdout, "", "invalid input must not produce even a partial report");
  assert.equal(child.stderr, "AUDIT_INPUT_UNINSPECTABLE\n");
}

test("report contains exactly the documented minimum fields, without modifying input", () => {
  const snapshot = fixture();
  const before = structuredClone(snapshot);
  const result = inspectAuditInput(snapshot);
  assert.equal(result.status, "ready");
  assert.deepEqual(snapshot, before);
  const expected = {
    petitions: [{ id: "P1", petitionNumber: "TEST-1", receptionType: "콜센터",
      createdAt: "2026-01-01T00:00:00Z", status: "received" }],
    chatSessions: [{ id: "S1", petitionId: null, status: "converted_to_petition",
      createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:01:00Z",
      metadata: { convertedPetitionId: "P1" } }],
    callRecords: [{ id: "R1", petitionId: "P1", convertedToPetition: true }],
  };
  assert.deepEqual(result.report, expected);
  const child = run({ snapshot });
  assert.equal(child.status, 0);
  assert.equal(child.stderr, "");
  assert.deepEqual(JSON.parse(child.stdout), expected);
});

for (const group of ["petitions", "chatSessions", "callRecords"]) {
  for (const invalid of [undefined, null, {}, markers[2]]) {
    test(`${group}: missing or non-array input stops all output (${typeof invalid})`, () => {
      rejected({ snapshot: { ...fixture(), [group]: invalid } });
    });
  }
  test(`${group}: duplicate and invalid IDs stop all output`, () => {
    const snapshot = fixture();
    snapshot[group].push(structuredClone(snapshot[group][0]));
    rejected({ snapshot });
    for (const badId of [null, 1, {}, [], ""]) {
      const input = fixture();
      input[group][0].id = badId;
      rejected({ snapshot: input });
    }
  });
}

test("encrypted metadata requires successful object decryption; no fallback to no-reference", () => {
  for (const version of [undefined, 1, 2]) {
    const snapshot = fixture();
    snapshot.piiEncryptionVersion = version;
    snapshot.chatSessions[0].metadata = ciphertext;
    rejected({ snapshot });
    rejected({ snapshot, decrypt: "throw", errorMarker: markers.join(" ") });
    for (const decrypted of [null, undefined, [], 42, ciphertext, '{"convertedPetitionId":"P1"}']) {
      rejected({ snapshot, decrypt: "return", decrypted });
    }
    const child = run({ snapshot, decrypt: "return",
      decrypted: { convertedPetitionId: "P1", private: markers } });
    assert.equal(child.status, 0);
    assert.equal(child.stderr, "");
    assert.deepEqual(JSON.parse(child.stdout).chatSessions[0].metadata, { convertedPetitionId: "P1" });
  }
});

test("bad metadata, reference types and late invalid rows cannot emit a partial report", () => {
  for (const metadata of [[], 1, true, "{}", "enc:v1:broken", { convertedPetitionId: 1 },
    { convertedPetitionId: { private: markers } }]) {
    const snapshot = fixture();
    snapshot.chatSessions.push({ id: "S2", metadata });
    rejected({ snapshot });
  }
  for (const group of ["chatSessions", "callRecords"]) {
    const snapshot = fixture();
    snapshot[group][0].petitionId = { private: markers };
    rejected({ snapshot });
  }
  const snapshot = fixture();
  snapshot.petitions[0].status = { private: markers };
  rejected({ snapshot });
});

test("unsupported versions, versioned plaintext and malformed JSON fail without error details", () => {
  for (const version of [0, 3, "2", markers[3]]) {
    rejected({ snapshot: { ...fixture(), piiEncryptionVersion: version } });
  }
  rejected({ snapshot: { ...fixture(), piiEncryptionVersion: 2 } });
  rejected(`{"broken":${markers.join(" ")}`, true);
});

test("exact IDs and genuinely empty metadata/arrays remain valid without inventing references", () => {
  const snapshot = fixture();
  snapshot.chatSessions[0].metadata = { convertedPetitionId: " p1 " };
  assert.equal(inspectAuditInput(snapshot).report.chatSessions[0].metadata.convertedPetitionId, " p1 ");
  for (const metadata of [undefined, null, {}]) {
    snapshot.chatSessions[0].metadata = metadata;
    assert.equal(inspectAuditInput(snapshot).status, "ready");
  }
  assert.deepEqual(inspectAuditInput({ petitions: [], chatSessions: [], callRecords: [] }),
    { status: "ready", report: { petitions: [], chatSessions: [], callRecords: [] } });
});
