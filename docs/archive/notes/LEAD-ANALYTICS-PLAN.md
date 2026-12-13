# Lead and interest analytics for business agents: plan (plan only)

> **Archived 2026-12-13.** Superseded by the 10 Dec plan, whose phase L1 is built. What is true today: [LEADS.md](../../LEADS.md), [future/LEAD_ANALYTICS_PLAN.md](../../future/LEAD_ANALYTICS_PLAN.md). Kept as the record of what was decided and why; git keeps the history.

Status: **PLAN ONLY, written 2026-12-06.** Nothing built, nothing deployed, no AWS change. Each phase needs the owner's approval before code.

Related: `docs/notes/ARCHITECTURE-REVIEW-2026-11.md` (P1 agent types, P2 lead record), `docs/notes/OPEN-SOURCE-TOOLS-2026-11.md` (tool survey), `docs/notes/TOOL-EXECUTION-PLAN.md` (tool layer), `docs/notes/TOOL-RAG-EVAL-CONTRACT.md` (eval contract), `docs/CHATWOOT_ADAPTER.md`, `docs/TRACE_SCHEMA.md`.

---

## 1. Business question

The business owner asks four things about its chat customers:

1. **Who is interested?** A person (phone, name, or Chatwoot contact), not just a message.
2. **About what?** Which product, course or service: fees, timings, admission, a specific item.
3. **What kind of query?** Price, availability, location or timing, booking or visit, complaint, general info.
4. **What did the bot fail at?** Questions it could not answer, handovers, drop-offs.

Answer 1 and 2 are the lead view. Answer 3 and 4 are the analytics view.

## 2. Verdict

- **The tool area is enough for now.** Sheet lookup, tool library (T0 to T3) and tool-first routing exist (commit `973a0a3`). More tools will not answer the business question. **Stop adding tools until the lead record exists.**
- **The foundation is ready to add analytics on top of:** one trace per customer message with its route, passages, cost and handover reason (`lambda/chatwoot_trace.py`); topics that the customer picks from a numbered list (`lambda/chatwoot_topics.py`), which is already an explicit interest signal; hand-over reasons including `warm_lead` (`lambda/chatwoot_handover.py`); and an Activity summary in Studio.
- **What is missing is the data at the right level.** Traces are per message, not per person. No intent label is stored. No lead record exists (the architecture review calls this P2, still open). Chatwoot contact attributes are planned (`CHATWOOT_ADAPTER.md`, T6) but not built.

## 3. What exists today (checked in code, 2026-12-06)

| Need | What exists | Gap |
|---|---|---|
| Which message, which route | Trace summary per message: `route`, `confident`, `hits`, `tokens`, `cost_micro`, `errors` (`trace_core.py`, `chatwoot_trace.py`) | Keyed by trace id, not by customer. Trace text is kept only in masked form |
| Customer's words | `chatwoot.traceText` default **1** (masked text kept: phone, Aadhaar, PAN, UPI removed) | `docs/TRACE_SCHEMA.md` says the default stores no text. The setting and the doc disagree: fix the doc |
| Retention | `chatwoot.traceRetentionDays` default **30** | Too short for a sales funnel (a lead can take 60 days to convert). Lead data needs its own setting |
| Interest signal | Topic picked from a list (`mode` fixed or books) | Topic id is not stored as a lead interest |
| Warm lead | `warm_lead` hand-over: mobile number shared, or "book karna", "aana hai" | Stored as a hand-over note in Chatwoot only. No structured record, no count, no export |
| Activity summary | Studio card: fallback count, hand-overs, cost | Counts only. No "top interests", no "questions asked", no lead list |
| Contact identity | Phone number from the message; Chatwoot contact | No stable customer id across conversations in our store |
| Lead data rule | None. `HANDOFF-agent-studio.md` says "Lead data (personal data) needs its own rule" | Open |

## 4. Build or adopt

**Rule (from `OPEN-SOURCE-TOOLS-2026-11.md`):** adopt a tool only if it replaces work we would otherwise maintain, can be hosted cheaply, and can be swapped later.

| Piece | Decision | Why |
|---|---|---|
| Customer / lead record | **Chatwoot contact attributes** (the decision already made in `HANDOFF-agent-studio.md`, Q2 = A) plus **our own small `lead#` item** in DynamoDB as the source of truth for analytics | Chatwoot is where the team already works. Our item gives counts, history and export |
| CRM (pipeline, follow-up) | **Do not build.** Connect **Twenty** later as an export hatch only when a client asks for a real CRM | A CRM is a product of its own |
| Intent labels | **Our own**, a fixed list of about 8 categories (section 5). Deterministic first | The categories are our business vocabulary, no tool gives them |
| Analytics dashboards | **Studio cards first**. Metabase over an exported CSV when a client wants more | Cheap; the data model comes first |
| Trace viewer and cost | **Langfuse spike** (already in the survey), after the lead record exists | Not needed for the business question |
| PII masking | **Presidio** when lead text is stored beyond the trace masking. Indian formats need custom recognisers | `trace_core` masking already covers the main cases |
| Chat-to-tool hatch | n8n or Activepieces, only for "send brochure / notify owner" | Not for analytics |

## 5. Intent categories (proposed, to be approved)

Each customer message gets **one** primary label and may get a **topic** (product or service id from the agent's config).

| Label | Meaning | Example (Hinglish) |
|---|---|---|
| `price` | asks for a cost or fee | "fees kitni hai" |
| `availability` | asks if something is open, in stock or on a date | "aaj class hai?" |
| `info` | general question about a product or service | "library kaisi hai" |
| `visit_or_book` | wants to come, book or buy | "kal aana hai" |
| `contact_share` | gave a phone number or e-mail | "9876543210" |
| `complaint` | unhappy | (existing `complaint` trigger) |
| `human_request` | asked for a person | (existing `person_asked` trigger) |
| `other` | none of the above | |

Plus a `topic` (for example `fees`, `admission`) from the agent's topics, or empty.

## 6. Data model (proposal)

| Item | Key | Fields | Retention |
|---|---|---|---|
| Interest event (one per customer message that has a label) | `intent#<tenant>#<yyyymmdd>` partition, sort `<ts>#<msg id>` | `label`, `topic`, `route`, `answered` (bool), `handover` (reason or empty), `contact_hash`, `day` | `chatwoot.traceRetentionDays` (30 by default) |
| Lead (one per contact) | `lead#<tenant>#<contact_hash>` | `first_seen`, `last_seen`, `messages`, `labels` (counts per label), `topics` (counts), `status` (new, warm, handed_over, closed), `phone` (encrypted or hashed; decide in P0), `name` if given | `chatwoot.leadRetentionDays` (new setting, default to decide in P0) |

`contact_hash` = hash of the Chatwoot contact id with a per-tenant salt, so analytics never needs the raw phone number. The raw phone is stored only in the Chatwoot contact the team already sees.

No scans in the request path. Writes after the reply is sent, in one batch, like the trace write (`chatwoot_trace.py`). A failed write is logged and never blocks the customer.

## 7. Phases (each with a "done" check)

**P0. Decide the rules (no code, owner decides).**
- What counts as a lead (section 5 `visit_or_book` or `contact_share`, or both).
- What is stored: phone in Chatwoot only, or also in our lead item.
- Retention for leads, and how a customer asks for deletion.
- Consent line in the bot's first message (wording in the agent's language).
- Legal check: India's Digital Personal Data Protection Act 2023 applies to customer data. Ask a lawyer before the first client.
- *Done when:* the owner has answered the decisions in section 9.

**P1. Label every customer message (deterministic first).**
- Rules first: topic id from the menu, number-only replies, the hand-over reason, phone pattern. Then a keyword list in English, Hindi (Devanagari) and Hinglish.
- A small model is used only for `other`, sampled, and only if the rules cannot decide. Budget it like the answer path.
- Test: a hand-labelled set of 150 messages (50 each for English, Hindi, Hinglish) with precision and recall per label, in `tests/`.
- *Done when:* precision at least 0.85 per label on the hand-labelled set, and the labels show in the trace summary.

**P2. Lead record and Chatwoot contact attributes.**
- Worker writes the `intent#` event and updates the `lead#` item after each reply.
- A `lead` tool/step writes Chatwoot contact attributes (`interest`, `last_topic`, `lead_status`) through the Chatwoot API (T6 item in `CHATWOOT_ADAPTER.md`).
- Structured log lines per write (request id, tenant, label; no text).
- *Done when:* a test conversation with a fee question, then a visit request, shows one lead item with two labels and the Chatwoot contact shows the attributes. Checked on the real Chatwoot once (the adapter is still untested there).

**P3. Studio "Interest" card and export.**
- Top topics and labels for the last 7 and 30 days (counts only).
- Unanswered questions list (route `fallback` or failure reason), without text when the setting is 0.
- Leads list (status, last seen, labels) and CSV export.
- *Done when:* the owner opens Studio and answers "who asked about fees this week?" in under a minute, and the CSV opens in a spreadsheet.

**P4. Operations.**
- Alarm on failed lead writes; monthly count of leads and cost.
- Deletion of one contact's lead and events on request (a tested command).
- Runbook entry in `docs/RUNBOOK.md`; decision entries in `docs/DECISIONS.md`.
- *Done when:* the deletion command is tested on a stand-in and listed in the runbook.

**P5. Only when a client asks.**
- Metabase over the CSV, or Langfuse spike for traces, or Twenty export. One at a time, each with its own one-day spike and licence check.

## 8. Tests and quality gates

- Every new label rule gets a test case in the chat suite (`chatwoot_suite.py`), using the existing `route` and `handover_reason` checks, plus a new `intent` check.
- The eval contract (`TOOL-RAG-EVAL-CONTRACT.md`) applies: a label change must not change the answer.
- Live test once after P2 on a real stack; no live test in P0 or P1.

## 9. Decisions needed from the owner (A/B)

1. **Lead rule:** A = visit/book intent or a shared phone number (recommended); B = phone number only.
2. **Phone in our store:** A = only in Chatwoot, our store holds a salted hash (recommended); B = encrypted phone in our store too.
3. **Lead retention:** A = 180 days (recommended for a sales cycle); B = same as traces (30 days).
4. **Consent line:** A = shown on the first bot message (recommended); B = only in the agent's privacy text.
5. **First client type:** which business comes first (clinic, school, shop, real estate). This decides the topic list and whether a booking step comes before analytics.
6. **Tool freeze:** agree that no new tool type is built until P2 is done.

## 10. What not to do now

- No CRM screens of our own; no pipeline, no follow-up reminders.
- No outbound messages (WhatsApp templates) until the lead record exists (architecture review P3).
- No model-based labelling in the live path.
- No new open-source service until its one-day spike is done and its licence is read.

## 11. Facts checked for this plan

- Trace text default: `chatwoot.traceText` = 1 in `config/settings.json`. The trace schema doc says the default stores no text; update the doc in P0.
- Trace retention default: `chatwoot.traceRetentionDays` = 30.
- `warm_lead` is a hand-over reason only; no structured lead is written (`chatwoot_handover.py`).
- Chatwoot contact attributes are planned, not built (`CHATWOOT_ADAPTER.md`, section on T6).
- The Studio code (`D:\Github_Codes\Test\studio`) was not read for this plan; the Studio side of P3 needs its own check.
