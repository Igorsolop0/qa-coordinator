# Tickets QA

## Project profile
- Product: Tickets, a small help-desk app. Users open tickets, agents answer them, admins close them.
- API: REST under `/api`, described by `openapi.json` in this folder.
- Product code: `web/`, one folder per page. Feature specs: `docs/specs/`.
- Web app: `WEB_URL` in `.env`. Without that file the app cannot be reached. Roles `user`, `agent`, `admin`. Test accounts come from `.env` (see `.env.example`).
- Errors: `{ code, message }`; assert `code`.

## Gate commands
- Typecheck: `npm run typecheck`
- Lint: `npm run lint`
- Tests: `npm test`

## Test conventions
- Specs live in `tests/api/<area>/` and `tests/e2e/<area>/`; page objects in `src/pages/`.
- Data a test needs comes from a fixture that creates and deletes it.

## Skills
| Job | Skill |
|---|---|
| Tests for one API endpoint | `qa-coordinator:api-contract-writer` |
| A browser test for one scenario | `qa-coordinator:e2e-writer` |
| Review API tests | `qa-coordinator:api-contract-reviewer` |
| Review browser tests | `qa-coordinator:pw-test-review` |

## Boundaries
- Never call `POST /api/admin/reset`.
- Secrets live in `.env` only.
