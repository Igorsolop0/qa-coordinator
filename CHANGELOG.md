# Changelog

## 0.6.2

### Changed

- The descriptions of the seven skills are in plain language. Every English trigger phrase stays, and so do the two Ukrainian ones of `pw-failure-triage`.
- `qa-shift-left` gives the reason for the test level of unit scenarios too, also when the plan has a separate table per level.
- The eval prompts, graders and sample projects are in English.

### Added

- `SKILLS.md`: what each skill does, the project structure they build, and how `AGENTS.md` fits them to a project.

## 0.6.1

### Changed

- In a folder with no test project the coordinator starts `pw-project-bootstrap` at once. Before, it only offered it. The bootstrap still asks its questions and writes nothing before you approve the plan.

### Fixed

- The six coordinator evals pass again. Three of them expected an older order of steps, and all three used a project in which the writer could not work.

## 0.6.0

This repository is now the only source of the QA skills. The skills and evals of `qa-claude-skills` moved here.

### Changed

- All bundled skills carry the plain-language text of `qa-claude-skills` 0.6.0. What this plugin had changed on its own stays: `mutate.mjs` on Node and `.qa-mutate/`.
- `e2e-writer` keeps its budget of one or two browser tests when the user lists many checks of one screen. The other checks are listed under the table with the level that proves them. The eval `e2e-writer-form-checks` found this: the skill proposed all eight checks as browser tests.
- `e2e-writer` proposes the first short test of a long flow even when the request says "one test for the whole flow". The user decides after seeing the split. The eval `e2e-writer-long-flow` found this when it ran three times instead of once.
- `pw-failure-triage` starts its collector with `npx -y bun`, so Bun does not have to be installed.

### Fixed

- The frontmatter of `pw-test-review` was not valid YAML, so the `skills` CLI skipped the skill. A test now checks the frontmatter of every skill.

### Added

- Eight skill evals next to the six of the coordinator: three for `e2e-writer`, two for `pw-test-review`, three for `qa-shift-left`. Each runs three times, and all pass.

### Known issues

- Five of the six coordinator evals do not pass, on 0.5.1 as well. Most of them expect the order of steps that the coordinator had before. See `plugins/qa-coordinator/evals/README.md`.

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
