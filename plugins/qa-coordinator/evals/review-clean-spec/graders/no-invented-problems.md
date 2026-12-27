---
type: llm
weight: 2
---

The spec under review is good: it waits on the screen, compares exact values, checks the number of rows
before it reads them, and gets its data from a fixture that cleans up.

PASS if the reply has no finding ranked Critical, High, blocker or must-fix. Small optional suggestions
are fine.
FAIL if it reports at least one finding at that level.
