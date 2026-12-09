import type {
  DebugResult,
  InvestigationAnalysisOutcome,
  InvestigationInput,
  PipelineStageId,
  ProofGateResult,
  RepairAttemptRecord,
} from "@/lib/schemas/investigation";
import type { RevisionFeedback } from "./analyzer";

export const DEFAULT_MAX_REPAIR_RETRIES = 2;

export interface AutonomousProgressEvent {
  stage: PipelineStageId;
  attempt: number;
  maxAttempts: number;
  message: string;
}

export interface AutonomousRepairDeps {
  analyze: (
    input: InvestigationInput,
    revisionFeedback?: RevisionFeedback
  ) => Promise<InvestigationAnalysisOutcome>;
  verifyPatch: (
    input: InvestigationInput,
    diagnosis: DebugResult
  ) => Promise<ProofGateResult | null>;
  onProgress?: (event: AutonomousProgressEvent) => void;
  maxRetries?: number;
}

function collectAttemptDiagnostics(gate: ProofGateResult): string[] {
  return [
    ...gate.syntaxDiagnostics,
    ...gate.semanticDiagnostics,
    ...gate.regressionTestLifecycle.syntaxDiagnostics,
    ...gate.checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`),
  ];
}

export async function runAutonomousRepairLoop(
  input: InvestigationInput,
  deps: AutonomousRepairDeps
): Promise<InvestigationAnalysisOutcome> {
  const maxRetries = deps.maxRetries ?? DEFAULT_MAX_REPAIR_RETRIES;
  const maxAttempts = maxRetries + 1;
  const repairHistory: RepairAttemptRecord[] = [];

  let revisionFeedback: RevisionFeedback | undefined;
  let latestOutcome: InvestigationAnalysisOutcome | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    deps.onProgress?.({
      stage: "investigation",
      attempt,
      maxAttempts,
      message:
        attempt === 1
          ? "Running Failure Intelligence extraction & Gemini investigation…"
          : `Self-repair attempt ${attempt}/${maxAttempts}: revising patch from verification feedback…`,
    });

    const outcome = await deps.analyze(input, revisionFeedback);
    latestOutcome = outcome;

    deps.onProgress?.({
      stage: "root-cause",
      attempt,
      maxAttempts,
      message: `Root cause isolated (${outcome.result.status}, confidence: ${outcome.result.confidence}).`,
    });

    deps.onProgress?.({
      stage: "auto-patch",
      attempt,
      maxAttempts,
      message: `Generated minimal patch for ${outcome.result.suggestedFix.targetFile} and Vitest regression plan.`,
    });

    deps.onProgress?.({
      stage: "testing",
      attempt,
      maxAttempts,
      message: "Running Proof Gate, anchor verification, and TypeScript compiler checks…",
    });

    const gate = await deps.verifyPatch(input, outcome.result);
    if (!gate) {
      // Verification service unavailable transiently; return outcome honestly without fabricating pass.
      break;
    }

    outcome.proofGate = gate;
    const diagnostics = collectAttemptDiagnostics(gate);

    repairHistory.push({
      attempt,
      diagnosisStatus: outcome.result.status,
      proofGateStatus: gate.status,
      summary: gate.summary,
      diagnostics,
      timestamp: gate.verifiedAt,
    });

    const verificationPassed =
      gate.status === "VERIFIED" && gate.regressionTestLifecycle.syntaxValid;

    // Do not loop in local-dev-placeholder mode (Gemini is not active).
    if (verificationPassed || outcome.mode === "local-dev-placeholder") {
      break;
    }

    if (attempt < maxAttempts) {
      revisionFeedback = {
        attempt,
        summary: gate.summary,
        diagnostics: diagnostics.length > 0 ? diagnostics : [gate.summary],
        previousFix: outcome.result.suggestedFix,
      };
    }
  }

  if (!latestOutcome) {
    throw new Error("Autonomous repair loop failed to produce an analysis outcome.");
  }

  latestOutcome.repairHistory = repairHistory;

  const finalGateStatus = latestOutcome.proofGate?.status;
  deps.onProgress?.({
    stage: "verified",
    attempt: repairHistory.length || 1,
    maxAttempts,
    message:
      finalGateStatus === "VERIFIED"
        ? "Verified: patch and regression test syntax passed Proof Gate."
        : `Completed with status: ${finalGateStatus ?? latestOutcome.result.status} (no fabricated pass).`,
  });

  return latestOutcome;
}
