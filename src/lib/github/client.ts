import type {
  GitHubFeedbackBundle,
  GitHubFeedbackItem,
} from "@/lib/schemas/repository";

export interface GitHubRepoMetadata {
  owner: string;
  repo: string;
  defaultBranch: string;
  visibility: "public" | "private";
  description: string | null;
  primaryLanguage: string | null;
  hasIssues: boolean;
  permissions?: {
    admin?: boolean;
    push?: boolean;
    pull?: boolean;
  };
}

export class GitHubApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function githubFetchJson<T>(
  path: string,
  options: {
    token?: string;
    method?: string;
    body?: unknown;
  } = {}
): Promise<T> {
  const url = path.startsWith("https://")
    ? path
    : `https://api.github.com${path}`;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ProofPatch-App",
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: "no-store",
  });

  if (!res.ok) {
    let apiMessage = `GitHub API error (${res.status})`;
    try {
      const errBody = (await res.json()) as { message?: string };
      if (errBody.message) {
        apiMessage = `GitHub API (${res.status}): ${errBody.message}`;
      }
    } catch {
      // keep generic status message
    }
    if (res.status === 404) {
      apiMessage =
        "Repository not found or requires GitHub OAuth sign-in for private access.";
    } else if (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0") {
      apiMessage =
        "GitHub API rate limit exceeded. Sign in with GitHub OAuth for higher limits.";
    }
    throw new GitHubApiError(res.status, apiMessage);
  }

  return (await res.json()) as T;
}

export async function fetchRepositoryMetadata(
  owner: string,
  repo: string,
  token?: string
): Promise<GitHubRepoMetadata> {
  const data = await githubFetchJson<{
    default_branch: string;
    private: boolean;
    description: string | null;
    language: string | null;
    has_issues: boolean;
    permissions?: { admin?: boolean; push?: boolean; pull?: boolean };
  }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
    token,
  });

  return {
    owner,
    repo,
    defaultBranch: data.default_branch,
    visibility: data.private ? "private" : "public",
    description: data.description,
    primaryLanguage: data.language,
    hasIssues: data.has_issues,
    permissions: data.permissions,
  };
}

export async function fetchBranchesAndCommits(
  owner: string,
  repo: string,
  token?: string
) {
  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);

  const [branchesRaw, commitsRaw] = await Promise.all([
    githubFetchJson<
      Array<{ name: string; commit: { sha: string }; protected?: boolean }>
    >(`/repos/${safeOwner}/${safeRepo}/branches?per_page=15`, { token }),
    githubFetchJson<
      Array<{
        sha: string;
        commit: {
          message: string;
          author?: { name?: string; date?: string };
        };
      }>
    >(`/repos/${safeOwner}/${safeRepo}/commits?per_page=15`, { token }),
  ]);

  return {
    branches: branchesRaw.map((b) => ({
      name: b.name,
      sha: b.commit.sha,
      protected: Boolean(b.protected),
    })),
    recentCommits: commitsRaw.map((c) => ({
      sha: c.sha,
      message: c.commit.message.split(/\r?\n/)[0] ?? "",
      author: c.commit.author?.name ?? "unknown",
      date: c.commit.author?.date ?? "",
    })),
  };
}

export async function fetchAccessibleFeedback(
  owner: string,
  repo: string,
  token?: string
): Promise<GitHubFeedbackBundle> {
  const safeOwner = encodeURIComponent(owner);
  const safeRepo = encodeURIComponent(repo);
  const items: GitHubFeedbackItem[] = [];

  try {
    const [issuesRaw, pullsRaw, reviewCommentsRaw] = await Promise.all([
      githubFetchJson<
        Array<{
          number: number;
          title: string;
          body: string | null;
          state: string;
          created_at: string;
          html_url: string;
          pull_request?: unknown;
          user?: { login?: string };
        }>
      >(`/repos/${safeOwner}/${safeRepo}/issues?state=all&per_page=20`, {
        token,
      }).catch(() => []),
      githubFetchJson<
        Array<{
          number: number;
          title: string;
          body: string | null;
          state: string;
          created_at: string;
          html_url: string;
          user?: { login?: string };
        }>
      >(`/repos/${safeOwner}/${safeRepo}/pulls?state=all&per_page=15`, {
        token,
      }).catch(() => []),
      githubFetchJson<
        Array<{
          id: number;
          body: string;
          created_at: string;
          html_url: string;
          pull_request_url?: string;
          user?: { login?: string };
        }>
      >(`/repos/${safeOwner}/${safeRepo}/pulls/comments?per_page=20`, {
        token,
      }).catch(() => []),
    ]);

    for (const issue of issuesRaw) {
      if (issue.pull_request) continue;
      items.push({
        kind: "issue",
        number: issue.number,
        title: issue.title,
        body: (issue.body ?? "").slice(0, 1200),
        author: issue.user?.login ?? "unknown",
        state: issue.state,
        createdAt: issue.created_at,
        url: issue.html_url,
      });
    }

    for (const pr of pullsRaw) {
      items.push({
        kind: "pull_request",
        number: pr.number,
        title: pr.title,
        body: (pr.body ?? "").slice(0, 1200),
        author: pr.user?.login ?? "unknown",
        state: pr.state,
        createdAt: pr.created_at,
        url: pr.html_url,
      });
    }

    for (const comment of reviewCommentsRaw) {
      const prNumMatch = /\/pulls\/(\d+)$/.exec(comment.pull_request_url ?? "");
      items.push({
        kind: "review_comment",
        number: prNumMatch ? Number(prNumMatch[1]) : comment.id,
        title: "PR review comment",
        body: comment.body.slice(0, 1000),
        author: comment.user?.login ?? "unknown",
        state: "comment",
        createdAt: comment.created_at,
        url: comment.html_url,
      });
    }

    if (items.length === 0) {
      return {
        accessible: true,
        unavailableReason:
          "Repository has no accessible issues, pull requests, or review comments yet.",
        items: [],
      };
    }

    return {
      accessible: true,
      items,
    };
  } catch (error) {
    return {
      accessible: false,
      unavailableReason:
        error instanceof Error
          ? error.message
          : "Unable to access repository issues or pull requests.",
      items: [],
    };
  }
}
