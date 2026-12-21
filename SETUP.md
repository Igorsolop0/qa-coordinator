# Setup: qa-coordinator v0.2.0

## Prerequisites
- Node.js 20+ (tested on Node 22 and 24; zero external npm dependencies).
- Claude Code with `qa-skills@qa-claude-skills` installed and enabled. The coordinator's writer steps run its `qa-skills:*` skills. This plugin does not declare `qa-skills` as a plugin dependency, because it lives in another marketplace, so install it yourself:
  ```bash
  claude plugin marketplace add https://github.com/Igorsolop0/qa-claude-skills
  claude plugin install qa-skills@qa-claude-skills
  ```
- At least one independent reviewer backend: either a **signed-in CLI subscription** (recommended, no API keys needed) or an **API key** / local Ollama.

## 1. Install the plugin in Claude Code

```bash
claude plugin marketplace add /path/to/qa-coordinator
claude plugin install qa-coordinator@qa-coordinator-local
```

(Or once pushed to GitHub: `claude plugin marketplace add https://github.com/Igorsolop0/qa-coordinator`.)

The plugin MCP server inherits the parent environment. Do not put API keys in `.mcp.json`. Unset `${VAR}` placeholders are treated as missing.

## 2. Connect providers (Option A: existing subscriptions via CLI, no API keys)

`qa-coordinator` wraps official local CLI binaries in a read-only or plan mode and reuses your existing subscription login:

- **ChatGPT Plus / Pro (`gpt` profile):**
  ```bash
  codex login
  codex login status
  ```
- **Google / Antigravity (`gemini` profile):**
  ```bash
  agy login
  agy login --status
  ```
- **Claude Pro / Max (`claude` profile):**
  ```bash
  claude auth login
  claude auth status
  ```
- **OpenCode (`opencode` profile):**
  ```bash
  opencode auth login
  opencode auth list
  ```
- **Gemini CLI fallback:**
  ```bash
  gemini auth login
  gemini auth status
  ```

A CLI counts as ready only when the binary is on `PATH` and the auth probe succeeds.

## 3. Connect providers (Option B: OpenAI-compatible or Gemini API keys)

Export only the providers you want to use:

```bash
export DEEPSEEK_API_KEY="..."      # https://api.deepseek.com (default: deepseek-flash)
export ZAI_API_KEY="..."           # https://api.z.ai/api/paas/v4 (default: glm-5.4)
export OPENAI_API_KEY="..."        # fallback for gpt profile
export GEMINI_API_KEY="..."        # fallback for gemini profile
export OPENROUTER_API_KEY="..."    # https://openrouter.ai/api/v1
export XAI_API_KEY="..."           # https://api.x.ai/v1
```

For **local Ollama**, no key is required (`http://127.0.0.1:11434/v1`, override with `OLLAMA_BASE_URL` / `QA_OLLAMA_MODEL`). The profile is ready only when the server answers `GET /api/tags` and the configured model is pulled.

## 4. Optional custom config

The MCP server loads a full provider config from exactly one of:
1. `QA_COORDINATOR_CONFIG` (env var)
2. `~/.config/qa-coordinator/models.json`
3. Built-in defaults

It does **not** load `./models.json` from the project directory or the plugin root. A project file with a custom `command`, `args`, `authProbe`, or `base_url` would otherwise be able to run commands or send API keys to another server.

To customize profiles, models, fallback chains, or to set `replace_defaults: true`:

```bash
mkdir -p ~/.config/qa-coordinator
cp plugins/qa-coordinator/models.example.json ~/.config/qa-coordinator/models.json
```

Disable a built-in profile with `"enabled": false` or `"backends": []`.

## 5. Prepare the test project

The coordinator starts no work until `project_doctor` reports `ok: true`. What the project must provide, with examples, is in [README.md § What the project must provide](./README.md#what-the-project-must-provide). In short:

- **Project root:** `QA_COORDINATOR_PROJECT_DIR` when set, otherwise the directory the MCP server process started in; never a tool argument. Set it when you start Claude Code outside the project, or when the tests live in another repository:
  ```bash
  QA_COORDINATOR_PROJECT_DIR=/path/to/project claude
  ```
- **Instruction file:** `AGENTS.md` (or `CLAUDE.md`) in the test folder or the project root, with the sections `Project profile` and `Gate commands` (required), and `Test conventions`, `Skills` and `Boundaries` (recommended). The `qa-skills:pw-project-bootstrap` skill writes it for a new test project.
- **`qa-coordinator.project.json`** in the project root: `allowed_families` (required: which model families may receive project code), `sensitive_terms` (product words that trigger two reviewers), `test_dir` (the test project's subfolder), and profile enablement and model IDs. That file cannot set `command`, `args`, `authProbe`, `base_url`, or `api_key_env`.

`ask_*` tools write `output_path` only inside `QA_COORDINATOR_RUN_DIR` (default `~/.qa-coordinator-runs`). A `cwd` and image paths must resolve inside the project root or that run directory.

## 6. Verify readiness & run tests

```bash
node plugins/qa-coordinator/skills/qa-coordinator/scripts/ask-model.mjs --check
node --test plugins/qa-coordinator/test/*.test.mjs
```

In Claude Code, call `project_doctor` to see what the project still lacks, and `coordinator_status` to verify which CLI subscriptions and API providers are ready.
