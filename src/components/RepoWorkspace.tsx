"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCode2,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Loader2,
  MessageSquareHeart,
  Play,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from "lucide-react";
import type { RevisionFeedback } from "@/lib/debug/analyzer";
import { getFirebaseServices } from "@/lib/firebase/config";
import {
  analyzeRepositoryWithGemini,
  generateRepoRepairProposal,
} from "@/lib/repo/analyzer";
import { computeRepoHealthScore } from "@/lib/repo/healthScore";
import { analyzeFeedbackSentiment } from "@/lib/repo/sentiment";
import {
  RepoVerificationReportSchema,
  type FeedbackSentimentReport,
  type FindingCategory,
  type GitHubPublishResult,
  type RepoFinding,
  type RepoHealthScore,
  type RepoIndexBundle,
  type RepoJobStatus,
  type RepoRepairProposal,
  type RepoVerificationReport,
  type VerificationStatus,
} from "@/lib/schemas/repository";

interface GitHubSessionInfo {
  configured: boolean;
  missingKeys: string[];
  authenticated: boolean;
  login: string | null;
  avatarUrl: string | null;
}

type RepoTab = "overview" | "findings" | "sentiment" | "repair";

const VERIFICATION_BADGE: Record<VerificationStatus, string> = {
  VERIFIED: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  FAILED: "border-rose-500/40 bg-rose-500/15 text-rose-200",
  "NEEDS REVIEW": "border-amber-500/40 bg-amber-500/15 text-amber-200",
  "NOT EXECUTED": "border-slate-500/40 bg-slate-500/15 text-slate-300",
};

function downloadMarkdownReport(fileName: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function RepoWorkspace() {
  const [ghSession, setGhSession] = useState<GitHubSessionInfo | null>(null);
  const [showTokenForm, setShowTokenForm] = useState<boolean>(false);
  const [tokenInput, setTokenInput] = useState<string>("");
  const [isConnectingToken, setIsConnectingToken] = useState<boolean>(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [repoUrl, setRepoUrl] = useState<string>("");
  const [autoPublish, setAutoPublish] = useState<boolean>(false);
  const [maxRetries, setMaxRetries] = useState<number>(2);

  const [jobStatus, setJobStatus] = useState<RepoJobStatus>("queued");
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [aiWarningMsg, setAiWarningMsg] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);

  const [bundle, setBundle] = useState<RepoIndexBundle | null>(null);
  const [findings, setFindings] = useState<RepoFinding[]>([]);
  const [sentiment, setSentiment] = useState<FeedbackSentimentReport | null>(null);
  const [healthScore, setHealthScore] = useState<RepoHealthScore | null>(null);

  const [selectedFinding, setSelectedFinding] = useState<RepoFinding | null>(null);
  const [repairProposal, setRepairProposal] = useState<RepoRepairProposal | null>(null);
  const [verification, setVerification] = useState<RepoVerificationReport | null>(null);
  const [repairAttempts, setRepairAttempts] = useState<
    Array<{ attempt: number; status: VerificationStatus; summary: string }>
  >([]);
  const [isRepairing, setIsRepairing] = useState<boolean>(false);

  const [approvedForPublish, setApprovedForPublish] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [publishResult, setPublishResult] = useState<GitHubPublishResult | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<RepoTab>("overview");
  const [categoryFilter, setCategoryFilter] = useState<FindingCategory | "all">("all");

  function appendLog(line: string) {
    const stamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    setLogs((prev) => [`[${stamp}] ${line}`, ...prev].slice(0, 60));
  }

  useEffect(() => {
    fetch("/api/auth/github/session")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: GitHubSessionInfo | null) => {
        if (data) setGhSession(data);
      })
      .catch(() => {});
  }, []);

  async function handleGitHubLogout() {
    await fetch("/api/auth/github/logout", { method: "POST" });
    setGhSession((prev) =>
      prev
        ? { ...prev, authenticated: false, login: null, avatarUrl: null }
        : null
    );
  }

  async function handleConnectGitHubToken(e: React.FormEvent) {
    e.preventDefault();
    if (isConnectingToken || !tokenInput.trim()) return;
    setIsConnectingToken(true);
    setTokenError(null);
    try {
      const res = await fetch("/api/auth/github/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tokenInput.trim() }),
      });
      const data = (await res.json()) as {
        authenticated?: boolean;
        login?: string;
        avatarUrl?: string | null;
        error?: string;
      };
      if (!res.ok || !data.authenticated) {
        throw new Error(data.error ?? "Failed to authenticate with GitHub token.");
      }
      setGhSession((prev) => ({
        configured: prev?.configured ?? false,
        missingKeys: prev?.missingKeys ?? [],
        authenticated: true,
        login: data.login ?? null,
        avatarUrl: data.avatarUrl ?? null,
      }));
      setTokenInput("");
      setShowTokenForm(false);
    } catch (err) {
      setTokenError(
        err instanceof Error ? err.message : "Failed to connect GitHub token."
      );
    } finally {
      setIsConnectingToken(false);
    }
  }

  async function runRepairAndVerify(
    targetBundle: RepoIndexBundle,
    targetFinding: RepoFinding,
    allowAutoPublish: boolean
  ) {
    setIsRepairing(true);
    setSelectedFinding(targetFinding);
    setPublishResult(null);
    setPublishError(null);
    setApprovedForPublish(false);

    const services = getFirebaseServices();
    const model = services?.model ?? null;
    const attemptsLog: Array<{
      attempt: number;
      status: VerificationStatus;
      summary: string;
    }> = [];

    let revisionFeedback: RevisionFeedback | undefined;
    let finalProposal: RepoRepairProposal | null = null;
    let finalReport: RepoVerificationReport | null = null;

    const totalAttempts = model ? maxRetries + 1 : 1;

    try {
      for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
        setJobStatus("repairing");
        appendLog(
          `Generating minimal patch & regression test (attempt ${attempt}/${totalAttempts}) for ${targetFinding.filePath}…`
        );

        const proposal = await generateRepoRepairProposal({
          bundle: targetBundle,
          finding: targetFinding,
          model,
          revisionFeedback,
        });
        finalProposal = proposal;

        setJobStatus("verifying");
        appendLog("Running independent Proof Gate & TypeScript checks…");

        const verifyRes = await fetch("/api/repo/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            proposal,
            fileContents: targetBundle.fileContents,
            packageDependencies: targetBundle.packageDependencies,
          }),
        });

        if (!verifyRes.ok) {
          throw new Error("Proof Gate verification request failed.");
        }

        const parsedReport = RepoVerificationReportSchema.parse(
          await verifyRes.json()
        );
        finalReport = parsedReport;
        attemptsLog.push({
          attempt,
          status: parsedReport.overallStatus,
          summary: parsedReport.summary,
        });

        appendLog(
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

      setRepairProposal(finalProposal);
      setVerification(finalReport);
      setRepairAttempts(attemptsLog);
      setActiveTab("repair");

      if (
        allowAutoPublish &&
        ghSession?.authenticated &&
        finalProposal &&
        finalReport?.overallStatus === "VERIFIED"
      ) {
        await handlePublishPr(targetBundle, finalProposal, finalReport, true);
      } else {
        setJobStatus("ready");
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Autonomous repair failed."
      );
      setJobStatus("failed");
    } finally {
      setIsRepairing(false);
    }
  }

  async function handleRunFullPipeline(e: React.FormEvent) {
    e.preventDefault();
    if (isRunning || !repoUrl.trim()) return;

    setIsRunning(true);
    setErrorMsg(null);
    setAiWarningMsg(null);
    setLogs([]);
    setBundle(null);
    setFindings([]);
    setSentiment(null);
    setHealthScore(null);
    setRepairProposal(null);
    setVerification(null);
    setRepairAttempts([]);
    setPublishResult(null);

    try {
      setJobStatus("cloning");
      appendLog(`Importing ${repoUrl.trim()} into isolated temporary workspace…`);

      const ingestRes = await fetch("/api/repo/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoUrl: repoUrl.trim() }),
      });

      const ingestJson = (await ingestRes.json()) as RepoIndexBundle & {
        error?: string;
      };
      if (!ingestRes.ok) {
        throw new Error(ingestJson.error ?? "Repository ingestion failed.");
      }

      setBundle(ingestJson);
      setJobStatus("indexing");
      appendLog(
        `Indexed ${ingestJson.totalFilesScanned} files (${ingestJson.chunks.length} AST chunks, ${ingestJson.dependencyGraph.edges.length} dependency edges).`
      );

      const services = getFirebaseServices();
      const model = services?.model ?? null;

      setJobStatus("analyzing");
      appendLog(
        model
          ? "Running incremental Gemini repository analysis (Firebase AI Logic + App Check)…"
          : "Gemini unconfigured — running deterministic static AST & security audit…"
      );

      const analysisOut = await analyzeRepositoryWithGemini({
        bundle: ingestJson,
        model,
        onBatchProgress: (b, total) =>
          appendLog(`Analyzing AST chunk batch ${b}/${total}…`),
      });
      if (analysisOut.aiWarning) {
        setAiWarningMsg(analysisOut.aiWarning);
        appendLog(`Warning: ${analysisOut.aiWarning}`);
      }
      setFindings(analysisOut.findings);
      appendLog(`Detected ${analysisOut.findings.length} evidence-backed finding(s).`);

      setJobStatus("sentiment");
      appendLog("Analyzing accessible GitHub issues, PRs, and review comments…");
      const sentimentReport = await analyzeFeedbackSentiment(
        ingestJson.feedback,
        model
      );
      setSentiment(sentimentReport);

      const score = computeRepoHealthScore({
        bundle: ingestJson,
        findings: analysisOut.findings,
        sentiment: sentimentReport,
      });
      setHealthScore(score);
      appendLog(`Repository Health Score: ${score.overallScore}/100 (Grade ${score.grade}).`);

      if (analysisOut.findings.length > 0) {
        const prioritized = [...analysisOut.findings].sort((a, b) => {
          const rank = { critical: 0, high: 1, medium: 2, low: 3 };
          const sevDiff = rank[a.severity] - rank[b.severity];
          if (sevDiff !== 0) return sevDiff;
          // Prefer actionable code/security findings over missing-test notices.
          const aTestPenalty = a.category === "testing" ? 1 : 0;
          const bTestPenalty = b.category === "testing" ? 1 : 0;
          return aTestPenalty - bTestPenalty;
        })[0];
        await runRepairAndVerify(ingestJson, prioritized, autoPublish);
      } else {
        setJobStatus("ready");
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Repository pipeline failed.";
      setErrorMsg(msg);
      appendLog(`Error: ${msg}`);
      setJobStatus("failed");
    } finally {
      setIsRunning(false);
    }
  }

  async function handlePublishPr(
    targetBundle: RepoIndexBundle,
    proposal: RepoRepairProposal,
    report: RepoVerificationReport,
    isAuto = false
  ) {
    setIsPublishing(true);
    setPublishError(null);

    const patchedContent = report.isolatedPatchedFiles[proposal.patch.filePath];
    if (!patchedContent) {
      setPublishError("No isolated verified file content available to commit.");
      setIsPublishing(false);
      return;
    }

    const branchSlug = proposal.findingId
      .replace(/[^a-zA-Z0-9._-]/g, "-")
      .slice(0, 32);
    const branchName = `proofpatch/repair-${branchSlug}-${Date.now().toString().slice(-5)}`;
    const checksSummary = report.checks
      .map((c) => `- **${c.label}**: ${c.status} — ${c.detail}`)
      .join("\n");

    try {
      const res = await fetch("/api/github/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          owner: targetBundle.repo.owner,
          repo: targetBundle.repo.repo,
          baseBranch: targetBundle.defaultBranch,
          branchName,
          commitMessage: `fix: ${proposal.patch.summary.slice(0, 120)}`,
          prTitle: `[ProofPatch] ${proposal.patch.summary.slice(0, 140)}`,
          prBody: [
            "## Problem Summary",
            proposal.rootCause,
            "",
            "## Changes",
            `- Patched \`${proposal.patch.filePath}\` (L${proposal.patch.startLine}-L${proposal.patch.endLine})`,
            `- Added regression test \`${proposal.regressionTest.testFilePath}\``,
            "",
            "## Verification Results",
            checksSummary,
            "",
            "## Limitations",
            ...proposal.limitations.map((l) => `- ${l}`),
          ].join("\n"),
          filesToCommit: [
            { path: proposal.patch.filePath, content: patchedContent },
            {
              path: proposal.regressionTest.testFilePath,
              content: proposal.regressionTest.testCode,
            },
          ],
          verificationStatus: report.overallStatus,
          approvedByUser: isAuto ? true : approvedForPublish,
          autoPublish: isAuto,
        }),
      });

      const data = (await res.json()) as GitHubPublishResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? "Failed to publish Pull Request.");
      }

      setPublishResult(data);
      setJobStatus("published");
      appendLog(`Published Pull Request #${data.prNumber}: ${data.prUrl}`);
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : "GitHub publish failed."
      );
    } finally {
      setIsPublishing(false);
    }
  }

  const filteredFindings = useMemo(() => {
    if (categoryFilter === "all") return findings;
    return findings.filter((f) => f.category === categoryFilter);
  }, [findings, categoryFilter]);

  function handleDownloadAuditReport() {
    if (!bundle || !healthScore || !sentiment) return;
    const md = [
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
      ...(verification
        ? [
            "",
            "## Verification",
            `- Overall: ${verification.overallStatus}`,
            ...verification.checks.map((c) => `- ${c.label}: ${c.status} (${c.detail})`),
          ]
        : []),
    ].join("\n");

    downloadMarkdownReport(
      `${bundle.repo.owner}-${bundle.repo.repo}-audit.md`,
      md
    );
  }

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      <section
        aria-label="GitHub repository connection and import"
        className="rounded-lg border border-[#233046] bg-[#111827] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#233046] pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Autonomous GitHub Repository Analyzer &amp; Repair
            </h2>
            <p className="text-xs text-slate-400">
              Paste a GitHub repository URL to index AST chunks, audit code &amp; feedback, verify fixes, and publish PRs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {ghSession?.authenticated ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-200">
                  <FolderGit2 className="h-3.5 w-3.5" aria-hidden="true" />
                  @{ghSession.login}
                </span>
                <button
                  type="button"
                  onClick={handleGitHubLogout}
                  className="rounded-md border border-[#2a3952] bg-[#162032] px-2.5 py-1 text-xs text-slate-200 hover:bg-[#1e2c44]"
                >
                  Disconnect GitHub
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {ghSession?.configured ? (
                  <a
                    href="/api/auth/github/login"
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3952] bg-[#162032] px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-[#1e2c44]"
                  >
                    <FolderGit2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Connect GitHub OAuth
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => setShowTokenForm((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3952] bg-[#162032] px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-[#1e2c44]"
                >
                  <FolderGit2 className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                  {showTokenForm ? "Hide GitHub Token" : "Connect GitHub Token"}
                </button>
              </div>
            )}
          </div>
        </div>

        {showTokenForm && !ghSession?.authenticated ? (
          <form
            onSubmit={handleConnectGitHubToken}
            className="mt-3 flex flex-col gap-2 rounded-md border border-[#233046] bg-[#0b0f17] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="github-pat-input"
                className="text-xs font-medium text-slate-200"
              >
                GitHub Personal Access Token (stored only in signed{" "}
                <code className="font-mono">httpOnly</code> server cookie)
              </label>
              {ghSession && !ghSession.configured ? (
                <span className="font-mono text-[10px] text-amber-300">
                  OAuth env missing: {ghSession.missingKeys.join(", ")}
                </span>
              ) : null}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="github-pat-input"
                type="password"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="ghp_... or github_pat_..."
                className="min-w-0 flex-1 rounded border border-[#233046] bg-[#111827] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
                required
              />
              <button
                type="submit"
                disabled={isConnectingToken}
                className="rounded bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                {isConnectingToken ? "Verifying…" : "Save Session"}
              </button>
            </div>
            {tokenError ? (
              <p role="alert" className="text-xs text-rose-300">
                {tokenError}
              </p>
            ) : null}
          </form>
        ) : null}

        <form onSubmit={handleRunFullPipeline} className="mt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor="github-repo-url" className="sr-only">
              GitHub Repository URL
            </label>
            <input
              id="github-repo-url"
              type="text"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repository (or owner/repo)"
              className="min-w-0 flex-1 rounded-md border border-[#233046] bg-[#0b0f17] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
              required
            />
            <button
              type="submit"
              disabled={isRunning || isRepairing}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-60"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Running ({jobStatus})…
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Analyze &amp; Repair Repository
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2">
              <span>Repair retries:</span>
              <select
                value={maxRetries}
                onChange={(e) => setMaxRetries(Number(e.target.value))}
                className="rounded border border-[#233046] bg-[#0b0f17] px-2 py-1 text-xs text-slate-100"
              >
                <option value={1}>1 retry</option>
                <option value={2}>2 retries</option>
                <option value={3}>3 retries</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoPublish}
                onChange={(e) => setAutoPublish(e.target.checked)}
                className="rounded border-[#233046] bg-[#0b0f17]"
              />
              <span>Auto-publish PR if VERIFIED (requires GitHub OAuth)</span>
            </label>

            {bundle && healthScore && sentiment ? (
              <button
                type="button"
                onClick={handleDownloadAuditReport}
                className="ml-auto inline-flex items-center gap-1.5 rounded border border-[#2a3952] bg-[#162032] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1e2c44]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Download Audit Report (.md)
              </button>
            ) : null}
          </div>
        </form>

        {errorMsg ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{errorMsg}</span>
          </div>
        ) : null}

        {aiWarningMsg ? (
          <div
            role="status"
            className="mt-3 flex items-start gap-2 rounded border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{aiWarningMsg}</span>
          </div>
        ) : null}

        {logs.length > 0 ? (
          <div className="mt-3 rounded border border-[#233046] bg-[#0b0f17] p-2.5">
            <p className="mb-1 font-mono text-[10px] font-semibold uppercase text-slate-400">
              Execution Log ({jobStatus})
            </p>
            <div className="max-h-24 overflow-y-auto font-mono text-[11px] text-slate-300">
              {logs.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {bundle && healthScore && sentiment ? (
        <section
          aria-label="Repository analysis results"
          className="rounded-lg border border-[#233046] bg-[#111827]"
        >
          <div
            role="tablist"
            aria-label="Repository report sections"
            className="flex flex-wrap gap-1 border-b border-[#233046] bg-[#0d1422] px-4 py-2"
          >
            {(
              [
                ["overview", `Overview & Health (${healthScore.overallScore}/100)`],
                ["findings", `Code Findings (${findings.length})`],
                ["sentiment", `Sentiment & Feedback (${sentiment.analyzedCount})`],
                ["repair", `Patch, Proof Gate & PR`],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                role="tab"
                aria-selected={activeTab === tabId}
                onClick={() => setActiveTab(tabId)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === tabId
                    ? "bg-sky-500 text-slate-950"
                    : "text-slate-300 hover:bg-[#162032] hover:text-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="p-4">
            {activeTab === "overview" ? (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-4 lg:col-span-5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-100">
                      Repository Health Score
                    </h3>
                    <span className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-bold text-sky-200">
                      {healthScore.overallScore}/100 · Grade {healthScore.grade}
                    </span>
                  </div>
                  <ul className="mt-3 space-y-2 text-xs">
                    {healthScore.breakdown.map((dim) => (
                      <li
                        key={dim.dimension}
                        className="rounded border border-[#233046] bg-[#111827] p-2.5"
                      >
                        <div className="flex items-center justify-between font-medium text-slate-200">
                          <span>
                            {dim.dimension} ({dim.weightPercent}%)
                          </span>
                          <span className="font-mono text-sky-300">{dim.score}/100</span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400">
                          {dim.rationale}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-4 lg:col-span-7">
                  <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-4">
                    <h3 className="text-xs font-semibold text-slate-100">
                      Architecture &amp; AST Index
                    </h3>
                    <dl className="mt-2.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                      <div className="rounded bg-[#111827] p-2">
                        <dt className="text-[11px] text-slate-400">Repository</dt>
                        <dd className="font-mono text-slate-200">
                          {bundle.repo.owner}/{bundle.repo.repo}
                        </dd>
                      </div>
                      <div className="rounded bg-[#111827] p-2">
                        <dt className="text-[11px] text-slate-400">Files / AST Chunks</dt>
                        <dd className="font-mono text-slate-200">
                          {bundle.totalFilesScanned} / {bundle.chunks.length}
                        </dd>
                      </div>
                      <div className="rounded bg-[#111827] p-2">
                        <dt className="text-[11px] text-slate-400">Dependency Edges</dt>
                        <dd className="font-mono text-slate-200">
                          {bundle.dependencyGraph.edges.length}
                        </dd>
                      </div>
                    </dl>
                    <p className="mt-2.5 text-xs text-slate-300">
                      Frameworks:{" "}
                      <span className="font-mono text-sky-300">
                        {bundle.frameworks.join(", ") || "Plain JS/TS"}
                      </span>
                    </p>
                    {bundle.dependencyGraph.entryPoints.length > 0 ? (
                      <p className="mt-1.5 text-xs text-slate-400">
                        Entry points:{" "}
                        <span className="font-mono text-slate-200">
                          {bundle.dependencyGraph.entryPoints.join(", ")}
                        </span>
                      </p>
                    ) : null}
                  </div>

                  <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-4">
                    <h3 className="text-xs font-semibold text-slate-100">
                      Branches ({bundle.branches.length}) &amp; Recent Commits (
                      {bundle.recentCommits.length})
                    </h3>
                    <ul className="mt-2 space-y-1 font-mono text-[11px] text-slate-300">
                      {bundle.recentCommits.slice(0, 5).map((c) => (
                        <li key={c.sha} className="truncate">
                          <span className="text-sky-400">{c.sha.slice(0, 7)}</span>{" "}
                          {c.message} ({c.author})
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ) : activeTab === "findings" ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-slate-400">
                    Evidence-backed findings across bugs, security, quality, performance, tests, and accessibility.
                  </p>
                  <select
                    aria-label="Filter findings by category"
                    value={categoryFilter}
                    onChange={(e) =>
                      setCategoryFilter(e.target.value as FindingCategory | "all")
                    }
                    className="rounded border border-[#233046] bg-[#0b0f17] px-2.5 py-1 text-xs text-slate-100"
                  >
                    <option value="all">All categories</option>
                    <option value="bug">Bug</option>
                    <option value="security">Security</option>
                    <option value="error-handling">Error Handling</option>
                    <option value="typescript">TypeScript</option>
                    <option value="performance">Performance</option>
                    <option value="quality">Code Quality</option>
                    <option value="architecture">Architecture</option>
                    <option value="testing">Testing</option>
                    <option value="accessibility">Accessibility</option>
                  </select>
                </div>

                {filteredFindings.length === 0 ? (
                  <p className="rounded border border-dashed border-[#233046] p-4 text-xs text-slate-400">
                    No findings in this category.
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {filteredFindings.map((finding) => (
                      <li
                        key={finding.id}
                        className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded bg-[#162032] px-2 py-0.5 font-mono text-[10px] uppercase text-sky-300">
                            {finding.category} · {finding.severity}
                          </span>
                          <span className="text-xs font-semibold text-slate-100">
                            {finding.title}
                          </span>
                          <button
                            type="button"
                            disabled={isRepairing}
                            onClick={() =>
                              runRepairAndVerify(bundle, finding, false)
                            }
                            className="ml-auto inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                          >
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
                            Auto-Repair &amp; Verify
                          </button>
                        </div>
                        <p className="mt-1.5 font-mono text-[11px] text-slate-400">
                          {finding.filePath} (L{finding.startLine}–L{finding.endLine})
                        </p>
                        <pre className="mt-1.5 overflow-x-auto rounded bg-[#080c12] p-2 font-mono text-[11px] text-slate-200">
                          <code>{finding.quotation}</code>
                        </pre>
                        <p className="mt-1.5 text-xs text-slate-300">
                          {finding.explanation}
                        </p>
                        <p className="mt-1 text-xs text-emerald-300/90">
                          Remediation: {finding.remediation}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : activeTab === "sentiment" ? (
              <div className="space-y-4">
                <div className="flex items-start gap-2.5 rounded-md border border-[#233046] bg-[#0b0f17] p-3.5 text-xs">
                  <MessageSquareHeart
                    className="mt-0.5 h-4 w-4 shrink-0 text-sky-400"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold text-slate-100">
                      Developer Feedback Sentiment (Separated from Technical Code Analysis)
                    </p>
                    {!sentiment.accessible || sentiment.analyzedCount === 0 ? (
                      <p className="mt-1 text-amber-200">
                        {sentiment.unavailableReason ??
                          "No accessible issues, PRs, or review comments were returned."}
                      </p>
                    ) : (
                      <p className="mt-1 text-slate-300">
                        Trend: <strong className="uppercase">{sentiment.satisfactionTrend}</strong> ·{" "}
                        {sentiment.sentimentCounts.positive} positive ·{" "}
                        {sentiment.sentimentCounts.neutral} neutral ·{" "}
                        {sentiment.sentimentCounts.negative} negative
                      </p>
                    )}
                  </div>
                </div>

                {sentiment.analyzedCount > 0 ? (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded border border-[#233046] bg-[#0b0f17] p-3 text-xs">
                      <h4 className="font-semibold text-slate-100">
                        Top Reported Problems &amp; Repeated Patterns
                      </h4>
                      <ul className="mt-2 space-y-1 text-slate-300">
                        {sentiment.topReportedProblems.length > 0 ? (
                          sentiment.topReportedProblems.map((p, idx) => (
                            <li key={idx}>• {p}</li>
                          ))
                        ) : (
                          <li className="text-slate-400">None detected.</li>
                        )}
                      </ul>
                    </div>
                    <div className="rounded border border-[#233046] bg-[#0b0f17] p-3 text-xs">
                      <h4 className="font-semibold text-slate-100">
                        Feature Requests
                      </h4>
                      <ul className="mt-2 space-y-1 text-slate-300">
                        {sentiment.featureRequests.length > 0 ? (
                          sentiment.featureRequests.map((f, idx) => (
                            <li key={idx}>• {f}</li>
                          ))
                        ) : (
                          <li className="text-slate-400">None detected.</li>
                        )}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-4">
                {!repairProposal || !verification ? (
                  <p className="rounded border border-dashed border-[#233046] p-4 text-xs text-slate-400">
                    Select a finding under Code Findings and click Auto-Repair &amp; Verify to generate a verified patch and Pull Request.
                  </p>
                ) : (
                  <>
                    <div className="rounded-md border border-[#2a3952] bg-[#0d1422] p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
                        <h3 className="text-xs font-semibold text-slate-100">
                          Proof Gate &amp; Sandbox Verification
                        </h3>
                        <span
                          className={`ml-auto rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            VERIFICATION_BADGE[verification.overallStatus]
                          }`}
                        >
                          {verification.overallStatus} ({verification.sandboxMode})
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-300">
                        {verification.summary}
                      </p>

                      <ul className="mt-2.5 grid grid-cols-1 gap-1.5 text-xs md:grid-cols-2">
                        {verification.checks.map((c) => (
                          <li
                            key={c.id}
                            className="flex items-start gap-2 rounded bg-[#111827] px-2.5 py-2"
                          >
                            {c.status === "VERIFIED" ? (
                              <CheckCircle2
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                                aria-hidden="true"
                              />
                            ) : c.status === "FAILED" ? (
                              <XCircle
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400"
                                aria-hidden="true"
                              />
                            ) : (
                              <AlertTriangle
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400"
                                aria-hidden="true"
                              />
                            )}
                            <div>
                              <p className="font-medium text-slate-200">
                                {c.label}{" "}
                                <span className="font-mono text-[10px] text-slate-400">
                                  [{c.status}]
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-400">{c.detail}</p>
                            </div>
                          </li>
                        ))}
                      </ul>

                      {repairAttempts.length > 0 ? (
                        <div className="mt-2.5 text-[11px] text-slate-400">
                          Attempts:{" "}
                          {repairAttempts
                            .map((a) => `#${a.attempt}: ${a.status}`)
                            .join(" → ")}
                        </div>
                      ) : null}
                    </div>

                    <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-100">
                        <FileDiff className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                        <span>
                          Generated Patch ({selectedFinding?.title ?? repairProposal.patch.filePath})
                        </span>
                        <span className="ml-auto font-mono text-[11px] text-slate-400">
                          {repairProposal.patch.filePath} (L{repairProposal.patch.startLine}–L
                          {repairProposal.patch.endLine})
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-slate-300">
                        {repairProposal.rootCause}
                      </p>
                      <pre className="mt-2 overflow-x-auto rounded border border-[#233046] bg-[#080c12] p-3 font-mono text-[11px] text-slate-200">
                        <code>{repairProposal.patch.unifiedDiff}</code>
                      </pre>
                      <p className="mt-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                        <FileCode2 className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                        Generated Regression Test ({repairProposal.regressionTest.testFilePath})
                      </p>
                      <pre className="mt-1.5 overflow-x-auto rounded border border-[#233046] bg-[#080c12] p-3 font-mono text-[11px] text-slate-200">
                        <code>{repairProposal.regressionTest.testCode}</code>
                      </pre>
                    </div>

                    <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
                          <GitPullRequest className="h-4 w-4 text-sky-400" aria-hidden="true" />
                          Publish Repair Branch &amp; Pull Request
                        </h3>
                        <span className="flex items-center gap-1 font-mono text-[11px] text-slate-400">
                          <GitBranch className="h-3 w-3" aria-hidden="true" />
                          Base: {bundle.defaultBranch}
                        </span>
                      </div>

                      {publishResult ? (
                        <div className="mt-2.5 rounded border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-100">
                          <p className="font-semibold">
                            Pull Request #{publishResult.prNumber} Created
                          </p>
                          <p className="mt-1 font-mono text-[11px]">
                            Branch: {publishResult.branchName} · Commit:{" "}
                            {publishResult.commitSha.slice(0, 7)}
                          </p>
                          <a
                            href={publishResult.prUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-2 inline-flex items-center gap-1 font-medium text-sky-300 underline"
                          >
                            View Pull Request on GitHub
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>
                      ) : (
                        <div className="mt-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <label className="inline-flex items-center gap-2 text-xs text-slate-200">
                              <input
                                type="checkbox"
                                checked={approvedForPublish}
                                onChange={(e) => setApprovedForPublish(e.target.checked)}
                              />
                              <span>
                                I approve creating a dedicated repair branch and Pull Request on{" "}
                                <span className="font-mono">
                                  {bundle.repo.owner}/{bundle.repo.repo}
                                </span>
                              </span>
                            </label>
                            <button
                              type="button"
                              disabled={
                                !ghSession?.authenticated ||
                                !approvedForPublish ||
                                isPublishing ||
                                verification.overallStatus === "FAILED"
                              }
                              onClick={() =>
                                handlePublishPr(
                                  bundle,
                                  repairProposal,
                                  verification,
                                  false
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                              {isPublishing ? "Publishing PR…" : "Publish Pull Request"}
                            </button>
                          </div>

                          {!ghSession?.authenticated ? (
                            <p className="text-xs text-amber-300">
                              GitHub authentication required to push branches and open a PR:{" "}
                              <button
                                type="button"
                                onClick={() => setShowTokenForm(true)}
                                className="underline hover:text-amber-200"
                              >
                                Connect GitHub Token
                              </button>{" "}
                              {ghSession?.configured ? (
                                <>
                                  or{" "}
                                  <a
                                    href="/api/auth/github/login"
                                    className="underline hover:text-amber-200"
                                  >
                                    Connect GitHub OAuth
                                  </a>
                                </>
                              ) : (
                                "(or set GITHUB_CLIENT_ID & GITHUB_CLIENT_SECRET in .env.local)"
                              )}
                              .
                            </p>
                          ) : verification.overallStatus === "FAILED" ? (
                            <p className="text-xs text-rose-300">
                              Publishing blocked: Proof Gate verification status is FAILED. Select a code finding with a verified patch or fix diagnostics above.
                            </p>
                          ) : !approvedForPublish ? (
                            <p className="text-xs text-slate-400">
                              Check the approval box above to enable Pull Request publishing.
                            </p>
                          ) : null}
                        </div>
                      )}

                      {publishError ? (
                        <p role="alert" className="mt-2 text-xs text-rose-300">
                          {publishError}
                        </p>
                      ) : null}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
