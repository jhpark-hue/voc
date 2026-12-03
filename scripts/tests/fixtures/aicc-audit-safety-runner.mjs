// Test-only process adapter. stdin is synthetic input, never a snapshot path.
import { inspectAuditInput, writeAuditResult } from "../../lib/aicc-audit-safety.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;
let result;
try {
  const request = JSON.parse(input);
  const options = request.decrypt === "throw"
    ? { decryptMetadata() { throw new Error(request.errorMarker); } }
    : request.decrypt === "return"
      ? { decryptMetadata() { return request.decrypted; } }
      : {};
  result = inspectAuditInput(request.snapshot, options);
} catch {
  result = { status: "uninspectable" };
}
process.exitCode = writeAuditResult(result, process);
