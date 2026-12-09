import fs from "fs/promises";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as geminiPost } from "@/app/api/ai/gemini/route";
import type { GenerativeModelLike } from "@/lib/debug/analyzer";
import { stripMarkdownJsonFences } from "@/lib/debug/geminiFallback";
import { generateRepoRepairProposal } from "@/lib/repo/analyzer";
import { packChunksIntoBatches } from "@/lib/repo/chunkPacker";
import { indexWorkspaceDirectory } from "@/lib/repo/indexer";
import { runRepoRepairLoop } from "@/lib/repo/repairLoop";
import { buildRepoAuditMarkdown } from "@/lib/repo/reportBuilder";
import { verifyRepositoryRepair } from "@/lib/repo/sandboxVerifier";
import { analyzeFeedbackSentiment } from "@/lib/repo/sentiment";
import type {
  RepoFinding,
  RepoIndexBundle,
  RepoRepairProposal,
} from "@/lib/schemas/repository";

function makeMinimalBundle(): RepoIndexBundle {
  return {
    repo: {
      owner: "acme",
      repo: "demo",
      canonicalUrl: "https://github.com/acme/demo",
    },
    defaultBranch: "main",
    visibility: "public",
    description: null,
    primaryLanguage: "TypeScript",
    frameworks: ["Vitest"],
    packageDependencies: ["vitest"],
    packageScripts: { test: "vitest run" },
    totalFilesScanned: 1,
    excludedCount: 0,
    files: [
      {
        path: "src/parser.ts",
        language: "typescript",
        sizeBytes: 120,
        lineCount: 4,
        imports: [],
        exports: ["cleanName"],
        isEntryPoint: true,
        isTestFile: false,
      },
    ],
    chunks: [],
    dependencyGraph: {
      edges: [],
      entryPoints: ["src/parser.ts"],
      mostConnectedFiles: [],
    },
    fileContents: {
      "src/parser.ts": [
        "export interface Input { name?: string | null }",
        "export function cleanName(input: Input): string {",
        "  return input.name.trim();",
        "}",
      ].join("\n"),
    },
    branches: [{ name: "main", sha: "abc123", protected: true }],
    recentCommits: [],
    feedback: { accessible: true, items: [] },
  };
}

const SAMPLE_FINDING: RepoFinding = {
  id: "bug-1",
  category: "bug",
  severity: "high",
  confidence: "high",
  title: "Unsafe nullable property access",
  filePath: "src/parser.ts",
  startLine: 3,
  endLine: 3,
  quotation: "return input.name.trim();",
  explanation: "input.name can be null or undefined.",
  remediation: "Nullish coalesce input.name to empty string before trim().",
};

describe("Audit regression & quality improvements", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("strips markdown fences cleanly from Gemini JSON text", () => {
    const raw = '```json\n{"ok":true}\n```';
    expect(stripMarkdownJsonFences(raw)).toBe('{"ok":true}');
  });

  it("falls back safely when Gemini returns malformed JSON for repair proposal", async () => {
    const bundle = makeMinimalBundle();
    const brokenModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: {
          text: () => "{ invalid json missing fields",
        },
      })),
    };

    const proposal = await generateRepoRepairProposal({
      bundle,
      finding: SAMPLE_FINDING,
      model: brokenModel,
    });

    expect(proposal.patch.filePath).toBe("src/parser.ts");
    expect(proposal.limitations.some((l) => l.includes("Zod validation"))).toBe(true);
  });

  it("runs repo repair retry loop until Proof Gate returns VERIFIED", async () => {
    const bundle = makeMinimalBundle();
    let callCount = 0;

    const retryModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => {
        callCount += 1;
        const replacement =
          callCount === 1
            ? "  return input.name.trim();" // still failing strict TS check
            : '  return (input.name ?? "").trim();'; // valid fix on retry 2
        const payload = {
          rootCause: "Optional input.name may be undefined.",
          patch: {
            filePath: "src/parser.ts",
            startLine: 3,
            endLine: 3,
            originalCode: "  return input.name.trim();",
            proposedReplacement: replacement,
            summary: "Nullish guard on input.name",
          },
          regressionTest: {
            testFilePath: "tests/parser.test.ts",
            testCode:
              "import { describe, it, expect } from 'vitest';\ndescribe('cleanName', () => { it('works', () => { expect(true).toBe(true); }); });",
            expectedBehavior: "Returns empty string when name is undefined.",
          },
          assumptions: [],
          limitations: [],
        };
        return {
          response: {
            text: () => JSON.stringify(payload),
          },
        };
      }),
    };

    const result = await runRepoRepairLoop({
      bundle,
      finding: SAMPLE_FINDING,
      model: retryModel,
      maxRetries: 2,
      verifyProposal: async (proposal: RepoRepairProposal, b: RepoIndexBundle) =>
        verifyRepositoryRepair({
          proposal,
          fileContents: b.fileContents,
          packageDependencies: b.packageDependencies,
        }),
    });

    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]?.status).toBe("FAILED");
    expect(result.attempts[1]?.status).toBe("VERIFIED");
    expect(result.verification?.overallStatus).toBe("VERIFIED");
  });

  it("validates Gemini sentiment JSON cleanly and falls back deterministically on bad payload", async () => {
    const badModel: GenerativeModelLike = {
      generateContent: vi.fn(async () => ({
        response: { text: () => '{"unexpected":"shape"}' },
      })),
    };

    const report = await analyzeFeedbackSentiment(
      {
        accessible: true,
        items: [
          {
            kind: "issue",
            number: 1,
            title: "Crash bug on login",
            body: "Fails with error",
            author: "dev",
            state: "open",
            createdAt: "2026-01-01T00:00:00Z",
            url: "https://github.com/acme/demo/issues/1",
          },
        ],
      },
      badModel
    );

    expect(report.accessible).toBe(true);
    expect(report.sentimentCounts.negative).toBe(1);
  });

  it("blocks cross-site calls to /api/ai/gemini", async () => {
    const res = await geminiPost(
      new Request("http://localhost/api/ai/gemini", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "sec-fetch-site": "cross-site",
        },
        body: JSON.stringify({ prompt: "hello world test" }),
      })
    );
    expect(res.status).toBe(403);
  });

  it("prioritizes source directories ahead of dotfiles when indexing workspace", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "proofpatch-order-"));
    try {
      await fs.mkdir(path.join(tmpDir, ".github"));
      await fs.writeFile(path.join(tmpDir, ".github", "notes.md"), "ci notes");
      await fs.mkdir(path.join(tmpDir, "src"));
      await fs.writeFile(
        path.join(tmpDir, "src", "main.ts"),
        "export function run() { return 1; }\n"
      );

      const indexed = await indexWorkspaceDirectory(tmpDir);
      const paths = indexed.files.map((f) => f.path);
      expect(paths.indexOf("src/main.ts")).toBeLessThan(
        paths.indexOf(".github/notes.md")
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("packs token batches respecting limits and builds complete Markdown audit report", () => {
    const batches = packChunksIntoBatches(
      [
        {
          id: "1",
          filePath: "a.ts",
          kind: "function",
          name: "a",
          startLine: 1,
          endLine: 2,
          tokenEstimate: 2000,
          code: "export const a = 1;",
        },
        {
          id: "2",
          filePath: "b.ts",
          kind: "function",
          name: "b",
          startLine: 1,
          endLine: 2,
          tokenEstimate: 2000,
          code: "export const b = 2;",
        },
      ],
      3000,
      4
    );
    expect(batches).toHaveLength(2);

    const md = buildRepoAuditMarkdown({
      bundle: makeMinimalBundle(),
      healthScore: {
        overallScore: 84,
        grade: "B",
        breakdown: [],
      },
      findings: [SAMPLE_FINDING],
      sentiment: {
        accessible: true,
        analyzedCount: 0,
        sentimentCounts: { positive: 0, neutral: 0, negative: 0 },
        satisfactionTrend: "unavailable",
        topReportedProblems: [],
        recurringComplaints: [],
        featureRequests: [],
        repeatedBugPatterns: [],
        analyzedItems: [],
      },
    });
    expect(md).toContain("Health Score");
    expect(md).toContain("84/100");
  });
});
