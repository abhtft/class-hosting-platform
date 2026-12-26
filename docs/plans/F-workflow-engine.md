# Workflow engine beside Studio: verdict and plan

> **Checked 25 Dec 2026 (weekly docs run):** the job queue and signed callbacks were built in #114 (3.0.0, live on prod); new leads to the engine in #156 and the next-step bot in #171 (3.1.0). The flows marked "Planned, not built" below are still not built.

Exported from the plan doc on 17 Dec 2026 for night runs.

## Verdict in short

Yes, add a workflow engine, but only for work that can wait. The customer’s live WhatsApp or site-chat reply must never depend on the laptop being on.

- **Keep in Studio (AWS):** every answer a customer is waiting for: books search, routing, sheet lookups, hand-over. These already run in 1 to 3 seconds on Lambda and stay there.
- **Send to the engine:** work with many steps, many outside apps, a wait for a person’s approval, a schedule, or retries over minutes or hours. Examples: a Follow-up Desk batch, review requests, lead sync to a CRM or sheet, a booking that needs owner approval.
- **Engine pick:** n8n Community Edition in Docker on the laptop, with PostgreSQL. It is free, visual, has AI and approval steps, and the workflow engineers already know it.
- **How work reaches the laptop:** the laptop pulls jobs from an AWS SQS queue. Nothing on the laptop is opened to the internet, and no job is lost while the laptop is off, asleep or restarting.
- **Results come back** as a signed HTTPS call to the platform. The platform, not the laptop, sends any message to the customer, so WhatsApp and Chatwoot keys never sit on the laptop.
- **Laptop now, small cloud server later.** The same Docker setup moves to a small VM by changing a few settings. Move when a paying client depends on a flow, or when the laptop misses more than a few hours a month.
- **Claude Code:** use it to build and change the flows now, and later as a worker for a few open-ended jobs. It is not suggested as the engine itself, because each run costs model tokens and can take different steps.

This changes one open choice in Studio’s own plan (`docs/AUTOMATION-AND-TOOLS-PLAN.md`, decision D6 said “we host no workflow engine”). Studio’s fast path and its tool plans (N2, `http_read`) stay as they are.

## What Studio does today, and what it should hand off

Studio is the control plane; the live work runs on the platform’s AWS stack. A WhatsApp message goes Chatwoot → receiver Lambda (signature check, fast 200) → worker Lambda (guard, route, books search, one model call on Gemini or OpenRouter) → reply through Chatwoot. Studio itself is a React page plus one Python function that calls the platform’s admin API with a service key. Nothing is always on, and idle cost is close to zero.

The worker has hard time limits: Studio’s Try stops at 27 seconds, the platform’s test route at 29, and the worker at 120. Waiting for a person or a date is stored as data in DynamoDB, never as a running function. That is why multi-step, long and approval-based work fits badly inside it.

| Job | Today | Where it should run | Why |
| --- | --- | --- | --- |
| Answer a question from the books | Worker, 1 to 3 s | Studio / AWS | A customer is waiting |
| Route to a department, quick topics | Worker | Studio / AWS | A customer is waiting |
| Look up a Google Sheet row (`sheet_lookup`) | Worker, one tool round | Studio / AWS | One read, fits the time budget |
| Hand-over to a person | Worker + Chatwoot | Studio / AWS | Must work when the laptop is off |
| Follow-up Desk: approved WhatsApp batch to a list | Planned, not built | Engine | Owner approval, schedule, many sends, retries |
| Ask customers for a Google review, then draft replies | Planned, not built | Engine | Waits days, many steps |
| Send a new lead to a sheet, CRM or email | Not built (N6 webhook idea) | Engine | Outside apps, retries |
| Booking that needs the owner’s yes | Not built (N5 idea) | Engine, with the customer told “we’ll confirm” | Waits for a person |
| Weekly reports, document making, data clean-up | Not built | Engine | Long, scheduled |

Rule of thumb: if a customer is reading the chat right now, Studio answers. If the work can finish in a minute, an hour or tomorrow, the engine does it.

## The laptop as a server: risks and the way out

The HP Victus (Windows 11, plugged in 24/7, Docker already needed for another app) can run this. A home laptop will still be off sometimes, so the design must treat “laptop offline” as normal, not as an error.

| Risk | What happens | How the plan handles it |
| --- | --- | --- |
| Power cut | Laptop runs on battery, but the router goes down | Jobs wait in the AWS queue; a UPS for the router helps most |
| Internet drop or ISP change of IP | Laptop can’t reach AWS | Laptop only makes outbound calls, so a changing IP doesn’t matter; jobs wait |
| Sleep, lid closed, hibernate | Docker stops | Set “never sleep” on power, and “do nothing” on lid close |
| Windows Update restart | Docker Desktop starts only after you sign in | Turn on auto sign-in or run Docker Engine inside WSL as a service; set active hours |
| WSL shuts its VM when idle, or eats RAM | Containers stop, or the laptop gets slow | Cap WSL memory in `.wslconfig`; keep the engine container always running |
| Disk fills (already an issue on this laptop) | PostgreSQL stops | Prune n8n run history after 14 days; one disk alarm |
| Laptop stolen or broken | Client data and keys exposed; history lost | BitLocker on; nightly database backup to S3; only a narrow AWS key on the laptop |
| Opening the laptop to the internet | Anyone can try to break in | No open ports: the laptop pulls work; the editor is reached only over Tailscale |
| Client customers’ personal data on a home PC | India’s DPDP Act still applies to it | Send the engine only what a flow needs; mask phone numbers in logs |

**Expected uptime:** a home laptop often manages around 95 to 99 percent in a month. That is fine for follow-ups and reports, not for live replies.

**Alternatives, for comparison:**

- **Small cloud VM** (2 to 4 GB RAM, any provider with an India or nearby region): same Docker setup, near-constant uptime, low monthly cost (check current prices before choosing). Best home once clients pay for a flow.
- **Managed n8n Cloud, Zapier or Make:** no machine to look after, but priced per run or task, data on their servers, and client data passes through another company.
- **AWS-native (Step Functions, EventBridge Scheduler):** already named in Studio’s plan for “multi-day flows, only with a real case”. Most reliable, but no visual editor and every flow is code.

The laptop is a sound place to build and run the first flows at no extra cost. Make the move to a VM a planned step, not a rescue.

## Engine comparison

n8n fits best today; Activepieces is the safe switch if clients will ever build their own flows; Camunda 8 is out because production use needs a paid licence.

| Engine | Licence for this use | Build style | AI steps | Human approval and waits | Laptop weight | Fit |
| --- | --- | --- | --- | --- | --- | --- |
| **n8n Community** | Free while only your team builds and edits flows; clients may trigger flows and connect their own accounts, but may not edit logic | Visual canvas, code node optional | Built-in AI agent nodes; Gemini and OpenRouter work | Wait node, approval by email or form | Light: n8n + PostgreSQL | **Best now** |
| **Activepieces CE** | MIT, no limit on letting clients build | Visual, simpler than n8n | AI pieces | Approval and delay steps | Light | Best if clients build flows |
| **Windmill CE** | AGPLv3 core, some features paid | Code-first scripts (Python, TS) plus flows | Through code | Approval steps, suspend/resume | Medium | Good for developers, fewer ready connectors |
| **Temporal** | MIT | Code only (durable functions) | Through code | Signals and timers, very reliable | Heavier: server plus database | Overkill for now |
| **Node-RED** | Apache 2.0 | Visual, IoT roots | Community nodes | Weak: no durable waits | Very light | Too thin for approvals |
| **Camunda 8 (Zeebe)** | Production needs an Enterprise licence | BPMN diagrams | Connectors | Strong (Tasklist) | Heavy | Not suitable |
| Zapier / Make (hosted) | Paid per task or operation | Visual | Yes | Some | None | Reference only |

Two cautions on n8n. First, Studio’s earlier review found serious security fixes in n8n’s code and expression features during October and November 2026, so the engine must stay private and be updated monthly. Second, the licence test is “who controls the workflow logic”: Studio clients must never get a screen that edits n8n flows. If that changes, decision D3 below moves to Activepieces.

Because the laptop talks to AWS only through a tiny “bridge” (next section), the engine is replaceable: switching from n8n to Activepieces or Windmill later changes the flows, not the platform.

## Claude Code as the engine

Claude Code fits best as the tool that builds the flows and as a worker for a few open-ended jobs, not as the engine that runs every job. It plans its own steps with a model on each run, which is its strength for fuzzy work and its weakness for steady, repeatable flows.

| Need | n8n | Claude Code (Agent SDK, `claude -p`) |
| --- | --- | --- |
| Same steps every run | Yes, a fixed graph | No, the model plans each run |
| Cost per run | Close to zero beyond its AI steps | Model tokens on every step, often many calls per job |
| Time per job | Seconds | Usually minutes for multi-step work |
| Retries, schedules, webhooks, run history | Built in | Not built in; the queue and bridge must give them |
| Wait days for an owner’s approval | Built-in Wait step | A session can be resumed, but the bridge must keep the state |
| Open-ended work (research, a written report, fixing a messy sheet) | Weak | Strong |
| Models | Any, including Gemini and OpenRouter | Made for Claude models; other models through OpenRouter may not work right |
| Customer text inside the job | Fixed steps, little reach | Has shell and file tools, and customer text can try to steer it, so tools must be locked down |

**Three ways to use it**

1. **Builder (start now):** you use Claude Code in the repo to write and change the n8n flows (they are JSON files), the bridge and the platform routes. Keep the flows in git under `engine/flows/` and import them with the n8n command line, so every flow change is reviewed like code.
2. **Worker for one job type (later):** a job type `agent_task` that the bridge runs with the Agent SDK in `--bare` mode, `--permission-mode dontAsk`, a short allowed-tool list (no Bash, no tool that sends or deletes), `--max-budget-usd` per job and a `--json-schema` result. The result returns through the same signed callback, and anything it proposes to send or change waits for owner approval, as D5 already says. Good fits: a monthly client report, research on a new lead, tidying an imported sheet.
3. **Whole engine (not suggested):** the bridge hands every job to Claude Code and n8n goes away. There are fewer parts, but every run costs model tokens, the same job can take different steps each time, and retries, schedules and run history would have to be built by hand.

**Models and terms, checked 17 Dec 2026**

- Claude Code needs Claude models. OpenRouter, already one of your approved providers, can serve them when `ANTHROPIC_BASE_URL` points at OpenRouter, but [OpenRouter’s guide](https://openrouter.ai/docs/guides/coding-agents/claude-code-integration) says only Anthropic’s own models are sure to work. Paying for Claude models is new spend, so it waits for your yes (D17).
- [Anthropic’s Agent SDK page](https://code.claude.com/docs/en/agent-sdk/overview.md) says products for other people must use an API key, not a claude.ai login, and that the SDK falls under Anthropic’s Commercial Terms when it serves your customers. So client jobs run on an API key, not your Claude plan login.
- [The plan usage article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) says runs signed in with your plan count against your plan limits. That is fine for your own jobs, such as a weekly summary for you.
- [Headless mode](https://code.claude.com/docs/en/headless.md) gives `--output-format json` with an `is_error` flag and a cost estimate, which the bridge reads before it calls back.

The queue, the bridge and the signed callback stay as they are. Claude Code becomes one more thing the bridge can call, so the choice can change later without touching Studio.

## Recommended architecture

*Diagram: The laptop pulls work and reports back; live replies never wait on it (Studio and the laptop engine · who calls whom)*

Work flows top to bottom on AWS; the laptop only pulls jobs from the queue and sends signed results back, so a laptop that is off delays follow-up work but never a live reply. Overdue jobs go to the sweeper, which hands over to a person or alerts the owner. Studio shows the job list and whether the engine is online, and never calls the laptop.

**On the laptop, one Docker Compose file:** `n8n` (Community), `postgres` (n8n’s own database), `bridge` (a small Python or Node service: SQS long-poll, HMAC signing, heartbeat), and Tailscale for opening the n8n editor from your phone or another computer. Moving to a VM later means copying this file and the database backup.

## How the HTTP calls work

The laptop never receives a call from the internet. It makes three kinds of outbound HTTPS calls: it pulls jobs, it reports results, and it says “I’m alive”.

**1. Platform creates a job (AWS side).** When a rule says a piece of work is complex, the worker or an admin route writes `job#<id>` in DynamoDB with status `queued`, the business, the job type, a deadline and an idempotency key. A conditional write on `jobkey#<key>` stops the same job being made twice (for example a customer sending “YES” twice). Then it puts a small message on the SQS queue `studio-jobs`. If the job promises the customer something, the bot only says “we’ll confirm shortly”, never a time.

```json
{"job_id": "j_01J...", "type": "followup_batch", "tenant": "mds",
 "idem_key": "mds:followup:2026-12-20:list-7", "deadline": "2026-12-20T13:30:00Z",
 "input": {"list_id": "list-7", "template": "fee_reminder"}, "attempt": 1}
```

**2. Bridge pulls the job (laptop).** A small bridge container long-polls SQS (`ReceiveMessage`, 20-second wait, up to 5 messages). Its AWS key can only receive, delete and extend messages on that one queue. It checks the deadline, then calls n8n inside Docker’s private network: `POST http://n8n:5678/webhook/followup_batch` with headers `X-Job-Id` and `X-Signature` (HMAC-SHA256 of the body). n8n answers `202 Accepted` once it has saved the job; only then does the bridge delete the SQS message. If n8n is down, the message comes back after its visibility timeout and is tried again; after 5 tries it goes to a dead-letter queue and the owner is told.

**3. Engine reports back (laptop → platform).** Each flow ends, or pauses for approval, with `POST https://<platform-api>/admin/jobs/<job_id>/events`:

```json
{"event_id": "e_01J...", "status": "done",
 "result": {"sent": 42, "skipped": 3},
 "actions": [{"action_id": "j_01J...:notify-owner", "kind": "owner_note", "text": "42 reminders sent"}]}
```

Headers: `X-Engine-Timestamp` and `X-Engine-Signature` = HMAC-SHA256 of `timestamp.job_id.body` with a per-engine secret. The platform refuses a timestamp more than 5 minutes off and ignores an `event_id` it has already seen. Status moves only forward (`queued → running → waiting_approval → done | failed | expired`). The platform carries out each `action` once, keyed by `action_id`, and it is the platform that sends any WhatsApp or Chatwoot message.

**4. Heartbeat.** Every 60 seconds the bridge calls `PUT /admin/engine/heartbeat` with its version, running jobs and free disk. Studio shows “Engine online” or “offline since 10:42”.

**5. Results in Studio.** Studio reads job status from the platform, the same way it reads traces today. It never calls the laptop.

**6. Timeouts and retries.**

- Each outside call inside n8n: 30-second timeout, up to 3 retries with growing waits, then the step fails.
- Each job type has a deadline. A sweeper on AWS marks overdue jobs `expired` and runs that type’s fallback.
- Two-step safety for side effects: n8n records each finished step in its own database, so a re-run job skips steps already done.

**7. When the laptop is down.** Jobs wait in SQS (it keeps messages up to 14 days). Before a deadline nothing happens. After it, the fallback runs on AWS: a hand-over note to a person in Chatwoot, or a “Needs attention” row for the owner. A customer is never left with silence.

**8. Outside apps that call in** (a payment page, a form) call the platform’s existing API Gateway, which checks their signature and puts a job on the queue. They never call the laptop.

**9. AI steps inside a flow** use Gemini and OpenRouter keys of their own, following the same model priority list as the platform. Bedrock stays off.

## Decisions for you

17 decisions, all decided on 17 Dec 2026: you took every proposed answer (A). D1 to D8 and D16 change the architecture; the rest are settings that can change later.

| # | Decision point | Proposed answer | Your answer | Status |
| --- | --- | --- | --- | --- |
| D1 | What the engine may do | **A** only work that can wait (async); live replies stay on AWS · B also some live replies · C everything new goes to the engine | A | Decided 17 Dec |
| D2 | Where the engine runs | **A** laptop now, built to move to a VM · B small cloud VM from day one · C hosted n8n Cloud or Zapier | A | Decided 17 Dec |
| D3 | Which engine | **A** n8n Community · B Activepieces CE · C Windmill (code-first) | A | Decided 17 Dec |
| D4 | How jobs reach the laptop | **A** laptop pulls from SQS, no open ports · B platform pushes over a Cloudflare Tunnel · C platform pushes over Tailscale Funnel | A | Decided 17 Dec |
| D5 | Who sends messages to customers | **A** only the platform; the engine returns results and actions · B the engine calls Chatwoot itself · C engine sends, platform logs | A | Decided 17 Dec |
| D6 | How “complex” is decided | **A** fixed job types, chosen by rules in the agent or tool settings · B the model decides each time · C the owner picks per conversation | A | Decided 17 Dec |
| D7 | How results come back | **A** signed callback to the platform; Studio reads status from the platform · B Studio polls the engine · C both | A | Decided 17 Dec |
| D8 | When the laptop is down | **A** jobs wait until their deadline, then hand-over or owner alert on AWS · B a cut-down copy of the flow runs on Lambda · C fail at once | A | Decided 17 Dec |
| D9 | Can clients build their own flows | **A** no, only your team (keeps n8n free) · B yes, later (then D3 becomes Activepieces) | A | Decided 17 Dec |
| D10 | How you open the n8n editor remotely | **A** Tailscale only · B Cloudflare Tunnel with Cloudflare Access login · C on the laptop only | A | Decided 17 Dec |
| D11 | Keys kept on the laptop | **A** one queue-only AWS key, the HMAC secret, AI keys; no WhatsApp or Chatwoot keys · B also Chatwoot keys · C everything | A | Decided 17 Dec |
| D12 | AI inside flows | **A** Gemini then OpenRouter, same priority list as the platform · B call the platform’s AI route · C a local model (Ollama) for drafts | A | Decided 17 Dec |
| D13 | Data kept on the laptop | **A** only what a flow needs; run history deleted after 14 days; BitLocker on; nightly backup to S3 · B keep all history · C no backup | A | Decided 17 Dec |
| D14 | First flow to build | **A** Follow-up Desk batch with owner approval · B review requests · C new lead to sheet or CRM | A | Decided 17 Dec |
| D15 | When to move to a VM | **A** when the first paying client depends on a flow, or the laptop misses more than 4 hours in a month · B fixed date · C stay on the laptop | A | Decided 17 Dec |
| D16 | Claude Code’s role | **A** builder of flows now, worker for an agent\_task job type later · B builder only · C replaces n8n as the engine | A | Decided 17 Dec |
| D17 | How Claude models are paid for (only if D16 is A or C) | **A** OpenRouter key with a monthly cap · B Anthropic API key from the Claude Console · C your Claude plan login, for your own jobs only | A | Decided 17 Dec |

## Boundary

Nothing is built until you say go; the building happens in Claude Code, step by step, stopping at each checkpoint.

**Hard constraints**

1. A customer’s live reply never waits on the laptop. Agents without engine jobs keep today’s speed: no added call, read or hop.
2. The laptop opens no port to the internet. It only makes outbound HTTPS calls.
3. WhatsApp and Chatwoot keys stay on AWS. Only the platform sends messages to customers.
4. Every job and every outward action has an id and runs once, even if a message arrives twice.
5. Every call between the platform and the engine is signed with HMAC-SHA256 and a timestamp; unsigned or old calls are refused.
6. Every job type has a deadline and a fallback that runs on AWS without the laptop.
7. Everything new sits behind a `WorkflowEngineEnabled` switch, off by default, tested first on the dev stack (`zz-` names).
8. Only your team edits n8n flows. Clients never get a flow editor (n8n licence).
9. Bedrock stays off; AI steps use Gemini and OpenRouter.
10. Any new paid AWS resource or account gets your yes before it is created.

**Steps and checkpoints**

1. **E0 Laptop ready (you):** never sleep on power, lid close does nothing, Docker starts by itself after a restart, WSL memory capped, BitLocker on, router on a UPS.
   - **CP0:** restart the laptop and walk away; Docker and the containers come back with nobody signing in.
2. **E1 Platform side, on dev:** SQS queue plus dead-letter queue, job records, the events route, heartbeat route, the deadline sweeper, engine secrets in Secrets Manager, all behind the switch.
   - **CP1:** offline tests pass: a duplicate event is ignored, a bad signature is refused, a status can’t move backwards, an overdue job runs its fallback.
3. **E2 Laptop side:** one Docker Compose file with n8n, PostgreSQL and the bridge; Tailscale for the editor; a “hello” flow.
   - **CP2:** a test job goes queue → laptop → callback, and Studio shows it as done.
4. **E3 Failure drills:** pull the network mid-job, restart mid-job, send the same job twice, stop n8n for an hour, let a deadline pass.
   - **CP3:** no job lost, nothing sent twice, every fallback fires and is visible.
5. **E4 Studio screens:** “Engine online / offline” pill, a Jobs list with status, and failed or expired jobs in “Needs attention”.
   - **CP4:** you can tell from Studio alone whether the engine is healthy and what it did today.
6. **E5 First real flow** (D14), on dev with your own number, then for one business.
   - **CP5:** the owner approves a batch, each customer gets it once, and the owner gets the report.
7. **E6 Review after 4 weeks:** uptime from the heartbeat log, jobs that expired, laptop disk and RAM.
   - **CP6:** decide D15, stay on the laptop or move to a VM.

After your picks, Studio’s `docs/AUTOMATION-AND-TOOLS-PLAN.md` decision D6 should be updated to match, as part of E1.

## Sources

- [n8n licence FAQ](https://docs.n8n.io/n8n-community-license/community-license/license-faq.md) (read 17 Dec 2026)
- [Camunda 8 licences](https://docs.camunda.io/docs/reference/licenses/) (read 17 Dec 2026)
- [Windmill licence](https://raw.githubusercontent.com/windmill-labs/windmill/HEAD/LICENSE)
- [Activepieces repository](https://github.com/activepieces/activepieces)
- [Cloudflare Tunnel as a Windows service](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/as-a-service/windows/)
- Studio repository: `README.md`, `docs/ARCHITECTURE.md`, `docs/AUTOMATION-AND-TOOLS-PLAN.md`, `docs/HTTP-READ-TOOL-PLAN.md` (main, 14 Dec 2026)
- Earlier plan: "Two platforms to complete your local AI suite" (a plan doc, not in the repo)
