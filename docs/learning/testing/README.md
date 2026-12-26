# Test checklists

> **Zone: Learning.** Step-by-step checks ani runs on the real platform after an apply (owner rule: real-AWS testing is batched once per 3 to 5 features; token, login, IAM and money features are tested on their own). The automated suite (`node tests/run.mjs`) runs on every pull request and is not repeated here.

| Checklist | Feature | Live state (2026-12-13) |
|---|---|---|
| [ADMIN_APPROVAL_LIVE_TEST.md](ADMIN_APPROVAL_LIVE_TEST.md) | AWS extras R1 to R4 ([../../AWS_EXTRAS.md](../../AWS_EXTRAS.md)) | Applied in 2.20.0; to run (IAM and money: on its own) |
| [MASTER_TOKEN_TESTING.md](MASTER_TOKEN_TESTING.md) | Teacher shows a master token | Applied in 2.20.0; to run (token: on its own) |
| [APP_BASELINE_TESTING.md](APP_BASELINE_TESTING.md) | App baseline A to G ([../../APP_BASELINE.md](../../APP_BASELINE.md)) | Applied in 2.20.0; to run |
| [MODERATION_TESTING.md](MODERATION_TESTING.md) | Moderation and the report queue, end user plan EU4 ([../../APP_BASELINE.md](../../APP_BASELINE.md)) | Built, not applied; to run after the next apply |
| [BUILD_LEVELS_TESTING.md](BUILD_LEVELS_TESTING.md) | Build levels L1 to L3 ([../../BUILD_LEVELS.md](../../BUILD_LEVELS.md)) | Applied in 2.20.0; to run |
| [MEDIA_TESTING.md](MEDIA_TESTING.md) | Student media resource folder, Phase M1 ([../../MEDIA.md](../../MEDIA.md)) | Built in `2.21.0-dev` (kit only); to run |
| [SITE_FEEDBACK_TESTING.md](SITE_FEEDBACK_TESTING.md) | Feedback form on student sites ([../../SITE_FEEDBACK.md](../../SITE_FEEDBACK.md)) | Built, not applied yet; run after the next Sunday apply |
| [PLAYGROUND_TESTING.md](PLAYGROUND_TESTING.md) | Playground ([../../PLAYGROUND.md](../../PLAYGROUND.md)) | Applied, parked; run only when a project needs it |
| [END_USER_PHASE1_TESTING.md](END_USER_PHASE1_TESTING.md) | End user plan phase 1: delete my data (EU3); moderation, security rules and feedback replies added as built | Built, waiting for `apply` |
| [SECURITY_POLICY_TESTING.md](SECURITY_POLICY_TESTING.md) | End user plan phase 1: the enforced security policy for student apps (EU16) | Built, waiting for `apply` and the kit release |
| [SITE_CHAT_TESTING.md](SITE_CHAT_TESTING.md) | Studio chat on client sites: the bubble, the switches, limits, nothing kept | Built, waiting for the AWS move and `apply` |
| [CHATWOOT_TRACES_TESTING.md](CHATWOOT_TRACES_TESTING.md) | Chatwoot traces ([../../TRACE_SCHEMA.md](../../TRACE_SCHEMA.md)) | Reference for the Chatwoot agents |
| [LEAD_CAPTURE_TESTING.md](LEAD_CAPTURE_TESTING.md) | Every enquiry reaches the Leads tab: calls, WhatsApp, e-mail, own forms ([plan](../../plans/F-lead-capture.md)). Real caller numbers: [How to test](../../plans/F-lead-capture.md#8-how-to-test) | CP1 to CP3 live, rows 12 to 18 to run; caller numbers built, off, not applied |
| [RELEASE_3_3_0_TESTING.md](RELEASE_3_3_0_TESTING.md) | What is new in 3.3.0: dev results, choices, known gaps, and the live test | Dev tested and live applied 2026-12-26; live test to run |
| [RELEASE_3_1_0_TESTING.md](RELEASE_3_1_0_TESTING.md) | What is new in 3.1.0, on the dev platform, before promotion | Dev applied 2026-12-24; to run |
| [LIVE_UPGRADE_3_0_1_TESTING.md](LIVE_UPGRADE_3_0_1_TESTING.md) | The whole live platform after the upgrade from 2.22.0 to 3.0.1 | Applied 2026-12-20; to run |

Other post-apply checklists are inside [../../../HANDOFF.md](../../../HANDOFF.md) (the "Waiting for the laptop" and "Built" sections). Finished release checklists move to [../../archive/testing/](../../archive/README.md).
