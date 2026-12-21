# Model routing for QA lanes (v0.2.0)

`qa-coordinator` separates **who writes** from **who reviews** and **who checks for blind spots**.
The MCP server's `route_qa_task` tool inspects `coordinator_status` and picks ready profiles by
model family.

## Lanes

| Lane | Legacy alias | QA skill | Default author | Independent reviewer priority | Bias reader priority |
|---|---|---|---|---|---|
| `test-gen` | — | `e2e-writer` / `api-contract-writer` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` → `gpt` |
| `api-contract-review` | `api-tests` | `api-contract-reviewer` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |
| `e2e-review` | `e2e-tests`, `test-review` | `pw-test-review` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |
| `bias-audit` | `bias-check` | — | — | — | Any ready model that did not author or review |
| `failure-triage` | `red-run` | `pw-failure-triage` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |
| `shift-left` | `test-plan` | `qa-shift-left` | `claude` | `gpt` → `deepseek` → `glm` → `gemini` | `gemini` → `deepseek` → `glm` |

Ready `claude`, `opencode`, and custom profiles are also eligible when the preferred list has no remaining independent family.

## Rules

- **Independence:** never let the author model review its own output. Pass `author_profile` to `route_qa_task`.
- **Family, not just profile name:** `agy` can run non-Google models and `opencode` / `openrouter` can run anything, so routing compares `family` (`openai`, `anthropic`, `google`, `deepseek`, `zhipu`, `xai`, `local`, or a family derived from the model id).
- **Dual-reviewer rule:** for money, payments, credits, balance, auth, sign-in, permissions, or privacy, `route_qa_task` returns `reviewers: [a, b]` from two families that both differ from the author. If fewer than two such families are ready, it returns `dual_review_possible: false` and a `reason`. Pass `sensitive: true` or `sensitive: false` to override description matching.
- **Blind bias read:** the bias reader receives the requirement and the candidate artifact only — never the author's reasoning or another reviewer's verdict.
- **Report-only:** reviewers and bias readers return findings; they never edit files. CLI presets run in read-only, plan, or sandbox mode.
- **Graceful skip:** if no second model is ready, write `Bias reader skipped: <reason>` in the run record.
- **Unready authors are omitted:** routing never returns an author candidate that is not ready.

## How each provider is reached

### Subscription CLIs (zero API keys, T3 Code pattern)

| Profile / Preset | CLI Binary | Auth probe | Headless invocation |
|---|---|---|---|
| `gpt` (`codex`) | `codex` | `codex login status` | `codex exec --ephemeral --sandbox read-only --skip-git-repo-check -` (prompt via stdin) |
| `gemini` (`antigravity`) | `agy` | `agy login --status` | prompt on stdin, `--mode plan --sandbox --output-format text` |
| `gemini` (`gemini-cli`) | `gemini` | `gemini auth status` | prompt on stdin, `--approval-mode default` (headless plan mode can exit into YOLO, so it is not used) |
| `claude` (`claude`) | `claude` | `claude auth status` | `claude -p --permission-mode plan --tools "" --output-format text` (prompt on stdin, without `--bare`) |
| `opencode` (`opencode`) | `opencode` | `opencode auth list --format json` | `opencode run --archived --agent plan` (prompt on stdin; images via `--file`) |

CLI backends that cannot attach images fail that backend so the fallback chain can reach an image-capable API.

### OpenAI-compatible & Gemini APIs

| Profile | Base URL | Env var | Default model | Family |
|---|---|---|---|---|
| `deepseek` | `https://api.deepseek.com` | `DEEPSEEK_API_KEY` | `deepseek-flash` | `deepseek` |
| `glm` | `https://api.z.ai/api/paas/v4` | `ZAI_API_KEY` | `glm-5.4` | `zhipu` |
| `gpt` fallback | `https://api.openai.com/v1` | `OPENAI_API_KEY` | `gpt-6.2-sol` | `openai` |
| `gemini` fallback | `https://generativelanguage.googleapis.com/v1beta` | `GEMINI_API_KEY` | `gemini-3.5-pro` | `google` |
| `openrouter` | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` | user-specified | derived from model |
| `xai` | `https://api.x.ai/v1` | `XAI_API_KEY` | `grok-4.7` | `xai` |
| `ollama` | `http://127.0.0.1:11434/v1` | none (`requiresKey: false`) | `qwen2.5-coder:14b` | `local` |

Ollama is ready only when `GET /api/tags` succeeds and the configured model is pulled.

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
