# Quality Gates: ProofPatch

Every implementation is audited against ProofPatch's seven evaluation criteria. Only checks actually executed are reported below.

## 1. Code Quality
- **TypeScript Strict Mode**: `"strict": true` enabled in `tsconfig.json`; `npm run typecheck` (`tsc --noEmit`) passed with `0` errors.
- **ESLint**: `npm run lint` (`eslint` with `eslint-config-next/core-web-vitals` + `eslint-config-next/typescript`) passed with `0` errors and `0` warnings.
- **Modular Services**: Separated into `src/lib/github/`, `src/lib/repo/`, `src/lib/debug/`, `src/lib/firebase/`, `src/lib/schemas/`, `src/lib/security/`, and `src/components/`.

## 2. Security
- **GitHub OAuth & Token Isolation**: `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` stay server-side; OAuth tokens are stored in HMAC-SHA256-signed `httpOnly` cookies (`GITHUB_SESSION_COOKIE`), verified via `timingSafeEqual`, and never exposed to browser JavaScript.
- **SSRF, Path Traversal & Rate Limiting**: `parseGitHubRepoUrl` restricts cloning to `https://github.com/<owner>/<repo>`; `hasUnsafePathChars` blocks `..`, absolute paths, URLs, and null bytes; `checkRateLimit` throttles `/api/repo/*` and `/api/github/publish`.
- **Isolated Temp Workspaces**: `ingestGitHubRepository` clones via `execFile("git", ...)` (no shell) into unique `os.tmpdir()` directories and cleans up in `finally`, redacting auth headers from error messages.
- **No Host Code Execution**: Untrusted repository scripts/tests are **never** executed on the Next.js host server. Static syntax/type/security checks run in memory (`ts.transpileModule` + `ts.createProgram`), while runtime execution is `NOT EXECUTED` unless an explicit Docker sandbox (`PROOFPATCH_SANDBOX_MODE=docker`) is available.
- **Protected-Branch Guard**: `publishVerifiedRepairToGitHub` forbids pushing to `main`/`master`/`prod` or unapproved/failed patches and never force-pushes.
- **Firebase Rules & App Check**: `firestore.rules` enforces owner-only access (`ownerUid == request.auth.uid`), and `ReCaptchaEnterpriseProvider` initializes before Auth/Firestore/AI Logic when `NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY` is configured.

## 3. Efficiency
- **AST & Token-Budgeted Chunking**: `src/lib/repo/indexer.ts` excludes `node_modules`, `.git`, `dist`, `.next`, binaries, lockfiles, and large files; extracts AST chunks (`function`, `class`, `interface`, `component`); builds an import dependency graph; and packs chunks via `packChunksIntoBatches` so large repositories never overload a single Gemini prompt.
- **Browser-Safe Splits**: `typescript` and `fs/promises` stay strictly in server routes/modules, keeping client bundles lean.

## 4. Accessibility
- Semantic landmarks (`<aside>`, `<nav>`, `<header>`, `<main>`, `<section>`), `role="tablist"` / `role="tab"` / `role="radiogroup"`, `<label htmlFor>`, `aria-live="polite"`, `role="alert"` / `role="alertdialog"`, `:focus-visible` outlines, and `placeholder:text-slate-400` contrast.

## 5. Testing (Observed Results)
- `npm test` (`vitest run`): **Passed (`11` test files, `54` tests passed)**
  - `tests/schemas.test.ts` (`6` tests)
  - `tests/firebase-config.test.ts` (`5` tests)
  - `tests/app-check.test.ts` (`2` tests)
  - `tests/failure-intelligence.test.ts` (`8` tests)
  - `tests/analyzer.test.ts` (`8` tests)
  - `tests/proof-gate.test.ts` (`8` tests)
  - `tests/verify-patch-route.test.ts` (`2` tests)
  - `tests/autonomous-repair.test.ts` (`4` tests)
  - `tests/repo-indexer.test.ts` (`3` tests)
  - `tests/repo-analysis-sentiment.test.ts` (`3` tests)
  - `tests/repo-verify-and-publish.test.ts` (`5` tests)

## 6. Language Compliance & Build
- `npm run build` (`next build`): **Passed** — `/` (Static), `/_not-found` (Static), and 7 dynamic API routes (`/api/auth/github/*`, `/api/github/publish`, `/api/repo/{ingest,verify}`, `/api/verify-patch`).

## 7. Google Services Integration
- **Firebase Authentication** (Google Sign-In), **Cloud Firestore** (owner-scoped rules + `stripUndefinedDeep`), **Firebase App Check** (`ReCaptchaEnterpriseProvider`), **Firebase AI Logic** (`gemini-2.5-flash` via `GoogleAIBackend`), and **Firebase App Hosting** (`apphosting.yaml`).
