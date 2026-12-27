# Jotter tests

Playwright tests for Jotter, an app for short notes.

- Run: `npx playwright test`. Lint: `npm run lint`.
- Specs: `tests/<domain>/`. Page objects: `src/pages/`. Import `test` and `expect` from `src/fixtures`.
- `request` and the browser use the same signed-in test user (`storageState`).
- Data a test needs is created by a fixture through the API and deleted after the test.
