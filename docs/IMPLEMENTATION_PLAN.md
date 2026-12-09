# Implementation Plan: ProofPatch Autonomous Platform

## Phase 1: Architecture, Schemas & Security Foundation
1. Update `AGENTS.md`, `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/QUALITY_GATES.md`, and `.env.example`.
2. Add `src/lib/schemas/repository.ts` and `src/lib/security/rateLimit.ts`.

## Phase 2: GitHub OAuth, Ingestion & AST/Dependency Indexer
1. Implement `src/lib/github/oauth.ts` + `/api/auth/github/{login,callback,session,logout}` with `httpOnly` signed sessions.
2. Implement `src/lib/github/client.ts` for repo metadata, branches, commits, issues, PRs, and review comments.
3. Implement `src/lib/repo/ingestion.ts` (isolated temp `git clone` with `finally` cleanup) and `src/lib/repo/indexer.ts` (AST chunking, dependency graph, exclusions, token-budget packer).

## Phase 3: AI Repo Analysis, Sentiment & Health Score
1. Implement `src/lib/repo/healthScore.ts` (transparent weighted scoring).
2. Implement `src/lib/repo/analyzer.ts` (token-budgeted Gemini batch analysis + autonomous issue repair).
3. Implement `src/lib/repo/sentiment.ts` (feedback sentiment analysis separated from technical findings).

## Phase 4: Proof Gate, Isolated Sandbox & GitHub Publishing
1. Implement `src/lib/repo/sandboxVerifier.ts` + `/api/repo/verify` (syntax, strict TS check, security scan, optional Docker sandbox, honest `NOT EXECUTED` fallback).
2. Implement `src/lib/github/publisher.ts` + `/api/github/publish` (dedicated branch, commit verified files, open PR, protected-branch guard).

## Phase 5: Dashboard UI, Testing & Final Audit
1. Build `RepoWorkspace` & `RepoDashboardPanels` integrated into `DashboardClient` alongside the Snippet Debugger.
2. Add unit & integration tests across GitHub OAuth/URL validation, AST indexer, health score, sentiment, sandbox verifier, and GitHub PR publisher.
3. Run `typecheck`, `lint`, `test`, and `build` and update `docs/QUALITY_GATES.md`.
