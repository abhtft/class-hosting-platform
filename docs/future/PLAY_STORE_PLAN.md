# Student apps on Google Play: feasibility and plan

**Status:** Planned · P1 to P6 and the Play paperwork open. *(Checked 2026-12-13; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> **Status: plan only, nothing built.** Written 2026-12-10 after the owner asked whether the apps students build on the platform can pass Google Play's rules and be downloaded from the Play Store, how much effort it takes, and what accounts or permissions the owner must raise. The teacher platform itself (portal, teacher page) is out of scope: only the owner and a few people use it. Policy facts were checked on 2026-12-10 against Google's own pages (links in section 12); Google changes these rules often, so re-check section 3 before Phase 1.

## 1. The short answer

**Yes, it is feasible, and the platform is closer than it looks.** Every student app is already a **Progressive Web App** (a website with a manifest and icons that a phone can install, built in 2.6.0, see [../INSTALLABLE_PLAN.md](../INSTALLABLE_PLAN.md)) served from its own address, `<slug>.<RootDomain>`. Google's own recommended way to put such an app on Play is a **Trusted Web Activity (TWA)**: a tiny Android app (about 1 MB) that opens the website full screen in Chrome, with no browser bar, after Android checks that the same person owns both the app and the website. The student keeps building the website exactly as today; every `npm run deploy` updates the Play app too, with no new Play review.

**But "can be packaged" is not "will pass review".** Four things decide whether a given app passes, and none of them is technical:

1. **Who publishes.** A Play developer account must belong to an adult (18+) or a registered organisation. New **personal** accounts must run a closed test with 12 testers for 14 days per app before they may publish. **Organisation** accounts skip that, but need a D-U-N-S number. Recommendation: **one organisation account owned by the teacher's institute** publishes the class's best apps (section 5).
2. **Is the app a real app?** Play rejects apps that are "static without app-specific functionality" and "multiple apps with highly similar functionality, content, and user experience". A portfolio page or a brochure site will be rejected; a to-do app, a quiz, a booking tool or a class AI tutor with sign-in can pass. Many near-identical apps from one template under one account is the single biggest risk (section 3.3).
3. **The app must keep working.** Student sites expire and are archived by the daily sweeper. A Play app whose site is archived "installs, but doesn't load", which is a policy violation that counts against the **whole** developer account. A published app needs a site that never expires (section 6.4).
4. **The paperwork per app**: privacy policy, Data safety form, account deletion link, content rating, target audience, store listing. The App baseline work (PRs #23 to #30) already gives every app most of the content these need; the platform can draft the rest.

**Effort, honestly.** For the owner: a one-time 1 to 5 weeks of mostly *waiting* (D-U-N-S number, Google's identity checks). For the platform: about 4 build phases of the same size as the App baseline phases. Per app once that is built: about an hour of the student's time and 30 to 45 minutes of the teacher's time in Play Console, then Google's review (typically a few days, up to a week or more for a new account's first apps).

**What is not possible from here:** creating the Play developer account, getting the D-U-N-S number, accepting Google's agreements, creating each app's entry in Play Console the first time and answering its declarations. Those are the owner's (section 10).

## 2. Words used in this plan

| Word | Meaning |
|---|---|
| **Play Console** | Google's website where a developer account creates apps, uploads builds and answers policy questions |
| **AAB** | Android App Bundle, the file you upload to Play (Play turns it into the installable APK for each phone) |
| **TWA** | Trusted Web Activity: an Android app that shows a website you own full screen through Chrome |
| **Bubblewrap** | Google's command-line tool that turns a web app manifest into a TWA Android project and builds the AAB. **PWABuilder** is a website that does the same with buttons |
| **Digital Asset Links** (`/.well-known/assetlinks.json`) | A small JSON file on the website that says "this Android app, signed with this key, belongs to me". Without it the TWA shows a browser bar, which looks like a cheap wrapper |
| **Upload key / app signing key** | Two keys. You sign uploads with the upload key; Google re-signs the app with the app signing key it keeps (Play App Signing). The website's `assetlinks.json` must list Google's key fingerprint, not only yours |
| **Package name** | The app's permanent Play id, for example `org.example.class.ankitnotes`. It can never change or be reused |
| **Tracks** | Internal testing (up to 100 people, no review wait, perfect for class demos), closed testing, open testing, production |
| **D-U-N-S** | A free nine-digit company id from Dun & Bradstreet that Google requires for organisation accounts |

## 3. Google Play's rules that matter for student apps (as of 2026-12-10)

### 3.1 Account rules

| Rule | Personal account | Organisation account |
|---|---|---|
| Who may open one | An adult (18+) with government ID | A registered organisation (school, institute, company) |
| Fee | US$25 once | US$25 once |
| Identity | ID check | Organisation check with a **D-U-N-S number** (free; can take up to 28 days to get) |
| Closed test before production | **Yes** if created after 13 Nov 2023: 12 testers opted in for 14 days in a row, per app, then a questionnaire about the test | **No** |
| Name shown on the store | The person's name | The organisation's name |
| Fit for a class | Only for an adult student who wants their own account | **Best fit** |

Android developer verification (2026 to 2027) also starts requiring every Android app, including ones installed outside Play, to come from a registered developer: from September 2026 in Indonesia, Singapore and Thailand, worldwide in 2027. Apps published on Play from a verified Play account already meet this. A free **limited distribution** account (no ID, up to 50 devices) exists for students and hobbyists who share apps outside Play; it does not publish to the Play Store.

### 3.2 Technical rules

- **Target API level**: new apps and updates must target **Android 16 (API 36)** since 31 August 2026 (extension possible to 1 November 2026, now past). Capacitor 8 targets 36. Bubblewrap's template was still at 35 in July 2026 (PWABuilder issue 6160): our build must set `targetSdkVersion 36` itself and CI must check it.
- **AAB, signed**, with Play App Signing.
- **Must install, load and respond.** "Apps that install, but don't load" and "apps that load, but are not responsive" are violations. For a TWA: the site must be up, fast on a phone, and show something useful offline (at least an offline page).

### 3.3 Content and spam rules (the real hurdle)

- **Minimum functionality**: no "apps that are static without app-specific functionalities, for example, text only or PDF file apps", and no apps that do nothing. A TWA is allowed (Google publishes the codelab for it), but a TWA of a plain website is judged like a plain website.
- **Repetitive content**: no "multiple apps with highly similar functionality, content, and user experience". Google suggests one app that aggregates the content instead. **Our risk**: 30 students build from one starter with the same shell, so 30 apps from one account look alike. Mitigation: publish only apps that pass a readiness review (section 6.2), with their own logo (already enforced by the kit), their own purpose and their own screenshots, a handful at a time, never the whole class at once.
- **WebView of someone else's site**: forbidden without the site owner's permission. Not our case: the institute owns both the site and the app, and Digital Asset Links proves it.
- **Generative AI** (apps using the class AI): users must be able to **flag offensive output without leaving the app**, and the developer must act on the reports.
- **User-generated content** (apps where visitors post things others see): moderation, a report button and terms are required.
- **Impersonation and intellectual property**: no brand names, logos or characters the student does not own.
- **Strikes count per account.** Repeated rejections or a removed app can suspend the developer account, and with it every other app. This is why one person (the teacher) must review each app before it goes to Google.

### 3.4 Privacy and user data rules

- **Privacy policy**: a public link in the listing and inside the app. App baseline phase B already gives every app a Privacy page.
- **Data safety form**: every app declares what data it collects or shares, why, whether it is encrypted in transit and whether users can delete it. Apps using sign-in, class storage, leads or the class AI collect personal data and must say so.
- **Account deletion**: an app that lets people create an account (our Google sign-in counts) must offer deletion **inside the app** and on **a web page** that works without the app. App baseline phase D (**My data, Delete my account**) covers the in-app part; the web page can be the same route opened in a browser.

### 3.5 Children and families

If the **target audience** includes children under 13, the Families policy applies: only approved ad and analytics SDKs, no persistent identifiers, no location, an online-safety reminder before children chat, a neutral age screen for mixed audiences, plus laws such as COPPA, GDPR and, for India, the DPDP Act (verifiable parental consent for under-18s, with its rules phasing in). In some US states (Texas, Utah, Louisiana) new app store laws make Play pass age signals to apps (Play Age Signals API, beta). **Recommendation: declare 18+ (or 13+ at most) and stay out of Families** for the first wave. An app made *for* children is possible later but is a separate, stricter project.

## 4. Ways to turn a student app into an Android app

| Route | What it is | Fits our apps? | Updates | Effort to automate | Verdict |
|---|---|---|---|---|---|
| **TWA with Bubblewrap** | Android shell that opens the live site in Chrome, verified by `assetlinks.json` | **Yes, as they are.** Same origin, same `/api`, same sign-in cookie, same class AI | Every deploy is live in the app at once; a new AAB only when the name, icon or package changes | Low: one CLI in CI | **Recommended** |
| TWA with PWABuilder | Same thing through a website | Yes | Same | Manual clicks per app | Good for the Phase 1 pilot, not for scale |
| **Capacitor** | Native app that bundles the site's files and adds native plugins (camera, push, biometrics, offline) | Needs changes: the page runs from `https://localhost` inside the app, so `/api` becomes a cross-site call (CORS) and the sign-in cookie needs rework | Every change is a new AAB and a new Play review | Medium to high | Later, only for apps that need native features or iOS |
| Plain WebView wrapper | A homemade Android app with a WebView | Works but weaker (no Chrome features, no password manager, security is on us) | Same as TWA | Medium | **Not recommended** (looks like the spam Play rejects) |
| Rewrite in React Native or Flutter | A real native app | No: a different codebase | Per release | Very high | Out of scope |

Why TWA wins here: the platform already gives each app its own origin at the site root (`<slug>.<RootDomain>`), which is exactly what a TWA needs. Capacitor would fight the platform's same-origin design (`/api` on the same host, no CORS, a backend cookie for sign-in). iPhone is a separate question: Apple's guideline 4.2 is much stricter about web wrappers, and Apple has no TWA. iOS is listed in section 9 as a later option.

**Check of the platform for TWA (done while writing this plan):**

- `RouterFunction` maps `<slug>.<RootDomain>/.well-known/assetlinks.json` to `sites/<slug>/.well-known/assetlinks.json` (the last segment has a dot, so the SPA fallback does not touch it). **Works today, no template change.**
- A platform **without** `RootDomain` serves sites as `/<slug>/...` under one CloudFront address. `assetlinks.json` must sit at the origin root, so **TWA needs `RootDomain` (or the student's custom domain)**.
- `POST /publish` removes every file in `sites/<slug>/` that the new upload does not contain. A platform-written `assetlinks.json` would be deleted by the student's next deploy, so publish must keep it (section 6.1).
- Sites have no service worker today (by design, nothing is cached). A TWA needs at least an offline page (section 6.3).

## 5. Who publishes

| Option | How it works | For | Against | Verdict |
|---|---|---|---|---|
| **A. One organisation account for the institute** | The owner (or the institute) opens one Play organisation account. The teacher creates each app in it, the platform builds and uploads | No 12-tester rule; one D-U-N-S, one payment; the teacher controls quality and every app's fate; students under 18 can be published (the institute is the developer) | Every app's mistakes count against one account; the developer name is the institute, the student is credited in the listing | **Recommended** |
| B. Each adult student opens their own personal account | The platform gives the student a ready AAB and the asset links; the student does the rest | The student owns the app and its name | US$25 each, ID check, 12 testers for 14 days per app, students under 18 cannot; the platform cannot see or help inside their account | Offer as an "export" for adult students later (Phase 4) |
| C. The owner's personal account | Same as A on a personal account | Quick to open | 12 testers for 14 days **per app**; owner's personal name on every student app | Only for a first pilot if the D-U-N-S is slow |

**Handing an app over**: Play allows transferring an app between developer accounts. A student who later wants to own their app can open their own account and ask for a transfer; the package name and reviews move with it.

## 6. What the platform should build

### 6.1 Android record and `assetlinks.json` (portal)

- A per-site **Android record** in the tokens table: `package` (for example `org.<institute>.apps.<slug>`), the upload key and Play app signing key SHA-256 fingerprints, state (`none`, `pilot`, `internal`, `in_review`, `live`, `withdrawn`), the Play listing link.
- The teacher sets it in a new **Android app** card on the project's drawer (teacher only, never the student, because a wrong fingerprint breaks the app).
- **Publish writes `sites/<slug>/.well-known/assetlinks.json` from the record**, the same way App baseline phase C adds `robots.txt` and `sitemap.xml` at publish, and never deletes it as stale. A file of that name in the student's upload is ignored with a warning. Content type `application/json`, no redirects.
- For a custom domain, the tenant serves the same file; Phase 2 tests it.
- **AWS impact**: only code in the portal and publish functions plus new attributes on an existing table. No new resource expected; the laptop `plan` must confirm.

### 6.2 Readiness check (kit): `npm run check -- --play`

Blocks (red) when any is missing, warns (yellow) for the rest:

| Check | Why | Already in the kit? |
|---|---|---|
| Own logo, manifest name, short name, colours, 512 icon, maskable icon | Listing and launcher icon | Yes (logo rules, `icons.mjs`) |
| Privacy page linked in the shell | Privacy policy rule | Yes, App baseline B |
| If sign-in is on: My data with **Delete my account**, and the delete page opens without the app | Account deletion rule | Yes, App baseline D |
| If the class AI is used: a **Report this answer** button on every AI output | Generative AI rule | **New** (a small kit component that posts to the existing `/report` route of App baseline C) |
| If visitors can post content others see: report button, terms, a way to remove posts | UGC rule | Partly (`/report`) |
| Offline page (or a tiny service worker that caches only the shell) | "Installs but doesn't load" when offline | **New** |
| Phone performance: the App baseline E speed score at or above a set level | "Not responsive" rule | Yes, App baseline E |
| More than one real screen with an action a visitor can take (not text only) | Minimum functionality | **New**, partly a human judgment: the check asks the student to describe the core action in `SPEC.md`, the teacher decides |
| No third-party trackers or ad SDKs | Data safety and Families risk | **New** (scan `index.html` and the bundle for known tracker hosts) |
| No brand names or logos the student does not own | Impersonation rule | Human judgment, listed in the teacher review |

### 6.3 Listing kit (kit)

`npm run play` writes `play/` in the project, all student-owned and reviewable:

- `listing.json`: app name (30 characters), short description (80), full description (4,000), category, contact email (the institute's), privacy URL, account deletion URL, made from `SPEC.md` by the AI editor.
- `feature-graphic.png` (1024 by 500) and `icon-512.png`, from `brand/logo.svg` with the existing icon tool.
- Phone screenshots (at least 2, 1080 by 1920 or similar) taken with the pre-installed Playwright browser.
- `data-safety.md`: a **draft** of the Data safety answers made from what the app actually uses (sign-in: name, email, user id; class storage: whatever `save_for` stores; class AI: user prompts; leads: name, phone, email, message). Encrypted in transit: yes (HTTPS only). Deletion: yes when phase D is on. The teacher copies it into Play Console (Play has no API for this form).
- `content-rating.md`: the expected answers to the IARC questionnaire.

### 6.4 Keep a Play app alive (portal and sweeper)

- A site with an Android record in `internal`, `in_review` or `live` **is never archived by the sweeper**. When its token passes expiry, the sweeper keeps the site up, marks the record `needs_owner`, and shows the teacher a banner: extend the token, hand the app to the student (transfer), or **unpublish in Play first** and then let the site go.
- **Revoke** and **Take offline** on such a site ask the teacher to confirm that the Play app will break.
- The `RootDomain` and the slug of a published site must never change: the package and `assetlinks.json` are bound to them. The plan's checks refuse a slug change for such a site.

### 6.5 Build and upload (GitHub Actions in the teacher's org)

- One private repository owned by the teacher, for example `<org>/android-apps`, with one folder per app (`apps/<slug>/twa-manifest.json`, the Bubblewrap project file) and one workflow.
- The workflow (`workflow_dispatch` with the slug): install Bubblewrap and a JDK, generate the Android project from the live site's manifest, **force `targetSdkVersion 36`**, build the AAB signed with the institute's **upload key** (a GitHub Actions secret in that repo only), and upload it to the **internal testing** track through the Google Play Developer Publishing API with a Play **service account** (its JSON key is a second secret in that repo only). Moving from internal to production stays a human click in Play Console.
- The portal starts it from the teacher's **Android app** card through the Playground's GitHub App. That needs one more App permission, **Actions: read and write**, on that one repo. Without the Playground, the teacher runs the workflow by hand from GitHub.
- No student repo ever holds the upload key or the Play key, and no AWS account holds them either.
- **Limit of the Play API**: it cannot create a new app or answer the store declarations. The teacher creates the app in Play Console once (name, package, default language) and uploads the first AAB by hand; every later build can go through the API.

### 6.6 Teacher review screen (portal)

Before an app goes to Google, the teacher's card shows the readiness result, the listing draft, the screenshots and a checklist of the human judgments (real purpose, not like other apps in the account, no third-party brands, audience 18+ or 13+, AI report button tested). Approving moves the record to `internal`. This is the guard that protects the account from strikes.

## 7. Phased plan

| Phase | What | Who | Effort | Done when |
|---|---|---|---|---|
| **0. Accounts** | D-U-N-S number for the institute, Play organisation account, institute email for listings, one Google Cloud project with a Play service account | **Owner** | A few hours of forms, 1 to 5 weeks of waiting | Play Console opens for the organisation; the service account is invited with "Release to testing tracks" permission |
| **1. Pilot by hand** | Pick the class's best app with sign-in and a real purpose. PWABuilder or Bubblewrap on the owner's laptop; put `assetlinks.json` in the app's `public/.well-known/` by hand; upload to **internal testing**; install on a phone from the testing link; then submit to production | Owner with Claude's guide | 1 to 2 days of work, then Google's review | The app installs from Play, opens without a browser bar, passes review. What Google asked for is written down and becomes Phase 3's checklist |
| **2. Platform basics** | Android record, teacher card, publish writes and keeps `assetlinks.json`, sweeper protection (6.1, 6.4) | Claude, PRs; owner plan and apply | About the size of App baseline phase C | A test site keeps its `assetlinks.json` across deploys; an expired test site with an Android record is not archived |
| **3. Kit readiness and listing** | `check -- --play`, AI report button, offline page, tracker scan, `npm run play` listing kit (6.2, 6.3) | Claude, PRs, kit version bump | About the size of App baseline phases D and E together | A fresh app passes `check -- --play` after the student fills `SPEC.md`; `play/` holds a listing, graphics, screenshots and Data safety draft |
| **4. Build pipeline** | `android-apps` repo template, workflow with Bubblewrap and target 36, Publishing API upload to internal, portal button through the GitHub App, teacher review screen (6.5, 6.6) | Claude, PRs; owner makes the repo, keys and secrets | About the size of the Playground build | The teacher presses **Build Android app** and the AAB appears in the internal track |
| **5. Wave of apps** | Publish 3 to 5 distinct apps, a few days apart | Teacher and students | Per app: student about 1 hour, teacher 30 to 45 minutes, plus review | Apps live; no policy warnings in Play Console |
| 6. Later, optional | Export for adult students' own accounts (option B), push notifications through the TWA, Capacitor variant for native features, iOS | Claude | Each a separate plan | On demand |

Phases 2 to 4 can be built while Phase 0 waits on Google. Phase 1 needs nothing from the platform and should come first: it is the cheapest way to learn what Google's reviewers actually say about our apps.

## 8. Effort per app once everything is built

| Step | Who | Time |
|---|---|---|
| Make the app meet `check -- --play` (usually: AI report button, offline page, a real purpose in `SPEC.md`) | Student with the AI editor | 30 to 60 minutes |
| `npm run play`, edit the listing text, look at the screenshots | Student | 15 to 30 minutes |
| Review screen, approve | Teacher | 10 minutes |
| Play Console: create the app, first AAB, store listing (paste), Data safety (paste), content rating, target audience, ads (none), privacy URL, deletion URL | Teacher | 20 to 35 minutes the first time per app |
| Internal test on a phone | Student | 10 minutes |
| Submit to production, wait for review | Teacher, then Google | Days |
| Later updates of the website | Student, `npm run deploy` | No Play step at all |

## 9. What this plan does not do (and why)

- **The teacher platform** in the store: not needed (owner's call).
- **Apps for children**: Families policy and child-privacy laws need their own plan and probably legal advice.
- **Paid apps, in-app purchases, ads**: Play Billing and ad SDKs bring their own rules; not for the first wave.
- **iPhone (App Store)**: Apple has no TWA and rejects thin web wrappers (guideline 4.2); it needs Capacitor and real native features, plus a US$99 per year Apple developer account. A separate plan if wanted.
- **Push notifications**: possible with TWA (Chrome delegates notification permission to the app on Android 13+) but needs a push service in the platform; later.

## 10. What the owner must raise, and how

| # | What | Where | Notes |
|---|---|---|---|
| 1 | **D-U-N-S number** for the institute (or a registered business of yours) | Dun & Bradstreet's free D-U-N-S lookup and request page (search "D-U-N-S lookup Google Play"; Play Console links to it during sign-up) | Free. Up to 28 days. Never pay a third party for it. The legal name and address must match exactly what you enter in Play |
| 2 | **Google Play developer account, Organisation type** | play.google.com/console, sign up with an institute Google account (not your personal Gmail), choose Organisation | US$25 once. Needs the D-U-N-S, the organisation's phone, address, a contact email and a website (the institute site). Google verifies it, usually days |
| 3 | A **public contact email and website** for listings | Your institute domain | Shown on every app's store page |
| 4 | **Google Cloud project** with the Play Developer Publishing API enabled and a **service account** | console.cloud.google.com (you already use it for sign-in); then in Play Console, Users and permissions, invite the service account email | Give it "Release to testing tracks" only, not production or admin |
| 5 | **Upload key** for the institute (one keystore) | Made once with `keytool` on your laptop (Phase 4 guide gives the exact command) | Keep a copy offline. Play App Signing means a lost upload key can be reset, but it takes Google support |
| 6 | **GitHub**: the private `android-apps` repo in your class org and two secrets (upload key, service account JSON); add **Actions: read and write** to the Playground's GitHub App | github.com, org settings | Only if Phase 4 goes ahead |
| 7 | **Decide the audience**: 18+ (or 13+) only for the first wave | Each app's Target audience page in Play Console | Keeps the Families policy out |
| 8 | **Policy and legal sign-off at the institute** | Whoever owns the institute's privacy policy | The institute becomes the legal developer of every published app |
| 9 | A few **Android phones** for internal testing | Students' own phones are fine | Internal testing takes up to 100 testers by email list |

If the D-U-N-S is slow, Phase 1 can start on a **personal** account in your name (option C): internal testing works at once, only production waits for 12 testers over 14 days. A class of 12 or more students can be those testers.

## 11. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| P1 | Who publishes? | **A**: one organisation account for the institute |
| P2 | Packaging route? | **TWA with Bubblewrap**, PWABuilder only for the pilot |
| P3 | Audience for the first wave? | **18+ (or 13+)**, no Families |
| P4 | Which apps go first? | Teacher picks 1 for the pilot, then 3 to 5 distinct apps with sign-in and a real purpose |
| P5 | Build pipeline home? | A private `android-apps` repo in the teacher's GitHub org, started from the portal through the Playground App |
| P6 | Package naming | `org.<institute>.apps.<slug>`, permanent |

## 12. Sources (checked 2026-12-10)

- Testing requirements for new personal developer accounts: https://support.google.com/googleplay/android-developer/answer/14151465
- Target API level requirements: https://developer.android.com/google/play/requirements/target-sdk
- Android developer verification: https://support.google.com/android-developer-console/answer/16561738
- Spam policy (webview, repetitive content): https://support.google.com/googleplay/android-developer/answer/9899034
- Functionality, content and user experience (minimum and broken functionality): https://support.google.com/googleplay/android-developer/answer/14983486
- Account deletion requirements: https://support.google.com/googleplay/android-developer/answer/13327111
- AI-generated content policy: https://support.google.com/googleplay/android-developer/answer/13985936
- Families policy: https://support.google.com/googleplay/android-developer/answer/9893335
- Play Age Signals API: https://support.google.com/googleplay/android-developer/answer/16569691
- Trusted Web Activity quick start (Bubblewrap): https://developer.chrome.com/docs/android/trusted-web-activity/quick-start
- Adding a PWA to Google Play (codelab): https://developers.google.com/codelabs/pwa-in-play
- Bubblewrap template target SDK issue: https://github.com/pwa-builder/pwabuilder/issues/6160
- Capacitor 8 target SDK: https://capacitorjs.com/docs/v8/android/setting-target-sdk
