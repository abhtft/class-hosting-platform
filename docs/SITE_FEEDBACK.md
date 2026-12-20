# The Feedback form on student sites

Every site built from kit 2.21 has a **Feedback** button in its header. It opens a styled form that the platform answers itself, so it works on every site, with or without a backend or class storage. The teacher reads every site's messages in one place and can switch the button off per project.

## What a visitor sees

- **The button:** a symbol only (a speech bubble with a pencil) in the header; “Feedback” shows on hover and keyboard focus, and screen readers read it.
- **Desktop:** a centred window above the page. **Phone (600 px or less):** a sheet that slides up from the bottom, with big buttons.
- **Fields:** type (Something is broken, An idea, Hard to use or looks wrong, Something else), where on the site (this page, the whole site, signing in, somewhere else), a one-line **summary** (required, 140 characters), **details** (optional, 2000), and a ticked box **Attach page details** that shows exactly what goes with it (page path, window size, browser language, kit version).
- **After sending:** a "Thank you!" screen and a short message at the bottom right. "Send more" starts again.
- **Hindi:** when the page's `<html lang>` starts with `hi`, every word of the form is in Hindi.
- **Keyboard and screen readers:** it is the browser's own `<dialog>`: focus moves into it, Tab stays inside, Escape closes it, the page behind cannot be clicked, and the fields have labels and hints.

Why it looks right on every site: the old form was a `<div>` styled by `.feedback-backdrop` in the student's own `styles.css`. When an AI editor rewrote that file (Spiti Valley Chronicles, Basera), the form fell into the header as bare text boxes. The new form is a platform file (`frontend/src/platform/SiteFeedback.tsx`, styles in `platform.css`) and opens in the browser's top layer, so no page style can trap it.

## Where the messages go

| | |
|---|---|
| Address | `POST /api/_feedback` on the site (a reserved path, like `/api/_jobs`). The gateway answers it before any backend check, so it costs no backend run. |
| Stored | One row per message in the tokens table (`afb#<site>#<time>#<id>`), deleted after 180 days. No new AWS resource or permission. |
| Not stored | The visitor's IP address, name, e-mail or anything they did not type. The IP is only used, hashed, as a 10-minute counter key. |
| Limits | 5 messages per visitor per site per 10 minutes; 200 per site per day; a hidden "website" field catches simple bots (they get "ok", nothing is saved). |
| Teacher | **Feedback** tab, section **Site feedback**: every site's messages, open first. Filters: Open / Done / All, type, site, words. **Download CSV** saves what the filters show (Hindi kept, formulas defused). Mark done or reopen. |
| Student | Student page, card **Feedback from your site's visitors**: their own site's messages only, mark done, Download CSV. |
| Local | `npm run dev` saves to `.class-storage/site-feedback.jsonl` and prints each one in the terminal. |

## The teacher's switch

Project details (drawer) > Features > **Feedback button**. **On by default** for every project, old and new. Off: `GET /api/_feedback` answers `{"enabled": false}`, the button disappears from the site (within about a minute, the gateway's cache), and a direct POST gets `403 feedback_off`. Messages already sent stay. The "All features" master switch includes it.

## Existing sites

- `npm run deploy` (kit sync) **replaces** `frontend/src/FeedbackButton.tsx` with the new three-line wrapper when it is still the kit's old one-box form (unchanged, or clearly that form). The old file is copied to `.kit-backup/<time>/` first. An app that wrote its own feedback button (Studio) keeps it.
- If the file was edited, `npm run check` warns `feedback-old-form` and says how to switch; the AI editor's rules (AGENTS.md, "Help and feedback") say the same.
- Until the platform update is applied, the new form falls back to the site's own `POST /api/app-feedback` (one line of text), so nothing breaks in between.
- The crash screen's "Report this problem" still goes to the app's `/app-feedback` first (Studio collects crash reports itself), and to the platform when the app has no such route.

## Not in this version

- Screenshots from visitors (planned: signed-in visitors only, 5 MB, same S3 flow as the portal's form; needs an IAM grant on the gateway).
- E-mail or push alerts for new feedback.
- A per-site page for the student's own visitors to see answers.
