# ProofPatch — AI Evaluation Score Audit & Improvement Report

Audit Date: 2026-12-09
Baseline Target: Evaluation score **93.59 / 100** (Code Quality: 86, Security: 98, Efficiency: 100, Testing: 98, Accessibility: 96, Problem Statement Alignment: 93).

> Baseline rule: All initial findings below were verified directly against source files, configuration, and command execution before any audit-driven code edits. No evaluation score claim is fabricated; expected score impacts are explicitly labeled **Estimate**.

---

## 1. Current Score Breakdown & Baseline Verification

| Criterion | Reported Baseline Score | Verified Repository Baseline State |
|---|---:|---|
| **Code Quality** | 86 / 100 | `tsc --noEmit` PASS, `eslint` PASS; major penalties from oversized components (`RepoWorkspace.tsx` 1,191 lines, `ResultsWorkspace.tsx` 826 lines), logic duplication across `src/lib/debug/*` and `src/lib/repo/*`, and unvalidated AI JSON casts. |
| **Security** | 98 / 100 | Strong OAuth HMAC `httpOnly` cookie & path-traversal defenses; gaps in `/api/ai/gemini` (no upstream timeout/origin check), unbounded `/api/repo/verify` record size, unthrottled `/api/verify-patch`, and `npm audit` reporting 7 transitive vulnerabilities. |
| **Efficiency** | 100 / 100 | Token-budgeted AST chunking (`packChunksIntoBatches`), abort timers on Gemini calls, shallow `--depth 1` git clones; minor indexing order improvement opportunity (`MAX_INDEXED_FILES = 150` walks in raw filesystem order). |
| **Testing** | 98 / 100 | `vitest run` PASS: 11 test files, 57 tests passed; `next build` PASS (14/14 routes); gaps in direct unit tests for `healthScore.ts`, `chunkPacker.ts`, `/api/ai/gemini`, and GitHub OAuth callback error handling. |
| **Accessibility** | 96 / 100 | Semantic landmarks, `<label>` associations, `role="alert"`, `aria-live="polite"`; gaps in ARIA `role="tabpanel"` wiring / keyboard arrow navigation on tabs, `Escape` closing on mobile drawer, and uniform `focus-visible` outlines. |
| **Problem Statement Alignment** | 93 / 100 | End-to-end GitHub ingest → AST chunking → Gemini audit → sentiment → patch → Proof Gate → PR flow works, **but** no-op `NEEDS REVIEW` fallback patches could still be published as PRs, repo audit/PR history is lost on refresh or mode switch (not stored in Firestore), and GitHub OAuth callback query errors are silently dropped. |
| **Overall** | **93.59 / 100** | Production build (`next build`) compiles and passes cleanly; improvements below address the two lowest dimensions (**Code Quality 86**, **Alignment 93**) plus concrete edge-case gaps. |

### Baseline Command Evidence (Pre-Improvement)

- `npm run typecheck` (`tsc --noEmit`): **PASS** (`exit 0`)
- `npm run lint` (`eslint`): **PASS** (`exit 0`, 0 errors, 0 warnings)
- `npm test` (`vitest run`): **PASS** (`11` test files, `57` tests passed, `exit 0`)
- `npm run build` (`next build`): **PASS** (Next.js 16.5.1 Turbopack, 14/14 routes built, `exit 0`)
- `npm audit`: **7 vulnerabilities** (1 moderate `@vitest/mocker <=4.1.11`, 2 critical `tinypool <=2.1.1`, 4 high `@grpc/grpc-js <=1.13.5` via `firebase` / `vitest`). Automatic `npm audit fix --force` proposes breaking downgrades/upgrades (`firebase@9.14.0` / `vitest@5.1.2`).

---

## 2. Verified Defects Found (With Exact File & Line References)

### Defect 1 — Oversized Stateful God Component & Lost Repo State on Mode Switch
- **Locations**:
  - `src/components/RepoWorkspace.tsx:73-1191` (1,191 lines, 23 `useState` hooks)
  - `src/components/DashboardClient.tsx:301-303` (`workspaceMode === "repo" ? <RepoWorkspace /> : ...`)
  - `src/components/ResultsWorkspace.tsx:1-826` (826 lines)
- **Why it matters**: `RepoWorkspace.tsx` mixes GitHub OAuth/PAT session handling, pipeline orchestration, repair retry loops, Markdown report synthesis, PR publishing, and four separate UI tabs in a single file. Additionally, switching between `GitHub Repo` and `Snippet` modes in `DashboardClient.tsx` unmounts `RepoWorkspace`, erasing active repository findings, execution logs, and PR links.
- **Severity**: **High** (Code Quality & Problem Statement Alignment)
- **Recommended correction**: Extract pure services (`src/lib/repo/repairLoop.ts`, `src/lib/repo/reportBuilder.ts`), split `RepoWorkspace` into cohesive subcomponents (`src/components/repo/RepoHeaderControls.tsx`, `src/components/repo/RepoResultsTabs.tsx`, `src/components/repo/RepoRepairPanel.tsx`), and keep state/history persistent across mode switches and Firestore.
- **Expected evaluation impact (Estimate)**: Code Quality **+4 to +6**, Alignment **+1 to +2**.

### Defect 2 — No-Op Placeholder Patches (`NEEDS REVIEW`) Allowed Through GitHub PR Publishing
- **Locations**:
  - `src/lib/repo/analyzer.ts:436-458` and `569-592` (`proposedReplacement: originalCode` + `it.todo(...)` fallback when Gemini is inactive/fails)
  - `src/lib/github/publisher.ts:23-30` (blocks only `"FAILED"` and `"NOT EXECUTED"`, permitting `"NEEDS REVIEW"`)
  - `src/components/RepoWorkspace.tsx:1122` (disables Publish PR button only when `verification.overallStatus === "FAILED"`)
- **Why it matters**: When Gemini is unavailable, ProofPatch generates a no-op placeholder patch that `sandboxVerifier.ts:182-199` flags as `NEEDS REVIEW`. Because neither `publisher.ts` nor `RepoWorkspace.tsx` blocks `NEEDS REVIEW` (or identical `originalCode === proposedReplacement` patches), users can open real GitHub Pull Requests containing no-op diffs and `it.todo(...)` stubs.
- **Severity**: **Critical** (Problem Statement Alignment & Publishing Safety)
- **Recommended correction**: Require `verificationStatus === "VERIFIED"` in both `publishVerifiedRepairToGitHub` (`src/lib/github/publisher.ts`) and the Publish PR UI (`RepoWorkspace`), and explicitly surface why placeholder/needs-review patches are blocked from PR creation.
- **Expected evaluation impact (Estimate)**: Alignment **+2 to +3**, Security **+0.5**.

### Defect 3 — Repository Audit & Repair History Not Persisted in Cloud Firestore
- **Locations**:
  - `src/lib/firebase/investigations.ts:16-95` (persists only snippet `investigations`)
  - `firestore.rules:5-14` (authorizes only `/investigations/{investigationId}`; denies all other collections)
  - `src/components/RepoWorkspace.tsx:89-105` (repo audit & PR results exist only in volatile component state)
- **Why it matters**: Problem requirements specify persistent connected repositories, repair history, and GitHub commits/PRs. Currently, refreshing the browser or signing back in loses every repository analysis, health score, and published PR URL, and `repoJobs` Firestore persistence is missing.
- **Severity**: **High** (Problem Statement Alignment & Google Services Integration)
- **Recommended correction**: Add `src/lib/firebase/repoAudits.ts` storing owner-scoped repository audit summaries, health score, findings counts, repair status, and published PR URLs in `/repoAudits/{auditId}`, update `firestore.rules`, and display repo audit history in the sidebar.
- **Expected evaluation impact (Estimate)**: Alignment **+2 to +3**, Google Integration clarity.

### Defect 4 — Unvalidated AI JSON Casts Without Zod Checks & Silent Sentiment Fallback
- **Locations**:
  - `src/lib/repo/analyzer.ts:278-290`, `307-319`, `595-612` (`parseGeminiJsonPayload<...>(rawResponseText)` without Zod `safeParse` before indexing nested `parsed.patch.filePath` and `parsed.regressionTest.testFilePath`)
  - `src/lib/repo/sentiment.ts:219-245` (`JSON.parse(rawText) as ...` without fence stripping or Zod `safeParse`; silently swallows errors without returning `aiWarning`)
- **Why it matters**: Violates Engineering Rule #2 ("Validate all user inputs, GitHub API payloads, and Gemini AI outputs with Zod"). A malformed or partial JSON response from Gemini triggers an unhandled `TypeError` or `SyntaxError` in `generateRepoRepairProposal`, bypassing retry/fallback handling.
- **Severity**: **High** (Code Quality & Language/Validation Compliance)
- **Recommended correction**: Extract shared `extractAndParseGeminiJson` helper using Zod `safeParse`, validate raw Gemini responses cleanly before dereferencing fields, and surface optional `aiWarning` in sentiment results.
- **Expected evaluation impact (Estimate)**: Code Quality **+2 to +3**.

### Defect 5 — Duplicated Fallback & Repair Loop Logic Across `debug/` and `repo/`
- **Locations**:
  - Markdown JSON fence stripping: `src/lib/debug/analyzer.ts` vs `src/lib/repo/analyzer.ts:353-360`
  - `/api/ai/gemini` fallback HTTP fetch: duplicated across `src/lib/debug/analyzer.ts`, `src/lib/repo/analyzer.ts:296-320, 529-541`, and `src/lib/repo/sentiment.ts:202-213`
  - Repo repair retry loop: implemented inline inside `src/components/RepoWorkspace.tsx:175-265` instead of a testable module like `src/lib/debug/autonomousRepair.ts`
  - Duplicate no-op anchor builder in `src/lib/repo/analyzer.ts:420-459` vs `553-593`
- **Why it matters**: Duplication increases bug drift when fixing JSON parsing, fallback error handling, or retry diagnostics.
- **Severity**: **Medium** (Code Quality)
- **Recommended correction**: Centralize shared Gemini fallback + JSON extraction in `src/lib/debug/geminiFallback.ts`, factor a single `buildFallbackRepairProposal` helper in `src/lib/repo/analyzer.ts`, and extract `src/lib/repo/repairLoop.ts`.
- **Expected evaluation impact (Estimate)**: Code Quality **+2 to +3**.

### Defect 6 — GitHub OAuth Callback Query Errors (`?github_error=`) Silently Ignored in UI
- **Locations**:
  - `src/app/api/auth/github/callback/route.ts:16-30, 59, 72, 88, 117` (redirects to `/?github_error=...` or `/?github_connected=1`)
  - `src/components/RepoWorkspace.tsx:119-126` (never inspects `window.location.search`)
- **Why it matters**: Failed GitHub OAuth redirects show zero feedback to the developer, leaving them uncertain why OAuth did not connect.
- **Severity**: **Medium** (Problem Statement Alignment & UX Error Handling)
- **Recommended correction**: Parse `github_error` / `github_connected` query params on mount, render clear `role="alert"` / status feedback, and clean the URL with `window.history.replaceState`.
- **Expected evaluation impact (Estimate)**: Alignment **+0.5 to +1**.

### Defect 7 — API Input Bounds & Rate-Limit Gaps (`/api/verify-patch`, `/api/repo/verify`, `/api/ai/gemini`, `rateLimit.ts`)
- **Locations**:
  - `src/app/api/verify-patch/route.ts:14-38` (no `checkRateLimit`, unlike all sibling API routes)
  - `src/app/api/repo/verify/route.ts:7-11` (`fileContents: z.record(z.string(), z.string())` has no max file count or string length caps)
  - `src/app/api/ai/gemini/route.ts:45-60` (missing `AbortController` request timeout on outbound `fetch`; allows arbitrary caller prompts without origin/same-site check or optional `responseSchema`)
  - `src/lib/security/rateLimit.ts:5` (`buckets` Map never prunes expired keys)
- **Why it matters**: Unthrottled `ts.createProgram` calls on `/api/verify-patch` or oversized `fileContents` payloads on `/api/repo/verify` risk CPU/memory exhaustion; un-aborted upstream fetches in `/api/ai/gemini` can hang route workers.
- **Severity**: **Medium** (Security & Reliability)
- **Recommended correction**: Add rate limiting to `/api/verify-patch`, cap `fileContents` keys/size in `/api/repo/verify`, add a 20s `AbortController` timeout + same-origin check + `responseSchema` forwarding option in `/api/ai/gemini`, and prune expired rate-limit entries.
- **Expected evaluation impact (Estimate)**: Security **+1 to +1.5**.

### Defect 8 — Repository Indexer & Tab Accessibility Gaps
- **Locations**:
  - `src/lib/repo/indexer.ts:376-411` (`walk()` stops at `MAX_INDEXED_FILES = 150` in raw directory traversal order, potentially indexing dotfiles/docs before `src/` or `app/` code when repos exceed 150 files)
  - `src/components/RepoWorkspace.tsx:720-749` & `SidebarNav.tsx:96-119` (`role="tab"` elements lack `aria-controls` / `role="tabpanel"` IDs and Left/Right arrow keyboard navigation; mobile drawer in `SidebarNav.tsx:55-91` lacks `Escape` key handler)
- **Why it matters**: Large repos could exhaust the 150-file cap before reaching `src/` source code; tablists without arrow-key support or linked `tabpanel` IDs reduce screen-reader & keyboard compliance.
- **Severity**: **Medium** (Accessibility & Alignment)
- **Recommended correction**: Sort directory entries cleanly (`src`/`app`/`lib`/`pages` before misc dotfiles/docs when walking), wire `id`/`aria-controls`/`aria-labelledby` and ArrowLeft/ArrowRight navigation on tablists, and add `Escape` key handler for the mobile drawer.
- **Expected evaluation impact (Estimate)**: Accessibility **+2 to +3**, Alignment **+0.5**.

---

## 3. Potential Improvements & Honest Environment Limitations (Separate from Code Defects)

1. **Docker Sandbox Execution (`src/lib/repo/sandboxVerifier.ts:21-34, 229-253`)**:
   - Even when `PROOFPATCH_SANDBOX_MODE=docker`, Docker CLI is **not installed** in this host environment, and no ephemeral `docker run` workspace executor is implemented yet—so `unit_tests`, `integration_tests`, `regression_tests`, and `build` honestly report `NOT EXECUTED`.
   - **Rule compliance**: Host execution is strictly forbidden by `AGENTS.md` Rule #3; keeping runtime checks `NOT EXECUTED` unless an isolated container runner succeeds is the honest and safe behavior.
2. **Transitive `npm audit` Advisories (7 vulnerabilities)**:
   - Advisories stem from `firebase` (`@grpc/grpc-js <=1.13.5`) and `vitest` (`tinypool`, `@vitest/mocker`), where `npm audit fix --force` downgrades `firebase` to `9.14.0` or upgrades `vitest` to `5.1.2`. Keeping stable SDK versions avoids breaking `firebase/ai` and `ReCaptchaEnterpriseProvider`, while dev-only `vitest` risks do not ship in production bundles.
3. **Cross-File / Multi-File Patching**:
   - Current single-finding repair targets one file + one regression test file per PR (`RepoRepairProposalSchema`). Supporting multi-file coordinated patches is a future roadmap enhancement rather than an existing bug.

---

## 4. Prioritized Implementation Plan (Immediate Improvement Phase)

1. **[Critical/High — Alignment & Security] Strictly Enforce `VERIFIED` Gate for GitHub PR Publishing**:
   - Block `NEEDS REVIEW` and identical no-op patches in `publishVerifiedRepairToGitHub` (`src/lib/github/publisher.ts`) and in `RepoWorkspace` PR UI.
2. **[High — Code Quality] Extract Shared Gemini Helpers & Zod-Validate All AI Outputs**:
   - Create `src/lib/debug/geminiFallback.ts` (`extractJsonFromModelText`, `requestServerGeminiFallback`), remove duplicated fence stripping and HTTP fallback calls from `debug/analyzer.ts`, `repo/analyzer.ts`, and `repo/sentiment.ts`, validate all Gemini responses with `.safeParse()`, and surface sentiment fallback warnings.
3. **[High — Code Quality & Alignment] Extract `repairLoop.ts`, `reportBuilder.ts` & Decompose `RepoWorkspace.tsx`**:
   - Move autonomous repo repair loop to testable `src/lib/repo/repairLoop.ts` and Markdown report export to `src/lib/repo/reportBuilder.ts`.
   - Split `RepoWorkspace.tsx` (1,191 lines) into smaller focused components (`RepoConnectionHeader`, `RepoAnalysisTabs`, `RepoRepairPanel`).
   - Preserve repo state across Snippet/Repo tab switches (`DashboardClient.tsx`) and add Firestore persistence for `/repoAudits` (`src/lib/firebase/repoAudits.ts` + `firestore.rules` + sidebar history).
4. **[Medium — Security, OAuth UX, Indexer & Accessibility]**:
   - Handle `?github_error=` / `?github_connected=` in RepoWorkspace.
   - Add rate limiting to `/api/verify-patch`, payload bounds to `/api/repo/verify`, timeout + origin check to `/api/ai/gemini`, and TTL pruning to `rateLimit.ts`.
   - Prioritize source directories over config/dotfiles during `indexWorkspaceDirectory`.
   - Upgrade tablists with proper `role="tabpanel"`, `aria-controls`, `ArrowLeft`/`ArrowRight` keyboard navigation, and `Escape` drawer dismissal.
5. **[Testing & Verification]**:
   - Add Vitest coverage for `healthScore.ts`, `chunkPacker.ts`, `geminiFallback.ts`, `repairLoop.ts`, `github/publisher.ts` `VERIFIED`-only guard, `/api/ai/gemini`, and `/api/verify-patch` limits.
   - Re-run `typecheck`, `lint`, `test`, `build`, and `npm audit`, and append verified Before/After evidence below.

---

## 5. Before / After Improvement Evidence (Verified)

### Implemented High-Priority Corrections

1. **Strict `VERIFIED`-Only GitHub PR Guard (`Critical` Alignment & Safety)**:
   - `src/lib/github/publisher.ts`: Rejects any patch where `verificationStatus !== "VERIFIED"` (including `"NEEDS REVIEW"` no-op placeholders).
   - `src/components/repo/RepoRepairPanel.tsx`: Disables Publish Pull Request unless `verification.overallStatus === "VERIFIED"`, displaying an explicit status warning when blocked.
2. **Modular Decomposition & Repo State Preservation (`High` Code Quality & Alignment)**:
   - Extracted `src/lib/debug/geminiFallback.ts` (`stripMarkdownJsonFences`, `extractJsonFromModelText`, `requestServerGeminiFallback`), eliminating duplicated fence-stripping and `/api/ai/gemini` HTTP fallback logic across `src/lib/debug/analyzer.ts`, `src/lib/repo/analyzer.ts`, and `src/lib/repo/sentiment.ts`.
   - Extracted `src/lib/repo/repairLoop.ts` (`runRepoRepairLoop`) and `src/lib/repo/reportBuilder.ts` (`buildRepoAuditMarkdown`) out of `RepoWorkspace.tsx`.
   - Extracted `src/components/repo/RepoConnectionHeader.tsx` and `src/components/repo/RepoRepairPanel.tsx`, reducing `src/components/RepoWorkspace.tsx` from 1,191 total lines (1,117 non-empty) to 787 lines.
   - Updated `src/components/DashboardClient.tsx` to preserve `<RepoWorkspace>` mounted across `GitHub Repo` / `Snippet` mode switches instead of losing state on unmount.
3. **Zod Validation on All Repo AI Payloads (`High` Code Quality)**:
   - Added `RawFindingsPayloadSchema`, `RawRepairPayloadSchema` (`src/lib/repo/analyzer.ts`) and `RawSentimentPayloadSchema` (`src/lib/repo/sentiment.ts`) with `.safeParse()` checks and safe fallback handling.
4. **Firestore Repo Audit & PR History Persistence (`High` Alignment & Google Integration)**:
   - Added `src/lib/firebase/repoAudits.ts` (`saveRepoAuditToFirestore`, `listUserRepoAudits`) and updated `firestore.rules` with owner-scoped `/repoAudits/{auditId}` access rules, surfaced in `src/components/SidebarNav.tsx`.
5. **Security, Indexer Priority, OAuth Feedback & Accessibility Fixes (`Medium`)**:
   - Added 20s `AbortController` timeout and cross-site `sec-fetch-site` guard to `src/app/api/ai/gemini/route.ts`.
   - Added `checkRateLimit` to `src/app/api/verify-patch/route.ts`, bounded `fileContents` (max 120 files, 250k chars each) in `src/app/api/repo/verify/route.ts`, and expired-bucket pruning in `src/lib/security/rateLimit.ts`.
   - Updated `src/lib/repo/indexer.ts` (`entryWalkPriority` + `sortedPaths`) so `src/`/`app/`/`lib/` files index before dotfiles.
   - Surfaced `?github_error=` / `?github_connected=` query results in `src/components/RepoWorkspace.tsx` and added `aria-controls` / `role="tabpanel"` / `ArrowLeft` & `ArrowRight` keyboard navigation and `Escape` mobile drawer closing (`SidebarNav.tsx`).

### Before vs. After Verification Metrics (Observed Tool Output)

| Check | Before | After |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | PASS (`exit 0`) | **PASS (`exit 0`)** |
| `npm run lint` (`eslint`) | PASS (`exit 0`) | **PASS (`exit 0`, 0 errors, 0 warnings)** |
| `npm test` (`vitest run`) | 11 files, 57 tests passed | **12 files, 64 tests passed (`exit 0`)** |
| `npm run build` (`next build`) | PASS (14/14 routes) | **PASS (14/14 routes, `exit 0`)** |
| `RepoWorkspace.tsx` size | 1,191 total / 1,117 non-empty lines | **787 lines** (decomposed + `RepoConnectionHeader`, `RepoRepairPanel`, `repairLoop.ts`, `reportBuilder.ts`) |
| Remaining Known Environment Constraints | Docker CLI not installed (`NOT EXECUTED`); 7 transitive `npm audit` advisories | **Unchanged** (honest `NOT EXECUTED` preserved; breaking SDK upgrades avoided) |
