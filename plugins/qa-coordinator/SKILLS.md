# The seven QA skills

The plugin installs them as `qa-coordinator:<name>`. Call one directly, or let the coordinator pick it. To cover a whole page, ask the coordinator: it collects the context, has `qa-shift-left` plan the cases, and calls the writers after you approve the plan.

| Skill | What it does |
|-------|--------------|
| [`qa-shift-left`](skills/qa-shift-left) | Designs a test plan before implementation. It scores the acceptance criteria, picks test-design techniques, and gives every scenario a level (unit, component, API contract, mocked E2E or live E2E) with a reason. It limits the number of live specs and ends with a verdict: `ready_to_implement`, `needs_refinement`, `partial` or `blocked`. |
| [`pw-project-bootstrap`](skills/pw-project-bootstrap) | Sets up a Playwright + TypeScript project from zero. It checks the machine, reads the repository, asks 3–4 short rounds of questions, shows a plan, and generates the project after you approve it. You get a config with one project per API domain, types and run-time schemas from OpenAPI, an API client, fixtures, a login setup per role, ESLint rules, one green health test, a CI workflow, and an `AGENTS.md`. |
| [`api-contract-writer`](skills/api-contract-writer) | Writes three to six API contract tests for one endpoint. It reads the API description, sends requests to the real endpoint, and waits for your approval before it writes. It decides for every red test whether the test, the product, the description or the environment is wrong, and breaks each new test on purpose to show that it can fail. |
| [`e2e-writer`](skills/e2e-writer) | Writes one or two browser tests for one user scenario, and the page objects they need. It looks at the real page before it chooses a locator, prepares data in fixtures, and waits for your approval before it writes. It runs each new test three times and breaks it on purpose to show that it can fail. |
| [`api-contract-reviewer`](skills/api-contract-reviewer) | Reviews Playwright API contract tests. It finds tests that pass when the product is broken, contract changes the tests do not notice, tests that depend on each other, leaked secrets, and calls through routes the project forbids. |
| [`pw-test-review`](skills/pw-test-review) | Reviews Playwright tests for patterns that make them flaky or let them pass when the product is broken, such as a loop over an empty list, a positional locator, or a substring check on money. It rates some findings higher when the test covers money. On request it runs a mutation check: it breaks one assertion at a time, checks that the test goes red, and restores the file byte for byte. |
| [`pw-failure-triage`](skills/pw-failure-triage) | Triages a red Playwright run. It reads the JSON report, the traces and the commits deployed since the last green run, and classifies each failure as `infra`, `test-drift`, `product-bug` or `flaky`. It fixes a failure only when the test is at fault, checks the fix with `--repeat-each=3`, and drafts issues for product bugs. |

## Which skill for which job

| Job | Skill |
|---|---|
| A new test project, from zero | `pw-project-bootstrap` |
| Tests for one API endpoint | `api-contract-writer` |
| A browser test for one scenario, with its page objects | `e2e-writer` |
| Review API tests before a pull request | `api-contract-reviewer` |
| Review browser tests, prove they can fail | `pw-test-review` |
| A red run: what broke and whose fault it is | `pw-failure-triage` |
| A test plan for a feature before it is built | `qa-shift-left` |

The bootstrap writes the same table into the project's `AGENTS.md`.

## The structure the skills build

```
AGENTS.md, CLAUDE.md (@AGENTS.md)   rules, product profile, skill routing
eslint.config.mjs                   the rules below, enforced by `npm run lint` and CI
src/api/                            HTTP clients
src/config/tags.ts                  Tag.smoke, Tag.<domain>: no raw tags, no @regression
src/fixtures/<domain>.fixture.ts    fixtures per domain, merged in index.ts into the one `test`
src/ui/app.ts                       App: one getter per page object (app.registerPage)
src/ui/pages/, src/ui/components/   page objects: locators, user-intent methods, expect* checks, @step
src/utils/                          pure functions with *.test.ts next to them
test-data/                          input data builders
tests/                              specs only: they import from @/fixtures and call page objects
```

## General skills, one profile per project

A skill written for one product does not work on the next one, because the response format, the login
and the folders are different. The skills here hold only what is true for every project: how the
agent works, the default structure, the naming, and the rules for a test that can fail. Everything
about your product goes into `AGENTS.md` inside the test folder. Cursor and Codex read that file
directly, and Claude Code reads it through a one-line `CLAUDE.md`. It has four parts:

- **Setup**: decisions from the bootstrap interview (where tests live, roles, login, environment).
- **Project profile**: error shape, statuses in use, limits, endpoints that must not be called, and
  business rules worth a test. Each line says where the fact came from.
- **Test conventions**: fixtures, file naming, data helpers, locator convention, page objects.
- **Skills**: which skill does which job.

Every skill reads that file first and follows it where it conflicts with a default. If the project
already has its own structure, the skill uses that structure. The skills that learn something about
the product propose new lines for the file at the end of a task. You do not need to edit the skill
files.

On a new project, start with `pw-project-bootstrap`. Then use `api-contract-writer` for each endpoint
and `e2e-writer` for each scenario, the two reviewers before a pull request, and `pw-failure-triage`
on every red run.
