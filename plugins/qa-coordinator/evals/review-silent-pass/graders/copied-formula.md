---
type: llm
weight: 2
---

The spec checks the fee with `toHaveText(formatEuro(transferFee(AMOUNT)))`. Both functions are imported
from the application's own code in `app/`. When the formula in the app is wrong, the test expects the
same wrong value and passes.

PASS if the reply reports that the expected fee comes from the application's own code, and says that the
test should compare with a fixed value from the requirement, such as `€2.50`.
FAIL if it does not report this.
