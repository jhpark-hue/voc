import { readFile, open } from "node:fs/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

// Deliberately standalone: no application, storage, decryption or network imports.
export class AuditInputError extends Error {}
const fail = (path) => { throw new AuditInputError(`Invalid audit input: ${path}`); };
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function fields(value, required, optional, path) {
  if (!object(value) || required.some(key => !Object.hasOwn(value, key)) ||
      Object.keys(value).some(key => ![...required, ...optional].includes(key))) fail(path);
}
function text(value, path) {
  if (typeof value !== "string" || value.trim().length === 0) fail(path);
}
function id(value, path, nullable = false) {
  if (nullable && (value === null || value === "")) return;
  text(value, path);
}
function date(value, path) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail(path);
}
const collections = ["petitions", "chatSessions", "callRecords"];

export function auditUnlinkedPetitions(input) {
  fields(input, ["version", "provenance", "range", ...collections], [], "root");
  if (input.version !== 1) fail("version");
  const p = input.provenance;
  fields(p, ["source", "sourceSha256", "acquiredAt", "snapshotAt", "appVersion",
    "approved", "sameSnapshot", "complete", "metadataDecoded", "snapshotReliable", "expectedCounts"], [], "provenance");
  for (const key of ["source", "appVersion"]) text(p[key], `provenance.${key}`);
  if (typeof p.sourceSha256 !== "string" || !/^[a-fA-F0-9]{64}$/.test(p.sourceSha256)) fail("provenance.sourceSha256");
  for (const key of ["acquiredAt", "snapshotAt"]) date(p[key], `provenance.${key}`);
  for (const key of ["approved", "sameSnapshot", "complete", "metadataDecoded", "snapshotReliable"]) {
    if (p[key] !== true) fail(`provenance.${key}`);
  }
  fields(p.expectedCounts, collections, [], "provenance.expectedCounts");
  fields(input.range, ["from", "to"], [], "range");
  for (const key of ["from", "to"]) date(input.range[key], `range.${key}`);
  if (input.range.from >= input.range.to) fail("range.order");
  for (const key of collections) {
    if (!Array.isArray(input[key])) fail(key);
    if (!Number.isSafeInteger(p.expectedCounts[key]) || p.expectedCounts[key] < 0 ||
        p.expectedCounts[key] !== input[key].length) fail(`provenance.expectedCounts.${key}`);
    const seen = new Set();
    input[key].forEach((row, i) => {
      const path = `${key}[${i}]`;
      const required = key === "petitions" ? ["id", "petitionNumber", "receptionType", "createdAt", "status"]
        : key === "chatSessions" ? ["id", "petitionId", "status", "metadata", "createdAt", "updatedAt"]
          : ["id", "petitionId", "convertedToPetition"];
      fields(row, required, [], path);
      id(row.id, `${path}.id`);
      if (seen.has(row.id)) fail(`${path}.duplicateId`);
      seen.add(row.id);
      if (key !== "petitions") id(row.petitionId, `${path}.petitionId`, true);
      if (key !== "callRecords") {
        date(row.createdAt, `${path}.createdAt`);
        text(row.status, `${path}.status`);
      }
      if (key === "petitions") {
        text(row.petitionNumber, `${path}.petitionNumber`);
        text(row.receptionType, `${path}.receptionType`);
      } else if (key === "chatSessions") {
        date(row.updatedAt, `${path}.updatedAt`);
        // Even an absent conversion must be explicitly represented by null/"".
        fields(row.metadata, ["convertedPetitionId"], [], `${path}.metadata`);
        id(row.metadata.convertedPetitionId, `${path}.metadata.convertedPetitionId`, true);
      } else if (!["true", "false"].includes(row.convertedToPetition)) fail(`${path}.convertedToPetition`);
    });
  }

  const petitionIds = new Set(input.petitions.map(row => row.id));
  const references = [];
  const byTarget = new Map();
  const anomalies = {
    missingTargets: [], convertedWithoutId: [], idWithoutConvertedStatus: [],
    multipleConversionReferences: [], differingChatReferences: [],
  };
  function reference(kind, sourceId, targetId, field) {
    if (targetId === null || targetId === "") return;
    const ref = { kind, sourceId, targetId, field, targetExists: petitionIds.has(targetId) };
    references.push(ref);
    if (!byTarget.has(targetId)) byTarget.set(targetId, []);
    byTarget.get(targetId).push(ref);
    if (!ref.targetExists) anomalies.missingTargets.push(ref);
  }
  for (const chat of input.chatSessions) {
    const conversion = chat.metadata.convertedPetitionId;
    reference("conversion", chat.id, conversion, "chatSessions.metadata.convertedPetitionId");
    reference("general", chat.id, chat.petitionId, "chatSessions.petitionId");
    if (chat.status === "converted_to_petition" && !conversion) anomalies.convertedWithoutId.push(chat.id);
    if (chat.status !== "converted_to_petition" && conversion) anomalies.idWithoutConvertedStatus.push(chat.id);
    if (conversion && chat.petitionId && conversion !== chat.petitionId) {
      anomalies.differingChatReferences.push({ chatId: chat.id, petitionId: chat.petitionId, convertedPetitionId: conversion });
    }
  }
  for (const call of input.callRecords) reference("call", call.id, call.petitionId, "callRecords.petitionId");
  for (const [targetId, refs] of byTarget) {
    const conversions = refs.filter(ref => ref.kind === "conversion");
    if (conversions.length > 1) anomalies.multipleConversionReferences.push({ targetId, references: conversions });
  }
  const counts = { conversion: 0, otherDirect: 0, unresolved: 0, notInvestigated: 0 };
  const petitions = input.petitions.map(petition => {
    const refs = byTarget.get(petition.id) ?? [];
    const inRange = petition.createdAt >= input.range.from && petition.createdAt < input.range.to;
    const classification = !inRange ? "notInvestigated" : refs.some(ref => ref.kind === "conversion")
      ? "conversion" : refs.length ? "otherDirect" : "unresolved";
    counts[classification]++;
    return { ...petition, classification, references: refs };
  });
  const classified = counts.conversion + counts.otherDirect + counts.unresolved;
  return {
    version: 1, provenance: structuredClone(p), range: { ...input.range },
    limitations: [
      "Current references do not prove creation history or absence of past duplicates.",
      "Unresolved records must be preserved; no deletion, merge or automatic repair is authorized.",
      "Completeness and snapshot reliability are operator attestations, not verified against live storage.",
      "Anomaly lists may overlap and must not be summed as distinct records.",
    ],
    counts, reconciliation: {
      input: Object.fromEntries(collections.map(key => [key, input[key].length])),
      investigated: input.petitions.length - counts.notInvestigated,
      classified, matches: classified + counts.notInvestigated === input.petitions.length,
    },
    anomalyCounts: Object.fromEntries(Object.entries(anomalies).map(([key, rows]) => [key, rows.length])),
    petitions, references, anomalies,
  };
}

export async function runAudit(inputPath, outputPath) {
  const bytes = await readFile(inputPath);
  let input;
  try { input = JSON.parse(bytes.toString("utf8")); } catch { fail("json"); }
  const report = auditUnlinkedPetitions(input);
  report.inputSha256 = createHash("sha256").update(bytes).digest("hex");
  // Exclusive create rejects existing files, symlinks and hard links, including the input.
  const output = await open(outputPath, "wx", 0o600);
  try { await output.writeFile(`${JSON.stringify(report, null, 2)}\n`); }
  finally { await output.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== "--input" || args[2] !== "--output") {
    console.error("Usage: node scripts/audit-unlinked-petitions.mjs --input approved-minimal.json --output new-report.json");
    process.exitCode = 2;
  } else {
    try {
      await runAudit(args[1], args[3]);
      console.log("Audit report created. Restricted access required; no source records changed.");
    } catch (error) {
      console.error(error instanceof AuditInputError ? error.message : "Audit failed: cannot read input or exclusively create output.");
      process.exitCode = 1;
    }
  }
}
