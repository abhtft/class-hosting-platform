# The app baseline: the standard frame every student app has

Kit 2.20.0. The design and the reasons are in [future/APP_BASELINE_PLAN.md](future/APP_BASELINE_PLAN.md). This guide describes what is built. It is an add-on to the kit: nothing that existed before was removed or changed, and an app that never asked for the baseline (no `appBaseline` in `platform.json`) is not checked.

## What an app gets (phase A, the shell)

Every app made from the kit starts with a **shell**: the frame around its pages.

| Part | What it does |
|---|---|
| Header | App name and logo (links home), the links from `site.json`, the app's own buttons (sign-in bar, Feedback), a light/dark/system switch. `"header": "none"` hides it; the footer stays |
| Footer | Help, any extra links, the app name and contact e-mail |
| Skip link and `main` | "Skip to the content" for keyboard users; one `<main id="main">` that takes the focus after each page change |
| Routes | A tiny History-API router (`Router`, `Link`, `Routes`, `useRouter`): every page has its own address, Back works, a reload on `/help` works (the platform serves `index.html` for any address without a file ending) |
| Page not found | An unknown address shows it, with `noindex` so search engines leave it out (a real 404 status comes with phase C) |
| Crash screen | A page that crashes shows a calm message with **Try again** and **Report this problem**; nothing is sent unless the visitor presses Report (it goes to the app's feedback: the page address and the error text) |
| Messages | `useToast()`: "Saved", "Could not save" (errors are announced to screen readers) |
| Confirm | `useConfirm()`: an accessible dialog (Escape cancels, focus stays inside, the safe button has the focus) for anything that cannot be undone |
| Theme | `light`, `dark`, or match the device; kept in the browser, applied before the first paint |
| Page titles | `usePageMeta()`; `<Routes>` sets "Page · App name" and the description for each page |

## What an app gets (phase B, the standard pages and basics)

- **About, Privacy, Terms, Contact** (`src/LegalPages.tsx`, the student's own file) written from `site.json`: `owner`, `institute`, `dataKept` (what the app keeps about visitors), `contactEmail`, `audience.under18`. A page for people under 18 adds a plain paragraph and the advice to ask a parent or guardian. They are plain explanations, not legal advice; the teacher or institute remains responsible.
- **Footer links** to Help, About, Privacy, Terms and Contact, shown only for the pages the app really has.
- **Page title, description and link preview:** `index.html` has a description and Open Graph tags (the share picture is `og-image.png`, made by `npm run icons`); each page changes the title and the description for the browser tab and for search engines that run scripts. Link previews read the static tags in `index.html` (WhatsApp does not run scripts), so write the real name and description there too. (Phase C makes the share address absolute at publish.)
- **Interview:** the AI asks who made it, the contact e-mail and whether people under 18 could use it, and writes a "Baseline" block into `SPEC.md`.

## What the platform adds for every app (phase C)

These happen at publish and in the CloudFront headers, with nothing for the student to do. Only a page with the kit's share tags (`<meta property="og:...">`) is touched; a hand-made site or an older app is published exactly as uploaded, and a problem in this step never fails a publish.

| What | How |
|---|---|
| Absolute share picture | `og:image` `/og-image.png` becomes `https://<site>/og-image.png` (WhatsApp and other crawlers need a full address) |
| Canonical address, `og:url` | added for the home page when missing |
| `robots.txt` | written unless the app ships its own (allow all, plus the sitemap line) |
| `sitemap.xml` | written from the build's `_routes.json` (the header and footer links, the standard pages and the optional `"routes"` list in `site.json`); list every other public page in `"routes"` |
| Report this site | the footer links to the portal's public `report.html?site=<host>`; a report is saved for the teacher's Feedback tab (and e-mailed if an alert address is set). Not shown on localhost or when the portal address is not set |
| Headers on student sites | `Permissions-Policy` (payment, USB, serial, Bluetooth off), `Cross-Origin-Opener-Policy: same-origin-allow-popups`, and a **report-only** `Content-Security-Policy` (the browser console lists what it would block; nothing is blocked). A student's own header still wins |
| Enforced security policy (kit 2.21.0, EU16) | `npm run deploy` (`student/portal-deploy.mjs`) adds `<meta http-equiv="Content-Security-Policy">` right after the charset line of every built page of an app with `site.json`: the report-only text above plus `blob:` pictures and `media-src` for stored audio and video. Only the app's own scripts run. A page it would break (an inline script, a script, stylesheet or frame from another site (Google Fonts too since kit 2.23.0: fonts come from the lettering presets), `onclick="..."`, a `javascript:` link) is published **without** it, with a warning; a page with its own policy keeps it; `"strictSecurity": false` in `site.json` turns it off. When the teacher switches the lead card on, the publish step (`lambda/leads.py` `inject`) adds the card's address to `script-src`, and takes it out when the card goes off. The CloudFront header stays report-only, so hand-made sites and older apps are not affected |

**Not built yet: a real 404 status.** An unknown address still answers 200 with the "page not found" page (marked `noindex`). See DECISIONS.md.

## What an app gets (phase D, the account)

For an app whose visitors sign in (`npm run signin -- on`), the starter has a small account area. It needs class storage switched on to keep anything; without it the pages say so plainly (the backend answers `403 not_enabled`) and nobody is locked out.

| Page | What it does |
|---|---|
| `/account` Profile | name shown in the app, optional short "about you", and a switch for letting others see them (never offered when `audience.under18` is true) |
| `/account/settings` Settings | colour theme (kept on the server and applied on the next device), and **Sign out everywhere** (ends every older session of this visitor) |
| `/account/data` My data | **Download my data** (one JSON file: profile, settings, and every record saved with `save_for`) and **Delete my account** (confirmation, then removes it all and signs out) |
| `/account/delete-info` Delete your data | **Public** (works signed out, can be given to an app store): how to delete your account, what goes, and who to write to when you cannot sign in. Words come from `site.json` (`owner`, `contactEmail`, `audience.under18`). Linked from My data and the Privacy page. |

How it works: `backend/class_account.py` (Node: `class_account.mjs`) is a platform file served from `class_account.handle(event)` (the starter calls it right after `class_auth.handle`). It keeps four class-storage collections, **`account-profile`, `account-settings`, `account-owned`, `account-notices`** (hyphens: class storage does not allow a leading underscore). The visitor always comes from the signed-in session, never from the page. The pages are `src/platform/account.tsx`; they are private (`noindex`, not in the sitemap).

**Save a visitor's own records with `class_account.save_for(user, collection, id, value)`** (Node `saveFor`) instead of `storage.put`. It also remembers that the record belongs to the visitor, which is how download and delete find it. `forget_for` removes one. `npm run check` warns when a line names the user next to `storage.put` and nothing uses `save_for`.

**What "Delete my account" removes (kit 2.21.0, EU3).** In this order: every record on the visitor's list (`save_for` and `register`); then, in the `scan_collections` (default `feedback` and `forms-contact`), every older record whose `visitor` is this visitor's id (at most 1000 records read per collection); then this site's lead-card entries with the visitor's e-mail, through the platform (`class_storage.forget_visitor_leads`, `POST /v1/visitor/forget-leads`, this site only, 20 a day; a soft step: if the platform cannot do it the account is still deleted and the answer says `leads: null`); last the four `account-*` records. The answer is `{ok, removed, leads}`. Signed-in feedback (`backend/feedback.py`) and `class_forms` entries are now registered with `class_account.register(user, collection, id)` when they are saved. Anonymous feedback carries no visitor id, so it cannot be matched: the page tells such visitors to write to the owner.

Under 18: call `class_account.configure(under_18=True)` in the backend **and** set `audience.under18` in `site.json` (the check warns when they differ). The account then keeps no bio and no public profile.

"Sign out everywhere" works by a time floor kept in the visitor's settings: a session started before it is refused. The session cookie carries its start time (`iat`); a session cookie made before kit 2.20.0 has none, so it counts as started at time 0 and also ends the first time someone presses the button. The floor is read at most every 30 seconds per visitor and a storage problem never locks anyone out.

## What an app gets (phase F, forms, notices, owner view)

- **Notices.** The backend leaves a short message for a visitor with `class_account.notify(user_id, "Your answer was marked.")` (Node `notify`); the visitor sees it on `/account/notices`, and the header shows "Account (2)" while some are unread. The newest 50 are kept, 200 characters each. **No e-mail is sent** (owner decision D4: no e-mail in beta). Seeing the page marks them read.
- **A safe public form: `class_forms`** (`backend/class_forms.py`, Node `class_forms.mjs`, platform files). `POST /forms/<name>` with `{ fields: {...}, website: "" }`: the hidden `website` field is a honeypot (a filled one is answered "ok" and thrown away), up to 12 fields of 2000 characters (6000 in all), at most 5 entries an hour per visitor (signed in) or per internet address, saved in the class-storage collection `forms-<name>` with the time. Storage off answers `403 not_enabled`.
- **Enquiries for the team.** While the lead card is on for the site, an entry of the form `contact` with a phone number or an e-mail address also becomes a lead (`class_leads`, [LEADS.md](LEADS.md)); not in an app with `under_18=True`. Another form calls `class_leads.save(...)` after it kept its entry.
- **The Contact page form.** Set `"contactForm": true` in `site.json`: the Contact page shows a message form (`<ContactForm />` from `./platform`) and the Privacy page says the messages are kept. The form needs the backend's `class_forms` (the starter has it; an older app adds the same few lines as in phase D's step 4).
- **Owner view.** `class_forms.configure(owner_emails=["..."])` (Node `ownerEmails`) in the backend names who may read the entries; they sign in with that Google address and open **`/owner`** (private, `noindex`; link to it yourself). Nobody else, and nobody when the list is empty, can read them.
- Not built: forwarding form messages to the teacher's Leads tab (the lead card has its own consent wording; keep the two apart), an admin view of other visitors' accounts.

## Keeping posts kind (moderation, end user plan EU4)

For apps where visitors post (a guestbook, comments, shared notes). Kit file `backend/class_moderation.py` (Node `class_moderation.mjs`), a platform file.

- **Set up once.** `class_moderation.configure(owner_emails=["..."], post_collections=["comments"], under_18=False)` (Node `ownerEmails`, `postCollections`, `under18`). The starter calls it with empty lists, so nothing changes until the student names the collections.
- **Check on save.** `status = class_moderation.check(user, text)` before saving a post. A post with rude words (a short English, Hindi and Hinglish list plus the owner's own words, with look-alike letters such as `0` for `o` caught) is refused with `400 rude_words` "Please write this again without rude words." and is not saved. A blocked visitor gets `403 blocked`. Otherwise `check` answers `visible`, or `pending` on an under-18 app for a visitor the owner has not approved yet (and for a post with nobody signed in). Save the post with `"visitor"` and `"moderation": status` through `class_account.save_for`.
- **Filter on read.** `class_moderation.visible(rows, viewer)` drops hidden posts and posts by blocked visitors; a pending post shows only to its author. The owner sees everything.
- **Under-18 apps.** A new visitor's first post waits for the owner. One approval marks that visitor trusted (`moderation-trusted/<visitor>`), and their later posts show at once.
- **Owner page.** `/owner/moderation` (private, `noindex`, linked from `/owner`), with the same Google sign-in as the form entries: posts waiting, recent posts, Hide and Show, Block and Unblock visitor (with a confirm), and the owner's own word list. Backend `GET /moderation` and `POST /moderation/<action>` answer the owner only (401 signed out, 403 anyone else).
- **What it keeps.** One record `moderation/settings` (the owner's words and the blocked visitor ids, read once and cached 30 seconds) and one small record per approved visitor. No e-mail address and no text of a refused post is stored.
- **Not built:** automatic AI moderation, reports from visitors inside the app (the platform's Report link covers that), muting for a time.

**Reports about a site (teacher side).** A report sent from a site's "Report this site" link now keeps the site and the reason and starts as **open**. In the teacher portal's Feedback tab each report shows which project serves that address (by its own address, its public name or its custom domain) with **Take site offline…** (the existing offline action, after a confirm, restorable), **Acted on** and **Dismiss**; a closed report can be opened again. Route `POST /api/admin/feedback/{id}/status` with `{status: "open" | "acted" | "dismissed"}`.

## Where things live

```
frontend/src/platform/   platform files (including account.tsx: the account pages) (managed: a kit update keeps them current; do not edit)
frontend/src/site.json   the app's own details: name, description, language, contact e-mail, audience, header, nav, footer
frontend/src/App.tsx     the app's pages and routes
frontend/vite.config.ts  writes _routes.json for the sitemap (new apps)
frontend/src/LegalPages.tsx  About, Privacy, Terms, Contact (the student's own, from site.json)
```

`site.json` fields: `name`, `tagline`, `description`, `language`, `owner`, `institute`, `dataKept`, `contactEmail`, `audience.under18`, `header` (`"default"` or `"none"`), `nav` (list of `{label, path}`), `footer` (extra `{label, path}` links).

Add a page: add a route in `App.tsx` (`{ path: '/about', title: 'About', element: <About /> }`) and, if it belongs in the header, a link in `site.json`. A path ending `/*` matches everything below it. Change the look with the CSS variables `--app-accent`, `--app-radius`, `--app-border`, `--app-danger` in your own `styles.css`.

## What `npm run check` does

For an app with `"appBaseline": true` in `platform.json` (new apps have it; the add-on sets it):

| Result | Level | Meaning |
|---|---|---|
| `baseline-shell` | **error** (blocks the deploy) | `App.tsx` does not use `<AppShell>`, or `src/platform/` is missing |
| `baseline-404` | **error** | no `<Routes>` and no `<NotFound>`: an unknown address would show a wrong page |
| `baseline-site-json` | warning | `site.json` is missing or is not valid JSON |
| `baseline-meta` | **error** | no `<title>` in `index.html`, or an empty `description` in `site.json` |
| `baseline-lang` | **error** | `<html>` has no `lang` |
| `baseline-privacy` | **error** | no `/privacy` page (`...legalRoutes(site)` or your own route) |
| `baseline-site-name` | warning | `site.json` still has the starter's name "My class project" |
| `baseline-share-image` | warning | no `public/og-image.png` (run `npm run icons`) |
| `baseline-img-alt` | warning | an `<img>` without `alt` |
| `baseline-clickable-div` | warning | a `<div>` or `<span>` with `onClick` (use a `<button>` or `<Link>`) |
| `baseline-under18-mismatch` | warning | `configure(under_18=...)` in the backend and `audience.under18` in `site.json` disagree |
| `baseline-save-for` | warning | a line names the user next to `storage.put` and nothing uses `save_for` |
| `baseline-big-image` | warning | a picture in `frontend/` over 500 KB (the share and icon pictures are not counted) |
| `baseline-big-bundle` | warning | after a build, the JavaScript in `frontend/dist/assets` is over 800 KB |
| `security-blocked` | warning | something the enforced security policy would block: in `index.html` or `public/*.html` (an inline script, a script, stylesheet or frame from another site, `onclick="..."`, a `javascript:` link), or in `src/` (`eval`/`new Function`, a script loaded from another site, an `<iframe>` from another site). Checked whenever `site.json` exists |
| `security-off` | warning | `"strictSecurity": false` in `site.json`: the policy is not added |
| `security-ok` | ok | the policy will be added on the next deploy |
| `baseline-score` | info | "App baseline score: N of 9": the core five, the app name, the share picture, alt text and keyboard-friendly buttons, and speed, each counted once |

The owner chose "block a short core list, warn for the rest" (D1): the shell, the not-found page, the title and description, the language and the privacy page are the core five.

### What is deliberately not built (phase E)

- **Visit counts** (from CloudFront logs) need a new log bucket and a daily counting job: an AWS change plus a privacy decision. Not built; the owner decides when (plan section 9). Until then the Usage tab shows AI and storage use only.
- **Automatic front-end error reports** would send something from a visitor's browser without them pressing anything, which the Privacy page text does not promise. The crash screen already has "Report this problem" (the visitor chooses), and `npm run check` and the browser console cover the student's own testing. Not built.
- **The baseline score on the teacher's project card** needs the deploy tool to run `check` and upload the number: a portal API change. For now the score is printed by `npm run check` (and is in its `--json` output as `baselineScore`).

## An app made before kit 2.20.0

1. `npm run kit update` (brings `src/platform/`).
2. `npm run addons -- add app-baseline` (or the AI editor's `add_addon`). It adds `src/site.json` and `src/LegalPages.tsx`, sets `appBaseline`, and wraps the old page in `<AppShell>` as the home route, with the four standard pages beside it.
3. Change the old page's outer `<main>` to a `<div>` (the shell has the one `<main>`), move the old Help toggle into a `/help` route, split other screens into routes, then `npm run check`.
4. The account area (phase D) is not part of that add-on. After step 2 add `...accountRoutes(site)` to the routes and `<AccountLink />` to the header actions (both from `./platform`), and the starter's `class_account` lines to the backend (import, `class_account.handle(event)` after `class_auth.handle`, `class_account.configure(...)`); `npm run kit update` brings the helper file. The pages work once sign-in is on.
5. `npm run addons -- remove app-baseline` takes the edits out (lines you changed are kept); the kit's own shell files stay.

## For the AI editor

`AGENTS.md` has a section "The app baseline": keep the app inside `<AppShell>`, add pages as routes, never write a second header, footer, 404, theme switch or toast system, fill in `site.json` from `SPEC.md`, ask before removing a baseline part.
