import {
  FailureIntelligenceContextSchema,
  InvestigationInputSchema,
  type ExtractedSourceWindow,
  type FailureIntelligenceContext,
  type InvestigationInput,
  type ParsedStackFrame,
  type SourceFileInput,
} from "@/lib/schemas/investigation";

const MAX_LOG_LINES = 200;
const MAX_PARSED_FRAMES = 50;
const CONTEXT_LINE_RADIUS = 5;
const FALLBACK_HEAD_LINES = 25;
const MAX_WINDOW_CHARS = 12000;
const JS_TS_EXT_REGEX = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;
const TRAVERSAL_REGEX = /(?:^|[\\/])\.\.(?:[\\/]|$)/;

interface NormalizedPathResult {
  path: string | null;
  unsafe: boolean;
}

export function normalizeStackFilePath(rawPath: string): NormalizedPathResult {
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { path: null, unsafe: false };
  }

  if (trimmed.includes("\0") || TRAVERSAL_REGEX.test(trimmed)) {
    return { path: null, unsafe: true };
  }

  if (trimmed.startsWith("node:")) {
    return { path: trimmed, unsafe: false };
  }

  let cleaned = trimmed
    .replace(/^webpack-internal:\/\/\/(\([^)]+\)\/)?/i, "")
    .replace(/^webpack:\/\/\/?/i, "")
    .replace(/^file:\/\/\//i, "")
    .replace(/^https?:\/\/[^/]+\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/\\/g, "/");

  if (TRAVERSAL_REGEX.test(cleaned)) {
    return { path: null, unsafe: true };
  }

  // Strip Windows drive letter (e.g. C:/) from stack frame paths after traversal check.
  cleaned = cleaned.replace(/^[a-zA-Z]:\//, "");
  cleaned = cleaned.replace(/\/{2,}/g, "/").replace(/^\/+/, "").replace(/^\.\//, "");

  if (!cleaned) {
    return { path: null, unsafe: false };
  }

  return { path: cleaned, unsafe: false };
}

function isInternalRuntimePath(normalizedPath: string): boolean {
  return (
    normalizedPath.startsWith("node:") ||
    normalizedPath.includes("node_modules/") ||
    normalizedPath.startsWith("internal/") ||
    normalizedPath === "<anonymous>" ||
    normalizedPath === "native"
  );
}

function parseErrorHeader(lines: string[]): {
  errorType: string;
  errorMessage: string;
} {
  const firstNonEmpty = lines.find((line) => line.trim().length > 0)?.trim() ?? "";
  if (!firstNonEmpty) {
    return {
      errorType: "UnknownError",
      errorMessage: "Empty or malformed error log.",
    };
  }

  // TypeScript compiler diagnostic: file.ts(8,28): error TS2339: Property 'x' does not exist...
  const tsDiagnosticMatch = /error\s+(TS\d+)\s*:\s*(.+)$/i.exec(firstNonEmpty);
  if (tsDiagnosticMatch) {
    return {
      errorType: `TypeScript ${tsDiagnosticMatch[1].toUpperCase()}`,
      errorMessage: tsDiagnosticMatch[2].trim(),
    };
  }

  const standardErrorMatch =
    /^(?:Uncaught\s+)?([A-Za-z_$][\w$]*(?:Error|Exception)?)\s*:\s*(.+)$/.exec(
      firstNonEmpty
    );
  if (standardErrorMatch) {
    return {
      errorType: standardErrorMatch[1],
      errorMessage: standardErrorMatch[2].trim(),
    };
  }

  return {
    errorType: "UnhandledError",
    errorMessage: firstNonEmpty.slice(0, 300),
  };
}

interface RawFrameMatch {
  rawLine: string;
  functionName: string | null;
  rawFilePath: string | null;
  rawLineNum: string | null;
  rawColNum: string | null;
}

function matchFrameLine(line: string): RawFrameMatch | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  // V8 / Node / Chrome: at fnName (path:line:col)
  const v8Paren =
    /^at\s+(?:async\s+)?(?:new\s+)?(.+?)\s+\((.+?):(-?\d+)(?::(-?\d+))?\)$/.exec(
      trimmed
    );
  if (v8Paren) {
    return {
      rawLine: trimmed,
      functionName: v8Paren[1].trim(),
      rawFilePath: v8Paren[2].trim(),
      rawLineNum: v8Paren[3],
      rawColNum: v8Paren[4] ?? null,
    };
  }

  // V8 / Node / Chrome without parens: at path:line:col
  const v8Bare =
    /^at\s+(?:async\s+)?(.+?):(-?\d+)(?::(-?\d+))?$/.exec(trimmed);
  if (v8Bare) {
    return {
      rawLine: trimmed,
      functionName: null,
      rawFilePath: v8Bare[1].trim(),
      rawLineNum: v8Bare[2],
      rawColNum: v8Bare[3] ?? null,
    };
  }

  // Firefox / Safari: fnName@path:line:col or @path:line:col
  const ffMatch = /^(.*?)@(.+?):(-?\d+)(?::(-?\d+))?$/.exec(trimmed);
  if (ffMatch) {
    const fn = ffMatch[1].trim();
    return {
      rawLine: trimmed,
      functionName: fn.length > 0 ? fn : null,
      rawFilePath: ffMatch[2].trim(),
      rawLineNum: ffMatch[3],
      rawColNum: ffMatch[4] ?? null,
    };
  }

  // TypeScript compiler diagnostic: path(line,col): error TSxxxx: ...
  const tsDiag =
    /^([^\s(].+?\.(?:ts|tsx|js|jsx|mjs|cjs))\((\d+),(\d+)\)\s*:\s*error\s+TS\d+/i.exec(
      trimmed
    );
  if (tsDiag) {
    return {
      rawLine: trimmed,
      functionName: null,
      rawFilePath: tsDiag[1].trim(),
      rawLineNum: tsDiag[2],
      rawColNum: tsDiag[3],
    };
  }

  // Unresolved V8 stack frame like "at <anonymous>" or "at native"
  if (/^at\s+/.test(trimmed)) {
    return {
      rawLine: trimmed,
      functionName: trimmed.replace(/^at\s+/, "").trim() || null,
      rawFilePath: null,
      rawLineNum: null,
      rawColNum: null,
    };
  }

  return null;
}

function matchSuppliedFile(
  normalizedPath: string,
  sourceFiles: SourceFileInput[]
): SourceFileInput | null {
  const normalizedPairs = sourceFiles.map((file) => ({
    file,
    norm: normalizeStackFilePath(file.fileName).path ?? file.fileName,
  }));

  const exact = normalizedPairs.find((pair) => pair.norm === normalizedPath);
  if (exact) return exact.file;

  const suffix = normalizedPairs.find(
    (pair) =>
      normalizedPath.endsWith(`/${pair.norm}`) ||
      pair.norm.endsWith(`/${normalizedPath}`)
  );
  if (suffix) return suffix.file;

  const baseName = normalizedPath.split("/").pop();
  if (baseName) {
    const baseMatches = normalizedPairs.filter(
      (pair) => pair.norm.split("/").pop() === baseName
    );
    if (baseMatches.length === 1) {
      return baseMatches[0].file;
    }
  }

  return null;
}

function mergeLineRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [sorted[0]];

  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i];
    const last = merged[merged.length - 1];
    if (current[0] <= last[1] + 1) {
      last[1] = Math.max(last[1], current[1]);
    } else {
      merged.push(current);
    }
  }

  return merged;
}

function formatSnippetWindow(
  lines: string[],
  startLine: number,
  endLine: number,
  highlighted: Set<number>
): string {
  const width = String(endLine).length;
  const output: string[] = [];

  for (let lineNum = startLine; lineNum <= endLine; lineNum += 1) {
    const marker = highlighted.has(lineNum) ? ">" : " ";
    const padded = String(lineNum).padStart(width, " ");
    output.push(`${marker} ${padded} | ${lines[lineNum - 1] ?? ""}`);
  }

  return output.join("\n");
}

export function buildFailureIntelligenceContext(
  rawInput: InvestigationInput
): FailureIntelligenceContext {
  const parsedInput = InvestigationInputSchema.parse(rawInput);

  const allLines = parsedInput.errorLog.split(/\r?\n/);
  const truncatedLog = allLines.length > MAX_LOG_LINES;
  const boundedLines = allLines.slice(0, MAX_LOG_LINES);

  const { errorType, errorMessage } = parseErrorHeader(boundedLines);

  const warnings: string[] = [];
  if (truncatedLog) {
    warnings.push(
      `Error log exceeded ${MAX_LOG_LINES} lines; truncated to first ${MAX_LOG_LINES} lines.`
    );
  }

  const frames: ParsedStackFrame[] = [];
  const missingSourceSet = new Set<string>();
  const unresolvedSet = new Set<string>();

  for (const line of boundedLines) {
    if (frames.length >= MAX_PARSED_FRAMES) {
      warnings.push(`Stack trace truncated at ${MAX_PARSED_FRAMES} frames.`);
      break;
    }

    const match = matchFrameLine(line);
    if (!match) continue;

    const index = frames.length;
    if (!match.rawFilePath) {
      unresolvedSet.add(match.rawLine);
      frames.push({
        index,
        rawLine: match.rawLine,
        functionName: match.functionName,
        rawFilePath: null,
        normalizedPath: null,
        line: null,
        column: null,
        matchedSourceFile: null,
        status: "unresolved",
      });
      continue;
    }

    const normResult = normalizeStackFilePath(match.rawFilePath);
    if (normResult.unsafe) {
      warnings.push(
        `Rejected unsafe path traversal reference in frame ${index + 1}: ${match.rawFilePath}`
      );
      unresolvedSet.add(match.rawFilePath);
      frames.push({
        index,
        rawLine: match.rawLine,
        functionName: match.functionName,
        rawFilePath: match.rawFilePath,
        normalizedPath: null,
        line: null,
        column: null,
        matchedSourceFile: null,
        status: "invalid-path",
      });
      continue;
    }

    const parsedLine = match.rawLineNum ? Number(match.rawLineNum) : NaN;
    const validLine =
      Number.isInteger(parsedLine) && parsedLine >= 1 && parsedLine <= 1_000_000
        ? parsedLine
        : null;

    const parsedCol = match.rawColNum ? Number(match.rawColNum) : NaN;
    const validCol =
      Number.isInteger(parsedCol) && parsedCol >= 1 && parsedCol <= 100_000
        ? parsedCol
        : null;

    if (match.rawLineNum && validLine === null) {
      warnings.push(
        `Invalid line number (${match.rawLineNum}) at frame ${index + 1}.`
      );
    }

    const normalizedPath = normResult.path;
    if (!normalizedPath) {
      unresolvedSet.add(match.rawLine);
      frames.push({
        index,
        rawLine: match.rawLine,
        functionName: match.functionName,
        rawFilePath: match.rawFilePath,
        normalizedPath: null,
        line: validLine,
        column: validCol,
        matchedSourceFile: null,
        status: validLine === null ? "invalid-line" : "unresolved",
      });
      continue;
    }

    if (isInternalRuntimePath(normalizedPath)) {
      frames.push({
        index,
        rawLine: match.rawLine,
        functionName: match.functionName,
        rawFilePath: match.rawFilePath,
        normalizedPath,
        line: validLine,
        column: validCol,
        matchedSourceFile: null,
        status: "internal-runtime",
      });
      continue;
    }

    const matchedFile = matchSuppliedFile(normalizedPath, parsedInput.sourceFiles);
    if (matchedFile) {
      const fileLines = matchedFile.content.split(/\r?\n/);
      if (validLine !== null && validLine > fileLines.length) {
        warnings.push(
          `Frame ${index + 1} references line ${validLine} in ${matchedFile.fileName}, which only has ${fileLines.length} lines.`
        );
        frames.push({
          index,
          rawLine: match.rawLine,
          functionName: match.functionName,
          rawFilePath: match.rawFilePath,
          normalizedPath,
          line: null,
          column: validCol,
          matchedSourceFile: matchedFile.fileName,
          status: "invalid-line",
        });
      } else {
        frames.push({
          index,
          rawLine: match.rawLine,
          functionName: match.functionName,
          rawFilePath: match.rawFilePath,
          normalizedPath,
          line: validLine,
          column: validCol,
          matchedSourceFile: matchedFile.fileName,
          status: validLine === null ? "invalid-line" : "matched",
        });
      }
      continue;
    }

    if (!JS_TS_EXT_REGEX.test(normalizedPath)) {
      unresolvedSet.add(normalizedPath);
      frames.push({
        index,
        rawLine: match.rawLine,
        functionName: match.functionName,
        rawFilePath: match.rawFilePath,
        normalizedPath,
        line: validLine,
        column: validCol,
        matchedSourceFile: null,
        status: "unresolved",
      });
      continue;
    }

    missingSourceSet.add(normalizedPath);
    frames.push({
      index,
      rawLine: match.rawLine,
      functionName: match.functionName,
      rawFilePath: match.rawFilePath,
      normalizedPath,
      line: validLine,
      column: validCol,
      matchedSourceFile: null,
      status: "missing-source",
    });
  }

  // Extract context around ALL matched user frames (root cause may be deeper than frame 0).
  const candidateRootCauseFrames = frames.filter(
    (frame) => frame.status === "matched"
  );

  const extractedWindows: ExtractedSourceWindow[] = [];
  const referencedFiles = new Set<string>();
  let totalWindowChars = 0;

  for (const file of parsedInput.sourceFiles) {
    const fileLines = file.content.split(/\r?\n/);
    const fileFrames = frames.filter(
      (f) => f.matchedSourceFile === file.fileName && f.line !== null
    );

    if (fileFrames.length === 0) {
      continue;
    }

    referencedFiles.add(file.fileName);
    const highlighted = new Set<number>();
    const rawRanges: Array<[number, number]> = [];

    for (const frame of fileFrames) {
      if (frame.line === null) continue;
      highlighted.add(frame.line);
      rawRanges.push([
        Math.max(1, frame.line - CONTEXT_LINE_RADIUS),
        Math.min(fileLines.length, frame.line + CONTEXT_LINE_RADIUS),
      ]);
    }

    for (const [startLine, endLine] of mergeLineRanges(rawRanges)) {
      const snippet = formatSnippetWindow(fileLines, startLine, endLine, highlighted);
      if (totalWindowChars + snippet.length > MAX_WINDOW_CHARS) {
        warnings.push("Context window budget reached; omitted remaining source slices.");
        break;
      }
      totalWindowChars += snippet.length;
      extractedWindows.push({
        fileName: file.fileName,
        startLine,
        endLine,
        highlightedLines: Array.from(highlighted).filter(
          (l) => l >= startLine && l <= endLine
        ),
        snippet,
      });
    }
  }

  const unreferencedSuppliedFiles = parsedInput.sourceFiles
    .map((f) => f.fileName)
    .filter((name) => !referencedFiles.has(name));

  // If no frames matched any supplied file (e.g. malformed log or line-exceeded file), include a bounded head slice of the first file.
  if (extractedWindows.length === 0 && parsedInput.sourceFiles.length > 0) {
    const primary = parsedInput.sourceFiles[0];
    const lines = primary.content.split(/\r?\n/);
    const endLine = Math.min(lines.length, FALLBACK_HEAD_LINES);
    const snippet = formatSnippetWindow(lines, 1, endLine, new Set<number>());
    extractedWindows.push({
      fileName: primary.fileName,
      startLine: 1,
      endLine,
      highlightedLines: [],
      snippet,
    });
  }

  return FailureIntelligenceContextSchema.parse({
    language: parsedInput.language,
    errorType,
    errorMessage,
    expectedBehavior: parsedInput.expectedBehavior,
    frames,
    candidateRootCauseFrames,
    extractedWindows,
    missingSourceFiles: Array.from(missingSourceSet),
    unresolvedReferences: Array.from(unresolvedSet),
    unreferencedSuppliedFiles,
    warnings,
    truncatedLog,
  });
}
