import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, stat, symlink, link, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { auditUnlinkedPetitions, AuditInputError, runAudit } from "../audit-unlinked-petitions.mjs";

const now = "2026-01-01T00:00:00.000Z";
const before = "2025-01-01T00:00:00.000Z";
const petition = (id, createdAt = now) => ({ id, petitionNumber: `N-${id}`, receptionType: "온라인", createdAt, status: "received" });
const chat = (id, convertedPetitionId, petitionId = null, status = "converted_to_petition") =>
  ({ id, petitionId, status, metadata: { convertedPetitionId }, createdAt: before, updatedAt: before });
function fixture() {
  const input = {
    version: 1,
    provenance: {
      source: "synthetic", sourceSha256: "a".repeat(64), acquiredAt: now, snapshotAt: now,
      appVersion: "synthetic", approved: true, sameSnapshot: true, complete: true,
      metadataDecoded: true, snapshotReliable: true, expectedCounts: {},
    },
    range: { from: now, to: "2027-01-01T00:00:00.000Z" },
    petitions: ["P0", "P1", "P2", "P3", "P4", "P5", "P6"].map(id => petition(id)),
    chatSessions: [
      chat("S1", "P1", "P0"), chat("S2", "P1"), chat("S3", "P3"),
      chat("S4", null), chat("S5", "P9", "P8", "active"),
    ],
    callRecords: [
      { id: "R1", petitionId: "P6", convertedToPetition: "false" },
      { id: "R2", petitionId: "P6", convertedToPetition: "true" },
      { id: "R3", petitionId: "P7", convertedToPetition: "true" },
    ],
  };
  input.petitions.push(petition("OUT", before), petition("END", input.range.to));
  return recount(input);
}
function recount(input) {
  for (const key of ["petitions", "chatSessions", "callRecords"]) input.provenance.expectedCounts[key] = input[key].length;
  return input;
}

test("all reception types, historical references, retry uncertainty and overlapping anomalies", () => {
  const input = fixture();
  const original = structuredClone(input);
  const report = auditUnlinkedPetitions(input);
  assert.deepEqual(input, original);
  assert.deepEqual(report.counts, { conversion: 2, otherDirect: 2, unresolved: 3, notInvestigated: 2 });
  assert.deepEqual(report.reconciliation, {
    input: { petitions: 9, chatSessions: 5, callRecords: 3 }, investigated: 7, classified: 7, matches: true,
  });
  const rows = new Map(report.petitions.map(row => [row.id, row]));
  assert.equal(rows.get("P2").classification, "unresolved");
  assert.equal(rows.get("P3").classification, "conversion");
  assert.deepEqual(rows.get("P1").references.map(ref => ref.sourceId), ["S1", "S2"]);
  assert.deepEqual(rows.get("P6").references.map(ref => ref.sourceId), ["R1", "R2"]);
  assert.deepEqual(report.anomalyCounts, {
    missingTargets: 3, convertedWithoutId: 1, idWithoutConvertedStatus: 1,
    multipleConversionReferences: 1, differingChatReferences: 2,
  });
  assert.deepEqual(report.anomalies.missingTargets.map(ref => ref.kind), ["conversion", "general", "call"]);
  assert.equal(report.references.length, 9);
});

test("exact identifiers are neither trimmed nor case folded; reference kinds are not overwritten", () => {
  const input = fixture();
  input.chatSessions.push(chat(" S ", "p1", "P1 "), chat("S6", "P1", "P1"));
  const report = auditUnlinkedPetitions(recount(input));
  assert.ok(report.anomalies.missingTargets.some(ref => ref.targetId === "P1 "));
  assert.ok(report.anomalies.missingTargets.some(ref => ref.targetId === "p1"));
  assert.equal(report.petitions.find(row => row.id === "P1").references.length, 4);
});

const invalidCases = {
  "missing collection": x => { delete x.chatSessions; },
  "null collection": x => { x.callRecords = null; },
  "duplicate petition": x => { x.petitions.push(x.petitions[0]); recount(x); },
  "duplicate chat": x => { x.chatSessions.push(x.chatSessions[0]); recount(x); },
  "duplicate call": x => { x.callRecords.push(x.callRecords[0]); recount(x); },
  "numeric ID": x => { x.petitions[0].id = 1; },
  "whitespace ID": x => { x.petitions[0].id = "  "; },
  "numeric reference": x => { x.chatSessions[0].petitionId = 1; },
  "missing reference": x => { delete x.callRecords[0].petitionId; },
  "encrypted metadata": x => { x.chatSessions[0].metadata = "encrypted"; },
  "array metadata": x => { x.chatSessions[0].metadata = []; },
  "null metadata": x => { x.chatSessions[0].metadata = null; },
  "missing conversion declaration": x => { x.chatSessions[0].metadata = {}; },
  "object conversion": x => { x.chatSessions[0].metadata.convertedPetitionId = {}; },
  "extra private fields": x => { x.petitions[0].title = "not allowed"; },
  "unknown metadata": x => { x.chatSessions[0].metadata.customerName = "not allowed"; },
  "count mismatch": x => { x.provenance.expectedCounts.chatSessions++; },
  "incomplete export": x => { x.provenance.complete = false; },
  "unapproved": x => { x.provenance.approved = false; },
  "different snapshots": x => { x.provenance.sameSnapshot = false; },
  "decryption failure": x => { x.provenance.metadataDecoded = false; },
  "uncertain snapshot": x => { x.provenance.snapshotReliable = false; },
  "missing provenance": x => { delete x.provenance; },
  "invalid date": x => { x.petitions[0].createdAt = "2026-02-30T00:00:00.000Z"; },
  "date without timezone": x => { x.petitions[0].createdAt = "2026-01-01"; },
  "reversed range": x => { x.range.to = before; },
  "empty range": x => { x.range.to = x.range.from; },
};
for (const [name, mutate] of Object.entries(invalidCases)) {
  test(`fail closed: ${name}`, () => {
    const input = fixture();
    mutate(input);
    assert.throws(() => auditUnlinkedPetitions(input), AuditInputError);
  });
}

test("explicitly complete empty inputs reconcile without inventing counts", () => {
  const input = fixture();
  input.petitions = []; input.chatSessions = []; input.callRecords = [];
  const report = auditUnlinkedPetitions(recount(input));
  assert.equal(report.reconciliation.classified, 0);
  assert.equal(report.reconciliation.matches, true);
});

test("CLI is standalone, preserves source, creates restricted output, refuses aliases and malformed input", async () => {
  const dir = await mkdtemp(join(tmpdir(), "offline-audit-"));
  try {
    const inputPath = join(dir, "input.json");
    const outputPath = join(dir, "report.json");
    const source = JSON.stringify(fixture());
    await writeFile(inputPath, source);
    const result = spawnSync(process.execPath, [
      resolve("scripts/audit-unlinked-petitions.mjs"), "--input", inputPath, "--output", outputPath,
    ], { cwd: dir, env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(inputPath, "utf8"), source);
    assert.equal((await stat(outputPath)).mode & 0o777, 0o600);
    const report = JSON.parse(await readFile(outputPath, "utf8"));
    assert.match(report.inputSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual((await readdir(dir)).sort(), ["input.json", "report.json"]);
    await assert.rejects(runAudit(inputPath, inputPath), { code: "EEXIST" });
    await assert.rejects(runAudit(inputPath, outputPath), { code: "EEXIST" });
    for (const [name, create] of [["symlink", symlink], ["hardlink", link]]) {
      const alias = join(dir, name);
      await create(inputPath, alias);
      await assert.rejects(runAudit(inputPath, alias), { code: "EEXIST" });
    }
    assert.equal(await readFile(inputPath, "utf8"), source);
    await writeFile(inputPath, "{broken");
    await assert.rejects(runAudit(inputPath, join(dir, "bad-report")), AuditInputError);
    await assert.rejects(stat(join(dir, "bad-report")), { code: "ENOENT" });
    const invalid = fixture(); invalid.provenance.complete = false;
    await writeFile(inputPath, JSON.stringify(invalid));
    await assert.rejects(runAudit(inputPath, join(dir, "incomplete-report")), AuditInputError);
    await assert.rejects(stat(join(dir, "incomplete-report")), { code: "ENOENT" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
