import { z } from "zod";

export const SupportedLanguageSchema = z.enum(["typescript", "javascript"]);
export type SupportedLanguage = z.infer<typeof SupportedLanguageSchema>;

const JS_TS_FILE_PATTERN = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
const PATH_TRAVERSAL_PATTERN = /(?:^|[\\/])\.\.(?:[\\/]|$)/;

export function hasUnsafePathChars(filePath: string): boolean {
  return (
    filePath.includes("\0") ||
    PATH_TRAVERSAL_PATTERN.test(filePath) ||
    /^[a-zA-Z]+:\/\//.test(filePath) ||
    /^[a-zA-Z]:[\\/]/.test(filePath) ||
    filePath.startsWith("/") ||
    filePath.startsWith("\\")
  );
}

export const SourceFileInputSchema = z.object({
  id: z.string().min(1),
  fileName: z
    .string()
    .trim()
    .min(1, "File name is required.")
    .max(180, "File name must be under 180 characters.")
    .refine(
      (name) => !hasUnsafePathChars(name),
      "Unsafe file path: path traversal, absolute paths, and URLs are not allowed."
    )
    .refine(
      (name) => JS_TS_FILE_PATTERN.test(name),
      "Only JavaScript/TypeScript files (.ts, .tsx, .js, .jsx, .mjs, .cjs) are supported."
    ),
  content: z
    .string()
    .trim()
    .min(1, "Source code snippet cannot be empty.")
    .max(25000, "Source file exceeds the 25,000 character MVP limit."),
});

export type SourceFileInput = z.infer<typeof SourceFileInputSchema>;

export const InvestigationInputSchema = z.object({
  language: SupportedLanguageSchema,
  errorLog: z
    .string()
    .trim()
    .min(5, "Please paste an error message or stack trace (at least 5 characters).")
    .max(15000, "Error log exceeds the 15,000 character limit."),
  sourceFiles: z
    .array(SourceFileInputSchema)
    .min(1, "Provide at least one source file snippet.")
    .max(5, "You can attach up to 5 source files per investigation."),
  expectedBehavior: z
    .string()
    .trim()
    .max(3000, "Expected behavior must be under 3,000 characters.")
    .transform((val) => (val.length > 0 ? val : undefined))
    .optional(),
});

export type InvestigationInput = z.infer<typeof InvestigationInputSchema>;

export const ParsedStackFrameSchema = z.object({
  index: z.number().int().nonnegative(),
  rawLine: z.string().min(1),
  functionName: z.string().nullable(),
  rawFilePath: z.string().nullable(),
  normalizedPath: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  column: z.number().int().positive().nullable(),
  matchedSourceFile: z.string().nullable(),
  status: z.enum([
    "matched",
    "missing-source",
    "internal-runtime",
    "invalid-path",
    "invalid-line",
    "unresolved",
  ]),
});

export type ParsedStackFrame = z.infer<typeof ParsedStackFrameSchema>;

export const ExtractedSourceWindowSchema = z.object({
  fileName: z.string().min(1),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  highlightedLines: z.array(z.number().int().positive()),
  snippet: z.string().min(1),
});

export type ExtractedSourceWindow = z.infer<typeof ExtractedSourceWindowSchema>;

export const FailureIntelligenceContextSchema = z.object({
  language: SupportedLanguageSchema,
  errorType: z.string().min(1),
  errorMessage: z.string().min(1),
  expectedBehavior: z.string().optional(),
  frames: z.array(ParsedStackFrameSchema),
  candidateRootCauseFrames: z.array(ParsedStackFrameSchema),
  extractedWindows: z.array(ExtractedSourceWindowSchema),
  missingSourceFiles: z.array(z.string()),
  unresolvedReferences: z.array(z.string()),
  unreferencedSuppliedFiles: z.array(z.string()),
  warnings: z.array(z.string()),
  truncatedLog: z.boolean(),
});

export type FailureIntelligenceContext = z.infer<
  typeof FailureIntelligenceContextSchema
>;

export const EvidenceReferenceSchema = z
  .object({
    filePath: z.string().min(1),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    quotation: z.string().min(1),
    relevance: z.string().min(1),
  })
  .refine((ev) => ev.endLine >= ev.startLine, {
    message: "endLine must be greater than or equal to startLine.",
  });

export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;

export const AffectedFileEntrySchema = z.object({
  filePath: z.string().min(1),
  functions: z.array(z.string().min(1)),
});

export const SuggestedFixSchema = z
  .object({
    targetFile: z.string().min(1),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    originalCode: z.string().min(1),
    proposedReplacement: z.string().min(1),
    summary: z.string().min(1),
    unifiedDiff: z.string().min(1),
  })
  .refine((fix) => fix.endLine >= fix.startLine, {
    message: "Patch endLine must be greater than or equal to startLine.",
  });

export type SuggestedFix = z.infer<typeof SuggestedFixSchema>;

export const RegressionTestPlanSchema = z.object({
  testFileName: z.string().min(1),
  framework: z.literal("vitest"),
  title: z.string().min(1),
  expectedBehavior: z.string().min(1),
  edgeCases: z.array(z.string().min(1)),
  testCases: z.array(
    z.object({
      name: z.string().min(1),
      setup: z.string().min(1),
      assertion: z.string().min(1),
    })
  ),
  skeletonCode: z.string().min(1),
});

export const DebugResultSchema = z.object({
  status: z.enum(["diagnosed", "inconclusive"]),
  failureSummary: z.string().min(1),
  rootCause: z.string().min(1),
  severity: z.enum(["critical", "high", "medium", "low"]),
  confidence: z.enum(["high", "medium", "low"]),
  affectedFiles: z.array(AffectedFileEntrySchema),
  evidence: z.array(EvidenceReferenceSchema),
  suggestedFix: SuggestedFixSchema,
  regressionTestPlan: RegressionTestPlanSchema,
  assumptions: z.array(z.string().min(1)),
  limitations: z.array(z.string().min(1)),
});

export type DebugResult = z.infer<typeof DebugResultSchema>;

export const ProofGateStatusSchema = z.enum([
  "VERIFIED",
  "REJECTED",
  "NEEDS REVIEW",
  "SYNTAX FAILED",
  "NOT EXECUTED",
]);

export type ProofGateStatus = z.infer<typeof ProofGateStatusSchema>;

export const ProofGateCheckSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  passed: z.boolean(),
  detail: z.string().min(1),
});

export const RegressionTestLifecycleSchema = z.object({
  generated: z.boolean(),
  syntaxChecked: z.boolean(),
  syntaxValid: z.boolean(),
  executed: z.literal(false),
  passed: z.literal(false),
  failed: z.literal(false),
  notExecuted: z.literal(true),
  statusLabel: z.enum([
    "Test generated",
    "Test syntax checked",
    "Test executed",
    "Test passed",
    "Test failed",
    "Test not executed",
  ]),
  syntaxDiagnostics: z.array(z.string()),
});

export type RegressionTestLifecycle = z.infer<
  typeof RegressionTestLifecycleSchema
>;

export const ProofGateResultSchema = z.object({
  status: ProofGateStatusSchema,
  regressionTestStatus: z.literal("NOT EXECUTED"),
  regressionTestLifecycle: RegressionTestLifecycleSchema,
  summary: z.string().min(1),
  checks: z.array(ProofGateCheckSchema).min(1),
  syntaxDiagnostics: z.array(z.string()),
  semanticDiagnostics: z.array(z.string()).default([]),
  isolatedPatchedPreview: z.string().nullable(),
  verifiedAt: z.string().min(1),
});

export type ProofGateResult = z.infer<typeof ProofGateResultSchema>;

export const PipelineStageIdSchema = z.enum([
  "submit",
  "investigation",
  "root-cause",
  "auto-patch",
  "testing",
  "verified",
]);

export type PipelineStageId = z.infer<typeof PipelineStageIdSchema>;

export const RepairAttemptRecordSchema = z.object({
  attempt: z.number().int().positive(),
  diagnosisStatus: z.enum(["diagnosed", "inconclusive"]),
  proofGateStatus: ProofGateStatusSchema,
  summary: z.string().min(1),
  diagnostics: z.array(z.string()),
  timestamp: z.string().min(1),
});

export type RepairAttemptRecord = z.infer<typeof RepairAttemptRecordSchema>;

export interface InvestigationAnalysisOutcome {
  mode: "firebase-ai" | "local-dev-placeholder";
  appCheckProtected: boolean;
  result: DebugResult;
  proofGate?: ProofGateResult;
  repairHistory?: RepairAttemptRecord[];
  context?: FailureIntelligenceContext;
  analyzedAt: string;
}

export interface StoredInvestigation {
  id: string;
  ownerUid: string;
  createdAt: string;
  mode: "firebase" | "local-dev";
  input: InvestigationInput;
  analysis?: InvestigationAnalysisOutcome;
}
