# Model routing for QA lanes (v0.2.0)

`qa-coordinator` separates **who writes** from **who reviews** and **who reads for blind spots**.
The MCP server's `route_qa_task` picks ready profiles by model family, from what
`coordinator_status` finds on this machine at run time.

## Lanes

| Lane | Use it for | Skill |
|---|---|---|
| `shift-left` | a test plan, before or after implementation | `qa-skills:qa-shift-left` |
| `test-gen` | writing API or browser tests | `qa-skills:api-contract-writer` or `qa-skills:e2e-writer` |
| `api-contract-review` | reviewing API contract tests | `qa-skills:api-contract-reviewer` |
| `e2e-review` | reviewing browser tests | `qa-skills:pw-test-review` |
| `failure-triage` | a red run | `qa-skills:pw-failure-triage` |
| `bias-audit` | a blind read only | none |

`route_qa_task` also accepts the older lane names `test-plan`, `api-tests`, `e2e-tests`,
`test-review`, `bias-check` and `red-run`. Its `skill` field names the skill without the
`qa-skills:` prefix.

The order in which the server tries candidates for author, reviewer and bias reader lives in the
server, and `route_qa_task` applies it at run time to the profiles that are ready. Read the
recommendation from its result (`recommended.author`, `recommended.reviewer`, `reviewers`,
`recommended.bias_reader`); do not copy a fixed order into a run plan.

## Rules

- **Independence:** never let the author's model review its own output. Pass `author_profile` to
  `route_qa_task`; when a `qa-skills:*` writer runs in the coordinator's session or subagent, that is
  the coordinator's own profile.
- **Family, not just profile name:** `agy` can run non-Google models and `opencode` / `openrouter`
  can run anything, so routing compares `family` (`openai`, `anthropic`, `google`, `deepseek`,
  `zhipu`, `xai`, `local`, `opencode`, `openrouter`, or a family derived from the model id).
- **`allowed_families`:** the project lists, in `qa-coordinator.project.json`, the model families
  that may receive its code. A profile of any other family is reported `ready: false` with the
  reason `family "<x>" is not allowed by qa-coordinator.project.json`, `ask_*` refuses it, and
  routing never recommends it. Do not reach such a family another way. Without the key the server
  does not restrict families, and `project_doctor` reports `model-policy` as missing, so a run does
  not start.
- **Dual-reviewer rule:** work is sensitive when `description` contains one of the built-in generic
  money, auth or privacy words, or one of the project's `sensitive_terms` (whole words, case
  ignored). `sensitive: true` or `sensitive: false` overrides the match. For sensitive work
  `route_qa_task` returns `reviewers: [a, b]` from two families that both differ from the author. If
  fewer than two such families are ready, it returns `dual_review_possible: false` and a `reason`.
- **Prompts carry everything:** a reviewer or reader reached through `ask_model` sees only the text
  of its prompt. Paste the requirement, the criteria, the candidate files with their paths, and the
  gate evidence. Split a candidate too large for one prompt by file group, one review file each.
- **Blind bias read:** the bias reader receives the requirement, the candidate and the gate
  evidence, never the author's reasoning or another reviewer's verdict.
- **Report-only:** reviewers and bias readers return findings; they never edit files. CLI presets
  run in read-only, plan or sandbox mode.
- **Graceful skip:** if no bias reader is ready, write `Bias reader skipped: <reason>` in the run
  record.
- **Unready authors are omitted:** routing never returns an author candidate that is not ready.

## How each provider is reached

The server runs these; the skill never calls a model CLI itself.

### Subscription CLIs (no API keys)

| Profile / preset | CLI binary | Auth probe | Headless invocation |
|---|---|---|---|
| `gpt` (`codex`) | `codex` | `codex login status` | `codex exec --ephemeral --sandbox read-only --skip-git-repo-check -` (prompt via stdin) |
| `gemini` (`antigravity`) | `agy` | `agy login --status` | prompt on stdin, `--mode plan --sandbox --output-format text` |
| `gemini` (`gemini-cli`) | `gemini` | `gemini auth status` | prompt on stdin, `--approval-mode default` (headless plan mode can exit into YOLO, so it is not used) |
| `claude` (`claude`) | `claude` | `claude auth status` | `claude -p --permission-mode plan --tools "" --output-format text` (prompt on stdin, without `--bare`) |
| `opencode` (`opencode`) | `opencode` | `opencode auth list --format json` | `opencode run --archived --agent plan` (prompt on stdin; images via `--file`) |

CLI backends that cannot attach images fail that backend so the fallback chain can reach an
image-capable API.

### OpenAI-compatible and Gemini APIs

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
2. Scope actually covered: files, file group when the candidate was split, commit, checks run.
3. What was left unchecked.
4. Findings, each with frequency (1 to 10), severity (1 to 10), product, evidence (`file:line`), suggested fix.
5. Later: findings below the threshold (15).
6. Last line: `REVIEW-READY <lane> <verdict>`.

Bias reader file: blind spots found, each linked to a requirement or risk; assumptions stated as facts;
last line `BIAS-READY <lane> <verdict>`.
