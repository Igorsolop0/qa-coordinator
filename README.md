# qa-coordinator

Harness-agnostic QA verification sidecar and zero-dependency local stdio MCP server. It plugs into Claude Code, T3 Code, Cursor, Codex, or CI without taking over the repository's existing orchestrator.

Built to sit beside [`qa-skills`](https://github.com/Igorsolop0/qa-claude-skills) for Playwright API and E2E workflows. Before a run starts, `project_doctor` checks that the project has stated what the run needs. Subscription CLIs are preferred over paid API keys, and a QA Gate Ledger records every required step.

## Features (v0.3.0)

- **Project check first:** `project_doctor` reads the project's instruction file and `qa-coordinator.project.json`. A missing required item stops the run before any model sees project code, with a fix for each item. Exact `AGENTS.md` headings are recommended, so other harnesses can pass.
- **CLI subscriptions:** reuse existing logins of the official CLIs (`codex`, `agy`, `gemini`, `claude`, `opencode`) in read-only or plan mode. Auth probes report `subscription`, `api_key`, `cloud` or `unknown`. Paid API keys are not injected into subscription CLIs.
- **OpenAI-compatible and Gemini APIs:** DeepSeek, Z.AI / GLM, OpenRouter, xAI, OpenAI, Google AI Studio, and keyless local Ollama. Base URLs and env vars are in [SETUP.md](./SETUP.md).
- **No silent paid fallback:** `allow_paid_fallback` defaults to false. A CLI miss or unsupported image does not spill onto a paid API unless the project opts in.
- **Model policy per project:** `allowed_families` in the project file decides which model families may receive project code; the server refuses the others. First-run setup can record an unrestricted or restricted policy.
- **QA Gate Ledger:** `qa_gate_start`, `qa_record_evidence`, `qa_verify_step`, `qa_cross_review` and `qa_gate_finalize` write `.qa-runs/<run-id>/qa-ledger.json` and `trace.jsonl`.
- **QA routing and governance built in:**
  - Completion lines (`<LANE>-READY`, `CHECK-READY`, `REVIEW-READY`, `BIAS-READY`, `DIAGNOSIS-READY`)
  - `frequency × severity` scoring (blocking threshold **15**)
  - Two independent reviewers on different model families for money, auth, permissions, privacy and the project's own `sensitive_terms`, returned as `reviewers` from `route_qa_task`
  - Deterministic gate: the project's `Gate commands`, the new tests green three runs in a row, each new test shown to fail once
- **Zero external dependencies:** pure Node.js ESM using built-in `node:http`, `node:child_process`, and `node:test`.

## MCP Tools

| Tool | Purpose |
|---|---|
| `project_doctor` | Read-only check that the project provides what a run needs (see below). Returns `ok`, `missing_required`, `missing_recommended`, the `instruction_files` it read, the `run_dir` that `output_path` must be inside, and a `fix` for each check |
| `coordinator_status` | Safely probes local CLI binaries, auth status, Ollama model availability, and env vars (never prints secrets). Reports each profile's model family (`null` when unknown), an `auth_note` when a login probe timed out, and the call counters against `max_calls_per_run` and `max_calls_per_process` |
| `route_qa_task` | Recommends a ready author, family-independent reviewers, and a bias reader from currently ready profiles. Lists ready profiles of unknown family under `skipped`, and explains a bias reader that shares a reviewer's family, or a missing one, in `bias_reader_note` |
| `ask_model` | Report-only call to any configured profile (`gpt`, `gemini`, `deepseek`, `glm`, `claude`, `opencode`, `ollama`, etc.) |
| `ask_gpt` | Backwards-compatible alias for `ask_model(profile: "gpt")` |
| `ask_gemini` | Backwards-compatible alias for `ask_model(profile: "gemini")` |
| `qa_gate_start` | Initialize `.qa-runs/<run-id>/qa-ledger.json` with the required steps for the risk tier |
| `qa_record_evidence` | Record command, SHA, exit code, artifacts and open/fixed findings for one step |
| `qa_verify_step` | Deterministic checks, including red-run assertion failures and green-run HEAD/frozen tests |
| `qa_cross_review` | Independent `ask_model` review recorded with real usage into the ledger and `trace.jsonl` |
| `qa_gate_finalize` | Machine-readable `PASS` or `BLOCKED` verdict listing missing, unverified or unfixed steps |

## What the project must provide

### Project root

The server's project root is `QA_COORDINATOR_PROJECT_DIR` when it is set, otherwise the directory the MCP server process started in. It never comes from a tool argument. A `cwd` passed to `ask_*` must resolve inside the project root or the run directory, otherwise the call fails before any model is called; without one, a CLI runs in the project root. Start Claude Code with the variable set when the tests live in another repository:

```bash
QA_COORDINATOR_PROJECT_DIR=/path/to/project claude
```

### Checks

`project_doctor` looks for the instruction file (`AGENTS.md`, or `CLAUDE.md`, which may import `@AGENTS.md`) in `test_dir` or the project root, and for `qa-coordinator.project.json` in the project root. A section can sit in any of the instruction files; a heading inside an HTML comment does not count. A missing **required** check stops the run; a missing **recommended** check is listed once and recorded in the run record.

| Check | Severity | Passes when |
|---|---|---|
| `instructions` | required | `AGENTS.md` or `CLAUDE.md` exists |
| `project-profile` | recommended | the instruction file has a `Project profile` heading |
| `gate-commands` | recommended | a `Gate commands` heading with commands, `gate_commands` in the project file, or `package.json` scripts |
| `model-policy` | required | `allowed_families` is a non-empty array in the project file |
| `ready-profile` | required | at least one profile is ready after the allowlist |
| `test-conventions` | recommended | a `Test conventions` heading |
| `skills-table` | recommended | a `Skills` heading |
| `boundaries` | recommended | a `Boundaries` heading |
| `sensitive-terms` | recommended | `sensitive_terms` is present in the project file (an empty array counts) |
| `playwright-config` | recommended | `playwright.config.{ts,mts,js,mjs,cjs}` in `test_dir` |
| `env-example` | recommended | `.env.example` in `test_dir` |
| `api-spec` | recommended | the instruction text mentions OpenAPI or Swagger |
| `qa-skills` | recommended | the `qa-skills` plugin is installed |
| `dual-review` | recommended | at least three distinct ready model families, so that two reviewer families remain whatever the author's family is. With two, sensitive work gets one independent reviewer |

Without an instruction file, the quickest fix is the `qa-skills:pw-project-bootstrap` skill, which interviews you and writes the test project and its `AGENTS.md`.

### Example `qa-coordinator.project.json`

```json
{
  "allowed_families": ["openai", "google"],
  "policy_mode": "restricted",
  "sensitive_terms": ["voucher", "loyalty points"],
  "test_dir": "qa",
  "gate_commands": ["npm run lint", "npm test"],
  "allow_paid_fallback": false,
  "profiles": {
    "ollama": { "enabled": false }
  }
}
```

- `allowed_families`: the model families that may receive project code (`openai`, `anthropic`, `google`, `deepseek`, `zhipu`, `xai`, `meta`, `alibaba`, `mistral`, `local`, ...). Other profiles are reported not ready and refused, and so is a profile whose family is unknown. A gateway (`agy`, `opencode`, OpenRouter) takes the family of the model it runs, and its operator (`google` for `agy`, `openrouter` for OpenRouter) must be listed too. `local` covers only a model served on this machine (`localhost`, `127.0.0.1`, `::1`).
- `sensitive_terms`: product words that make work sensitive, on top of the built-in generic money, auth and privacy words. Sensitive work gets two reviewers.
- `test_dir`: the test project's folder, relative to the project root, when it is a subfolder.
- `profiles`: enable or disable profiles and pick model IDs. A model ID changes the family only on a gateway. The file cannot set commands, args, auth probes, base URLs, or key env names.

The file must sit inside the project root: a symlink to a file outside is refused, and every tool reports that error until it is fixed.

### Example instruction-file headings

```markdown
# Tests

## Project profile
What is tested, the stack, where the tests live, the test environments, the OpenAPI description.

## Gate commands
- Typecheck: `npm run typecheck`
- Lint: `npm run lint`
- Tests: `npx playwright test`

## Test conventions
Folder layout, page objects and fixtures, tags, naming.

## Skills
| Job | Skill |
|---|---|
| API tests | `qa-skills:api-contract-writer` |
| Browser tests | `qa-skills:e2e-writer` |

## Boundaries
- Never run against production.
- Do not call endpoints that delete accounts.
- Leave tests tagged `@manual` alone.
```

Write your project's own commands under `Gate commands`, exactly as they are run: the coordinator never guesses a package manager.

## Quick Start

See [SETUP.md](./SETUP.md) for full installation, CLI login commands, and `models.json` customization.

```bash
# Run automated test suite
node --test plugins/qa-coordinator/test/*.test.mjs

# Check which local CLIs and API providers are ready
node plugins/qa-coordinator/skills/qa-coordinator/scripts/ask-model.mjs --check
```

## License

MIT. See [LICENSE](./LICENSE).
