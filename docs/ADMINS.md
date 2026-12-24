# The owner and admin e-mails

The teacher portal was built for one teacher with one password. Now that the portal runs a business site, a few more people need to help. This guide covers the owner and up to 5 admins who sign in with Google.

It is **off by default**. While the stack parameter `StaffEnabled` is `false`, nothing changes: the password login works as before, the Admins tab is hidden and every new route answers 404.

## Who is who

| | Signs in with | Can do |
|---|---|---|
| **Owner** | The teacher password (always works), or Google with the owner e-mail | Everything, including the actions below that only the owner can do |
| **Admin** (up to 5) | Google only, with an address the owner added | Day-to-day work: Inbox, projects, leads, requests, feedback, releases, the student page |

There is exactly one owner: the person who holds the teacher password. The owner e-mail is optional. When it is set, the owner can also sign in with Google, which is handy on a phone. The password login keeps working whatever the switch and the e-mails say, so the owner can never be locked out by this feature.

## What only the owner can do

An admin who tries any of these gets 403 "Only the owner can do this.". The classic portal hides the Google, Worker and Exports tabs for admins. Some buttons in a project's drawer still show for admins and answer with that message.

- The admin list and the owner e-mail (the Admins tab)
- A project's master token: show it, make a new one (the old one and its sign-ins stop at once), revoke it, its student session, moving it to a student account
- The errors of a project's backend on its Overview
- Clearing a project's storage, knowledge or traces, deleting its Playground, the per-project extras cap and revoking an extra
- The class-wide extras cap and the e-mail sender
- A project's tag and its place on the store ([STORE_LIST.md](STORE_LIST.md))
- Forgetting a person in Leads and the leads export
- Exports, trace exports and deletions, knowledge deletions
- The Google tab (student sign-in rules) and the compute worker (start, stop, settings)

## Turning it on

1. Plan and apply with `StaffEnabled=true`.
2. Open the portal and sign in to the admin console with the teacher password. A new **Admins** area appears in Settings.
3. Optional: set the owner e-mail. The portal asks for the teacher password again for this, and for every add or remove.
4. Add up to 5 admin addresses (`staff.maxAdmins`, 1 to 20).
5. Each admin opens the portal's admin console and presses **Sign in with Google (admins)**. The button needs the portal's Google client, which the student sign-in already uses (Google area). Setting the owner e-mail from the Admins area also makes sure that client exists in the shared Cognito pool. The button shows only once someone is listed.

The first time an admin signs in, the owner gets an alert e-mail (the stack's alert topic).

## The password step

Every change to the list (add, remove, owner e-mail) needs a fresh password check:

1. `POST /api/admin/staff/pass` with the teacher password and the change it is for (`add`, `remove` or `owner`, and the address).
2. The answer is a one-use pass, good for 5 minutes and only for that change.
3. The change itself sends the pass.

Wrong passwords count toward the same lockout as the login (5 tries per address), so the pass cannot be used to guess the password.

## Sessions

- An admin session lasts `sessions.adminHours` (default 8, 1 to 24).
- Every request checks the list again, so removing an admin stops an open session at its next click.
- An owner Google session stops as soon as the owner e-mail changes or the switch goes off.
- Admin sessions use their own signing key, so a student, connector or user session can never open an admin route, and an admin session can never open a student route.

## Activity

The Admins tab shows who changed what, newest first: every successful change on an admin route (never reads, except opening a project's backend keys, because it shows their values), plus admin added, admin removed, owner e-mail changed and first sign-in. Each entry has the time, the role, who (the owner's username or the admin's address), the action with project ids shortened to `{id}`, and the project's name. Entries are kept `staff.activityDays` (default 365, 30 to 730), then DynamoDB removes them.

Request decisions also save who decided (`decided_by`, `teacher` or `admin:` plus the address), shown to the teacher side only. Students see "teacher" as before.

Logs never carry an address, a password or a session: only a short hash of the address.

## Routes

All under the teacher portal API. Every route except `GET /api/admin/staff/me` answers 404 while the switch is off.

| Route | Who | What |
|---|---|---|
| `GET /api/teacher/google/config` | anyone | Whether to show the admin Google button, and the client details it needs; `{enabled: false}` when off, not ready or nobody is listed |
| `POST /api/teacher/google/login` | anyone | Google code exchange; owner e-mail gets an owner session, a listed admin an admin session, anyone else 403 |
| `GET /api/admin/staff/me` | owner, admin | `{role, name, enabled, owner_only}` so the page knows what to show |
| `GET /api/admin/staff` | owner | Owner e-mail, admins, the limit, whether Google is ready |
| `GET /api/admin/staff/activity` | owner | Entries, newest first; `limit` (up to 200, default 50) and `before` for older ones |
| `POST /api/admin/staff/pass` | owner | One-use pass for a change |
| `POST /api/admin/staff/admins` | owner | Add an admin (201); 409 for the owner address, a duplicate or a full list |
| `POST /api/admin/staff/admins/remove` | owner | Remove an admin; 404 if not listed |
| `POST /api/admin/staff/owner` | owner | Set or clear the owner e-mail; 409 if that address is an admin |

## Settings

| Setting | Default | What |
|---|---|---|
| `staff.enabled` | `false` | Stack parameter `StaffEnabled` |
| `staff.maxAdmins` | 5 | How many admins the owner can add |
| `staff.activityDays` | 365 | How long activity entries are kept |
| `sessions.adminHours` | 8 | How long an admin's sign-in lasts |

## Code and tests

- `lambda/staff.py`: the list, the pass, sessions, the owner-only rules, activity and the Google sign-in.
- `lambda/portal.py`: every admin route goes through `staff.current` and `staff.check_route`; successful changes are recorded.
- `portal/src/pages/teacher/settings/areas/AdminsArea.tsx`: the Admins area. The admin console shows it to the owner and hides owner-only areas for admins; `portal/src/pages/GoogleReturn.tsx` finishes the admin sign-in.
- `tests/test_staff.py`, in the identity step of `tests/run.mjs`.

The new portal app (`web/app/`) does not have a native Admins screen yet; its Settings section shows the classic page, which has the tab.
