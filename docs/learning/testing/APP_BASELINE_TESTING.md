# Testing: the app baseline (kit 2.20.0, phases A to G)

How to check everything from [../future/APP_BASELINE_PLAN.md](../../future/APP_BASELINE_PLAN.md) and [../APP_BASELINE.md](../../APP_BASELINE.md), in four layers: the automated tests, a local run of a new app with no AWS, a check on your live platform after you update it, and the upgrade of an older app. Each table says what you do and what you should see. Tick the boxes as you go.

Nothing here needs a release: it all works from the repository. The kit is still **2.20.0, unreleased**.

## 1. Automated tests (no AWS)

```bash
node tests/run.mjs                           # everything; 88 steps, about 4 minutes (needs Python 3 with boto3, and network for the kit end-to-end step)
node tests/test_check_baseline.mjs           # npm run check and the baseline
python tests/test_class_account.py           # account helper, Python
node tests/test_class_account.mjs            # account helper, Node
python tests/test_class_forms.py             # public form helper, Python
node tests/test_class_forms.mjs              # public form helper, Node
python tests/test_site_baseline.py           # what the platform adds at publish
node tests/test_report_page.mjs              # the Report page, the headers, the kit's _routes.json
node tests/test_addons.mjs                   # the add-on catalogue and the app-baseline add-on
node tests/test_kit.mjs                      # the kit's contents and recorded hash
```

| Phase | Test | What it proves |
|---|---|---|
| A | `test_check_baseline.mjs` | A fresh kit passes. Leaving `<AppShell>` or the not-found page is an **error** with the way back. A broken `site.json` or the starter's name only **warns**. An app without `"appBaseline": true` is not checked at all |
| A | `test_addons.mjs` (app-baseline section) | The add-on wraps an older page in the shell as the home route, adding twice changes nothing, removing gives back the exact page, and an unclear place is refused with nothing written |
| B | `test_check_baseline.mjs` | A missing page language, description, title or privacy page each **blocks**; a missing share picture, an image without `alt` and a clickable `<div>` only warn |
| C | `test_site_baseline.py` | Publish adds an absolute share picture, a canonical address, `robots.txt` and `sitemap.xml` only for apps with the kit's share tags; an older site is published byte for byte; a failure never fails a publish; the public report is validated, limited to 5 an hour per address and saved for the teacher |
| C | `test_report_page.mjs` | The Report page works without scripts from other sites; the content security policy is **report-only** (nothing is blocked) and does not restrict camera or microphone; the kit build writes `_routes.json` |
| D | `test_class_account.py` / `.mjs` | Profile, settings, download, delete, sign out everywhere (older sessions only), records saved with `save_for` found by download and delete, under-18 limits, notices, storage off says so (`403 not_enabled`), nobody signed in gets `401`; Python and Node behave the same |
| D | `test_class_auth.py` / `.mjs` | The sign-in helper still behaves as before (the session cookie only gained a start time) |
| E | `test_check_baseline.mjs` | A picture over 500 KB and a built bundle over 800 KB warn; the score counts what is in place; the under-18 flag must match in page and backend; `save_for` advice |
| F | `test_class_forms.py` / `.mjs` | A good entry is saved; a filled honeypot keeps nothing; bad, empty, long and many fields are refused; 5 entries an hour per visitor or address; only the owner reads the entries |
| G | `test_addons.mjs` | The five new guides are valid skills (checksum, size, nothing banned) |
| all | `test_kit.mjs`, `test_kit_e2e.mjs` | The kit's files, the recorded hash, the Python and Node variants deploy and answer |

## 2. A new app on your computer (no AWS)

```bash
node starter/build-kit.mjs /tmp/baseline-app      # a fresh kit, as a student gets it
cd /tmp/baseline-app/frontend && npm install && cd ..
npm run check
npm run dev                                       # the page and the backend, with a pretend signed-in visitor
```

Open the address `npm run dev` prints.

| Step | You should see |
|---|---|
| `npm run check` | No red items. Two warnings: the starter's app name and the missing share picture. A line "App baseline score: 7 of 9" |
| Home page | Header with the app name, links Home and Help, a theme selector, an **Account** link and a sign-in bar; a footer with Help, About, Privacy, Terms, Contact |
| Press **Tab** once | A "Skip to the content" link appears first; Enter jumps to the content |
| Type `/nothing-here` in the address | A "Page not found" page with a link home; the page source has `noindex` |
| Theme: choose Dark, reload | Still dark, no white flash |
| Footer: Privacy, Terms, About, Contact | Four readable pages written from `src/site.json`; the browser tab title changes with each page |
| Edit `src/site.json`: set `"name"`, `"description"`, `"owner"`, `"contactEmail"` | The header, titles, About and Contact pages follow; `npm run check` loses the name warning (score 8 of 9) |
| **Account** → Profile | Your name is filled in; save a bio, tick "Let other people see…", reload: kept. (Needs class storage: on your computer it uses a local folder, so it works) |
| Account → Settings → choose Light | Page turns light; reload: stays; **Sign out everywhere** asks for confirmation, then you are signed out |
| Account → My data → **Download my data** | A `my-data.json` file with your account, profile, settings and records |
| Account → My data → **Delete my account** | A confirmation dialog whose safe button (Cancel) has the focus; Escape cancels; confirming signs you out and `account-*` data is gone from `.class-storage/` |
| Set `"contactForm": true` in `site.json`, reload Contact | A message form appears; Send shows "Thank you"; the Privacy page now says the messages are kept |
| Send 6 messages quickly | The 6th says "Too many messages from you for now" |
| Backend: `class_forms.configure(owner_emails=[...])` with the pretend visitor's address, open `/owner` | The messages, newest first; with a different address: "Only the owner…" |
| Backend: `class_account.notify(user["id"], "Hello")` in a route you call | The header shows "Account (1)"; the Notices page lists it and marks it read |
| Put a 2 MB `.jpg` in `frontend/public/`, run `npm run check` | A `baseline-big-image` warning |
| Remove `<AppShell>` from `App.tsx`, run `npm run check` | A red `baseline-shell` item with the fix; the deploy would stop |
| Set `class_account.configure(under_18=True)` but leave `site.json` `under18: false` | A `baseline-under18-mismatch` warning |

Keyboard and reading checks (5 minutes, worth doing once): use only the keyboard through every page; zoom the browser to 200 percent (nothing cut off); switch the device to dark mode with the selector on "Match my device"; turn on a screen reader's page-title announcement and confirm each page says its own title.

## 3. Your live platform, after the laptop update

Do this after the steps in the archived HANDOFF section 9 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`) (`git pull`, `plan`, review, `apply`). The only AWS change is three extra headers on the student sites headers policy.

| Check | How | Expected |
|---|---|---|
| New headers | `curl -sI https://<a student site>/ \| grep -i "permissions-policy\|cross-origin-opener\|content-security-policy"` | `permissions-policy` (payment, USB, serial, Bluetooth off), `cross-origin-opener-policy: same-origin-allow-popups`, and **`content-security-policy-report-only`** (not `content-security-policy`). The existing `strict-transport-security`, `x-content-type-options` and `referrer-policy` are still there |
| An old site still works | Open one existing student site | Unchanged and working; the browser console may list "would block" lines from the report-only policy (that is expected) |
| Publish a new app | Deploy a project from a fresh kit (a new project, or `npm run kit update` on a test one, then push) | The deploy succeeds; `https://<site>/robots.txt` and `/sitemap.xml` exist and list the app's pages; the home page source has an absolute `og:image` and a `canonical` link |
| Share preview | Paste the site address into WhatsApp or a link-preview tool | Title, description and picture show |
| Publish a hand-made or older site | Deploy one | Published exactly as uploaded (no robots or sitemap added) |
| Report this site | Footer **Report this site** on a student app | The public report page opens for that site; send a test report; it appears in the teacher's **Feedback** tab with the page "report" |
| Report limit | Send 6 reports from one address in an hour | The 6th is refused with a calm message |
| Account pages with real sign-in | On a test app: `npm run signin -- on`, switch class storage on for it, sign in with Google, open **Account** | Profile, Notices, Settings and My data work as in section 2; **Sign out everywhere** on one browser ends the session in a second browser too (within about 30 seconds) |
| Storage off | Switch class storage off for the test project, open Account → Profile | A plain message that the app cannot keep details yet; you are not signed out |
| Delete my account | Create a record with `save_for`, then delete the account | Profile, settings, notices and the record are gone from class storage |
| Contact form | `"contactForm": true`, deploy, send a message, sign in with the owner's address, open `/owner` | The message is listed; another visitor gets "Only the owner…" |
| No new errors | Portal function and backend logs for the test app | No `AccessDenied`; the `/api/site-report`, `/api/forms/...` and `/api/account/...` calls answer 2xx or the plain 4xx described above |

## 4. An older app (made before kit 2.20.0)

Use a copy of a real older project, never the only copy.

| Step | Expected |
|---|---|
| `npm run check` before anything | No baseline results at all (the app did not ask for it); the deploy still works |
| `npm run kit update` | `src/platform/` appears, `class_account` and `class_forms` arrive in `backend/` (for the app's own language) |
| `npm run addons -- add app-baseline` | Reports the edits to `App.tsx`; `site.json` and `LegalPages.tsx` added; `appBaseline` set. If the files differ too much it says so and changes nothing |
| `npm run check`, `npm run build`, `npm run dev` | The old page is the home route inside the shell; fix the outer `<main>` as `docs/APP_BASELINE.md` says; the check is green or lists what to do |
| `npm run addons -- remove app-baseline` | The old page comes back exactly |
| Account pages | Not included by the add-on: add `...accountRoutes(site)`, `<AccountLink />` and the backend lines as `docs/APP_BASELINE.md` describes; then section 2's account steps pass |
| A session cookie from before the update | Still signs in (the missing start time counts as "very old"); the first "Sign out everywhere" ends it |

## 5. Limits you should know (not bugs)

- An unknown address still answers **200** with the "page not found" page (marked `noindex`). A real 404 status is not built; see `docs/DECISIONS.md`.
- The Content Security Policy is **report-only**: it never blocks anything. Turning it on is a later decision after reading the browser console reports.
- Visit counts, automatic front-end error reports and the baseline score on the teacher's project card are **not built** (see `docs/APP_BASELINE.md`).
- Notices are in the app only; no e-mail is sent.
- The Google sign-in, class storage and the pages you test here share one Cognito pool and the class-storage allowance; test with a project that has both switched on.

## 6. If something is wrong

| Symptom | Likely cause | What to do |
|---|---|---|
| Student sites look broken after `apply` | The new headers policy | In the plan, the headers policy should only gain `CustomHeadersConfig` items. Roll back with `git revert` of the phase C commit, `plan`, `apply` |
| `npm run check` blocks an existing new app | A core item is missing | Read the `fix:` line; or remove `"appBaseline": true` from `platform.json` to stop the check (tell the student why) |
| Account pages say "cannot keep your details yet" | Class storage is off for the project | Switch it on in the teacher page |
| Sign out everywhere does not end another browser | The other browser's page is cached; the session is read every 30 seconds | Wait a minute and reload |
| `/owner` says "Only the owner…" | The signed-in Google address is not in `class_forms.configure(...)` (case does not matter) | Add it, redeploy |
