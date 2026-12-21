# Lane <name> — <job> (<model>, runtime: <subagent | claude -p | codex exec | MCP ask_gpt | MCP ask_gemini>)

Read <run-dir>/common.md first, then the test project's `AGENTS.md`.

## Goal
<one paragraph; quote the user's words where they set the target>

## Skill to follow
<qa-shift-left | api-contract-writer | e2e-writer | pw-test-review | api-contract-reviewer | pw-failure-triage | none (bias reader)>

## Inputs
- Requirement / scenario / issue: <link or file>
- Candidate under review (review lanes): <files> at <commit>
- Evidence: <run output, trace, screenshots, video frames>

## Boundaries
- May edit: <paths> (writers only). Reviewers and readers edit nothing.
- Must not touch: other lanes' paths, `main`, CI, environments, account settings, endpoints forbidden by `AGENTS.md`.
- Secrets: never print values from `.env`.

## Done means
- <exact checks>: the typecheck, lint, and test commands from the project's `AGENTS.md`; the new tests green three times in a row; each new test shown to fail once.
- Evidence paths for each check.

## Delivery
- Writers: hand-over <run-dir>/handover-<name>.md — what changed, checks with commands and real results, evidence paths, what remains unverified. Branch <branch>, never merge.
  Last line: `<NAME>-READY <branch> <head>`
- Reviewers: <run-dir>/review-<name>.md in the order from references/routing.md (verdict, scope, unchecked, findings with frequency × severity, Later).
  Last line: `REVIEW-READY <name> <verdict>`
- Bias reader: <run-dir>/bias-<name>.md.
  Last line: `BIAS-READY <name> <verdict>`
- If you cannot finish: write a stop note (failed, why, what you need) and do not write a READY line.
