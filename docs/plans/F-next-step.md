# F-next-step: a lead's status starts a next-step bot

> **Checked 25 Dec 2026 (weekly docs run):** built in #171, released in 3.1.0, applied on dev. Prod still runs 3.0.1 in the old account; the 27 Dec move installs `main` (3.1.0) in the new one.

Status: **PR open.** Written 23 Dec 2026. Studio 2.0 Phase 3b. Studio's "Make a next-step bot" (Studio PR #30) drafts the bot; this starts it.

## What it does

- A site's lead setting `next_step`: `{"agent": "<bot name>", "kind": "reminder" | "feedback" | "upsell", "on": "contacted" | "qualified" | "won"}`, or `null` (off, the default).
- When a lead's status changes to `on` (teacher Leads tab or the client app), the portal asks the leads function, without waiting, to make one
  `next_step` job (`lead_sync.send_next_step`). The idempotency key is the lead and the status, so a lead that goes back and forth makes one job.
- The job's input: site, lead id, bot name, kind, status and the lead's details (queue message only, never the job record or the logs).
- Consent: a reminder or feedback request needs the person's own consent (any consent they gave, not a lead the business typed in); a next offer
  (`upsell`) is marketing and needs the marketing tick. Without it the outcome is `no_consent` and nothing is sent.
- The engine (n8n) does the writing, with the channel's rules: on WhatsApp an approved template and the person's opt-in. No starter flow yet.

## Why the portal asks the leads function

The portal function must not know the workflow engine (tests/test_template_engine.py). The leads function already makes `lead_sync` jobs, so
the portal gets `lambda:InvokeFunction` on that one function (under `UseLeadsSync`) and passes only the lead's id.

## How to try it (dev)

`plan`, `apply` with lead analytics and the workflow engine on. Set a site's `next_step`, move a lead to that status, and see the `next_step` job in
Studio's engine jobs.
