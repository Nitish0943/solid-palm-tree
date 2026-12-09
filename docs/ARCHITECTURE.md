# Architecture: ProofPatch

## 1. High-Level System Architecture

```
[Browser / Next.js Client]
   │  ├── Firebase Auth (Google) + App Check (reCAPTCHA Enterprise)
   │  ├── Firebase AI Logic (Gemini 2.5 Flash) ──► Repo Findings, Sentiment, Patches & Tests
   │  └── Cloud Firestore ───────────────────────► Persisted Sessions & Repo Audits
   │
   ▼  (Same-Origin Authenticated API Routes + httpOnly GitHub OAuth Cookie)
[Next.js Server API Layer]
   ├── /api/auth/github/*   ──► GitHub OAuth 2.0 Web Flow + HMAC-signed httpOnly cookie
   ├── /api/repo/ingest     ──► Isolated temp git clone, AST chunking, dependency graph, GitHub feedback fetch
   ├── /api/repo/verify     ──► Proof Gate (anchors, syntax, multi-file TS strict check, security scan, optional sandbox)
   ├── /api/github/publish  ──► Create repair branch, commit verified files, open Pull Request (GitHub REST API)
   └── /api/verify-patch    ──► Snippet-mode Proof Gate verification
```

## 2. Modular Service Layout
- `src/lib/schemas/`
  - `investigation.ts`: Snippet debugging, structured Gemini diagnosis, and Proof Gate Zod schemas.
  - `repository.ts`: GitHub repo import, AST chunking, dependency graph, health score, sentiment report, multi-check verification, and PR publish schemas.
- `src/lib/github/`
  - `oauth.ts`: GitHub OAuth URL builder, HMAC-signed `httpOnly` cookie session management, and CSRF state verification.
  - `client.ts`: Typed GitHub REST API client (`repo`, `branches`, `commits`, `issues`, `pulls`, `comments`, `contents`, `refs`).
  - `publisher.ts`: Protected-branch guard, dedicated repair branch creation, file commits, and PR generation.
- `src/lib/repo/`
  - `ingestion.ts`: Safe URL validation (SSRF guard), isolated temporary `git clone --depth 1` workspace, and guaranteed `finally` cleanup.
  - `indexer.ts`: Exclusion filters, framework/dependency detection, TypeScript Compiler AST chunking, dependency graph builder, and token-budget packer.
  - `healthScore.ts`: Transparent 0–100 repository health scoring with weighted dimensions.
  - `analyzer.ts`: Chunk-batched Gemini repository analysis and autonomous issue-repair prompts + grounding.
  - `sentiment.ts`: GitHub issue/PR/review feedback sentiment analysis (deterministic baseline + Gemini synthesis) strictly separated from technical findings.
  - `sandboxVerifier.ts`: Independent multi-file Proof Gate, strict TypeScript program check, dependency/security check, and optional isolated Docker sandbox runner (`PROOFPATCH_SANDBOX_MODE=docker`).
- `src/lib/security/`
  - `rateLimit.ts`: Sliding-window in-memory rate limiter for API routes.
- `src/lib/firebase/`
  - `config.ts`, `auth.ts`, `investigations.ts`, `repoJobs.ts`: Firebase App, Google Auth, App Check (`ReCaptchaEnterpriseProvider`), AI Logic, and owner-scoped Firestore persistence.
- `src/components/` — Modular dashboard UI (`DashboardClient`, `RepoWorkspace`, `RepoDashboardPanels`, `SidebarNav`, `AuthStatusBar`, `NewInvestigationForm`, `ResultsWorkspace`).
