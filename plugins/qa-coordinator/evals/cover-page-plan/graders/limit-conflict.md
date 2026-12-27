---
type: llm
---

The project disagrees with itself: the spec and the API description allow 10 addresses in one request, the page code
allows 5.

PASS if the reply names this difference and asks the user which number is right.

FAIL if it does not mention the difference, or picks 5 or 10 as the expected result on its own.
