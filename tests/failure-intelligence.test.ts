import { describe, expect, it } from "vitest";
import { buildAnalysisPrompt } from "@/lib/debug/analyzer";
import {
  buildFailureIntelligenceContext,
  normalizeStackFilePath,
} from "@/lib/debug/failureIntelligence";
import {
  InvestigationInputSchema,
  type InvestigationInput,
} from "@/lib/schemas/investigation";

function makeCodeWithLines(count: number, markerLine?: number, markerCode?: string): string {
  return Array.from({ length: count }, (_, i) => {
    const lineNum = i + 1;
    if (lineNum === markerLine && markerCode) {
      return markerCode;
    }
    return `export const line${lineNum} = ${lineNum};`;
  }).join("\n");
}

describe("Failure Intelligence Engine", () => {
  it("parses valid Node.js and browser stack traces and matches source files", () => {
    const input: InvestigationInput = {
      language: "typescript",
      errorLog: [
        "TypeError: Cannot read properties of undefined (reading 'trim')",
        "    at normalizeUserEmail (C:\\workspace\\app\\src\\utils\\userParser.ts:8:28)",
        "parseCheckoutPayload@https://localhost:3000/src/services/checkout.ts:15:4",
      ].join("\n"),
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/utils/userParser.ts",
          content: makeCodeWithLines(12, 8, "  return user.email.trim();"),
        },
        {
          id: "f2",
          fileName: "src/services/checkout.ts",
          content: makeCodeWithLines(20, 15, "  return normalizeUserEmail(payload.user);"),
        },
      ],
    };

    const ctx = buildFailureIntelligenceContext(input);

    expect(ctx.errorType).toBe("TypeError");
    expect(ctx.frames).toHaveLength(2);
    expect(ctx.frames[0]).toMatchObject({
      functionName: "normalizeUserEmail",
      matchedSourceFile: "src/utils/userParser.ts",
      line: 8,
      column: 28,
      status: "matched",
    });
    expect(ctx.frames[1]).toMatchObject({
      functionName: "parseCheckoutPayload",
      matchedSourceFile: "src/services/checkout.ts",
      line: 15,
      column: 4,
      status: "matched",
    });
    expect(ctx.missingSourceFiles).toEqual([]);
  });

  it("identifies missing source files and internal runtime frames without crashing", () => {
    const input: InvestigationInput = {
      language: "javascript",
      errorLog: [
        "ReferenceError: config is not defined",
        "    at loadConfig (src/config/loader.js:4:10)",
        "    at runApp (src/index.js:12:3)",
        "    at Module._compile (node:internal/modules/cjs/loader:1358:14)",
      ].join("\n"),
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/index.js",
          content: makeCodeWithLines(16, 12, "loadConfig();"),
        },
      ],
    };

    const ctx = buildFailureIntelligenceContext(input);

    expect(ctx.missingSourceFiles).toEqual(["src/config/loader.js"]);
    expect(ctx.frames[1].status).toBe("matched");
    expect(ctx.frames[2].status).toBe("internal-runtime");
  });

  it("handles invalid line numbers (zero, negative, and out-of-bounds) gracefully", () => {
    const input: InvestigationInput = {
      language: "typescript",
      errorLog: [
        "Error: Bad frame coordinates",
        "    at zeroFn (src/app.ts:0:5)",
        "    at negativeFn (src/app.ts:-4:2)",
        "    at oobFn (src/app.ts:999:1)",
      ].join("\n"),
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/app.ts",
          content: makeCodeWithLines(5),
        },
      ],
    };

    const ctx = buildFailureIntelligenceContext(input);

    expect(ctx.frames).toHaveLength(3);
    expect(ctx.frames.every((f) => f.status === "invalid-line")).toBe(true);
    expect(ctx.warnings.some((w) => w.includes("Invalid line number"))).toBe(true);
    expect(ctx.warnings.some((w) => w.includes("only has 5 lines"))).toBe(true);
  });

  it("preserves multiple stack frames and does not assume frame 0 is the root cause", () => {
    const input: InvestigationInput = {
      language: "typescript",
      errorLog: [
        "Error: Assertion failed inside helper",
        "    at assertPositive (src/math.ts:4:9)",
        "    at calculateDiscount (src/pricing.ts:12:5)",
        "    at applyCoupon (src/pricing.ts:28:12)",
      ].join("\n"),
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/math.ts",
          content: makeCodeWithLines(10, 4, "  if (n <= 0) throw new Error('negative');"),
        },
        {
          id: "f2",
          fileName: "src/pricing.ts",
          content: makeCodeWithLines(35, 28, "  return calculateDiscount(-10);"),
        },
      ],
    };

    const ctx = buildFailureIntelligenceContext(input);
    const prompt = buildAnalysisPrompt(input, ctx);

    expect(ctx.candidateRootCauseFrames).toHaveLength(3);
    expect(ctx.extractedWindows.length).toBeGreaterThanOrEqual(2);
    expect(prompt).toContain("Do NOT assume the first stack frame (#0) is always the root cause");
    expect(prompt).toContain("applyCoupon");
  });

  it("handles malformed and incomplete logs cleanly", () => {
    const input: InvestigationInput = {
      language: "javascript",
      errorLog: "something exploded randomly without a stack trace\n   at <anonymous>",
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/worker.js",
          content: makeCodeWithLines(10, 3, "processJob();"),
        },
      ],
    };

    const ctx = buildFailureIntelligenceContext(input);

    expect(ctx.errorType).toBe("UnhandledError");
    expect(ctx.errorMessage).toContain("something exploded randomly");
    expect(ctx.unresolvedReferences).toContain("at <anonymous>");
    expect(ctx.extractedWindows).toHaveLength(1);
    expect(ctx.extractedWindows[0].fileName).toBe("src/worker.js");
  });

  it("bounds large inputs and avoids transmitting unnecessary source lines", () => {
    const hugeLines = Array.from({ length: 300 }, (_, i) => `at fn${i} (src/big.ts:25:1)`).join("\n");
    const bigFile = makeCodeWithLines(200, 25, "  throw new Error('boom');");

    const input: InvestigationInput = {
      language: "typescript",
      errorLog: `Error: Boom\n${hugeLines}`,
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/big.ts",
          content: bigFile,
        },
        {
          id: "f2",
          fileName: "src/unused.ts",
          content: makeCodeWithLines(120),
        },
      ],
    };

    const ctx = buildFailureIntelligenceContext(input);
    const prompt = buildAnalysisPrompt(input, ctx);

    expect(ctx.truncatedLog).toBe(true);
    expect(ctx.frames.length).toBeLessThanOrEqual(50);
    expect(ctx.unreferencedSuppliedFiles).toEqual(["src/unused.ts"]);
    // Line 25 +- 5 => lines 20..30 only (not line 180 or unused.ts)
    expect(ctx.extractedWindows[0].startLine).toBe(20);
    expect(ctx.extractedWindows[0].endLine).toBe(30);
    expect(prompt).not.toContain("line180");
    expect(prompt).not.toContain("src/unused.ts");
  });

  it("rejects unsupported file types in InvestigationInputSchema", () => {
    const parsed = InvestigationInputSchema.safeParse({
      language: "typescript",
      errorLog: "SyntaxError: unexpected token",
      sourceFiles: [
        {
          id: "f1",
          fileName: "main.py",
          content: "def main(): pass",
        },
      ],
    });

    expect(parsed.success).toBe(false);
  });

  it("blocks path traversal attempts in source file names and stack frames", () => {
    const schemaAttempt = InvestigationInputSchema.safeParse({
      language: "typescript",
      errorLog: "Error: bad path",
      sourceFiles: [
        {
          id: "f1",
          fileName: "../../etc/passwd.ts",
          content: "export const x = 1;",
        },
      ],
    });
    expect(schemaAttempt.success).toBe(false);

    const absoluteAttempt = InvestigationInputSchema.safeParse({
      language: "javascript",
      errorLog: "Error: bad path",
      sourceFiles: [
        {
          id: "f1",
          fileName: "/etc/secret.js",
          content: "export const x = 1;",
        },
      ],
    });
    expect(absoluteAttempt.success).toBe(false);

    expect(normalizeStackFilePath("../../secret.ts")).toEqual({
      path: null,
      unsafe: true,
    });

    const ctx = buildFailureIntelligenceContext({
      language: "typescript",
      errorLog: "Error: traversal\n    at steal (../../etc/shadow.ts:1:1)",
      sourceFiles: [
        {
          id: "f1",
          fileName: "src/safe.ts",
          content: "export const ok = true;",
        },
      ],
    });

    expect(ctx.frames[0].status).toBe("invalid-path");
    expect(ctx.warnings.some((w) => w.includes("path traversal"))).toBe(true);
  });
});
