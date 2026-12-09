import { execFile } from "child_process";
import { promisify } from "util";
import {
  applyAnchoredLineReplacement,
} from "@/lib/debug/patchUtils";
import {
  validateSyntaxWithTypeScript,
  validateTypeScriptSemantics,
} from "@/lib/debug/proofGate";
import { hasUnsafePathChars } from "@/lib/schemas/investigation";
import {
  RepoVerificationReportSchema,
  type RepoRepairProposal,
  type RepoVerificationCheck,
  type RepoVerificationReport,
  type VerificationStatus,
} from "@/lib/schemas/repository";

const execFileAsync = promisify(execFile);

async function isDockerAvailable(): Promise<boolean> {
  if (process.env.PROOFPATCH_SANDBOX_MODE !== "docker") {
    return false;
  }
  try {
    await execFileAsync("docker", ["--version"], {
      timeout: 3000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export async function verifyRepositoryRepair(params: {
  proposal: RepoRepairProposal;
  fileContents: Record<string, string>;
  packageDependencies?: string[];
}): Promise<RepoVerificationReport> {
  const { proposal, fileContents } = params;
  const verifiedAt = new Date().toISOString();
  const patch = proposal.patch;
  const checks: RepoVerificationCheck[] = [];

  if (
    hasUnsafePathChars(patch.filePath) ||
    hasUnsafePathChars(proposal.regressionTest.testFilePath)
  ) {
    checks.push({
      id: "syntax",
      label: "Syntax & path safety",
      status: "FAILED",
      detail: "Rejected unsafe or path-traversal file path.",
    });
    return RepoVerificationReportSchema.parse({
      overallStatus: "FAILED",
      sandboxMode: "static-only",
      summary: "Verification failed: unsafe file path rejected.",
      checks,
      isolatedPatchedFiles: {},
      verifiedAt,
    });
  }

  const originalContent = fileContents[patch.filePath];
  if (typeof originalContent !== "string") {
    checks.push({
      id: "syntax",
      label: "Syntax & patch anchor",
      status: "FAILED",
      detail: `Target file '${patch.filePath}' does not exist in indexed repository.`,
    });
    return RepoVerificationReportSchema.parse({
      overallStatus: "FAILED",
      sandboxMode: "static-only",
      summary: `Verification failed: target file '${patch.filePath}' not found.`,
      checks,
      isolatedPatchedFiles: {},
      verifiedAt,
    });
  }

  const lines = originalContent.replace(/\r\n/g, "\n").split("\n");
  if (
    patch.startLine < 1 ||
    patch.endLine < patch.startLine ||
    patch.endLine > lines.length
  ) {
    checks.push({
      id: "syntax",
      label: "Syntax & patch anchor",
      status: "FAILED",
      detail: `Patch line range L${patch.startLine}-L${patch.endLine} is out of bounds (${lines.length} lines).`,
    });
    return RepoVerificationReportSchema.parse({
      overallStatus: "FAILED",
      sandboxMode: "static-only",
      summary: "Verification failed: patch line range is out of bounds.",
      checks,
      isolatedPatchedFiles: {},
      verifiedAt,
    });
  }

  const slice = lines.slice(patch.startLine - 1, patch.endLine).join("\n").trim();
  if (slice !== patch.originalCode.replace(/\r\n/g, "\n").trim()) {
    checks.push({
      id: "syntax",
      label: "Syntax & patch anchor",
      status: "FAILED",
      detail: `Original anchor at L${patch.startLine}-L${patch.endLine} does not match repository file.`,
    });
    return RepoVerificationReportSchema.parse({
      overallStatus: "FAILED",
      sandboxMode: "static-only",
      summary: "Verification failed: original patch anchor mismatch.",
      checks,
      isolatedPatchedFiles: {},
      verifiedAt,
    });
  }

  const patchedFileContent = applyAnchoredLineReplacement({
    originalContent,
    startLine: patch.startLine,
    endLine: patch.endLine,
    replacement: patch.proposedReplacement,
  });

  const isolatedPatchedFiles: Record<string, string> = {
    [patch.filePath]: patchedFileContent,
    [proposal.regressionTest.testFilePath]: proposal.regressionTest.testCode,
  };

  // 1. Syntax check (patched file + generated regression test)
  const codeSyntax = validateSyntaxWithTypeScript(patch.filePath, patchedFileContent);
  const testSyntax = validateSyntaxWithTypeScript(
    proposal.regressionTest.testFilePath,
    proposal.regressionTest.testCode
  );
  const syntaxValid = codeSyntax.valid && testSyntax.valid;
  const syntaxErrors = [...codeSyntax.diagnostics, ...testSyntax.diagnostics];

  checks.push({
    id: "syntax",
    label: "Syntax validation",
    status: syntaxValid ? "VERIFIED" : "FAILED",
    detail: syntaxValid
      ? "Patched file and regression test passed TypeScript/JS syntax parsing."
      : syntaxErrors[0] ?? "Syntax error detected.",
    output: syntaxErrors.length > 0 ? syntaxErrors.join("\n") : undefined,
  });

  // 2. Type checking (strict in-memory TS program)
  const sourceInputs = Object.entries(fileContents).map(([fileName, content], i) => ({
    id: `repo-file-${i}`,
    fileName,
    content,
  }));
  const semantic = validateTypeScriptSemantics(
    patch.filePath,
    patchedFileContent,
    sourceInputs
  );

  checks.push({
    id: "typecheck",
    label: "TypeScript strict check",
    status: semantic.valid ? "VERIFIED" : "FAILED",
    detail: semantic.valid
      ? "TypeScript strict semantic check passed with 0 errors."
      : semantic.diagnostics[0] ?? "TypeScript semantic check failed.",
    output:
      semantic.diagnostics.length > 0
        ? semantic.diagnostics.join("\n")
        : undefined,
  });

  // 3. Static lint & no-op check on patched code
  const lintWarnings: string[] = [];
  if (
    patch.originalCode.replace(/\r\n/g, "\n").trim() ===
    patch.proposedReplacement.replace(/\r\n/g, "\n").trim()
  ) {
    lintWarnings.push(
      "Proposed replacement is identical to original code (no-op placeholder patch)."
    );
  }
  if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(patchedFileContent)) {
    lintWarnings.push("Empty catch block detected in patched file.");
  }
  if (/console\.log\s*\(/.test(patch.proposedReplacement)) {
    lintWarnings.push("console.log statement introduced in proposed replacement.");
  }
  checks.push({
    id: "lint",
    label: "Static lint check",
    status: lintWarnings.length === 0 ? "VERIFIED" : "NEEDS REVIEW",
    detail:
      lintWarnings.length === 0
        ? "No static lint anti-patterns in patched code."
        : lintWarnings.join(" "),
  });

  // 4. Dependency & security pattern check
  const securityIssues: string[] = [];
  if (/\b(?:eval|Function)\s*\(/.test(patchedFileContent)) {
    securityIssues.push("Dynamic eval()/new Function() present in patched code.");
  }
  if (/dangerouslySetInnerHTML/.test(patch.proposedReplacement)) {
    securityIssues.push("Proposed replacement introduces dangerouslySetInnerHTML.");
  }
  if (/AIzaSy|BEGIN PRIVATE KEY|ghp_[A-Za-z0-9]{20,}/.test(patchedFileContent)) {
    securityIssues.push("Potential hardcoded secret literal detected.");
  }

  checks.push({
    id: "dependency_security",
    label: "Dependency & security check",
    status: securityIssues.length === 0 ? "VERIFIED" : "FAILED",
    detail:
      securityIssues.length === 0
        ? "No unsafe execution or hardcoded secret patterns detected."
        : securityIssues.join(" "),
  });

  // 5. Runtime sandbox checks (never executed on host server!)
  const dockerReady = await isDockerAvailable();
  const sandboxMode: "static-only" | "docker" = dockerReady ? "docker" : "static-only";
  const runtimeReason = dockerReady
    ? "Docker sandbox enabled, but repository dependency installation/execution is skipped for unconfigured workspace image."
    : "Isolated container sandbox (Docker) is not installed/enabled on this server; untrusted repository code is never executed on the main host.";

  for (const runtimeId of [
    "unit_tests",
    "integration_tests",
    "regression_tests",
    "build",
  ] as const) {
    const labelMap = {
      unit_tests: "Unit tests",
      integration_tests: "Integration tests",
      regression_tests: "Regression tests",
      build: "Build validation",
    };
    checks.push({
      id: runtimeId,
      label: labelMap[runtimeId],
      status: "NOT EXECUTED",
      detail: runtimeReason,
    });
  }

  const hasFailure = checks.some((c) => c.status === "FAILED");
  const hasNeedsReview = checks.some((c) => c.status === "NEEDS REVIEW");
  const overallStatus: VerificationStatus = hasFailure
    ? "FAILED"
    : hasNeedsReview
      ? "NEEDS REVIEW"
      : "VERIFIED";

  const summary =
    overallStatus === "VERIFIED"
      ? "Static syntax, strict TypeScript typecheck, lint, and security checks VERIFIED. Runtime tests & build remain NOT EXECUTED (no host execution)."
      : overallStatus === "NEEDS REVIEW"
        ? "Patch requires human review due to lint warning; runtime tests NOT EXECUTED."
        : "Verification FAILED on static syntax, typecheck, or security checks.";

  return RepoVerificationReportSchema.parse({
    overallStatus,
    sandboxMode,
    summary,
    checks,
    isolatedPatchedFiles,
    verifiedAt,
  });
}
