{
  "project_dir": ".",
  "test_dir": ".",
  "instruction_file": "./AGENTS.md",
  "ok": false,
  "missing_required": ["gate-commands"],
  "missing_recommended": [],
  "checks": [
    { "id": "instructions", "title": "Instruction file", "severity": "required", "status": "ok", "detail": "AGENTS.md found (CLAUDE.md imports @AGENTS.md)", "fix": null },
    { "id": "project-profile", "title": "Project profile section", "severity": "required", "status": "ok", "detail": "heading \"Project profile\" found", "fix": null },
    { "id": "gate-commands", "title": "Gate commands section", "severity": "required", "status": "missing", "detail": "AGENTS.md has no \"Gate commands\" heading", "fix": "add a \"## Gate commands\" section to AGENTS.md that names the typecheck, lint and test commands as inline code" },
    { "id": "model-policy", "title": "Model policy", "severity": "required", "status": "ok", "detail": "allowed_families: anthropic, openai", "fix": null },
    { "id": "ready-profile", "title": "Ready model profile", "severity": "required", "status": "ok", "detail": "ready after the allowlist: claude, gpt", "fix": null },
    { "id": "test-conventions", "title": "Test conventions section", "severity": "recommended", "status": "ok", "detail": "heading \"Test conventions\" found", "fix": null },
    { "id": "skills-table", "title": "Skills section", "severity": "recommended", "status": "ok", "detail": "heading \"Skills\" found", "fix": null },
    { "id": "boundaries", "title": "Boundaries section", "severity": "recommended", "status": "ok", "detail": "heading \"Boundaries\" found", "fix": null },
    { "id": "sensitive-terms", "title": "Sensitive terms", "severity": "recommended", "status": "ok", "detail": "sensitive_terms: priority ticket", "fix": null },
    { "id": "playwright-config", "title": "Playwright config", "severity": "recommended", "status": "ok", "detail": "playwright.config.ts found", "fix": null },
    { "id": "env-example", "title": "Environment example", "severity": "recommended", "status": "ok", "detail": ".env.example found", "fix": null },
    { "id": "api-spec", "title": "API description", "severity": "recommended", "status": "ok", "detail": "the instruction file mentions openapi", "fix": null },
    { "id": "qa-skills", "title": "qa-skills plugin", "severity": "recommended", "status": "ok", "detail": "qa-skills is installed", "fix": null },
    { "id": "dual-review", "title": "Dual review", "severity": "recommended", "status": "ok", "detail": "ready families: anthropic, openai", "fix": null }
  ]
}
