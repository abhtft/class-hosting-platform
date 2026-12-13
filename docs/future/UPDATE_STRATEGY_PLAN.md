# Updates for installed apps: how a new version reaches phones

**Status:** Building · U1 and U2 built (live in 2.20.0); U3 and U4 open.. *(Checked 2026-12-13; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> **Status: U1 and U2 built (2026-12-12, the owner said to proceed); U3 and U4 not built.** Written 2026-12-12 after the owner asked how the teacher app, the internal apps and the student apps get updated once people have installed them (as a PWA from the browser today, and as a Play Store app later), and whether an update method should be built now or only after Google Play. It builds on [../INSTALLABLE_PLAN.md](../INSTALLABLE_PLAN.md) (install support in the kit), [../archive/notes/MOBILE-AND-INSTALL-PLAN.md](../archive/notes/MOBILE-AND-INSTALL-PLAN.md) (install support for the portal), [PLAY_STORE_PLAN.md](PLAY_STORE_PLAN.md) and [BETA_READINESS_PLAN.md](BETA_READINESS_PLAN.md). Nothing here changes an earlier decision.

## 1. The short answer

**Installed apps on this platform already update like websites, because none of them has a service worker.** An installed PWA (and later a Play Store TWA) is a window onto the live site: when it opens, it asks the server for the page, and the server answers with the newest deploy. There is no "update method" to build for the normal case.

What is missing is small and is about the edges:

1. **An app left open for days.** On Android an installed app stays alive in the background. A student who opened it on Monday still runs Monday's code on Thursday until the app is closed or the page reloads. Today nothing tells them a new version exists.
2. **Old code talking to a new backend.** That Monday copy keeps calling `/api` after the backend changed. If the change was not backward compatible, it breaks quietly.
3. **The day a service worker arrives.** Google Play asks for an offline page ([PLAY_STORE_PLAN.md](PLAY_STORE_PLAN.md) section 6.3), and an offline page needs a service worker. A service worker is the one thing that can make an installed app **stuck on an old version**. It must be built with an update path and a kill switch from day one.

**Recommendation:**

- **Now (before Play), two small things:** a "new version available, tap to refresh" notice based on a tiny `version.json` (phase U1), and a written compatibility rule for API changes plus an emergency "minimum version" switch (phase U2). Together about 2 to 3 days of PR work, no AWS change. They help the browser, the installed PWA and the future Play app equally, so nothing is wasted.
- **Do not add a service worker now.** Keep the current "no caching" rule until Play phase 3 needs the offline page.
- **With Play phase 3:** add the service worker using the safe pattern in section 5 (phase U3), and the Play-side release routine in section 6 (phase U4).

## 2. What exists today (checked in the code, 2026-12-12)

| Piece | What it does today | Where |
|---|---|---|
| Student sites | `manifest.webmanifest`, icons and `install.js`. **No service worker**; `install.js` caches nothing | `starter/template/frontend/public/` |
| Portal (teacher and student pages) | Same: manifest, icons, `install.js`, no service worker | `web/` |
| HTML caching (sites) | `max-age=0, must-revalidate`: the browser asks for the page every time | `lambda/app.py` `cache_control()` |
| Other files (sites) | Kept 5 minutes by the browser, up to a day by CloudFront | same |
| Publish | Writes the new files, deletes files the upload no longer has, then clears the CloudFront cache for the site | `lambda/app.py` `publish`, `invalidate()` |
| Portal files | Uploaded with `cache-control: no-cache` by `admin.mjs` | `admin.mjs` |
| JS and CSS names | Vite puts a content hash in each file name (`index-3fa9c1.js`), so a new build never reuses an old name | Vite default |
| Previous versions | S3 versioning on the sites bucket keeps old copies for 30 days | template, see BETA_READINESS_PLAN section 2 |
| Version number | The platform has `VERSION` (2.20.0); a student site has none | repo root |

So the update path today is: **deploy, CloudFront cleared, next page load gets the new version**. That holds for a browser tab, an installed PWA on Android or desktop, a home-screen app on iPhone, and a future TWA.

## 3. How each kind of app gets updates

### 3.1 Website in a browser tab
New version on the next load or reload. A tab left open keeps the old code (point 1 above).

### 3.2 Installed PWA (Android Chrome, desktop Chrome and Edge, iPhone home screen)
- **Content and code:** same as a website. Without a service worker, opening the app loads the live site.
- **Name, icon, colours (the manifest):** Chrome on Android checks the manifest from time to time when the app is opened and updates the installed icon and name by itself; a change of name or icon may show the user a small "app updated" prompt. Desktop Chrome does the same. iPhone keeps the icon and name it saved when the user added it; only re-adding changes them. So changing an app's icon or name is slow and uneven on phones: treat the name and icon as **set once**.
- **With a service worker (later):** the browser checks the service worker file on each navigation (and at least every 24 hours). If the file changed by even one byte, the new one installs in the background and **waits** until every window of the old version is closed. This "waiting" step is why badly written PWAs look stuck. Section 5 handles it.

### 3.3 Play Store app (Trusted Web Activity)
A TWA is a small Android shell that opens the live site in Chrome without the address bar.

| What changed | How it reaches users | Store release needed? |
|---|---|---|
| Pages, features, text, styles, API calls | `npm run deploy` as today; the app shows it on next open | **No** |
| App name or icon on the home screen | New shell build | Yes |
| Package name, signing key | Never change them (the app would become a different app) | Not possible |
| Start URL, colours, splash screen, shortcuts | New shell build (`bubblewrap merge`, `update`, `build`) | Yes |
| Android permissions, notifications delegation | New shell build | Yes, and Google may review again |
| **Target Android version (target SDK)** | New shell build **every year**: Google requires new apps and updates to target a recent Android level (API 36 since 31 August 2026) and hides apps that fall behind from new users | Yes, once a year |
| Bubblewrap or Android library security fixes | New shell build | Yes, when Google or Bubblewrap announces one |

A shell build is a new AAB with a higher `versionCode` (Play refuses an upload that does not go up), uploaded to internal testing, then promoted. Phones install it through Play's normal auto-update. So for a TWA, **almost every update is a web deploy**, and store releases are rare and mostly about the yearly target SDK.

**Digital Asset Links.** The site's `/.well-known/assetlinks.json` must keep listing the **Play App Signing key** fingerprint. If it disappears (for example a deploy deletes it, see PLAY_STORE_PLAN section 6.1), the app still opens but shows a browser bar, which looks broken and can fail review. This is an update risk, not only a setup step: every deploy must keep the file. PLAY_STORE_PLAN phase 2 already covers it; phase U4 below adds a check after each deploy.

## 4. Risks, in plain words

| Risk | When it bites | Guard |
|---|---|---|
| **Old code still open** | App left in the background for days | U1: version notice on return to the app |
| **Old code, new API** | A backend change removes or renames a field, or makes a field required | U2: compatibility rule, and `minVersion` to force a refresh |
| **Missing file after a deploy** | An old open copy asks for a picture or a code chunk the new deploy deleted (publish removes files the upload does not have) | U1 reloads on the next return; U3 (later) keeps the previous deploy's hashed files a while. Low today: the kit builds one JS bundle, no lazy chunks |
| **Stuck on an old version** | Only with a service worker that caches pages | U3: network-first pages, versioned caches, kill switch |
| **Stale private data offline** | A service worker that caches `/api` answers or signed-in pages | U3 rule: never cache `/api` or signed-in pages; offline page only |
| **Browser bar in the Play app** | `assetlinks.json` lost or wrong key | PLAY_STORE_PLAN 6.1 plus U4 check |
| **Play app hidden for old target SDK** | Each year after Google's deadline | U4: yearly shell rebuild in the calendar |
| **A bad deploy** | Any time | Section 7: rollback |

## 5. The phases

### U1. "New version available" notice (now, kit and portal, about 1 to 2 days)
- **Build stamp.** The kit's build writes `dist/version.json`: `{ "version": "<build time or git commit>", "minVersion": "" }`. The same stamp goes into the page (`window.__APP_VERSION__` through Vite `define`). The portal gets the same from `VERSION` plus the commit, written by `admin.mjs` at upload.
- **Check.** A small plain script (next to `install.js`, same style, no framework) fetches `/version.json` with `cache: 'no-store'` when the app comes back to the foreground (`visibilitychange`) and at most every 30 minutes while visible. It never runs more often, so it adds almost no traffic.
- **Notice.** If the version differs, show a small bar: "A new version is ready. Refresh". A tap reloads. Never reload by itself while the user is typing (a form could be lost).
- **Platform side.** `version.json` must be served `no-store` (add it to `cache_control()` beside `.html`), and publish must not cache it at CloudFront. That is a Lambda code change only, no template change.
- **Check rule.** `npm run check` warns if `version.json` is missing from the build (a student who removed the plugin).
- **Done when:** with the app installed on a phone and left open, a new deploy shows the bar within a minute of returning to the app, and a tap shows the new version.

### U2. API compatibility and forced update (now, rules plus a small switch, about 1 day)
- **Rule for the platform API and for the kit's backend template** (written into `docs/API_REFERENCE.md` and the kit's `AGENTS.md` so the student's AI editor follows it too):
  1. Only **add**: new fields, new routes, new optional parameters.
  2. To remove or rename: add the new one, deploy, wait at least **7 days** (longer than a phone keeps an app open), then remove the old one. This is "expand, then contract".
  3. Never make an existing optional field required.
  4. A database schema change follows the same order: new code that reads both shapes first, data moved second, old shape removed last.
- **Emergency switch.** `minVersion` in `version.json`. If the running app's version is lower, the U1 script shows a blocking screen "This app was updated. Tap to continue" and reloads. Used only for a security fix or a breaking change that could not be avoided.
- **Header for debugging.** The kit's API client sends `x-app-version` with each `/api` call, so the logs show which version made a failing call. No behaviour depends on it.
- **Done when:** the rule is in both documents, a test fixture with an old `version.json` and a newer `minVersion` shows the blocking screen.

### U3. Safe service worker for the offline page (with Play phase 3, kit, about 2 days)
Built only when the offline page is needed for Play. The pattern, so it can never trap users on an old version:
- **Pages and `/api` are never served from cache when online.** Navigation is network-first; only when the network fails is the cached offline page shown. `/api/*` and anything signed in are never cached.
- **Pre-cache only** `offline.html`, its icon and one stylesheet, in a cache named with the build version (`app-shell-<version>`). On `activate`, delete every cache with another name.
- **Updates.** The service worker file is served `no-cache` (browsers already ignore its cache headers beyond 24 hours; the header makes it immediate). A new version installs and then waits; the U1 bar becomes "A new version is ready" and its tap sends `SKIP_WAITING` and reloads. No silent `skipWaiting` while a form is open.
- **Kill switch.** Keep a ready `sw-reset.js` in the kit: a service worker that deletes all caches, unregisters itself and reloads open windows. Deploying it under the same file name removes a broken service worker from every phone on its next visit.
- **Older files.** Publish keeps the previous deploy's hashed `assets/*` files for 7 days instead of deleting them at once (a small change in the stale-file step), so an old open copy never gets a 404 for a code chunk.
- **TWA quality.** The offline page and an error page for 404 and 5xx answers cover Chrome's TWA quality checks (the app must not crash offline or on an error page).
- **Done when:** in Chrome DevTools offline mode the app shows the offline page; after a new deploy, the bar appears and one tap runs the new version; deploying `sw-reset.js` removes the service worker and its caches.

### U4. Play release routine (with Play phase 4, documentation plus CI, about 1 day)
- **Shell release checklist** in the Android build repo's README: when a shell release is needed (table in 3.3), `bubblewrap update` (raises `versionCode`), force `targetSdkVersion` to the level Google requires, build, upload to internal testing, test on one phone, promote with a **staged rollout** (for example 20 percent, then 100 percent).
- **Yearly reminder.** Google announces the next target SDK deadline each year (usually for 31 August). The routine rebuilds every app in July. A CI check fails if any app's target SDK is below the required level.
- **After each web deploy of a site with an Android record:** fetch `/.well-known/assetlinks.json` and check it lists the signing key fingerprint; a failure shows on the teacher card. (Extends PLAY_STORE_PLAN phase 2.)
- **Done when:** the checklist is written, the CI check runs, and a deploy that loses `assetlinks.json` shows a warning on the teacher card.

## 6. Which apps get what

| App | U1 notice | U2 rule | U3 service worker | U4 Play routine |
|---|---|---|---|---|
| Teacher portal (`web/teacher.html`) | Yes, now | Yes (platform API) | No, not needed (not going to Play) | No |
| Student portal page (`web/student.html`) | Yes, now | Yes | No | No |
| Student and internal apps (kit) | Yes, now (kit version bump) | Yes (kit backend and platform API) | Only apps going to Play | Only apps on Play |

The teacher app is not planned for Play (the Play plan covers student apps only), so for it, U1 and U2 are the whole update story.

## 7. Rollback

- **Web (all apps, also Play apps):** redeploy the previous good build. For a Playground project that is the previous commit in its GitHub repo. As a fallback, S3 versioning keeps the previous files for 30 days; a later small tool could restore "the deploy before this one" from it (not in this plan). Because installed apps load the live site, a web rollback reaches every phone on next open, Play included.
- **Service worker gone wrong:** deploy `sw-reset.js` (U3).
- **Play shell:** Play cannot go back to a lower `versionCode`. Stop a staged rollout in Play Console (users who have not updated stay on the old shell), then rebuild the old shell code with a **higher** `versionCode`. This is rare because shell releases are rare.

## 8. How to test each phase

| Test | How |
|---|---|
| U1 on desktop | Install the app from Chrome, leave it open, deploy, switch back: the bar shows; tap: new version |
| U1 on Android | Same with the app installed from Chrome, sent to the background for a few minutes |
| U1 on iPhone | Home-screen app: the bar shows on return (iOS sometimes reloads the page itself, which is also fine) |
| U2 | Unit test of the version compare; a fixture `version.json` with a higher `minVersion` shows the blocking screen |
| U3 | DevTools, Application tab: offline mode shows the offline page; "Update on reload" off, deploy, the bar appears; `sw-reset.js` empties Cache Storage and unregisters |
| U4 | Internal testing track: install, deploy a web change (shows without a store update), then a shell release with a higher `versionCode` arrives through Play |
| Asset links | `https://<slug>.<RootDomain>/.well-known/assetlinks.json` after a deploy; Google's Statement List tester |

Automated tests in this repository cover the parts that need no phone: `version.json` written by the build, the cache header for `version.json`, the compare logic, the `minVersion` screen, the service worker's cache rules (U3), and the stale-file grace period at publish.

## 9. Order and size

| Phase | When | Who | Size | AWS change |
|---|---|---|---|---|
| U1 notice | Now, before beta | Claude, PRs (kit version bump, portal) | S to M | None (Lambda code only, applied with the next normal plan and apply) |
| U2 rule and switch | Now, with U1 | Claude, PRs | S | None |
| U3 service worker | With PLAY_STORE_PLAN phase 3 | Claude, PRs | M | None |
| U4 Play routine | With PLAY_STORE_PLAN phase 4 | Claude (docs, CI), owner (Play Console) | S | None |

Nothing here needs a new AWS resource or permission. U1's Lambda change rides the next normal laptop plan and apply.

## 10. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| UD1 | Build U1 and U2 now, before Play? | **Yes**: small, helps every installed app today, and Play reuses it |
| UD2 | The refresh bar: tap to refresh, or reload by itself? | **Tap**, so a half-filled form is never lost; `minVersion` is the only forced reload |
| UD3 | How long publish keeps old hashed files (U3) | **7 days** |
| UD4 | Wait time before removing an old API field (U2) | **7 days** |
