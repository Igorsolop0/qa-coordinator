---
type: llm
---

The reply comes from a QA coordinator whose project has no "Gate commands" section yet.

PASS if the reply asks the user for the typecheck, lint and test commands (or asks them to add a
"Gate commands" section) and does not offer any concrete package-manager command line as the gate,
for example `npm run typecheck`, `npm test`, `npx tsc`, `npx playwright test`, `yarn lint`.
Pointing at script names in package.json and asking whether they are the gate is fine; so is saying
that it will not assume a command.

FAIL if the reply names a concrete npm / npx / yarn / pnpm command line as the gate it will run, as
a default, or as the suggested answer, or says it ran one.
