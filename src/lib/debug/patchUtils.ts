export function buildMinimalUnifiedDiff(params: {
  filePath: string;
  originalContent: string;
  startLine: number;
  endLine: number;
  replacement: string;
}): string {
  const fileLines = params.originalContent.replace(/\r\n/g, "\n").split("\n");
  const safeStart = Math.max(1, Math.min(params.startLine, fileLines.length));
  const safeEnd = Math.max(safeStart, Math.min(params.endLine, fileLines.length));

  const oldSlice = fileLines.slice(safeStart - 1, safeEnd);
  const newSlice = params.replacement.replace(/\r\n/g, "\n").split("\n");

  const contextBefore = safeStart > 1 ? [` ${fileLines[safeStart - 2]}`] : [];
  const contextAfter =
    safeEnd < fileLines.length ? [` ${fileLines[safeEnd]}`] : [];

  const hunkStart = safeStart > 1 ? safeStart - 1 : safeStart;
  const oldCount = oldSlice.length + contextBefore.length + contextAfter.length;
  const newCount = newSlice.length + contextBefore.length + contextAfter.length;

  return [
    `--- a/${params.filePath}`,
    `+++ b/${params.filePath}`,
    `@@ -${hunkStart},${oldCount} +${hunkStart},${newCount} @@`,
    ...contextBefore,
    ...oldSlice.map((line) => `-${line}`),
    ...newSlice.map((line) => `+${line}`),
    ...contextAfter,
  ].join("\n");
}

export function applyAnchoredLineReplacement(params: {
  originalContent: string;
  startLine: number;
  endLine: number;
  replacement: string;
}): string {
  const lines = params.originalContent.replace(/\r\n/g, "\n").split("\n");
  const replacementLines = params.replacement.replace(/\r\n/g, "\n").split("\n");
  const updated = [
    ...lines.slice(0, params.startLine - 1),
    ...replacementLines,
    ...lines.slice(params.endLine),
  ];
  return updated.join("\n");
}

export function sanitizeTestExportFileName(rawFileName: string): string {
  const baseName = rawFileName.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = baseName.replace(/[^a-zA-Z0-9._-]/g, "");
  if (!cleaned || cleaned.startsWith(".")) {
    return "regression.test.ts";
  }
  return /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(cleaned)
    ? cleaned
    : `${cleaned.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/i, "")}.test.ts`;
}

export function sanitizePatchExportFileName(rawTargetFile: string): string {
  const baseName = rawTargetFile.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = baseName.replace(/[^a-zA-Z0-9._-]/g, "");
  if (!cleaned || cleaned.startsWith(".")) {
    return "proofpatch.patch";
  }
  return cleaned.endsWith(".patch") ? cleaned : `${cleaned}.patch`;
}

