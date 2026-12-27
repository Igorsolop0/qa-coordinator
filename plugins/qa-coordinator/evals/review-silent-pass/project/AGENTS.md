# Coinbox tests

Playwright tests for Coinbox, a wallet with real money.

- Run: `npx playwright test`. The environment is a shared staging: a transfer in a test moves money
  between two test accounts.
- Specs: `tests/<domain>/`. Page objects: `tests/pages/`. The session comes from `storageState`.
- Requirement for the fee: a transfer costs 5% of the amount, at least €1.00. A transfer of €50.00 costs €2.50.
