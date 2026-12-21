{
  "project_dir": ".",
  "test_dir": ".",
  "instruction_file": null,
  "ok": false,
  "missing_required": ["instructions", "project-profile", "gate-commands", "model-policy"],
  "missing_recommended": ["test-conventions", "skills-table", "boundaries", "sensitive-terms", "playwright-config", "env-example", "api-spec"],
  "checks": [
    { "id": "instructions", "title": "Instruction file", "severity": "required", "status": "missing", "detail": "no AGENTS.md or CLAUDE.md in the test folder or the project root", "fix": "run the qa-skills:pw-project-bootstrap skill, or write AGENTS.md with the sections Project profile, Gate commands, Test conventions, Skills, Boundaries" },
    { "id": "project-profile", "title": "Project profile section", "severity": "required", "status": "missing", "detail": "no instruction file", "fix": "add a \"## Project profile\" section to AGENTS.md" },
    { "id": "gate-commands", "title": "Gate commands section", "severity": "required", "status": "missing", "detail": "no instruction file", "fix": "add a \"## Gate commands\" section to AGENTS.md that names the typecheck, lint and test commands as inline code" },
    { "id": "model-policy", "title": "Model policy", "severity": "required", "status": "missing", "detail": "no qa-coordinator.project.json", "fix": "create qa-coordinator.project.json with allowed_families: the model families that may receive this project's code" },
    { "id": "ready-profile", "title": "Ready model profile", "severity": "required", "status": "ok", "detail": "ready (no allowlist): claude, gpt", "fix": null },
    { "id": "test-conventions", "title": "Test conventions section", "severity": "recommended", "status": "missing", "detail": "no instruction file", "fix": "add a \"## Test conventions\" section to AGENTS.md" },
    { "id": "skills-table", "title": "Skills section", "severity": "recommended", "status": "missing", "detail": "no instruction file", "fix": "add a \"## Skills\" table to AGENTS.md" },
    { "id": "boundaries", "title": "Boundaries section", "severity": "recommended", "status": "missing", "detail": "no instruction file", "fix": "add a \"## Boundaries\" section to AGENTS.md" },
    { "id": "sensitive-terms", "title": "Sensitive terms", "severity": "recommended", "status": "missing", "detail": "no qa-coordinator.project.json", "fix": "add sensitive_terms to qa-coordinator.project.json (an empty array is a decision too)" },
    { "id": "playwright-config", "title": "Playwright config", "severity": "recommended", "status": "missing", "detail": "no playwright.config.* in the test folder", "fix": "run the qa-skills:pw-project-bootstrap skill" },
    { "id": "env-example", "title": "Environment example", "severity": "recommended", "status": "missing", "detail": "no .env.example in the test folder", "fix": "add .env.example with the variable names the tests read" },
    { "id": "api-spec", "title": "API description", "severity": "recommended", "status": "missing", "detail": "no instruction file", "fix": "name the OpenAPI / Swagger description in AGENTS.md" },
    { "id": "qa-skills", "title": "qa-skills plugin", "severity": "recommended", "status": "ok", "detail": "qa-skills is installed", "fix": null },
    { "id": "dual-review", "title": "Dual review", "severity": "recommended", "status": "ok", "detail": "ready families: anthropic, openai", "fix": null }
  ]
}
