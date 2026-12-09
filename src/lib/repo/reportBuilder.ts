import type {
  FeedbackSentimentReport,
  GitHubPublishResult,
  RepoFinding,
  RepoHealthScore,
  RepoIndexBundle,
  RepoRepairProposal,
  RepoVerificationReport,
} from "@/lib/schemas/repository";

export function buildRepoAuditMarkdown(params: {
  bundle: RepoIndexBundle;
  healthScore: RepoHealthScore;
  findings: RepoFinding[];
  sentiment: FeedbackSentimentReport;
  proposal?: RepoRepairProposal | null;
  verification?: RepoVerificationReport | null;
  publishResult?: GitHubPublishResult | null;
}): string {
  const {
    bundle,
    healthScore,
    findings,
    sentiment,
    proposal,
    verification,
    publishResult,
  } = params;

  return [
    `# ProofPatch Repository Audit Report: ${bundle.repo.canonicalUrl}`,
    "",
    `- **Default Branch**: ${bundle.defaultBranch}`,
    `- **Health Score**: ${healthScore.overallScore}/100 (Grade ${healthScore.grade})`,
    `- **Frameworks**: ${bundle.frameworks.join(", ") || "None detected"}`,
    `- **Files Indexed**: ${bundle.totalFilesScanned} (${bundle.chunks.length} AST chunks)`,
    "",
    "## Findings",
    ...findings.map(
      (f) =>
        `### [${f.severity.toUpperCase()}] ${f.title}\n- File: \`${f.filePath}\` (L${f.startLine}-L${f.endLine})\n- Explanation: ${f.explanation}\n- Remediation: ${f.remediation}\n`
    ),
    "## Feedback & Sentiment",
    `- Accessible: ${sentiment.accessible}`,
    `- Trend: ${sentiment.satisfactionTrend}`,
    `- Counts: +${sentiment.sentimentCounts.positive} / ~${sentiment.sentimentCounts.neutral} / -${sentiment.sentimentCounts.negative}`,
    ...(proposal
      ? [
          "",
          "## Proposed Minimal Repair",
          `- Target File: \`${proposal.patch.filePath}\` (L${proposal.patch.startLine}-L${proposal.patch.endLine})`,
          `- Root Cause: ${proposal.rootCause}`,
        ]
      : []),
    ...(verification
      ? [
          "",
          "## Verification",
          `- Overall: ${verification.overallStatus} (${verification.sandboxMode})`,
          ...verification.checks.map(
            (c) => `- ${c.label}: ${c.status} (${c.detail})`
          ),
        ]
      : []),
    ...(publishResult
      ? [
          "",
          "## GitHub Pull Request",
          `- PR #${publishResult.prNumber}: ${publishResult.prUrl}`,
          `- Branch: \`${publishResult.branchName}\``,
          `- Commit: \`${publishResult.commitSha}\``,
        ]
      : []),
  ].join("\n");
}
