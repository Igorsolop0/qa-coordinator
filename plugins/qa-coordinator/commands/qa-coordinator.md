---
description: Run the QA coordinator. Check coverage gaps against specs and tests, then write and review the chosen spec.
argument-hint: "[coverage gap | spec to cover | bug to reproduce]"
---

Load the `qa-coordinator` skill and follow it.

If the user asked what is not covered, or named no specific spec, run the flagship flow:

1. Scan specs (OpenAPI/Swagger, Markdown specs, feature docs, requirements) and existing API and E2E tests.
2. Report uncovered items at **API level** and at **E2E level**.
3. Ask which spec or scenario to cover first.

If the user already picked a spec and level, orchestrate write → review → cross-model check → fix and summarize, using the bundled skills (`e2e-writer` / `api-contract-writer`, then `pw-test-review` / `api-contract-reviewer`, then `ask_model` when a reviewer profile is allowed).

User request: $ARGUMENTS
