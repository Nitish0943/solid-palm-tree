import { describe, expect, it } from "vitest";
import {
  buildRepositoryIndexFromFiles,
  packChunksIntoBatches,
} from "@/lib/repo/indexer";
import { parseGitHubRepoUrl } from "@/lib/schemas/repository";

describe("GitHub URL parser & AST Repository Indexer", () => {
  it("parses valid GitHub URLs and rejects SSRF / non-GitHub / traversal inputs", () => {
    expect(parseGitHubRepoUrl("https://github.com/vercel/next.js.git")).toEqual({
      owner: "vercel",
      repo: "next.js",
      canonicalUrl: "https://github.com/vercel/next.js",
    });
    expect(parseGitHubRepoUrl("acme/web-app")).toEqual({
      owner: "acme",
      repo: "web-app",
      canonicalUrl: "https://github.com/acme/web-app",
    });

    expect(parseGitHubRepoUrl("http://github.com/acme/app")).toBeNull();
    expect(parseGitHubRepoUrl("https://evil.com/acme/app")).toBeNull();
    expect(parseGitHubRepoUrl("https://github.com/../etc")).toBeNull();
    expect(parseGitHubRepoUrl("file:///etc/passwd")).toBeNull();
  });

  it("extracts AST chunks, frameworks, entry points, and dependency graph edges", () => {
    const files = new Map<string, string>([
      [
        "package.json",
        JSON.stringify({
          name: "demo",
          scripts: { test: "vitest run" },
          dependencies: { next: "16.0.0", react: "19.0.0", zod: "4.0.0" },
          devDependencies: { vitest: "3.0.0", typescript: "5.0.0" },
        }),
      ],
      [
        "src/utils/math.ts",
        "export function add(a: number, b: number): number {\n  return a + b;\n}\nexport interface MathConfig {\n  precision: number;\n}\n",
      ],
      [
        "src/index.ts",
        "import { add } from './utils/math';\nexport const AppShell = () => add(1, 2);\n",
      ],
      [
        "tests/math.test.ts",
        "import { add } from '../src/utils/math';\nexpect(add(1, 2)).toBe(3);\n",
      ],
    ]);

    const index = buildRepositoryIndexFromFiles(files, 2);

    expect(index.frameworks).toContain("Next.js");
    expect(index.frameworks).toContain("Vitest");
    expect(index.excludedCount).toBe(2);
    expect(index.dependencyGraph.entryPoints).toContain("src/index.ts");
    expect(index.dependencyGraph.edges).toContainEqual({
      from: "src/index.ts",
      to: "src/utils/math.ts",
    });
    expect(index.chunks.some((c) => c.name === "add" && c.kind === "function")).toBe(
      true
    );
    expect(
      index.chunks.some((c) => c.name === "AppShell" && c.kind === "component")
    ).toBe(true);
  });

  it("packs AST chunks incrementally within token budgets", () => {
    const chunks = Array.from({ length: 6 }, (_, i) => ({
      id: `c-${i}`,
      filePath: `src/f${i}.ts`,
      kind: "function" as const,
      name: `fn${i}`,
      startLine: 1,
      endLine: 10,
      tokenEstimate: 600,
      code: "export function x() {}",
    }));

    const batches = packChunksIntoBatches(chunks, 1300, 4);
    expect(batches).toHaveLength(3);
    expect(batches[0]).toHaveLength(2);
  });
});
