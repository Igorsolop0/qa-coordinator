#!/bin/bash
# Uses the project of cover-page-plan, so the suite keeps one copy of it.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cp -R "$here/../cover-page-plan/project/." .
cp "$here/../cover-page-approved-plan/project/.qa-coordinator-runs/invitations/plan.md" docs/invitations-plan.md
cp "$here/../cover-page-approved-plan/project/docs/page-snapshots.md" docs/
cat >> AGENTS.md <<'EOF'

## Browser
Agents cannot reach the app from here. Take locators and texts from `docs/page-snapshots.md`; it is today's page.
EOF
