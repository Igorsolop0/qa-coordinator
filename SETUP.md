# Setup — qa-coordinator v0.2.0

## Prerequisites
- Node.js 20+ (tested on Node 24; zero external npm dependencies).
- Claude Code with `qa-skills@qa-claude-skills` installed.
- At least one independent reviewer backend: either a **signed-in CLI subscription** (recommended, no API keys needed) or an **API key** / local Ollama.

## 1. Install the plugin in Claude Code

```bash
claude plugin marketplace add /path/to/qa-coordinator
claude plugin install qa-coordinator@qa-coordinator-local
```

(Or once pushed to GitHub: `claude plugin marketplace add https://github.com/Igorsolop0/qa-coordinator`.)

## 2. Connect providers (Option A: existing subscriptions via CLI — no API keys)

Just like T3 Code, `qa-coordinator` wraps official unmodified local CLI binaries and reuses your existing subscription login:

- **ChatGPT Plus / Pro (`gpt` profile):**
  ```bash
  codex login
  ```
- **Google / Antigravity (`gemini` profile):**
  ```bash
  agy   # sign in once interactively with your Google account
  ```
- **Claude Pro / Max (`claude` profile):**
  ```bash
  claude auth login
  ```
- **OpenCode (`opencode` profile):**
  ```bash
  opencode auth login
  ```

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

For **local Ollama**, no key is required (`http://127.0.0.1:11434/v1`, override with `OLLAMA_BASE_URL` / `QA_OLLAMA_MODEL`).

## 4. Optional custom `models.json`

The MCP server searches for config in this order:
1. `QA_COORDINATOR_CONFIG` (env var)
2. `./models.json` (current working directory)
3. `<plugin-root>/models.json`
4. `~/.config/qa-coordinator/models.json`
5. Built-in defaults (works with zero config file!)

To customize profiles, models, or fallback chains:

```bash
mkdir -p ~/.config/qa-coordinator
cp plugins/qa-coordinator/models.example.json ~/.config/qa-coordinator/models.json
```

## 5. Verify readiness & run tests

```bash
node plugins/qa-coordinator/skills/qa-coordinator/scripts/ask-model.mjs --check
node --test plugins/qa-coordinator/test/server.test.mjs
```

In Claude Code, call `coordinator_status` to verify which CLI subscriptions and API providers are ready.
