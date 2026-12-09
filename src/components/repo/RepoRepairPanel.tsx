"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileCode2,
  FileDiff,
  GitBranch,
  GitPullRequest,
  ShieldCheck,
  Wrench,
  XCircle,
} from "lucide-react";
import type { RepoRepairAttemptRecord } from "@/lib/repo/repairLoop";
import type {
  GitHubPublishResult,
  RepoFinding,
  RepoIndexBundle,
  RepoRepairProposal,
  RepoVerificationReport,
  VerificationStatus,
} from "@/lib/schemas/repository";
import type { GitHubSessionInfo } from "./RepoConnectionHeader";

const VERIFICATION_BADGE: Record<VerificationStatus, string> = {
  VERIFIED: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  FAILED: "border-rose-500/40 bg-rose-500/15 text-rose-200",
  "NEEDS REVIEW": "border-amber-500/40 bg-amber-500/15 text-amber-200",
  "NOT EXECUTED": "border-slate-500/40 bg-slate-500/15 text-slate-300",
};

interface RepoRepairPanelProps {
  bundle: RepoIndexBundle;
  selectedFinding: RepoFinding | null;
  repairProposal: RepoRepairProposal | null;
  verification: RepoVerificationReport | null;
  repairAttempts: RepoRepairAttemptRecord[];
  ghSession: GitHubSessionInfo | null;
  approvedForPublish: boolean;
  onApprovedChange: (approved: boolean) => void;
  isPublishing: boolean;
  publishResult: GitHubPublishResult | null;
  publishError: string | null;
  onPublish: () => void;
  onOpenTokenForm: () => void;
}

export function RepoRepairPanel({
  bundle,
  selectedFinding,
  repairProposal,
  verification,
  repairAttempts,
  ghSession,
  approvedForPublish,
  onApprovedChange,
  isPublishing,
  publishResult,
  publishError,
  onPublish,
  onOpenTokenForm,
}: RepoRepairPanelProps) {
  if (!repairProposal || !verification) {
    return (
      <p className="rounded border border-dashed border-[#233046] p-4 text-xs text-slate-400">
        Select a finding under Code Findings and click Auto-Repair &amp; Verify to generate a verified patch and Pull Request.
      </p>
    );
  }

  const canPublishStatus = verification.overallStatus === "VERIFIED";

  return (
    <div className="space-y-4">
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
        <p className="mt-2 text-xs text-slate-300">{verification.summary}</p>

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
            {repairAttempts.map((a) => `#${a.attempt}: ${a.status}`).join(" → ")}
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
        <p className="mt-2 text-xs text-slate-300">{repairProposal.rootCause}</p>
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
              className="mt-2 inline-flex items-center gap-1 font-medium text-sky-300 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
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
                  onChange={(e) => onApprovedChange(e.target.checked)}
                  className="focus-visible:ring-2 focus-visible:ring-sky-400"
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
                  !canPublishStatus
                }
                onClick={onPublish}
                className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                {isPublishing ? "Publishing PR…" : "Publish Pull Request"}
              </button>
            </div>

            {!canPublishStatus ? (
              <p className="text-xs text-amber-300">
                Publishing blocked: status is{" "}
                <strong className="font-mono">{verification.overallStatus}</strong>. Only VERIFIED non-placeholder patches can create GitHub Pull Requests.
              </p>
            ) : !ghSession?.authenticated ? (
              <p className="text-xs text-amber-300">
                GitHub authentication required to push branches and open a PR:{" "}
                <button
                  type="button"
                  onClick={onOpenTokenForm}
                  className="underline hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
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
    </div>
  );
}
