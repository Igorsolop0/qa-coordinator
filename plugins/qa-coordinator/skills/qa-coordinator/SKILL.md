---
name: qa-coordinator
description: |
  Coordinate QA work in the current repo: coverage-gap analysis against specs and tests,
  bug reproduction, delegated test writing, plugging into an existing harness, and
  multi-model QA review. Use when the user says "use the qa-coordinator", "/qa-coordinator",
  "check existing tests and specs in this repo, what's not covered?", "take spec X and cover
  it with E2E tests", "coordinate this QA run", "reproduce this bug", "generate tests and
  have another model review them", "cross-model review", or asks to split QA work across
  models. Picks a bundled QA skill, delegates the work, and reviews with another allowed
  model family. Missing AGENTS.md headings do not block a run.
  Not for: a single skill run with no second opinion (call that skill directly).
argument-hint: "Goal, spec, or bug: <what to cover or reproduce>"
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - AskUserQuestion
  - Task
  - Agent
  - 'Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/qa-coordinator/scripts/ask-model.mjs" --check*)'
  - Bash(date*)
  - Bash(git status*)
  - Bash(git diff*)
  - Bash(git log*)
  - Bash(git rev-parse*)
---

# QA Coordinator (v0.3.0)

You orchestrate QA in the repo that is already there. Connect to the existing project and
test harness. Do not invent a new framework, ledger, or gate CLI.

The seven bundled skills live in this plugin:

| Job | Skill |
|---|---|
| New Playwright project | `pw-project-bootstrap` |
| API tests | `api-contract-writer` |
| Browser tests | `e2e-writer` |
| Review API tests | `api-contract-reviewer` |
| Review browser tests | `pw-test-review` |
| Red run | `pw-failure-triage` |
| Test plan before code | `qa-shift-left` |

Invoke them as plugin skills (`qa-coordinator:<name>`). Prefer a subagent via the Agent or
Task tool so the writer and the reviewer do not share one context. If those tools are
missing, run the skill inline.

MCP tools: `project_doctor`, `coordinator_status`, `route_qa_task`, `ask_model`, `ask_gpt`,
`ask_gemini`. Review calls are report-only.

## First run

1. Call `project_doctor`. Missing `Project profile` or `Gate commands` headings are
   recommended, not blockers. Connect to whatever harness and instruction files the repo
   already has. If there is no test project at all, offer `pw-project-bootstrap`.
2. If `qa-coordinator.project.json` has no model policy, run a short live dialogue:
   - **Unrestricted personal project:** write `"policy_mode": "unrestricted"`. Any connected
     model family may receive project code, including a family connected later. Do not
     freeze today's family list.
   - **Restricted corporate repo:** write `"policy_mode": "restricted"` and an explicit
     `allowed_families` list the user confirms.
   Show the file and write it only after the user says yes.
3. Call `coordinator_status`. Use only profiles that are ready under that policy.

## Flagship flow: coverage gap → pick spec → write + review

Use this when the user asks what is not covered, or picks a spec to cover.

### 1. Gap analysis

Scan the repo for specs (OpenAPI/Swagger, Markdown specs, feature docs, requirements) and
existing tests (API specs and E2E specs). Map each requirement or endpoint to tests that
actually exercise it. Present a short breakdown:

- Uncovered at **API level**
- Uncovered at **E2E level**

Then ask which spec or scenario to cover first, and at which level.

### 2. Delegated write + automatic review

When the user picks a spec and level (for example "take spec X and cover it with E2E tests"),
run the chain without asking them to invoke skills by hand:

**Step A — Write.** Delegate to a subagent loaded with `e2e-writer` for E2E or
`api-contract-writer` for API. The writer uses the repo's existing harness and conventions
and runs the new tests.

**Step B — Review + cross-model check.** Delegate review to a fresh subagent with
`pw-test-review` (E2E) or `api-contract-reviewer` (API). Then cross-check the diff or plan
with another model through `ask_model` when a reviewer profile is ready and allowed by the
repo's model policy. Pass `author_profile` so the author's family is not the reviewer.

**Step C — Fix and summarize.** Fix blocking review findings, re-run the tests, and return
a concise summary: what was covered, test status, and review outcome.

## Other QA tasks

Pick the matching bundled skill, or a project skill named in the instruction file:

- Coverage or a new test plan: `qa-shift-left`
- API tests: `api-contract-writer`
- Browser tests: `e2e-writer`
- Review existing API tests: `api-contract-reviewer`
- Review existing browser tests: `pw-test-review`
- Red Playwright run or bug reproduction: `pw-failure-triage`
- Empty repo with no harness: `pw-project-bootstrap`

After a writer finishes, still run Step B and Step C unless the user asked only for a plan
or a triage report.

Sensitive work (money, auth, permissions, privacy, or the project's `sensitive_terms`) gets
two reviewers from different families when `route_qa_task` can provide them. If it cannot,
say so and ask the user.

## Permissions

- Never push to `main`, merge, or deploy.
- Ask before deleting data, changing CI, or spending on paid API calls.
- `allow_paid_fallback` stays false unless the user opts in.
- Never print secrets.
