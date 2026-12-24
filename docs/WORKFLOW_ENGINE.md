# Workflow engine (n8n beside Studio)

Work that can wait (a follow-up batch, a review request, a lead sent to a sheet) runs on a workflow engine: n8n with PostgreSQL on the teacher's laptop, later on a small VM.
The platform on AWS keeps the job list, the deadlines and everything a customer could see; the laptop only pulls jobs and sends back signed results. A customer's live
reply never waits on the engine, and a laptop that is off delays this work but never loses it.

The plan and its 17 decisions are in `docs/plans/F-workflow-engine.md` (Claude Doc "Workflow engine beside Studio: verdict and plan", all picks taken 17 Dec 2026).
Feature label: **F-workflow-engine**.

## What is built here, and what comes later

| Step (plan) | Where | State |
|---|---|---|
| E1 platform side: queue + dead-letter queue, job records, events route, heartbeat route, deadline sweeper, engine secret, behind a switch | this repo (`template.yaml`, `lambda/workflow_engine.py`) | **built**, switch off by default |
| E2 laptop: Docker compose with n8n + PostgreSQL + bridge, hello flow | this repo (`engine/`) | **built**; installing it on the laptop is yours (below) |
| E0 laptop basics (Docker Desktop, sleep off, BitLocker, Tailscale) | your laptop | yours |
| E3 failure drills | dev stack + laptop | yours, checklist below |
| E4 Studio screens: job list, engine online/offline, approve button | Studio repo | not in this repo; Studio calls the routes below |
| E5 first real flow (D14: Follow-up Desk batch with owner approval) | `engine/flows/` + a new action kind | later, on your go |
| D13 nightly backup to S3 | needs a bucket | later, with your yes (it is new spend) |
| D16/D17 Claude Code as an `agent_task` worker, OpenRouter key with a cap | later | later, with your yes |

Studio's own plan file (`docs/AUTOMATION-AND-TOOLS-PLAN.md`, D6) lives in the Studio repo and is not changed here.

## How a job moves

```
Studio --POST /admin/jobs (service key)--> admin function --> job#<id> (DynamoDB) + message on EngineJobsQueue (SQS)
                                                                              |
laptop: bridge --long poll (queue-only key)----------------------------------+
        bridge --POST /webhook/<type> (X-Signature)--> n8n --runs the flow--> POST http://bridge:8080/events/<id>
        bridge --POST /engine/jobs/<id>/events (X-Engine-Signature)--> engine function --> job#<id> status, notes, actions
        bridge --PUT /engine/heartbeat (every minute)--> engine function --> engine#<name>
AWS:    every 5 minutes the sweeper reads the hour buckets jobdue#<hour> --> an overdue job becomes expired and its fallback runs (owner alert)
```

1. **Create.** `POST /admin/jobs` with a known type, an input and an idempotency key. A conditional write on `jobkey#<business>#<key>` makes the job once, even if the
   customer sends "YES" twice. `job#<id>` keeps ids, status and times. The input travels **only** in the queue message (SQS keeps it at most 14 days).
2. **Pull.** The bridge long-polls the queue, calls n8n inside Docker's own network and deletes the message only once n8n answers 2xx. If n8n is down the message comes
   back after 2 minutes; after 5 tries it goes to the dead-letter queue and the alarm `engine-job-dead-letter` e-mails you. A message already past its deadline is
   dropped without running, because the sweeper runs the fallback for it.
3. **Report.** Flows never hold the platform's secret: they post to the bridge, which signs and forwards.
4. **Act.** The platform, never the engine, does what a customer could see. Today the only action kind is `owner_note`; any other kind is recorded as skipped.
5. **Deadline.** Each type has one. The sweeper marks an overdue job `expired`, sets "needs attention" and runs its fallback (`owner_alert`: one e-mail when alerts are
   set up). A result from the engine after that is ignored.

### Job types (in `lambda/workflow_engine.py`, `JOB_TYPES`)

| Type | Deadline | Fallback | Use |
|---|---|---|---|
| `hello` | 1 hour | owner alert | the test job for CP2 |
| `followup_batch` | 24 hours | owner alert | Follow-up Desk (first real flow, E5) |
| `review_request` | 3 days | owner alert | later |
| `lead_sync` | 6 hours | owner alert | a new lead from a site whose lead setting `sync` is on ([LEADS.md](LEADS.md), "Sending new leads to n8n"); starter flow `engine/flows/lead_sync.json` |
| `next_step` | 24 hours | owner alert | a lead reached the status that starts its site's next-step bot (lead setting `next_step`; [LEADS.md](LEADS.md), "Next-step bots"); no starter flow yet |

A type with no flow on the engine waits on the queue until its deadline; then the fallback runs. `deadline_seconds` (60 to 1,209,600) can be given per job.

The default deadlines, the size limits, the signature's time window and how long job records are kept are registry settings in the group **Workflow engine**
(`config/settings.json`, listed in [SETTINGS.md](SETTINGS.md)), so a change is one edit there and `python tools/gen_settings.py`.

### Status

`queued` → `running` → `waiting_approval` → `done` | `failed` | `expired`. It only moves forward. The engine may set the first four after `queued`; only the sweeper sets
`expired`. A repeated event id is answered `200 {"ignored": "repeat"}` and a backward move `200 {"ignored": "not_forward"}`, so the bridge never retries them.

## The contract

### Queue message (platform → bridge → n8n)

```json
{"job_id": "j_<24 hex>", "type": "hello", "tenant": "acme", "idem_key": "acme:hello:1",
 "deadline": "2026-12-20T13:30:00Z", "deadline_epoch": 1797773400, "input": {}, "attempt": 1}
```

The bridge posts it to `http://n8n:5678/webhook/<type>` with `X-Job-Id` and `X-Signature` = hex HMAC-SHA256 of the body with `N8N_SIGNING_SECRET`. The body is compact
JSON with non-ASCII escaped (as Python writes it); whole-number floats are sent as integers so that n8n's `JSON.stringify` rebuilds the same text. The hello flow's first
Code node shows the check; copy it into every flow.

### Event (n8n → bridge → platform)

A flow posts to `http://bridge:8080/events/<job id>`:

```json
{"event_id": "j_...:done", "status": "done", "result": {"any": "small JSON, 16 KB at most"},
 "actions": [{"action_id": "j_...:note", "kind": "owner_note", "text": "One line for the owner"}]}
```

- `event_id`: 1 to 80 of `A-Z a-z 0-9 _ . : -`, unique per job; a repeat is ignored.
- `status`: `running`, `waiting_approval`, `done` or `failed` (`reason` optional for `failed`, up to 120 characters).
- `actions`: at most 20; each `action_id` starts with the job id and runs once.

The bridge forwards it to `POST <EngineApiUrl>/jobs/<job id>/events` with `X-Engine-Timestamp` (Unix seconds) and `X-Engine-Signature` = hex HMAC-SHA256 of
`<timestamp>.<job id>.<body>` with the engine secret. The heartbeat is `PUT <EngineApiUrl>/heartbeat`, signed over `<timestamp>.heartbeat.<body>`, body
`{"version", "running", "free_disk_gb"}`. A timestamp more than 5 minutes off is refused (401), as is a wrong signature.

### Studio's routes (admin API, `Authorization: Bearer cs_<business>.<secret>`)

On the adapter's API (the host of the `ChatwootWebhookUrl` output). With the switch off every one answers 404.

| Route | Answer |
|---|---|
| `POST /admin/jobs` `{"type", "input"?, "idem_key", "deadline_seconds"?}` | `201 {"job", "made": true}`, or `200 {"job", "made": false}` for a repeat key; 400 for an unknown type, a bad key or an input over 32 KB |
| `GET /admin/jobs` | `{"jobs": [...50 newest], "attention": [...]}` (attention = failed or expired, for the "Needs attention" list) |
| `GET /admin/jobs/<id>` | `{"job"}`; another business's job is 404 |
| `GET /admin/engine` | `{"engine", "online", "last_seen", "version", "running", "free_disk_gb", "offline_since"?}`; online = a heartbeat in the last 3 minutes |

`POST /admin/jobs` is recorded in the business's audit trail as `job.create`.

### What is stored (the Chatwoot table, single items, no scans)

| Item | Holds | Kept |
|---|---|---|
| `job#<id>` | business, type, status, times, deadline, result, up to 20 owner notes, attention, reason | 90 days after its deadline |
| `jobkey#<business>#<key>` | the job id for that idempotency key | the same |
| `jobidx#<business>` | the 200 newest job ids of the business | while used |
| `jobdue#<hour>` | the ids of jobs due in that hour (at most 5,000) | 15 days after the hour |
| `jobsweep#cursor` | the first hour the sweeper still has to look at | while used |
| `jobevent#<id>#<event>`, `jobaction#<id>` | that an event or action was seen | 15 days |
| `engine#<name>` | last heartbeat, version, running jobs, free disk, the last 50 gaps over 3 minutes | while used |

No customer text is stored by the platform; a job's input is only in the queue message.

## Switches and resources

- `WorkflowEngineEnabled` (default `'false'`): needs `ChatwootEnabled=true`. Off creates nothing and changes nothing.
- `WorkflowEngineName` (default `laptop`): the engine's short name and the last part of its secret's name.

On, the stack adds: `EngineJobsQueue` and `EngineJobsDeadLetterQueue` (SQS, encrypted, 14 days), `EngineBridgePolicy` (a managed policy, attached by you to one IAM
user), `WorkflowEngineFunction` (routes `/engine/*` on the adapter's API and a 5-minute schedule), the alarm `engine-job-dead-letter` (with alerts), and the outputs
`EngineJobsQueueUrl`, `EngineBridgePolicyArn`, `EngineApiUrl`. The admin function gets two more permissions: single job items, and send on that one queue.

**Cost at idle:** close to nothing. The sweeper runs 8,640 times a month and reads a couple of small items each time; the bridge's long poll is about 130,000 SQS calls a
month (within SQS's free million). The engine secret is about $0.40 a month.

**Plan differences, on purpose:**
- The engine reports to `/engine/jobs/<id>/events`, not `/admin/jobs/<id>/events`: `/admin/*` is for a business's service key, and the engine signs with its own secret on
  its own function, which cannot touch any business's agents, keys or leads.
- The stack makes no IAM user or access key. `tools/engine_ctl.mjs bridge-user` makes them when you choose, so no long-lived key is created by a deploy.
- The sweeper reads hour buckets instead of scanning the table.

## Setup (dev first: a `zz-` stack)

### 1. Platform

1. Create the engine secret (once per stack; about $0.40 a month). It prints `ENGINE_SECRET` once:
   ```bash
   node tools/engine_ctl.mjs secret --stack <stack name>
   ```
2. Plan and apply with `WorkflowEngineEnabled=true` (and `ChatwootEnabled=true`).
3. Make the bridge's IAM user with only `EngineBridgePolicy`. It prints one access key once:
   ```bash
   node tools/engine_ctl.mjs bridge-user --stack <stack name>
   ```
4. Print the other values for `engine/.env`:
   ```bash
   node tools/engine_ctl.mjs env --stack <stack name>
   ```

`--rotate` on `secret` gives the secret a new value; `--new-key` on `bridge-user` replaces a lost key (delete the old one in IAM afterwards).

### 2. Laptop (E0, E2)

See `engine/README.md`: Docker Desktop, sleep off while plugged in, BitLocker on, Tailscale for opening the n8n editor from your phone, then `docker compose up -d`,
import `engine/flows/hello.json`, set it active.

## Testing guide

### CP1, offline (done in CI)

`node tests/run.mjs` runs `tests/test_workflow_engine.py`, `tests/test_engine_bridge.py`, `tests/test_engine_flow.mjs`, `tests/test_engine_ctl.mjs` and
`tests/test_template_engine.py`: a repeated event is ignored, a bad or old signature is refused, status never moves backwards, an overdue job runs its fallback once,
the bridge deletes a job only once n8n has it, and the bridge's signatures match the platform's and the hello flow's checks.

### CP2, on the dev stack with the laptop

1. Apply with the switch on, run setup steps 1 to 4, start the laptop's compose, activate the hello flow.
2. Within a minute: `GET /admin/engine` shows `"online": true` and your engine's version.
   ```bash
   curl -s -H "Authorization: Bearer $KEY" "$API/admin/engine"
   ```
3. Make a hello job:
   ```bash
   curl -s -X POST -H "Authorization: Bearer $KEY" -H 'content-type: application/json' \
     -d '{"type":"hello","input":{"name":"test"},"idem_key":"cp2-1"}' "$API/admin/jobs"
   ```
   Expected: 201 and a `job_id`. Send the same call again: 200 and `"made": false`, the same `job_id`.
4. Within a minute `GET /admin/jobs/<id>` shows `"status": "done"`, `"result": {"hello": "world"}` and one note "The hello test job finished on the engine.".
5. In n8n's Executions the run shows; `docker compose logs bridge` shows `handed` and `reported`, never the input.

`$API` is the `ChatwootWebhookUrl` output without `/hooks/chatwoot`; `$KEY` is a dev business's service key (`tools/chatwoot_ctl.py create-tenant` on a `zz-` business).

### CP3 and E3, failure drills

| Drill | Expected |
|---|---|
| Stop n8n (`docker compose stop n8n`), make a hello job, start n8n after 5 minutes | the job runs after n8n is back (the message came back) |
| Stop the whole compose for over an hour, make a hello job | after its deadline the job shows `expired`, under `attention`, and you get one alert e-mail; restarting the laptop later does not run it |
| Pull the network mid-job | the job finishes when the network is back, or expires with the alert |
| Make the same job twice | one job |
| Stop the bridge for 4 minutes | `GET /admin/engine` shows `online: false` and `offline_since`; back online after it restarts |
| Change `ENGINE_SECRET` in `.env` to a wrong value and restart the bridge | the bridge's log shows `heartbeat_failed` 401; nothing changes on the platform |

### Switching it off

Set `WorkflowEngineEnabled=false` and apply. The queue, function, policy and alarm are removed; the job items stay until their TTL; `/admin/jobs` answers 404.
Detach and delete the IAM user's key, and delete the secret if you no longer need it.
