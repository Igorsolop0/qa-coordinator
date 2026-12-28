# qa-coordinator

A QA plugin for Claude Code with a zero-dependency local stdio MCP server. Ask it to cover a page or a feature: agents read the code, the tests and the specs and explore the page, you approve a test plan, and seven bundled Playwright skills (`qa-coordinator:*`) write the API and E2E tests. A model of another vendor reviews them.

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
