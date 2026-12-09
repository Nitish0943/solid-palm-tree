import ts from "typescript";
import {
  hasUnsafePathChars,
  ProofGateResultSchema,
  type DebugResult,
  type InvestigationInput,
  type ProofGateResult,
  type RegressionTestLifecycle,
  type SourceFileInput,
} from "@/lib/schemas/investigation";
import { normalizeStackFilePath } from "./failureIntelligence";
import { applyAnchoredLineReplacement } from "./patchUtils";

const IGNORED_PARTIAL_SNIPPET_TS_CODES = new Set<number>([
  2307, // Cannot find module (partial snippet may omit sibling modules)
  2580, // Cannot find name 'process'/'require' without @types/node
  2792, // Cannot find module with moduleResolution
]);

const libSourceCache = new Map<string, ts.SourceFile>();

function normalizeBlock(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

function findSuppliedFileExact(
  filePath: string,
  sourceFiles: SourceFileInput[]
): SourceFileInput | null {
  if (hasUnsafePathChars(filePath)) {
    return null;
  }
  const normalizedTarget = normalizeStackFilePath(filePath).path;
  if (!normalizedTarget) return null;

  return (
    sourceFiles.find(
      (file) => normalizeStackFilePath(file.fileName).path === normalizedTarget
    ) ?? null
  );
}

function countBlockOccurrences(haystack: string, needle: string): number {
  const normHaystack = haystack.replace(/\r\n/g, "\n");
  const normNeedle = needle.replace(/\r\n/g, "\n").trim();
  if (!normNeedle) return 0;

  let count = 0;
  let searchFrom = 0;
  while (searchFrom <= normHaystack.length) {
    const idx = normHaystack.indexOf(normNeedle, searchFrom);
    if (idx === -1) break;
    count += 1;
    searchFrom = idx + Math.max(1, normNeedle.length);
  }
  return count;
}

function getScriptKind(fileName: string): ts.ScriptKind {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (lower.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

export function validateSyntaxWithTypeScript(
  fileName: string,
  code: string
): { valid: boolean; diagnostics: string[] } {
  const sourceFile = ts.createSourceFile(
    fileName,
    code,
    ts.ScriptTarget.ESNext,
    true,
    getScriptKind(fileName)
  );

  const transpileResult = ts.transpileModule(code, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
      jsx: ts.JsxEmit.Preserve,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
  });

  const diagnostics = (transpileResult.diagnostics ?? [])
    .filter((diag) => diag.category === ts.DiagnosticCategory.Error)
    .map((diag) => {
      const msg = ts.flattenDiagnosticMessageText(diag.messageText, " ");
      if (diag.start !== undefined) {
        const { line, character } = sourceFile.getLineAndCharacterOfPosition(diag.start);
        return `L${line + 1}:${character + 1} (TS${diag.code}): ${msg}`;
      }
      return `TS${diag.code}: ${msg}`;
    });

  return {
    valid: diagnostics.length === 0,
    diagnostics,
  };
}

export function validateTypeScriptSemantics(
  targetFileName: string,
  patchedContent: string,
  allSourceFiles: SourceFileInput[]
): { valid: boolean; diagnostics: string[] } {
  const lower = targetFileName.toLowerCase();
  if (!lower.endsWith(".ts") && !lower.endsWith(".tsx")) {
    return { valid: true, diagnostics: [] };
  }

  const compilerOptions: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    types: [],
    lib: ["lib.es2022.d.ts"],
    skipLibCheck: true,
  };

  const virtualFiles = new Map<string, string>();
  virtualFiles.set(
    "__proofpatch_ambient.d.ts",
    "declare const console: { log: (...a: unknown[]) => void; error: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };\ndeclare const process: { env: Record<string, string | undefined> };\ndeclare const window: Record<string, unknown>;\ndeclare const document: Record<string, unknown>;\ndeclare function fetch(input: unknown, init?: unknown): Promise<Response>;\n"
  );
  for (const file of allSourceFiles) {
    virtualFiles.set(file.fileName, file.content);
  }
  virtualFiles.set(targetFileName, patchedContent);

  const host = ts.createCompilerHost(compilerOptions);
  const defaultGetSourceFile = host.getSourceFile.bind(host);

  host.fileExists = (fileName) =>
    virtualFiles.has(fileName) || ts.sys.fileExists(fileName);
  host.readFile = (fileName) =>
    virtualFiles.get(fileName) ?? ts.sys.readFile(fileName);
  host.getSourceFile = (fileName, languageVersion, ...rest) => {
    const virtual = virtualFiles.get(fileName);
    if (virtual !== undefined) {
      return ts.createSourceFile(
        fileName,
        virtual,
        languageVersion,
        true,
        getScriptKind(fileName)
      );
    }
    const cachedLib = libSourceCache.get(fileName);
    if (cachedLib) {
      return cachedLib;
    }
    const loaded = defaultGetSourceFile(fileName, languageVersion, ...rest);
    if (loaded && fileName.includes("typescript")) {
      libSourceCache.set(fileName, loaded);
    }
    return loaded;
  };

  const program = ts.createProgram(
    ["__proofpatch_ambient.d.ts", targetFileName],
    compilerOptions,
    host
  );
  const targetSf = program.getSourceFile(targetFileName);
  if (!targetSf) {
    return { valid: true, diagnostics: [] };
  }

  const diagnostics = ts
    .getPreEmitDiagnostics(program, targetSf)
    .filter(
      (diag) =>
        diag.category === ts.DiagnosticCategory.Error &&
        !IGNORED_PARTIAL_SNIPPET_TS_CODES.has(diag.code)
    )
    .map((diag) => {
      const msg = ts.flattenDiagnosticMessageText(diag.messageText, " ");
      if (diag.start !== undefined) {
        const { line, character } = targetSf.getLineAndCharacterOfPosition(diag.start);
        return `L${line + 1}:${character + 1} (TS${diag.code}): ${msg}`;
      }
      return `TS${diag.code}: ${msg}`;
    });

  return {
    valid: diagnostics.length === 0,
    diagnostics,
  };
}

function buildRegressionTestLifecycle(
  diagnosis: DebugResult
): RegressionTestLifecycle {
  const testCode = diagnosis.regressionTestPlan.skeletonCode.trim();
  const generated = testCode.length > 0;
  if (!generated) {
    return {
      generated: false,
      syntaxChecked: false,
      syntaxValid: false,
      executed: false,
      passed: false,
      failed: false,
      notExecuted: true,
      statusLabel: "Test not executed",
      syntaxDiagnostics: [],
    };
  }

  const testSyntax = validateSyntaxWithTypeScript(
    diagnosis.regressionTestPlan.testFileName,
    testCode
  );

  return {
    generated: true,
    syntaxChecked: true,
    syntaxValid: testSyntax.valid,
    executed: false,
    passed: false,
    failed: false,
    notExecuted: true,
    statusLabel: "Test syntax checked",
    syntaxDiagnostics: testSyntax.diagnostics,
  };
}

export function runProofGate(
  input: InvestigationInput,
  diagnosis: DebugResult
): ProofGateResult {
  const verifiedAt = new Date().toISOString();
  const checks: ProofGateResult["checks"] = [];
  const fix = diagnosis.suggestedFix;
  const regressionTestLifecycle = buildRegressionTestLifecycle(diagnosis);

  // 1. Path safety & referenced target file existence.
  const unsafeEvidencePath = diagnosis.evidence.find((ev) =>
    hasUnsafePathChars(ev.filePath)
  );
  if (hasUnsafePathChars(fix.targetFile) || unsafeEvidencePath) {
    const offending = unsafeEvidencePath?.filePath ?? fix.targetFile;
    checks.push({
      id: "file-exists",
      label: "Source file exists & path is safe",
      passed: false,
      detail: `Rejected unsafe file path '${offending}'.`,
    });
    return ProofGateResultSchema.parse({
      status: "REJECTED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary: "Rejected: unsafe or path-traversal file reference detected.",
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: [],
      isolatedPatchedPreview: null,
      verifiedAt,
    });
  }

  const targetFile = findSuppliedFileExact(fix.targetFile, input.sourceFiles);
  if (!targetFile) {
    checks.push({
      id: "file-exists",
      label: "Source file exists & path is safe",
      passed: false,
      detail: `Target file '${fix.targetFile}' was not found in supplied source files.`,
    });
    return ProofGateResultSchema.parse({
      status: "REJECTED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary: "Rejected: target file does not exist in supplied input.",
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: [],
      isolatedPatchedPreview: null,
      verifiedAt,
    });
  }

  checks.push({
    id: "file-exists",
    label: "Source file exists & path is safe",
    passed: true,
    detail: `Verified '${targetFile.fileName}' in supplied input.`,
  });

  // 2. Evidence quotation verification against supplied source.
  if (diagnosis.evidence.length === 0) {
    checks.push({
      id: "evidence-match",
      label: "Evidence quotations match source",
      passed: false,
      detail: "No evidence quotations were provided.",
    });
  } else {
    let evidenceInvalidReason: string | null = null;
    for (const ev of diagnosis.evidence) {
      const evFile = findSuppliedFileExact(ev.filePath, input.sourceFiles);
      if (!evFile) {
        evidenceInvalidReason = `Evidence cites missing file '${ev.filePath}'.`;
        break;
      }
      const evLines = evFile.content.replace(/\r\n/g, "\n").split("\n");
      if (ev.startLine < 1 || ev.endLine < ev.startLine || ev.endLine > evLines.length) {
        evidenceInvalidReason = `Evidence range L${ev.startLine}-L${ev.endLine} is out of bounds for '${evFile.fileName}' (${evLines.length} lines).`;
        break;
      }
      const slice = normalizeBlock(evLines.slice(ev.startLine - 1, ev.endLine).join("\n"));
      const normQuote = normalizeBlock(ev.quotation);
      if (!slice.includes(normQuote)) {
        evidenceInvalidReason = `Quotation in '${evFile.fileName}' does not match lines L${ev.startLine}-L${ev.endLine}.`;
        break;
      }
    }

    if (evidenceInvalidReason) {
      checks.push({
        id: "evidence-match",
        label: "Evidence quotations match source",
        passed: false,
        detail: evidenceInvalidReason,
      });
      return ProofGateResultSchema.parse({
        status: "REJECTED",
        regressionTestStatus: "NOT EXECUTED",
        regressionTestLifecycle,
        summary: `Rejected: ${evidenceInvalidReason}`,
        checks,
        syntaxDiagnostics: [],
        semanticDiagnostics: [],
        isolatedPatchedPreview: null,
        verifiedAt,
      });
    }

    checks.push({
      id: "evidence-match",
      label: "Evidence quotations match source",
      passed: true,
      detail: `Verified ${diagnosis.evidence.length} exact quotation(s) against source.`,
    });
  }

  // 3. File & line reference consistency.
  const targetLines = targetFile.content.replace(/\r\n/g, "\n").split("\n");
  const patchLinesInBounds =
    fix.startLine >= 1 &&
    fix.endLine >= fix.startLine &&
    fix.endLine <= targetLines.length;

  const targetMatchesAffected =
    diagnosis.affectedFiles.length === 0 ||
    diagnosis.affectedFiles.some(
      (af) => findSuppliedFileExact(af.filePath, [targetFile]) !== null
    );

  const targetMatchesEvidence =
    diagnosis.evidence.length === 0 ||
    diagnosis.evidence.some(
      (ev) => findSuppliedFileExact(ev.filePath, [targetFile]) !== null
    );

  if (!patchLinesInBounds || !targetMatchesAffected || !targetMatchesEvidence) {
    const reason = !patchLinesInBounds
      ? `Patch lines L${fix.startLine}-L${fix.endLine} exceed '${targetFile.fileName}' (${targetLines.length} lines).`
      : `Patch target '${targetFile.fileName}' is inconsistent with affectedFiles or evidence.`;
    checks.push({
      id: "reference-consistency",
      label: "File and line references consistent",
      passed: false,
      detail: reason,
    });
    return ProofGateResultSchema.parse({
      status: "REJECTED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary: `Rejected: ${reason}`,
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: [],
      isolatedPatchedPreview: null,
      verifiedAt,
    });
  }

  checks.push({
    id: "reference-consistency",
    label: "File and line references consistent",
    passed: true,
    detail: `Line range L${fix.startLine}-L${fix.endLine} aligns with '${targetFile.fileName}'.`,
  });

  // 4. Original patch anchor matches exact lines.
  const anchoredSlice = normalizeBlock(
    targetLines.slice(fix.startLine - 1, fix.endLine).join("\n")
  );
  const normOriginalAnchor = normalizeBlock(fix.originalCode);

  if (!normOriginalAnchor || anchoredSlice !== normOriginalAnchor) {
    checks.push({
      id: "patch-anchor",
      label: "Original patch anchor matches source",
      passed: false,
      detail: `Original anchor at L${fix.startLine}-L${fix.endLine} does not match source lines.`,
    });
    return ProofGateResultSchema.parse({
      status: "REJECTED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary: "Rejected: original patch anchor does not match target source lines.",
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: [],
      isolatedPatchedPreview: null,
      verifiedAt,
    });
  }

  checks.push({
    id: "patch-anchor",
    label: "Original patch anchor matches source",
    passed: true,
    detail: `Exact anchor match at L${fix.startLine}-L${fix.endLine}.`,
  });

  // 5. Unambiguous replacement check.
  const occurrenceCount = countBlockOccurrences(
    targetFile.content,
    fix.originalCode
  );
  const isAmbiguous =
    occurrenceCount !== 1 && fix.endLine - fix.startLine + 1 <= 1;

  if (occurrenceCount === 0) {
    checks.push({
      id: "unambiguous-replacement",
      label: "Replacement anchor is unambiguous",
      passed: false,
      detail: "Anchor snippet could not be located in target file.",
    });
    return ProofGateResultSchema.parse({
      status: "REJECTED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary: "Rejected: patch anchor not found in target file.",
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: [],
      isolatedPatchedPreview: null,
      verifiedAt,
    });
  }

  if (isAmbiguous) {
    checks.push({
      id: "unambiguous-replacement",
      label: "Replacement anchor is unambiguous",
      passed: false,
      detail: `Anchor appears ${occurrenceCount} times in '${targetFile.fileName}'; expand line context to disambiguate.`,
    });
    return ProofGateResultSchema.parse({
      status: "NEEDS REVIEW",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary: `Needs review: ambiguous patch anchor appears ${occurrenceCount} times in '${targetFile.fileName}'.`,
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: [],
      isolatedPatchedPreview: null,
      verifiedAt,
    });
  }

  checks.push({
    id: "unambiguous-replacement",
    label: "Replacement anchor is unambiguous",
    passed: true,
    detail: "Single unambiguous anchor match verified.",
  });

  // 6. Apply patch in isolation & validate JS/TS syntax + TypeScript compatibility.
  const isolatedPatchedPreview = applyAnchoredLineReplacement({
    originalContent: targetFile.content,
    startLine: fix.startLine,
    endLine: fix.endLine,
    replacement: fix.proposedReplacement,
  });

  const syntax = validateSyntaxWithTypeScript(
    targetFile.fileName,
    isolatedPatchedPreview
  );

  if (!syntax.valid) {
    checks.push({
      id: "syntax-valid",
      label: "Patched JS/TS syntax valid",
      passed: false,
      detail: syntax.diagnostics[0] ?? "Syntax validation failed.",
    });
    return ProofGateResultSchema.parse({
      status: "SYNTAX FAILED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary: "Syntax failed: proposed replacement introduces invalid JS/TS syntax.",
      checks,
      syntaxDiagnostics: syntax.diagnostics,
      semanticDiagnostics: [],
      isolatedPatchedPreview,
      verifiedAt,
    });
  }

  checks.push({
    id: "syntax-valid",
    label: "Patched JS/TS syntax valid",
    passed: true,
    detail: "TypeScript compiler syntax check passed with 0 errors.",
  });

  // 7. TypeScript strict type-compatibility check on patched TS/TSX files (in-memory, zero execution).
  const semantic = validateTypeScriptSemantics(
    targetFile.fileName,
    isolatedPatchedPreview,
    input.sourceFiles
  );

  checks.push({
    id: "typescript-semantic",
    label: "TypeScript strict compatibility",
    passed: semantic.valid,
    detail: semantic.valid
      ? "TypeScript strict semantic check passed with 0 errors."
      : semantic.diagnostics[0] ?? "TypeScript semantic check failed.",
  });

  if (!semantic.valid) {
    return ProofGateResultSchema.parse({
      status: "SYNTAX FAILED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary:
        "Type check failed: patched TypeScript code has strict compiler diagnostics.",
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: semantic.diagnostics,
      isolatedPatchedPreview,
      verifiedAt,
    });
  }

  // 8. Regression test syntax check (never execute generated tests on server).
  checks.push({
    id: "test-syntax-valid",
    label: "Generated regression test syntax",
    passed: regressionTestLifecycle.syntaxValid,
    detail: regressionTestLifecycle.syntaxValid
      ? "Generated Vitest file passed static TypeScript/JS syntax check (not executed)."
      : regressionTestLifecycle.syntaxDiagnostics[0] ??
        "Generated regression test failed syntax validation.",
  });

  if (!regressionTestLifecycle.syntaxValid) {
    return ProofGateResultSchema.parse({
      status: "SYNTAX FAILED",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary:
        "Syntax failed: generated regression test contains invalid JS/TS syntax.",
      checks,
      syntaxDiagnostics: regressionTestLifecycle.syntaxDiagnostics,
      semanticDiagnostics: [],
      isolatedPatchedPreview,
      verifiedAt,
    });
  }

  if (diagnosis.status === "inconclusive" || diagnosis.evidence.length === 0) {
    return ProofGateResultSchema.parse({
      status: "NEEDS REVIEW",
      regressionTestStatus: "NOT EXECUTED",
      regressionTestLifecycle,
      summary:
        "Needs review: syntax and types are valid, but diagnosis is inconclusive or lacks verified evidence. Regression tests NOT EXECUTED.",
      checks,
      syntaxDiagnostics: [],
      semanticDiagnostics: [],
      isolatedPatchedPreview,
      verifiedAt,
    });
  }

  return ProofGateResultSchema.parse({
    status: "VERIFIED",
    regressionTestStatus: "NOT EXECUTED",
    regressionTestLifecycle,
    summary:
      "Verified: evidence, anchor, syntax, and TypeScript compatibility checks passed. Regression tests are NOT EXECUTED.",
    checks,
    syntaxDiagnostics: [],
    semanticDiagnostics: [],
    isolatedPatchedPreview,
    verifiedAt,
  });
}
