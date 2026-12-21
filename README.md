# qa-coordinator

Multi-model QA coordinator plugin and zero-dependency local stdio MCP server for Claude Code.

Built to sit on top of [`qa-skills`](https://github.com/Igorsolop0/qa-claude-skills) for Playwright API and E2E workflows: Claude authors tests via QA skills, while independent models review assertions, audit blind spots, and enforce a deterministic quality gate.

## Features (v0.2.0)

- **Hybrid CLI subscription support (T3 Code pattern):** reuse your existing ChatGPT Plus/Pro (`codex`), Google Antigravity (`agy`), Claude Pro/Max (`claude`), or OpenCode (`opencode`) logins by invoking official local CLIs in read-only or plan mode — no API keys or OAuth shims needed.
- **Universal OpenAI-compatible & Gemini API support:** DeepSeek (`https://api.deepseek.com`), Z.AI / GLM (`https://api.z.ai/api/paas/v4`), OpenRouter, xAI, OpenAI, Google AI Studio, and keyless local Ollama.
- **Per-profile fallback chains:** e.g. `gpt` tries `codex` CLI first and falls back to `OPENAI_API_KEY`; `gemini` tries `agy` CLI → `gemini` CLI → `GEMINI_API_KEY`.
- **QA routing & governance built in:**
  - Completion lines (`<LANE>-READY`, `REVIEW-READY`, `BIAS-READY`, `CHECK-READY`)
  - `frequency × severity` scoring (blocking threshold **15**)
  - Dual independent reviewers on different model families for money, auth, permissions, and privacy, returned as `reviewers` from `route_qa_task`
  - Deterministic Playwright gate (`typecheck`, `lint`, `--repeat-each=3`, red-first mutation check)
- **Zero external dependencies:** pure Node.js ESM using built-in `node:http`, `node:child_process`, and `node:test`.

## MCP Tools

| Tool | Purpose |
|---|---|
| `coordinator_status` | Safely probes local CLI binaries, auth status, Ollama model availability, and env vars (never prints secrets) |
| `route_qa_task` | Recommends a ready author, family-independent reviewers, and a bias reader from currently ready profiles |
| `ask_model` | Report-only call to any configured profile (`gpt`, `gemini`, `deepseek`, `glm`, `claude`, `opencode`, `ollama`, etc.) |
| `ask_gpt` | Backwards-compatible alias for `ask_model(profile: "gpt")` |
| `ask_gemini` | Backwards-compatible alias for `ask_model(profile: "gemini")` |

## Quick Start

See [SETUP.md](./SETUP.md) for full installation, CLI login commands, and `models.json` customization.

```bash
# Run automated test suite
node --test plugins/qa-coordinator/test/server.test.mjs

# Check which local CLIs and API providers are ready
node plugins/qa-coordinator/skills/qa-coordinator/scripts/ask-model.mjs --check
```

## License

MIT — see [LICENSE](./LICENSE).
