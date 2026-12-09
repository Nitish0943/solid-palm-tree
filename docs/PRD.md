# Product Requirements Document (PRD): ProofPatch

## 1. Vision & Aim
**ProofPatch** is an autonomous AI-powered GitHub repository analysis, code review, sentiment intelligence, debugging, and repair platform. A developer provides a GitHub repository URL, and ProofPatch independently indexes the repository, analyzes its codebase and developer feedback, detects and prioritizes issues, generates minimal patches and regression tests, verifies fixes through the Proof Gate, and publishes verified repairs via GitHub Pull Requests.

## 2. Target Audience
- Individual developers debugging and maintaining JavaScript/TypeScript repositories.
- Software engineering teams and open-source maintainers triaging issues, PR feedback, security risks, and recurring bugs.

## 3. Core End-to-End Workflow
1. **GitHub Connection & Import**: Authenticate via GitHub OAuth (`httpOnly` session), validate repository URL, clone into an isolated temporary workspace, detect stack/dependencies, and fetch accessible branches, commits, issues, PRs, and review comments.
2. **Intelligent Repository Understanding**: Index directories/files excluding build outputs/binaries/dependencies, divide source code into AST-bounded chunks (functions, classes, modules), and build an import dependency graph with entry points.
3. **Comprehensive AI Repository Analysis**: Analyze prioritized chunks via Gemini (`gemini-2.5-flash`) for bugs, code quality, security, performance, duplication, architecture, error handling, tests, TypeScript practices, and accessibility—producing evidence-backed findings and a transparent Repository Health Score.
4. **Sentiment & Developer Feedback Analysis**: Analyze accessible GitHub issues, PRs, and code review comments for positive/negative/neutral sentiment, recurring complaints, feature requests, and repeated bug patterns—kept strictly separate from static code analysis.
5. **Autonomous Debugging & Repair**: Prioritize actionable issues, generate minimal targeted patches and Vitest regression tests, and run a bounded self-repair retry loop against verification feedback.
6. **Proof Gate & Isolated Verification**: Independently verify syntax, TypeScript strict compatibility, patch anchors, dependency/security patterns, and (when an isolated sandbox is configured) runtime tests—using honest statuses (`VERIFIED`, `FAILED`, `NEEDS REVIEW`, `NOT EXECUTED`).
7. **Automatic GitHub Publishing**: Create a dedicated `proofpatch/*` branch, commit only verified/approved patches, push, and open a descriptive Pull Request (supporting automatic or approval-gated publishing).
8. **Snippet Debugger Mode**: Retain single-snippet/error-log debugging alongside the full GitHub repository workflow.
