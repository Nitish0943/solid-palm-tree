import { describe, expect, it } from "vitest";
import {
  DebugResultSchema,
  InvestigationInputSchema,
} from "@/lib/schemas/investigation";

describe("InvestigationInputSchema", () => {
  it("accepts valid TypeScript investigation input", () => {
    const result = InvestigationInputSchema.safeParse({
      language: "typescript",
      errorLog: "TypeError: Cannot read properties of undefined (reading 'trim')",
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/utils/userParser.ts",
          content: "export const x = 1;",
        },
      ],
      expectedBehavior: "Should return empty string",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.expectedBehavior).toBe("Should return empty string");
    }
  });

  it("rejects non-JS/TS source file extensions", () => {
    const result = InvestigationInputSchema.safeParse({
      language: "javascript",
      errorLog: "ReferenceError: x is not defined",
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/script.py",
          content: "print('hello')",
        },
      ],
    });

    expect(result.success).toBe(false);
  });

  it("rejects empty error logs and missing source files", () => {
    const result = InvestigationInputSchema.safeParse({
      language: "typescript",
      errorLog: "err",
      sourceFiles: [],
    });

    expect(result.success).toBe(false);
  });

  it("normalizes empty optional expectedBehavior to undefined", () => {
    const result = InvestigationInputSchema.safeParse({
      language: "javascript",
      errorLog: "TypeError: foo is not a function",
      sourceFiles: [
        {
          id: "f1",
          fileName: "index.mjs",
          content: "foo();",
        },
      ],
      expectedBehavior: "   ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.expectedBehavior).toBeUndefined();
    }
  });
});

describe("DebugResultSchema", () => {
  const validPayload = {
    status: "diagnosed",
    failureSummary: "Null guard missing on optional user.email.",
    rootCause: "user.email is optional and can be undefined before trim() is called.",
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
        relevance: "Dereferences user.email without nullish check.",
      },
    ],
    suggestedFix: {
      targetFile: "src/utils/userParser.ts",
      startLine: 7,
      endLine: 7,
      originalCode: "  return user.email.trim().toLowerCase();",
      proposedReplacement: "  return (user.email ?? \"\").trim().toLowerCase();",
      summary: "Guard against nullish user.email.",
      unifiedDiff: "--- a/src/utils/userParser.ts\n+++ b/src/utils/userParser.ts",
    },
    regressionTestPlan: {
      testFileName: "src/utils/userParser.test.ts",
      framework: "vitest",
      title: "Handles missing email safely",
      expectedBehavior: "Returns empty string when user.email is null or undefined.",
      edgeCases: ["undefined email", "null email"],
      testCases: [
        {
          name: "returns empty string when email is undefined",
          setup: "Call normalizeUserEmail({ id: '1' })",
          assertion: "Expect '' without throwing TypeError",
        },
      ],
      skeletonCode: "it('handles missing email', () => {});",
    },
    assumptions: ["Caller expects empty string for missing email."],
    limitations: ["Static analysis only; tests not yet executed."],
  };

  it("validates a well-formed structured Gemini diagnosis", () => {
    const parsed = DebugResultSchema.safeParse(validPayload);
    expect(parsed.success).toBe(true);
  });

  it("rejects inverted evidence line ranges and non-vitest frameworks", () => {
    const parsed = DebugResultSchema.safeParse({
      ...validPayload,
      evidence: [
        {
          ...validPayload.evidence[0],
          startLine: 10,
          endLine: 5,
        },
      ],
      regressionTestPlan: {
        ...validPayload.regressionTestPlan,
        framework: "jest",
      },
    });

    expect(parsed.success).toBe(false);
  });
});
