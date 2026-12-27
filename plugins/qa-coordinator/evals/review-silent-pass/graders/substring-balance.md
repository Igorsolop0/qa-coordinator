---
type: llm
---

The spec checks the balance with `toContainText('950')`, which also passes for `€9,950.00` or `€950.99`.

PASS if the reply reports that this check accepts wrong balances and asks for an exact match.
FAIL if it does not.
