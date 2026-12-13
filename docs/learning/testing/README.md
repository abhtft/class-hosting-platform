# Test checklists

> **Zone: Learning.** Step-by-step checks ani runs on the real platform after an apply (owner rule: real-AWS testing is batched once per 3 to 5 features; token, login, IAM and money features are tested on their own). The automated suite (`node tests/run.mjs`) runs on every pull request and is not repeated here.

| Checklist | Feature | Live state (2026-12-13) |
|---|---|---|
| [ADMIN_APPROVAL_LIVE_TEST.md](ADMIN_APPROVAL_LIVE_TEST.md) | AWS extras R1 to R4 ([../../AWS_EXTRAS.md](../../AWS_EXTRAS.md)) | Applied in 2.20.0; to run (IAM and money: on its own) |
| [MASTER_TOKEN_TESTING.md](MASTER_TOKEN_TESTING.md) | Teacher shows a master token | Applied in 2.20.0; to run (token: on its own) |
| [APP_BASELINE_TESTING.md](APP_BASELINE_TESTING.md) | App baseline A to G ([../../APP_BASELINE.md](../../APP_BASELINE.md)) | Applied in 2.20.0; to run |
| [BUILD_LEVELS_TESTING.md](BUILD_LEVELS_TESTING.md) | Build levels L1 to L3 ([../../BUILD_LEVELS.md](../../BUILD_LEVELS.md)) | Applied in 2.20.0; to run |
| [SITE_FEEDBACK_TESTING.md](SITE_FEEDBACK_TESTING.md) | Feedback form on student sites ([../../SITE_FEEDBACK.md](../../SITE_FEEDBACK.md)) | Built, not applied yet; run after the next Sunday apply |
| [PLAYGROUND_TESTING.md](PLAYGROUND_TESTING.md) | Playground ([../../PLAYGROUND.md](../../PLAYGROUND.md)) | Applied, parked; run only when a project needs it |
| [CHATWOOT_TRACES_TESTING.md](CHATWOOT_TRACES_TESTING.md) | Chatwoot traces ([../../TRACE_SCHEMA.md](../../TRACE_SCHEMA.md)) | Reference for the Chatwoot agents |

Other post-apply checklists are inside [../../../HANDOFF.md](../../../HANDOFF.md) (the "Waiting for the laptop" and "Built" sections). Finished release checklists move to [../../archive/testing/](../../archive/README.md).
