# Changelog

## 0.5.1

### Changed

- `qa-shift-left` is the version from `qa-claude-skills` 0.6.0. The plan writes out every edge of a numeric limit (`min-1`, `min`, `max`, `max+1`), calls a condition covered only after the assertion was read and cited as `path:line`, and has a traceability table with one row per condition. When the source gives no number, the plan uses `<min>` / `<max>` and asks. The text is also in plainer language.

## 0.5.0

### Breaking

- Removed the MCP tools `ask_gpt` and `ask_gemini`. Use `ask_model` with `profile: "gpt"` or `"gemini"`.
- Removed the MCP tool `coordinator_status`. Use `project_doctor` (`verbose: true` lists every connection) or `ask-model.mjs --check`, which probes every backend again. The call counters are no longer reported; a refused call says which limit it reached.
- Removed the legacy lane names (`test-plan`, `api-tests`, `e2e-tests`, `test-review`, `bias-check`, `red-run`) and the `job` parameter of `route_qa_task`. Use `lane`.
- Removed the `opencode` CLI preset and profile. A `models.json` that names it has to define the CLI itself (`command`, `args`, `gateway: true`).
- Removed the `systemFlag`, `headers` and `authProbeKind` (`auth_probe_kind`) backend options of `models.json`.
- `route_qa_task` no longer returns `requested`: with the legacy names gone it always equalled `lane`.
- `project_doctor` answers briefly: non-ok checks and one line per ready profile. The full report needs `verbose: true`.
- `mutate.ts` is now `mutate.mjs` and runs on Node 22 or newer instead of Bun. Its backups and locks moved from `test-results/` to `.qa-mutate/`.
- The doctor check `qa-skills` is now `bundled-skills`.

### Added

- `ask_model` takes `prompt_path` and `files`; the server appends the files to the prompt. The prompt and the system prompt together are capped at 400 KB, with or without files.
- A file is refused by its name (key, token, password, cookie and session files, and their backups), by the name the disk gives it, and by its content: vendor-prefixed keys, signed tokens, private keys, credentials in a URL, and a literal value assigned to a password-like name. The refusal names the line. An inline `prompt` and `system` get the same content check, so a test file with a literal password has to take it from the environment first. This is a filter, not a proof: read what you attach.
- `ask_model` returns `unverified_citations` for `file:line` references that match nothing (the first 20).
- `gate.mjs` runs the new tests three times, then the mutations, and prints the gate evidence for a review brief. A mutation counts only when `mutate.mjs` ended with a result; a failed restore still prints and saves the block, with FAIL.
- `mutate.mjs` and `gate.mjs` refuse a `.qa-mutate` that is a link, and never write through a link inside it. `mutate.mjs` takes only single-line values, and `--new` must differ from `--old`.

### Removed from the docs

- The completion lines `CHECK-READY`, `DIAGNOSIS-READY` and `<LANE>-READY`. Only `REVIEW-READY` and `BIAS-READY` exist.
