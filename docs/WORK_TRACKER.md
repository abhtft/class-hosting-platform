# Work tracker: what is in flight

One screen of every plan and feature worked on in parallel since 9 December 2026, newest first. Updated after each batch of work. For **what is built and how well it is proven** by area, see [STATUS.md](STATUS.md); for unbuilt work, [FUTURE.md](FUTURE.md); for the exact laptop steps, [../HANDOFF.md](../HANDOFF.md).

**Last checked:** 2026-12-12 17:50 UTC, against GitHub (PR states and CI) and HANDOFF.md.

**States:** Planned (plan doc only) · Built (PR open) · Merged (on `main`) · Applied (live on AWS) · Tested (checked live). Nothing since release 2.11.0 has been applied on AWS yet (HANDOFF section 14), so no row is past **Merged**.

| Date | Feature or plan | PRs | State | Ani's next step |
|---|---|---|---|---|
| 13 Dec | Student media resource folder and catalog (local, then Drive via Studio) | 59 | Merged (plan) | Answer R1 to R10; say whether to build M1 and M2a |
| 12 Dec | Build levels (Low, Medium, High, Critical) for the AI that builds an app: level questions, per-editor suggestions, gates | PR #58 (L1, L2, L3); L4 not built | Built, PR open | Laptop apply with HANDOFF 14 and 22 (kit and portal code, no new resource), then `docs/testing/BUILD_LEVELS_TESTING.md`; answer CL-D2, D3, D4, D6 to D9 or say defaults |
| 12 Dec | "All features" master switch in the teacher drawer | 57 | Merged | Code-only apply (HANDOFF 20), then its checklist |
| 12 Dec | Teacher portal exports (sites status, leads), plan and phase X1 | 55 | Merged | Code-only apply (HANDOFF 21), then its checklist |
| 12 Dec | Docker export of a student app | 53 | Planned, PR open, CI green | Answer X1 to X10; merge |
| 12 Dec | Structured feedback form (type, area, screenshot) | 52, 54 | Merged | Laptop apply (HANDOFF 17), then its checklist |
| 12 Dec | Public name (second address for a site) | 51 | Merged | Code-only apply (HANDOFF 18), then its checklist |
| 12 Dec | Learning guides (product, Playground) | 47, 49, 50 | Merged (docs) | Read; nothing to apply |
| 12 Dec | Student kit phase 2, K1 to K6 | 39 (plan), 40, 41, 43, 44, 45, 46 | Merged | Laptop apply (HANDOFF 14); K7 to K13 not started |
| 12 Dec | Update strategy, new-version bar (U1, U2) | 34, 37 | Merged | Apply with HANDOFF 14; test the bar |
| 12 Dec | Playground AWS mode (save in AWS, not GitHub) | 36 | Planned (merged) | Decide whether to build phase A |
| 10 to 12 Dec | Playground (GitHub repo per project) | 21, 33, 48 | Merged, **parked** (off) | Apply with HANDOFF 14; GitHub App setup only when needed (HANDOFF 7, 15) |
| 10 Dec | Beta readiness, ranked list | 32 | Planned (merged) | Answer B1 to B5; console items (Lambda limit, leave Free plan, branch protection) |
| 10 Dec | Google Play publishing (TWA) | 31 | Planned (merged) | Play paperwork (organisation account, D-U-N-S); decide P1 to P6 |
| 10 Dec | App baseline (shell, profile, settings, legal) | 23 to 30 | Merged | Apply with HANDOFF 14; run APP_BASELINE_TESTING |
| 10 Dec | Lead analytics, phase L1 | 22 | Merged | Apply with `--enable leads`; test the Leads tab |
| 9 Dec | Teacher shows a master token again | 13, 17 | Merged | Apply; run MASTER_TOKEN_TESTING |
| 9 to 10 Dec | Teacher-approved AWS extras (R1 to R4) | 9 (plan), 10, 11, 16 | Merged | Apply; run ADMIN_APPROVAL_LIVE_TEST |

## Waiting on Ani

- **Merge:** PR 53 (Docker plan), PR 55 (exports, after its conflict with main is fixed), PR 57 (master switch).
- **Laptop, once:** `git pull`, `node setup.mjs plan --enable leads --profile default > plan.txt`, review, `node setup.mjs apply <plan id> --profile default`. One apply covers every merged row (HANDOFF 14, 17, 18 and 20). Then the checklists in HANDOFF 14, 17, 18 and 20.
- **Console:** raise the Lambda concurrency limit, move off the Free plan, turn on branch protection and secret scanning.
- **Open decisions:** portal exports (PR 55), Docker X1 to X10, beta B1 to B5, Play P1 to P6, Playground AWS mode phase A.
