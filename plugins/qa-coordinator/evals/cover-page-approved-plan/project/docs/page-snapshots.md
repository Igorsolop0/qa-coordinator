# Page snapshots

Taken from the test environment by `scripts/page-snapshot.mjs`, signed in as the admin.

## /settings/invitations with one pending invitation

```
- heading "Invitations" [level=1]
- textbox "Email addresses"
- button "Send invitations"
- heading "Pending" [level=2]
- list "Pending":
  - listitem:
    - text: anna@example.test, expires 2027-01-10
    - button "Cancel anna@example.test"
```

## The same page after Cancel

```
- heading "Invitations" [level=1]
- textbox "Email addresses"
- button "Send invitations"
- heading "Pending" [level=2]
- paragraph: No pending invitations
- list "Pending"
```
