"use client";

import {
  AlertTriangle,
  Download,
  FolderGit2,
  Loader2,
  Play,
} from "lucide-react";
import type { RepoJobStatus } from "@/lib/schemas/repository";

export interface GitHubSessionInfo {
  configured: boolean;
  missingKeys: string[];
  authenticated: boolean;
  login: string | null;
  avatarUrl: string | null;
}

interface RepoConnectionHeaderProps {
  ghSession: GitHubSessionInfo | null;
  showTokenForm: boolean;
  onToggleTokenForm: () => void;
  tokenInput: string;
  onTokenInputChange: (val: string) => void;
  isConnectingToken: boolean;
  tokenError: string | null;
  onConnectToken: (e: React.FormEvent) => void;
  onLogoutGitHub: () => void;
  repoUrl: string;
  onRepoUrlChange: (val: string) => void;
  maxRetries: number;
  onMaxRetriesChange: (val: number) => void;
  autoPublish: boolean;
  onAutoPublishChange: (val: boolean) => void;
  isRunning: boolean;
  isRepairing: boolean;
  jobStatus: RepoJobStatus;
  hasResults: boolean;
  onRunPipeline: (e: React.FormEvent) => void;
  onDownloadReport: () => void;
  errorMsg: string | null;
  aiWarningMsg: string | null;
  oauthNotice: string | null;
  logs: string[];
}

export function RepoConnectionHeader({
  ghSession,
  showTokenForm,
  onToggleTokenForm,
  tokenInput,
  onTokenInputChange,
  isConnectingToken,
  tokenError,
  onConnectToken,
  onLogoutGitHub,
  repoUrl,
  onRepoUrlChange,
  maxRetries,
  onMaxRetriesChange,
  autoPublish,
  onAutoPublishChange,
  isRunning,
  isRepairing,
  jobStatus,
  hasResults,
  onRunPipeline,
  onDownloadReport,
  errorMsg,
  aiWarningMsg,
  oauthNotice,
  logs,
}: RepoConnectionHeaderProps) {
  return (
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
                onClick={onLogoutGitHub}
                className="rounded-md border border-[#2a3952] bg-[#162032] px-2.5 py-1 text-xs text-slate-200 hover:bg-[#1e2c44] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                Disconnect GitHub
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {ghSession?.configured ? (
                <a
                  href="/api/auth/github/login"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3952] bg-[#162032] px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-[#1e2c44] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <FolderGit2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Connect GitHub OAuth
                </a>
              ) : null}
              <button
                type="button"
                onClick={onToggleTokenForm}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3952] bg-[#162032] px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-[#1e2c44] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <FolderGit2 className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                {showTokenForm ? "Hide GitHub Token" : "Connect GitHub Token"}
              </button>
            </div>
          )}
        </div>
      </div>

      {oauthNotice ? (
        <div
          role="status"
          className="mt-3 rounded border border-sky-500/35 bg-sky-950/30 px-3 py-2 text-xs text-sky-200"
        >
          {oauthNotice}
        </div>
      ) : null}

      {showTokenForm && !ghSession?.authenticated ? (
        <form
          onSubmit={onConnectToken}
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
              onChange={(e) => onTokenInputChange(e.target.value)}
              placeholder="ghp_... or github_pat_..."
              className="min-w-0 flex-1 rounded border border-[#233046] bg-[#111827] px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
              required
            />
            <button
              type="submit"
              disabled={isConnectingToken}
              className="rounded bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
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

      <form onSubmit={onRunPipeline} className="mt-4 flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="github-repo-url" className="sr-only">
            GitHub Repository URL
          </label>
          <input
            id="github-repo-url"
            type="text"
            value={repoUrl}
            onChange={(e) => onRepoUrlChange(e.target.value)}
            placeholder="https://github.com/owner/repository (or owner/repo)"
            className="min-w-0 flex-1 rounded-md border border-[#233046] bg-[#0b0f17] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none"
            required
          />
          <button
            type="submit"
            disabled={isRunning || isRepairing}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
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
              onChange={(e) => onMaxRetriesChange(Number(e.target.value))}
              className="rounded border border-[#233046] bg-[#0b0f17] px-2 py-1 text-xs text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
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
              onChange={(e) => onAutoPublishChange(e.target.checked)}
              className="rounded border-[#233046] bg-[#0b0f17] focus-visible:ring-2 focus-visible:ring-sky-400"
            />
            <span>Auto-publish PR if VERIFIED (requires GitHub auth)</span>
          </label>

          {hasResults ? (
            <button
              type="button"
              onClick={onDownloadReport}
              className="ml-auto inline-flex items-center gap-1.5 rounded border border-[#2a3952] bg-[#162032] px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-[#1e2c44] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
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
          <div
            aria-live="polite"
            className="max-h-24 overflow-y-auto font-mono text-[11px] text-slate-300"
          >
            {logs.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}
