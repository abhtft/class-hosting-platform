# Mobile-friendly portals and "install as app" for the platform itself

> **Archived 2026-12-13.** Built: P1 to P6 (portal install support) are on main. What is true today: [INSTALLABLE_PLAN.md](../../INSTALLABLE_PLAN.md), [future/UPDATE_STRATEGY_PLAN.md](../../future/UPDATE_STRATEGY_PLAN.md). Kept as the record of what was decided and why; git keeps the history.

Status: P1 to P6 built on `main` (not pushed, not deployed). Owner decisions in section 8 were answered: one install app, no offline, Traces and Storage use the same phone layout, work on `main`, reuse the kit icon. Still open: P0 screenshots at 320/375/768px, P7 real phone check, P8 deploy.
Scope: the two portal pages served from CloudFront (`web/teacher.html`, `web/student.html`) plus the landing page (`web/index.html`) and help page (`web/help.html`). Not in scope: the student sites the kit builds (already have install support in `starter/template/frontend/public/install.js`, released in 2.6.0).

## 1. What exists today (audit of the code)

| Area | Finding | Where |
|---|---|---|
| Viewport | All four pages have `<meta name="viewport" content="width=device-width, initial-scale=1">`. Good base. | `web/*.html` |
| Shared styles | One stylesheet, 309 lines, with responsive rules at 600px, 680px and 760px. The student page already has 44px touch targets and 16px input font (stops iOS zoom). | `web/shared.css` |
| Teacher tabs | 11 tabs (Projects, Student view, Requests, Feedback, Storage, Library, Traces, Files, Google, Worker, Usage) in a wrapping flex row. On a phone this becomes 3-4 rows of tabs above the content. Biggest mobile problem. | `web/teacher.html` lines 37-49 |
| Teacher top bar | Title plus 5 buttons (Help, feedback, New project, Refresh, Sign out) in a wrapping row. Crowded at 375px. | `web/teacher.html` lines 25-33 |
| Teacher lists | Rows are CSS grids (`.srow` 6 columns, `.urow` 3 columns, `.pview-row` 4 columns). They collapse at 760px, but only some rows are tested on phones. | `web/shared.css` 193-197, 232-241 |
| Touch targets | 44px minimum applies to `.student-page` only. Teacher buttons are about 30-36px high. | `web/shared.css` 295-298 |
| Dialogs and drawer | Drawer is full width under 760px (good). Dialogs are `min(420px, 100vw - 32px)` (good). | `web/shared.css` 88, 205, 242 |
| Upload (student) | Drag-and-drop drop zone is the main upload path. Drag-and-drop does not work on phones; a plain file button must be the main path there. | `web/student.html` lines 49-73, `web/student.js` |
| Install (portals) | None. No `manifest`, no `apple-touch-icon`, no `theme-color`, no service worker. Only an inline SVG favicon. | all `web/*.html` |
| Install (kit) | Already built: `manifest.webmanifest`, 192/512 icons, `apple-touch-icon.png`, `install.js` (about 60 lines, no caching, no service worker). This is the pattern to reuse. | `starter/template/frontend/public/` |
| Hosting | CloudFront routes `/teacher` to `teacher.html`, `/student` to `student.html`, root to `index.html`. A manifest must be served as `application/manifest+json` (check the S3 upload content-type mapping). | `template.yaml` ~799-1819 |
| Tests | Static page tests exist: `tests/test_portal_help.mjs`, `tests/test_student_view_pages.mjs`, `tests/run.mjs` includes shared.css. Good place for new checks. | `tests/` |

## 2. Principles

1. **Same pages, same URLs.** No separate mobile site. Use CSS and small markup changes; the desktop layout must not change.
2. **No caching of private data.** Keep the existing rule from `docs/INSTALLABLE_PLAN.md`: no service worker in this phase, nothing from the backend or any token is stored. Offline stays a later decision.
3. **Plain JavaScript, no framework.** Matches the existing portal code.
4. **Test on the real AWS test bed first.** Per owner rule, any change that may differ on real AWS is run on `test_claude` (`D:\Github_Codes\claude_test`) before the live platform.
5. **Each phase has a "done" check** (section 6).

## 3. Mobile UI work (teacher and student)

### 3.1 Teacher dashboard
- **M1. Tabs become one horizontal strip.** `overflow-x: auto`, `flex-wrap: nowrap`, `scroll-snap-type: x proximity`, sticky under the top bar on phones. Keep the badges visible. Hide scrollbar but keep it usable by touch.
- **M2. Top bar condenses.** Under 680px: brand on one line; Help, feedback, New project in a row; Refresh and Sign out move into a small "More" menu (one `<details>` element, no JS framework). 
- **M3. Summary tiles.** Two columns under 680px (`repeat(2, 1fr)`), one column under 360px. Tile value font size reduced slightly.
- **M4. Toolbar.** Search full width, the two selects in one row below. 
- **M5. Lists.** Keep the grid rows that already collapse (`.srow`, `.urow`, `.pview-row`); check each at 375px and 390px and fix any overflow. Long project names and URLs must wrap (`word-break`).
- **M6. Touch targets.** Apply the 44px minimum to all buttons and tabs under 680px (today only the student page has it). Make the `.link-button` and `.icon-button` tap areas 44px.
- **M7. Traces and Storage tabs.** These show dense tables or graphs. Under 680px, show a short note "best on a computer" plus the key numbers only, or make the table horizontally scrollable inside its own box. Decide per tab (owner input, section 8).

### 3.2 Student page
- **S1. Upload on phones.** Show a large "Choose folder or zip" button as the main action under 680px. Keep drag-and-drop for computers. Note: folder picking on Android Chrome works; on iPhone the picker supports zip files only (check before promising "folder"). 
- **S2. Guide.** `How to prepare your upload` stays a `<details>` element; check the list wraps at 375px.
- **S3. Sign-in card.** Already good. Verify the Google button and token field at 320px (smallest common phone).

### 3.3 Landing, help and sign-in pages
- **L1.** `index.html` (max-width 560px) and `help.html` (140 lines): check at 320px, 375px, 768px. Fix any overflow of code blocks (`pre`, `code`) with `overflow-x: auto`.
- **L2.** Teacher sign-in card (`max-width: 380px` inline): fine on phones; check the inline `style` does not force a left margin problem at 320px.

### 3.4 Global rules
- **G1.** Add a `@media (max-width: 680px)` block in `web/shared.css` for touch sizes, one place only (avoid per-page CSS).
- **G2.** Respect `prefers-reduced-motion` (already present) and dark mode (already present).
- **G3.** Check text does not go below 16px for inputs on all pages (student page already does; teacher inputs are 15px inherited, so fix).
- **G4.** Check `dialog` content does not need horizontal scroll at 320px.

## 4. Install as app (PWA) for the two portals

### 4.1 What the owner gets
| Visitor | Result |
|---|---|
| Android Chrome / Edge | "Install app" button (shown only when the browser offers it) |
| iPhone Safari | "Add to Home Screen" steps (Safari has no install API) |
| Desktop Chrome / Edge | install icon in the address bar |

### 4.2 Files to add (portal only)
- `web/manifest.webmanifest`: name "Student Deploy", short_name "Deploy", `start_url` "/", `display` "standalone", `theme_color`, `background_color`, icons 192 and 512 (any + maskable).
- `web/icons/icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (180px). Reuse the kit icons first; a platform-specific icon is optional.
- `web/install.js`: copy of the kit's `install.js` (same behaviour, same rules). Keep the two files in sync with a test (section 5), not by sharing code across the kit and the portal.
- `<link rel="manifest">`, `<link rel="apple-touch-icon">`, `<meta name="theme-color">`, `<meta name="apple-mobile-web-app-capable">` and `<script src="install.js" defer>` added to `teacher.html`, `student.html`. Optional for `index.html` and `help.html`.

### 4.3 Shortcuts (only if owner wants two entries)
- `manifest.shortcuts`: "Teacher dashboard" (`/teacher`) and "Student" (`/student`). Android shows them on long-press. Owner decision (section 8).

### 4.4 Rules that stay
- No service worker, no caching of pages or API calls (matches the kit rule).
- No new permission, no push notifications, no location or camera.
- Installing is always the visitor's tap.
- Teacher token and student token never go into the manifest, the install script or local storage.

### 4.5 Hosting checks
- Manifest content type `application/manifest+json` (set in the S3 upload step or CloudFront behaviour). Verify with `curl -I` on `test_claude`.
- The new files are added to the portal build list that gets uploaded (find the upload list in the deploy script before editing).
- CloudFront cache: after the deploy, invalidate `/manifest.webmanifest` and `/install.js` (the teacher's sites use the same distribution; check the invalidation rules, cost is negligible).

## 5. Tests to add (fast, deterministic)

Add to the existing static test style (`tests/test_portal_help.mjs` pattern):
1. Every portal page has the viewport meta.
2. `manifest.webmanifest` parses as JSON, has name, start_url, display `standalone`, icons 192 and 512 with files that exist.
3. `install.js` in `web/` is identical to the kit copy except for the header comment (guards drift).
4. No `serviceWorker` string in any portal file (guards the no-cache rule).
5. `install.js` does not write to `localStorage`, `sessionStorage` or `document.cookie`.
6. Every `<button>` and `.btn` in `shared.css` under the 680px block has `min-height: 44px` (or a stated exception).
7. `shared.css` mobile block exists for the tabs strip (`overflow-x: auto`).

Browser checks (manual, once per phase): see section 6.

## 6. Phases and "done" criteria

| Phase | Work | Done when |
|---|---|---|
| P0 Audit | Screenshots of teacher dashboard, student page, help and index at 320, 375, 768 px in the built-in browser (`preview_start` with the portal URL on test_claude) | List of overflow and tap-target issues saved in this file (section 9) |
| P1 Teacher mobile | M1-M7 | Dashboard usable at 375px: tabs scroll, no horizontal page scroll, every button 44px |
| P2 Student mobile | S1-S3 | Upload works with the file button on a phone-size viewport; sign-in fits 320px |
| P3 Landing and help | L1-L2, G1-G4 | No overflow at 320/375/768 on the four pages |
| P4 PWA files | 4.2-4.5 | Manifest valid, icons load, install button appears in Chrome desktop emulation |
| P5 Tests | section 5 | `node tests/run.mjs` passes; new checks included |
| P6 Docs | update `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (no service worker, shortcuts choice), `docs/RUNBOOK.md` (how to test install on a phone), `CHANGELOG.md`, help page text | A new person can find what changed and how to test it |
| P7 Real device | Android Chrome install; iPhone Safari Add to Home Screen; both on test_claude | Results recorded in `docs/DEPLOY-LOG.md` |
| P8 Deploy | Only after owner yes; log in `docs/DEPLOY-LOG.md`; test_claude first | Live portal checked on one phone |

Full live test run once, after P7 (per the owner's process rule).

## 7. Cloud session readiness

- The cloud session clones GitHub. It needs this work pushed (or on a pushed branch) to see it. Local `main` has unpushed commits; push is the owner's decision.
- Real-phone checks cannot run in a cloud session. Those stay with the owner (P7).
- Browser checks can run in the cloud session only if the built-in browser or a preview server is available there; otherwise use the static tests in section 5.

## 8. Owner decisions needed

1. **One install or two?** One portal app (start at `/`, shortcuts for Teacher and Student) is recommended. Two separate apps would need two manifests and two icons.
2. **Offline support now?** Recommended: no, keep the no-service-worker rule until a teacher asks.
3. **Traces and Storage on phones (M7):** short summary plus "best on a computer" note, or horizontally scrollable tables?
4. **Branch rule.** Global rules say `feat/<task>` in a worktree; the owner's memory says work on `main` and commit there. Which one for this task?
5. **Icon.** Reuse the kit icon (fast) or a new portal icon (more work, clearer brand)?

## 9. Audit log (fill in during P0)

| Page | Width | Issue | Fix item |
|---|---|---|---|
| (to fill) | | | |

## 10. Risks

- Tabs strip hides the Traces and Google tabs off-screen on small phones; users may not notice them. Mitigation: a visible "more" hint or a count badge.
- iOS does not show the install button; teachers must explain the three steps. The help page must say so.
- CloudFront cache may serve old `shared.css` for a while after deploy; invalidate it in the deploy step.
- Changing `shared.css` affects the student sites? No: the kit has its own copy of the styles, but check `starter/template` does not import `web/shared.css` before editing it.
