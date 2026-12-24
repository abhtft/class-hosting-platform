# Plans: work that is not finished

> **Zone: Plans.** Every file here is a plan with at least one phase still wanted. [../FUTURE.md](../FUTURE.md) stays the one list of unbuilt items; these files hold the design behind them. Reference pages never describe anything that is only here.

## The status header (every plan)

The second line of each plan is one status line:

```
**Status:** <Planned | Building | Built | Dropped> · <what is built, what is open>. *(Checked <date>; ...)*
```

| Status | Meaning | Where the file lives |
|---|---|---|
| **Planned** | Agreed or proposed, nothing built | here |
| **Building** | Some phases built (and described in a reference page), more phases still wanted | here |
| **Built** | Every wanted phase is built and the behaviour is in a reference page; leftovers are items in [../FUTURE.md](../FUTURE.md) | moves to [../archive/](../archive/README.md) in the next weekly run |
| **Dropped** | Not going ahead; the banner says why | moves to [../archive/](../archive/README.md) |

The older, longer status sentences inside the plans are kept as history; the one-line header is the one to trust. The weekly run ([../DOC_MAINTENANCE.md](../DOC_MAINTENANCE.md)) checks each header against what merged.

## The plans (checked 2026-12-25)

| Plan | Status | Open |
|---|---|---|
| [KIT_PHASE2_PLAN.md](KIT_PHASE2_PLAN.md) | Building | K7 to K13; holds the merged Critical, Medium, Low list of all plans |
| [CRITICALITY_LEVELS_PLAN.md](CRITICALITY_LEVELS_PLAN.md) | Building | L4; decisions CL-D2, D3, D4, D6 to D9 |
| [APP_BASELINE_PLAN.md](APP_BASELINE_PLAN.md) | Building | real 404 status, visit counts, error reports, project-card score |
| [EXPORTS_PLAN.md](EXPORTS_PLAN.md) | Building | X2, X3 |
| [LEAD_ANALYTICS_PLAN.md](LEAD_ANALYTICS_PLAN.md) | Building | phases after L1 |
| [UPDATE_STRATEGY_PLAN.md](UPDATE_STRATEGY_PLAN.md) | Building | U3, U4 (with Play) |
| [MEDIA_RESOURCE_PLAN.md](MEDIA_RESOURCE_PLAN.md) | Building | M1 built; M2a, M2b open |
| [DOCKER_EXPORT_PLAN.md](DOCKER_EXPORT_PLAN.md) | Planned | decisions X1 to X10 |
| [BETA_READINESS_PLAN.md](BETA_READINESS_PLAN.md) | Planned | B1 to B5 |
| [PLAY_STORE_PLAN.md](PLAY_STORE_PLAN.md) | Planned | P1 to P6, Play paperwork |
| [PLAYGROUND_AWS_MODE_PLAN.md](PLAYGROUND_AWS_MODE_PLAN.md) | Planned | whether to build phase A |
| [RAG_ROADMAP.md](RAG_ROADMAP.md) | Planned | all (trace storage built) |
| [CONFIGURATION_PLAN.md](CONFIGURATION_PLAN.md) | Planned | all |
| [MIGRATION_PLAN.md](MIGRATION_PLAN.md) | Planned | all |

Three files here are only **Moved** pointers to the archive (`ADMIN_APPROVAL_PLAN.md`, `MASTER_TOKEN_PLAN.md`, `PLAYGROUND_PLAN.md`), kept because code comments name these paths.

## Plans kept outside the repository

By the owner's rule (12 Dec 2026) a plan gets a pull request only when the feature is built. Until then it lives in the project files folder, `plans/`:

| Plan (project files) | Status |
|---|---|
| `plans/KIT_VERSIONING_PLAN.md` | Planned (13 Dec) |
| `plans/PLATFORM_REVIEW_AND_BUSINESS_VERDICT.md` | Review, not a plan (13 Dec) |
| Structured feedback on every student site | Building (night run 14 Dec; plan in the thread and project memory) |

The Chatwoot, Studio and AWS-move planning notes are in [../notes/](../notes/README.md), with the same status words.
