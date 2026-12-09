"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CheckSquare,
  Copy,
  Download,
  Eye,
  FileCode2,
  FileDiff,
  FlaskConical,
  HelpCircle,
  History,
  Info,
  SearchCheck,
  ShieldCheck,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import type { AutonomousProgressEvent } from "@/lib/debug/autonomousRepair";
import {
  sanitizePatchExportFileName,
  sanitizeTestExportFileName,
} from "@/lib/debug/patchUtils";
import type {
  InvestigationAnalysisOutcome,
  PipelineStageId,
  ProofGateStatus,
} from "@/lib/schemas/investigation";

interface ResultsWorkspaceProps {
  outcome: InvestigationAnalysisOutcome | null;
  isAnalyzing: boolean;
  analysisError: string | null;
  pipelineProgress?: AutonomousProgressEvent | null;
  patchAppliedFile?: string | null;
  onApplyPatch?: (targetFile: string, patchedCode: string) => void;
}

const PIPELINE_STAGES: Array<{ id: PipelineStageId; label: string }> = [
  { id: "submit", label: "Submit Error" },
  { id: "investigation", label: "AI Investigation" },
  { id: "root-cause", label: "Root Cause" },
  { id: "auto-patch", label: "Auto Patch" },
  { id: "testing", label: "Testing" },
  { id: "verified", label: "Verified Result" },
];

const WORKFLOW_PLACEHOLDERS = [
  {
    id: "failure-analysis",
    title: "Failure Summary & Evidence",
    description:
      "Verified stack frames, source line quotations (Lstart-Lend), and affected symbols.",
    icon: Terminal,
  },
  {
    id: "root-cause",
    title: "Root Cause & Confidence",
    description:
      "Evidence-backed explanation, severity, confidence, assumptions, and limitations.",
    icon: SearchCheck,
  },
  {
    id: "code-patch",
    title: "Minimal Patch & Diff Viewer",
    description:
      "Original code, proposed replacement, downloadable diff, and explicit Apply Patch.",
    icon: FileDiff,
  },
  {
    id: "proof-gate",
    title: "Proof Gate & Self-Verification",
    description:
      "Independent deterministic check of anchors, evidence, and TypeScript/JS compatibility.",
    icon: ShieldCheck,
  },
  {
    id: "regression-test",
    title: "Regression Test Plan (Vitest)",
    description:
      "Targeted edge cases, test specifications, and downloadable Vitest skeleton.",
    icon: FlaskConical,
  },
];

const SEVERITY_BADGE: Record<string, string> = {
  critical: "border-rose-500/40 bg-rose-500/15 text-rose-200",
  high: "border-orange-500/40 bg-orange-500/15 text-orange-200",
  medium: "border-amber-500/40 bg-amber-500/15 text-amber-200",
  low: "border-slate-500/40 bg-slate-500/15 text-slate-200",
};

const PROOF_GATE_BADGE: Record<ProofGateStatus, string> = {
  VERIFIED: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  REJECTED: "border-rose-500/40 bg-rose-500/15 text-rose-200",
  "NEEDS REVIEW": "border-amber-500/40 bg-amber-500/15 text-amber-200",
  "SYNTAX FAILED": "border-rose-500/40 bg-rose-500/15 text-rose-200",
  "NOT EXECUTED": "border-slate-500/40 bg-slate-500/15 text-slate-200",
};

function triggerTextDownload(fileName: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function ResultsWorkspace({
  outcome,
  isAnalyzing,
  analysisError,
  pipelineProgress = null,
  patchAppliedFile = null,
  onApplyPatch,
}: ResultsWorkspaceProps) {
  const [copiedTest, setCopiedTest] = useState(false);
  const [showFullPatchedPreview, setShowFullPatchedPreview] = useState(false);
  const [confirmingApply, setConfirmingApply] = useState(false);

  async function handleCopyTestCode(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedTest(true);
      setTimeout(() => setCopiedTest(false), 1800);
    } catch {
      setCopiedTest(false);
    }
  }

  const activeStageId: PipelineStageId | null = pipelineProgress
    ? pipelineProgress.stage
    : outcome
      ? "verified"
      : null;
  const activeStageIndex = activeStageId
    ? PIPELINE_STAGES.findIndex((s) => s.id === activeStageId)
    : -1;

  return (
    <section
      aria-labelledby="results-workspace-heading"
      className="flex flex-col rounded-lg border border-[#233046] bg-[#111827]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#233046] px-4 py-3">
        <div>
          <h2
            id="results-workspace-heading"
            className="text-sm font-semibold text-slate-100"
          >
            Autonomous Repair &amp; Verification
          </h2>
          <p className="text-xs text-slate-400">
            Submit Error → AI Investigation → Root Cause → Auto Patch → Testing → Verified Result
          </p>
        </div>

        {outcome ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium ${
                outcome.mode === "firebase-ai"
                  ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                  : "border border-amber-500/30 bg-amber-500/10 text-amber-200"
              }`}
            >
              {outcome.mode === "firebase-ai"
                ? "Firebase AI Logic (Gemini)"
                : "Local Dev Placeholder"}
            </span>
            {outcome.mode === "firebase-ai" ? (
              <span
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] ${
                  outcome.appCheckProtected
                    ? "border border-sky-500/30 bg-sky-500/10 text-sky-200"
                    : "border border-amber-500/30 bg-amber-500/10 text-amber-200"
                }`}
              >
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                {outcome.appCheckProtected ? "App Check" : "No App Check"}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div
        aria-label="Autonomous workflow progress"
        className="border-b border-[#233046] bg-[#0d1422] px-4 py-2.5"
      >
        <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
          {PIPELINE_STAGES.map((stage, idx) => {
            const isComplete =
              activeStageIndex > idx ||
              (!isAnalyzing && outcome !== null && activeStageIndex === idx);
            const isCurrent = isAnalyzing && activeStageIndex === idx;
            return (
              <li
                key={stage.id}
                className={`flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[10px] ${
                  isCurrent
                    ? "border-sky-400/60 bg-sky-500/15 text-sky-200"
                    : isComplete
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                      : "border-[#233046] bg-[#0b0f17] text-slate-400"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    isCurrent
                      ? "animate-pulse bg-sky-400"
                      : isComplete
                        ? "bg-emerald-400"
                        : "bg-slate-600"
                  }`}
                />
                <span className="truncate">{stage.label}</span>
              </li>
            );
          })}
        </ol>
        {pipelineProgress ? (
          <p className="mt-1.5 text-[11px] text-slate-300" aria-live="polite">
            Attempt {pipelineProgress.attempt}/{pipelineProgress.maxAttempts}:{" "}
            {pipelineProgress.message}
          </p>
        ) : null}
      </div>

      <div className="flex-1 p-4" aria-live="polite">
        {analysisError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200"
          >
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-rose-100">Analysis failed</p>
              <p className="mt-1">{analysisError}</p>
            </div>
          </div>
        ) : isAnalyzing ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-md border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
              <span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />
              {pipelineProgress?.message ??
                "Extracting structured context, running diagnosis, and verifying Proof Gate…"}
            </div>
            {WORKFLOW_PLACEHOLDERS.map((stage) => (
              <div
                key={stage.id}
                className="rounded-md border border-[#233046] bg-[#0b0f17] p-4"
              >
                <div className="h-4 w-40 animate-pulse rounded bg-[#1c283d]" />
                <div className="mt-3 h-3 w-full animate-pulse rounded bg-[#162032]" />
                <div className="mt-2 h-3 w-4/5 animate-pulse rounded bg-[#162032]" />
              </div>
            ))}
          </div>
        ) : !outcome ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5 rounded-md border border-[#233046] bg-[#0b0f17] px-3.5 py-3 text-xs text-slate-300">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
              <p>
                Submit an error log and JS/TS source file on the left to start autonomous investigation, patch generation, Proof Gate verification, and regression test generation.
              </p>
            </div>

            {WORKFLOW_PLACEHOLDERS.map((stage) => {
              const Icon = stage.icon;
              return (
                <div
                  key={stage.id}
                  className="rounded-md border border-dashed border-[#26354d] bg-[#0b0f17]/70 p-3.5"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                    <Icon className="h-4 w-4 text-sky-400" aria-hidden="true" />
                    <span>{stage.title}</span>
                    <span className="ml-auto font-mono text-[10px] text-slate-400">
                      Awaiting input
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-slate-400">{stage.description}</p>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-4">
            {outcome.mode === "local-dev-placeholder" ? (
              <div className="flex items-start gap-2.5 rounded-md border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold">
                    Local Development Mode — Real Firebase AI Logic is not active
                  </p>
                  <p className="mt-1 text-amber-200/90">
                    Firebase environment variables are not configured. Displaying a deterministic local preview without calling Gemini.
                  </p>
                </div>
              </div>
            ) : null}

            {outcome.proofGate ? (
              <section
                aria-label="Proof Gate verification"
                className="rounded-md border border-[#2a3952] bg-[#0d1422] p-3.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-slate-100">
                    Proof Gate Verification
                  </h3>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span
                      className={`rounded border px-2 py-0.5 font-semibold ${
                        PROOF_GATE_BADGE[outcome.proofGate.status]
                      }`}
                    >
                      {outcome.proofGate.status}
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 ${
                        PROOF_GATE_BADGE[outcome.proofGate.regressionTestStatus]
                      }`}
                    >
                      Tests: {outcome.proofGate.regressionTestStatus}
                    </span>
                  </div>
                </div>

                <p className="mt-2 text-xs text-slate-300">
                  {outcome.proofGate.summary}
                </p>

                <ul className="mt-2.5 space-y-1.5 text-xs">
                  {outcome.proofGate.checks.map((check) => (
                    <li
                      key={check.id}
                      className="flex items-start gap-2 rounded bg-[#111827] px-2.5 py-1.5"
                    >
                      {check.passed ? (
                        <CheckCircle2
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <XCircle
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400"
                          aria-hidden="true"
                        />
                      )}
                      <div>
                        <span className="font-medium text-slate-200">
                          {check.label}:
                        </span>{" "}
                        <span className="text-slate-400">{check.detail}</span>
                      </div>
                    </li>
                  ))}
                </ul>

                {outcome.proofGate.syntaxDiagnostics.length > 0 ||
                outcome.proofGate.semanticDiagnostics.length > 0 ? (
                  <div className="mt-2.5 rounded border border-rose-500/30 bg-rose-950/30 p-2.5 font-mono text-[11px] text-rose-200">
                    {[
                      ...outcome.proofGate.syntaxDiagnostics,
                      ...outcome.proofGate.semanticDiagnostics,
                    ].map((diag, idx) => (
                      <div key={idx}>{diag}</div>
                    ))}
                  </div>
                ) : null}
              </section>
            ) : null}

            {outcome.repairHistory && outcome.repairHistory.length > 0 ? (
              <section
                aria-label="Self-verification attempt history"
                className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                  <History className="h-4 w-4 text-sky-400" aria-hidden="true" />
                  <span>
                    Self-Verification Attempts ({outcome.repairHistory.length})
                  </span>
                </div>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {outcome.repairHistory.map((item) => (
                    <li
                      key={item.attempt}
                      className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#111827] px-2.5 py-1.5"
                    >
                      <span className="font-mono text-[11px] text-slate-300">
                        Attempt #{item.attempt}
                      </span>
                      <span className="flex-1 truncate text-slate-400">
                        {item.summary}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                          PROOF_GATE_BADGE[item.proofGateStatus]
                        }`}
                      >
                        {item.proofGateStatus}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {outcome.result.status === "inconclusive" ? (
              <div className="flex items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-100">
                <HelpCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-semibold">Inconclusive Diagnosis</p>
                  <p className="mt-0.5 text-amber-200/90">
                    Evidence was insufficient or unverified; review limitations and supply missing source files before applying any change.
                  </p>
                </div>
              </div>
            ) : null}

            <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-100">
                <Terminal className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <span>Failure Summary</span>
                <div className="ml-auto flex items-center gap-1.5 font-mono text-[11px]">
                  <span
                    className={`rounded border px-1.5 py-0.5 uppercase ${
                      SEVERITY_BADGE[outcome.result.severity] ?? SEVERITY_BADGE.medium
                    }`}
                  >
                    {outcome.result.severity}
                  </span>
                  <span className="rounded bg-[#162032] px-2 py-0.5 text-slate-300">
                    Confidence: {outcome.result.confidence}
                  </span>
                </div>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                {outcome.result.failureSummary}
              </p>
              {outcome.context && outcome.context.missingSourceFiles.length > 0 ? (
                <p className="mt-2 text-[11px] text-amber-300">
                  Missing source files referenced in stack trace:{" "}
                  <span className="font-mono">
                    {outcome.context.missingSourceFiles.join(", ")}
                  </span>
                </p>
              ) : null}
            </div>

            <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <SearchCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <span>Root Cause &amp; Affected Files</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">
                {outcome.result.rootCause}
              </p>
              {outcome.result.affectedFiles.length > 0 ? (
                <ul className="mt-2.5 space-y-1 text-xs">
                  {outcome.result.affectedFiles.map((af) => (
                    <li
                      key={af.filePath}
                      className="flex flex-wrap items-center gap-2 rounded bg-[#111827] px-2.5 py-1.5 font-mono text-[11px] text-slate-200"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>{af.filePath}</span>
                      {af.functions.length > 0 ? (
                        <span className="text-slate-400">
                          ({af.functions.join(", ")})
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <FileCode2 className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <span>Evidence Panel ({outcome.result.evidence.length})</span>
              </div>
              {outcome.result.evidence.length === 0 ? (
                <p className="mt-2 text-xs text-slate-400">
                  No verified source quotations available.
                </p>
              ) : (
                <ul className="mt-2.5 space-y-2.5">
                  {outcome.result.evidence.map((ev, idx) => (
                    <li
                      key={`${ev.filePath}-${ev.startLine}-${idx}`}
                      className="rounded border border-[#233046] bg-[#111827] p-2.5"
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] text-sky-300">
                        <span>{ev.filePath}</span>
                        <span>
                          L{ev.startLine}–L{ev.endLine}
                        </span>
                      </div>
                      <pre className="mt-1.5 overflow-x-auto rounded bg-[#080c12] p-2 font-mono text-[11px] text-slate-200">
                        <code>{ev.quotation}</code>
                      </pre>
                      <p className="mt-1.5 text-xs text-slate-300">{ev.relevance}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-100">
                <FileDiff className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span>Code-Diff Viewer (Proposed Fix)</span>
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] text-slate-400">
                    {outcome.result.suggestedFix.targetFile} (L
                    {outcome.result.suggestedFix.startLine}–L
                    {outcome.result.suggestedFix.endLine})
                  </span>
                  {outcome.proofGate?.isolatedPatchedPreview ? (
                    <button
                      type="button"
                      onClick={() =>
                        setShowFullPatchedPreview((prev) => !prev)
                      }
                      className="inline-flex items-center gap-1 rounded border border-[#2a3952] bg-[#162032] px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-[#1e2c44]"
                    >
                      <Eye className="h-3 w-3" aria-hidden="true" />
                      {showFullPatchedPreview ? "Hide Patch Preview" : "View Patch"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() =>
                      triggerTextDownload(
                        sanitizePatchExportFileName(
                          outcome.result.suggestedFix.targetFile
                        ),
                        outcome.result.suggestedFix.unifiedDiff
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#2a3952] bg-[#162032] px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-[#1e2c44]"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Download Patch
                  </button>
                  {onApplyPatch &&
                  outcome.proofGate?.isolatedPatchedPreview &&
                  outcome.proofGate.status !== "REJECTED" ? (
                    <button
                      type="button"
                      onClick={() => setConfirmingApply(true)}
                      className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-sky-200 transition-colors hover:bg-sky-500/25"
                    >
                      <Wrench className="h-3 w-3" aria-hidden="true" />
                      Apply Patch
                    </button>
                  ) : null}
                </div>
              </div>

              {confirmingApply &&
              onApplyPatch &&
              outcome.proofGate?.isolatedPatchedPreview ? (
                <div
                  role="alertdialog"
                  aria-label="Confirm applying patch to workspace editor"
                  className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-100"
                >
                  <span>
                    Apply proposed patch to{" "}
                    <strong className="font-mono">
                      {outcome.result.suggestedFix.targetFile}
                    </strong>{" "}
                    in your workspace editor? Original disk files are never modified.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onApplyPatch(
                          outcome.result.suggestedFix.targetFile,
                          outcome.proofGate?.isolatedPatchedPreview ?? ""
                        );
                        setConfirmingApply(false);
                      }}
                      className="rounded bg-sky-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-sky-400"
                    >
                      Confirm Apply Patch
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingApply(false)}
                      className="rounded border border-[#2a3952] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-[#162032]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              {patchAppliedFile === outcome.result.suggestedFix.targetFile ? (
                <p className="mt-2 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs text-emerald-200">
                  Patch applied to workspace input for{" "}
                  <span className="font-mono">{patchAppliedFile}</span>. Re-run analysis or download files as needed.
                </p>
              ) : null}

              <p className="mt-2 text-xs text-slate-300">
                {outcome.result.suggestedFix.summary}
              </p>

              <div className="mt-2.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                <div className="rounded border border-rose-500/25 bg-[#080c12] p-2.5">
                  <p className="mb-1.5 font-mono text-[10px] font-semibold uppercase text-rose-300">
                    Original Code
                  </p>
                  <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-200">
                    <code>{outcome.result.suggestedFix.originalCode}</code>
                  </pre>
                </div>
                <div className="rounded border border-emerald-500/25 bg-[#080c12] p-2.5">
                  <p className="mb-1.5 font-mono text-[10px] font-semibold uppercase text-emerald-300">
                    Proposed Replacement
                  </p>
                  <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-slate-200">
                    <code>{outcome.result.suggestedFix.proposedReplacement}</code>
                  </pre>
                </div>
              </div>

              <div className="mt-2.5">
                <p className="mb-1 font-mono text-[10px] font-semibold uppercase text-slate-400">
                  Unified Diff
                </p>
                <pre className="overflow-x-auto rounded border border-[#233046] bg-[#080c12] p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                  <code>{outcome.result.suggestedFix.unifiedDiff}</code>
                </pre>
              </div>

              {showFullPatchedPreview && outcome.proofGate?.isolatedPatchedPreview ? (
                <div className="mt-2.5">
                  <p className="mb-1 font-mono text-[10px] font-semibold uppercase text-sky-300">
                    Isolated Patched File Preview
                  </p>
                  <pre className="overflow-x-auto rounded border border-sky-500/30 bg-[#080c12] p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                    <code>{outcome.proofGate.isolatedPatchedPreview}</code>
                  </pre>
                </div>
              ) : null}
            </div>

            <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-100">
                <FlaskConical className="h-4 w-4 text-sky-400" aria-hidden="true" />
                <span>Regression Test Plan &amp; Export</span>
                <div className="ml-auto flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] text-slate-400">
                    {outcome.result.regressionTestPlan.testFileName}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyTestCode(
                        outcome.result.regressionTestPlan.skeletonCode
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#2a3952] bg-[#162032] px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-[#1e2c44]"
                    aria-label="Copy generated regression test code"
                  >
                    {copiedTest ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerTextDownload(
                        sanitizeTestExportFileName(
                          outcome.result.regressionTestPlan.testFileName
                        ),
                        outcome.result.regressionTestPlan.skeletonCode
                      )
                    }
                    className="inline-flex items-center gap-1 rounded border border-[#2a3952] bg-[#162032] px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-[#1e2c44]"
                    aria-label="Download generated regression tests"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Download Regression Tests
                  </button>
                </div>
              </div>

              {outcome.proofGate ? (
                <div
                  aria-label="Regression test execution status"
                  className="mt-2.5 grid grid-cols-2 gap-1.5 rounded border border-[#233046] bg-[#111827] p-2 font-mono text-[10px] sm:grid-cols-3"
                >
                  <span className="text-emerald-300">
                    Generated: {outcome.proofGate.regressionTestLifecycle.generated ? "Yes" : "No"}
                  </span>
                  <span
                    className={
                      outcome.proofGate.regressionTestLifecycle.syntaxValid
                        ? "text-emerald-300"
                        : "text-rose-300"
                    }
                  >
                    Syntax checked:{" "}
                    {outcome.proofGate.regressionTestLifecycle.syntaxChecked
                      ? outcome.proofGate.regressionTestLifecycle.syntaxValid
                        ? "Valid"
                        : "Invalid"
                      : "No"}
                  </span>
                  <span className="text-slate-300">Executed: No</span>
                  <span className="text-slate-400">Passed: N/A</span>
                  <span className="text-slate-400">Failed: N/A</span>
                  <span className="text-amber-200">Not executed (Policy)</span>
                </div>
              ) : null}

              <p className="mt-2.5 text-xs font-medium text-slate-200">
                {outcome.result.regressionTestPlan.title}
              </p>
              <p className="mt-1 text-xs text-slate-300">
                <span className="font-semibold text-slate-200">Expected behavior:</span>{" "}
                {outcome.result.regressionTestPlan.expectedBehavior}
              </p>

              {outcome.result.regressionTestPlan.testCases.length > 0 ? (
                <ul className="mt-2 space-y-1.5 text-xs">
                  {outcome.result.regressionTestPlan.testCases.map((tc, idx) => (
                    <li
                      key={idx}
                      className="rounded border border-[#233046] bg-[#111827] px-2.5 py-2"
                    >
                      <p className="font-medium text-slate-200">{tc.name}</p>
                      <p className="mt-0.5 text-slate-400">Setup: {tc.setup}</p>
                      <p className="text-slate-300">Assert: {tc.assertion}</p>
                    </li>
                  ))}
                </ul>
              ) : null}

              {outcome.result.regressionTestPlan.edgeCases.length > 0 ? (
                <div className="mt-2">
                  <p className="text-[11px] font-semibold text-slate-400">Edge cases</p>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-300">
                    {outcome.result.regressionTestPlan.edgeCases.map((edge, idx) => (
                      <li key={idx}>{edge}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <pre className="mt-2.5 overflow-x-auto rounded border border-[#233046] bg-[#080c12] p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                <code>{outcome.result.regressionTestPlan.skeletonCode}</code>
              </pre>
            </div>

            <div className="rounded-md border border-[#233046] bg-[#0b0f17] p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                <CheckSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span>Assumptions &amp; Limitations</span>
              </div>
              {outcome.result.assumptions.length > 0 ? (
                <div className="mt-2">
                  <p className="text-[11px] font-semibold text-slate-400">
                    Assumptions
                  </p>
                  <ul className="mt-1 space-y-1 text-xs text-slate-300">
                    {outcome.result.assumptions.map((item, idx) => (
                      <li key={idx}>• {item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="mt-2.5">
                <p className="text-[11px] font-semibold text-slate-400">
                  Limitations
                </p>
                <ul className="mt-1 space-y-1 text-xs text-slate-300">
                  {outcome.result.limitations.map((item, idx) => (
                    <li key={idx}>• {item}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
