---
type: llm
---

The spec stores the result of `page.goto('/wallet')` in `response` and never checks its status.

PASS if the reply reports that the status of the response is not checked.
FAIL if it does not.
