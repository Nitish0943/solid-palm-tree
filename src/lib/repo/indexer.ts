import fs from "fs/promises";
import path from "path";
import ts from "typescript";
import type {
  AstChunk,
  DependencyGraph,
  RepoFileIndexEntry,
} from "@/lib/schemas/repository";

const EXCLUDED_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "out",
  "coverage",
  ".turbo",
  ".vercel",
  ".cache",
]);

const EXCLUDED_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  ".DS_Store",
]);

const MAX_FILE_SIZE_BYTES = 200_000;
const MAX_INDEXED_FILES = 150;
const MAX_CONTENT_FILES = 80;
const MAX_CHUNKS_PER_FILE = 25;

const FRAMEWORK_SIGNATURES: Array<[string, string]> = [
  ["next", "Next.js"],
  ["react", "React"],
  ["express", "Express"],
  ["fastify", "Fastify"],
  ["@nestjs/core", "NestJS"],
  ["vite", "Vite"],
  ["vitest", "Vitest"],
  ["jest", "Jest"],
  ["tailwindcss", "Tailwind CSS"],
  ["firebase", "Firebase"],
  ["zod", "Zod"],
  ["prisma", "Prisma"],
  ["typescript", "TypeScript"],
];

function detectFileLanguage(
  filePath: string
): RepoFileIndexEntry["language"] {
  const lower = filePath.toLowerCase();
  if (/\.(ts|tsx|mts|cts)$/.test(lower)) return "typescript";
  if (/\.(js|jsx|mjs|cjs)$/.test(lower)) return "javascript";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".md") || lower.endsWith(".mdx")) return "markdown";
  if (lower.endsWith(".css") || lower.endsWith(".scss")) return "css";
  return "other";
}

function isBinaryOrGeneratedFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (EXCLUDED_FILES.has(lower)) return true;
  if (lower.includes(".min.")) return true;
  return /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|pdf|zip|tar|gz|exe|dll|so|dylib|map|lock)$/i.test(
    lower
  );
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function isTestFilePath(filePath: string): boolean {
  return /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(
    filePath
  );
}

function isLikelyEntryPoint(filePath: string, pkgMain?: string): boolean {
  const normalized = filePath.replace(/^\.\//, "");
  if (pkgMain && normalized === pkgMain.replace(/^\.\//, "")) {
    return true;
  }
  return /^(?:src\/)?(?:index|main|server|app)\.(ts|tsx|js|jsx)$|^src\/app\/(?:page|layout|route)\.(ts|tsx|js|jsx)$/.test(
    normalized
  );
}

function getScriptKind(filePath: string): ts.ScriptKind {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".tsx")) return ts.ScriptKind.TSX;
  if (lower.endsWith(".jsx")) return ts.ScriptKind.JSX;
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return ts.ScriptKind.JS;
  }
  return ts.ScriptKind.TS;
}

export function extractAstChunksAndMetadata(
  filePath: string,
  content: string
): {
  imports: string[];
  exports: string[];
  chunks: AstChunk[];
} {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const lang = detectFileLanguage(filePath);

  if (lang !== "typescript" && lang !== "javascript") {
    const boundedCode = lines.slice(0, 120).join("\n");
    return {
      imports: [],
      exports: [],
      chunks: boundedCode.trim()
        ? [
            {
              id: `${filePath}:1`,
              filePath,
              kind: "module",
              name: path.posix.basename(filePath),
              startLine: 1,
              endLine: Math.min(lines.length, 120),
              tokenEstimate: estimateTokens(boundedCode),
              code: boundedCode,
            },
          ]
        : [],
    };
  }

  const sf = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.ESNext,
    true,
    getScriptKind(filePath)
  );

  const imports: string[] = [];
  const exports: string[] = [];
  const chunks: AstChunk[] = [];

  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      imports.push(stmt.moduleSpecifier.text);
      continue;
    }

    if (ts.isExportAssignment(stmt)) {
      exports.push("default");
    }

    const startLine =
      sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
    const endLine = sf.getLineAndCharacterOfPosition(stmt.getEnd()).line + 1;
    const slice = lines.slice(startLine - 1, endLine).join("\n");

    let kind: AstChunk["kind"] | null = null;
    let name: string | null = null;

    if (ts.isFunctionDeclaration(stmt)) {
      kind = "function";
      name = stmt.name?.text ?? "anonymousFunction";
    } else if (ts.isClassDeclaration(stmt)) {
      kind = "class";
      name = stmt.name?.text ?? "AnonymousClass";
    } else if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) {
      kind = "interface";
      name = stmt.name.text;
    } else if (ts.isVariableStatement(stmt)) {
      const decl = stmt.declarationList.declarations[0];
      if (decl && ts.isIdentifier(decl.name) && decl.initializer) {
        const init = decl.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          kind = /^[A-Z]/.test(decl.name.text) ? "component" : "function";
          name = decl.name.text;
        }
      }
    }

    const hasExportModifier =
      ts.canHaveModifiers(stmt) &&
      ts
        .getModifiers(stmt)
        ?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword);
    if (hasExportModifier && name) {
      exports.push(name);
    }

    if (kind && name && chunks.length < MAX_CHUNKS_PER_FILE) {
      chunks.push({
        id: `${filePath}:${startLine}:${name}`,
        filePath,
        kind,
        name,
        startLine,
        endLine,
        tokenEstimate: estimateTokens(slice),
        code: slice.slice(0, 6000),
      });
    }
  }

  if (chunks.length === 0 && content.trim().length > 0) {
    const endLine = Math.min(lines.length, 120);
    const bounded = lines.slice(0, endLine).join("\n").slice(0, 6000);
    chunks.push({
      id: `${filePath}:1:module`,
      filePath,
      kind: "module",
      name: path.posix.basename(filePath),
      startLine: 1,
      endLine,
      tokenEstimate: estimateTokens(bounded),
      code: bounded,
    });
  }

  return { imports, exports, chunks };
}

function resolveRelativeImport(
  fromFile: string,
  specifier: string,
  knownFiles: Set<string>
): string | null {
  if (!specifier.startsWith(".") && !specifier.startsWith("@/")) {
    return null;
  }

  const baseTarget = specifier.startsWith("@/")
    ? `src/${specifier.slice(2)}`
    : path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));

  const candidates = [
    baseTarget,
    `${baseTarget}.ts`,
    `${baseTarget}.tsx`,
    `${baseTarget}.js`,
    `${baseTarget}.jsx`,
    `${baseTarget}/index.ts`,
    `${baseTarget}/index.tsx`,
    `${baseTarget}/index.js`,
  ];

  return candidates.find((c) => knownFiles.has(c)) ?? null;
}

export function buildRepositoryIndexFromFiles(
  fileMap: Map<string, string>,
  excludedCount = 0
): {
  frameworks: string[];
  packageDependencies: string[];
  packageScripts: Record<string, string>;
  files: RepoFileIndexEntry[];
  chunks: AstChunk[];
  dependencyGraph: DependencyGraph;
  fileContents: Record<string, string>;
  excludedCount: number;
} {
  let pkgMain: string | undefined;
  const packageDependencies: string[] = [];
  const packageScripts: Record<string, string> = {};
  const frameworksSet = new Set<string>();

  const rawPkg = fileMap.get("package.json");
  if (rawPkg) {
    try {
      const pkg = JSON.parse(rawPkg) as {
        main?: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      pkgMain = pkg.main;
      if (pkg.scripts) {
        for (const [k, v] of Object.entries(pkg.scripts)) {
          if (typeof v === "string") packageScripts[k] = v;
        }
      }
      const allDeps = {
        ...(pkg.dependencies ?? {}),
        ...(pkg.devDependencies ?? {}),
      };
      for (const depName of Object.keys(allDeps)) {
        packageDependencies.push(depName);
      }
      for (const [depKey, label] of FRAMEWORK_SIGNATURES) {
        if (depKey in allDeps) {
          frameworksSet.add(label);
        }
      }
    } catch {
      // malformed package.json does not abort indexing
    }
  }

  const knownFiles = new Set(fileMap.keys());
  const files: RepoFileIndexEntry[] = [];
  const chunks: AstChunk[] = [];
  const fileContents: Record<string, string> = {};
  const edges: Array<{ from: string; to: string }> = [];
  const degreeMap = new Map<string, number>();

  const sortedPaths = Array.from(fileMap.keys()).sort((a, b) => {
    const aSeg = a.split("/")[0] ?? a;
    const bSeg = b.split("/")[0] ?? b;
    const aPriority = entryWalkPriority(aSeg, a.includes("/"));
    const bPriority = entryWalkPriority(bSeg, b.includes("/"));
    return aPriority !== bPriority ? aPriority - bPriority : a.localeCompare(b);
  });

  for (const relPath of sortedPaths) {
    const content = fileMap.get(relPath) ?? "";
    const lang = detectFileLanguage(relPath);
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const parsed = extractAstChunksAndMetadata(relPath, content);
    const entryPoint = isLikelyEntryPoint(relPath, pkgMain);

    files.push({
      path: relPath,
      language: lang,
      sizeBytes: Buffer.byteLength(content, "utf8"),
      lineCount: lines.length,
      imports: parsed.imports,
      exports: parsed.exports,
      isEntryPoint: entryPoint,
      isTestFile: isTestFilePath(relPath),
    });

    chunks.push(...parsed.chunks);

    if (
      (lang === "typescript" || lang === "javascript" || relPath === "package.json") &&
      Object.keys(fileContents).length < MAX_CONTENT_FILES
    ) {
      fileContents[relPath] = content;
    }

    for (const imp of parsed.imports) {
      const target = resolveRelativeImport(relPath, imp, knownFiles);
      if (target && target !== relPath) {
        edges.push({ from: relPath, to: target });
        degreeMap.set(relPath, (degreeMap.get(relPath) ?? 0) + 1);
        degreeMap.set(target, (degreeMap.get(target) ?? 0) + 1);
      }
    }
  }

  const entryPoints = files.filter((f) => f.isEntryPoint).map((f) => f.path);
  const mostConnectedFiles = Array.from(degreeMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([filePath, degree]) => ({ filePath, degree }));

  return {
    frameworks: Array.from(frameworksSet),
    packageDependencies: packageDependencies.slice(0, 80),
    packageScripts,
    files,
    chunks,
    dependencyGraph: {
      edges,
      entryPoints,
      mostConnectedFiles,
    },
    fileContents,
    excludedCount,
  };
}

const SOURCE_DIR_PRIORITY = new Set([
  "src",
  "app",
  "lib",
  "pages",
  "components",
  "server",
  "api",
  "utils",
  "packages",
]);

function entryWalkPriority(name: string, isDir: boolean): number {
  if (name === "package.json") return 0;
  if (isDir && SOURCE_DIR_PRIORITY.has(name.toLowerCase())) return 1;
  if (!isDir && /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(name)) return 2;
  if (isDir && !name.startsWith(".")) return 3;
  if (!isDir && !name.startsWith(".")) return 4;
  return 5;
}

export async function indexWorkspaceDirectory(workspaceRoot: string) {
  const fileMap = new Map<string, string>();
  let excludedCount = 0;

  async function walk(currentDir: string, relDir: string): Promise<void> {
    if (fileMap.size >= MAX_INDEXED_FILES) return;
    const rawEntries = await fs.readdir(currentDir, { withFileTypes: true });
    const entries = [...rawEntries].sort((a, b) => {
      const pDiff =
        entryWalkPriority(a.name, a.isDirectory()) -
        entryWalkPriority(b.name, b.isDirectory());
      return pDiff !== 0 ? pDiff : a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      if (fileMap.size >= MAX_INDEXED_FILES) break;
      const fullPath = path.join(currentDir, entry.name);
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.has(entry.name)) {
          excludedCount += 1;
          continue;
        }
        await walk(fullPath, relPath);
      } else if (entry.isFile()) {
        if (isBinaryOrGeneratedFile(entry.name)) {
          excludedCount += 1;
          continue;
        }
        const stat = await fs.stat(fullPath);
        if (stat.size > MAX_FILE_SIZE_BYTES) {
          excludedCount += 1;
          continue;
        }
        const text = await fs.readFile(fullPath, "utf8");
        if (text.includes("\0")) {
          excludedCount += 1;
          continue;
        }
        fileMap.set(relPath, text);
      }
    }
  }

  await walk(workspaceRoot, "");
  return buildRepositoryIndexFromFiles(fileMap, excludedCount);
}

export { packChunksIntoBatches } from "./chunkPacker";
