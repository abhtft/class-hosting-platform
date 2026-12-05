# Notes: planning and status for the Chatwoot agents, Studio, the platform and the AWS move

This folder holds the planning notes. Each note says at its top whether it is a plan, built, shipped or superseded. Nothing here is product documentation: the product is described in `docs/` (start with `docs/README.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/RUNBOOK.md`).

This folder is the master copy of the planning notes (moved here from the Studio project's studio-notes folder on 2026-11-20). New notes are written here, not in Studio.

A finished note moves into `archive/` only when no code, test or doc links to it; the links are updated in the same change.

## Still open (check the note's status line before acting)

| Note | What it covers |
|---|---|
| `RELEASE-2.15.0-PLAN.md` | Release 2.15.0: changelog, docs, version and tag. |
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
| `TEACHER-STUDENT-VIEW-PLAN.md`, `SIMPLE-PEOPLE-TOKEN-PLAN.md` | Built and shipped (teacher student view; people and tokens). Kept here because code, tests and docs refer to them. |
| `T0-AUDIT.md`, `TR0-TRACEABILITY-AUDIT.md`, `ARCHITECTURE-REVIEW-2026-11.md`, `OPEN-SOURCE-TOOLS-2026-11.md`, `REPEATABILITY-PLAN.md`, `CONSISTENCY-PLAN.md`, `REVIEW-GUIDE.md`, `POC-RUNBOOK.md` | Audits, reviews and reference runbooks. Still useful for reference. |

## Proposed for `archive/` (owner to approve; no file moved yet)

These are finished or replaced. They are not moved in 2.15.0 yet, because other notes link to them and the links must be updated in the same change.

- `QUICK-TOPICS-PLAN.md` and `QUICK-TOPICS-HYBRID-ADDENDUM.md`: replaced by `QUICK-TOPICS-BUILD-PLAN.md`.
- `PHASE-1-SPEC.md` and `PHASE-1-SPEC-v2.md`: replaced by `PHASE-1-SPEC-FINAL.md`.
- `HANDOFF-agent-studio.md`: replaced by `HANDOFF-agent-studio-v2.md`.
- `STUDENT-LIMITS-VIEW-PLAN.md`: built and committed in 2.15.0 (`e4c5cf6`); no code or test links to it.

## Where to start

- The AWS move: `MIGRATION-AUDIT.md`, then `POC-RUNBOOK.md` for testing.
- The current release: `RELEASE-2.15.0-PLAN.md`.
- Live problems: `LIVE-TEST-ISSUES-2026-12-01.md`.
