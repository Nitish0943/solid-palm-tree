import { githubFetchJson } from "./client";
import {
  GitHubPublishRequestSchema,
  GitHubPublishResultSchema,
  type GitHubPublishRequest,
  type GitHubPublishResult,
} from "@/lib/schemas/repository";

const PROTECTED_BRANCH_NAMES = new Set(["main", "master", "prod", "production"]);

export async function publishVerifiedRepairToGitHub(params: {
  request: GitHubPublishRequest;
  token: string;
}): Promise<GitHubPublishResult> {
  const parsed = GitHubPublishRequestSchema.parse(params.request);

  if (!parsed.autoPublish && !parsed.approvedByUser) {
    throw new Error(
      "Explicit user approval is required before publishing changes to GitHub."
    );
  }

  if (
    parsed.verificationStatus === "FAILED" ||
    parsed.verificationStatus === "NOT EXECUTED"
  ) {
    throw new Error(
      `Cannot publish patch with verification status '${parsed.verificationStatus}'.`
    );
  }

  if (
    parsed.branchName === parsed.baseBranch ||
    PROTECTED_BRANCH_NAMES.has(parsed.branchName.toLowerCase())
  ) {
    throw new Error(
      `Refusing to push directly to protected/base branch '${parsed.branchName}'.`
    );
  }

  const safeOwner = encodeURIComponent(parsed.owner);
  const safeRepo = encodeURIComponent(parsed.repo);

  // 1. Get base branch SHA
  const baseRef = await githubFetchJson<{
    object: { sha: string };
  }>(
    `/repos/${safeOwner}/${safeRepo}/git/ref/heads/${encodeURIComponent(parsed.baseBranch)}`,
    { token: params.token }
  );

  // 2. Create dedicated repair branch (never force-push)
  await githubFetchJson(
    `/repos/${safeOwner}/${safeRepo}/git/refs`,
    {
      token: params.token,
      method: "POST",
      body: {
        ref: `refs/heads/${parsed.branchName}`,
        sha: baseRef.object.sha,
      },
    }
  );

  // 3. Commit verified files onto the repair branch
  let latestCommitSha = baseRef.object.sha;

  for (const file of parsed.filesToCommit) {
    const encodedPath = file.path
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");

    let existingSha: string | undefined;
    try {
      const existing = await githubFetchJson<{ sha: string }>(
        `/repos/${safeOwner}/${safeRepo}/contents/${encodedPath}?ref=${encodeURIComponent(parsed.branchName)}`,
        { token: params.token }
      );
      existingSha = existing.sha;
    } catch {
      // New file (e.g. generated regression test) does not have an existing SHA.
    }

    const commitRes = await githubFetchJson<{
      commit: { sha: string };
    }>(`/repos/${safeOwner}/${safeRepo}/contents/${encodedPath}`, {
      token: params.token,
      method: "PUT",
      body: {
        message: parsed.commitMessage,
        content: Buffer.from(file.content, "utf8").toString("base64"),
        branch: parsed.branchName,
        ...(existingSha ? { sha: existingSha } : {}),
      },
    });
    latestCommitSha = commitRes.commit.sha;
  }

  // 4. Open Pull Request
  const pr = await githubFetchJson<{
    number: number;
    html_url: string;
  }>(`/repos/${safeOwner}/${safeRepo}/pulls`, {
    token: params.token,
    method: "POST",
    body: {
      title: parsed.prTitle,
      body: parsed.prBody,
      head: parsed.branchName,
      base: parsed.baseBranch,
    },
  });

  return GitHubPublishResultSchema.parse({
    branchName: parsed.branchName,
    branchUrl: `https://github.com/${parsed.owner}/${parsed.repo}/tree/${parsed.branchName}`,
    commitSha: latestCommitSha,
    prNumber: pr.number,
    prUrl: pr.html_url,
    publishedAt: new Date().toISOString(),
  });
}
