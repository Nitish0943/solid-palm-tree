import { z } from "zod";
import { hasUnsafePathChars } from "./investigation";

const OWNER_REPO_SEGMENT = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;

export function parseGitHubRepoUrl(rawInput: string): {
  owner: string;
  repo: string;
  canonicalUrl: string;
} | null {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.includes("\0")) {
    return null;
  }

  let owner = "";
  let repo = "";

  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "github.com") {
      return null;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length < 2) {
      return null;
    }
    owner = segments[0];
    repo = segments[1].replace(/\.git$/i, "");
  } else {
    const parts = trimmed.replace(/^\/+|\/+$/g, "").split("/");
    if (parts.length !== 2) {
      return null;
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, "");
  }

  if (
    !OWNER_REPO_SEGMENT.test(owner) ||
    !OWNER_REPO_SEGMENT.test(repo) ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".."
  ) {
    return null;
  }

  return {
    owner,
    repo,
    canonicalUrl: `https://github.com/${owner}/${repo}`,
  };
}

export const GitHubRepoReferenceSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  canonicalUrl: z.string().url(),
});

export type GitHubRepoReference = z.infer<typeof GitHubRepoReferenceSchema>;

export const RepoBranchSummarySchema = z.object({
  name: z.string().min(1),
  sha: z.string().min(1),
  protected: z.boolean().default(false),
});

export const RepoCommitSummarySchema = z.object({
  sha: z.string().min(1),
  message: z.string(),
  author: z.string(),
  date: z.string(),
});

export const GitHubFeedbackItemSchema = z.object({
  kind: z.enum(["issue", "pull_request", "review_comment"]),
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  author: z.string(),
  state: z.string(),
  createdAt: z.string(),
  url: z.string().url(),
});

export type GitHubFeedbackItem = z.infer<typeof GitHubFeedbackItemSchema>;

export const GitHubFeedbackBundleSchema = z.object({
  accessible: z.boolean(),
  unavailableReason: z.string().optional(),
  items: z.array(GitHubFeedbackItemSchema),
});

export type GitHubFeedbackBundle = z.infer<typeof GitHubFeedbackBundleSchema>;

export const AstChunkSchema = z.object({
  id: z.string().min(1),
  filePath: z
    .string()
    .min(1)
    .refine((p) => !hasUnsafePathChars(p), "Unsafe chunk path"),
  kind: z.enum(["function", "class", "interface", "component", "module"]),
  name: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  tokenEstimate: z.number().int().nonnegative(),
  code: z.string(),
});

export type AstChunk = z.infer<typeof AstChunkSchema>;

export const RepoFileIndexEntrySchema = z.object({
  path: z
    .string()
    .min(1)
    .refine((p) => !hasUnsafePathChars(p), "Unsafe file path"),
  language: z.enum(["typescript", "javascript", "json", "markdown", "css", "other"]),
  sizeBytes: z.number().int().nonnegative(),
  lineCount: z.number().int().nonnegative(),
  imports: z.array(z.string()),
  exports: z.array(z.string()),
  isEntryPoint: z.boolean(),
  isTestFile: z.boolean(),
});

export type RepoFileIndexEntry = z.infer<typeof RepoFileIndexEntrySchema>;

export const DependencyEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});

export const DependencyGraphSchema = z.object({
  edges: z.array(DependencyEdgeSchema),
  entryPoints: z.array(z.string()),
  mostConnectedFiles: z.array(
    z.object({
      filePath: z.string(),
      degree: z.number().int().nonnegative(),
    })
  ),
});

export type DependencyGraph = z.infer<typeof DependencyGraphSchema>;

export const RepoIndexBundleSchema = z.object({
  repo: GitHubRepoReferenceSchema,
  defaultBranch: z.string().min(1),
  visibility: z.enum(["public", "private"]),
  description: z.string().nullable(),
  primaryLanguage: z.string().nullable(),
  frameworks: z.array(z.string()),
  packageDependencies: z.array(z.string()),
  packageScripts: z.record(z.string(), z.string()),
  totalFilesScanned: z.number().int().nonnegative(),
  excludedCount: z.number().int().nonnegative(),
  files: z.array(RepoFileIndexEntrySchema),
  chunks: z.array(AstChunkSchema),
  dependencyGraph: DependencyGraphSchema,
  fileContents: z.record(z.string(), z.string()),
  branches: z.array(RepoBranchSummarySchema),
  recentCommits: z.array(RepoCommitSummarySchema),
  feedback: GitHubFeedbackBundleSchema,
});

export type RepoIndexBundle = z.infer<typeof RepoIndexBundleSchema>;

export const FindingCategorySchema = z.enum([
  "bug",
  "quality",
  "security",
  "performance",
  "duplication",
  "architecture",
  "error-handling",
  "testing",
  "typescript",
  "accessibility",
]);

export type FindingCategory = z.infer<typeof FindingCategorySchema>;

export const RepoFindingSchema = z.object({
  id: z.string().min(1),
  category: FindingCategorySchema,
  severity: z.enum(["critical", "high", "medium", "low"]),
  confidence: z.enum(["high", "medium", "low"]),
  title: z.string().min(1),
  filePath: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  quotation: z.string().min(1),
  explanation: z.string().min(1),
  remediation: z.string().min(1),
});

export type RepoFinding = z.infer<typeof RepoFindingSchema>;

export const FeedbackSentimentReportSchema = z.object({
  accessible: z.boolean(),
  unavailableReason: z.string().optional(),
  analyzedCount: z.number().int().nonnegative(),
  sentimentCounts: z.object({
    positive: z.number().int().nonnegative(),
    negative: z.number().int().nonnegative(),
    neutral: z.number().int().nonnegative(),
  }),
  satisfactionTrend: z.enum(["positive", "mixed", "negative", "unavailable"]),
  topReportedProblems: z.array(z.string()),
  recurringComplaints: z.array(z.string()),
  featureRequests: z.array(z.string()),
  repeatedBugPatterns: z.array(z.string()),
  analyzedItems: z.array(
    z.object({
      kind: z.enum(["issue", "pull_request", "review_comment"]),
      number: z.number().int().positive(),
      title: z.string(),
      sentiment: z.enum(["positive", "negative", "neutral"]),
      summary: z.string(),
    })
  ),
});

export type FeedbackSentimentReport = z.infer<typeof FeedbackSentimentReportSchema>;

export const RepoHealthScoreSchema = z.object({
  overallScore: z.number().int().min(0).max(100),
  grade: z.enum(["A", "B", "C", "D", "F"]),
  breakdown: z.array(
    z.object({
      dimension: z.string(),
      weightPercent: z.number().int().min(0).max(100),
      score: z.number().int().min(0).max(100),
      rationale: z.string(),
    })
  ),
});

export type RepoHealthScore = z.infer<typeof RepoHealthScoreSchema>;

export const VerificationStatusSchema = z.enum([
  "VERIFIED",
  "FAILED",
  "NEEDS REVIEW",
  "NOT EXECUTED",
]);

export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const RepoVerificationCheckSchema = z.object({
  id: z.enum([
    "syntax",
    "typecheck",
    "lint",
    "unit_tests",
    "integration_tests",
    "regression_tests",
    "dependency_security",
    "build",
  ]),
  label: z.string(),
  status: VerificationStatusSchema,
  detail: z.string(),
  output: z.string().optional(),
});

export type RepoVerificationCheck = z.infer<typeof RepoVerificationCheckSchema>;

export const RepoVerificationReportSchema = z.object({
  overallStatus: VerificationStatusSchema,
  sandboxMode: z.enum(["static-only", "docker"]),
  summary: z.string(),
  checks: z.array(RepoVerificationCheckSchema),
  isolatedPatchedFiles: z.record(z.string(), z.string()),
  verifiedAt: z.string(),
});

export type RepoVerificationReport = z.infer<typeof RepoVerificationReportSchema>;

export const RepoPatchEditSchema = z.object({
  filePath: z
    .string()
    .min(1)
    .refine((p) => !hasUnsafePathChars(p), "Unsafe target file path"),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  originalCode: z.string().min(1),
  proposedReplacement: z.string().min(1),
  unifiedDiff: z.string().min(1),
  summary: z.string().min(1),
});

export type RepoPatchEdit = z.infer<typeof RepoPatchEditSchema>;

export const RepoRepairProposalSchema = z.object({
  findingId: z.string().min(1),
  rootCause: z.string().min(1),
  patch: RepoPatchEditSchema,
  regressionTest: z.object({
    testFilePath: z
      .string()
      .min(1)
      .refine((p) => !hasUnsafePathChars(p), "Unsafe test file path"),
    testCode: z.string().min(1),
    expectedBehavior: z.string().min(1),
  }),
  assumptions: z.array(z.string()),
  limitations: z.array(z.string()),
});

export type RepoRepairProposal = z.infer<typeof RepoRepairProposalSchema>;

export const GitHubPublishRequestSchema = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  baseBranch: z.string().min(1),
  branchName: z
    .string()
    .min(3)
    .max(120)
    .regex(/^proofpatch\/[a-zA-Z0-9._/-]+$/, "Branch must start with proofpatch/"),
  commitMessage: z.string().min(5).max(300),
  prTitle: z.string().min(5).max(200),
  prBody: z.string().min(10).max(20000),
  filesToCommit: z
    .array(
      z.object({
        path: z
          .string()
          .min(1)
          .refine((p) => !hasUnsafePathChars(p), "Unsafe file path"),
        content: z.string().min(1),
      })
    )
    .min(1)
    .max(10),
  verificationStatus: VerificationStatusSchema,
  approvedByUser: z.boolean(),
  autoPublish: z.boolean().default(false),
});

export type GitHubPublishRequest = z.infer<typeof GitHubPublishRequestSchema>;

export const GitHubPublishResultSchema = z.object({
  branchName: z.string(),
  branchUrl: z.string().url(),
  commitSha: z.string(),
  prNumber: z.number().int().positive(),
  prUrl: z.string().url(),
  publishedAt: z.string(),
});

export type GitHubPublishResult = z.infer<typeof GitHubPublishResultSchema>;

export const RepoJobStatusSchema = z.enum([
  "queued",
  "cloning",
  "indexing",
  "analyzing",
  "sentiment",
  "repairing",
  "verifying",
  "ready",
  "published",
  "failed",
]);

export type RepoJobStatus = z.infer<typeof RepoJobStatusSchema>;
