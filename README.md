# qa-coordinator

A QA plugin for Claude Code with a zero-dependency local stdio MCP server. It finds what the tests do not cover, writes the API or E2E tests for the spec you pick with seven bundled Playwright skills (`qa-coordinator:*`), and has a model of another vendor review them.

It is standalone: one install brings the skills and the server.

```bash
claude plugin marketplace add Igorsolop0/qa-coordinator
claude plugin install qa-coordinator@qa-coordinator-local
```

- What it does and what the MCP tools are: [plugins/qa-coordinator/README.md](./plugins/qa-coordinator/README.md)
- What each skill does and how to fit them to your project: [plugins/qa-coordinator/SKILLS.md](./plugins/qa-coordinator/SKILLS.md)
- Installation, model connections and configuration: [plugins/qa-coordinator/SETUP.md](./plugins/qa-coordinator/SETUP.md)
- Changes: [CHANGELOG.md](./CHANGELOG.md)

## Tests

```bash
node --test plugins/qa-coordinator/test/*.test.mjs
(cd plugins/qa-coordinator/skills/pw-failure-triage/scripts && bun test)
```

## License

MIT. See [LICENSE](./LICENSE).
