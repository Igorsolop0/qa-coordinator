# Changelog

## 0.5.0

### Breaking

- Removed the MCP tools `ask_gpt` and `ask_gemini`. Use `ask_model` with `profile: "gpt"` or `"gemini"`.
- Removed the MCP tool `coordinator_status`. Use `project_doctor` (`verbose: true` lists every connection) or `ask-model.mjs --check`, which probes every backend again. The call counters are no longer reported; a refused call says which limit it reached.
- Removed the legacy lane names (`test-plan`, `api-tests`, `e2e-tests`, `test-review`, `bias-check`, `red-run`) and the `job` parameter of `route_qa_task`. Use `lane`.
- Removed the `opencode` CLI preset and profile. A `models.json` that names it has to define the CLI itself (`command`, `args`, `gateway: true`).
- Removed the `systemFlag` and `headers` backend options of `models.json`.
- `project_doctor` answers briefly: non-ok checks and one line per ready profile. The full report needs `verbose: true`.
- `mutate.ts` is now `mutate.mjs` and runs on Node 22 or newer instead of Bun. Its backups and locks moved from `test-results/` to `.qa-mutate/`.
- The doctor check `qa-skills` is now `bundled-skills`.

### Added

- `ask_model` takes `prompt_path` and `files`; the server appends the files to the prompt. Secret and key files are refused and the prompt is capped at 400 KB.
- `ask_model` returns `unverified_citations` for `file:line` references that match nothing.
- `gate.mjs` runs the new tests three times, then the mutations, and prints the gate evidence for a review brief.

### Removed from the docs

- The completion lines `CHECK-READY`, `DIAGNOSIS-READY` and `<LANE>-READY`. Only `REVIEW-READY` and `BIAS-READY` exist.
