import type { GenerativeModelLike, RevisionFeedback } from "@/lib/debug/analyzer";
import type {
  RepoFinding,
  RepoIndexBundle,
  RepoRepairProposal,
  RepoVerificationReport,
  VerificationStatus,
} from "@/lib/schemas/repository";
import { generateRepoRepairProposal } from "./analyzer";

export interface RepoRepairAttemptRecord {
  attempt: number;
  status: VerificationStatus;
  summary: string;
}

export interface RepoRepairLoopResult {
  proposal: RepoRepairProposal | null;
  verification: RepoVerificationReport | null;
  attempts: RepoRepairAttemptRecord[];
}

export async function runRepoRepairLoop(params: {
  bundle: RepoIndexBundle;
  finding: RepoFinding;
  model?: GenerativeModelLike | null;
  maxRetries: number;
  verifyProposal: (
    proposal: RepoRepairProposal,
    bundle: RepoIndexBundle
  ) => Promise<RepoVerificationReport>;
  onStage?: (stage: "repairing" | "verifying", message: string) => void;
  generateProposal?: typeof generateRepoRepairProposal;
}): Promise<RepoRepairLoopResult> {
  const {
    bundle,
    finding,
    model = null,
    maxRetries,
    verifyProposal,
    onStage,
    generateProposal = generateRepoRepairProposal,
  } = params;

  const totalAttempts = model ? Math.max(1, maxRetries + 1) : 1;
  const attempts: RepoRepairAttemptRecord[] = [];

  let revisionFeedback: RevisionFeedback | undefined;
  let finalProposal: RepoRepairProposal | null = null;
  let finalReport: RepoVerificationReport | null = null;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    onStage?.(
      "repairing",
      `Generating minimal patch & regression test (attempt ${attempt}/${totalAttempts}) for ${finding.filePath}…`
    );

    const proposal = await generateProposal({
      bundle,
      finding,
      model,
      revisionFeedback,
    });
    finalProposal = proposal;

    onStage?.(
      "verifying",
      "Running independent Proof Gate & TypeScript checks…"
    );

    const parsedReport = await verifyProposal(proposal, bundle);
    finalReport = parsedReport;
    attempts.push({
      attempt,
      status: parsedReport.overallStatus,
      summary: parsedReport.summary,
    });

    onStage?.(
      "verifying",
      `Verification attempt ${attempt}: ${parsedReport.overallStatus} — ${parsedReport.summary}`
    );

    if (parsedReport.overallStatus === "VERIFIED" || !model) {
      break;
    }

    if (attempt < totalAttempts) {
      const failedDetails = parsedReport.checks
        .filter((c) => c.status === "FAILED" || c.status === "NEEDS REVIEW")
        .map((c) => `${c.label}: ${c.detail}${c.output ? `\n${c.output}` : ""}`);
      revisionFeedback = {
        attempt,
        summary: parsedReport.summary,
        diagnostics: failedDetails,
      };
    }
  }

  return {
    proposal: finalProposal,
    verification: finalReport,
    attempts,
  };
}
