# Plan: "Student view" button on the teacher's project card

> **Archived 2026-12-13.** Built and shipped in 2.15.0. What is true today: [STATUS.md](../../STATUS.md) (Teacher portal). Kept as the record of what was decided and why; git keeps the history.

Written 2026-12-04. **Status: approved 2026-12-05 and built on branch `teacher-student-view`. Decisions below are the defaults the owner approved, plus the tab-row entry point. The code is the reference; see `docs/ARCHITECTURE.md` and `docs/DECISIONS.md` (2026-12-05).**

## 1. Goal

On each project card in the teacher portal (`web/teacher.js`, `projectCard`) there is a **Student view** button. It opens the student's own page for that project, the same page the student sees after signing in with the project token. The teacher can do everything the student can do there (upload and publish, custom domain, backend, class AI, traces, deploy, and the rest), except where section 4 says otherwise.

The core idea: **do not build a second copy of the student page.** The teacher opens the real `web/student.html` with a student session that the server issues for that one project. Whatever the student sees is what the teacher sees, and new student features appear in the preview automatically.

## 2. What exists today (checked in the repo)

| Piece | Where | Notes |
|---|---|---|
| Project card (button, opens the detail drawer) | `web/teacher.js` `projectCard` (line ~147) | The whole card is a `<button>`. A button cannot hold another button, so the card needs a small change (section 5, phase 2). |
| Detail drawer per project | `web/teacher.js` `drawerContent` (line ~812) | Good place for a second entry point. |
| Student page | `web/student.html`, `web/student.js` | Signs in with `POST /api/student/login {token}`. Keeps the session in `sessionStorage` under `session-student`. Calls `/api/student/*` with `Authorization: Bearer`. |
| Student session | `lambda/portal.py` `sign_session("student", subject, ttl, now)` | HMAC-signed, role `student`, subject = token id (or `token.computer` for a paired computer). TTL from `sessions.studentHours` (default 12 h). |
| Precedent: a session minted for one project without its token | `lambda/access.py` `card_route`, action `open` (line ~579) | Google-signed-in student opens a project card and gets a student session. **The teacher version copies this pattern.** |
| Teacher session | `portal.py` `verify_session("teacher", ...)` on every `/api/admin/*` route | 8 h by default. |
| Student-side checks | `portal.py` `student_token()` | Rejects revoked tokens, checks the computer credential (none for a teacher preview), runs `check_owner`. |
| Privacy promise on storage | `docs/TECHNICAL_SPECIFICATION.md` (storage row) | "The teacher never sees what a student stored: no route returns a value, a file name or a key (a deliberate privacy decision)." This matters for section 4. |

## 3. Design

### 3.1 Server: one new teacher route

`POST /api/admin/tokens/{id}/student-session` (teacher session required)

- Looks up the token by id. Missing → 404. Revoked → 409 ("This project is revoked. A student cannot sign in to it, so there is no student view."). Offline or expired → allowed, because the student sees that state too.
- Mints `sign_session("student", token_id, PREVIEW_SECONDS, now)` with a **preview marker** in the signed payload, for example `"p": "teacher"`. Built as written; note the marker is signed with the **student** key, because the student routes verify the `student` role. The teacher-only part is the route itself. `sign_session` gets an optional `extra` argument so existing sessions do not change.
- `PREVIEW_SECONDS` = 1 hour, fixed, **not** `sessions.studentHours`. Not renewable: when it ends, the preview page shows "Preview ended" and the teacher opens it again.
- Returns `{session, expires_at, token: view(item)}` (same shape as the Google `open` route, so `student.js` can reuse its boot code).
- Logs one structured line: `student_preview_opened` with `request_id`, the teacher username, and `token_id`. Never the session value.

### 3.2 Server: the marker is used, not ignored

- `student_token()` returns the item as today, and also reports whether the session is a preview.
- Every **write** (POST/PUT/DELETE under `/api/student/*`) made with a preview session is logged as `student_preview_write` with method, path and token id. This keeps the audit trail honest: the student's own actions and the teacher's preview actions can be told apart in the logs.
- Nothing else changes for the student. A student's session has no marker, so their behaviour is identical.

### 3.3 Web: how the page opens without putting a secret in a URL

1. Teacher clicks **Student view** on a card (or in the drawer).
2. Teacher page calls `POST /api/admin/tokens/{id}/student-session`. The session value stays in the teacher page's memory.
3. Teacher page opens `student.html?preview=1` in a **new tab** with `window.open` (no `noopener`, so the tab keeps a reference to its opener).
4. The new tab posts `{type: 'student-preview-ready'}` to `window.opener`. The teacher page checks the origin is its own origin and replies with `{type: 'student-preview-session', session, token}` to that exact window.
5. The new tab stores the session in its own `sessionStorage` (`session-student`), removes it from memory and shows the preview banner.

Why a new tab and not an iframe or a URL: a new tab has its own `sessionStorage`, so signing out or closing it cannot touch the teacher's session. The session never appears in a URL or in browser history. An iframe would share storage with the parent page.

If the browser blocks the popup, the teacher page shows a message: "Allow pop-ups for this site to open the student view."

### 3.4 Web: the student page in preview mode

`student.js` reads `?preview=1` and the handoff message, then:

- Shows a banner at the top: **"Teacher preview of <student name>. Changes here change the real project."**
- The "Sign out" button becomes **End preview**: it clears the session and closes the tab.
- Hides the Google-only pieces (section 4) with a short note: "Not in the teacher preview: this belongs to the student's own Google account."
- Everything else is the same page code, not a copy.

## 4. Scope: what the teacher can and cannot do in the preview

The request says "full authority to do all the things the student is using". Three items need the owner's decision before building (see section 7):

| Student feature | Proposal | Why |
|---|---|---|
| Status, address, expiry bar, notices | Yes | Read-only and needed to see what the student sees. |
| Upload and publish (zip or folder) | Yes | Core action. |
| Custom domain | Yes | The teacher already controls whether it is allowed. |
| Backend, env variables, publish, jobs | Yes | Same as the student. |
| Class AI, class knowledge (the student's own books) | Yes, the actions. The **content** is hidden. | See privacy below. |
| Storage: browse and delete own data | Yes, counts and sizes only. **Content and file names hidden.** | Matches the documented promise that the teacher never sees what a student stored. |
| Traces (own app's answers) | Yes, filtered exactly as the teacher set `student_view`. | This is the student's view by design. |
| GitHub, project sync (npm push/pull) | Yes, the page actions. | Same page. |
| **Request regeneration** | **Hidden in preview** (proposal). | The teacher already has Extend and Approve in the drawer. A teacher asking themselves is odd. |
| Pair a computer, Your computers, Link a token, Google home ("My projects"), Sign in with Google for personal projects | **Not shown in preview.** | These belong to a person's own Google account, not to the project. |

**Privacy:** the teacher will still not read what the student stored or what is in the student's own books. The preview shows the same screens with content hidden. If the owner wants the teacher to see content, that changes a documented decision and needs a separate, explicit choice.

## 5. Phases

Each phase has a "done" check. Smoke checks only, per CLAUDE.md. The full live test is run once at the end.

**Phase 1: server (`lambda/portal.py`, `lambda/access.py` if reused)**
- Add `sign_session(..., extra=None)`.
- Add the route `POST /api/admin/tokens/{id}/student-session`.
- Add `student_token` preview flag and the `student_preview_write` log for writes.
- Done when: a unit test in `tests/` shows (a) teacher gets a session that `student_token` accepts, (b) the session is refused after an hour, (c) revoked token → 409, (d) a student session cannot call the new route (401), (e) a normal student login session has no marker and behaves as before.
- Docs: `docs/API_REFERENCE.md` (new route), `docs/DECISIONS.md` (why a new tab and a 1-hour non-renewable session).

**Phase 2: teacher page (`web/teacher.js`, `web/shared.css`)**
- Change `projectCard` from a `<button>` to a container with two controls: the main "open details" area, and a **Student view** button. No nested buttons.
- Add **Student view** to the drawer header too.
- Implement the handoff (section 3.3) and the popup-blocked message.
- Done when: the button opens a new tab for each token state (active, expiring, offline, expired); revoked shows the button disabled with a tooltip; keyboard focus order still works (the card's open area and the button are both reachable).

**Phase 3: student page in preview mode (`web/student.js`, `web/student.html`)**
- Read `?preview=1`, receive the session by handoff, show the banner, rename Sign out to End preview, hide the Google-only items and regeneration (section 4).
- Done when: the page works in both modes, the normal student sign-in is unchanged (check `tests/` for the student page smoke test if one exists), and there is no duplicated rendering code.

**Phase 4: check and test**
- Run the existing test suite (`tests/`).
- Smoke test locally against the dev stack, then once on the test bed `test_claude` (memory: test changes that may differ on real AWS there first).
- Live test on the owner's platform only after the owner approves the deploy.
- Done when: the teacher can upload a zip to a test project from the preview, and the same project's student page shows the new site.

**Phase 5: documentation (handoff)**
- `docs/ARCHITECTURE.md` (where the preview lives), `docs/DECISIONS.md` (decisions in section 7), `docs/RUNBOOK.md` (how to debug a failed preview: popup blocked, session expired, revoked token), `CHANGELOG.md` entry.

## 6. Risks and how the plan handles them

- **A leaked preview session** gives full access to one project for one hour. Mitigation: 1-hour fixed TTL, not renewable, scoped to one token id, never stored in a URL, logged on open and on every write.
- **Teacher accidentally uploads over a student's live site.** Mitigation: the banner says "Changes here change the real project", and the upload step asks for confirmation the same way the student page does today (to be confirmed in phase 3).
- **The student page changes shape** while this is built. `docs/notes/STUDENT-HOME-UI-PLAN.md` (untracked) reorganises the student page into cards. Phase 3 should follow that plan if it lands first, so the preview gets the new layout for free.
- **Students never get the marker.** The marker is only added by the teacher-only route, signed with the teacher-role key path, so a student token cannot create it.
- **Popup blockers** can stop the handoff. Mitigation: clear message and the button is the only click that opens it.
- **No AWS cost change.** The change is in the existing portal Lambda and static web files. A deploy is still needed, so it waits for the owner's approval.

## 7. Decisions for the owner (please answer before phase 1)

1. **Privacy:** keep the teacher blind to storage content and the student's own book shelf in the preview (recommended), or allow content? Allowing it changes a documented privacy decision.
2. **Regeneration in preview:** hide it (recommended), or allow the teacher to request it for themselves?
3. **Preview length:** 1 hour, not renewable (recommended), or match the student's 12 hours?
4. **Audit visibility:** structured logs only (recommended for now), or also a small "Preview activity" list in the project drawer?
5. **Placement:** button on the card and in the drawer (recommended), or only one of them?
