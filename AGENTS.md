<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# ProofPatch Engineering Rules

1. **TypeScript Strict Mode**: `"strict": true` must remain enabled in `tsconfig.json`.
2. **Validation at All Boundaries**: Validate all user inputs, GitHub API payloads, and Gemini AI outputs with **Zod**.
3. **Never Execute Untrusted Code on Main Server**: Never run `eval`, `new Function`, or untrusted repository scripts/tests directly on the Next.js host server. Runtime execution is permitted only inside an explicitly configured isolated container sandbox; otherwise report runtime checks honestly as `NOT EXECUTED`.
4. **Secret & Token Isolation**: Keep GitHub OAuth tokens in `httpOnly` server cookies only. Never expose tokens, client secrets, or App Check debug tokens in client bundles or logs.
5. **Safe GitHub Publishing**: Never force-push or push directly to protected/default branches. Always create a dedicated repair branch (`proofpatch/*`) and respect approval settings.
6. **Clean Temp Workspaces**: Clone repositories into unique temporary workspaces and remove them reliably in `finally` blocks.
7. **Honest Verification Statuses**: Only report `VERIFIED`, `FAILED`, `NEEDS REVIEW`, or `NOT EXECUTED` based on observed tool output. Never fabricate passing results.
8. **Accessibility & Quality**: Semantic HTML, keyboard navigation, ARIA live regions, modular services, and Vitest test coverage for critical logic.
