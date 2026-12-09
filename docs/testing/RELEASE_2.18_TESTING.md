# Testing: release 2.18.0 (master token, requests R1/R2, portal logo and install)

Hand-over checklist for the owner. Order: automated, local, real AWS. Real-AWS steps follow HANDOFF section 2 (throwaway account first; `plan` shown, then `apply <id>` only after you approve that plan).

## 1. Automated (no AWS)

```bash
pip install boto3
node tests/run.mjs          # expect: "All local tests passed" (checked 2026-12-09 on a clean container)
```
Focused files: `tests/test_master_token.py`, `tests/test_master_token_page.mjs`, `tests/test_resource_requests.py`, `tests/test_provisioning.py`, `tests/test_mcp.mjs`, `tests/test_portal_mobile.mjs`.

R3 (caps, pause, expiry, move back, audit): `python tests/test_grant_lifecycle.py` and `node tests/test_extras_page.mjs`. Local page: `python tests/dev_server.py 8777`, sign in, open Carol: the **AWS extras** section shows $0.80 of $5.00; Pause on the queue turns it to "paused by you" and Resume undoes it. (Pausing the schedule needs real Scheduler, so it fails locally.)

## 2. Local run

`python tests/dev_server.py 8777`, then follow [MASTER_TOKEN_TESTING.md](MASTER_TOKEN_TESTING.md) section 2. Phone layout: open `teacher.html` at 390px width; the tabs scroll sideways, inputs are 16px.

## 3. Real AWS (test account first)

| # | Do | Expect |
|---|---|---|
| 1 | `node setup.mjs plan --profile <test>` > file, read it | Adds `StudentExtendedBoundary`, `StudentProvisionRole`, alert-topic publish for the portal function; removes nothing live |
| 2 | `node setup.mjs apply <id> --profile <test>` | Succeeds; portal and kit 2.18.0 published |
| 3 | `node setup.mjs verify --user <name> --profile <test>` | Green |
| 4 | New project, then Show / Copy on its card | Same token each time; logged `master_token_shown` |
| 5 | Student editor: `check_capabilities`, draft, submit a request | Alert e-mail arrives; card in Requests tab |
| 6 | Approve, Adjust, Ask for changes, Decline each once | Feature switches match; project marked `admin` on approve |
| 7 | Request a `queue` and a `schedule` | Card shows the CloudFormation plan; Approve creates stack `<stack>-app-<slug>`; app gets `CLASS_RES_QUEUE_URL` / `CLASS_RES_SCHEDULE` |
| 8 | Read function logs | No `AccessDenied` |
| 9 | `python tests/live_smoke.py` | Passes |
| 9a | R3: for an app with a queue, send a few messages, then set the app cap to `0.01` (`POST /api/admin/tokens/{id}/extras/limits`) and run the sweeper (invoke the sweep function) | Queue paused, `CLASS_RES_QUEUE_URL` gone from the function, one e-mail; `GET /api/admin/grants/audit` shows `grant_paused` |
| 9b | R3: pause then resume the schedule | Schedule `DISABLED` then `ENABLED` in EventBridge Scheduler |
| 9c | R3: `move-back` with `{"confirm": true}` | Function back on the sandbox role, stack `<stack>-app-<slug>` deleted, project is `user` |
| 10 | `node setup.mjs destroy --everything --yes --profile <test>`, list leftovers | Nothing left |

Only then repeat 1 to 3 on production, and release (HANDOFF section 3).
