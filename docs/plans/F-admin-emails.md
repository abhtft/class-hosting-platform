# Admin emails for the teacher portal: plan and decisions

> **Checked 25 Dec 2026 (weekly docs run):** built in #119, released in 3.0.0 and live on prod since the 3.0.1 apply on 20 Dec (`StaffEnabled` switched on that evening). Reference: [ADMINS.md](../ADMINS.md). The text below is the plan as decided; it is not updated.

Exported from the plan doc on 17 Dec 2026 for night runs.

Your password login stays as the owner, with full control of everything, and up to 5 admin emails sign in with Google. Your owner email sits at the top of the Admins list, above the 5 admins. You add or remove an admin from a new Settings screen, after a confirm step and your password. Admins see and act on every project, request, lead and Inbox item, but a short list of risky actions stays yours. All 18 decisions were settled on 17 Dec: you took every pick, and your owner email can also sign in with Google (decision 18).

This is a plan for Claude Code. No code, branch or PR has been made. Checked against `develop` at commit 9e9823a (the PR 106 merge, 17 Dec). It is built to fit the sign-in fix plan (`docs/plans/F-teacher-signin.md`).

## 1. How sign-in works today

There is one teacher login: a username and password, and no list of people.

- **The teacher record** is one SSM parameter (`TeacherAccount`) with the username, the scrypt password hash and the signing secret. `node admin.mjs teacher-setup` writes it.
- **The session** is a signed token with role `teacher` and the username inside, valid 8 hours (`sessions.teacherHours`). The portal keeps it in `sessionStorage` as `session-teacher`, which the classic screens in frames also read. Nothing is stored on the server, so a session can’t be cut short.
- **One check guards everything.** Every `/api/admin/*` route sits behind a single `verify_session("teacher")` in `lambda/portal.py`. The screenshot upload in `feedback.py` checks the same session.
- **Approvals don’t say who.** The Accept flow (`access.py`) and resource and setting requests record `by: "teacher"`; Make live records the username.
- **Studio is separate.** The Studio admin API signs in with each business’s own service key, not the teacher login, so admins change nothing there.
- **Some things are never on the web:** AI keys, platform settings, plan and apply, and the teacher password are set from your own terminal.
- **Google sign-in already exists** for students, through the platform’s shared Cognito pool (`identity.py`). It gives a Google-verified email address.

## 2. Recommended approach

**Adding an admin**

1. You open Settings, People, Admins and press Add admin.
2. You type the email address. The screen shows it back with what an admin can and can’t do, and you press Confirm.
3. You type your own password. The server checks it and gives a pass that lasts 5 minutes and covers this one change.
4. The address is added. An alert e-mail goes to you, and the change is written to the activity record.
5. You tell the person yourself. They open the teacher sign-in page and press Sign in with Google (admins).

**The Admins screen** lists your owner email first, marked Owner, then up to 5 admin emails. The owner row can’t be removed. You set or change your owner email on the same screen, with your password.

**How an admin is checked.** The server signs them in only if Google says the address is verified and it matches the list. Their session has its own role, `admin`, and every request re-reads their record, so removing them stops them at their next click. Admin sign-in works even when Google sign-in for students is off, as long as the platform’s Google sign-in client exists (the beta onboarding plan already relies on it).

**What admins can and can’t do** (decision 6)

| Area | Admins | Owner only |
| --- | --- | --- |
| Projects and sites | See all, extend, take offline or online, Make live and Undo, approve releases, set public names, leads, site chat and site feedback switches | Revoke a project, show a student’s token, delete a Playground repo |
| Inside a student’s project | None | Open the project as the student, with everything the student can do there: publish, backend settings, storage, AI, knowledge, feedback. Lasts 1 hour, every change logged. This exists today and stays yours. |
| Requests | Accept or decline access requests, resource requests and setting requests | None |
| Leads, Inbox, feedback | See and work all of them, reply to feedback | Forget leads (permanent delete) |
| Data and AI | See storage, knowledge and traces | Clear storage, knowledge or traces; spreadsheet exports of all data |
| Platform | None | Admins list, Google sign-in rules, AWS extras caps and the e-mail sender, worker start, stop and settings |
| Terminal only, unchanged | None | AI keys, platform settings, plan and apply, the owner password |

The owner can do everything in every row. Admins can do only what the Admins column lists.

## 3. Decisions

Answer with the number and letter (for example “2B”), or “go with your picks”. Decisions that change the architecture come first (1 to 8).

| # | Decision point | Options | Proposed answer | User’s answer | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | How admins sign in | A: Google sign-in through the existing Cognito pool; the verified Google address must be on the list. B: their own password, set through a one-time invite link (24 hours) that you copy and send yourself. C: a one-time code e-mailed through SES. | **A.** No admin passwords to store, guess or lock out, and nothing to e-mail. | A | Decided |
| 2 | Admin session | A: a new `admin` session role; every request re-reads the admin record. B: reuse the teacher session with the admin’s address inside. | **A.** A removal works at the next click. | A | Decided |
| 3 | Where admin records live | A: items `staff#<email>` in the tokens table (address, role, added by, added at, last sign-in). B: a list in SSM next to the teacher record. | **A.** Changes need no deploy, and the move tool already copies the whole table. | A | Decided |
| 4 | Who stays the owner | A: today’s username and password login is the owner, reset with `admin.mjs teacher-setup` as now. B: the owner becomes an email that signs in with Google too. | **A.** You keep a way in that doesn’t depend on Google or Cognito. | A, with your owner email shown at the top of the list | Decided |
| 5 | Roles | A: owner and admin; admins can’t add or remove admins. B: admins may add admins. C: add a read-only viewer role as well. | **A.** | A; the owner has full control of everything | Decided |
| 6 | What admins can do | A: everything under the admin routes except the owner-only list in section 2. B: everything except managing admins. C: read only. | **A.** | A | Decided |
| 7 | Classic screens shown in frames | A: the admin session is kept under the same `session-teacher` key, and the server accepts either role on admin routes. B: a separate key. | **A.** | A | Decided |
| 8 | The same address as student and admin | A: allowed; the two sign-ins are separate, and a student session never opens an admin route. B: refused when you add the admin. | **A.** | A | Decided |
| 9 | Confirmation before adding or removing | A: a confirm dialog, then your password; a 5-minute pass for that one change; a wrong password counts toward your account lockout. B: your password once per session. C: the confirm dialog only. | **A.** | A | Decided |
| 10 | How many admins | A: at most 5 besides the owner, a platform setting (`staff.maxAdmins`, 1 to 20). B: 10. C: no limit. | **A.** | A | Decided |
| 11 | Removing an admin | A: Remove (with your password) deletes the record; their session ends at the next click; their activity entries stay. B: Pause as well as Remove. | **A.** | A | Decided |
| 12 | Record of who did what | A: every change by you or an admin kept for a year with who made it, shown in Settings, Activity; approvals record the real name. B: logs only. C: nothing new. | **A.** | A | Decided |
| 13 | Alert e-mails | A: one e-mail through the existing alerts topic when an admin is added, removed or signs in for the first time. B: none. | **A.** | A | Decided |
| 14 | Admin session length | A: 8 hours, as its own setting (`sessions.adminHours`). B: 1 hour. | **A.** | A | Decided |
| 15 | Where it shows in the portal | A: a new native screen Settings, People, Admins, plus a Sign in with Google (admins) button on the teacher sign-in page. B: a classic screen in a frame. | **A.** | A | Decided |
| 16 | Order with the sign-in fix | A: the sign-in fix through its CP2 first, then admins, then the encrypted teacher record. B: admins first. C: both in one series. | **A.** | A | Decided |
| 17 | The old one-teacher wording | A: SECURITY.md, the technical specification and AGENTS.md say owner plus up to 5 admins; feature label `F-admins`. B: leave the docs. | **A.** | A | Decided |
| 18 | What your owner email does | A: it can also sign in with Google, straight into the owner view; your password is still needed to add or remove admins, and the password login stays as the backup. B: it shows at the top of the list and receives nothing; you sign in with the password only. | **A.** One tap to sign in from your phone, while admin changes still need the password. B is safer if your Google account is shared. | A | Decided |

## 4. How this fits the sign-in fix plan

None of its 13 decisions has to change, but four need a wider reach once there are admins.

| Sign-in decision | What changes with admins |
| --- | --- |
| 1 and 7, lockout | Unchanged for your password. The password check before adding or removing an admin counts in the same per-account counter. Google admins have no password to guess; Google sign-in keeps its per-address limit. If you pick 1B here, each admin gets the same counter. |
| 3, calls that skip CloudFront | It names `/api/teacher/*`, which today is only the login. The data routes are `/api/admin/*`, so it should cover those and the new admin sign-in route too. |
| 6, shared visitor address | The admin Google sign-in uses the same shared helper. |
| 9, alerts | Admin added, removed and first sign-in use the same alert path. |
| 10, signing secret moves | Admin sessions use the same secret, so admins sign in again too. That secret also signs student sessions and makes the tokens shown by Show token. If its value changes, rather than only moving, students are signed out and those tokens can no longer be shown. I suggest moving the same value. |
| 4, 11, 12 and 13 | No change. Admin records stay in the table, not the teacher record, and travel with the move tool. Admins stay out of that build. |

**Build order across both**

1. Sign-in fix steps 1 to 3: one trusted address helper and the random origin secret. Then its CP1 dev test.
2. Sign-in fix steps 5 to 7: the secret on teacher and admin routes, the account slowdown, logs and the alert. Then its CP2 dev test.
3. Admin step A1: admin records, the `admin` session role and one shared check that replaces `verify_session("teacher")` on admin routes and the feedback upload, with the owner-only list. Behind `staff.enabled`, off by default.
4. Admin step A2: the 5-minute password pass, add and remove routes, the activity record and the alert e-mails.
5. Admin step A3: the Google admin sign-in route (reusing the portal’s sign-in callback) and the button on the sign-in page.
6. Admin step A4: the Admins and Activity screens, and approvals recording the real name.
7. Admin CP-A dev test (section 5).
8. Sign-in fix steps 9 to 11: the encrypted teacher record. Then its CP3 dev test.
9. Docs for both, then the sign-in fix CP4.

## 5. Boundary for Claude Code

**Hard constraints**

- Branch from `develop`; pull requests go to `develop`; Ani merges. Claude Code runs no plan or apply.
- Feature label `F-admins` with a new row in FEATURES.md, as AGENTS.md asks.
- With `staff.enabled` off or no admins added, nothing changes for you or for students.
- A student session or a Google student session never opens an admin route. A test proves it.
- Admin routes re-read the admin record on every request; an owner-only action from an admin answers 403.
- Never log a password, a session value or a full e-mail address. Log a short hash, as the portal’s log rule already says.
- The owner login, the kit, `deploy.yml`, student sign-in and Studio stay as they are. Chatwoot stays on.
- The full offline test suite passes after every step.

**Out of scope:** admin passwords (unless you pick 1B), a second factor, admin access to Studio or Chatwoot, the terminal commands, and anything else in the sign-in fix.

**Checkpoints**

1. **CP-A0, your picks.** Fill in the table above. Nothing is built before this, and the sign-in fix CP2 comes first if you pick 16A.
2. **CP-A1, after step A1.** On dev with `staff.enabled` off, your login and every screen work as today.
3. **CP-A2, dev test after step A4.** Add a test Google address, sign in with it in another browser, and check it sees projects and requests. An owner-only action is refused, a student session can’t open admin routes, Remove ends the admin’s access at the next click, one alert e-mail arrives and Activity shows each change.
