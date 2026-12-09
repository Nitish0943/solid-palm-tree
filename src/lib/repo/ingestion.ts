import { execFile } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import {
  fetchAccessibleFeedback,
  fetchBranchesAndCommits,
  fetchRepositoryMetadata,
} from "@/lib/github/client";
import {
  parseGitHubRepoUrl,
  RepoIndexBundleSchema,
  type RepoIndexBundle,
} from "@/lib/schemas/repository";
import { indexWorkspaceDirectory } from "./indexer";

const execFileAsync = promisify(execFile);
const CLONE_TIMEOUT_MS = 45_000;

export async function ingestGitHubRepository(params: {
  repoUrl: string;
  githubToken?: string;
}): Promise<RepoIndexBundle> {
  const parsedRepo = parseGitHubRepoUrl(params.repoUrl);
  if (!parsedRepo) {
    throw new Error(
      "Invalid GitHub repository URL. Provide https://github.com/<owner>/<repo> or <owner>/<repo>."
    );
  }

  const metadata = await fetchRepositoryMetadata(
    parsedRepo.owner,
    parsedRepo.repo,
    params.githubToken
  );

  const [{ branches, recentCommits }, feedback] = await Promise.all([
    fetchBranchesAndCommits(parsedRepo.owner, parsedRepo.repo, params.githubToken),
    fetchAccessibleFeedback(parsedRepo.owner, parsedRepo.repo, params.githubToken),
  ]);

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "proofpatch-repo-"));
  const cloneDir = path.join(tempRoot, "repo");

  try {
    const gitArgs: string[] = [];
    if (params.githubToken) {
      const basicAuth = Buffer.from(
        `x-access-token:${params.githubToken}`,
        "utf8"
      ).toString("base64");
      gitArgs.push("-c", `http.https://github.com/.extraheader=AUTHORIZATION: Basic ${basicAuth}`);
    }

    gitArgs.push(
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--branch",
      metadata.defaultBranch,
      `${parsedRepo.canonicalUrl}.git`,
      cloneDir
    );

    await execFileAsync("git", gitArgs, {
      timeout: CLONE_TIMEOUT_MS,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
      },
      windowsHide: true,
    });

    const indexed = await indexWorkspaceDirectory(cloneDir);

    return RepoIndexBundleSchema.parse({
      repo: parsedRepo,
      defaultBranch: metadata.defaultBranch,
      visibility: metadata.visibility,
      description: metadata.description,
      primaryLanguage: metadata.primaryLanguage,
      frameworks: indexed.frameworks,
      packageDependencies: indexed.packageDependencies,
      packageScripts: indexed.packageScripts,
      totalFilesScanned: indexed.files.length,
      excludedCount: indexed.excludedCount,
      files: indexed.files,
      chunks: indexed.chunks,
      dependencyGraph: indexed.dependencyGraph,
      fileContents: indexed.fileContents,
      branches,
      recentCommits,
      feedback,
    });
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : "Git clone failed.";
    // Never leak auth headers or credentials in error messages.
    const sanitized = rawMsg.replace(/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]");
    throw new Error(`Failed to clone repository: ${sanitized}`);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}
