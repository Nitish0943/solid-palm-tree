import { describe, expect, it, vi } from "vitest";
import { analyzeFailure, type GenerativeModelLike } from "@/lib/debug/analyzer";
import { runAutonomousRepairLoop } from "@/lib/debug/autonomousRepair";
import { sanitizePatchExportFileName } from "@/lib/debug/patchUtils";
import { runProofGate } from "@/lib/debug/proofGate";
import { SAMPLE_INVESTIGATION } from "@/lib/debug/sample";
import type { DebugResult, PipelineStageId } from "@/lib/schemas/investigation";

function makeDiagnosis(proposedReplacement: string): DebugResult {
  return {
    status: "diagnosed",
    failureSummary: "normalizeUserEmail throws when email is undefined.",
    rootCause: "user.email is optional and lacks nullish fallback.",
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
      proposedReplacement,
      summary: "Guard optional email before trim().",
      unifiedDiff:
        "--- a/src/utils/userParser.ts\n+++ b/src/utils/userParser.ts\n@@ -6,3 +6,3 @@\n export function normalizeUserEmail(user: RawUser): string {\n-  return user.email.trim().toLowerCase();\n+  return (user.email ?? \"\").trim().toLowerCase();\n }",
    },
    regressionTestPlan: {
      testFileName: "src/utils/userParser.test.ts",
      framework: "vitest",
      title: "normalizeUserEmail handles missing email",
      expectedBehavior: "Returns empty string when email is undefined or null.",
      edgeCases: ["undefined email", "null email"],
      testCases: [
        {
          name: "returns empty string for undefined email",
          setup: "normalizeUserEmail({ id: '1' })",
          assertion: "equals ''",
        },
      ],
      skeletonCode:
        "import { describe, it, expect } from 'vitest';\ndescribe('normalizeUserEmail', () => { it('handles missing email', () => { expect(true).toBe(true); }); });",
    },
    assumptions: ["Empty string fallback matches expectedBehavior."],
    limitations: ["Regression tests have not been executed."],
  };
}

describe("Autonomous AI Debugging & Self-Repair Loop", () => {
  it("completes in one pass when Proof Gate and TypeScript strict checks succeed", async () => {
    const model: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: {
          text: () =>
            JSON.stringify(
              makeDiagnosis('  return (user.email ?? "").trim().toLowerCase();')
            ),
        },
      })),
    };

    const stages: PipelineStageId[] = [];
    const outcome = await runAutonomousRepairLoop(SAMPLE_INVESTIGATION, {
      onProgress: (ev) => stages.push(ev.stage),
      analyze: (input, revisionFeedback) =>
        analyzeFailure(input, { modelOverride: model, revisionFeedback }),
      verifyPatch: async (input, diagnosis) => runProofGate(input, diagnosis),
    });

    expect(model.generateContent).toHaveBeenCalledTimes(1);
    expect(outcome.proofGate?.status).toBe("VERIFIED");
    expect(outcome.repairHistory).toHaveLength(1);
    expect(stages).toEqual([
      "investigation",
      "root-cause",
      "auto-patch",
      "testing",
      "verified",
    ]);
  });

  it("retries automatically with Gemini when Proof Gate detects a TypeScript strict semantic failure", async () => {
    let callCount = 0;
    const promptsReceived: string[] = [];

    const selfRepairingModel: GenerativeModelLike = {
      generateContent: vi.fn(async (req) => {
        callCount += 1;
        if (typeof req !== "string" && "contents" in req) {
          const firstPart = req.contents[0]?.parts[0];
          if (firstPart && "text" in firstPart) {
            promptsReceived.push(firstPart.text);
          }
        }
        if (callCount === 1) {
          // Leaves strict TypeScript nullability error (user.email is possibly null or undefined)
          return {
            response: {
              text: () =>
                JSON.stringify(
                  makeDiagnosis("  return user.email.trim().toLowerCase();")
                ),
            },
          };
        }
        return {
          response: {
            text: () =>
              JSON.stringify(
                makeDiagnosis('  return (user.email ?? "").trim().toLowerCase();')
              ),
          },
        };
      }),
    };

    const outcome = await runAutonomousRepairLoop(SAMPLE_INVESTIGATION, {
      analyze: (input, revisionFeedback) =>
        analyzeFailure(input, {
          modelOverride: selfRepairingModel,
          revisionFeedback,
        }),
      verifyPatch: async (input, diagnosis) => runProofGate(input, diagnosis),
    });

    expect(selfRepairingModel.generateContent).toHaveBeenCalledTimes(2);
    expect(promptsReceived[1]).toContain("Self-Repair Attempt #1");
    expect(outcome.repairHistory).toHaveLength(2);
    expect(outcome.repairHistory?.[0].proofGateStatus).toBe("SYNTAX FAILED");
    expect(outcome.repairHistory?.[0].diagnostics.length).toBeGreaterThan(0);
    expect(outcome.repairHistory?.[1].proofGateStatus).toBe("VERIFIED");
    expect(outcome.proofGate?.status).toBe("VERIFIED");
  });

  it("stops honestly at retry budget exhaustion without fabricating verification success", async () => {
    const brokenModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: {
          text: () =>
            JSON.stringify(makeDiagnosis("  return (user.email ?? ;;;")),
        },
      })),
    };

    const outcome = await runAutonomousRepairLoop(SAMPLE_INVESTIGATION, {
      maxRetries: 1,
      analyze: (input, revisionFeedback) =>
        analyzeFailure(input, { modelOverride: brokenModel, revisionFeedback }),
      verifyPatch: async (input, diagnosis) => runProofGate(input, diagnosis),
    });

    expect(brokenModel.generateContent).toHaveBeenCalledTimes(2);
    expect(outcome.repairHistory).toHaveLength(2);
    expect(outcome.proofGate?.status).toBe("SYNTAX FAILED");
    expect(outcome.proofGate?.regressionTestStatus).toBe("NOT EXECUTED");
  });

  it("does not loop in local-dev-placeholder mode and sanitizes patch download names", async () => {
    const outcome = await runAutonomousRepairLoop(SAMPLE_INVESTIGATION, {
      analyze: (input) => analyzeFailure(input),
      verifyPatch: async (input, diagnosis) => runProofGate(input, diagnosis),
    });

    expect(outcome.mode).toBe("local-dev-placeholder");
    expect(outcome.repairHistory).toHaveLength(1);
    expect(outcome.proofGate?.status).toBe("SYNTAX FAILED");
    expect(outcome.proofGate?.semanticDiagnostics[0]).toContain("user.email");
    expect(sanitizePatchExportFileName("../../evil/userParser.ts")).toBe(
      "userParser.ts.patch"
    );
    expect(sanitizePatchExportFileName("..")).toBe("proofpatch.patch");
  });
});
