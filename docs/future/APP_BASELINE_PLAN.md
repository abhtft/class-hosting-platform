# App baseline: the standard features every student app should have (plan)

**Status:** Building · phases A to G built (kit 2.20.0, live); still open: a real 404 status, visit counts, automatic error reports, the score on the project card. *(Checked 2026-12-18; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> **Status: phases A to G built (E without visit counts, automatic error reports and the score on the project card), except a real 404 status (kit 2.20.0, not released, not tried on real AWS); guide [../APP_BASELINE.md](../APP_BASELINE.md).** Written 2026-12-10 for the owner (teacher and super admin), who asked for the features that most production web apps share (a user profile, settings and the rest) to become standard in apps built from the starter kit, split into must-have and optional, in phases, to be scheduled before the beta release. It is an **add-on**: it removes or changes no existing feature (Help and Feedback, sign-in, class storage, installable apps, add-ons, leads, Playground all keep working as they are). Kit changes wait for a release, and the few AWS changes (section 9) go through the owner's laptop plan and apply. Open choices are in section 11, each with a recommended answer. When built, the behaviour moves to `STUDENT_KIT.md`, `SIGN_IN.md`, `ADDONS.md` and `DECISIONS.md`, and this file becomes a design note.

## 1. The short answer

A student app today has a strong *engine* (hosting, a backend, the class AI, Google sign-in, storage, books, agents) and a thin *shell*. What a visitor touches first, and what a reviewer checks first, is the shell: a real page title and share preview, a 404 page, a header and footer with About, Privacy and Contact, a profile and a settings page once people sign in, a way to download or delete their data, a dark mode, readable on a phone, quick to load, and safe headers. Production sites have those by default; ours have them only if the student thinks of them.

The plan makes the shell standard in three ways, the same way Help and Feedback became standard:

1. **The kit ships an app shell** (header, footer, pages, routing, 404, error screen, toasts, theme, page titles) as a **kit-managed module**, so every new app gets it and a kit update improves every app. The student fills in content, never plumbing.
2. **Account pages come with sign-in**: when sign-in is on, the shell adds **Profile**, **Settings** and **My data** (download, delete) backed by a new managed helper `class_account` on class storage.
3. **The platform does what only the platform can**: real 404 status codes, `robots.txt` and `sitemap.xml` at publish, stronger security headers, a "report this site" link, and privacy-friendly visit counts, so every site gains them without the student doing anything.

`npm run check` then checks a short **baseline list** and the teacher sees a **baseline score** per project, so "industry level" becomes something measured, not hoped for.

## 2. What production web apps typically include (research, 2026-12-10)

Sources checked: OWASP ASVS 5.0 (2025), WCAG 2.2 (W3C Recommendation) and the European Accessibility Act (in force since 28 June 2025, which points at WCAG 2.1 AA through EN 301 549), Google's Core Web Vitals (good = LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1, measured at the 75th percentile), and India's Digital Personal Data Protection (DPDP) Rules 2025, notified 14 November 2025 with a 12 to 18 month phased rollout (consent-manager, notice and consent duties land in the later phases, so roughly by May 2027). The table is the common baseline across those standards and across how mainstream SaaS and content sites are built.

| Area | What "industry level" means |
|---|---|
| Identity | Sign in with a trusted provider, sign out, session expiry, no password handling of your own |
| Profile | Display name, picture, short bio or role; the person can edit what others see |
| Settings | Theme (light, dark, system), language, notification choices, privacy choices; saved per person |
| Data rights | Download my data, delete my account, see what is stored and why (DPDP, GDPR) |
| Legal and trust | Privacy notice, terms, about, contact; consent before non-essential tracking; age or guardian check where minors may use it |
| Navigation | Header, footer, clear page structure, a 404 page, a friendly error screen |
| Feedback to the person | Loading, empty and error states; toasts for "saved" or "failed"; confirmation before destructive actions |
| Notifications | An in-app list of things that happened; e-mail for the important ones (optional) |
| Discoverability | Per-page title and description, Open Graph and share image, canonical URL, `robots.txt`, `sitemap.xml`, real 404 status |
| Accessibility | WCAG 2.2 AA: keyboard use, visible focus, contrast, labels, alt text, skip link, `lang`, reduced motion |
| Performance | Core Web Vitals in the good range; small bundles, sized and compressed images, fonts self-hosted |
| Security | HTTPS and HSTS, CSP, `nosniff`, referrer and permissions policies, input validation, rate limits, bot protection on public forms (ASVS level 1) |
| Observability | Page-view counts without tracking people, front-end error reports, a health check, an abuse contact |
| Internationalisation | Text kept out of code, at least the site's main language plus one more where the audience needs it (English and Hindi here) |

## 3. What already exists, and the gap (checked in the repo, 2026-12-10)

**Exists** = built and on by default or one switch away; **Partial** = some of it, or only as advice; **Missing** = nothing yet.

| # | Feature | Today | Where | Status |
|---|---|---|---|---|
| 1 | Sign in with Google, sign out, 7-day session | Built (Cognito, `class_auth`, `AuthBar`) | `docs/SIGN_IN.md` | **Exists** |
| 2 | Help page and Feedback button, enforced by `npm run check` | Built | `HelpPage.tsx`, `FeedbackButton.tsx` | **Exists** |
| 3 | Favicon, logo kit, installable app (manifest, icons) | Built | `LOGO.md`, `tools/icons.mjs`, `installable-app` add-on | **Exists** |
| 4 | HTTPS, HSTS, `nosniff`, referrer policy on student sites | Built | `template.yaml` `StudentSitesHeadersPolicy` | **Partial**: no CSP, Permissions-Policy or COOP |
| 5 | Friendly API errors in the page | `ApiError` with a friendly message | `api.ts` | **Partial**: no error screen if a component crashes |
| 6 | Loading, empty, error states; forms; accessibility; responsive | Skills (advice for the AI) | `tools/addons/skills/*.md` | **Partial**: advice, not components, not checked |
| 7 | Light and dark | `color-scheme: light dark` follows the system | `styles.css` | **Partial**: no switch, no saved choice |
| 8 | Header, navigation, footer, several pages | One page with a top bar; client-side routing allowed, no router | `App.tsx` | **Partial** |
| 9 | 404 page and real 404 status | Every path without a dot returns `index.html` with 200 (SPA fallback) | `RouterFunction`, `custom-domain/spa-fallback.js` | **Missing**: no 404 page, search engines see "soft 404s" |
| 10 | Page title, description, Open Graph, share image, canonical | Fixed title "My class project" | `frontend/index.html` | **Missing** |
| 11 | `robots.txt`, `sitemap.xml` | None | | **Missing** |
| 12 | Profile page | None | | **Missing** |
| 13 | Settings page (theme, language, notifications, privacy) | None | | **Missing** |
| 14 | Download my data, delete my account (for the app's visitors) | None. FUTURE section 1 item 6 covers erasing a **student**, not a visitor | | **Missing** |
| 15 | Privacy notice, terms, about, contact page | Help page asks the student to say what is stored | `HelpPage.tsx` | **Partial**: no standard pages, no template text |
| 16 | Consent before non-essential tracking; age or guardian check | Lead card asks for consent (PR #22, unmerged) | `lambda/lead_widget.js` | **Partial**: only for leads |
| 17 | Toasts, confirm dialogs | None | | **Missing** |
| 18 | In-app notifications | None | | **Missing** |
| 19 | E-mail to visitors (verification, notices) | Not possible by design; the interview tells students so | `INTERVIEW.md` step 6 | **Missing** (optional, section 11 D4) |
| 20 | App owner's admin view (the student sees their own app's users and content) | None; the teacher sees platform data only | | **Missing** |
| 21 | Rate limits and bot protection | API Gateway throttle per platform; feedback route limits per visitor; leads honeypot | `template.yaml`, `feedback.py` | **Partial**: no helper for the student's own public forms |
| 22 | Visit counts for a site | None (Usage tab counts AI and storage, not visits) | | **Missing** |
| 23 | Front-end error reports | Traces cover the backend and AI | `docs/TRACE_SCHEMA.md` | **Partial** |
| 24 | Health check | `/api/health` in the starter | `backend/app.py` | **Exists** (no status page) |
| 25 | Abuse report link | Planned | FUTURE section 1 item 7 | **Missing** |
| 26 | Performance budget and Core Web Vitals check | Vite build, CloudFront compression, HTTP/3 | | **Partial**: nothing measures or warns |
| 27 | Two languages | `lang="en"` only | | **Missing** |
| 28 | Offline use | Installable, no service worker | FUTURE section 8 | **Missing** (optional) |

## 4. Must-have and optional

**Must-have (M)** = before beta; a visitor or reviewer would call the app unfinished without it. **Should (S)** = in beta, can follow shortly after. **Optional (O)** = an add-on a student picks when the app needs it.

| Tier | Feature | Who builds it | Notes |
|---|---|---|---|
| M | App shell: header with app name and logo, nav, footer (About, Privacy, Terms, Contact, Help, Report), main landmark, skip link | Kit (managed) | Content from a student-owned `site.json` |
| M | Small router with a **404 page** and per-page titles | Kit (managed) | No new package: about 60 lines, History API |
| M | Real 404 status for unknown pages | Platform (publish writes a route list; router function uses it) | Section 5 |
| M | **Error screen** (React error boundary) with a "Try again" and "Report problem" | Kit (managed) | Sends nothing unless the visitor presses Report |
| M | SEO and share basics: per-page title and description, Open Graph tags, share image made from the logo, canonical URL | Kit + `npm run icons` | `robots.txt` and `sitemap.xml` made at publish |
| M | **Privacy notice, Terms, About, Contact** pages from a template, filled from `SPEC.md` and the project | Kit (template text, student-owned once written) | Plain words; names the student, the teacher's institute, what is stored, how to delete |
| M | Theme switch: light, dark, system; saved | Kit (managed) | `localStorage`, or the profile when signed in |
| M | Toasts and a confirm dialog | Kit (managed) | Accessible (`role="status"`, focus trap) |
| M | Accessibility baseline: skip link, focus style, `lang`, reduced motion, labelled controls, checked by `npm run check` | Kit | WCAG 2.2 AA is the target |
| M | When sign-in is on: **Profile** (name, picture, short bio, who can see it) | Kit + `class_account` | Data in class storage under the visitor's id |
| M | When sign-in is on: **Settings** (theme, language, notification choices, privacy choices) | Kit + `class_account` | Same record |
| M | When sign-in is on: **My data**: download as JSON, delete my account | Kit + `class_account` | Deletes every record the helper knows is the visitor's (section 6) |
| M | Security headers: add CSP (report-only first), Permissions-Policy, COOP | Platform (`StudentSitesHeadersPolicy`) | AWS change, section 9 |
| M | Report this site link and page | Platform | Closes FUTURE section 1 item 7 |
| S | Privacy-friendly visit counts per site and page (no cookies, no ids) on the student page and teacher Usage tab | Platform | From CloudFront standard logs or a tiny beacon; section 7 |
| S | Front-end error reports to the student's traces | Kit + platform | Only error type, page and kit version; never page content |
| S | Performance budget in `npm run check`: bundle size, image size, font count | Kit | Warns; Lighthouse in CI is optional |
| S | Form helper with validation, honeypot and a per-visitor rate limit (`class_forms`) | Kit (managed) | Contact form uses it; can feed the lead store if leads is on |
| S | Age or guardian line for apps whose audience may be under 18 | Kit | Text only; no ID checks (section 6) |
| S | In-app notification list (bell) | Kit + `class_account` | Stored per visitor, capped, 30-day TTL |
| S | App owner view: the student sees their own app's signed-in visitors (masked e-mail), feedback, and can remove a visitor | Kit page behind an owner check + platform | Owner = a project member signed in with the same Google account |
| S | **Baseline score** per project in the portal | Platform | From the `check` result uploaded at deploy |
| O | Second language (English and Hindi) with a language switch | Add-on `two-languages` | Text moved to `src/text/<lang>.json` |
| O | Offline shell (service worker) | Add-on `offline` | Never caches private data |
| O | Search within the app | Add-on skill | Client-side over the app's own content |
| O | First-run tour or onboarding hints | Add-on skill | |
| O | E-mail notices to visitors | Platform (SES) | Only if the owner picks it (D4) |
| O | Roles beyond owner and visitor (editor, moderator) | `class_account` option | Only on request |
| O | Lighthouse CI in the deploy workflow | Kit workflow option | Adds about a minute to a deploy |
| O | Cookie or tracking consent banner | Kit component | Needed **only** if an app adds non-essential tracking (Meta pixel, Google Analytics). The baseline itself uses only the essential sign-in cookie, so it needs no banner |
| Out | Passwords, magic links, two-factor | | Sign-in stays Google only (FUTURE section 7 A7) |
| Out | Payments | | The interview already says the platform does not take payments |

## 5. How it is delivered without touching the student's own code

The kit already separates **managed** files (refreshed by a kit update) from the **student's** files (never edited by an update). The baseline uses that split:

```
frontend/src/platform/        managed, new: shell, router, 404, error screen, toasts, theme, account pages, seo helper
frontend/src/site.json        student's: app name, pages and nav, footer links, contact, audience (under 18?), languages
frontend/src/pages/legal/     student's: Privacy.md, Terms.md, About.md, written from templates on first run, then theirs
backend/class_account.py|mjs  managed, new: profile, settings, notifications, export and delete
backend/class_forms.py|mjs    managed, new (S): validation, honeypot, rate limit
```

- **New apps** (kit release N): the template's `App.tsx` mounts `<AppShell>` and puts the student's existing pages inside it. Help and Feedback move into the shell's header (still present, so the current check still passes).
- **Existing apps**: an add-on `app-baseline` (same pattern as `sign-in` and `installable-app`) adds the shell with a few short edits to `App.tsx` and `main.tsx`; if the files differ too much it changes nothing and prints the steps. `npm run addons -- remove app-baseline` takes it out.
- **Styling**: the shell uses CSS variables (`--app-accent`, `--app-radius` ...), so it takes the logo kit's colours and works with Pico CSS or the student's own CSS.
- **AI rules**: `AGENTS.md` gains a "Baseline" section: keep the shell, add pages through `site.json`, never write a second header, 404 or theme switch; fill the legal pages in plain words from `SPEC.md`; ask before removing any baseline page. `INTERVIEW.md` asks one more question: "Could people under 18 use it?"
- **`SPEC.md`** gains a short "Baseline" block (audience age, contact, languages), so the legal pages and the age line are written from it.

## 6. Account data: profile, settings, my data

- **Store**: class storage, under fixed collections the helper owns: `_profile`, `_settings`, `_notices`, plus an index `_owned/<visitor id>` that lists every `(collection, id)` the student's own code saved for that visitor through `class_account.save_for(user, collection, id, value)`. The leading underscore keeps them apart from the student's collections.
- **Download my data**: JSON of the profile, settings, notices and every record in the owned index. **Delete my account**: removes all of those, then signs the visitor out, with a confirm step and a one-line receipt. Records the student saved without `save_for` are not found; `npm run check` warns when a route uses `current_user` and `storage.put` without `save_for`.
- **When class storage is off**: settings fall back to `localStorage`, profile and My data say "this app keeps nothing about you on the server", which is then true. Decision D2 covers this.
- **Minors**: DPDP treats under-18s as children and asks for verifiable parental consent before processing their data. The platform cannot verify anyone; the baseline therefore, for apps marked "may be used by under-18s", stores the least (no bio, no public profile, profile private by default) and shows the guardian line. This is guidance, not legal advice; the teacher's institute remains responsible.
- **Session**: unchanged (7-day signed cookie). "Sign out everywhere" needs a session version per visitor in `_settings`; `class_auth` checks it. Small, but it changes a managed helper, so it is listed in phase B.

## 7. What the platform adds for every site

| Item | How | AWS change? |
|---|---|---|
| Real 404 | At publish, `app.py` writes `sites/<slug>/_routes.json` (from `site.json` pages, or "all" if absent). The router function keeps the SPA fallback for listed routes and serves `/404.html` with status 404 for others. Sites without the file behave exactly as today | Router function code (in `template.yaml`) and `custom-domain/spa-fallback.js` |
| `robots.txt`, `sitemap.xml` | Written at publish from the routes and the site's host, unless the student ships their own | No |
| Security headers | Add `Content-Security-Policy-Report-Only` (self, the platform's API, Google sign-in, the lead script host), `Permissions-Policy` (camera, mic, geolocation off unless the site asks), `Cross-Origin-Opener-Policy: same-origin-allow-popups`. Enforce CSP after one term of reports. Keep `Override: false` so a student's own header wins, as today | `StudentSitesHeadersPolicy` |
| Report this site | `/report` on the portal, linked from every site footer; goes to the alert topic and the Requests tab | One route; no new resource |
| Visit counts | CloudFront standard logs to a bucket with a 30-day expiry, counted daily by the existing job runner per site and path; no IPs or ids kept in the result | A log bucket and a log setting on `Distribution` (recommended), or a 1 KB beacon to a new endpoint (alternative, D5) |
| Baseline score | `portal-deploy.mjs` sends the `check` summary with the upload; the teacher's project card shows "Baseline 14/16" with the misses | No |

## 8. Phases

Each phase is one PR (or two where kit and platform are split), merged in order with CI green, with HANDOFF.md updated.

| Phase | What | Kit release? | AWS change? | Done when |
|---|---|---|---|---|
| **A. App shell** (M) | `frontend/src/platform/`: shell, nav, footer, router, 404 page, error boundary, toasts, confirm, theme switch, page titles; `site.json`; template `App.tsx` uses it; `app-baseline` add-on for old apps; AGENTS.md "Baseline" rules; `check` items for shell, 404, `lang`, title and description | Yes (minor) | No | A fresh kit app and an upgraded 2.19 app both show the shell; `check` passes; keyboard-only walk-through and axe scan clean |
| **B. Legal, SEO, accessibility** (M) | Legal page templates and the interview question; meta and Open Graph helper; share image from `npm run icons`; skip link, focus, reduced motion; `check` reads them | Yes (minor) | No | A published test site scores 90+ on Lighthouse accessibility and SEO; a link pasted in WhatsApp shows the title and image |
| **C. Platform for every site** (M) | `_routes.json` and real 404; `robots.txt` and `sitemap.xml`; header policy additions (CSP report-only); `/report` page; footer link | No | **Yes**: router function, `spa-fallback.js`, headers policy | Unknown paths answer 404 with the site's page; known routes still work on reload; securityheaders-style scan shows the new headers; old sites unchanged |
| **D. Account pages** (M) | `class_account` (Python and Node), Profile, Settings, My data (download, delete), `save_for`, the storage-off fallback, under-18 defaults; sign out everywhere in `class_auth` | Yes (minor) | No | A signed-in test visitor edits a profile, downloads JSON, deletes the account, and nothing of theirs remains in storage (test covers it) |
| **E. Quality signals** (S) | Visit counts; front-end error reports; performance budget in `check`; baseline score on the teacher card and student page | Yes (patch) | **Yes** if logs are chosen (bucket, distribution logging) | The teacher sees visits and a baseline score for every project; a 2 MB image triggers a warning |
| **F. Engagement** (S) | `class_forms` and a Contact page using it (feeds leads if on); in-app notices (bell); app owner view | Yes (minor) | No | A contact message reaches the owner view; spam with a filled honeypot is dropped |
| **G. Optional add-ons** (O) | `two-languages` (English, Hindi), `offline`, search and onboarding skills, Lighthouse CI option; e-mail only if D4 says so | Catalogue only | Only for e-mail (SES) | Each add-on adds and removes cleanly on a fresh kit, like the current ones |

**Before beta**: A to D. **During beta**: E and F. **Any time**: G. A and B do not depend on C, so the kit work can start while the owner schedules the laptop apply for C.

## 9. What changes in AWS (for the laptop plan and apply)

Only phases C and E, and G if e-mail is chosen. Nothing here is applied from a cloud session.

- **C**: `RouterFunction` code (route list lookup and 404), the multi-tenant `spa-fallback.js` (same logic for custom domains), `StudentSitesHeadersPolicy` (add CSP report-only, Permissions-Policy, COOP; plus a custom header entry for the report-only policy). No new IAM permissions.
- **E** (if logs): one S3 bucket with a 30-day lifecycle and log delivery for `Distribution`; read permission on that bucket for the job runner.
- **G** (only if D4 = e-mail): SES identity for the platform's domain, out of the SES sandbox (an AWS support request), `ses:SendEmail` limited to that identity for one function, and a daily cap.

## 10. Effort and cost

- Phases A, B, D: mostly kit code and tests, about 1,500 to 2,000 lines with tests; no running cost.
- Phase C: small code, one apply; CloudFront function invocations are already paid for each request, no new cost.
- Phase E: log storage for a class is cents per month; the counting job runs once a day.
- SES (optional): USD 0.10 per 1,000 e-mails, but the sandbox exit and bounce handling are the real cost.

## 11. Decisions for the owner

| # | Question | Recommended | Alternatives |
|---|---|---|---|
| D1 | How strict is `npm run check` about the must-haves? **Decided by the owner 2026-12-10.** | **Block a short core list** (shell present, 404 page, title and description, `lang`, privacy page linked) like Help and Feedback today; warn for the rest | Warn only during beta; or block every must-have |
| D2 | Where do profile and settings live? **Decided by the owner 2026-12-10.** | **Class storage**, with a `localStorage` fallback and an honest note when storage is off | Switch class storage on automatically whenever sign-in is turned on (one fewer teacher step, more stored data) |
| D3 | Is the shell kit-managed or student-owned? | **Managed core** (`frontend/src/platform/`) with student-owned content (`site.json`, legal pages), so a kit update fixes every app | Copy the shell into the student's files (fully editable, but never updated) |
| D4 | E-mail to visitors? | **Not in beta**: in-app notices only; reconsider after the pilot | SES in phase G with a daily cap |
| D5 | Visit counts from where? | **CloudFront logs** (nothing added to the page, no cookies) | A tiny beacon script (live numbers, one more endpoint) |
| D6 | Legal page wording | **Platform template in plain English** naming the student, the teacher's institute and what is stored, reviewed once by the owner | The owner supplies the institute's own text |
| D7 | Enforce CSP or report only? | **Report only for one term**, then enforce with the student's own header able to override | Enforce from the start |

D1 and D2 were decided by the owner on 2026-12-10, both on the recommended answer: `check` blocks the core five and warns for the rest; profile and settings live in class storage with the `localStorage` fallback. D3 to D7 run on the recommended answer unless the owner says otherwise.

## 12. Risks and honest notes

- **Shell versus the student's design**: a managed header can clash with a creative design. Mitigation: the shell can be set to `"header": "none"` in `site.json` as long as the student renders `<BaselineLinks />` somewhere, which `check` looks for.
- **Delete my account is only as good as `save_for`**: data saved another way is not found. The check warning and the AI rule reduce the gap; the docs say it plainly.
- **Legal text is not legal advice**. The template makes the notice honest and plain; it does not make an institute compliant with DPDP on its own.
- **Real 404 depends on the route list**: a site whose routes are built at run time (for example `/post/123`) must declare a pattern (`/post/*`) in `site.json`, or get today's fallback. Default for sites without a list stays today's behaviour, so nothing breaks.
- **CSP can break sites** that load scripts from other hosts; that is why it starts as report-only and the reports go to the student's traces.

## 13. Not in this plan

Payments, passwords or other sign-in methods, live chat between visitors, push notifications to phones, a content management system, and a platform-wide visitor account shared across apps (each app keeps its own data, as today).
