"use client";

import { useEffect, useRef } from "react";
import {
  Bug,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderGit2,
  GitBranch,
  Plus,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import type { FirebaseEnvStatus } from "@/lib/firebase/config";
import type { StoredRepoAuditSummary } from "@/lib/firebase/repoAudits";
import type { StoredInvestigation } from "@/lib/schemas/investigation";

export type WorkspaceMode = "repo" | "snippet";

interface SidebarNavProps {
  workspaceMode: WorkspaceMode;
  onSelectWorkspaceMode: (mode: WorkspaceMode) => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  onNewInvestigation: () => void;
  investigations: StoredInvestigation[];
  repoAudits: StoredRepoAuditSummary[];
  activeInvestigationId: string | null;
  onSelectInvestigation: (investigation: StoredInvestigation) => void;
  envStatus: FirebaseEnvStatus;
}

const SERVICE_LABELS: Array<{
  key: keyof FirebaseEnvStatus["services"];
  label: string;
}> = [
  { key: "app", label: "Firebase App" },
  { key: "auth", label: "Firebase Auth" },
  { key: "firestore", label: "Cloud Firestore" },
  { key: "aiLogic", label: "Firebase AI Logic" },
  { key: "appCheck", label: "App Check" },
];

export function SidebarNav({
  workspaceMode,
  onSelectWorkspaceMode,
  isOpenMobile,
  onCloseMobile,
  onNewInvestigation,
  investigations,
  repoAudits,
  activeInvestigationId,
  onSelectInvestigation,
  envStatus,
}: SidebarNavProps) {
  const repoTabRef = useRef<HTMLButtonElement | null>(null);
  const snippetTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpenMobile) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onCloseMobile();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpenMobile, onCloseMobile]);

  function handleModeTabKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const nextMode: WorkspaceMode = workspaceMode === "repo" ? "snippet" : "repo";
    onSelectWorkspaceMode(nextMode);
    if (nextMode === "repo") {
      repoTabRef.current?.focus();
    } else {
      snippetTabRef.current?.focus();
    }
  }

  return (
    <>
      {isOpenMobile ? (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      ) : null}

      <aside
        aria-label="Workspace navigation"
        className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-[#233046] bg-[#0e1420] transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          isOpenMobile ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-[#233046] px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-sky-400/30 bg-sky-500/10 text-sky-400">
              <Bug className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <span className="text-sm font-semibold tracking-tight text-slate-100">
                ProofPatch
              </span>
              <span className="ml-2 rounded border border-[#2a3952] bg-[#162032] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                JS/TS
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded p-1.5 text-slate-400 hover:bg-[#172033] hover:text-slate-100 lg:hidden"
            aria-label="Close navigation drawer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2 border-b border-[#233046] p-3">
          <div
            role="tablist"
            aria-label="ProofPatch workspace mode"
            className="grid grid-cols-2 gap-1 rounded-md border border-[#233046] bg-[#0b0f17] p-1"
          >
            <button
              ref={repoTabRef}
              type="button"
              role="tab"
              aria-selected={workspaceMode === "repo"}
              tabIndex={workspaceMode === "repo" ? 0 : -1}
              onClick={() => {
                onSelectWorkspaceMode("repo");
                onCloseMobile();
              }}
              onKeyDown={handleModeTabKeyDown}
              className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                workspaceMode === "repo"
                  ? "bg-sky-500 text-slate-950"
                  : "text-slate-300 hover:text-slate-100"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              GitHub Repo
            </button>
            <button
              ref={snippetTabRef}
              type="button"
              role="tab"
              aria-selected={workspaceMode === "snippet"}
              tabIndex={workspaceMode === "snippet" ? 0 : -1}
              onClick={() => {
                onSelectWorkspaceMode("snippet");
                onCloseMobile();
              }}
              onKeyDown={handleModeTabKeyDown}
              className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                workspaceMode === "snippet"
                  ? "bg-sky-500 text-slate-950"
                  : "text-slate-300 hover:text-slate-100"
              }`}
            >
              <Bug className="h-3.5 w-3.5" aria-hidden="true" />
              Snippet
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onSelectWorkspaceMode("snippet");
              onNewInvestigation();
              onCloseMobile();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-[#2a3952] bg-[#162032] px-3 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-[#1e2c44]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Investigation
          </button>
        </div>

        <nav aria-label="Workspace history" className="flex-1 overflow-y-auto px-3 py-2">
          <h2 className="px-2 pb-2 text-xs font-semibold text-slate-400">
            Recent Repo Audits
          </h2>

          {repoAudits.length === 0 ? (
            <div className="mb-3 rounded-md border border-dashed border-[#233046] px-3 py-3 text-xs text-slate-400">
              No repository audits yet.
            </div>
          ) : (
            <ul className="mb-4 space-y-1">
              {repoAudits.map((audit) => (
                <li
                  key={audit.id}
                  className="rounded-md border border-[#233046] bg-[#131c2c] px-2.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono font-medium text-slate-200">
                      {audit.owner}/{audit.repo}
                    </span>
                    <span className="shrink-0 rounded bg-[#1a263b] px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                      {audit.healthScore}/100
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                    <span>{audit.findingsCount} findings</span>
                    {audit.verificationStatus ? (
                      <span className="font-mono text-slate-300">
                        · {audit.verificationStatus}
                      </span>
                    ) : null}
                    {audit.prUrl && audit.prNumber ? (
                      <a
                        href={audit.prUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-auto inline-flex items-center gap-0.5 text-sky-300 underline"
                      >
                        PR #{audit.prNumber}
                        <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                      </a>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h2 className="px-2 pb-2 text-xs font-semibold text-slate-400">
            Recent Investigations
          </h2>

          {investigations.length === 0 ? (
            <div className="rounded-md border border-dashed border-[#233046] px-3 py-4 text-xs text-slate-400">
              No saved investigations yet. Run an analysis to populate your workspace history.
            </div>
          ) : (
            <ul className="space-y-1">
              {investigations.map((item) => {
                const isActive = item.id === activeInvestigationId;
                const primaryFile = item.input.sourceFiles[0]?.fileName ?? "snippet.ts";
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectInvestigation(item);
                        onCloseMobile();
                      }}
                      className={`w-full rounded-md border px-2.5 py-2 text-left transition-colors ${
                        isActive
                          ? "border-sky-500/50 bg-[#172236] text-slate-100"
                          : "border-transparent text-slate-300 hover:border-[#233046] hover:bg-[#131c2c]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 truncate font-mono text-xs font-medium">
                          <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden="true" />
                          <span className="truncate">{primaryFile}</span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] uppercase text-slate-400">
                          {item.input.language === "typescript" ? "TS" : "JS"}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-400">
                        {item.input.errorLog.split(/\r?\n/)[0]}
                      </p>
                      <div className="mt-1.5 flex items-center gap-1 text-[10px] text-slate-400">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        <span>{new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                        <span className="ml-auto rounded bg-[#1a263b] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                          {item.mode === "firebase" ? "Firestore" : "Local"}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <section
          aria-label="Google services status"
          className="border-t border-[#233046] bg-[#0b101a] p-3"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-300">
              Google Integrations
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                envStatus.isConfigured
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-amber-500/15 text-amber-300"
              }`}
            >
              {envStatus.isConfigured ? (
                <>
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  Firebase Ready
                </>
              ) : (
                <>
                  <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                  Local Dev Mode
                </>
              )}
            </span>
          </div>

          <ul className="space-y-1.5 text-xs">
            {SERVICE_LABELS.map(({ key, label }) => {
              const connected = envStatus.services[key] === "connected";
              return (
                <li
                  key={key}
                  className="flex items-center justify-between text-slate-400"
                >
                  <span>{label}</span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono text-[11px] ${
                      connected ? "text-emerald-400" : "text-slate-400"
                    }`}
                  >
                    {connected ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                        Ready
                      </>
                    ) : (
                      "Awaiting config"
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </aside>
    </>
  );
}
