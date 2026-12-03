import { decryptJson, decryptPii, encryptJson, encryptPii, FatalCryptoError, isEncrypted } from "./pii-crypto";

export type SnapshotPiiManifest = { piiEncryptionVersion?: number };
export const CURRENT_PII_ENCRYPTION_VERSION = 2;

type Field = { name: string; json?: boolean };
type Manifest = Array<[string, Field[], string?]>;
const V0_FIELDS: Manifest = [
  ["petitions", ["name", "contact", "title", "content"].map(name => ({ name })), "petition"],
  ["responses", [{ name: "content" }], "response"],
  ["callRecords", ["customerName", "customerPhone", "recordingUrl", "transcript", "summary"].map(name => ({ name })), "call-record"],
];
const V1_FIELDS: Manifest = [
  ["users", [{ name: "username" }]],
  ["petitions", ["name", "contact", "title", "content"].map(name => ({ name }))],
  ["responses", [{ name: "content" }, { name: "classificationResult", json: true }, { name: "collaborativeResponses", json: true }]],
  ["responseTemplates", ["inquiryContent", "responseContent"].map(name => ({ name }))],
  ["responseFeedbacks", ["petitionContent", "aiGeneratedResponse", "humanEditedResponse", "comments", "satisfactionComments", "outlierReason"].map(name => ({ name }))],
  ["integrationSettings", ["apiConfig", "dbConfig", "lastSyncResult"].map(name => ({ name, json: true }))],
  ["chatSessions", [{ name: "userName" }, { name: "metadata", json: true }]],
  ["chatMessages", [{ name: "senderName" }, { name: "content" }, { name: "voiceData", json: true }, { name: "aiMetadata", json: true }]],
  ["callCenterIntegrations", [{ name: "apiKey" }, { name: "apiSecret" }, { name: "config", json: true }]],
  ["callRecords", (["externalCallId", "customerName", "customerPhone", "agentName", "agentId", "recordingUrl", "transcript", "summary"].map(name => ({ name })) as Field[]).concat([{ name: "metadata", json: true }])],
];
const V2_FIELDS: Manifest = [
  ...V1_FIELDS.filter(([group]) => group !== "responses"),
  ["responses", [{ name: "content" }, { name: "aiAnalysis", json: true }, { name: "explanationData", json: true }, { name: "collaborativeResponses", json: true }]],
  ["licenses", [{ name: "organizationName" }, { name: "licenseKey" }, { name: "metadata", json: true }]],
  ["deadlineExtensions", [{ name: "reason" }, { name: "approvalComment" }]],
  ["userSignatures", ["signatureData", "encryptedHash", "certificateId"].map(name => ({ name }))],
  ["approvalHistoryRecords", ["approverName", "signatureSnapshot", "certificateSerial", "ipAddress", "userAgent", "comment"].map(name => ({ name }))],
];

function eachField(snapshot: Record<string, any>, manifest: Manifest, callback: (record: Record<string, any>, field: Field, aad: string) => void) {
  for (const [group, fields, aadGroup = group] of manifest) {
    const records = snapshot[group];
    if (records === undefined || records === null) continue;
    if (!Array.isArray(records)) throw new FatalCryptoError("Snapshot protected collection has invalid shape");
    for (const record of records) {
      if (!record || typeof record !== "object" || Array.isArray(record)) throw new FatalCryptoError("Snapshot record shape is invalid");
      const id = String(record.id ?? "");
      for (const field of fields) callback(record, field, `${aadGroup}:${id}:${field.name}`);
    }
  }
}

export function encryptSnapshotPii<T extends Record<string, any>>(snapshot: T): T {
  const output = JSON.parse(JSON.stringify(snapshot)) as T;
  (output as Record<string, any>).piiEncryptionVersion = CURRENT_PII_ENCRYPTION_VERSION;
  eachField(output, V2_FIELDS, (record, field, aad) => {
    const value = record[field.name];
    if (value !== undefined && value !== null) {
      record[field.name] = field.json ? encryptJson(value, aad) : encryptPii(String(value), aad);
    }
  });
  return output;
}

export function restoreSnapshotPii<T extends Record<string, any>>(snapshot: T): { snapshot: T; migrationRequired: boolean; legacy: boolean } {
  const version = snapshot.piiEncryptionVersion;
  if (version !== undefined && version !== 1 && version !== CURRENT_PII_ENCRYPTION_VERSION) {
    throw new FatalCryptoError("Unsupported snapshot PII encryption version");
  }
  const encryptedVersion = version !== undefined;
  const manifest = version === undefined
    ? V0_FIELDS
    : version === CURRENT_PII_ENCRYPTION_VERSION ? V2_FIELDS : V1_FIELDS;
  const entries: Array<{ record: Record<string, any>; field: Field; aad: string; value: string }> = [];
  let encryptedCount = 0;
  let plaintextCount = 0;
  eachField(snapshot, manifest, (record, field, aad) => {
    const value = record[field.name];
    if (value === undefined || value === null) return;
    if (typeof value !== "string") {
      if (encryptedVersion) throw new FatalCryptoError("Protected field has invalid shape");
      plaintextCount++;
      return;
    }
    if (isEncrypted(value)) encryptedCount++; else plaintextCount++;
    entries.push({ record, field, aad, value });
  });
  if (!encryptedVersion && encryptedCount > 0 && plaintextCount > 0) {
    throw new FatalCryptoError("Snapshot contains mixed encrypted and plaintext protected fields");
  }
  if (encryptedVersion || encryptedCount > 0) {
    for (const entry of entries) {
      entry.record[entry.field.name] = entry.field.json
        ? decryptJson(entry.value, entry.aad)
        : decryptPii(entry.value, entry.aad);
    }
  }
  return {
    snapshot,
    legacy: version === undefined,
    migrationRequired: version !== CURRENT_PII_ENCRYPTION_VERSION,
  };
}