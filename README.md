# ProofPatch

**ProofPatch** is an evidence-based AI debugging and regression-testing platform for JavaScript and TypeScript. It converts raw stack traces and source snippets into grounded root-cause diagnoses, minimal anchored code diffs, deterministic **Proof Gate** verification reports, and exportable Vitest regression tests—without ever executing untrusted user code or modifying original source files automatically.

## Core Workflow

```
Error Input
  → Failure Parsing (Deterministic JS/TS Stack & Context Extractor)
  → Gemini Diagnosis (Firebase AI Logic, Structured JSON + Grounding)
  → Source Evidence (Verbatim Quotations + Line Verification)
  → Minimal Patch (Anchored Replacement + Unified Diff)
  → Proof Gate (Independent TypeScript Compiler Verification)
  → Regression Test Generation (Vitest Plan + Export, Never Auto-Executed)
  → Verification Report
```

## Features

- **Failure Intelligence Engine** (`src/lib/debug/failureIntelligence.ts`): Deterministically parses Node.js/V8, browser (`@`), and TypeScript diagnostic stack frames; blocks path traversal (`..`, absolute paths, URLs, null bytes); matches frames to supplied JS/TS files; extracts merged `±5` line context windows across all frames (never assuming frame `#0` is root cause); and flags missing or unresolved references.
- **Grounded Gemini Diagnosis** (`src/lib/debug/analyzer.ts`): Calls `gemini-2.5-flash` via Firebase AI Logic with `Schema`-enforced JSON output, `temperature: 0.1`, `AbortController` timeout (`20_000` ms), and post-AI quotation/line grounding. Forces `inconclusive` when verified evidence is missing.
- **Independent Proof Gate** (`src/lib/debug/proofGate.ts`, `POST /api/verify-patch`): Independently verifies path safety, file existence, verbatim evidence quotations, file/line consistency, exact & unambiguous patch anchors, and isolated JS/TS syntax using the TypeScript Compiler API (`ts.createSourceFile` + `ts.transpileModule`). Produces explicit verdicts: `VERIFIED`, `REJECTED`, `NEEDS REVIEW`, `SYNTAX FAILED`, and `NOT EXECUTED` (for regression tests).
- **Regression Test Plan & Export** (`src/components/ResultsWorkspace.tsx`): Displays test title, expected behavior, test cases, edge cases, complete Vitest skeleton code, explicit 6-state lifecycle status (`Generated`, `Syntax checked`, `Executed: No`, `Passed: N/A`, `Failed: N/A`, `Not executed`), and safe Copy / Export actions.
- **Local Development Mode Fallback**: Runs cleanly with explicit Local Development Mode indicators when Firebase credentials are absent.

## Google Services Architecture

| Service | Role in ProofPatch | Underlying / Related Infrastructure |
|---|---|---|
| **Firebase AI Logic (Gemini)** | Client-side `getAI` + `GoogleAIBackend` inference (`gemini-2.5-flash`) with structured `responseSchema` | Gemini Developer API |
| **Firebase Authentication** | Google Sign-In (`GoogleAuthProvider`, `signInWithPopup`) | Identity Platform / Firebase Auth |
| **Cloud Firestore** | Owner-scoped persistence (`/investigations/{id}`) protected by `firestore.rules` | Cloud Firestore |
| **Firebase App Check** | `ReCaptchaEnterpriseProvider` attestation initialized before Auth/Firestore/AI calls | Google Cloud reCAPTCHA Enterprise (Fraud Defense) |
| **Firebase App Hosting** | Production Next.js SSR/API hosting configured via `apphosting.yaml` | **Cloud Build** (build), **Cloud Run** (SSR & `/api/verify-patch`), **Cloud CDN** (edge caching) |

## Installation Guide

Prerequisites: **Node.js >= 22** (`v22.14.0` verified) and **npm**.

```bash
git clone <repository-url>
cd "prompt wars"
npm install
```

## Environment Setup

1. Copy the template:
   ```bash
   cp .env.example .env.local
   ```
2. Populate `.env.local` with your Firebase Web App credentials:
   - `NEXT_PUBLIC_FIREBASE_API_KEY`
   - `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`
   - `NEXT_PUBLIC_FIREBASE_PROJECT_ID`
   - `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`
   - `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`
   - `NEXT_PUBLIC_FIREBASE_APP_ID`
   - `NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY` (Google Cloud reCAPTCHA Enterprise web site key registered in Firebase App Check; legacy `NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY` is also accepted only if upgraded in Google Cloud Console)
3. Enable **Google** sign-in in Firebase Console → Authentication → Sign-in method.
4. Enable **Firebase AI Logic** (Gemini Developer API) and **Cloud Firestore** in your Firebase project.
5. Configure **Firebase App Check with Google Cloud reCAPTCHA Enterprise**:
   - Select your Google Cloud project in [Google Cloud Console](https://console.cloud.google.com/).
   - Enable the **reCAPTCHA Enterprise API** (`recaptchaenterprise.googleapis.com`).
   - Create (or upgrade) a **score-based Web site key** under **reCAPTCHA Enterprise** and add only your production hosting domains (do **not** add `localhost` to production key domains).
   - Register that Enterprise site key in **Firebase Console → Build → App Check → Apps → Register (reCAPTCHA Enterprise)**.
   - For local development on `localhost` / `127.0.0.1`, ProofPatch automatically sets `FIREBASE_APPCHECK_DEBUG_TOKEN = true` only when `NODE_ENV === "development"`; copy the printed UUID from browser DevTools and register it under **App Check → Manage debug tokens**.
   - Monitor App Check request metrics (verified vs. unverified requests) in Firebase Console before enabling enforcement on Cloud Firestore, Firebase AI Logic, and Authentication.

## Testing Instructions

```bash
# TypeScript strict check
npm run typecheck

# ESLint check
npm run lint

# Vitest unit & route integration suite
npm test

# Production Next.js build
npm run build
```

## Deployment Instructions (Firebase App Hosting)

1. Install and authenticate the Firebase CLI:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase use <your-firebase-project-id>
   ```
2. Deploy Firestore security rules:
   ```bash
   firebase deploy --only firestore:rules
   ```
3. Store build/runtime environment values in Cloud Secret Manager for `apphosting.yaml`:
   ```bash
   firebase apphosting:secrets:set NEXT_PUBLIC_FIREBASE_API_KEY
   firebase apphosting:secrets:set NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
   firebase apphosting:secrets:set NEXT_PUBLIC_FIREBASE_PROJECT_ID
   firebase apphosting:secrets:set NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
   firebase apphosting:secrets:set NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
   firebase apphosting:secrets:set NEXT_PUBLIC_FIREBASE_APP_ID
   firebase apphosting:secrets:set NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY
   ```
4. Create and deploy the App Hosting backend (provisions Cloud Build, Cloud Run, and Cloud CDN):
   ```bash
   firebase apphosting:backends:create --project <your-firebase-project-id>
   ```
   Connect your GitHub repository branch when prompted to trigger automatic Cloud Build rollouts.

## Hackathon Demonstration Workflow

1. Start the app locally (`npm run dev`) or open the deployed App Hosting URL.
2. Click **Sign in with Google** (or continue in Local Development Mode if testing offline).
3. Click **Load Sample Bug** in the **Error & Source Input** panel to populate a realistic TypeScript `TypeError` in `src/utils/userParser.ts` (`user.email.trim()` on an optional `email?: string | null` field).
4. Click **Analyze Failure** and inspect the results:
   - **Failure Summary & Evidence Panel**: Highlights `src/utils/userParser.ts` `L7-L7` with the exact quoted line.
   - **Code-Diff Viewer**: Shows `Original Code` vs. `Proposed Replacement` and the minimal unified diff.
   - **Proof Gate Verification**: Confirms file existence, exact quotation match, unambiguous anchor, and valid TypeScript syntax (`VERIFIED` with live Gemini, or `NEEDS REVIEW` in Local Dev Mode) while explicitly keeping **Tests: NOT EXECUTED**.
   - **Regression Test Plan & Export**: Review the generated Vitest cases and click **Export** to download `userParser.test.ts` safely.

## Known Limitations

- **Scope**: JavaScript and TypeScript only (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`).
- **No Arbitrary Execution**: ProofPatch validates syntax via the TypeScript Compiler API (`ts.transpileModule`) and does not execute user-submitted code or generated Vitest files automatically; semantic cross-file type-checking (`tsc` full project graph) is not performed on partial snippets.
- **No Auto-Apply**: Original source files are never modified on disk.
- **App Check in `.env.local`**: If `NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY` is omitted, App Check remains `Awaiting config` (`appCheckProtected: false`).
