// Safety boundary for a future audit tool, not an operational snapshot reader.
// No storage imports, file access, key lookup, or decryption implementation.
const fields = {
  petitions: ["id", "petitionNumber", "receptionType", "createdAt", "status"],
  chatSessions: ["id", "petitionId", "status", "createdAt", "updatedAt"],
  callRecords: ["id", "petitionId", "convertedToPetition"],
};
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = () => { throw new Error("AUDIT_INPUT_INVALID"); };
const id = value => typeof value === "string" && value.length > 0;
const optionalId = value => value === undefined || value === null || value === "" || id(value);

function project(snapshot, decryptMetadata) {
  if (!object(snapshot)) fail();
  const version = snapshot.piiEncryptionVersion;
  if (version !== undefined && version !== 1 && version !== 2) fail();
  const result = {};
  for (const [group, allowed] of Object.entries(fields)) {
    if (!Array.isArray(snapshot[group])) fail();
    const seen = new Set();
    result[group] = snapshot[group].map(record => {
      if (!object(record) || !id(record.id) || seen.has(record.id)) fail();
      seen.add(record.id);
      if (group !== "petitions" && !optionalId(record.petitionId)) fail();
      const row = {};
      for (const field of allowed) {
        const value = record[field];
        if (value === undefined) continue;
        if (field === "convertedToPetition") {
          if (value !== null && typeof value !== "boolean") fail();
        } else if (value !== null && typeof value !== "string") fail();
        row[field] = value;
      }
      if (group === "chatSessions") {
        let metadata = record.metadata;
        if (typeof metadata === "string") {
          // Never interpret JSON text or ciphertext as empty metadata.
          if (!metadata.startsWith("enc:v1:") || typeof decryptMetadata !== "function") fail();
          metadata = decryptMetadata(metadata, {
            version, aad: `chatSessions:${record.id}:metadata`,
          });
          if (!object(metadata) || typeof metadata.then === "function") fail();
        } else if (version !== undefined && metadata !== undefined && metadata !== null) {
          // Versioned snapshots protect JSON fields as strings (storage-transform.ts).
          fail();
        }
        if (metadata !== undefined && metadata !== null) {
          if (!object(metadata) || !optionalId(metadata.convertedPetitionId)) fail();
          row.metadata = {};
          if (metadata.convertedPetitionId !== undefined) {
            row.metadata.convertedPetitionId = metadata.convertedPetitionId;
          }
        }
      }
      return row;
    });
  }
  return result;
}

export function inspectAuditInput(snapshot, { decryptMetadata } = {}) {
  try {
    const report = project(snapshot, decryptMetadata);
    // Publish nothing until every collection and metadata value has been checked.
    return { status: "ready", report };
  } catch {
    // Error objects, causes, messages and stacks may contain PII or key material.
    return { status: "uninspectable", code: "AUDIT_INPUT_UNINSPECTABLE" };
  }
}

export function writeAuditResult(result, { stdout, stderr }) {
  if (result.status !== "ready") {
    stderr.write("AUDIT_INPUT_UNINSPECTABLE\n");
    return 1;
  }
  stdout.write(`${JSON.stringify(result.report)}\n`);
  return 0;
}
