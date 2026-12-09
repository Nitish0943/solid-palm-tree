import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/verify-patch/route";
import { SAMPLE_INVESTIGATION } from "@/lib/debug/sample";
import type { DebugResult } from "@/lib/schemas/investigation";

const VALID_DIAGNOSIS: DebugResult = {
  status: "diagnosed",
  failureSummary: "normalizeUserEmail throws TypeError when email is undefined.",
  rootCause: "user.email is optional and accessed without nullish guard.",
  severity: "high",
  confidence: "high",
  affectedFiles: [
    {
      filePath: "src/utils/userParser.ts",
      functions: ["normalizeUserEmail"],
    },
  ],
  evidence: [
    {
      filePath: "src/utils/userParser.ts",
      startLine: 7,
      endLine: 7,
      quotation: "return user.email.trim().toLowerCase();",
      relevance: "Unchecked dereference on optional field.",
    },
  ],
  suggestedFix: {
    targetFile: "src/utils/userParser.ts",
    startLine: 7,
    endLine: 7,
    originalCode: "  return user.email.trim().toLowerCase();",
    proposedReplacement: "  return (user.email ?? \"\").trim().toLowerCase();",
    summary: "Fallback to empty string.",
    unifiedDiff:
      "--- a/src/utils/userParser.ts\n+++ b/src/utils/userParser.ts\n@@ -6,3 +6,3 @@\n export function normalizeUserEmail(user: RawUser): string {\n-  return user.email.trim().toLowerCase();\n+  return (user.email ?? \"\").trim().toLowerCase();\n }",
  },
  regressionTestPlan: {
    testFileName: "src/utils/userParser.test.ts",
    framework: "vitest",
    title: "normalizeUserEmail handles missing email",
    expectedBehavior: "Returns empty string when email is undefined.",
    edgeCases: ["undefined email"],
    testCases: [
      {
        name: "handles undefined email",
        setup: "normalizeUserEmail({ id: '1' })",
        assertion: "returns ''",
      },
    ],
    skeletonCode: "import { describe, it, expect } from 'vitest';\ndescribe('test', () => { it('ok', () => { expect(true).toBe(true); }); });",
  },
  assumptions: ["Empty string fallback is expected."],
  limitations: ["Tests not executed."],
};

describe("POST /api/verify-patch integration", () => {
  it("returns 200 with VERIFIED Proof Gate result and NOT EXECUTED test status", async () => {
    const req = new Request("http://localhost/api/verify-patch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        input: SAMPLE_INVESTIGATION,
        diagnosis: VALID_DIAGNOSIS,
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.status).toBe("VERIFIED");
    expect(json.regressionTestStatus).toBe("NOT EXECUTED");
    expect(json.regressionTestLifecycle.executed).toBe(false);
    expect(json.regressionTestLifecycle.syntaxValid).toBe(true);
  });

  it("returns 400 on malformed JSON or invalid request schema", async () => {
    const badJsonReq = new Request("http://localhost/api/verify-patch", {
      method: "POST",
      body: "{bad-json",
    });
    const badJsonRes = await POST(badJsonReq);
    expect(badJsonRes.status).toBe(400);

    const badSchemaReq = new Request("http://localhost/api/verify-patch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: {}, diagnosis: {} }),
    });
    const badSchemaRes = await POST(badSchemaReq);
    expect(badSchemaRes.status).toBe(400);
  });
});
