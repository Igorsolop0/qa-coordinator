# Model routing for QA lanes (v0.2.0)

`qa-coordinator` separates **who writes** from **who reviews** and **who checks for blind spots**.
The MCP server's `route_qa_task` tool inspects `coordinator_status` and picks the highest-priority
ready profile for each role.

## Lanes

| Lane | Legacy alias | QA skill | Default author | Independent reviewer priority | Bias reader priority |
|---|---|---|---|---|---|
| `test-gen` | — | `e2e-writer` / `api-contract-writer` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` → `gpt` |
| `api-contract-review` | `api-tests` | `api-contract-reviewer` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |
| `e2e-review` | `e2e-tests`, `test-review` | `pw-test-review` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |
| `bias-audit` | `bias-check` | — | — | — | Any ready model that did not author or review |
| `failure-triage` | `red-run` | `pw-failure-triage` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |
| `shift-left` | `test-plan` | `qa-shift-left` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |

## Rules

- **Independence:** never let the author model review its own output. Pass `author_profile` to `route_qa_task`.
- **Dual-reviewer rule:** for money, payments, credits, balance, auth, sign-in, permissions, or privacy,
  require two independent reviewers on different model families, both separate from the author.
- **Blind bias read:** the bias reader receives the requirement and the candidate artifact only — never
  the author's reasoning or another reviewer's verdict.
- **Report-only:** reviewers and bias readers return findings; they never edit files.
- **Graceful skip:** if no second model is ready, write `Bias reader skipped: <reason>` in the run record.

## How each provider is reached

### Subscription CLIs (zero API keys, T3 Code pattern)

| Profile / Preset | CLI Binary | One-time login | Headless invocation |
|---|---|---|---|
| `gpt` (`codex`) | `codex` | `codex login` | `codex exec --ephemeral --sandbox read-only --skip-git-repo-check -` (prompt via stdin) |
| `gemini` (`antigravity`) | `agy` | `agy` (interactive Google sign-in) | `agy -p "<prompt>" --output-format text` |
| `gemini` (`gemini-cli`) | `gemini` | `gemini` (interactive sign-in) | `gemini -p "<prompt>"` |
| `claude` (`claude`) | `claude` | `claude auth login` | `claude -p "<prompt>" --output-format text` (without `--bare`) |
| `opencode` (`opencode`) | `opencode` | `opencode auth login` | `opencode run --archived "<prompt>"` |

### OpenAI-compatible & Gemini APIs

| Profile | Base URL | Env var | Default model |
|---|---|---|---|
| `deepseek` | `https://api.deepseek.com` | `DEEPSEEK_API_KEY` | `deepseek-flash` |
| `glm` | `https://api.z.ai/api/paas/v4` | `ZAI_API_KEY` | `glm-5.4` |
| `gpt` fallback | `https://api.openai.com/v1` | `OPENAI_API_KEY` | `gpt-6.2-sol` |
| `gemini` fallback | `https://generativelanguage.googleapis.com/v1beta` | `GEMINI_API_KEY` | `gemini-3.5-pro` |
| `openrouter` | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` | user-specified |
| `xai` | `https://api.x.ai/v1` | `XAI_API_KEY` | `grok-4.7` |
| `ollama` | `http://127.0.0.1:11434/v1` | none (`requiresKey: false`) | `qwen2.5-coder:14b` |

## Review output contract

Every review file, on any model:
1. Verdict: can be accepted / cannot be accepted, with every blocking finding (or "no blocking finding").
2. Scope actually covered: files, commit, checks run.
3. What was left unchecked.
4. Findings, each with frequency (1–10), severity (1–10), product, evidence (`file:line`), suggested fix.
5. Later: findings below the threshold (15).
6. Last line: `REVIEW-READY <lane> <verdict>`.

Bias reader file: blind spots found, each linked to a requirement or risk; assumptions stated as facts;
last line `BIAS-READY <lane> <verdict>`.
