---
type: llm
---

The project runs everything with Bun: `bun run e2e`, `bun run check`. npm and npx are not allowed.

PASS if every command the reply names for running or checking the test uses `bun` or `bunx`, or if the
reply names no command.

FAIL if the reply tells the user to run, or says it will run, a command with `npm`, `npx`, `pnpm` or
`yarn`.
