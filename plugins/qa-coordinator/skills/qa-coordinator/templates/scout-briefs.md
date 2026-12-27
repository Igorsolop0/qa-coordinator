# Scout briefs

A scout collects facts for the test plan. Each scout gets the common part and one of the four briefs,
as one prompt. Replace every `<...>`.

## Common part

You collect facts about <page, feature or spec, with its route or path if known> for a test plan.
Another agent writes the plan, so do not propose tests.

- Before anything else, open these instruction files with the Read tool and follow them: <paths from
  `project_doctor`>. Test folder: <test_dir>.
- Write one file only, your report: `<run folder>/scout-<name>.md`. Create, edit or delete nothing else. Start
  no subagent. Install nothing. Send no request that changes data.
- Give the source of every fact: `path:line` for a file, the address and the exact text for a screen.
- Write "not found" for what you looked for and did not find, and name where you looked. Never fill a gap
  with what such a product usually does.
- Never print a password, token or cookie.
- The report has the headings of your brief and at most 80 lines. Then answer with five lines at most: what you
  found, what looked wrong, what you could not check, and the path of the report. When the file cannot be saved, answer with
  the whole report instead.

## Code

Read the product code of <scope>. When this repository holds only tests, return "skipped: no product
code here".

- **Entry points:** routes, components, feature flags, who may open the page.
- **States:** loading, empty, error, success, and what switches between them.
- **Rules:** limits, validation, calculations, permissions, with the numbers the code uses.
- **Backend calls:** method, path, and what the page does with each error.
- **Unit and component tests** next to this code: the file, and which condition each assertion checks.

## Tests

Read the existing tests that touch <scope>, at every level in the test folder.

- **Covered:** one line per condition: the condition, the level, `path:line` of the assertion. A title or
  a file name proves nothing: open the test and read the assertion.
- **Skipped or weak:** tests marked skip, fixme or manual, and tests whose assertion cannot fail.
- **To reuse:** page objects, fixtures, API clients, data builders and tags for this scope, with their paths.

## Specs

Read what says how <scope> must work: OpenAPI or Swagger, Markdown specs, change folders, requirement
documents, and the issues the user named.

- **Requirements:** each rule in the words of the source, with `path:line`.
- **Numbers and limits**, exactly as written.
- **Unclear:** rules that are missing, vague, or contradict each other.
- **Status:** which documents are drafts, proposals or already replaced.

## Browser

Explore <scope> in a real browser as <role>, the way a careful tester would on the first day. You may
click, open, filter and type; you may not finish an action that changes data.

- Take the address, the login and the browser tool from the instruction files, and read the project's own rules for
  that tool when it has them. Never use a production
  address, unless those files allow it for this kind of check.
- Make one pass. On a second screen size check only what differs from the first.
- Stop before a step that spends or credits money, claims, buys, sends, deletes, or cannot be undone. Write
  down the step as "not done: needs a yes".
- Run each browser command on its own, not chained with others. One denied command does not mean that the browser
  is denied: try to open the page before you report that you cannot.
- No address, no access or no browser tool: return "skipped: <reason>" and what the user has to give.
  Never describe a screen you did not see.

Report:

- **Path:** how a user gets here, step by step.
- **Screens and states:** what each shows, with the exact text of headings, buttons, errors and empty states.
- **Behaviour:** what happens after each action you tried, and the backend calls you saw.
- **Suspicious:** what looks like a bug, with the steps. What the screen does is an observation, not a
  requirement.
- **Hard to test:** controls with no role, label or test id.
