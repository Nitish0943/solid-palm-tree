"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MessageSquareHeart, Sparkles } from "lucide-react";
import { getFirebaseServices } from "@/lib/firebase/config";
import type { StoredRepoAuditSummary } from "@/lib/firebase/repoAudits";
import { analyzeRepositoryWithGemini } from "@/lib/repo/analyzer";
import { computeRepoHealthScore } from "@/lib/repo/healthScore";
import {
  runRepoRepairLoop,
  type RepoRepairAttemptRecord,
} from "@/lib/repo/repairLoop";
import { buildRepoAuditMarkdown } from "@/lib/repo/reportBuilder";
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
} from "@/lib/schemas/repository";
import {
  RepoConnectionHeader,
  type GitHubSessionInfo,
} from "./repo/RepoConnectionHeader";
import { RepoRepairPanel } from "./repo/RepoRepairPanel";

type RepoTab = "overview" | "findings" | "sentiment" | "repair";
const TAB_ORDER: RepoTab[] = ["overview", "findings", "sentiment", "repair"];

interface RepoWorkspaceProps {
  onAuditCompleted?: (
    summary: Omit<StoredRepoAuditSummary, "id" | "createdAt" | "ownerUid">
  ) => void;
}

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

export function RepoWorkspace({ onAuditCompleted }: RepoWorkspaceProps) {
  const [ghSession, setGhSession] = useState<GitHubSessionInfo | null>(null);
  const [showTokenForm, setShowTokenForm] = useState<boolean>(false);
  const [tokenInput, setTokenInput] = useState<string>("");
  const [isConnectingToken, setIsConnectingToken] = useState<boolean>(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [oauthNotice, setOauthNotice] = useState<string | null>(null);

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
  const [repairAttempts, setRepairAttempts] = useState<RepoRepairAttemptRecord[]>([]);
  const [isRepairing, setIsRepairing] = useState<boolean>(false);

  const [approvedForPublish, setApprovedForPublish] = useState<boolean>(false);
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [publishResult, setPublishResult] = useState<GitHubPublishResult | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<RepoTab>("overview");
  const [categoryFilter, setCategoryFilter] = useState<FindingCategory | "all">("all");
  const tabRefs = useRef<Partial<Record<RepoTab, HTMLButtonElement | null>>>({});

  function appendLog(line: string) {
    const stamp = new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    setLogs((prev) => [`[${stamp}] ${line}`, ...prev].slice(0, 60));
  }

  useEffect(() => {
    const oauthQuery =
      typeof window !== "undefined"
        ? (() => {
            const params = new URLSearchParams(window.location.search);
            const ghErr = params.get("github_error");
            const ghConnected = params.get("github_connected");
            if (ghErr || ghConnected) {
              params.delete("github_error");
              params.delete("github_connected");
              const cleanQuery = params.toString();
              const nextUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}`;
              window.history.replaceState({}, "", nextUrl);
            }
            return { ghErr, ghConnected };
          })()
        : { ghErr: null, ghConnected: null };

    fetch("/api/auth/github/session")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: GitHubSessionInfo | null) => {
        if (data) setGhSession(data);
        if (oauthQuery.ghErr) {
          setErrorMsg(
            `GitHub OAuth error: ${oauthQuery.ghErr.replace(/_/g, " ")}.`
          );
        } else if (oauthQuery.ghConnected === "1") {
          setOauthNotice("GitHub OAuth connected successfully.");
        }
      })
      .catch(() => {
        setGhSession({
          configured: false,
          missingKeys: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
          authenticated: false,
          login: null,
          avatarUrl: null,
        });
      });
  }, []);

  async function handleGitHubLogout() {
    await fetch("/api/auth/github/logout", { method: "POST" });
    setGhSession((prev) =>
      prev ? { ...prev, authenticated: false, login: null, avatarUrl: null } : null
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

  async function verifyProposalRemote(
    proposal: RepoRepairProposal,
    targetBundle: RepoIndexBundle
  ): Promise<RepoVerificationReport> {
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
    return RepoVerificationReportSchema.parse(await verifyRes.json());
  }

  async function runRepairAndVerify(
    targetBundle: RepoIndexBundle,
    targetFinding: RepoFinding,
    allowAutoPublish: boolean,
    scoreSnapshot?: RepoHealthScore,
    findingsCountSnapshot?: number
  ) {
    setIsRepairing(true);
    setSelectedFinding(targetFinding);
    setPublishResult(null);
    setPublishError(null);
    setApprovedForPublish(false);

    const services = getFirebaseServices();
    const model = services?.model ?? null;

    try {
      const result = await runRepoRepairLoop({
        bundle: targetBundle,
        finding: targetFinding,
        model,
        maxRetries,
        verifyProposal: verifyProposalRemote,
        onStage: (stage, message) => {
          setJobStatus(stage);
          appendLog(message);
        },
      });

      setRepairProposal(result.proposal);
      setVerification(result.verification);
      setRepairAttempts(result.attempts);
      setActiveTab("repair");

      let published: GitHubPublishResult | null = null;
      if (
        allowAutoPublish &&
        ghSession?.authenticated &&
        result.proposal &&
        result.verification?.overallStatus === "VERIFIED"
      ) {
        published = await handlePublishPr(
          targetBundle,
          result.proposal,
          result.verification,
          true
        );
      } else {
        setJobStatus("ready");
      }

      if (scoreSnapshot) {
        onAuditCompleted?.({
          repoUrl: targetBundle.repo.canonicalUrl,
          owner: targetBundle.repo.owner,
          repo: targetBundle.repo.repo,
          defaultBranch: targetBundle.defaultBranch,
          healthScore: scoreSnapshot.overallScore,
          grade: scoreSnapshot.grade,
          findingsCount: findingsCountSnapshot ?? findings.length,
          verificationStatus: result.verification?.overallStatus ?? null,
          prNumber: published?.prNumber ?? null,
          prUrl: published?.prUrl ?? null,
          branchName: published?.branchName ?? null,
        });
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
    setOauthNotice(null);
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
          const aTestPenalty = a.category === "testing" ? 1 : 0;
          const bTestPenalty = b.category === "testing" ? 1 : 0;
          return aTestPenalty - bTestPenalty;
        })[0];
        await runRepairAndVerify(
          ingestJson,
          prioritized,
          autoPublish,
          score,
          analysisOut.findings.length
        );
      } else {
        setJobStatus("ready");
        onAuditCompleted?.({
          repoUrl: ingestJson.repo.canonicalUrl,
          owner: ingestJson.repo.owner,
          repo: ingestJson.repo.repo,
          defaultBranch: ingestJson.defaultBranch,
          healthScore: score.overallScore,
          grade: score.grade,
          findingsCount: 0,
          verificationStatus: null,
          prNumber: null,
          prUrl: null,
          branchName: null,
        });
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
  ): Promise<GitHubPublishResult | null> {
    setIsPublishing(true);
    setPublishError(null);

    const patchedContent = report.isolatedPatchedFiles[proposal.patch.filePath];
    if (!patchedContent) {
      setPublishError("No isolated verified file content available to commit.");
      setIsPublishing(false);
      return null;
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
      return data;
    } catch (err) {
      setPublishError(
        err instanceof Error ? err.message : "GitHub publish failed."
      );
      return null;
    } finally {
      setIsPublishing(false);
    }
  }

  const filteredFindings = useMemo(() => {
    if (categoryFilter === "all") return findings;
    return findings.filter((f) => f.category === categoryFilter);
  }, [findings, categoryFilter]);

  function handleTabKeyDown(e: React.KeyboardEvent, currentTab: RepoTab) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const idx = TAB_ORDER.indexOf(currentTab);
    const nextIdx =
      e.key === "ArrowRight"
        ? (idx + 1) % TAB_ORDER.length
        : (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    const nextTab = TAB_ORDER[nextIdx];
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  function handleDownloadAuditReport() {
    if (!bundle || !healthScore || !sentiment) return;
    const md = buildRepoAuditMarkdown({
      bundle,
      healthScore,
      findings,
      sentiment,
      proposal: repairProposal,
      verification,
      publishResult,
    });
    downloadMarkdownReport(`${bundle.repo.owner}-${bundle.repo.repo}-audit.md`, md);
  }

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5">
      <RepoConnectionHeader
        ghSession={ghSession}
        showTokenForm={showTokenForm}
        onToggleTokenForm={() => setShowTokenForm((prev) => !prev)}
        tokenInput={tokenInput}
        onTokenInputChange={setTokenInput}
        isConnectingToken={isConnectingToken}
        tokenError={tokenError}
        onConnectToken={handleConnectGitHubToken}
        onLogoutGitHub={handleGitHubLogout}
        repoUrl={repoUrl}
        onRepoUrlChange={setRepoUrl}
        maxRetries={maxRetries}
        onMaxRetriesChange={setMaxRetries}
        autoPublish={autoPublish}
        onAutoPublishChange={setAutoPublish}
        isRunning={isRunning}
        isRepairing={isRepairing}
        jobStatus={jobStatus}
        hasResults={Boolean(bundle && healthScore && sentiment)}
        onRunPipeline={handleRunFullPipeline}
        onDownloadReport={handleDownloadAuditReport}
        errorMsg={errorMsg}
        aiWarningMsg={aiWarningMsg}
        oauthNotice={oauthNotice}
        logs={logs}
      />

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
                ["repair", "Patch, Proof Gate & PR"],
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                id={`repo-tab-${tabId}`}
                ref={(el) => {
                  tabRefs.current[tabId] = el;
                }}
                type="button"
                role="tab"
                aria-selected={activeTab === tabId}
                aria-controls={`repo-tabpanel-${tabId}`}
                tabIndex={activeTab === tabId ? 0 : -1}
                onClick={() => setActiveTab(tabId)}
                onKeyDown={(e) => handleTabKeyDown(e, tabId)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                  activeTab === tabId
                    ? "bg-sky-500 text-slate-950"
                    : "text-slate-300 hover:bg-[#162032] hover:text-slate-100"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            id={`repo-tabpanel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`repo-tab-${activeTab}`}
            className="p-4"
          >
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
                        <p className="mt-1 text-[11px] text-slate-400">{dim.rationale}</p>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-4 lg:col-span-7">
                  <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-4">
                    <h3 className="text-xs font-semibold text-slate-100">
                      Architecture &amp; Index Summary
                    </h3>
                    <dl className="mt-2.5 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                      <div>
                        <dt className="text-slate-400">Language</dt>
                        <dd className="font-mono text-slate-200">
                          {bundle.primaryLanguage ?? "Mixed"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Files Indexed</dt>
                        <dd className="font-mono text-slate-200">
                          {bundle.totalFilesScanned}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">AST Chunks</dt>
                        <dd className="font-mono text-slate-200">{bundle.chunks.length}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-400">Graph Edges</dt>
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
                            onClick={() => runRepairAndVerify(bundle, finding, false)}
                            className="ml-auto inline-flex items-center gap-1 rounded bg-sky-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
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
                        <p className="mt-1.5 text-xs text-slate-300">{finding.explanation}</p>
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
                        Trend: <strong className="uppercase">{sentiment.satisfactionTrend}</strong>{" "}
                        · {sentiment.sentimentCounts.positive} positive ·{" "}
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
                      <h4 className="font-semibold text-slate-100">Feature Requests</h4>
                      <ul className="mt-2 space-y-1 text-slate-300">
                        {sentiment.featureRequests.length > 0 ? (
                          sentiment.featureRequests.map((f, idx) => <li key={idx}>• {f}</li>)
                        ) : (
                          <li className="text-slate-400">None detected.</li>
                        )}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <RepoRepairPanel
                bundle={bundle}
                selectedFinding={selectedFinding}
                repairProposal={repairProposal}
                verification={verification}
                repairAttempts={repairAttempts}
                ghSession={ghSession}
                approvedForPublish={approvedForPublish}
                onApprovedChange={setApprovedForPublish}
                isPublishing={isPublishing}
                publishResult={publishResult}
                publishError={publishError}
                onPublish={() => {
                  if (bundle && repairProposal && verification) {
                    void handlePublishPr(bundle, repairProposal, verification, false);
                  }
                }}
                onOpenTokenForm={() => setShowTokenForm(true)}
              />
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
