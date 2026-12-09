import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as ingestPost } from "@/app/api/repo/ingest/route";
import { POST as verifyPost } from "@/app/api/repo/verify/route";
import {
  decodeSignedSession,
  encodeSignedSession,
} from "@/lib/github/oauth";
import { publishVerifiedRepairToGitHub } from "@/lib/github/publisher";
import { verifyRepositoryRepair } from "@/lib/repo/sandboxVerifier";
import type { RepoRepairProposal } from "@/lib/schemas/repository";

const FILE_CONTENTS: Record<string, string> = {
  "src/parser.ts": [
    "export interface Input { name?: string | null }",
    "export function cleanName(input: Input): string {",
    "  return input.name.trim();",
    "}",
  ].join("\n"),
};

function makeProposal(replacement: string): RepoRepairProposal {
  return {
    findingId: "f-1",
    rootCause: "input.name may be null or undefined.",
    patch: {
      filePath: "src/parser.ts",
      startLine: 3,
      endLine: 3,
      originalCode: "  return input.name.trim();",
      proposedReplacement: replacement,
      unifiedDiff: "--- a/src/parser.ts\n+++ b/src/parser.ts",
      summary: "Guard optional input.name.",
    },
    regressionTest: {
      testFilePath: "tests/parser.test.ts",
      testCode:
        "import { describe, it, expect } from 'vitest';\ndescribe('cleanName', () => { it('works', () => { expect(true).toBe(true); }); });",
      expectedBehavior: "Returns empty string when name is missing.",
    },
    assumptions: ["Empty string fallback is acceptable."],
    limitations: ["Static verification only."],
  };
}

describe("Repository Sandbox Verifier, GitHub OAuth & PR Publisher", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("verifies valid patches statically while keeping runtime tests NOT EXECUTED", async () => {
    const report = await verifyRepositoryRepair({
      proposal: makeProposal('  return (input.name ?? "").trim();'),
      fileContents: FILE_CONTENTS,
    });

    expect(report.overallStatus).toBe("VERIFIED");
    expect(report.sandboxMode).toBe("static-only");
    expect(report.checks.find((c) => c.id === "syntax")?.status).toBe("VERIFIED");
    expect(report.checks.find((c) => c.id === "typecheck")?.status).toBe("VERIFIED");
    expect(report.checks.find((c) => c.id === "unit_tests")?.status).toBe(
      "NOT EXECUTED"
    );
  });

  it("flags no-op placeholder patches as NEEDS REVIEW instead of VERIFIED", async () => {
    const noOpReport = await verifyRepositoryRepair({
      proposal: makeProposal("  return input.name.trim();".replace("input.name.trim()", "(input.name ?? \"\").trim()")),
      fileContents: FILE_CONTENTS,
    });
    expect(noOpReport.overallStatus).toBe("VERIFIED");

    const identicalReport = await verifyRepositoryRepair({
      proposal: {
        ...makeProposal("  return input.name.trim();"),
        patch: {
          ...makeProposal("  return input.name.trim();").patch,
          originalCode: "  return input.name.trim();",
          proposedReplacement: "  return input.name.trim();",
        },
      },
      fileContents: {
        "src/parser.ts": [
          "export interface Input { name: string }",
          "export function cleanName(input: Input): string {",
          "  return input.name.trim();",
          "}",
        ].join("\n"),
      },
    });
    expect(identicalReport.overallStatus).toBe("NEEDS REVIEW");
  });

  it("fails verification when patch leaves strict TypeScript error or eval()", async () => {
    const typeErrorReport = await verifyRepositoryRepair({
      proposal: makeProposal("  return input.name.trim();"),
      fileContents: FILE_CONTENTS,
    });
    expect(typeErrorReport.overallStatus).toBe("FAILED");
    expect(typeErrorReport.checks.find((c) => c.id === "typecheck")?.status).toBe(
      "FAILED"
    );

    const evalReport = await verifyRepositoryRepair({
      proposal: makeProposal("  return eval('1') as string;"),
      fileContents: FILE_CONTENTS,
    });
    expect(evalReport.overallStatus).toBe("FAILED");
    expect(
      evalReport.checks.find((c) => c.id === "dependency_security")?.status
    ).toBe("FAILED");
  });

  it("signs and verifies GitHub OAuth cookies and rejects tampered cookies", () => {
    const encoded = encodeSignedSession({
      accessToken: "gho_test_token",
      login: "octocat",
      avatarUrl: null,
      scope: "repo",
      issuedAt: Date.now(),
    });

    const decoded = decodeSignedSession(encoded);
    expect(decoded?.login).toBe("octocat");
    expect(decoded?.accessToken).toBe("gho_test_token");

    expect(decodeSignedSession(`${encoded}tampered`)).toBeNull();
  });

  it("enforces approval, verification, and protected-branch rules when publishing PRs", async () => {
    await expect(
      publishVerifiedRepairToGitHub({
        token: "gho_test",
        request: {
          owner: "acme",
          repo: "demo",
          baseBranch: "main",
          branchName: "proofpatch/fix-1",
          commitMessage: "fix: guard name",
          prTitle: "[ProofPatch] Guard name",
          prBody: "Details of the fix and verification.",
          filesToCommit: [{ path: "src/parser.ts", content: "export {};" }],
          verificationStatus: "VERIFIED",
          approvedByUser: false,
          autoPublish: false,
        },
      })
    ).rejects.toThrow("Explicit user approval is required");

    await expect(
      publishVerifiedRepairToGitHub({
        token: "gho_test",
        request: {
          owner: "acme",
          repo: "demo",
          baseBranch: "main",
          branchName: "proofpatch/fix-1",
          commitMessage: "fix: guard name",
          prTitle: "[ProofPatch] Guard name",
          prBody: "Details of the fix and verification.",
          filesToCommit: [{ path: "src/parser.ts", content: "export {};" }],
          verificationStatus: "FAILED",
          approvedByUser: true,
          autoPublish: false,
        },
      })
    ).rejects.toThrow("Cannot publish patch with verification status 'FAILED'");

    await expect(
      publishVerifiedRepairToGitHub({
        token: "gho_test",
        request: {
          owner: "acme",
          repo: "demo",
          baseBranch: "main",
          branchName: "proofpatch/fix-1",
          commitMessage: "fix: no-op placeholder",
          prTitle: "[ProofPatch] No-op",
          prBody: "Details of placeholder patch.",
          filesToCommit: [{ path: "src/parser.ts", content: "export {};" }],
          verificationStatus: "NEEDS REVIEW",
          approvedByUser: true,
          autoPublish: false,
        },
      })
    ).rejects.toThrow("Only VERIFIED patches can be published");

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("/git/ref/heads/main")) {
        return new Response(JSON.stringify({ object: { sha: "base-sha-1" } }), {
          status: 200,
        });
      }
      if (url.endsWith("/git/refs") && init?.method === "POST") {
        return new Response(JSON.stringify({ ref: "refs/heads/proofpatch/fix-1" }), {
          status: 201,
        });
      }
      if (url.includes("/contents/") && init?.method === "PUT") {
        return new Response(JSON.stringify({ commit: { sha: "commit-sha-2" } }), {
          status: 200,
        });
      }
      if (url.includes("/contents/")) {
        return new Response(JSON.stringify({ sha: "old-file-sha" }), {
          status: 200,
        });
      }
      if (url.endsWith("/pulls") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            number: 42,
            html_url: "https://github.com/acme/demo/pull/42",
          }),
          { status: 201 }
        );
      }
      return new Response("Not found", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);

    const published = await publishVerifiedRepairToGitHub({
      token: "gho_test",
      request: {
        owner: "acme",
        repo: "demo",
        baseBranch: "main",
        branchName: "proofpatch/fix-1",
        commitMessage: "fix: guard name",
        prTitle: "[ProofPatch] Guard name",
        prBody: "Problem summary, root cause, and verification details.",
        filesToCommit: [{ path: "src/parser.ts", content: "export {};" }],
        verificationStatus: "VERIFIED",
        approvedByUser: true,
        autoPublish: false,
      },
    });

    expect(published.prNumber).toBe(42);
    expect(published.prUrl).toBe("https://github.com/acme/demo/pull/42");
  });

  it("validates /api/repo/ingest and /api/repo/verify payloads cleanly", async () => {
    const badIngest = await ingestPost(
      new Request("http://localhost/api/repo/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoUrl: "https://evil.com/foo/bar" }),
      })
    );
    expect(badIngest.status).toBe(400);

    const okVerify = await verifyPost(
      new Request("http://localhost/api/repo/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposal: makeProposal('  return (input.name ?? "").trim();'),
          fileContents: FILE_CONTENTS,
        }),
      })
    );
    expect(okVerify.status).toBe(200);
    const verifiedJson = await okVerify.json();
    expect(verifiedJson.overallStatus).toBe("VERIFIED");
  });
});
