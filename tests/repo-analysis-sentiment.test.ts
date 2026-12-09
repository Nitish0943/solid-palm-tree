import { describe, expect, it, vi } from "vitest";
import type { GenerativeModelLike } from "@/lib/debug/analyzer";
import {
  analyzeRepositoryWithGemini,
  runDeterministicStaticAudit,
} from "@/lib/repo/analyzer";
import { computeRepoHealthScore } from "@/lib/repo/healthScore";
import { buildRepositoryIndexFromFiles } from "@/lib/repo/indexer";
import { analyzeFeedbackSentiment } from "@/lib/repo/sentiment";
import type { RepoIndexBundle } from "@/lib/schemas/repository";

function makeBundle(): RepoIndexBundle {
  const files = new Map<string, string>([
    ["package.json", JSON.stringify({ name: "demo", scripts: { test: "vitest" } })],
    [
      "src/app.ts",
      [
        "export function unsafeRunner(input: string) {",
        "  try {",
        "    return eval(input);",
        "  } catch {}",
        "}",
      ].join("\n"),
    ],
  ]);

  const idx = buildRepositoryIndexFromFiles(files, 0);
  return {
    repo: {
      owner: "acme",
      repo: "demo",
      canonicalUrl: "https://github.com/acme/demo",
    },
    defaultBranch: "main",
    visibility: "public",
    description: "Demo repo",
    primaryLanguage: "TypeScript",
    ...idx,
    totalFilesScanned: idx.files.length,
    branches: [{ name: "main", sha: "abc123", protected: true }],
    recentCommits: [{ sha: "abc123", message: "init", author: "dev", date: "" }],
    feedback: {
      accessible: true,
      items: [
        {
          kind: "issue",
          number: 12,
          title: "App crash when eval fails",
          body: "Throws unhandled error on empty input",
          author: "alice",
          state: "open",
          createdAt: "2026-01-01T00:00:00Z",
          url: "https://github.com/acme/demo/issues/12",
        },
        {
          kind: "pull_request",
          number: 15,
          title: "Great cleanup, thanks!",
          body: "Works well now",
          author: "bob",
          state: "closed",
          createdAt: "2026-01-02T00:00:00Z",
          url: "https://github.com/acme/demo/pull/15",
        },
      ],
    },
  };
}

describe("Repository Analysis, Sentiment & Health Score", () => {
  it("detects deterministic security & error-handling issues and computes transparent health score", async () => {
    const bundle = makeBundle();
    const findings = runDeterministicStaticAudit(bundle);

    expect(findings.some((f) => f.category === "security")).toBe(true);
    expect(findings.some((f) => f.category === "error-handling")).toBe(true);
    expect(findings.some((f) => f.category === "testing")).toBe(true);

    const sentiment = await analyzeFeedbackSentiment(bundle.feedback, null);
    expect(sentiment.accessible).toBe(true);
    expect(sentiment.sentimentCounts.negative).toBe(1);
    expect(sentiment.sentimentCounts.positive).toBe(1);

    const score = computeRepoHealthScore({ bundle, findings, sentiment });
    expect(score.overallScore).toBeLessThan(85);
    expect(score.breakdown).toHaveLength(5);
  });

  it("grounds mocked Gemini findings and discards hallucinated file citations", async () => {
    const bundle = makeBundle();
    const mockModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: {
          text: () =>
            JSON.stringify({
              findings: [
                {
                  category: "bug",
                  severity: "high",
                  confidence: "high",
                  title: "Dangerous eval call",
                  filePath: "src/app.ts",
                  startLine: 99,
                  endLine: 99,
                  quotation: "return eval(input);",
                  explanation: "Evaluates arbitrary input.",
                  remediation: "Remove eval.",
                },
                {
                  category: "security",
                  severity: "critical",
                  confidence: "high",
                  title: "Hallucinated file",
                  filePath: "src/ghost.ts",
                  startLine: 1,
                  endLine: 1,
                  quotation: "ghost()",
                  explanation: "Fake",
                  remediation: "Fake",
                },
              ],
            }),
        },
      })),
    };

    const res = await analyzeRepositoryWithGemini({ bundle, model: mockModel });
    expect(res.aiAnalyzed).toBe(true);
    expect(res.findings.some((f) => f.filePath === "src/ghost.ts")).toBe(false);
    const groundedBug = res.findings.find((f) => f.title === "Dangerous eval call");
    expect(groundedBug?.startLine).toBe(3);
  });

  it("handles inaccessible feedback honestly without fabricating sentiment", async () => {
    const sentiment = await analyzeFeedbackSentiment(
      {
        accessible: false,
        unavailableReason: "Issues disabled on repository.",
        items: [],
      },
      null
    );

    expect(sentiment.accessible).toBe(false);
    expect(sentiment.satisfactionTrend).toBe("unavailable");
    expect(sentiment.analyzedCount).toBe(0);
    expect(sentiment.unavailableReason).toContain("Issues disabled");
  });

  it("never picks .gitignore or non-code files for missing-test findings", () => {
    const files = new Map<string, string>([
      [".gitignore", "node_modules\n.next\n"],
      ["src/server.ts", "export const port = 3000;\n"],
    ]);
    const idx = buildRepositoryIndexFromFiles(files, 0);
    const bundle: RepoIndexBundle = {
      repo: {
        owner: "acme",
        repo: "demo",
        canonicalUrl: "https://github.com/acme/demo",
      },
      defaultBranch: "main",
      visibility: "public",
      description: null,
      primaryLanguage: "TypeScript",
      ...idx,
      totalFilesScanned: idx.files.length,
      branches: [],
      recentCommits: [],
      feedback: { accessible: true, items: [] },
    };

    const findings = runDeterministicStaticAudit(bundle);
    const missingTestFinding = findings.find((f) => f.category === "testing");
    expect(missingTestFinding?.filePath).toBe("src/server.ts");
  });
});
