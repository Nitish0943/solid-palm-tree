import { Schema } from "firebase/ai";
import type { GenerativeModelLike, RevisionFeedback } from "@/lib/debug/analyzer";
import {
  formatFirebaseAIError,
  isFirebaseAIPermissionError,
} from "@/lib/debug/geminiError";
import { buildMinimalUnifiedDiff } from "@/lib/debug/patchUtils";
import {
  RepoFindingSchema,
  RepoRepairProposalSchema,
  type AstChunk,
  type RepoFinding,
  type RepoIndexBundle,
  type RepoRepairProposal,
} from "@/lib/schemas/repository";
import { packChunksIntoBatches } from "./chunkPacker";

const STATIC_RULES: Array<{
  idPrefix: string;
  category: RepoFinding["category"];
  severity: RepoFinding["severity"];
  title: string;
  pattern: RegExp;
  explanation: string;
  remediation: string;
}> = [
  {
    idPrefix: "sec-eval",
    category: "security",
    severity: "critical",
    title: "Dynamic code execution via eval() or new Function()",
    pattern: /\b(?:eval|Function)\s*\(/,
    explanation:
      "Executing strings as code creates remote code execution and XSS risks.",
    remediation:
      "Replace dynamic evaluation with explicit parsing, safe lookup tables, or structured validation.",
  },
  {
    idPrefix: "sec-xss",
    category: "security",
    severity: "high",
    title: "Unescaped HTML injection via dangerouslySetInnerHTML",
    pattern: /dangerouslySetInnerHTML/,
    explanation:
      "Rendering unescaped HTML strings can expose users to Cross-Site Scripting (XSS).",
    remediation:
      "Render structured JSX elements or sanitize HTML with a strict allowlist.",
  },
  {
    idPrefix: "err-empty-catch",
    category: "error-handling",
    severity: "medium",
    title: "Silent empty catch block swallows runtime failures",
    pattern: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/,
    explanation:
      "Swallowing exceptions hides operational failures and makes debugging unreliable.",
    remediation:
      "Log structured error context, propagate the error, or return an explicit failure state.",
  },
  {
    idPrefix: "ts-any",
    category: "typescript",
    severity: "low",
    title: "Explicit `any` type weakens TypeScript strict guarantees",
    pattern: /:\s*any\b/,
    explanation:
      "Using `any` disables compile-time type checking and allows runtime property errors.",
    remediation:
      "Replace `any` with `unknown` + Zod validation or a specific interface.",
  },
];

export function runDeterministicStaticAudit(bundle: RepoIndexBundle): RepoFinding[] {
  const findings: RepoFinding[] = [];

  for (const [filePath, content] of Object.entries(bundle.fileContents)) {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    for (let idx = 0; idx < lines.length; idx += 1) {
      const lineText = lines[idx];
      for (const rule of STATIC_RULES) {
        if (rule.pattern.test(lineText)) {
          findings.push(
            RepoFindingSchema.parse({
              id: `${rule.idPrefix}-${filePath}-${idx + 1}`,
              category: rule.category,
              severity: rule.severity,
              confidence: "high",
              title: rule.title,
              filePath,
              startLine: idx + 1,
              endLine: idx + 1,
              quotation: lineText.trim() || lineText,
              explanation: rule.explanation,
              remediation: rule.remediation,
            })
          );
        }
      }
      if (findings.length >= 25) break;
    }
    if (findings.length >= 25) break;
  }

  const hasTests = bundle.files.some((f) => f.isTestFile);
  if (!hasTests && bundle.files.length > 0) {
    const entry =
      bundle.dependencyGraph.entryPoints.find((p) => Boolean(bundle.fileContents[p])) ??
      bundle.files.find(
        (f) =>
          (f.language === "typescript" || f.language === "javascript") &&
          Boolean(bundle.fileContents[f.path])
      )?.path;

    if (entry) {
      const firstLine =
        (bundle.fileContents[entry] ?? "").split(/\r?\n/)[0]?.trim() || entry;
      findings.push(
        RepoFindingSchema.parse({
          id: `test-missing-${entry}`,
          category: "testing",
          severity: "medium",
          confidence: "high",
          title: "No automated test files detected in repository index",
          filePath: entry,
          startLine: 1,
          endLine: 1,
          quotation: firstLine,
          explanation:
            "Repository lacks *.test.* or *.spec.* files, increasing regression risk during changes.",
          remediation:
            "Add unit and regression tests with Vitest covering critical entry points.",
        })
      );
    }
  }

  return findings;
}

const REPO_FINDINGS_RESPONSE_SCHEMA = Schema.object({
  properties: {
    findings: Schema.array({
      items: Schema.object({
        properties: {
          category: Schema.enumString({
            enum: [
              "bug",
              "quality",
              "security",
              "performance",
              "duplication",
              "architecture",
              "error-handling",
              "testing",
              "typescript",
              "accessibility",
            ],
          }),
          severity: Schema.enumString({
            enum: ["critical", "high", "medium", "low"],
          }),
          confidence: Schema.enumString({ enum: ["high", "medium", "low"] }),
          title: Schema.string(),
          filePath: Schema.string(),
          startLine: Schema.integer(),
          endLine: Schema.integer(),
          quotation: Schema.string(),
          explanation: Schema.string(),
          remediation: Schema.string(),
        },
      }),
    }),
  },
});

function groundFindingAgainstRepo(
  raw: Omit<RepoFinding, "id">,
  bundle: RepoIndexBundle,
  idx: number
): RepoFinding | null {
  const content = bundle.fileContents[raw.filePath];
  if (!content) return null;

  const lines = content.replace(/\r?\n/g, "\n").split("\n");
  const normQuote = raw.quotation.replace(/\r\n/g, "\n").trim();
  if (!normQuote) return null;

  let startLine = raw.startLine;
  let endLine = raw.endLine;

  const claimedValid =
    startLine >= 1 &&
    endLine >= startLine &&
    endLine <= lines.length &&
    lines
      .slice(startLine - 1, endLine)
      .join("\n")
      .includes(normQuote);

  if (!claimedValid) {
    const quoteLines = normQuote.split("\n");
    let matchedStart = -1;
    for (let i = 0; i <= lines.length - quoteLines.length; i += 1) {
      if (lines.slice(i, i + quoteLines.length).join("\n").includes(normQuote)) {
        matchedStart = i + 1;
        break;
      }
    }
    if (matchedStart === -1) return null;
    startLine = matchedStart;
    endLine = matchedStart + quoteLines.length - 1;
  }

  const parsed = RepoFindingSchema.safeParse({
    ...raw,
    id: `ai-${raw.category}-${raw.filePath}-${startLine}-${idx}`,
    startLine,
    endLine,
  });

  return parsed.success ? parsed.data : null;
}

export async function analyzeRepositoryWithGemini(params: {
  bundle: RepoIndexBundle;
  model?: GenerativeModelLike | null;
  onBatchProgress?: (batchIndex: number, totalBatches: number) => void;
}): Promise<{
  findings: RepoFinding[];
  aiAnalyzed: boolean;
  aiWarning?: string;
}> {
  const baseline = runDeterministicStaticAudit(params.bundle);

  if (!params.model || params.bundle.chunks.length === 0) {
    return { findings: baseline, aiAnalyzed: false };
  }

  // Prioritize entry points & most-connected modules first.
  const priorityPaths = new Set([
    ...params.bundle.dependencyGraph.entryPoints,
    ...params.bundle.dependencyGraph.mostConnectedFiles.map((m) => m.filePath),
  ]);

  const sortedChunks = [...params.bundle.chunks].sort((a, b) => {
    const aPrio = priorityPaths.has(a.filePath) ? 0 : 1;
    const bPrio = priorityPaths.has(b.filePath) ? 0 : 1;
    return aPrio - bPrio;
  });

  const batches = packChunksIntoBatches(sortedChunks, 3200, 3);
  const aiFindings: RepoFinding[] = [];
  let aiWarning: string | undefined;
  let aiSucceeded = false;

  for (let i = 0; i < batches.length; i += 1) {
    params.onBatchProgress?.(i + 1, batches.length);
    const batch = batches[i];
    const prompt = buildBatchAnalysisPrompt(params.bundle, batch);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);

    try {
      const res = await params.model.generateContent(
        {
          contents: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: REPO_FINDINGS_RESPONSE_SCHEMA,
            temperature: 0.1,
            maxOutputTokens: 2048,
          },
        },
        { signal: controller.signal }
      );

      const parsed = parseGeminiJsonPayload<{
        findings?: Array<Omit<RepoFinding, "id">>;
      }>(res.response.text());

      aiSucceeded = true;
      for (let j = 0; j < (parsed.findings ?? []).length; j += 1) {
        const grounded = groundFindingAgainstRepo(
          parsed.findings![j],
          params.bundle,
          j
        );
        if (grounded) aiFindings.push(grounded);
      }
    } catch (error) {
      if (isFirebaseAIPermissionError(error)) {
        let recoveredViaFallback = false;
        if (typeof window !== "undefined") {
          try {
            const fallbackRes = await fetch("/api/ai/gemini", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                prompt: `${prompt}\n\nReturn ONLY valid JSON: { "findings": [{ "category": "bug|quality|security|performance|duplication|architecture|error-handling|testing|typescript|accessibility", "severity": "critical|high|medium|low", "confidence": "high|medium|low", "title": string, "filePath": string, "startLine": number, "endLine": number, "quotation": string, "explanation": string, "remediation": string }] }`,
                temperature: 0.1,
                maxOutputTokens: 2048,
              }),
            });
            if (fallbackRes.ok) {
              const fbJson = (await fallbackRes.json()) as { text: string };
              const parsed = parseGeminiJsonPayload<{
                findings?: Array<Omit<RepoFinding, "id">>;
              }>(fbJson.text);
              aiSucceeded = true;
              recoveredViaFallback = true;
              for (let j = 0; j < (parsed.findings ?? []).length; j += 1) {
                const grounded = groundFindingAgainstRepo(
                  parsed.findings![j],
                  params.bundle,
                  j
                );
                if (grounded) aiFindings.push(grounded);
              }
            }
          } catch {
            // Fall through to warning
          }
        }
        if (!recoveredViaFallback) {
          aiWarning = formatFirebaseAIError(error);
          break;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // Deduplicate by filePath + startLine + category
  const seen = new Set<string>();
  const combined: RepoFinding[] = [];
  for (const item of [...aiFindings, ...baseline]) {
    const key = `${item.filePath}:${item.startLine}:${item.category}`;
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(item);
    }
  }

  return {
    findings: combined,
    aiAnalyzed: aiSucceeded,
    ...(aiWarning ? { aiWarning } : {}),
  };
}

function parseGeminiJsonPayload<T>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned) as T;
}
function buildBatchAnalysisPrompt(
  bundle: RepoIndexBundle,
  batch: AstChunk[]
): string {
  const chunksText = batch
    .map(
      (chunk) =>
        `### ${chunk.filePath} (${chunk.kind} ${chunk.name}, L${chunk.startLine}-L${chunk.endLine})\n\`\`\`\n${chunk.code}\n\`\`\``
    )
    .join("\n\n");

  return [
    `You are ProofPatch AI Repository Reviewer analyzing ${bundle.repo.canonicalUrl}.`,
    `Frameworks detected: ${bundle.frameworks.join(", ") || "None"}`,
    "Inspect the AST code chunks below for real bugs, security vulnerabilities, missing error handling, performance issues, duplication, architecture issues, missing tests, TypeScript defects, or accessibility issues.",
    "STRICT RULES:",
    "1. Cite ONLY exact filePath values and verbatim quotations from the chunks below.",
    "2. Report only high-signal actionable findings (max 6 per batch).",
    "3. Never fabricate issues or line numbers.",
    "",
    chunksText,
  ].join("\n");
}

const REPAIR_RESPONSE_SCHEMA = Schema.object({
  properties: {
    rootCause: Schema.string(),
    patch: Schema.object({
      properties: {
        filePath: Schema.string(),
        startLine: Schema.integer(),
        endLine: Schema.integer(),
        originalCode: Schema.string(),
        proposedReplacement: Schema.string(),
        summary: Schema.string(),
      },
    }),
    regressionTest: Schema.object({
      properties: {
        testFilePath: Schema.string(),
        testCode: Schema.string(),
        expectedBehavior: Schema.string(),
      },
    }),
    assumptions: Schema.array({ items: Schema.string() }),
    limitations: Schema.array({ items: Schema.string() }),
  },
});

export async function generateRepoRepairProposal(params: {
  bundle: RepoIndexBundle;
  finding: RepoFinding;
  model?: GenerativeModelLike | null;
  revisionFeedback?: RevisionFeedback;
}): Promise<RepoRepairProposal> {
  const { bundle, finding, model, revisionFeedback } = params;
  const targetContent = bundle.fileContents[finding.filePath] ?? "";
  const lines = targetContent.replace(/\r\n/g, "\n").split("\n");

  if (!model || !targetContent) {
    const startLine = Math.min(Math.max(1, finding.startLine), Math.max(1, lines.length));
    const endLine = Math.min(Math.max(startLine, finding.endLine), Math.max(1, lines.length));
    const originalCode = lines.slice(startLine - 1, endLine).join("\n") || finding.quotation;
    const unifiedDiff = buildMinimalUnifiedDiff({
      filePath: finding.filePath,
      originalContent: targetContent || originalCode,
      startLine,
      endLine,
      replacement: originalCode,
    });
    const isJsTsFile = /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(finding.filePath);
    const defaultTestPath = isJsTsFile
      ? finding.filePath.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, ".test.$1")
      : "tests/proofpatch.test.ts";

    return RepoRepairProposalSchema.parse({
      findingId: finding.id,
      rootCause: finding.explanation,
      patch: {
        filePath: finding.filePath,
        startLine,
        endLine,
        originalCode,
        proposedReplacement: originalCode,
        unifiedDiff,
        summary:
          "Local preview anchor — connect Gemini (Firebase AI Logic) for autonomous patch synthesis.",
      },
      regressionTest: {
        testFilePath: defaultTestPath,
        testCode: `import { describe, it } from "vitest";\n\ndescribe("${finding.filePath}", () => {\n  it.todo("verify remediation for: ${finding.title.replace(/"/g, "'")}");\n});`,
        expectedBehavior: finding.remediation,
      },
      assumptions: ["Target repository files were not executed on the host server."],
      limitations: [
        "Firebase AI Logic / Gemini is not active; returning static anchor preview.",
      ],
    });
  }

  // Include direct dependency context from dependencyGraph.
  const relatedFiles = bundle.dependencyGraph.edges
    .filter((e) => e.from === finding.filePath || e.to === finding.filePath)
    .map((e) => (e.from === finding.filePath ? e.to : e.from))
    .slice(0, 2);

  const relatedContext = relatedFiles
    .map((rf) => {
      const c = bundle.fileContents[rf];
      return c ? `### Dependency: ${rf}\n\`\`\`\n${c.slice(0, 2500)}\n\`\`\`` : "";
    })
    .filter(Boolean)
    .join("\n\n");

  const numberedTarget = lines
    .slice(0, 220)
    .map((line, i) => `${i + 1} | ${line}`)
    .join("\n");

  const revisionBlock = revisionFeedback
    ? `\n## Previous Verification Failure (Attempt #${revisionFeedback.attempt})\n${revisionFeedback.summary}\n${revisionFeedback.diagnostics.join("\n")}\nFix these issues cleanly.`
    : "";

  const prompt = [
    "You are ProofPatch Autonomous Repair Engineer.",
    `Target finding (${finding.severity} ${finding.category}): ${finding.title}`,
    `File: ${finding.filePath} (L${finding.startLine}-L${finding.endLine})`,
    `Explanation: ${finding.explanation}`,
    `Remediation guidance: ${finding.remediation}`,
    revisionBlock,
    "",
    "Produce a minimal, targeted patch (exact startLine, endLine, verbatim originalCode from those lines, and minimal proposedReplacement) plus a Vitest regression test.",
    "Never rewrite the entire file unnecessarily.",
    "",
    `### Target File: ${finding.filePath}`,
    "```",
    numberedTarget,
    "```",
    relatedContext,
  ]
    .filter(Boolean)
    .join("\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);

  let rawResponseText: string | null = null;
  let aiFallbackWarning: string | null = null;

  try {
    const res = await model.generateContent(
      {
        contents: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: REPAIR_RESPONSE_SCHEMA,
          temperature: 0.1,
          maxOutputTokens: 2048,
        },
      },
      { signal: controller.signal }
    );
    rawResponseText = res.response.text();
  } catch (error) {
    if (isFirebaseAIPermissionError(error)) {
      aiFallbackWarning = formatFirebaseAIError(error);
      if (typeof window !== "undefined") {
        try {
          const fallbackRes = await fetch("/api/ai/gemini", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              prompt: `${prompt}\n\nReturn ONLY valid JSON matching: { "rootCause": string, "patch": { "filePath": string, "startLine": number, "endLine": number, "originalCode": string, "proposedReplacement": string, "summary": string }, "regressionTest": { "testFilePath": string, "testCode": string, "expectedBehavior": string }, "assumptions": string[], "limitations": string[] }`,
              temperature: 0.1,
              maxOutputTokens: 2048,
            }),
          });
          if (fallbackRes.ok) {
            const json = (await fallbackRes.json()) as { text: string };
            rawResponseText = json.text;
          }
        } catch {
          // Use deterministic fallback below
        }
      }
    } else {
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }

  if (!rawResponseText) {
    const startLine = Math.min(Math.max(1, finding.startLine), Math.max(1, lines.length));
    const endLine = Math.min(Math.max(startLine, finding.endLine), Math.max(1, lines.length));
    const originalCode = lines.slice(startLine - 1, endLine).join("\n") || finding.quotation;
    const unifiedDiff = buildMinimalUnifiedDiff({
      filePath: finding.filePath,
      originalContent: targetContent || originalCode,
      startLine,
      endLine,
      replacement: originalCode,
    });
    const isJsTsFile = /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(finding.filePath);
    const defaultTestPath = isJsTsFile
      ? finding.filePath.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, ".test.$1")
      : "tests/proofpatch.test.ts";

    return RepoRepairProposalSchema.parse({
      findingId: finding.id,
      rootCause: finding.explanation,
      patch: {
        filePath: finding.filePath,
        startLine,
        endLine,
        originalCode,
        proposedReplacement: originalCode,
        unifiedDiff,
        summary:
          "Deterministic anchor preview — enable Firebase AI Logic in Firebase Console for Gemini patch synthesis.",
      },
      regressionTest: {
        testFilePath: defaultTestPath,
        testCode: `import { describe, it } from "vitest";\n\ndescribe("${finding.filePath}", () => {\n  it.todo("verify remediation for: ${finding.title.replace(/"/g, "'")}");\n});`,
        expectedBehavior: finding.remediation,
      },
      assumptions: ["Target repository files were not executed on the host server."],
      limitations: [
        aiFallbackWarning ??
          "Gemini inference was unavailable; showing deterministic anchor preview.",
      ],
    });
  }

  const parsed = parseGeminiJsonPayload<{
      rootCause: string;
      patch: {
        filePath: string;
        startLine: number;
        endLine: number;
        originalCode: string;
        proposedReplacement: string;
        summary: string;
      };
      regressionTest: {
        testFilePath: string;
        testCode: string;
        expectedBehavior: string;
      };
      assumptions: string[];
      limitations: string[];
    }>(rawResponseText);

    const targetPath = bundle.fileContents[parsed.patch.filePath]
      ? parsed.patch.filePath
      : finding.filePath;
    const actualContent = bundle.fileContents[targetPath] ?? targetContent;
    const actualLines = actualContent.replace(/\r\n/g, "\n").split("\n");
    const safeStart = Math.min(Math.max(1, parsed.patch.startLine), actualLines.length);
    const safeEnd = Math.min(Math.max(safeStart, parsed.patch.endLine), actualLines.length);
    const groundedOriginal = actualLines.slice(safeStart - 1, safeEnd).join("\n");
    const unifiedDiff = buildMinimalUnifiedDiff({
      filePath: targetPath,
      originalContent: actualContent,
      startLine: safeStart,
      endLine: safeEnd,
      replacement: parsed.patch.proposedReplacement,
    });

    const safeTestPath = /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(
      parsed.regressionTest.testFilePath
    )
      ? parsed.regressionTest.testFilePath
      : /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(targetPath)
        ? targetPath.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, ".test.$1")
        : "tests/proofpatch.test.ts";

    return RepoRepairProposalSchema.parse({
      findingId: finding.id,
      rootCause: parsed.rootCause,
      patch: {
        filePath: targetPath,
        startLine: safeStart,
        endLine: safeEnd,
        originalCode:
          groundedOriginal.trim() === parsed.patch.originalCode.trim()
            ? groundedOriginal
            : parsed.patch.originalCode,
        proposedReplacement: parsed.patch.proposedReplacement,
        unifiedDiff,
        summary: parsed.patch.summary,
      },
      regressionTest: {
        ...parsed.regressionTest,
        testFilePath: safeTestPath,
      },
      assumptions: parsed.assumptions,
      limitations: parsed.limitations,
    });
}
