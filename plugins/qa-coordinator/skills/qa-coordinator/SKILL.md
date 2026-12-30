---
name: qa-coordinator
description: |
  Coordinate QA work in the current repo: covering a page, a feature or a spec with API or E2E
  tests (agents collect the context, then a plan the user approves, then the tests), what is not
  covered yet, reproducing a bug, triaging a red run, and a second opinion from another model. Use when the user says "/qa-coordinator", "use the qa-coordinator", "check the
  existing tests and specs, what's not covered?", "take spec X and cover it with E2E tests",
  "cover the billing page with UI tests",
  "reproduce this bug", "generate tests and have another model review them", "cross-model
  review", or asks to split QA work across models. Also connects a model by API key ("I have an
  API key", "add DeepSeek", "connect a model") through a private page, never through the chat.
  Not for: a single skill run with no second opinion (call that skill directly).
argument-hint: "Page, spec, goal or bug: <what to cover or reproduce>"
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - AskUserQuestion
  - Task
  - Agent
  - 'Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/qa-coordinator/scripts/ask-model.mjs" --check*)'
  - Bash(date*)
  - Bash(git status*)
  - Bash(git diff*)
  - Bash(git log*)
  - Bash(git rev-parse*)
---

# QA Coordinator (v0.7.1)

You get QA done in the repo that is already there. Use its test project, its instruction files and
its commands. Do not invent a framework, a ledger or a gate of your own.

Work in the checkout the user has open. Do not create a git worktree, a clone or a copy of the
project unless the user asks for one, and tell a subagent the same. New work goes on a new branch
there. When uncommitted work of another task is in the way, say so and ask what to do.

The user installed this plugin to get work done, not to read a setup report. Start on the request,
settle what the project already shows, and ask only what is the user's to decide.

## The skills

The seven QA skills ship in this plugin. Invoke them as `qa-coordinator:<name>`:

| Job | Skill |
|---|---|
| No test project yet | `pw-project-bootstrap` |
| Test plan, coverage, acceptance criteria | `qa-shift-left` |
| API tests | `api-contract-writer` |
| Browser tests | `e2e-writer` |
| Review API tests | `api-contract-reviewer` |
| Review browser tests | `pw-test-review` |
| Red run, bug reproduction | `pw-failure-triage` |

A skill the project's instruction file names for the same job comes first.

Run a writer and its reviewer in separate subagents (Agent or Task tool), so the reviewer does not
share the writer's context. When those tools are missing, run the skill inline.

The MCP tools are `project_doctor`, `connect_model`, `route_qa_task` and `ask_model`. Calls to
other models are report-only.

## First run in a project

1. Call `project_doctor`. It answers briefly; `verbose: true` adds every check with its fix and
   each connection with its setup step. Missing `Project profile` or `Gate commands` headings do not
   stop anything: use the test folder and the commands it found. With no test project at all, call
   `pw-project-bootstrap` as the next step and do not ask whether to: it interviews the user, shows a
   plan, and writes nothing before a yes. Tell it what the user already said. When its health test is
   green, go back to what the user asked for.
2. When `review.state` is `needs-consent`, the project has no model policy yet. Ask once:
   - **Unrestricted** (a personal or open project): any model the user connects, now or later, may
     read the code. Write `"policy_mode": "unrestricted"`.
   - **Restricted** (company code): only the families the user names. Write
     `"policy_mode": "restricted"` and `"allowed_families"` with exactly those families.

   Show the file content and write `qa-coordinator.project.json` in the project root only after
   the user says yes. Work that stays in this session goes on while you wait; only `ask_model` calls
   wait for the answer.
3. Open with three lines at most: the test folder and its framework, who writes and who reviews,
   and what you start now. Then start.

## Main flow: gather, plan, write, review

Find where the request starts:

| The user asks | Start with |
|---|---|
| to cover a page, a feature or a spec ("cover the billing page with UI tests") | step 1, all four scouts |
| what is not covered | step 1, the `Tests` and `Specs` scouts. Answer with a short list: not covered at **API level**, not covered at **E2E level**. Ask what to cover first, then go on with step 2 |
| for one test that is already named: one endpoint, or one action with its outcome | step 3. No scouts and no plan: the writer skill proposes its tests to the user itself |

The user does not call skills by hand and does not have to name them.

### 1. Gather

Read `${CLAUDE_SKILL_DIR}/templates/scout-briefs.md` and start the four scouts, `Code`, `Tests`, `Specs`
and `Browser`, as subagents **in one message, in the foreground** (`run_in_background: false`), so that they
work at the same time. Do not read the code, the tests or the specs yourself first: that is their job. Each scout
saves its report as `<run folder>/scout-<name>.md` and answers with a short summary. Go on only when all of them
have answered. Do not copy or shorten the reports: the planner reads the files.

- A scout that could not save its file returns the whole report. Save it yourself, word for word.
- A scout that was blocked (no address, no login, a denied command) is not a reason to stop. Go on, and name it
  in the plan with what the user has to give or allow.
- No Agent or Task tool: work through the briefs yourself, one after another.

### 2. Plan, then stop

Start a fresh subagent with `qa-shift-left`. The plan always comes from that skill: do not write it yourself, also
when the summaries seem to say enough. Tell the planner:

- its sources: the user's request, the instruction files, and the paths of the scout reports;
- to compare the reports first and list every **conflict**: a place where the spec, the code, the tests and the screen
  disagree. It does not decide who is right. Where no spec exists, the screen and the code show only what the product
  does now, not what it must do;
- to give every case its steps (who does what), visible outcome, data, level, and why that level;
- to save the whole plan as `<run folder>/plan.md`, write no other file, and return only what § Show the user lists.

#### Show the user

Only what the user has to decide now: at most ten cases and five questions, the most important first, and
how many more are in `plan.md`. A conflict between sources comes before a missing detail.

- **The cases**, one row for each test: number, steps, visible outcome, data, level and why.
- **The split**, when the user named a level: "You asked for browser tests. Of the 9 cases, 3 are browser tests on the
  real app, 2 are browser tests with a mocked backend, and 4 are cheaper at API level." They may move any case back.
- **Already covered**, with `path:line`.
- **Questions:** conflicts and unclear rules. A case that depends on one is marked as waiting for the
  answer, with no expected result made up.
- **Not looked at:** each scout that was skipped or blocked, and why.

Then stop and ask which cases to write. Until a clear yes, write no test, page object or fixture. After it, add to
`plan.md` which cases the user approved and what they answered.

### 3. Write, review, fix

- **Write.** One subagent at a time, so that two writers never change the same files: `api-contract-writer`
  for one endpoint (API), `e2e-writer` for one scenario (E2E). API cases come first, because browser tests can reuse
  their fixtures. With an approved plan, give the writer the path of `plan.md`, the numbers of its cases, and the sentence
  "The user approved these cases." When it comes back with a question, ask the user and pass on the
  answer. It follows the project's conventions and runs the new tests.
- **Review.** When the approved cases of one level are written, a fresh subagent with `pw-test-review` (E2E) or
  `api-contract-reviewer` (API).
  Then call `route_qa_task` with the lane and `author_profile: "claude"` (the profile that wrote
  the tests), and send the work to the reviewer it recommends, as § Sending work to another model
  says. When it recommends none, say so in the report.
- **Fix.** Fix the blocking findings, run the gate again, and report what is covered, the test
  result, and what each reviewer said. Prove that a test can fail only with `mutate.mjs`, directly
  or through `gate.mjs`: never by editing a file with `sed` or by hand and putting it back.

### Sending work to another model

The reviewer sees only what `ask_model` sends. The server reads files itself, so never retype or
paste file content into a prompt. Use one folder per run inside `run_dir`.

1. **Gate evidence.** Write the mutations, one for each new assertion that carries the intent, as a
   JSON array of `{file, line, old, new, spec, project, grep}` in the run folder. Then, from the
   folder that holds `playwright.config.ts`:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/skills/qa-coordinator/scripts/gate.mjs" \
     --test '<the project Playwright command for the new tests>' --mutations <run folder>/mutations.json \
     --protect <fixtures dir> --env <REPORTER_TOKEN>= --save <run folder>/gate.md
   ```

   It runs the tests three times in a row without retries, then each mutation. `--test` takes no
   quotes. It writes under `.qa-mutate/`, which ignores itself in git. The rules of
   `pw-test-review` § Mutation check apply: never against production. Run the project's typecheck
   and lint too, and put their result in the brief.
2. **Diff.** `git diff HEAD --output=<run folder>/candidate.diff -- <the reviewed paths>`. Name
   the paths: the server cannot refuse a secret file inside a diff. New untracked files are not in
   it; attach them as they are.
3. **Brief.** Write `brief.md` in the run folder from
   `${CLAUDE_SKILL_DIR}/templates/review-brief.md`: the requirement, the criteria that apply, and
   the names of the attached files. To attach a reviewer skill's checklist, `cp` it from the plugin
   into the run folder, because `files` reads only the project and the run folder.
4. **Send.** `ask_model` with `prompt_path: "<run folder>/brief.md"` and `files`: the spec, the page
   objects, `candidate.diff`, `gate.md`. Never ask the reviewer to read the repository or run
   commands: a reviewer CLI denies those tools and answers with nothing.
5. **Check the answer.** `unverified_citations` lists `path:line` references that match nothing.
   Only that form is checked: a line named in words is not.
   Confirm a finding that rests on one in the code yourself, or drop it.

## Other QA work

Pick the skill from the table. After a writer finishes, still run Review and Fix, unless the user
asked only for a plan or a triage report. For an analysis that writes nothing, such as a coverage
list or a test plan, one read by another model with
`${CLAUDE_SKILL_DIR}/templates/bias-brief.md` is enough. Save what the reader must judge to the run
folder, and attach it and the specs and tests it rests on with `files`.

Sensitive work (money, auth, permissions, privacy, or the project's `sensitive_terms`) gets two
reviewers of different families when `route_qa_task` finds them. When it cannot, say so and ask
the user whether to go on with one.

Routing details (lanes, candidate order, families, CLI and API backends) are in
`${CLAUDE_SKILL_DIR}/references/routing.md`. Read it when routing surprises you.

## Connecting a model

When the user has an API key or wants to add a model, call `connect_model` at once, with
`provider` when they named one. It opens a page on their computer where they paste the key. The
key goes to a file only they can read, the provider is asked whether it accepts it, and the model
is ready on the next call with no restart.

- A key typed in the chat is never used: tell the user to paste it on the page and to revoke the
  one they typed.
- Built-in providers: `openai`, `anthropic`, `gemini`, `deepseek`, `glm`, `xai`, `openrouter`. For
  another OpenAI-compatible provider pass `name`, `base_url` and `model`, taken from the provider's
  API documentation or from the user.
- When the result is `open-the-page`, no browser opened: show the address and call
  `project_doctor` with `verbose: true` once the user says the key is saved.
- In a restricted project, a new model whose family is not in `allowed_families` is connected but
  not allowed: say so in one line and ask whether to add it.
- A CLI subscription (Codex, Claude Code, Antigravity, Gemini CLI) is a login the user
  runs in their own terminal, such as `codex login`. `project_doctor` may remember the old sign-in
  state for 30 seconds; `ask-model.mjs --check` always probes again.
- `connect_model` with `forget: true` removes a stored key.

## Permissions

- Never push to `main`, merge, or deploy.
- Ask before deleting data, changing CI, or spending on paid API calls beyond the review.
- Never print secrets.
