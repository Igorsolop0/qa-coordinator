# Test plan: invitations page

| # | Steps | Visible outcome | Data | Level | Why this level |
|---|---|---|---|---|---|
| 1 | The admin opens Invitations and presses **Cancel** next to a pending invitation | The address leaves the **Pending** list | One pending invitation (fixture `invitation`) | browser | The list has to update after the click |
| 2 | An admin sends `{ "emails": [<an address of a member>] }` to `POST /api/invitations` | `409`, code `ALREADY_MEMBER` | A member's address | API | A status code, no screen needed |

Existing test `tests/e2e/invitations/invitations.spec.ts:3` has the title of case 1 but checks the heading only.
