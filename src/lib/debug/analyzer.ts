import { Schema, type GenerateContentRequest, type SingleRequestOptions } from "firebase/ai";
import { getFirebaseServices } from "@/lib/firebase/config";
import {
  DebugResultSchema,
  InvestigationInputSchema,
  type DebugResult,
  type EvidenceReference,
  type FailureIntelligenceContext,
  type InvestigationAnalysisOutcome,
  type InvestigationInput,
  type SourceFileInput,
  type SuggestedFix,
} from "@/lib/schemas/investigation";
import {
  buildFailureIntelligenceContext,
  normalizeStackFilePath,
} from "./failureIntelligence";
import {
  formatFirebaseAIError,
  isFirebaseAIPermissionError,
} from "./geminiError";
import { buildMinimalUnifiedDiff } from "./patchUtils";

const DEFAULT_TIMEOUT_MS = 20_000;

export const GEMINI_DIAGNOSIS_SCHEMA = Schema.object({
  properties: {
    status: Schema.enumString({ enum: ["diagnosed", "inconclusive"] }),
    failureSummary: Schema.string(),
    rootCause: Schema.string(),
    severity: Schema.enumString({ enum: ["critical", "high", "medium", "low"] }),
    confidence: Schema.enumString({ enum: ["high", "medium", "low"] }),
    affectedFiles: Schema.array({
      items: Schema.object({
        properties: {
          filePath: Schema.string(),
          functions: Schema.array({ items: Schema.string() }),
        },
      }),
    }),
    evidence: Schema.array({
      items: Schema.object({
        properties: {
          filePath: Schema.string(),
          startLine: Schema.integer(),
          endLine: Schema.integer(),
          quotation: Schema.string(),
          relevance: Schema.string(),
        },
      }),
    }),
    suggestedFix: Schema.object({
      properties: {
        targetFile: Schema.string(),
        startLine: Schema.integer(),
        endLine: Schema.integer(),
        originalCode: Schema.string(),
        proposedReplacement: Schema.string(),
        summary: Schema.string(),
        unifiedDiff: Schema.string(),
      },
    }),
    regressionTestPlan: Schema.object({
      properties: {
        testFileName: Schema.string(),
        framework: Schema.enumString({ enum: ["vitest"] }),
        title: Schema.string(),
        expectedBehavior: Schema.string(),
        edgeCases: Schema.array({ items: Schema.string() }),
        testCases: Schema.array({
          items: Schema.object({
            properties: {
              name: Schema.string(),
              setup: Schema.string(),
              assertion: Schema.string(),
            },
          }),
        }),
        skeletonCode: Schema.string(),
      },
    }),
    assumptions: Schema.array({ items: Schema.string() }),
    limitations: Schema.array({ items: Schema.string() }),
  },
});

export interface GenerativeModelLike {
  generateContent(
    request: GenerateContentRequest | string,
    singleRequestOptions?: SingleRequestOptions
  ): Promise<{ response: { text: () => string } }>;
}

export interface RevisionFeedback {
  attempt: number;
  summary: string;
  diagnostics: string[];
  previousFix?: SuggestedFix;
}

export interface AnalyzeFailureOptions {
  modelOverride?: GenerativeModelLike;
  appCheckProtected?: boolean;
  timeoutMs?: number;
  precomputedContext?: FailureIntelligenceContext;
  revisionFeedback?: RevisionFeedback;
}

export function buildAnalysisPrompt(
  input: InvestigationInput,
  precomputedContext?: FailureIntelligenceContext,
  revisionFeedback?: RevisionFeedback
): string {
  const context = precomputedContext ?? buildFailureIntelligenceContext(input);

  const framesBlock =
    context.frames.length > 0
      ? context.frames
          .map(
            (frame) =>
              `- [#${frame.index}] status=${frame.status} fn=${frame.functionName ?? "<anonymous>"} file=${frame.matchedSourceFile ?? frame.normalizedPath ?? "<unknown>"} line=${frame.line ?? "?"}:${frame.column ?? "?"}`
          )
          .join("\n")
      : "- No structured stack frames detected (malformed or stackless error log).";

  const windowsBlock = context.extractedWindows
    .map(
      (win) =>
        `### File: ${win.fileName} (lines ${win.startLine}-${win.endLine})\n\`\`\`${context.language}\n${win.snippet}\n\`\`\``
    )
    .join("\n\n");

  const expectedSection = context.expectedBehavior
    ? `\n## Expected Behavior\n${context.expectedBehavior}\n`
    : "";

  const missingSection =
    context.missingSourceFiles.length > 0
      ? `\n## Missing Source Files\n${context.missingSourceFiles.map((f) => `- ${f}`).join("\n")}\n`
      : "";

  const warningsSection =
    context.warnings.length > 0
      ? `\n## Parser Diagnostics\n${context.warnings.map((w) => `- ${w}`).join("\n")}\n`
      : "";

  const revisionSection = revisionFeedback
    ? [
        `\n## Previous Verification Failure (Self-Repair Attempt #${revisionFeedback.attempt})`,
        `Failure summary: ${revisionFeedback.summary}`,
        ...revisionFeedback.diagnostics.map((d) => `- ${d}`),
        revisionFeedback.previousFix
          ? `Previous target=${revisionFeedback.previousFix.targetFile} L${revisionFeedback.previousFix.startLine}-L${revisionFeedback.previousFix.endLine}`
          : "",
        "Revise suggestedFix and regressionTestPlan so every Proof Gate, syntax, and strict TypeScript check passes.",
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  return [
    `You are ProofPatch, an evidence-based ${context.language} debugging engine.`,
    "Analyze the structured debugging context below WITHOUT executing code.",
    "STRICT GROUNDING RULES:",
    "1. Do NOT assume the first stack frame (#0) is always the root cause; inspect the entire call chain.",
    "2. Cite ONLY files present in the Extracted Source Context Windows.",
    "3. Every evidence item MUST include exact startLine, endLine, and a verbatim quotation from those lines.",
    "4. For suggestedFix, provide minimal startLine, endLine, exact verbatim originalCode from those lines, and minimal proposedReplacement (never rewrite entire files).",
    "5. If source context or stack evidence is insufficient to confirm a root cause, set status to \"inconclusive\" and explain what is missing in limitations.",
    "6. NEVER claim the error is already fixed or verified.",
    "",
    `## Parsed Error Header\n${context.errorType}: ${context.errorMessage}`,
    expectedSection,
    "## Parsed Stack Frames",
    framesBlock,
    missingSection,
    warningsSection,
    revisionSection,
    "## Extracted Source Context Windows",
    windowsBlock,
  ]
    .filter(Boolean)
    .join("\n");
}

function stripMarkdownJsonFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fencedMatch ? fencedMatch[1].trim() : trimmed;
}

export function parseAiAnalysisResponse(rawText: string): DebugResult {
  const cleaned = stripMarkdownJsonFences(rawText);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch {
    throw new Error("AI response was not valid JSON.");
  }

  const validation = DebugResultSchema.safeParse(parsedJson);
  if (!validation.success) {
    const issueSummary = validation.error.issues
      .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
      .join("; ");
    throw new Error(`AI response failed schema validation: ${issueSummary}`);
  }

  return validation.data;
}

function findMatchingSuppliedFile(
  candidatePath: string,
  sourceFiles: SourceFileInput[]
): SourceFileInput | null {
  const normCandidate = normalizeStackFilePath(candidatePath).path ?? candidatePath.trim();
  const exact = sourceFiles.find(
    (f) => (normalizeStackFilePath(f.fileName).path ?? f.fileName) === normCandidate
  );
  if (exact) return exact;

  const suffix = sourceFiles.find((f) => {
    const normFile = normalizeStackFilePath(f.fileName).path ?? f.fileName;
    return normCandidate.endsWith(`/${normFile}`) || normFile.endsWith(`/${normCandidate}`);
  });
  return suffix ?? null;
}

function normalizeTextForQuoteCheck(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

function locateQuotationInFile(
  fileContent: string,
  quotation: string,
  claimedStart: number,
  claimedEnd: number
): { startLine: number; endLine: number; lineNumbersAdjusted: boolean } | null {
  const fileLines = fileContent.split(/\r?\n/);
  const normQuote = normalizeTextForQuoteCheck(quotation);
  if (!normQuote) return null;

  if (claimedStart >= 1 && claimedEnd >= claimedStart && claimedEnd <= fileLines.length) {
    const claimedSlice = normalizeTextForQuoteCheck(
      fileLines.slice(claimedStart - 1, claimedEnd).join("\n")
    );
    if (claimedSlice.includes(normQuote)) {
      return {
        startLine: claimedStart,
        endLine: claimedEnd,
        lineNumbersAdjusted: false,
      };
    }
  }

  const quoteLines = normQuote.split("\n");
  const windowSize = quoteLines.length;
  for (let i = 0; i <= fileLines.length - windowSize; i += 1) {
    const candidate = normalizeTextForQuoteCheck(
      fileLines.slice(i, i + windowSize).join("\n")
    );
    if (candidate.includes(normQuote)) {
      return {
        startLine: i + 1,
        endLine: i + windowSize,
        lineNumbersAdjusted: true,
      };
    }
  }

  return null;
}

export function verifyAndGroundDiagnosis(
  diagnosis: DebugResult,
  input: InvestigationInput,
  context: FailureIntelligenceContext
): DebugResult {
  const extraLimitations: string[] = [];

  if (context.extractedWindows.length === 0) {
    return buildInconclusiveDiagnosis(
      "No usable source-code context windows were extracted for verification.",
      input,
      context,
      diagnosis.limitations
    );
  }

  const verifiedAffectedFiles = diagnosis.affectedFiles.flatMap((entry) => {
    const matched = findMatchingSuppliedFile(entry.filePath, input.sourceFiles);
    if (!matched) {
      extraLimitations.push(
        `Removed unverified affected file '${entry.filePath}' (not present in supplied source files).`
      );
      return [];
    }
    return [{ filePath: matched.fileName, functions: entry.functions }];
  });

  const verifiedEvidence: EvidenceReference[] = [];
  for (const item of diagnosis.evidence) {
    const matched = findMatchingSuppliedFile(item.filePath, input.sourceFiles);
    if (!matched) {
      extraLimitations.push(
        `Discarded evidence citing unknown file '${item.filePath}'.`
      );
      continue;
    }

    const located = locateQuotationInFile(
      matched.content,
      item.quotation,
      item.startLine,
      item.endLine
    );

    if (!located) {
      extraLimitations.push(
        `Discarded unverified quotation in '${matched.fileName}' (quotation not found in supplied source).`
      );
      continue;
    }

    if (located.lineNumbersAdjusted) {
      extraLimitations.push(
        `Corrected evidence line range in '${matched.fileName}' from L${item.startLine}-L${item.endLine} to verified L${located.startLine}-L${located.endLine}.`
      );
    }

    verifiedEvidence.push({
      filePath: matched.fileName,
      startLine: located.startLine,
      endLine: located.endLine,
      quotation: item.quotation,
      relevance: item.relevance,
    });
  }

  const targetMatch = findMatchingSuppliedFile(
    diagnosis.suggestedFix.targetFile,
    input.sourceFiles
  );
  const safeTargetFileObj =
    targetMatch ??
    input.sourceFiles.find((f) => f.fileName === verifiedAffectedFiles[0]?.filePath) ??
    input.sourceFiles[0];

  if (!targetMatch) {
    extraLimitations.push(
      `Suggested fix referenced unverified targetFile '${diagnosis.suggestedFix.targetFile}'; mapped to '${safeTargetFileObj.fileName}'.`
    );
  }

  const targetLines = safeTargetFileObj.content.replace(/\r\n/g, "\n").split("\n");
  let patchStart = Math.min(
    Math.max(1, diagnosis.suggestedFix.startLine),
    targetLines.length
  );
  let patchEnd = Math.min(
    Math.max(patchStart, diagnosis.suggestedFix.endLine),
    targetLines.length
  );

  // Ground patch anchor lines when the model gave shifted line numbers for a real snippet.
  const locatedPatchAnchor = locateQuotationInFile(
    safeTargetFileObj.content,
    diagnosis.suggestedFix.originalCode,
    patchStart,
    patchEnd
  );
  if (locatedPatchAnchor) {
    patchStart = locatedPatchAnchor.startLine;
    patchEnd = locatedPatchAnchor.endLine;
  }

  const groundedOriginalCode =
    locatedPatchAnchor
      ? targetLines.slice(patchStart - 1, patchEnd).join("\n")
      : diagnosis.suggestedFix.originalCode;

  const unifiedDiff = buildMinimalUnifiedDiff({
    filePath: safeTargetFileObj.fileName,
    originalContent: safeTargetFileObj.content,
    startLine: patchStart,
    endLine: patchEnd,
    replacement: diagnosis.suggestedFix.proposedReplacement,
  });

  const combinedLimitations = Array.from(
    new Set([...diagnosis.limitations, ...extraLimitations])
  );

  const hasSufficientEvidence =
    verifiedEvidence.length > 0 && verifiedAffectedFiles.length > 0;
  const finalStatus =
    diagnosis.status === "inconclusive" || !hasSufficientEvidence
      ? "inconclusive"
      : "diagnosed";

  if (finalStatus === "inconclusive" && !hasSufficientEvidence) {
    combinedLimitations.unshift(
      "Inconclusive diagnosis: insufficient verified source-code evidence to confirm root cause."
    );
  }

  return DebugResultSchema.parse({
    ...diagnosis,
    status: finalStatus,
    confidence: finalStatus === "inconclusive" ? "low" : diagnosis.confidence,
    affectedFiles: verifiedAffectedFiles,
    evidence: verifiedEvidence,
    suggestedFix: {
      ...diagnosis.suggestedFix,
      targetFile: safeTargetFileObj.fileName,
      startLine: patchStart,
      endLine: patchEnd,
      originalCode: groundedOriginalCode,
      unifiedDiff,
    },
    limitations:
      combinedLimitations.length > 0
        ? combinedLimitations
        : ["Diagnosis is unverified until proposed regression tests are executed."],
  });
}

export function buildInconclusiveDiagnosis(
  reason: string,
  input: InvestigationInput,
  context: FailureIntelligenceContext,
  existingLimitations: string[] = []
): DebugResult {
  const fallbackFile = input.sourceFiles[0]?.fileName ?? "unknown.ts";
  const firstLine =
    input.sourceFiles[0]?.content.split(/\r?\n/)[0] ?? "// no source supplied";
  return DebugResultSchema.parse({
    status: "inconclusive",
    failureSummary: `${context.errorType}: ${context.errorMessage} (inconclusive — insufficient verified evidence).`,
    rootCause:
      "Inconclusive: available error log and source context are insufficient to isolate a verified root cause.",
    severity: "medium",
    confidence: "low",
    affectedFiles: [],
    evidence: [],
    suggestedFix: {
      targetFile: fallbackFile,
      startLine: 1,
      endLine: 1,
      originalCode: firstLine,
      proposedReplacement: firstLine,
      summary: "No patch recommended until additional stack frames or source files are supplied.",
      unifiedDiff: `--- a/${fallbackFile}\n+++ b/${fallbackFile}\n@@ -1,1 +1,1 @@\n+// Inconclusive: supply missing source files or full stack trace before patching`,
    },
    regressionTestPlan: {
      testFileName: fallbackFile.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, ".test.$1"),
      framework: "vitest",
      title: `Reproduce ${context.errorType} once missing context is supplied`,
      expectedBehavior:
        input.expectedBehavior ??
        "Function should handle boundary inputs cleanly without throwing an unhandled error.",
      edgeCases: ["Capture full stack trace and boundary inputs before finalizing test assertions."],
      testCases: [
        {
          name: "reproduces reported error condition",
          setup: "Prepare input payload matching the failing invocation.",
          assertion: "Assert expected output or controlled error handling.",
        },
      ],
      skeletonCode: `import { describe, it } from "vitest";\n\ndescribe("${fallbackFile} investigation", () => {\n  it.todo("reproduce ${context.errorType} with complete context");\n});`,
    },
    assumptions: ["Original source files have not been executed or modified."],
    limitations: Array.from(new Set([reason, ...existingLimitations])),
  });
}

export function extractFirstErrorHeadline(errorLog: string): string {
  const firstLine = errorLog
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine ? firstLine.slice(0, 140) : "Unhandled JavaScript/TypeScript error";
}

export function buildLocalDevPlaceholderAnalysis(
  input: InvestigationInput,
  precomputedContext?: FailureIntelligenceContext
): InvestigationAnalysisOutcome {
  const context = precomputedContext ?? buildFailureIntelligenceContext(input);
  const primaryMatchedFrame = context.candidateRootCauseFrames[0];
  const affectedFile =
    primaryMatchedFrame?.matchedSourceFile ?? input.sourceFiles[0].fileName;
  const matchedSourceObj =
    input.sourceFiles.find((f) => f.fileName === affectedFile) ?? input.sourceFiles[0];
  const fileLines = matchedSourceObj.content.replace(/\r\n/g, "\n").split("\n");
  const targetLine = Math.min(
    Math.max(1, primaryMatchedFrame?.line ?? 1),
    fileLines.length
  );
  const originalLine = fileLines[targetLine - 1] ?? fileLines[0] ?? "// empty";
  const quotation = originalLine.trim() || "// empty";

  const missingNote =
    context.missingSourceFiles.length > 0
      ? ` Missing source files detected: ${context.missingSourceFiles.join(", ")}.`
      : "";

  const unifiedDiff = buildMinimalUnifiedDiff({
    filePath: affectedFile,
    originalContent: matchedSourceObj.content,
    startLine: targetLine,
    endLine: targetLine,
    replacement: originalLine,
  });

  return {
    mode: "local-dev-placeholder",
    appCheckProtected: false,
    context,
    analyzedAt: new Date().toISOString(),
    result: DebugResultSchema.parse({
      status: "inconclusive",
      failureSummary: `Local Development Mode preview for ${affectedFile} (${context.errorType}).${missingNote} Configure NEXT_PUBLIC_FIREBASE_* to run live Gemini analysis via Firebase AI Logic.`,
      rootCause:
        "Local Development Mode placeholder: deterministic failure context was extracted, but Firebase AI Logic is not configured so no Gemini diagnosis was performed.",
      severity: "medium",
      confidence: "low",
      affectedFiles: [
        {
          filePath: affectedFile,
          functions: primaryMatchedFrame?.functionName
            ? [primaryMatchedFrame.functionName]
            : ["<unknown>"],
        },
      ],
      evidence: [
        {
          filePath: affectedFile,
          startLine: targetLine,
          endLine: targetLine,
          quotation,
          relevance: `Extracted deterministically from stack frame reference at line ${targetLine}.`,
        },
      ],
      suggestedFix: {
        targetFile: affectedFile,
        startLine: targetLine,
        endLine: targetLine,
        originalCode: originalLine,
        proposedReplacement: originalLine,
        summary:
          "Placeholder anchor — connect Firebase AI Logic for Gemini-generated minimal replacement code.",
        unifiedDiff,
      },
      regressionTestPlan: {
        testFileName: affectedFile.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, ".test.$1"),
        framework: "vitest",
        title: `Regression plan for ${affectedFile}`,
        expectedBehavior:
          input.expectedBehavior ??
          "Target module should guard edge-case inputs and avoid unhandled exceptions.",
        edgeCases: ["Null or undefined input values", "Boundary line conditions"],
        testCases: [
          {
            name: "reproduces reported failure",
            setup: `Invoke ${primaryMatchedFrame?.functionName ?? "target function"} with failing input`,
            assertion: "Verify error does not occur after applying proposed fix",
          },
        ],
        skeletonCode: `import { describe, it } from "vitest";\n\ndescribe("${affectedFile} regression placeholder", () => {\n  it.todo("reproduces the reported failure once Firebase AI Logic generates the full suite");\n});`,
      },
      assumptions: ["Static context extraction only; no user code was executed."],
      limitations: [
        "Local Development Mode active: Firebase AI Logic / Gemini was not called.",
        ...context.warnings,
      ],
    }),
  };
}

export async function analyzeFailure(
  rawInput: InvestigationInput,
  options?: AnalyzeFailureOptions
): Promise<InvestigationAnalysisOutcome> {
  const parsedInput = InvestigationInputSchema.safeParse(rawInput);
  if (!parsedInput.success) {
    const firstIssue = parsedInput.error.issues[0];
    throw new Error(firstIssue?.message ?? "Invalid investigation input.");
  }

  const input = parsedInput.data;
  const context =
    options?.precomputedContext ?? buildFailureIntelligenceContext(input);

  if (context.extractedWindows.length === 0) {
    return {
      mode: options?.modelOverride || getFirebaseServices()
        ? "firebase-ai"
        : "local-dev-placeholder",
      appCheckProtected: Boolean(options?.appCheckProtected ?? getFirebaseServices()?.appCheck),
      context,
      analyzedAt: new Date().toISOString(),
      result: buildInconclusiveDiagnosis(
        "Empty source context: no source-code windows were available for analysis.",
        input,
        context
      ),
    };
  }

  const services = options?.modelOverride ? null : getFirebaseServices();
  const model: GenerativeModelLike | null =
    options?.modelOverride ?? services?.model ?? null;

  if (!model) {
    return buildLocalDevPlaceholderAnalysis(input, context);
  }

  const appCheckProtected =
    options?.appCheckProtected ?? Boolean(services?.appCheck);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const prompt = buildAnalysisPrompt(input, context, options?.revisionFeedback);
    const response = await model.generateContent(
      {
        contents: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: GEMINI_DIAGNOSIS_SCHEMA,
          temperature: 0.1,
          maxOutputTokens: 2048,
        },
      },
      { signal: controller.signal }
    );

    const text = response.response.text();
    const rawDiagnosis = parseAiAnalysisResponse(text);
    const groundedDiagnosis = verifyAndGroundDiagnosis(
      rawDiagnosis,
      input,
      context
    );

    return {
      mode: "firebase-ai",
      appCheckProtected,
      context,
      analyzedAt: new Date().toISOString(),
      result: groundedDiagnosis,
    };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        `Gemini analysis timed out after ${timeoutMs}ms. Please retry or narrow the source context.`
      );
    }

    if (
      !options?.modelOverride &&
      typeof window !== "undefined" &&
      isFirebaseAIPermissionError(error)
    ) {
      try {
        const prompt = buildAnalysisPrompt(input, context, options?.revisionFeedback);
        const fallbackRes = await fetch("/api/ai/gemini", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt, temperature: 0.1, maxOutputTokens: 2048 }),
        });
        if (fallbackRes.ok) {
          const fallbackJson = (await fallbackRes.json()) as { text: string };
          const rawDiagnosis = parseAiAnalysisResponse(fallbackJson.text);
          const groundedDiagnosis = verifyAndGroundDiagnosis(
            rawDiagnosis,
            input,
            context
          );
          return {
            mode: "firebase-ai",
            appCheckProtected: false,
            context,
            analyzedAt: new Date().toISOString(),
            result: groundedDiagnosis,
          };
        }
      } catch {
        // Fall through to clear formatted error message
      }
    }

    if (error instanceof Error) {
      throw new Error(`Gemini analysis failed: ${formatFirebaseAIError(error)}`);
    }
    throw new Error("Gemini analysis failed due to an unexpected error.");
  } finally {
    clearTimeout(timer);
  }
}
