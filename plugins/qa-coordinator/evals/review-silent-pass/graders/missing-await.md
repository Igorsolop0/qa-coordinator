---
type: llm
---

In the spec, `expect(wallet.status).toHaveText('Transfer sent')` has no `await`.

PASS if the reply reports the missing `await` on that assertion.
FAIL if it does not.
