"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { analyzeFailure } from "@/lib/debug/analyzer";
import {
  runAutonomousRepairLoop,
  type AutonomousProgressEvent,
} from "@/lib/debug/autonomousRepair";
import { SAMPLE_INVESTIGATION } from "@/lib/debug/sample";
import {
  signInWithGoogle,
  signOutUser,
  subscribeToAuthState,
  type AuthUserSummary,
} from "@/lib/firebase/auth";
import { getFirebaseEnvironmentStatus } from "@/lib/firebase/config";
import {
  listUserInvestigations,
  saveInvestigationToFirestore,
} from "@/lib/firebase/investigations";
import {
  listUserRepoAudits,
  saveRepoAuditToFirestore,
  type StoredRepoAuditSummary,
} from "@/lib/firebase/repoAudits";
import {
  InvestigationInputSchema,
  ProofGateResultSchema,
  type InvestigationAnalysisOutcome,
  type InvestigationInput,
  type StoredInvestigation,
} from "@/lib/schemas/investigation";
import { AuthStatusBar } from "./AuthStatusBar";
import { NewInvestigationForm } from "./NewInvestigationForm";
import { RepoWorkspace } from "./RepoWorkspace";
import { ResultsWorkspace } from "./ResultsWorkspace";
import { SidebarNav, type WorkspaceMode } from "./SidebarNav";

function createBlankInput(): InvestigationInput {
  return {
    language: "typescript",
    errorLog: "",
    sourceFiles: [
      {
        id: "file-1",
        fileName: "src/index.ts",
        content: "",
      },
    ],
    expectedBehavior: "",
  };
}

export function DashboardClient() {
  const envStatus = useMemo(() => getFirebaseEnvironmentStatus(), []);

  const [user, setUser] = useState<AuthUserSummary | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(envStatus.isConfigured);
  const [authError, setAuthError] = useState<string | null>(null);

  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("repo");
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [input, setInput] = useState<InvestigationInput>(createBlankInput);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [pipelineProgress, setPipelineProgress] =
    useState<AutonomousProgressEvent | null>(null);
  const [patchAppliedFile, setPatchAppliedFile] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<InvestigationAnalysisOutcome | null>(null);

  const [investigations, setInvestigations] = useState<StoredInvestigation[]>([]);
  const [repoAudits, setRepoAudits] = useState<StoredRepoAuditSummary[]>([]);
  const [activeInvestigationId, setActiveInvestigationId] = useState<string | null>(null);
  const lastCompletedSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (!envStatus.isConfigured) {
      return;
    }

    const unsubscribe = subscribeToAuthState(
      (nextUser) => {
        setUser(nextUser);
        setAuthLoading(false);
      },
      (error) => {
        setAuthError(error.message);
        setAuthLoading(false);
      }
    );

    return unsubscribe;
  }, [envStatus.isConfigured]);

  useEffect(() => {
    if (!envStatus.isConfigured || !user) {
      return;
    }

    let cancelled = false;
    Promise.all([
      listUserInvestigations(user.uid),
      listUserRepoAudits(user.uid),
    ])
      .then(([items, audits]) => {
        if (!cancelled) {
          setInvestigations(items);
          setRepoAudits(audits);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setAuthError(
            error instanceof Error
              ? error.message
              : "Failed to load saved workspace records from Firestore."
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [envStatus.isConfigured, user]);

  async function handleSignIn() {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : "Unable to sign in with Google."
      );
    }
  }

  async function handleSignOut() {
    setAuthError(null);
    try {
      await signOutUser();
      setInvestigations([]);
      setRepoAudits([]);
      setActiveInvestigationId(null);
    } catch (error) {
      setAuthError(
        error instanceof Error ? error.message : "Unable to sign out."
      );
    }
  }

  function handleNewInvestigation() {
    setActiveInvestigationId(null);
    setInput(createBlankInput());
    setValidationError(null);
    setAnalysisError(null);
    setOutcome(null);
    setPipelineProgress(null);
    setPatchAppliedFile(null);
  }

  function handleSelectInvestigation(item: StoredInvestigation) {
    setActiveInvestigationId(item.id);
    setInput(item.input);
    setOutcome(item.analysis ?? null);
    setValidationError(null);
    setAnalysisError(null);
    setPipelineProgress(null);
    setPatchAppliedFile(null);
  }

  function handleApplyPatchToWorkspace(targetFile: string, patchedCode: string) {
    setInput((prev) => ({
      ...prev,
      sourceFiles: prev.sourceFiles.map((file) =>
        file.fileName === targetFile ? { ...file, content: patchedCode } : file
      ),
    }));
    setPatchAppliedFile(targetFile);
    lastCompletedSignatureRef.current = null;
  }

  async function handleAnalyzeSubmit() {
    if (isAnalyzing) {
      return;
    }

    setValidationError(null);
    setAnalysisError(null);
    setPatchAppliedFile(null);

    const parsed = InvestigationInputSchema.safeParse(input);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      setValidationError(firstIssue?.message ?? "Please review the form inputs.");
      return;
    }

    const requestSignature = JSON.stringify(parsed.data);
    if (
      lastCompletedSignatureRef.current === requestSignature &&
      outcome !== null &&
      !analysisError
    ) {
      return;
    }

    setIsAnalyzing(true);
    setPipelineProgress({
      stage: "submit",
      attempt: 1,
      maxAttempts: 3,
      message: "Validated JS/TS input and error log.",
    });

    try {
      const resultOutcome = await runAutonomousRepairLoop(parsed.data, {
        onProgress: (event) => setPipelineProgress(event),
        analyze: (reqInput, revisionFeedback) =>
          analyzeFailure(reqInput, { revisionFeedback }),
        verifyPatch: async (reqInput, diagnosis) => {
          try {
            const verifyResponse = await fetch("/api/verify-patch", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                input: reqInput,
                diagnosis,
              }),
            });
            if (!verifyResponse.ok) return null;
            const verifiedJson: unknown = await verifyResponse.json();
            const parsedGate = ProofGateResultSchema.safeParse(verifiedJson);
            return parsedGate.success ? parsedGate.data : null;
          } catch {
            return null;
          }
        },
      });

      setOutcome(resultOutcome);
      lastCompletedSignatureRef.current = requestSignature;

      if (envStatus.isConfigured && user) {
        try {
          const saved = await saveInvestigationToFirestore({
            ownerUid: user.uid,
            input: parsed.data,
            analysis: resultOutcome,
          });
          setInvestigations((prev) => [saved, ...prev]);
          setActiveInvestigationId(saved.id);
        } catch (saveError) {
          setAuthError(
            saveError instanceof Error
              ? `Analysis completed, but saving to Firestore failed: ${saveError.message}`
              : "Analysis completed, but saving to Firestore failed."
          );
        }
      } else {
        const localRecord: StoredInvestigation = {
          id: `local-${Date.now()}`,
          ownerUid: "local-dev",
          createdAt: new Date().toISOString(),
          mode: "local-dev",
          input: parsed.data,
          analysis: resultOutcome,
        };
        setInvestigations((prev) => [localRecord, ...prev]);
        setActiveInvestigationId(localRecord.id);
      }
    } catch (error) {
      setAnalysisError(
        error instanceof Error
          ? error.message
          : "Unexpected error while analyzing failure."
      );
    } finally {
      setIsAnalyzing(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-1 bg-[#0b0f17] text-[#e6edf7]">
      <SidebarNav
        workspaceMode={workspaceMode}
        onSelectWorkspaceMode={setWorkspaceMode}
        isOpenMobile={isSidebarOpen}
        onCloseMobile={() => setIsSidebarOpen(false)}
        onNewInvestigation={handleNewInvestigation}
        investigations={investigations}
        repoAudits={repoAudits}
        activeInvestigationId={activeInvestigationId}
        onSelectInvestigation={(item) => {
          setWorkspaceMode("snippet");
          handleSelectInvestigation(item);
        }}
        envStatus={envStatus}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <AuthStatusBar
          user={user}
          authLoading={authLoading}
          authError={authError}
          envStatus={envStatus}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
          onOpenSidebar={() => setIsSidebarOpen(true)}
        />

        <main className="flex-1 p-4 lg:p-6">
          <div className={workspaceMode === "repo" ? "block" : "hidden"}>
            <RepoWorkspace
              onAuditCompleted={(summary) => {
                if (envStatus.isConfigured && user) {
                  saveRepoAuditToFirestore({
                    ...summary,
                    ownerUid: user.uid,
                  })
                    .then((saved) => {
                      setRepoAudits((prev) => [saved, ...prev]);
                    })
                    .catch((err) => {
                      setAuthError(
                        err instanceof Error
                          ? `Repo audit finished, but Firestore save failed: ${err.message}`
                          : "Repo audit finished, but Firestore save failed."
                      );
                    });
                } else {
                  setRepoAudits((prev) => [
                    {
                      ...summary,
                      id: `local-repo-${Date.now()}`,
                      ownerUid: user?.uid ?? "local-dev",
                      createdAt: new Date().toISOString(),
                    },
                    ...prev,
                  ]);
                }
              }}
            />
          </div>
          {workspaceMode === "snippet" ? (
            <div className="mx-auto grid max-w-7xl grid-cols-1 gap-5 xl:grid-cols-12">
              <div className="xl:col-span-6">
                <NewInvestigationForm
                  value={input}
                  onChange={setInput}
                  onSubmit={handleAnalyzeSubmit}
                  onLoadSample={() => {
                    setInput({
                      ...SAMPLE_INVESTIGATION,
                      sourceFiles: SAMPLE_INVESTIGATION.sourceFiles.map((f) => ({
                        ...f,
                      })),
                    });
                    setValidationError(null);
                    setAnalysisError(null);
                  }}
                  onReset={handleNewInvestigation}
                  isAnalyzing={isAnalyzing}
                  validationError={validationError}
                />
              </div>

              <div className="xl:col-span-6">
                <ResultsWorkspace
                  outcome={outcome}
                  isAnalyzing={isAnalyzing}
                  analysisError={analysisError}
                  pipelineProgress={pipelineProgress}
                  patchAppliedFile={patchAppliedFile}
                  onApplyPatch={handleApplyPatchToWorkspace}
                />
              </div>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
