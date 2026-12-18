# Features: one dated list

Every feature and plan, newest first, whichever tool did the work (Claude, Antigravity, Claude Code or by hand). Each feature has one **label** like `F-preview`. The same label goes on every branch and pull request for that feature, and the pull request that changes a feature also updates its row here. The rule for AI tools is in [AGENTS.md](AGENTS.md).

Ani's tracker sheet in Drive ("Teacher platform - feature tracker", tab Features) mirrors this table, newest first. For what is built and how well it is proven by area, see [docs/STATUS.md](docs/STATUS.md). Work started before 13 December 2026 is in [docs/WORK_TRACKER.md](docs/WORK_TRACKER.md).

**Last checked:** 18 Dec 2026, through PR #106 (PR #104, retry time limits, has no row yet). Newer rows come with their own PRs. `main` is at release `v2.22.0`, `develop` is at `2.23.0-dev`.

**Night runs:** Ani picks what Claude Code builds at night in the Google Sheet "Night runs - features for Claude Code", not here. A row runs only when its Order and Model are both filled. How it works: [docs/NIGHT_RUNS.md](docs/NIGHT_RUNS.md).

**States:** Planned (plan only) · In progress · PR open · Merged (on `develop`) · Released (on `main`, with the version) · Live (applied to prod) · Tested (checked live). GitHub does not show applies, so a Released row may already be Live: change it when you apply.

| Date | Feature | State | PRs (tool) | Next for Ani |
|---|---|---|---|---|
| 18 Dec | **F-lettering** Lettering presets: six add-ons that give a site its heading font by kind of site (with a Hindi partner and a script line where it fits), built into the site, with check warnings; Google Fonts leave the security policy | PR open | #118 (Claude) | Merge, publish the kit to dev, add a preset to a zz- project and look at it on a phone (CP1 and CP2 in the PR) |
| 18 Dec | **F-admin-emails** The owner and up to 5 admin e-mails: Google sign-in for admins and the owner, owner-only actions, a password step for each change, activity record (behind `StaffEnabled`, off by default) | Merged | #119 (Claude) | Apply dev with `StaffEnabled=true`, run the testing guide |
| 18 Dec | **F-teacher-signin** Teacher sign-in hardening: random origin secret made by the installer, teacher routes refuse calls that skip CloudFront, account slowdown after five wrong passwords with one alert e-mail an hour, teacher login kept encrypted (`admin.mjs teacher-migrate`) | Merged | #115 (Claude) | Apply dev, run `teacher-migrate`, then the CP1 to CP3 dev tests in the PR |
| 17 Dec | **F-night-script** Night runs: `npm run night` builds the rows Ani picks in the night sheet with Claude Code, one checkpoint each, as draft PRs | Merged | #108 (Claude), plan files #110 | Publish the sheet, add `night.config.json`, run `npm run night -- --dry-run`, then the 11:55 PM task |
| 17 Dec | **F-brand-logo** New platform logo in the Studio logo's style: the guiding star over a tech stack (tab icon, install icons, and the new portal's sidebar and start page) | Merged | #107 (Claude) | `portal-publish` |
| 16 Dec | **F-feature-tracker** This list, feature labels on every branch and PR, and the PR template that asks for them | Merged | #96 (Claude) | Every tool follows `AGENTS.md` |
| 16 Dec | **F-ai-retries** One central model priority list (Priority 1, Fallback 1, Fallback 2) and the same retry rules for every AI call; site chat falls back to OpenRouter | Step 0 Merged (Bedrock off by a setting); the rest Planned | #106 (Claude) | Test step 0 on dev, then say go for step 1 |
| 16 Dec | **F-portal-ui** Teacher and student portal UI upgrade: React, Vite and TypeScript built beside `web/` screen by screen, sidebar, leads funnel, student workspace | Merged | #97, #98, #99, #100, #101, #102, #105; #103 server lead summaries, off by default (Claude) | Test on dev with the portal testing guide |
| 16 Dec | **F-error-pages** Proper error pages for student sites (missing, offline, not found) behind an `ErrorPagesEnabled` switch | Planned (all 11 picks taken) | none yet | Say go; dev proof first |
| 16 Dec | **F-domain-headers** Security headers on student custom domains (the gap the error pages plan found) | Planned | none yet | Nothing yet |
| 16 Dec | **F-preview** Preview address per project; the token publishes to the preview, and only a signed-in person presses Make live (with Undo); teacher can approve every Make live; kit deploys to the preview | Merged (kit `2.23.0-dev`) | #91, #92, #93, #94, #95 (Claude) | Apply dev with `PreviewEnabled=true` and run the test checklist |
| 15 Dec | **F-visit-fixes** Fixes from a visitor test of a live site: Enquire no longer sits on top of an older Install bar; deploy builds the media catalog | Merged | #90 (Claude) | Ships with the next release |
| 15 Dec | **F-custom-domains** Student domains open with and without `www.`; fix for the optional CloudFront parameter; plan for apex and www on every site, dev and prod | Released `v2.22.0` (apex and www plan: Planned) | #84 (Claude), #86 (abhtft) | Apply; answer the apex and www plan |
| 14 Dec | **F-release-flow** Releases `2.21.0` and `2.22.0`, version bumps on `develop`, a one-command promote tool, release test fix | Released `v2.22.0` | #80, #81, #82, #83, #85, #87, #88 (abhtft; Antigravity on #80) | Use `tools/promote.mjs` for the next release |
| 14 Dec | **F-site-template** The site template repo: token-free, rebuilt from the released kit `2.21.0`, weekly Update kit PR | Released `v2.21.0` | #64; class-student-template #1, #2 (Claude) | Make the first copy from the template |
| 14 Dec | **F-environments** Two environments: `develop` to a dev stack, `main` to prod; per-stack names for the dev stack; the Cloud Dev site on the dev kit | Released `v2.21.0` | #69, #71; cloud-dev #1 (Claude) | Require the `test` check on `main` and `develop` |
| 14 Dec | **F-account-move** Deploy checklists (dev install, account move, weekly applies) and move tool fixes (carries Chatwoot, AI keys, backend settings) | Released `v2.21.0` | #72, #74 (Claude) | Rehearse `transfer` with a throwaway class |
| 14 Dec | **F-windows-tests** Test suite fixes for Windows | Released `v2.21.0` | #77, #79 (abhtft) | Nothing |
| 14 Dec | **F-app-quality** Student app quality phase 1: visit test, kind of app, one floating thing at a time; later phases planned | Released `v2.21.0` | #75 (Claude) | Apply and publish the kit; say go for the next phase |
| 14 Dec | **F-teacher-inbox** One Inbox of what waits on the teacher, and replies to student feedback | Released `v2.21.0` | #76 (Claude) | Next portal publish |
| 14 Dec | **F-site-chat** Studio chat on client sites: a bubble answered by the business's Studio agent | Released `v2.21.0` | #73; Studio #8 (Claude) | Plan and apply on a stack with Chatwoot on, deploy Studio, run the site chat test |
| 14 Dec | **F-end-user-p1** End user plan phase 1: delete my data (EU3), moderation and takedown queue (EU4), enforced security policy (EU16) | Released `v2.21.0` | #67, #68, #70 (Claude) | Apply and publish the kit; run the testing guides |
| 14 Dec | **F-portal-quick-wins** Clearer requests, Approve and Decline everywhere, simpler student labels | Released `v2.21.0` | #65 (Claude) | Next portal publish |
| 13 Dec | **F-kit-versions** One version number names one kit, kit updates only on purpose to a released kit, pin and version box in the site template | Released `v2.21.0` (pin and version box: Merged) | #61, #66, #89 (Claude) | V2 and V3 planned for January |
| 13 Dec | **F-media** Student media folder phase M1: `resources/`, `npm run media`, photo location stripped, `<Media id>` | Released `v2.21.0` (M2a and M2b: Planned) | #59 (plan, Claude), #78 (Antigravity) | Run the media testing guide; decide M2a and M2b |
| 13 Dec | **F-site-feedback** A proper Feedback form on every student site, teacher switch and inbox | Released `v2.21.0` | #63 (Claude) | Apply; run the site feedback test |
| 13 Dec | **F-studio-books** Studio books: store now, read later, embedding cache | PR open (platform part Released `v2.21.0`) | #62 (Claude); Studio #7 open | Apply the platform, then merge Studio #7 |
| 13 Dec | **F-docs-zones** Docs in four zones and the weekly upkeep runbook | Released `v2.21.0`; weekly run 18 Dec PR open | #60, weekly run 18 Dec (Claude) | Read the weekly report; merge the weekly run PR |
