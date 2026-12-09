import {
  RepoHealthScoreSchema,
  type FeedbackSentimentReport,
  type RepoFinding,
  type RepoHealthScore,
  type RepoIndexBundle,
} from "@/lib/schemas/repository";

const SEVERITY_PENALTY: Record<RepoFinding["severity"], number> = {
  critical: 30,
  high: 18,
  medium: 9,
  low: 4,
};

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function sumPenalty(findings: RepoFinding[]): number {
  return findings.reduce((acc, f) => acc + SEVERITY_PENALTY[f.severity], 0);
}

function computeGrade(score: number): RepoHealthScore["grade"] {
  if (score >= 90) return "A";
  if (score >= 78) return "B";
  if (score >= 65) return "C";
  if (score >= 50) return "D";
  return "F";
}

export function computeRepoHealthScore(params: {
  bundle: RepoIndexBundle;
  findings: RepoFinding[];
  sentiment: FeedbackSentimentReport;
}): RepoHealthScore {
  const { bundle, findings, sentiment } = params;

  const reliabilityFindings = findings.filter(
    (f) => f.category === "bug" || f.category === "error-handling"
  );
  const securityFindings = findings.filter((f) => f.category === "security");
  const maintainabilityFindings = findings.filter((f) =>
    [
      "quality",
      "duplication",
      "architecture",
      "performance",
      "typescript",
      "accessibility",
    ].includes(f.category)
  );
  const testingFindings = findings.filter((f) => f.category === "testing");

  const reliabilityScore = clampScore(100 - sumPenalty(reliabilityFindings));
  const securityScore = clampScore(100 - sumPenalty(securityFindings));
  const maintainabilityScore = clampScore(100 - sumPenalty(maintainabilityFindings));

  const testFilesCount = bundle.files.filter((f) => f.isTestFile).length;
  const hasTestScript = Boolean(bundle.packageScripts.test);
  const baseTestScore =
    (testFilesCount > 0 ? 75 : 35) + (hasTestScript ? 25 : 0);
  const testingScore = clampScore(baseTestScore - sumPenalty(testingFindings));

  let feedbackScore = 70;
  let feedbackRationale =
    "No accessible issues/PR feedback; neutral baseline applied.";
  if (sentiment.accessible && sentiment.analyzedCount > 0) {
    const { positive, negative, neutral } = sentiment.sentimentCounts;
    const total = positive + negative + neutral;
    const ratio = (positive * 100 + neutral * 65 + negative * 20) / total;
    feedbackScore = clampScore(ratio);
    feedbackRationale = `Derived from ${total} accessible feedback item(s): ${positive} positive, ${neutral} neutral, ${negative} negative.`;
  } else if (sentiment.unavailableReason) {
    feedbackRationale = sentiment.unavailableReason;
  }

  const breakdown = [
    {
      dimension: "Reliability",
      weightPercent: 25,
      score: reliabilityScore,
      rationale: `${reliabilityFindings.length} bug/error-handling finding(s) detected.`,
    },
    {
      dimension: "Security",
      weightPercent: 25,
      score: securityScore,
      rationale: `${securityFindings.length} security finding(s) detected.`,
    },
    {
      dimension: "Maintainability",
      weightPercent: 20,
      score: maintainabilityScore,
      rationale: `${maintainabilityFindings.length} quality/architecture/performance/a11y finding(s) detected.`,
    },
    {
      dimension: "Test Signals",
      weightPercent: 15,
      score: testingScore,
      rationale: `${testFilesCount} test file(s) indexed; package.json test script ${
        hasTestScript ? "present" : "missing"
      }.`,
    },
    {
      dimension: "Developer Feedback",
      weightPercent: 15,
      score: feedbackScore,
      rationale: feedbackRationale,
    },
  ];

  const weighted = breakdown.reduce(
    (sum, item) => sum + (item.score * item.weightPercent) / 100,
    0
  );
  const overallScore = clampScore(weighted);

  return RepoHealthScoreSchema.parse({
    overallScore,
    grade: computeGrade(overallScore),
    breakdown,
  });
}
