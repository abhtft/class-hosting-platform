# Testing guide: built-in Help page and Feedback button (2.17.0)

For the owner and teachers, after deploying release `2.17.0` (`main`) and publishing the portal/kit (`node admin.mjs portal-publish` or `node setup.mjs apply <plan-id>`).

## 0. Before you start

1. Confirm the portal is serving `2.17.0` (`https://deploy.<your-domain>/kit-version.json` shows `"kitVersion": "2.17.0"`).
2. Confirm you have a test project on the portal (for example `test-claude`) with **Backend** switched on, and test **Class storage** both **on** and **off**.
3. Open a fresh project generated from the `2.17.0` kit (or an older pre-`2.17.0` project if testing the `docs-and-feedback` add-on).

## 1. What should happen (summary)

| Area | Where | Expected behaviour |
|---|---|---|
| Portal Help | `help.html` (`/help`), Student & Teacher headers | **Help** link opens `help.html` with Student portal, Teacher portal, and How it works sections; **Feedback** button is in the header |
| Portal Feedback | Student portal, Teacher portal, Help page | **Feedback** opens a message-only modal (1–1000 chars); student token sessions call `POST /api/student/feedback` (stored on token item, capped at 50); Help / Teacher / Google home call `POST /api/feedback` (`fb#` item, 20/h IP cap for non-teachers) |
| Teacher Feedback tab | Teacher dashboard > **Feedback** tab | Shows unread badge count, portal feedback list with **Mark done**, and read-only **Student app feedback** counts + latest messages from storage-enabled apps (never `class_quality` thumbs or other collections) |
| Student app (new kit `2.17.0`) | `HelpPage.tsx`, `FeedbackButton.tsx`, `POST /api/app-feedback` | Both visible in `App.tsx`; storage on saves `{ message, created_at }` (plus `visitor` id only if `class_auth` is on) to `class_storage` collection `feedback`; storage off shows `"Feedback is not switched on for this app yet."` + `mailto:` from `contactEmail` |
| Checker (`npm run check`) | `tools/check.mjs` | Projects with `"helpAndFeedback": true` in `platform.json` fail (`✖`) if `HelpPage`, `FeedbackButton`, or `/app-feedback` is removed; older projects without the marker are not blocked |
| Add-on (`docs-and-feedback`) | `npm run addons -- add docs-and-feedback` | Adds `HelpPage.tsx`, `FeedbackButton.tsx`, `/app-feedback` route, and `"helpAndFeedback": true` to an older project cleanly |

## 2. Cases to run live

Record pass or fail for each case.

| # | Area | Steps | Expected |
|---|---|---|---|
| 1 | Portal Help page | Open `/help` (and click **Help** from Student login, Student dashboard, Google home, and Teacher dashboard) | Page loads cleanly on desktop and 375 px phone width with no horizontal scroll; **Student portal** and **Teacher portal** links work |
| 2 | Portal Feedback (student token) | Sign in to `test-claude` on `student.html`, click **Feedback**, send `"Live test portal feedback"` | Toast shows `"Feedback sent. Thank you!"`; `POST /api/student/feedback` returns `200 { ok: true, id }` |
| 3 | Portal Feedback (Help / Teacher) | On `help.html` (signed out) and `teacher.html` (signed in), click **Feedback** and send a short message | Toast confirms send; `POST /api/feedback` returns `200 { ok: true, id }` |
| 4 | Portal Feedback validation | Try sending an empty/whitespace message or >1000 characters via API | Answers `400` with `{ error, message }`; CloudWatch logs for `DeployFunction` show `request_id`, `page`, `length`, and **no message text** |
| 5 | Teacher Feedback tab & Mark done | Open Teacher dashboard > **Feedback** tab | Badge shows open count; items from cases 2 & 3 appear newest/open first; clicking **Mark done** marks the item `Done` and decrements the badge |
| 6 | Fresh student app (`2.17.0` kit, storage OFF) | Create a fresh project from the `2.17.0` kit (`init_project` or `starter-kit.zip`), set `contactEmail` in `frontend/src/HelpPage.tsx`, deploy to `test-claude` with **Class storage: off**. Click **Help** and **Feedback** | **Help** displays the app's sections; **Feedback** shows `"Feedback is not switched on for this app yet."` and the `mailto:` link |
| 7 | Fresh student app (`2.17.0` kit, storage ON) | Switch **Class storage: on** for `test-claude`, click **Feedback**, send `"Live test app feedback"` | Returns `201 { ok: true }`; **Teacher > Feedback > Student app feedback** shows `test-claude` with count `1` and the message (and shows no other `class_storage` collections or `class_quality` thumbs) |
| 8 | Checker enforcement (`D3`) | Remove `frontend/src/FeedbackButton.tsx` (or `HelpPage.tsx`, or `backend/feedback.py`) and run `npm run check` | Exits `1` with `✖ [feedback-button-missing]` (or `help-page-missing` / `feedback-route-missing`) and blocks deploy |
| 9 | Backward compatibility + add-on | On a pre-`2.17.0` project (no `helpAndFeedback` in `platform.json`), run `npm run check`, then `npm run addons -- add docs-and-feedback`, then `npm run check` | Passes before add-on (not blocked); after add-on, `HelpPage.tsx`, `FeedbackButton.tsx`, `/app-feedback`, and `"helpAndFeedback": true` are present and `npm run check` passes |

## 3. Automated checks (already run locally)

- `node tests/test_portal_help.mjs` — static checks for `web/help.html`, `help.js`, `common.js`, `student.html`, `student.js`, `google.js`, `teacher.html`, `teacher.js`, and `shared.css` (no `innerHTML`/`eval`, responsive rules, element IDs).
- `python tests/test_feedback.py` — validation, 50-item cap, rate limit, teacher list, mark done, read-only app feedback isolation (skips thumbs & other collections), and no message text in logs.
- `node tests/test_kit.mjs` — `HelpPage.tsx`, `FeedbackButton.tsx`, `backend/feedback.py`, `variants/node-backend/feedback.mjs`, `check.mjs` error rules (`helpAndFeedback: true`) and legacy bypass (no marker), Python & Node dev-server `/api/app-feedback` checks, and `2.17.0` kit manifest hash.
- `node tests/test_addons.mjs` — `docs-and-feedback` add-on add/verify/remove round-trip.
- `node tests/run.mjs` — all 75 local steps passed; `checkov` passed (35/35).

## 4. Rollback

- **Portal / kit rollback:** republish the previous release (`2.16.0`) using `npx -y https://github.com/abhtft/class-hosting-platform/releases/download/v2.16.0/class-platform-teacher-2.16.0.tgz publish` (restores portal pages and `starter-kit.zip` `2.16.0`; student kits sync back automatically on the next `status` or `deploy`).
- **Code rollback:** revert the `2.17.0` commit on `main` and run `node setup.mjs plan` -> `node setup.mjs apply <plan-id>`. No DynamoDB tables, S3 buckets, or IAM roles were added or altered.

## 5. Known limits

- Built-in portal and kit UI text is English only (`D4`).
- Student app feedback requires **Class storage** to be switched on for that app; otherwise it relies on the `mailto:` fallback (`contactEmail` in `frontend/src/HelpPage.tsx`).
- App feedback in the Teacher **Feedback** tab queries up to the newest 100 items in each storage-enabled app's `feedback` collection (displaying the latest 10 messages).
