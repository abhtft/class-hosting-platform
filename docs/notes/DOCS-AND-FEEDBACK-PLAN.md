# Plan: documentation and feedback on every portal and every generated app

Status: decisions D1 to D5 approved by the owner on 2026-12-07 (section 2). Nothing built yet; phase P1 is next.
Date: 2026-12-07. Version at writing: 2.16.0.

## 1. Goal

Two things that good public websites always have, made part of the platform:

1. **Documentation**: a Help page that tells a person what the page does and how to do the next step.
2. **Feedback**: a button on every page that lets a person send a short message back to the people who run it.

They are on the platform's own pages (teacher portal, student portal) and on every app the kit creates for a student. For the platform's own pages they are always on (no switch). For student apps they are the default in the kit, and the rules and the checker make them compulsory (level set by decision D3).

## 2. Decisions (approved by the owner, 2026-12-07)

| # | Question | Decision |
|---|---|---|
| D1 | Scope of "any application built through this". Does it include the Studio (`studio.margdarshakss.com`, separate repo)? | **Not Studio.** Scope is every app the kit generates from now on (new projects). |
| D2 | Where does feedback from a student's app go? | **Yes, as recommended.** `class_storage` collection `feedback` (one record per message, 1000 characters at most, no visitor identity unless sign-in is on). It only works when the teacher has switched storage on. When storage is off the button says so and offers a `mailto:` link to the address the student writes in `SPEC.md`/config. |
| D3 | How strict is "compulsory" for student apps? | **Required: an error, no warning phase.** A missing Help page or feedback button blocks `npm run check` and so the deploy, for every project generated from the new kit. |
| D4 | Language of the built-in text | **English.** |
| D5 | Teacher-side view of feedback | **Yes, teacher view too.** A **Feedback** tab in the teacher portal (same pattern as the **Requests** tab) lists portal feedback and app feedback: a count and the latest messages from each app's `feedback` collection (phase P3, needs storage on for that app). |

## 3. What exists today (checked in the repo)

- Portals are static files with no build step: `web/student.html` + `student.js` (428 lines), `web/teacher.html` + `teacher.js` (1246 lines), shared helpers in `web/common.js` (`h()`, `api()`, `toast()`, `ask()` dialog), styles in `web/shared.css`.
- The student's existing help is one `<details>` block in `student.html` ("How to prepare your upload"). The teacher has no in-page help. Written guides live in `docs/` (`TEACHER_SETUP.md`, `STUDENT_KIT.md`, `RUNBOOK.md`) and are for developers and teachers who read GitHub, not for people inside the portal.
- A request channel already exists: a student's requests to change a limit are stored on the token item as `limit_requests` (`lambda/student_limits.py`) and answered in the teacher's **Requests** tab. Feedback can copy this shape.
- Student apps: `starter/template/` (React + Vite + TypeScript), rules in `starter/rules/AGENTS.md`, checker `starter/template/tools/check.mjs`, add-ons in `starter/template/tools/addons/` (the sign-in add-on is the precedent for adding a feature to projects made before the kit had it). The kit is built from `starter/` and copied to students; kit files update themselves.
- The starter's example backend already has `POST /feedback` (thumbs on AI answers, `starter/template/backend/study.py`). That is for AI answers, not for the app's feedback button. Keep them separate.
- Tests: `tests/run.mjs` runs everything. Static page checks already exist (`tests/test_google_pages.mjs`: no `innerHTML`, every id the script reads exists in the HTML). Same style for the new pages.

## 4. Design

### 4.1 Portals (teacher and student)

- **Help page**: `web/help.html` with one section per tab or card (what it does, the next step, what can go wrong), plus a short "How it works" block. Reached from a **Help** link in each page header. Static HTML, text only (no `innerHTML`), same CSS.
- **Feedback button**: one component in `web/common.js` (`feedbackButton({ page })`) that opens the `ask()` dialog (message, optional contact, cancel/send). Put in the header of both portal pages and the Help page. It sends `POST /api/feedback` with the page name and the message only. Nothing else (no token, no email) is sent from the browser.
- **Backend**: a new route in `lambda/` (`feedback.py`, modelled on `student_limits.py`):
  - Student: `POST /api/student/feedback` (the student's token or Google session). Stored on the token item as `feedback` (capped list, newest 50, message 1000 characters, page name from a fixed list). Each write is logged (`request_id`, token id, page), no message text in logs beyond length.
  - Teacher: `GET /api/admin/feedback`, `POST /api/admin/feedback/{id}/done` (marks read). Shown in the new **Feedback** tab.
  - Input is validated at the boundary: type, length, allowed page names. Errors answer 400 with `{error, message}`.
- **Teacher Help**: same page with the teacher sections (tokens, features, requests, feedback, storage, traces, updates).
- **Teacher Feedback tab** (D5): portal feedback from `GET /api/admin/feedback`, and for each student app with storage on, a count and the latest messages from its `feedback` collection (read-only, never a student's other data).

### 4.2 Student apps (the kit)

- **Template files** (`starter/template/`):
  - `frontend/src/HelpPage.tsx`: placeholder sections (what the app does, how to use it, what is stored and who can delete it, who to ask). The student fills it in.
  - `frontend/src/FeedbackButton.tsx`: posts to `/api/feedback`. If the backend answers `not_enabled`, it shows "Feedback is not switched on for this app yet" and the `mailto:` fallback from `SPEC.md`.
  - `backend/feedback.py` (and `variants/node-backend/feedback.mjs`): `POST /feedback` that validates the text (1 to 1000 characters), rate-limits per visitor when sign-in is on, and writes to `class_storage` collection `feedback`. No visitor identity is stored unless `class_auth` is on, and then only the id.
  - `App.tsx` and `main.tsx` include both by default. `README.md` explains both in plain words.
- **Rules** (`starter/rules/AGENTS.md`): a new section "Help and feedback (every app)": always keep the Help page and the feedback button; fill the Help page for the app; the feedback route stores only what is needed; never add tracking. Mirror in the other editor rule files the kit ships.
- **Checker** (`tools/check.mjs`): presence check for `HelpPage` and `FeedbackButton` in `frontend/src` and the `/feedback` route in the backend. An **error** (D3). It applies only to projects generated from the new kit: `init_project` writes a marker `"helpAndFeedback": true` into `platform.json`, and the check looks for the feature only when the marker is set. Projects without the marker are not blocked (see 4.2 add-on). The check must not flag the student's own text.
- **Add-on** `docs-and-feedback` (`starter/template/tools/addons/`): adds the two frontend files, the backend route, the rule text and the `helpAndFeedback` marker to an existing project, after the student's yes. Same flow as `sign-in` (it changes few files, and says so plainly when a file differs too much). Existing projects are not forced to add it.
- **Kit version**: bump `kit-manifest`, `platform.json`, `tests/kit-versions.json`. A test keeps the kit copies byte-identical with the platform (existing test).

### 4.3 What it costs and what it touches

- No new AWS resource. Feedback on the portals uses the token item already in DynamoDB. Student apps use class storage, which the teacher switches on and limits (existing caps and allowance apply).
- Lambda and template changes need a deploy (owner's yes, one session at a time, DEPLOY-LOG entry). Checkov and cfn-lint run before the deploy.
- No visitor data is collected by default. The feedback text is shown to the teacher only.

## 5. Phases and done criteria

Each phase ends with a smoke check (builds, imports, main function works). Full live testing runs once, after phase 4, on the test bed `test_claude` (owner's rule for real-AWS features).

| Phase | Work | Done when |
|---|---|---|
| P0 | Owner answers D1 to D5 | Written in section 2 of this file |
| P1 | Portal Help page and feedback button (`web/help.html`, `common.js`, both pages) | Both pages show the button and a Help link; `tests/test_portal_help.mjs` passes (no `innerHTML`, ids exist); checked at phone width (375 px) with no horizontal scroll |
| P2 | Feedback backend (`lambda/feedback.py`, routes, teacher tab, token item field) | Unit tests `tests/test_feedback.py` pass (validation, caps, teacher list, mark done, no message text in logs); student and teacher see the same item; Checkov clean; teacher tab has a count and the list |
| P3 | Student-app kit: template files, rules, checker presence check (error, marker-gated), add-on, kit version bump, teacher Feedback tab for app feedback | `tests/test_kit.mjs` and the add-on test pass; `npm run check` on a fresh template passes; with the Help page or the button removed it fails; a project without the marker is not blocked; the add-on adds the files and the marker and changes nothing else; a built template app renders Help and the button; the teacher tab shows app feedback counts when storage is on |
| P4 | Docs: `docs/ARCHITECTURE.md`, `DECISIONS.md`, `RUNBOOK.md`, `STUDENT_KIT.md`, `TEACHER_SETUP.md`, `CHANGELOG.md`, `study-guide` entry | A new person can find what the feature is, where it lives and how to debug it from `docs/` alone |
| P5 | Full test run (`node tests/run.mjs`), live test on `test_claude`, deploy (owner's yes), DEPLOY-LOG entry | All suites pass; live: a portal message reaches the teacher tab; a student app with storage on stores one feedback record; both checked by the owner |

Version tag: at the end of P5, ask the owner whether to tag (memory rule: ask about a tag every 3 to 5 features).

## 6. Tests (what is new)

- `tests/test_portal_help.mjs`: static checks for the two Help pages and the button (style of `test_google_pages.mjs`).
- `tests/test_feedback.py`: validation (empty, 1001 characters, unknown page), cap of 50 items, teacher list and mark-done, a student cannot read another student's feedback, no message text in logs.
- Starter: `npm run check` on the template (pass), on an old project (warning), on a project with the button removed (warning now, error from the next kit version).
- Live (P5): one portal message, one student-app message with storage on and one with storage off.

## 7. Risks and how they are handled

- **Spam or abuse on the feedback route.** Length cap, per-visitor limit, storage allowance, teacher can clear the list. No links are rendered (text only).
- **Students feel forced to keep a button.** Decision D3: the check is an error for new projects. The student still owns the words in the Help page; the button and page stay, only their text is theirs.
- **Existing projects break on the next deploy.** They do not: the check runs only where the `helpAndFeedback` marker is set (new projects). Older projects get the files through the `docs-and-feedback` add-on, which also sets the marker.
- **Storage off on a student's app.** The button says so in plain words and falls back to the `mailto:` address. Nothing is faked and nothing is lost silently.
- **Two sources of truth for the same text.** Help text for portals lives in `web/help.html`; for apps, in the template files. The docs (`docs/`) link to them, they do not copy them.

## 8. Out of scope

- Studio (D1): not covered by this plan.
- Apps generated before this kit version: not forced; they get the add-on when the student asks.
- Non-English text (D4): English only.
