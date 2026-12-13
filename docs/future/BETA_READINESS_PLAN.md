# Beta readiness: what is still missing before a beta and before Google Play

**Status:** Planned · ranked list B1 to B5 waiting for ani's answers. *(Checked 2026-12-13; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> **Status: plan only, nothing built.** Written 2026-12-10 after the owner asked for a ranked list (Critical, Medium, Low) of the features and hardening a beta needs to feel "industry level", looked at from several angles, before the Google Play work in [PLAY_STORE_PLAN.md](PLAY_STORE_PLAN.md) starts in about two weeks. It builds on [FUTURE.md](../FUTURE.md) section 1 (the release gates), which stays the list of record; this plan ranks and orders that list together with what the recent work (PRs #9 to #31) added.

## 1. The short answer

The platform has more features than it has proof. Nine pull requests are still open, and nothing built since release 2.18.0 (AWS extras, master token, Playground, leads, app baseline) has run on real AWS. So the most important beta work is **not new features**: it is getting what exists merged, applied, tested live, and made safe against three things that hurt a beta most: **a surprise AWS bill, a child's data handled badly, and a bad public site nobody can take down**.

Effort words used below: **S** = under a day, **M** = 2 to 4 days, **L** = a week or more. "Owner" means the work is the owner's own (laptop, AWS or GitHub settings, paperwork); everything else is Claude in cloud PRs.

## 2. Where things stand today (checked 2026-12-10)

- **Open PRs:** #16 (AWS extras caps R3/R4), #19 (CodeQL fix, kit 2.19.1), #22 (leads), #23, #24, #26 to #29 (app baseline plan and phases), #31 (Play plan), plus #1, #6 (Dependabot), #7, #8, #15. #25 and #30 were merged into their stacked branches, not into `main`.
- **Already in place (do not rebuild):** 14 CloudWatch alarms and an AWS Budget with an alert e-mail; point-in-time recovery on the data tables; S3 versioning (30 days) on sites; `export`/`import`; signed releases, CodeQL, Scorecard, checkov, Dependabot; per-student feature switches that default to off; API throttles on each route.
- **Known gaps already written down** in FUTURE.md section 1: no clean-room install of the current version, backup restore never tested live, capacity not measured, no privacy document and no "erase this student", no public abuse path, repository settings not checked, the live account on the AWS Free plan.
- **There is one production environment and no staging stack** (TECHNICAL_SPECIFICATION, section on environments).
- **A risky gap from the build order:** the AWS extras provisioner (R2, PR #11) is on `main`, but its cost caps, pause and revoke (R3, PR #16) are not.

## 3. Critical: do before the beta (and before Play)

| # | What | Why (one line) | Effort |
|---|---|---|---|
| C1 | **Clear the PR backlog in order, with CI green**, then one laptop `plan` and `apply` and the existing test guides (master token, Playground, leads, AWS extras live test, app baseline testing) | Nine open PRs and five untested features; real AWS has found a bug in nearly every feature so far | M (owner 1 to 2 days of testing) |
| C2 | **Cost safety net:** keep `admin` apps (AWS extras) switched off until PR #16 is merged and live-tested; add a platform **"stop spending" switch** that an AWS Budget alarm at 100 percent can trigger (pause extras, backends' extra runs, worker, AI keys) and that the teacher can press by hand | Today a budget only sends an e-mail; a beta must have a brake, not just a warning | M |
| C3 | **Capacity for a real class:** raise the account's Lambda concurrency limit (it is 10, about 3 backend requests at once), re-`apply`, run `tests/live_load.py` for a class of 30 (FUTURE 1.4) | A class of 30 on a 10-limit account sees "busy" errors in the first lesson | S code, owner 1 day (AWS answers in about a day) |
| C4 | **Move the live AWS account off the Free plan** and check the budget amount (FUTURE 1.10) | When the credits end the account can stop, and some instance types are refused | Owner, under 1 hour |
| C5 | **Backups proven:** export, destroy a test install, rebuild, import, and restore one table to a point in time; write the times down in RUNBOOK (FUTURE 1.3) | A backup that was never restored is a hope, not a backup | Owner 1 day, S docs |
| C6 | **Privacy basics for minors (India DPDP):** `docs/PRIVACY.md` (what is stored, where, how long, who sees it), a notice and consent template for parents of students under 18, **"Erase this student"** (one action, with a report, FUTURE 1.6), retention limits and a delete path for leads; decide the open leads consent card (D1) | Students are often minors; the DPDP Rules (notified Nov 2025) make parental consent and erasure duties binding by about May 2027, and Play's Data safety form and the institute's policy need these answers now | M to L |
| C7 | **Abuse path for public sites:** a teacher **takedown queue** fed by the `/report` page (app baseline C, PR #26), a per-site traffic figure and alarm, a spam guard on the lead card (hidden field plus a per-address limit), and a short "what to do on a complaint" runbook (FUTURE 1.7) | Public student sites and lead forms will get spam and, sometimes, bad content; the teacher must be able to see and act in minutes | M |
| C8 | **Teacher account safety:** lockout per username with increasing delay instead of per address (FUTURE O2), and an optional second factor (authenticator app code) for the teacher login | One student on the school network can lock the teacher out today; the teacher login controls everything | S (O2) + M (2FA) |
| C9 | **Repository settings:** branch protection on `main` (CI must pass, no force push), secret scanning with push protection, private vulnerability reporting (FUTURE 1.8) | Many PRs are opened by cloud sessions; `main` must refuse a red or unreviewed merge | Owner, 30 minutes |

## 4. Medium: do during the first weeks of the beta

| # | What | Why | Effort |
|---|---|---|---|
| M1 | **A staging install:** a second stack (other stack name, ideally a second AWS account) that every release is applied to first, plus a written **rollback** step (apply the previous release) and a tested "undo a bad publish" for a student site (S3 versions) | Today every apply goes straight to production | M (owner account setup) |
| M2 | **Live regression suite** grows to knowledge, traces, jobs, Playground, leads and extras, and runs on a schedule against staging (FUTURE 1.5) | Catches what the in-memory fakes miss, before students do | M |
| M3 | **Outside-in uptime checks:** a free uptime monitor on the portal and two sample sites, and alarms for CloudFront 5xx rate and each function's error rate on one CloudWatch dashboard | The existing alarms watch inside AWS; nobody notices if the domain or certificate breaks | S |
| M4 | **AI spend and model health:** low-balance alert for OpenRouter, AI spend per student on the Usage tab (FUTURE O7), and a clear "model retired" message instead of a broken AI (O3) | AI is the cost most likely to move fast and the failure most likely to look like "the platform is broken" | M |
| M5 | **Teacher workload:** create many tokens at once (CSV), class-wide default switches for new students, and an audit log of who changed what (FUTURE O10) | Per-student clicks do not scale past a few dozen, and the audit log answers "who switched this on?" | M to L |
| M6 | **Onboarding:** a one-page teacher quick start and a student "first 30 minutes" page (both linked from the portal), a first-run checklist on the teacher home, and one sample project students can copy | There are 40+ documents; a new teacher needs one page, not a library | M |
| M7 | **Support and feedback:** a "Send feedback / report a problem" button in the portal and the student kit that lands in the Requests tab (with version and page), a known-issues page, and one support e-mail | The pilot's success is measured in support questions (FUTURE 1.9), so they must be collected in one place | S |
| M8 | **Security review pass:** Content-Security-Policy on the teacher portal (FUTURE O11), a self-review against the OWASP ASVS level 1 checklist, and turning the app baseline CSP from report-only to enforced once reports are clean | No third-party review has been done; this is the cheap first step | M |
| M9 | **Pilot numbers:** record "AWS account to first site live" minutes, first publish per student, busy/error answers per class session, support questions, as FUTURE 1.9 asks | Without numbers the beta cannot say if it worked | S |
| M10 | **Site expiry rules written down for teachers and students:** what happens at expiry, archive and delete, and how to keep a site (this is also Play prerequisite P3 below) | Students lose sites without warning today if a token lapses | S |

## 5. Low: later, or only when asked

| # | What | Why it can wait | Effort |
|---|---|---|---|
| L1 | Leads L2 and L3 (people and dedupe, funnels, digest, Hindi, Sheets, Meta Conversions API, webhook) | L1 must be proven first | M each |
| L2 | Hindi (and other language) portal and kit text | Useful for growth, not for safety | L |
| L3 | Co-teacher accounts and several classes per platform | Needed after the pilot, not in it | L |
| L4 | Public status page | The uptime monitor (M3) covers a small beta | S |
| L5 | Real 404 status, offline mode, visit counts for student apps | App baseline left these out on purpose | M |
| L6 | Remove the old permanent-key deploy path (O5), watch pypdf versions (O4), measure cold starts (O1) | Housekeeping | S each |
| L7 | **Growth:** an opt-in gallery of the best student apps, a demo class with a guided tour, a landing page for teachers | Worth doing once the beta is stable and safe | M |
| L8 | Book answer quality track (FUTURE section 2) | Large and separate; only matters to classes that use books | L |

## 6. Looked at from each angle

- **Operations:** C1, C3, C5, M1, M2, M3. The theme is "prove it on real AWS, then never change production first".
- **Money:** C2, C4, M4. A budget e-mail is not a brake; add the brake.
- **Trust and safety:** C6, C7, C8, M8. Minors' data, public content and the teacher's own login.
- **Student experience:** C3 (no "busy" in class), M6, M7, M10 (no lost sites).
- **Teacher workload:** M5, M6, M7. Bulk actions and one inbox for problems.
- **Growth:** M9 first (measure), then L2 and L7.

## 7. What must be done before Google Play publishing starts

Play strikes count against the **whole** developer account (PLAY_STORE_PLAN section 3.3), so these come first:

1. **P1:** C1 done, including the app baseline PRs merged (the privacy page, account page and `/report` page every Play listing points to).
2. **P2:** C6 done: a real privacy policy URL per app, an **account deletion web page** that actually deletes (Play requires it for apps with sign-in), and Data safety answers that match what the app stores.
3. **P3:** site expiry cannot break a published app: the sweeper never archives a site with an Android record (PLAY_STORE_PLAN 6.4), and M10 written down.
4. **P4:** C7 done: a way for users to report content, and the teacher able to take an app's site down fast (Play's user-generated-content rules apply to apps where people post).
5. **P5:** C2 done, so an app that suddenly gets Play traffic cannot run up the bill; per-site traffic alarm from C7 on.
6. **P6:** the owner's paperwork from PLAY_STORE_PLAN section 10 (organisation account, D-U-N-S, institute policy sign-off), and audience set to 13+ or 18+ (no Families) as that plan recommends.

## 8. Suggested order (about two weeks, then Play)

| When | Work | Who |
|---|---|---|
| Days 1 to 2 | C9 repository settings; C4 paid plan; ask AWS for the Lambda limit (C3) | Owner |
| Days 1 to 4 | C1: merge PRs in order with CI green; one `plan`/`apply`; run the test guides; Claude fixes what the tests find | Owner and Claude |
| Days 3 to 6 | C8 (lockout fix first), C2 brake switch, C7 takedown queue and spam guard | Claude PRs, then owner apply |
| Days 5 to 9 | C6 privacy pack and "Erase this student", leads retention; C3 load test; C5 restore drill | Claude PRs; owner tests |
| Days 8 to 10 | M3 uptime checks, M7 feedback button, M10 expiry rules | Claude PRs |
| Day 10 onward | Play phases from PLAY_STORE_PLAN once P1 to P6 are ticked; M1 staging and M2 live suite alongside | Both |

Each batch follows the project rule: PRs merged in order with CI green, HANDOFF.md updated with the new AWS resources, the laptop steps and a post-apply checklist; the owner runs `plan` and `apply`.

## 9. Decisions for the owner

| # | Question | Recommended |
|---|---|---|
| B1 | Who is the beta for: only the owner's institute, or outside teachers too? | Own institute first (smaller privacy and support load), outside teachers after a month |
| B2 | Minimum student age in the beta | 13+ with a parent notice; under-13 only after a separate plan |
| B3 | Teacher second factor: required or optional? | Optional in the beta, required before outside teachers |
| B4 | The "stop spending" brake: automatic at 100 percent of the budget, or e-mail plus one button? | Automatic for extras and the worker, button for backends and AI (so a lesson is not cut mid-class) |
| B5 | Staging in a second AWS account or a second stack in the same account? | Second account (the clean-room install in FUTURE 1.1 needs one anyway) |

## 10. Sources (checked 2026-12-10)

- DPDP Rules 2025, notified November 2025 with an 18-month phased start: [Bar and Bench](https://www.barandbench.com/view-point/meity-notifies-final-digital-personal-data-protection-rules-2025), [Legal 500 on the 18-month countdown](https://www.legal500.com/firms/237811-saga-legal/c-india/news-and-developments/the-privacy-timer-starts-now-analysing-the-dpdp-rules-and-its-18-month-countdown), [India Briefing](https://www.india-briefing.com/news/dpdp-rules-2025-india-data-protection-law-compliance-40769.html). This is a summary, not legal advice; the institute's own counsel should confirm C6.
- Google Play rules: see the sources in [PLAY_STORE_PLAN.md](PLAY_STORE_PLAN.md) section 12 (PR #31).
- Repository facts: `HANDOFF.md`, `docs/FUTURE.md`, `docs/STATUS.md`, `template.yaml`, open PR list on GitHub.
