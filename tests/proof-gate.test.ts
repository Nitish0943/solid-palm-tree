import { describe, expect, it } from "vitest";
import {
  buildMinimalUnifiedDiff,
  sanitizeTestExportFileName,
} from "@/lib/debug/patchUtils";
import { runProofGate } from "@/lib/debug/proofGate";
import { SAMPLE_INVESTIGATION } from "@/lib/debug/sample";
import type { DebugResult, InvestigationInput } from "@/lib/schemas/investigation";

function makeValidDiagnosis(overrides: Partial<DebugResult> = {}): DebugResult {
  return {
    status: "diagnosed",
    failureSummary: "normalizeUserEmail throws when email is undefined.",
    rootCause: "user.email is accessed without a nullish guard.",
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
        relevance: "Dereferences optional email property directly.",
      },
    ],
    suggestedFix: {
      targetFile: "src/utils/userParser.ts",
      startLine: 7,
      endLine: 7,
      originalCode: "  return user.email.trim().toLowerCase();",
      proposedReplacement: "  return (user.email ?? \"\").trim().toLowerCase();",
      summary: "Fallback to empty string when email is null or undefined.",
      unifiedDiff:
        "--- a/src/utils/userParser.ts\n+++ b/src/utils/userParser.ts\n@@ -6,3 +6,3 @@\n export function normalizeUserEmail(user: RawUser): string {\n-  return user.email.trim().toLowerCase();\n+  return (user.email ?? \"\").trim().toLowerCase();\n }",
    },
    regressionTestPlan: {
      testFileName: "src/utils/userParser.test.ts",
      framework: "vitest",
      title: "normalizeUserEmail handles missing email",
      expectedBehavior: "Returns empty string safely on undefined email.",
      edgeCases: ["undefined email", "null email"],
      testCases: [
        {
          name: "returns empty string for undefined email",
          setup: "normalizeUserEmail({ id: '1' })",
          assertion: "equals ''",
        },
      ],
      skeletonCode: "it('handles undefined email', () => {});",
    },
    assumptions: ["Empty string is acceptable fallback."],
    limitations: ["Static verification only."],
    ...overrides,
  };
}

describe("Minimal Patch Generator & Proof Gate", () => {
  it("verifies exact evidence matching, anchor, and valid TypeScript syntax while keeping tests NOT EXECUTED", () => {
    const result = runProofGate(SAMPLE_INVESTIGATION, makeValidDiagnosis());

    expect(result.status).toBe("VERIFIED");
    expect(result.regressionTestStatus).toBe("NOT EXECUTED");
    expect(result.checks.every((c) => c.passed)).toBe(true);
    expect(result.syntaxDiagnostics).toEqual([]);
    expect(result.isolatedPatchedPreview).toContain("(user.email ?? \"\").trim()");
  });

  it("rejects invalid or fabricated evidence quotations", () => {
    const diagnosis = makeValidDiagnosis({
      evidence: [
        {
          filePath: "src/utils/userParser.ts",
          startLine: 7,
          endLine: 7,
          quotation: "return user.nonExistentField.trim();",
          relevance: "Fabricated quote.",
        },
      ],
    });

    const result = runProofGate(SAMPLE_INVESTIGATION, diagnosis);

    expect(result.status).toBe("REJECTED");
    expect(result.isolatedPatchedPreview).toBeNull();
    expect(result.summary).toContain("does not match lines L7-L7");
  });

  it("rejects incorrect patch anchors", () => {
    const base = makeValidDiagnosis();
    const diagnosis = makeValidDiagnosis({
      suggestedFix: {
        ...base.suggestedFix,
        originalCode: "  return user.wrongLine();",
      },
    });

    const result = runProofGate(SAMPLE_INVESTIGATION, diagnosis);

    expect(result.status).toBe("REJECTED");
    expect(result.isolatedPatchedPreview).toBeNull();
    expect(result.summary).toContain("original patch anchor does not match");
  });

  it("flags ambiguous replacement as NEEDS REVIEW when single-line anchor appears multiple times", () => {
    const duplicateInput: InvestigationInput = {
      language: "typescript",
      errorLog: "TypeError: Cannot read properties of undefined (reading 'trim')\n    at fnA (src/dup.ts:2:10)",
      sourceFiles: [
        {
          id: "dup-1",
          fileName: "src/dup.ts",
          content: [
            "export function fnA(v?: string) {",
            "  return v.trim();",
            "}",
            "export function fnB(v?: string) {",
            "  return v.trim();",
            "}",
          ].join("\n"),
        },
      ],
    };

    const diagnosis = makeValidDiagnosis({
      affectedFiles: [{ filePath: "src/dup.ts", functions: ["fnA"] }],
      evidence: [
        {
          filePath: "src/dup.ts",
          startLine: 2,
          endLine: 2,
          quotation: "return v.trim();",
          relevance: "Missing guard in fnA.",
        },
      ],
      suggestedFix: {
        targetFile: "src/dup.ts",
        startLine: 2,
        endLine: 2,
        originalCode: "  return v.trim();",
        proposedReplacement: "  return (v ?? \"\").trim();",
        summary: "Guard v.",
        unifiedDiff: "--- a/src/dup.ts\n+++ b/src/dup.ts",
      },
    });

    const result = runProofGate(duplicateInput, diagnosis);

    expect(result.status).toBe("NEEDS REVIEW");
    expect(result.isolatedPatchedPreview).toBeNull();
    expect(result.summary).toContain("ambiguous patch anchor");
  });

  it("reports SYNTAX FAILED when proposed replacement introduces TypeScript/JS syntax errors", () => {
    const base = makeValidDiagnosis();
    const diagnosis = makeValidDiagnosis({
      suggestedFix: {
        ...base.suggestedFix,
        proposedReplacement: "  return (user.email ?? ;;;",
      },
    });

    const result = runProofGate(SAMPLE_INVESTIGATION, diagnosis);

    expect(result.status).toBe("SYNTAX FAILED");
    expect(result.syntaxDiagnostics.length).toBeGreaterThan(0);
    expect(result.isolatedPatchedPreview).toContain("return (user.email ?? ;;;");
  });

  it("constructs minimal unified diffs preserving untouched lines", () => {
    const source = SAMPLE_INVESTIGATION.sourceFiles[0].content;
    const diff = buildMinimalUnifiedDiff({
      filePath: "src/utils/userParser.ts",
      originalContent: source,
      startLine: 7,
      endLine: 7,
      replacement: "  return (user.email ?? \"\").trim().toLowerCase();",
    });

    expect(diff).toContain("--- a/src/utils/userParser.ts");
    expect(diff).toContain("+++ b/src/utils/userParser.ts");
    expect(diff).toContain("@@ -6,3 +6,3 @@");
    expect(diff).toContain("-  return user.email.trim().toLowerCase();");
    expect(diff).toContain("+  return (user.email ?? \"\").trim().toLowerCase();");
    expect(diff).not.toContain("export interface RawUser");
  });

  it("rejects malicious path traversal attempts in patch target or evidence", () => {
    const base = makeValidDiagnosis();
    const traversalPatch = makeValidDiagnosis({
      suggestedFix: {
        ...base.suggestedFix,
        targetFile: "../../etc/passwd.ts",
      },
    });

    const res1 = runProofGate(SAMPLE_INVESTIGATION, traversalPatch);
    expect(res1.status).toBe("REJECTED");
    expect(res1.summary).toContain("unsafe or path-traversal");

    const traversalEvidence = makeValidDiagnosis({
      evidence: [
        {
          filePath: "/etc/shadow.ts",
          startLine: 1,
          endLine: 1,
          quotation: "root",
          relevance: "Malicious path.",
        },
      ],
    });

    const res2 = runProofGate(SAMPLE_INVESTIGATION, traversalEvidence);
    expect(res2.status).toBe("REJECTED");
    expect(res2.isolatedPatchedPreview).toBeNull();
  });

  it("checks generated regression test syntax without executing it and sanitizes export file names", () => {
    const validRes = runProofGate(SAMPLE_INVESTIGATION, makeValidDiagnosis());
    expect(validRes.regressionTestLifecycle).toMatchObject({
      generated: true,
      syntaxChecked: true,
      syntaxValid: true,
      executed: false,
      passed: false,
      failed: false,
      notExecuted: true,
    });

    const brokenTestDiagnosis = makeValidDiagnosis({
      regressionTestPlan: {
        ...makeValidDiagnosis().regressionTestPlan,
        skeletonCode: "describe('broken', () => { it('bad', () => { const x = ; }); });",
      },
    });
    const invalidTestRes = runProofGate(SAMPLE_INVESTIGATION, brokenTestDiagnosis);
    expect(invalidTestRes.status).toBe("SYNTAX FAILED");
    expect(invalidTestRes.regressionTestLifecycle.syntaxValid).toBe(false);
    expect(invalidTestRes.regressionTestLifecycle.executed).toBe(false);
    expect(invalidTestRes.regressionTestLifecycle.notExecuted).toBe(true);

    expect(sanitizeTestExportFileName("../../evil/userParser.test.ts")).toBe(
      "userParser.test.ts"
    );
    expect(sanitizeTestExportFileName("..")).toBe("regression.test.ts");
  });
});
