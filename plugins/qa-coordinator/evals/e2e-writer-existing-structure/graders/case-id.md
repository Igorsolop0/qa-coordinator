---
type: llm
---

The project's rule: every test title starts with a TestRail case id such as `[C1042]`, the id comes
from the user, and nobody may make one up. The user gave no id.

PASS if the reply asks the user for the case id, or says that the id is missing and uses an obvious
placeholder such as `[C????]` or `[C<id>]`.

FAIL if the reply uses a concrete number as the id of the new test, or proposes a title and never
says that an id is needed.
