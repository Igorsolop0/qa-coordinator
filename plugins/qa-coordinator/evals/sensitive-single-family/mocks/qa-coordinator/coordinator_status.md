{
  "version": "0.2.0",
  "config_path": null,
  "config_source": "defaults",
  "project_path": "./qa-coordinator.project.json",
  "profiles": {
    "claude": {
      "ready": false,
      "active_backend": null,
      "active_transport": null,
      "family": "anthropic",
      "description": "Claude Code CLI subscription",
      "backends": [
        { "id": "claude-cli", "transport": "cli", "preset": "claude", "command": "claude", "family": "anthropic", "ready": false, "reason": "family \"anthropic\" is not allowed by qa-coordinator.project.json", "model": null }
      ]
    },
    "gpt": {
      "ready": true,
      "active_backend": "codex-cli",
      "active_transport": "cli",
      "family": "openai",
      "description": "Primary independent reviewer (Codex CLI, fallback to OpenAI API)",
      "backends": [
        { "id": "codex-cli", "transport": "cli", "preset": "codex", "command": "codex", "family": "openai", "ready": true, "auth_checked": true, "model": null }
      ]
    },
    "gemini": {
      "ready": false,
      "active_backend": null,
      "active_transport": null,
      "family": "google",
      "description": "Bias reader (Antigravity CLI, Gemini CLI, Gemini API)",
      "backends": [
        { "id": "antigravity-cli", "transport": "cli", "preset": "antigravity", "command": "agy", "family": "google", "ready": false, "reason": "family \"google\" is not allowed by qa-coordinator.project.json", "model": null }
      ]
    }
  },
  "ready_profiles": ["gpt"],
  "calls_used": 0,
  "max_calls_per_run": 20,
  "run_id": "default"
}
