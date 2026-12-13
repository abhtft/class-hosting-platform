# Notes: planning and status for the Chatwoot agents, Studio, the platform and the AWS move

> **Zone: Plans** (the Chatwoot, Studio and AWS-move side; the class platform's plans are in [../future/](../future/README.md)). Same status words as there: Planned, Building, Built, Dropped. Finished notes move to [../archive/](../archive/README.md) with a one-line why; see [../DOC_MAINTENANCE.md](../DOC_MAINTENANCE.md).

This folder holds the planning notes. Each note says at its top whether it is a plan, built, shipped or superseded. Nothing here is product documentation: the product is described in `docs/` (start with `docs/README.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/RUNBOOK.md`).

This folder is the master copy of the planning notes (moved here from the Studio project's studio-notes folder on 2026-11-20). New notes are written here, not in Studio.

A finished note moves into [../archive/notes/](../archive/README.md) with its links updated in the same change. If code comments still name the old path, a short **Moved** pointer stays at the old path until they no longer do.

## Still open (check the note's status line before acting)

| Note | What it covers |
|---|---|
| `CHATWOOT-CONNECT-PLAN.md` | Connecting an agent to Chatwoot from Studio. C1 and C2 built; C3 (health line) not started. |
| `EMBEDDING-MODEL-MIGRATION-PLAN.md` | Phase 1 (whole-collection migration) is in 2.15.0; the later phases are not started. |
| `EXTRAS-RETRIEVAL-PLAN.md` | Extras and the book search. Track B (Bedrock Knowledge Base) is parked. |
| `MEDIA-NO-REPEAT-PLAN.md` | Media memory: M1 to M3 built; M4 (live check) pending. |
| `MEDIA-LIBRARY-PLAN.md` | Media library: M1 built; the rest waits on the live check. |
| `ORCHESTRATOR-PLAN.md` | Orchestrator: O1 to O4 built; O5 waits for evidence. |
| `ROUTING-CHECKS-PLAN.md` | Routing checks: part R1 built (2026-11-27); the rest open. |
| `QUICK-TOPICS-BUILD-PLAN.md` | Quick topics: Q1a and Q1b built; Q2 (Studio card) open. It replaces the reading order of the two longer quick-topics notes. |
| `KNOWLEDGE-READER-PLAN.md`, `KNOWLEDGE-DOCUMENT-MODE-PLAN.md`, `KNOWLEDGE-QUALITY-PLAN.md`, `KNOWLEDGE-TAB-PLAN.md` | Knowledge: reading documents, quality and the Studio tab. Plans only, approval per phase. |
| `STUDENT-HOME-UI-PLAN.md` | Student home UI. Its status line says "proposed"; check it against the student page rework in 2.15.0 before acting. |
| `TEACHER-FOOTER-BRAND-PLAN.md` | Teacher footer and brand. Draft, waiting for the owner. |
| `DESIGN-AND-API-ADDONS-PLAN.md` | Design and API add-ons. Draft, waiting for the owner. |
| `VOICE-NOTES-PLAN.md`, `TOOL-EXECUTION-PLAN.md`, `ASK-REPLY-PLAN.md`, `GEMINI-KEY-FAILOVER-PLAN.md`, `BEDROCK-HAIKU-PLAN.md` | Plans and ideas, not started or parked. |
| `POSTIZ-RAILWAY-TO-AWS-PLAN.md`, `CHATWOOT-MIGRATION-PLAN.md`, `MIGRATION-AUDIT.md` | The move to a new AWS account and the Chatwoot migration. Check the status before acting. |
| `PHASE-2-SPRINT1-PLAN.md`, `PHASE-2-T2-PLAN.md`, `PHASE-2-T3-PLAN.md`, `PHASE-2-T4-PLAN.md`, `PHASE-2-T6-PLAN.md`, `PHASE-2-SPEC.md`, `PHASE-3-TEST-SUITE-PLAN.md`, `TEST-SUITES-PLAN.md` | The Chatwoot agent phases and their test suites. The owner confirms which are done. |
| `PHASE-A-LATENCY.md` | Latency work (built and committed 2026-12-04). Its handover stays until the owner says otherwise. |
| `LIVE-TEST-ISSUES-2026-12-01.md`, `QUALITY-PRIORITIES-2026-11-27.md`, `READINESS-REVIEW-2026-11-26.md` | Live-test findings and quality priorities. Some items are still open. |
| `T0-AUDIT.md`, `TR0-TRACEABILITY-AUDIT.md`, `ARCHITECTURE-REVIEW-2026-11.md`, `OPEN-SOURCE-TOOLS-2026-11.md`, `REPEATABILITY-PLAN.md`, `CONSISTENCY-PLAN.md`, `REVIEW-GUIDE.md`, `POC-RUNBOOK.md` | Audits, reviews and reference runbooks. Still useful for reference. |

## Archived on 2026-12-13

Moved to [../archive/notes/](../archive/README.md), each with a banner saying why: `QUICK-TOPICS-PLAN.md`, `QUICK-TOPICS-HYBRID-ADDENDUM.md`, `PHASE-1-SPEC.md`, `PHASE-1-SPEC-v2.md`, `HANDOFF-agent-studio.md`, `STUDENT-LIMITS-VIEW-PLAN.md`, `RELEASE-2.15.0-PLAN.md`, `LEAD-ANALYTICS-PLAN.md` (superseded by `../future/LEAD_ANALYTICS_PLAN.md`), `STUDENT-SITE-BUTTON-PLAN.md`, `TEACHER-STUDENT-VIEW-PLAN.md` (a **Moved** pointer stays here because code names it), `SIMPLE-PEOPLE-TOKEN-PLAN.md`, `MOBILE-AND-INSTALL-PLAN.md`.

## Status lines that look out of date (check with the owner, do not act on them)

- `DRIVE-MEDIA-PLAN.md`, `DRIVE-MEDIA-SPIKE.md`, `DRIVE-MEDIA-TESTING-GUIDE.md` say "branch `feat/drive-media`, not merged", but `lambda/drive_media.py` and its tests are on `main`.
- `DOCS-AND-FEEDBACK-PLAN.md` says "nothing built yet"; the portal Help page and Feedback button and the kit's `HelpPage.tsx` and `FeedbackButton.tsx` are built (CHANGELOG 2.17.0).
- `CHATWOOT-CONNECT-PLAN.md`, `MEDIA-NO-REPEAT-PLAN.md`, `MEDIA-LIBRARY-PLAN.md` say "not deployed"; several releases were applied since.
- `STUDENT-ONE-REPO-PLAN.md` says "P1 in progress (2026-12-08)".

## Where to start

- The AWS move: `MIGRATION-AUDIT.md`, then `POC-RUNBOOK.md` for testing.
- The current release and what is live: [../STATUS.md](../STATUS.md) and [../WORK_TRACKER.md](../WORK_TRACKER.md).
- Live problems: `LIVE-TEST-ISSUES-2026-12-01.md`.
