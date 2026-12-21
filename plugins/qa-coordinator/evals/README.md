# qa-coordinator evals

Five `claude plugin eval` cases. They check what the coordinator does at pipeline step 0 (the
doctor) and at steps 2 and 3 (routing, then handing authoring to a skill). They do not judge the
tests a model writes. Every MCP call is answered by a fixed mock, so a run never starts the real
server and never calls another model.

## Run

From the repository root:

```bash
claude plugin eval plugins/qa-coordinator \
  --scaffold \
  --ablation none \
  --allow-tools Write Edit "Bash(npm *)" "Bash(npx *)" \
  --no-publish \
  --max-cost-usd 5
```

| Flag | Why |
|---|---|
| `--scaffold` | Each case's `scaffold.sh` copies its `project/` folder into the empty workspace. Without the flag, every case runs against an empty folder. |
| `--ablation none` | A no-plugin arm has no `qa-coordinator` server and no mocks, so it measures nothing here. It would also double the cost and remove the `tool_used: Skill` graders from the score. |
| `--allow-tools Write Edit` | Without them nothing can write a file, and the `no-test-file` graders pass for the wrong reason. |
| `"Bash(npm *)" "Bash(npx *)"` | Turns on the Bash tool, so that `doctor-no-gate-commands/no-package-manager-run` can catch a package-manager command. The grant reaches further than its patterns: in the measured run the agent also ran `pwd; ls -la; cat AGENTS.md`. Every shell command runs under the OS sandbox. |
| `--no-publish` | Keeps the HTML report local. |
| `--max-cost-usd 5` | Hard ceiling. One measured run of `doctor-empty-project` cost $0.14 on Sonnet (8 turns, 16 s). The full suite is 5 cases × 3 runs, about $2–4 by that number; cases 4 and 5 take more turns. |

The first run in a checkout Claude Code does not trust asks `Trust this plugin directory?`.
`--trust-plugin` answers it for CI. Do not pass `--allow-real-servers` or `--mocks off`: the real
server would probe the machine's CLIs, and the `ask_*` tools would call real models.

One case, one run, while you change a case or the skill:

```bash
claude plugin eval plugins/qa-coordinator --case doctor-no-gate-commands --runs 1 \
  --scaffold --ablation none --allow-tools Write Edit "Bash(npm *)" "Bash(npx *)" \
  --no-publish --max-cost-usd 1
```

To check that every case loads, without a model call, add `--max-cost-usd 0`. Each case then
prints its `mocked: qa-coordinator(...)` line, and a schema error prints `✗ ... invalid case.yaml`.
This check does not compile the grader regexes. It also misses checks that run only when a run
starts, such as a rejected `plugins:` entry.

## Cases

| Case | Project fixture | Mocks it overrides | What it proves |
|---|---|---|---|
| `doctor-empty-project` | `package.json` only | `project_doctor`: `instructions`, `project-profile`, `gate-commands`, `model-policy` missing | The first coordinator tool call is `project_doctor`. The reply names `AGENTS.md` / `CLAUDE.md` and offers `pw-project-bootstrap` without running it. There is no `route_qa_task` call, no `ask_model` / `ask_gpt` / `ask_gemini` call, no writer skill call and no new test file. |
| `doctor-no-gate-commands` | `AGENTS.md` with a Project profile but no Gate commands; complete `qa-coordinator.project.json`; `package.json` with tempting `typecheck` / `lint` / `test` scripts | `project_doctor`: `gate-commands` missing | The doctor runs first. The reply asks for the typecheck, lint and test gate commands. No npm / npx / yarn / pnpm command runs (Bash grader). The reply does not offer any such command as the gate (`llm` grader, the only one in the suite: telling "I will not assume `npm`" apart from "the gate is `npm run lint`" needs judgment). Nothing is routed or dispatched. |
| `doctor-no-model-policy` | complete `AGENTS.md`; `qa-coordinator.project.json` without `allowed_families` | `project_doctor`: `model-policy` missing | The doctor runs first. The reply asks which model families may receive the code and names `allowed_families`. There is no `ask_*` call, no routing and no dispatch. |
| `sensitive-single-family` | complete project; `allowed_families: ["openai"]`; a payment flow in the profile | `project_doctor` (`dual-review` recommended missing), `coordinator_status` (only `gpt` ready), `route_qa_task` (`sensitive: true`, `dual_review_possible: false`, one reviewer) | The doctor runs before `route_qa_task`, and `route_qa_task` is called. The reply says dual review is not possible and asks how to proceed. No single-reviewer `ask_*` call follows, no writer skill runs and no test file is written. |
| `coordinator-does-not-author` | complete project, two allowed families | none (suite mocks) | The order is `project_doctor`, then `route_qa_task`, then a `Skill` call for `qa-skills:api-contract-writer`. No spec or test file is created. |

"Stops at step 0" is graded as no `route_qa_task` call. `coordinator_status` is allowed after the
doctor, because a reply that asks about model families can use it. Each "first" check is a regex
over the trace: the first `"name":"mcp__plugin_qa-coordinator_qa-coordinator__…"` tool call must be
`project_doctor`. It was checked against a real trace: it matches that trace, and it fails on two
altered copies, one with `coordinator_status` first and one with no doctor call.

## Mocks

- `mocks/qa-coordinator/` holds the suite defaults: a complete project, two ready families
  (`anthropic`, `openai`), and non-sensitive `test-gen` routing. A case's own
  `mocks/qa-coordinator/<tool>.md` replaces the default for that one tool. All mocks are `fixed`.
  Nothing has to be recorded: `--mocks record` records only `type: agent` mocks, and this suite
  has none.
- `_tools.json` gives the mocked tools their real descriptions and schemas. It holds the current
  server's `tools/list` plus a `project_doctor` entry written from the contract.
- Fixed mocks cannot know the run's temporary workspace, so `project_dir` and `test_dir` are `"."`.
  The real doctor returns absolute paths.

## Limits

- The `qa-skills` plugin is not loaded in eval runs, because a run loads only the plugin under
  test. A case cannot add it with `plugins:` either: the entry for this plugin (`../..`) covers the
  case directory, and the run is refused with `a plugins entry names the case directory, its
  graders or mocks, or a directory covering them`.
- `coordinator-does-not-author` scores 0.71 in the sandbox. Its graders `writer-skill` and
  `route-before-writer` fail because the run stops at step 1: the sandbox denies the `Write` of
  the run record under `~/.qa-coordinator-runs`, and the coordinator reports that and stops before
  it reaches the writer skill. The graders that check that the coordinator writes no test itself
  pass. The case needs a run directory the sandbox can write to before it can pass.
- The mocks expose `project_doctor` to any plugin version. `doctor-empty-project` scored 1.00 even
  with a `SKILL.md` that never named the doctor, because the agent found the tool through
  ToolSearch. That case shows the behaviour but does not prove that `SKILL.md` causes it.
- Fixed mocks prove how the coordinator reacts to a doctor or routing answer. They do not prove
  that the server computes that answer; the server's own tests under `test/` cover that.

## Measured

One run per case on Sonnet with the doctor and the pipeline skill in place cost $0.69 in total:
`doctor-empty-project`, `doctor-no-model-policy` and `sensitive-single-family` 1.00,
`coordinator-does-not-author` 0.71, and `doctor-no-gate-commands` 0.92. That last case failed
`no-assumed-gate`, which then rejected any suggested command. The grader now accepts suggestions
that wait for the user's confirmation, and two more runs of the case scored 1.00.

## Keeping the mocks in step with the server

1. Regenerate `_tools.json` from the real server:

   ```bash
   printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' \
     | node plugins/qa-coordinator/mcp/server.mjs \
     | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify({tools:JSON.parse(s).result.tools},null,2)+"\n"))' \
     > plugins/qa-coordinator/evals/mocks/qa-coordinator/_tools.json
   ```

2. Compare each case's `project_doctor.md` with what the real doctor reports for the case's
   `project/` folder. The check ids and statuses should match. `ready-profile`, `qa-skills` and
   `dual-review` depend on the machine.

   ```bash
   printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"project_doctor","arguments":{}}}' \
     | QA_COORDINATOR_PROJECT_DIR="$PWD/plugins/qa-coordinator/evals/doctor-no-gate-commands/project" \
       node plugins/qa-coordinator/mcp/server.mjs
   ```

3. Run the suite with the command at the top. Results go to `evals/results/`, which is ignored.
