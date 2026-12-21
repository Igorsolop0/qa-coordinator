# qa-coordinator

Unified QA plugin and zero-dependency local stdio MCP server for Claude Code.

The plugin bundles the seven QA skills (`pw-project-bootstrap`, `api-contract-writer`, `e2e-writer`, `api-contract-reviewer`, `pw-test-review`, `pw-failure-triage`, `qa-shift-left`) and a coordinator that plugs into the repo's existing test harness. `/qa-coordinator` starts the same skill.

## Flagship flow

Ask: `check existing tests and specs in this repo, what's not covered?`

The coordinator scans OpenAPI/Swagger, Markdown specs, feature docs and requirements, maps them to existing API and E2E tests, and reports:

- Uncovered at **API level**
- Uncovered at **E2E level**

Then it asks which spec to cover first. After you pick one (`take spec X and cover it with E2E tests`), it writes with the matching bundled skill, reviews with the matching reviewer skill, cross-checks with another allowed model through `ask_model`, fixes blocking findings, and returns a short summary.

## Features (v0.3.0)

- **Existing harness first:** `project_doctor` connects to the repo as it is. Missing `AGENTS.md` headings (`Project profile`, `Gate commands`) are recommended, not blockers.
- **First-run model policy:** `policy_mode: "unrestricted"` allows any connected family, including one connected later. `policy_mode: "restricted"` enforces `allowed_families`.
- **CLI subscriptions:** reuse official CLI logins (`codex`, `agy`, `gemini`, `claude`, `opencode`) in read-only or plan mode.
- **OpenAI-compatible and Gemini APIs:** DeepSeek, Z.AI / GLM, OpenRouter, xAI, OpenAI, Google AI Studio, and keyless local Ollama. Default `limits.max_output_tokens` is 16384.
- **No silent paid fallback:** `allow_paid_fallback` defaults to false. A signed-in CLI is preferred; a missing or signed-out CLI does not hide a ready API backend.
- **Zero external dependencies:** pure Node.js ESM.

## MCP Tools

| Tool | Purpose |
|---|---|
| `project_doctor` | Read-only check of the project. Returns `ok`, `missing_required`, `missing_recommended`, `instruction_files`, `run_dir`, and a `fix` for each check |
| `coordinator_status` | Probes CLI binaries, auth, Ollama, and env vars. Never prints secrets |
| `route_qa_task` | Recommends a ready author, family-independent reviewers, and a bias reader |
| `ask_model` | Report-only call to any configured profile |
| `ask_gpt` | Alias for `ask_model(profile: "gpt")` |
| `ask_gemini` | Alias for `ask_model(profile: "gemini")` |

## What the project must provide

The server's project root is `QA_COORDINATOR_PROJECT_DIR` when set, otherwise the directory the MCP server started in.

| Check | Severity | Passes when |
|---|---|---|
| `instructions` | required | `AGENTS.md` or `CLAUDE.md` exists |
| `project-profile` | recommended | the instruction file has a `Project profile` heading |
| `gate-commands` | recommended | a `Gate commands` heading with at least one command |
| `model-policy` | required | `policy_mode` is `unrestricted`, or `restricted` with a non-empty `allowed_families` |
| `ready-profile` | required | at least one profile is ready after the policy |
| other checks | recommended | conventions, Playwright config, bundled skills, dual review, and similar |

### Example `qa-coordinator.project.json`

Unrestricted personal project:

```json
{
  "policy_mode": "unrestricted",
  "sensitive_terms": [],
  "test_dir": "qa"
}
```

Restricted corporate repo:

```json
{
  "policy_mode": "restricted",
  "allowed_families": ["openai", "google"],
  "sensitive_terms": ["voucher", "loyalty points"],
  "test_dir": "qa"
}
```

A legacy file that only sets `allowed_families` is treated as restricted.

## Quick Start

See [SETUP.md](./SETUP.md).

```bash
node --test plugins/qa-coordinator/test/*.test.mjs
node plugins/qa-coordinator/skills/qa-coordinator/scripts/ask-model.mjs --check
```

## License

MIT. See [LICENSE](./LICENSE).
