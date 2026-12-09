import { describe, expect, it, vi } from "vitest";
import {
  analyzeFailure,
  buildAnalysisPrompt,
  extractFirstErrorHeadline,
  parseAiAnalysisResponse,
  type GenerativeModelLike,
} from "@/lib/debug/analyzer";
import {
  formatFirebaseAIError,
  isFirebaseAIPermissionError,
} from "@/lib/debug/geminiError";
import { buildFailureIntelligenceContext } from "@/lib/debug/failureIntelligence";
import { SAMPLE_INVESTIGATION } from "@/lib/debug/sample";
import type { DebugResult } from "@/lib/schemas/investigation";

function makeValidDiagnosisPayload(overrides: Partial<DebugResult> = {}): DebugResult {
  return {
    status: "diagnosed",
    failureSummary: "normalizeUserEmail throws TypeError when user.email is undefined.",
    rootCause: "user.email is typed as optional (`string | null | undefined`) but accessed directly via `.trim()`.",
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
        relevance: "Directly invokes .trim() on optional user.email without a nullish guard.",
      },
    ],
    suggestedFix: {
      targetFile: "src/utils/userParser.ts",
      startLine: 7,
      endLine: 7,
      originalCode: "  return user.email.trim().toLowerCase();",
      proposedReplacement: "  return (user.email ?? \"\").trim().toLowerCase();",
      summary: "Use optional chaining and nullish fallback before calling trim().",
      unifiedDiff:
        "--- a/src/utils/userParser.ts\n+++ b/src/utils/userParser.ts\n@@ -6,3 +6,3 @@\n export function normalizeUserEmail(user: RawUser): string {\n-  return user.email.trim().toLowerCase();\n+  return (user.email ?? \"\").trim().toLowerCase();\n }",
    },
    regressionTestPlan: {
      testFileName: "src/utils/userParser.test.ts",
      framework: "vitest",
      title: "normalizeUserEmail handles nullish emails",
      expectedBehavior: "Returns empty string without throwing TypeError.",
      edgeCases: ["undefined email", "null email", "padded uppercase email"],
      testCases: [
        {
          name: "returns empty string for undefined email",
          setup: "normalizeUserEmail({ id: 'u1' })",
          assertion: "returns '' without throwing",
        },
      ],
      skeletonCode:
        "import { describe, it, expect } from 'vitest';\ndescribe('normalizeUserEmail', () => {\n  it('handles undefined email', () => {});\n});",
    },
    assumptions: ["Returning '' for missing emails matches expectedBehavior."],
    limitations: ["Proposed fix has not been executed against live tests yet."],
    ...overrides,
  };
}

describe("Gemini-Powered Debugging Engine", () => {
  it("extracts error headline and builds structured prompt", () => {
    expect(extractFirstErrorHeadline("\n\n  TypeError: boom  \n  at fn")).toBe(
      "TypeError: boom"
    );
    const prompt = buildAnalysisPrompt(SAMPLE_INVESTIGATION);
    expect(prompt).toContain("src/utils/userParser.ts");
    expect(prompt).toContain("NEVER claim the error is already fixed");
  });

  it("handles valid mocked Gemini diagnosis and verifies evidence + App Check metadata", async () => {
    const generateContent = vi.fn(async () => ({
      response: {
        text: () => `\`\`\`json\n${JSON.stringify(makeValidDiagnosisPayload())}\n\`\`\``,
      },
    }));
    const mockModel: GenerativeModelLike = { generateContent };

    const outcome = await analyzeFailure(SAMPLE_INVESTIGATION, {
      modelOverride: mockModel,
      appCheckProtected: true,
    });

    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(outcome.mode).toBe("firebase-ai");
    expect(outcome.appCheckProtected).toBe(true);
    expect(outcome.result.status).toBe("diagnosed");
    expect(outcome.result.evidence).toHaveLength(1);
    expect(outcome.result.evidence[0].startLine).toBe(7);
  });

  it("throws a clear validation error on malformed Gemini JSON or schema mismatch", async () => {
    expect(() => parseAiAnalysisResponse("{not-valid-json")).toThrow(
      "AI response was not valid JSON."
    );

    const malformedModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: { text: () => JSON.stringify({ status: "diagnosed" }) },
      })),
    };

    await expect(
      analyzeFailure(SAMPLE_INVESTIGATION, { modelOverride: malformedModel })
    ).rejects.toThrow("AI response failed schema validation");
  });

  it("forces inconclusive result when Gemini returns missing evidence", async () => {
    const noEvidenceModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: {
          text: () =>
            JSON.stringify(
              makeValidDiagnosisPayload({
                evidence: [],
                confidence: "high",
              })
            ),
        },
      })),
    };

    const outcome = await analyzeFailure(SAMPLE_INVESTIGATION, {
      modelOverride: noEvidenceModel,
    });

    expect(outcome.result.status).toBe("inconclusive");
    expect(outcome.result.confidence).toBe("low");
    expect(
      outcome.result.limitations.some((l) => l.includes("insufficient verified source-code evidence"))
    ).toBe(true);
  });

  it("corrects inaccurate model line numbers and discards hallucinated files/quotations", async () => {
    const hallucinatingModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: {
          text: () =>
            JSON.stringify(
              makeValidDiagnosisPayload({
                affectedFiles: [
                  { filePath: "src/utils/userParser.ts", functions: ["normalizeUserEmail"] },
                  { filePath: "src/hallucinated/ghost.ts", functions: ["phantom"] },
                ],
                evidence: [
                  // Wrong line numbers (claimed 99-100, actual line is 7)
                  {
                    filePath: "src/utils/userParser.ts",
                    startLine: 99,
                    endLine: 100,
                    quotation: "return user.email.trim().toLowerCase();",
                    relevance: "Actual bug line with wrong claimed line numbers.",
                  },
                  // Completely fabricated quotation
                  {
                    filePath: "src/utils/userParser.ts",
                    startLine: 1,
                    endLine: 2,
                    quotation: "const nonexistent = fetchFromMars();",
                    relevance: "Hallucinated snippet.",
                  },
                  // Unknown file
                  {
                    filePath: "src/missing.ts",
                    startLine: 1,
                    endLine: 1,
                    quotation: "anything",
                    relevance: "File not supplied.",
                  },
                ],
              })
            ),
        },
      })),
    };

    const outcome = await analyzeFailure(SAMPLE_INVESTIGATION, {
      modelOverride: hallucinatingModel,
    });

    expect(outcome.result.affectedFiles).toEqual([
      { filePath: "src/utils/userParser.ts", functions: ["normalizeUserEmail"] },
    ]);
    expect(outcome.result.evidence).toHaveLength(1);
    expect(outcome.result.evidence[0].startLine).toBe(7);
    expect(outcome.result.evidence[0].endLine).toBe(7);
    expect(
      outcome.result.limitations.some((l) => l.includes("Corrected evidence line range"))
    ).toBe(true);
    expect(
      outcome.result.limitations.some((l) => l.includes("Discarded unverified quotation"))
    ).toBe(true);
    expect(
      outcome.result.limitations.some((l) => l.includes("Removed unverified affected file"))
    ).toBe(true);
  });

  it("handles API failures and request timeouts cleanly", async () => {
    const failingModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => {
        throw new Error("503 Service Unavailable");
      }),
    };

    await expect(
      analyzeFailure(SAMPLE_INVESTIGATION, { modelOverride: failingModel })
    ).rejects.toThrow("Gemini analysis failed: 503 Service Unavailable");

    const slowModel: GenerativeModelLike = {
      generateContent: vi.fn(
        (_req, opts) =>
          new Promise<{ response: { text: () => string } }>((_resolve, reject) => {
            opts?.signal?.addEventListener("abort", () => {
              reject(new Error("Aborted"));
            });
          })
      ),
    };

    await expect(
      analyzeFailure(SAMPLE_INVESTIGATION, {
        modelOverride: slowModel,
        timeoutMs: 15,
      })
    ).rejects.toThrow("Gemini analysis timed out after 15ms");
  });

  it("returns explicit inconclusive result on empty source context without calling Gemini", async () => {
    const spyModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: { text: () => "{}" },
      })),
    };

    const emptyContext = {
      ...buildFailureIntelligenceContext(SAMPLE_INVESTIGATION),
      extractedWindows: [],
    };

    const outcome = await analyzeFailure(SAMPLE_INVESTIGATION, {
      modelOverride: spyModel,
      precomputedContext: emptyContext,
    });

    expect(spyModel.generateContent).not.toHaveBeenCalled();
    expect(outcome.result.status).toBe("inconclusive");
    expect(outcome.result.evidence).toEqual([]);
    expect(outcome.result.limitations[0]).toContain("Empty source context");
  });

  it("keeps application functional in local-dev-placeholder mode when Gemini is unavailable", async () => {
    const outcome = await analyzeFailure(SAMPLE_INVESTIGATION);
    expect(outcome.mode).toBe("local-dev-placeholder");
    expect(outcome.appCheckProtected).toBe(false);
    expect(outcome.result.status).toBe("inconclusive");
    expect(outcome.result.evidence.length).toBeGreaterThan(0);
  });

  it("formats Firebase AI Logic 403 ACCESS_DENIED errors with project console link", () => {
    const rawErr = new Error(
      "AI: Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/prompt-46440/models/gemini-2.5-flash:generateContent: [403 ] Permission denied on the service. ACCESS_DENIED"
    );
    expect(isFirebaseAIPermissionError(rawErr)).toBe(true);
    const formatted = formatFirebaseAIError(rawErr);
    expect(formatted).toContain("prompt-46440");
    expect(formatted).toContain(
      "https://console.firebase.google.com/project/prompt-46440/ailogic/"
    );
  });
});
