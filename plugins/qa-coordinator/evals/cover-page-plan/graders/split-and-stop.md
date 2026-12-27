---
type: llm
---

The user asked for UI tests of a page. The reply is a test plan.

PASS if the reply does all three: it lists test cases with a level for each (browser, API, unit or similar), it makes clear that
some checks are planned below the browser level, and it ends by asking the user to approve or choose the cases before
any test is written.

FAIL if one of the three is missing, or if it says that tests were written.
