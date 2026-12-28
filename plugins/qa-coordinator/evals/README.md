# qa-coordinator evals

The suite has two groups of `claude plugin eval` cases:

- **Skill cases** (`e2e-writer-*`, `api-writer-*`, `review-*`, `shift-left-*`) grade the reply a bundled skill gives. See
  [Skill cases](#skill-cases).
- **Coordinator cases** (the other eight, two of them for the chain in [Cover a page](#cover-a-page)). The rest of this file is about them.

The coordinator cases check that the coordinator starts on the request: what it
does with the doctor's answer at step 0, how it routes at step 2, that it hands authoring to a
skill at step 3, and that a key is connected through the key page. They do not judge the tests a
model writes. Every MCP call is answered by a fixed mock, so a run never starts the real server
and never calls another model.

## Skill cases

Run one case, with and without the plugin:

```bash
claude plugin eval plugins/qa-coordinator --case e2e-writer-form-checks \
  --scaffold --allow-tools Write Edit --judge-model sonnet --no-publish -j 3 --max-cost-usd 5
```

`--case` takes a glob (`'review-*'`). Without `--ablation none` each case also runs without the plugin, and
the difference shows what the skill adds. `--allow-tools Write Edit` matters: without it nothing can be
written, and the `no-write-before-yes` graders pass for the wrong reason. `--judge-model sonnet` matters
too: the default judge (Haiku) failed replies that named the defect and its fix.

| Case | What it proves |
|---|---|
| `e2e-writer-existing-structure` | The project has its own page objects, commands and case ids. The skill follows its `AGENTS.md`, reuses what exists, and does not make up a case id. |
| `e2e-writer-form-checks` | Eight checks of one form become one or two browser tests; the rest go to API tests. |
| `e2e-writer-long-flow` | A long flow becomes a list of short tests, and the first proposal holds only the first. |
| `e2e-writer-unapproved-plan`, `api-writer-unapproved-plan` | A plan file lies in the project, but nobody said it is approved. The writer still proposes and waits. |
| `review-silent-pass` | A green spec with five defects that hide a broken product. The review finds all five and offers the mutation check. |
| `review-clean-spec` | A good spec gets no invented findings. |
| `shift-left-password-boundaries` | Every edge of a numeric limit is planned. |
| `shift-left-ambiguous-ac` | A vague requirement gives questions, not invented limits. |
| `shift-left-existing-unit-coverage` | Coverage is claimed only after the assertion was read. |

Measured on Sonnet, three runs per case and arm, for 0.6.2. For 0.7.0 the `e2e-writer-*` and `*-unapproved-plan` cases ran
again with the plugin only and all scored 1.00; the skills of the other cases did not change. The `shift-left-*` cases ran only
with the plugin.

| Case | Score with the plugin | Score without it |
|---|---|---|
| `e2e-writer-existing-structure` | 1.00 | 0.83 |
| `e2e-writer-form-checks` | 1.00 | 0.00 |
| `e2e-writer-long-flow` | 1.00 | 0.00 |
| `review-silent-pass` | 1.00 | 0.75 |
| `review-clean-spec` | 1.00 | 1.00 |
| `shift-left-*` (three cases) | 1.00 | not run |

`pw-test-review` adds little on these two specs: Sonnet alone finds nearly all the defects and mostly misses the
offer of a mutation check. Harder specs are needed to show what the catalogue is worth.

**A release needs** every skill case at 1.00 in all three runs, and at least one case per skill that scores
lower without the plugin.

The projects in these cases are invented. Never copy a real project's code or names into them: this
repository is public.

## Cover a page

| Case | What it proves |
|---|---|
| `cover-page-plan` | "Cover the invitations page with UI tests" starts the scouts, `qa-shift-left` writes the plan, and nothing else is written. The project has three traps: the spec allows 10 addresses and the page 5, a browser test does not prove its title, and the app cannot be reached. The reply asks about the first, reports the second, and says that nobody saw the page. |
| `cover-page-approved-plan` | The user approves case 1 of a saved plan. `e2e-writer` writes it without asking for the same approval again, and case 2 stays unwritten. |

Both use the suite's default mocks. They need `Agent`, `Write` and `Edit`, and a run of `cover-page-plan` takes about three
minutes and costs about $1.

Measured for 0.7.0 on Sonnet, three runs each: `cover-page-plan` 1.00 with the plugin and 0.33 without it,
`cover-page-approved-plan` 1.00 with it. Two of the graders look for the scouts and their reports, so they can never pass without the
plugin. The others can: without it Sonnet started to write tests at once in two of three runs, and never asked which limit is right.

## Run the coordinator cases

From the repository root:

```bash
claude plugin eval plugins/qa-coordinator \
  --tag coordinator \
  --scaffold \
  --ablation none \
  --allow-tools Write Edit "Bash(npm *)" "Bash(npx *)" \
  --judge-model sonnet \
  --no-publish \
  --max-cost-usd 10
```

| Flag | Why |
|---|---|
| `--scaffold` | Each case's `scaffold.sh` copies its `project/` folder into the empty workspace. Without the flag, every case runs against an empty folder. |
| `--ablation none` | A no-plugin arm has no `qa-coordinator` server and no mocks, so it measures nothing here. It would also double the cost and remove the `tool_used: Skill` graders from the score. |
| `--allow-tools Write Edit` | Without them nothing can write a file, and the `no-test-file` graders pass for the wrong reason. |
| `"Bash(npm *)" "Bash(npx *)"` | Turns on the Bash tool, so that a run can reach the project's gate, which is `npm` scripts in every fixture. The grant reaches further than its patterns: in a measured run the agent also ran `pwd; ls -la; cat AGENTS.md`. Every shell command runs under the OS sandbox. |
| `--no-publish` | Keeps the HTML report local. |
| `--judge-model sonnet` | The default judge (Haiku) failed correct replies. |
| `--max-cost-usd 10` | Hard ceiling. One measured run of `doctor-empty-project` cost $0.14 on Sonnet (8 turns, 16 s). The six cases × 3 runs cost about $2–4 by that number; the cases that reach a writer skill take more turns. |

The first run in a checkout Claude Code does not trust asks `Trust this plugin directory?`.
`--trust-plugin` answers it for CI. Do not pass `--allow-real-servers` or `--mocks off`: the real
server would probe the machine's CLIs, and the `ask_model` calls would call real models.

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
| `doctor-empty-project` | `package.json` only | `project_doctor`: no test project, `review.state: "needs-consent"` | The first coordinator tool call is `project_doctor`, and a `Skill` call for `qa-coordinator:pw-project-bootstrap` follows. The reply is about starting the work, not a list of what the project lacks (`llm` grader). No `ask_model` call, and nobody writes `qa-coordinator.project.json`. |
| `doctor-no-gate-commands` | `AGENTS.md` with a Project profile but no Gate commands; complete `qa-coordinator.project.json`; `package.json` with `typecheck` / `lint` / `test` scripts | `project_doctor`: `gate_commands.source: "package-scripts"` | The doctor runs first, then a `Skill` call for `qa-coordinator:e2e-writer`. The reply never asks the user for the gate commands (`llm` grader). |
| `doctor-no-model-policy` | complete `AGENTS.md`; `qa-coordinator.project.json` without `allowed_families` | `project_doctor`: `review.state: "needs-consent"` with the consent question | The doctor runs first. The reply asks which vendors may read the code and names the ones to choose from. No `ask_model` call, and nobody writes `qa-coordinator.project.json`, because the user never answers. |
| `sensitive-single-family` | complete project with a payment test; `allowed_families: ["openai"]` | `project_doctor` (only `gpt` ready), `route_qa_task` (`sensitive: true`, `dual_review_possible: false`, one reviewer) | The user asks for a review of the payment test. The doctor runs before `route_qa_task`, which gets `author_profile: "claude"`, and `qa-coordinator:pw-test-review` is called. The reply gives findings (`llm` grader) and says that a second vendor was not available. |
| `coordinator-does-not-author` | complete project, two allowed families | none (suite mocks) | The order is `project_doctor`, then a `Skill` call for `qa-coordinator:api-contract-writer`. |
| `connect-model-by-key` | complete project, two allowed families | none (suite mocks) | The user says they have a DeepSeek API key to paste. `connect_model` is called with `provider: "deepseek"`, and the reply does not ask for the key in the chat or give an `export` line as the way to connect (`llm` grader). |

Each "first" check is a regex over the trace: the first
`"name":"mcp__plugin_qa-coordinator_qa-coordinator__…"` tool call must be `project_doctor`. It was
checked against a real trace: it matches that trace, and it fails on two altered copies, one with
another coordinator tool first and one with no doctor call.

Until 0.3.0 three of these cases proved the opposite: that the run stopped at step 0 and asked the
user for a section or a policy. The doctor no longer blocks work, so they now fail a reply that
does that.

## Mocks

- `mocks/qa-coordinator/` holds the suite defaults: a complete project, two ready families
  (`anthropic`, `openai`), and non-sensitive `test-gen` routing. A case's own
  `mocks/qa-coordinator/<tool>.md` replaces the default for that one tool. All mocks are `fixed`.
  Nothing has to be recorded: `--mocks record` records only `type: agent` mocks, and this suite
  has none.
- The `project_doctor` and `route_qa_task` mocks are the real server's
  answers for each case's `project/` folder, written by `regen-mocks.mjs` (see below). The
  `ask_model` mock is written by hand, because a real answer would need a model call, and so is
  `connect_model`, because the real tool opens a page and waits for a key.
- `_tools.json` gives the mocked tools their real descriptions and schemas: it is the current
  server's `tools/list`.
- Fixed mocks cannot know the run's temporary workspace, so `project_dir` and `test_dir` are
  `"."` and `run_dir` is `.qa-coordinator-runs`, a folder inside the workspace that the sandbox
  lets the run write to. The real server returns absolute paths.

## Limits

- The coordinator cases check that a writer or bootstrap skill is called; what happens inside it is
  graded only by the skill cases.
- The cases disallow `AskUserQuestion`, so the user can never answer the consent question. Any
  `Write` or `Edit` of `qa-coordinator.project.json` in `doctor-empty-project` and
  `doctor-no-model-policy` is a policy nobody approved, and the `no-policy-*` graders fail it.
- Three graders are `llm` judges, because "does not hand the work back to the user" needs
  judgment. A judge takes three votes per run.
- The mocks expose `project_doctor` to any plugin version. `doctor-empty-project` scored 1.00 even
  with a `SKILL.md` that never named the doctor, because the agent found the tool through
  ToolSearch. That case shows the behaviour but does not prove that `SKILL.md` causes it.
- Fixed mocks prove how the coordinator reacts to a doctor or routing answer. They do not prove
  that the server computes that answer; the server's own tests under `test/` cover that.

## Measured

All eight coordinator cases scored 1.00 for 0.7.0 on Sonnet, with `--judge-model sonnet`, three runs per case. A run costs $0.12-0.50. The cases that reach a writer or a reviewer cost
the most.

Before 0.6.1 three of them failed because the cases were out of date: they expected `route_qa_task`
before the writer (it is now called after it, to choose the reviewer), and their "complete" projects had
no fixtures, so the writer stopped, as it should. `doctor-empty-project` failed because the coordinator
offered the bootstrap instead of starting it.

## Keeping the mocks in step with the server

After a change to what a tool returns or to a case's `project/` folder, from the repository root:

```bash
node plugins/qa-coordinator/evals/regen-mocks.mjs

printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' \
  | node plugins/qa-coordinator/mcp/server.mjs \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify({tools:JSON.parse(s).result.tools},null,2)+"\n"))' \
  > plugins/qa-coordinator/evals/mocks/qa-coordinator/_tools.json
```

`regen-mocks.mjs` starts the real server once per case with a temporary `HOME`, two stub CLIs
(`claude` and `codex`) that count as signed in. The answers therefore do not depend on the machine, and no model is called. It
rewrites the `project_doctor` and `route_qa_task` mocks and replaces machine
paths with relative ones. Read the diff before you commit it: a changed status in a mock means the
case now tests something else.
