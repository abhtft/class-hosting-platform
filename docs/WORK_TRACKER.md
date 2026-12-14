# Work tracker: what is in flight

One screen of every plan and feature worked on in parallel since 9 December 2026, newest first. Updated after each batch of work. For **what is built and how well it is proven** by area, see [STATUS.md](STATUS.md); for unbuilt work, [FUTURE.md](FUTURE.md); for the exact laptop steps, [../HANDOFF.md](../HANDOFF.md); for the plans and their status, [future/README.md](future/README.md); for how this page is kept current every week, [DOC_MAINTENANCE.md](DOC_MAINTENANCE.md).

**Last checked:** 2026-12-14, updated through release `2.21.0` (`student-hosting` prod is live on `2.20.0`, ready for `plan` and `apply`).

**States:** Planned (plan doc only) · Built (PR open) · Merged (on `develop`) · Released (on `main`) · Applied (live on AWS) · Tested (checked live).

| Date | Feature or plan | PRs | State | Ani's next step |
|---|---|---|---|---|
| 14 Dec | Windows test fixes (`starter/template/tools/test.mjs`, CRLF normalization, dev portal warmup, loopback `NO_PROXY`, Git Bash) | 77, 79 | Released (`2.21.0`, no AWS change) | Included in `2.21.0` kit |
| 14 Dec | Student media resource folder (`resources/`, `npm run media`, EXIF strip, `<Media id>`, consent checks) | 59, 78 | Released (`2.21.0` M1, kit only; M2a/M2b planned) | Run `docs/learning/testing/MEDIA_TESTING.md`; decide M2a/M2b |
| 14 Dec | Student app quality phase 1: `npm run check:visit`, `"kind"` in `site.json`, design brief, attention manager, `<InstallOffer>`, `<InquiryCta>`, lead card handover | 75 | Released (`2.21.0`, kit + `lead_widget.js`) | `plan`/`apply` + publish kit; try lead card on deploy |
| 14 Dec | Teacher Inbox: unified **Inbox** tab (5 queues oldest first) and **Reply…** on student feedback | 76 | Released (`2.21.0`, portal code/pages, no AWS change) | Next usual `apply` / portal publish |
| 14 Dec | Feedback form on every student site (styled window / phone sheet, Hindi, `/api/_feedback`, teacher switch on by default, Site feedback inbox with filters and CSV) | 63 | Released (`2.21.0`, no new AWS resource) | `plan`/`apply` (HANDOFF 24); run `docs/learning/testing/SITE_FEEDBACK_TESTING.md` |
| 14 Dec | Studio books: store-now/read-later (`mode: store`), estimate & embed routes, `emb#` cache, `consistchk#` cache | 62 | Released (`2.21.0`, two new IAM statements: needs `apply`) | `plan` and `apply` (dev, then prod) |
| 14 Dec | Move tool fixes: `transfer` carries the Chatwoot part (data, media, bot secrets), the AI keys secret and each student backend's settings; leaves sign-in and short-lived records behind; a dev stack gets its own Chatwoot secret prefix and backend settings path; the CSV lists each Chatwoot bot; `verify` checks Chatwoot; an after-the-move list (gaps G2, G3, G5, G6, G9, G10 in `docs/notes/MIGRATION-AUDIT.md`) | 74 | Released (`2.21.0`, two new template parameters with today's values as defaults) | Next usual `plan` and `apply`; rehearse `transfer` with a throwaway class |
| 14 Dec | Studio chat on client sites: a bubble on a client's site answered by the business's Studio agent; Studio picks the sites, the teacher switches each on; nothing visitors write is kept (`docs/SITE_CHAT.md`) | 73 (and Studio PR) | Released (`2.21.0`, new API and function, needs `apply`; only after the 31 Dec move) | After the move `plan`, `apply`, deploy Studio; run `docs/learning/testing/SITE_CHAT_TESTING.md` (HANDOFF 29) |
| 14 Dec | Deploy checklists: new account, dev install, move rehearsal, the move on 27 Dec, the weekly applies, and the known bottlenecks (`docs/DEPLOY_CHECKLISTS.md`) | 72 | Released (`2.21.0`, docs only) | Dev install, then rehearsal (`docs/DEPLOY_CHECKLISTS.md` sections 3 and 4) |
| 14 Dec | Per-stack names for a second platform in one account (dev stack): own SSM parameters and AI secret, own install state file; `secrets` and `destroy` use the platform's own secret | 71 | Released (`2.21.0`, installer only) | The dev install on the new account (`docs/DEPLOY_CHECKLISTS.md` section 3) |
| 14 Dec | Two environments: `develop` (default branch) applied to a dev stack `student-hosting-dev`, `main` applied to prod only on Sunday via a release pull request; hotfix and rollback rules (`docs/ENVIRONMENTS.md`) | 69 | Released (`2.21.0`, docs and CI only) | Require the `test` check on `main` and `develop`, and a pull request on `develop` |
| 14 Dec | End user plan phase 1, EU16 enforced security policy: the deploy adds a `Content-Security-Policy` to built pages (only the app's own scripts run), `"strictSecurity": false` opts out, `npm run check` warns, the lead card's address is added when the card is on | 70 | Released (`2.21.0`, kit change and portal function code) | `apply` and publish the kit together; run `docs/learning/testing/SECURITY_POLICY_TESTING.md` (HANDOFF 28) |
| 14 Dec | End user plan EU4: moderation helper and owner page for student apps; takedown queue for site reports in the teacher Feedback tab | 68 | Released (`2.21.0`, kit change and portal code) | Next usual `apply` ships the portal part; run `docs/learning/testing/MODERATION_TESTING.md` (HANDOFF 27) |
| 14 Dec | End user plan phase 1, EU3 delete my data: public `/account/delete-info` page, delete also removes signed-in feedback, form entries and the site's leads by e-mail, "Deleted on request" in the Leads tab | 67 | Released (`2.21.0`, kit change, one IAM line: needs `apply`) | `apply`; run `docs/learning/testing/END_USER_PHASE1_TESTING.md` part 3 (HANDOFF 26) |
| 14 Dec | Simpler kit updates: `npm run kit` / `npm run kit update`, deploy never auto-syncs, only tagged releases offered, kit version reported to drawer | 66 | Released (`2.21.0`, kit change + portal route) | `apply` + publish release + rebuild template repo |
| 14 Dec | Portal quick wins: unified Approve/Decline, structured feature choices on new-project approval, unified request counts, Team projects tab | 65 | Released (`2.21.0`, portal pages only) | Next portal publish |
| 14 Dec | Site template repo: `class-student-sites` becomes a token-free template, each site a copy with its own `PORTAL_TOKEN`; deploy skips green without a token; weekly Update kit pull request | 64 | Released (`2.21.0`, kit change) | Publish kit; tick Template, rename, make first copy (HANDOFF 25) |
| 13 Dec | Kit versioning: tags not branches, honest version numbers (V1 built); several kits per portal, teacher pins, version per project (V2 to V5 after the AWS move) | 61 (V1) | Released (`2.21.0` V1 built; V2 to V5 waiting) | After the AWS move, say go for V2 and V3 |
| 13 Dec | Documents in four zones (reference, plans, learning, archive) and the weekly Thursday night upkeep (`docs/DOC_MAINTENANCE.md`) | 60 | Released (`2.21.0`, docs only) | Read weekly report |
| 12 Dec | Build levels (Low, Medium, High, Critical) for the AI that builds an app: level questions, per-editor suggestions, gates, portal limits | 58 | Applied (2.20.0) | Run `docs/learning/testing/BUILD_LEVELS_TESTING.md` checklist (HANDOFF 22); answer CL-D2, D3, D4, D6 to D9 or say defaults |
| 12 Dec | "All features" master switch in the teacher drawer | 57 | Applied (2.20.0) | Run HANDOFF 20 checklist |
| 12 Dec | Teacher portal exports (sites status, leads), plan and phase X1 | 55 | Applied (2.20.0) | Run HANDOFF 21 checklist |
| 12 Dec | Docker export of a student app | 53 | Merged (plan) | Answer X1 to X10 |
| 12 Dec | Structured feedback form (type, area, screenshot) | 52, 54 | Applied (2.20.0) | Run HANDOFF 17 checklist |
| 12 Dec | Public name (second address for a site) | 51 | Applied (2.20.0) | Run HANDOFF 18 checklist |
| 12 Dec | Learning guides (product, Playground) | 47, 49, 50 | Merged (docs) | Read; nothing to apply |
| 12 Dec | Student kit phase 2, K1 to K6 | 39 (plan), 40, 41, 43, 44, 45, 46 | Applied (2.20.0) | Run HANDOFF 14 checklist; K7 to K13 not started |
| 12 Dec | Update strategy, new-version bar (U1, U2) | 34, 37 | Applied (2.20.0) | Test the bar (HANDOFF 14) |
| 12 Dec | Playground AWS mode (save in AWS, not GitHub) | 36 | Planned (merged) | Decide whether to build phase A |
| 10 to 12 Dec | Playground (GitHub repo per project) | 21, 33, 48 | Applied (2.20.0), **parked** (off) | GitHub App setup only when needed (HANDOFF 7, 15) |
| 10 Dec | Beta readiness, ranked list | 32 | Planned (merged) | Answer B1 to B5; console items (Lambda limit, leave Free plan, branch protection) |
| 10 Dec | Google Play publishing (TWA) | 31 | Planned (merged) | Play paperwork (organisation account, D-U-N-S); decide P1 to P6 |
| 10 Dec | App baseline (shell, profile, settings, legal) | 23 to 30 | Applied (2.20.0) | Run `docs/learning/testing/APP_BASELINE_TESTING.md` |
| 10 Dec | Lead analytics, phase L1 | 22 | Applied & Tested (2.20.0) | Test the Leads tab checklist (HANDOFF 14) |
| 9 Dec | Teacher shows a master token again | 13, 17 | Applied (2.20.0) | Run `docs/learning/testing/MASTER_TOKEN_TESTING.md` |
| 9 to 10 Dec | Teacher-approved AWS extras (R1 to R4) | 9 (plan), 10, 11, 16 | Applied (2.20.0) | Run `docs/learning/testing/ADMIN_APPROVAL_LIVE_TEST.md` |

## Waiting on Ani

- **Applied & verified:** `student-hosting` is on `2.20.0` (`node setup.mjs verify --user abhishek --profile default` passed all live checks; optional: configure alert email & monthly budget via `node setup.mjs alerts --email <address> --profile default`).
- **Checklists:** run the post-apply checklists in `HANDOFF.md` (sections 14, 17, 18, 20, 21, 22; 24 after the next apply) and the testing guides.
- **Console:** raise the Lambda concurrency limit, move off the Free plan, turn on branch protection and secret scanning.
- **Open decisions:** media resources R1 to R10 (M1 built on defaults; M2a/M2b pending), build levels CL-D2/D3/D4/D6–D9, Docker X1 to X10, beta B1 to B5, Play P1 to P6, Playground AWS mode phase A.
