# Phase A: faster front door for Agent Studio (public beta)

Status: **built 2026-12-04; all offline tests pass; cfn-lint and checkov show nothing new. Committed as `f4a34d3` (not by the session that wrote this note).**
**Live check (read-only, 2026-12-04, after that commit): not live yet.** The commit message says it was deployed from the working tree, but the running gateway, storage and Chatwoot admin functions still had 256 MB and `PER_IP_PER_MINUTE` 120, the Chatwoot admin API 40/20, the CloudFront backend keep-alive 5 s, and the last stack update ended 17:23 UTC. Check these again after the next deploy.
**Re-checked about 23:30 IST the same day: unchanged (still not live), and no change set is waiting.**
Source of the numbers: the Studio repository, `docs/BETA-LIMITS-PLAN.md` (measurements and the limits table) and `docs/PERFORMANCE-PLATFORM-REQUEST.md`.

## What changed

| Area | Change | Why |
|---|---|---|
| Memory | `GatewayFunction`, `StorageFunction`, `ChatwootAdminFunction`: 256 to 1024 MB | Lambda CPU follows memory; these were the slow cold starts on Studio's path |
| Connections | CloudFront keeps the connection to the backend API open 60 s (`OriginKeepaliveTimeout`) | No new TLS connection after each quiet moment |
| Clients | `chatwoot_admin.py` makes one AWS client per service and one table object per table name per function instance | A new client per call cost a fresh connection |
| Throttles | Storage API and Chatwoot API: 40/20 to 500/250 (burst/rate). Knowledge API 40/20 to 200/100. AI proxy API 20/10 to 100/50 | Studio sends several calls per click |
| Visitor limit | `PER_IP_PER_MINUTE` 120 to 1000 | A school or office behind one address shares it |
| One student's own cap | New teacher field `inflight_per_student` (0 = platform default; up to 500). Gateway uses it; the teacher's run-allowance dialog has the field; account transfer keeps it | Studio is one student, so every Studio user shared a cap of 8 |
| Reserved concurrency | New parameters `GatewayReservedConcurrency`, `StorageReservedConcurrency`, `ChatwootAdminReservedConcurrency`, default 0 (no reservation) | Ready for after the account limit is raised; reserving 0 would switch a function off, so 0 creates nothing |

## Differences from the approved table

- **Global in-flight cap (R2, "600"): not changed.** The installer derives it from the account's Lambda limit and caps it at 250 because one request can hold up to four executions. 600 would need about 2,400 executions. It stays as the installer sets it.
- **Reserved concurrency (L1 to L4): not switched on.** It needs the Service Quotas increase first. A reservation for the Studio backend `sd-studio` (L4) is not built.
- **Chatwoot API throttle:** the WhatsApp webhook and Studio's admin calls share one API, so both get 500/250.

## Not part of code (the owner or teacher does these)

1. Optional, takes days: Service Quotas, AWS Lambda, "Concurrent executions", request 3000.
2. Deploy: `node setup.mjs upgrade` (or `plan`, read the change set, then `apply`). **Read the change set before applying.**
3. After deploy, in the teacher portal: the `studio` student's run allowance dialog: **Requests at once = 150**, runs allowed **500,000** per month. Storage operations allowance: **200,000 per day** (read the current value first).
4. Only after the account limit is granted: set the three `...ReservedConcurrency` parameters (suggested 700 / 300 / 200).
5. Alarms and dashboard (M1 to M3 of the plan) and `sd-studio` reservation: not built yet.

Note on step 3: a Studio request holds Studio's gateway and Studio's own function, so 150 at once can use a large share of an account limit of 1000. If other classes use the platform at the same time, start lower (for example 60) or wait for the quota increase.

## Cost

More memory costs more per millisecond but runs shorter; the estimate for the three functions is a few US dollars a month at beta volume. Throttles and the keep-alive cost nothing. Nothing in this phase starts an always-on resource.

## Rollback

Revert the commit and deploy again; each old value is in the git history. The per-student cap can be undone at once by setting it back to 0 in the portal.

## Tests

`node tests/run.mjs` (all local tests). New checks: per-student cap in `tests/test_backend.py`, client reuse in `tests/test_chatwoot_admin.py`, memory, reservation and keep-alive guards in `tests/test_template_backend.py`.
