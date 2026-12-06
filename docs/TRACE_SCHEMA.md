# Trace schema (T0)

What a trace looks like, how it is stored, what each privacy level keeps, and a sample. The reasons are in section 11; the code is `lambda/trace_core.py` (format and privacy rules, no AWS) and `lambda/traces.py` (store, settings, recording).

## 1. The idea in four lines

- One **trace** is one answer. It has one **summary** and one **span** per step.
- A span is shaped like an OpenTelemetry/OpenInference span (name, kind, time, duration, status, attributes), so the data can be exported to Phoenix or any OpenTelemetry tool later without conversion.
- What goes into a span's attributes depends on the student's **privacy level**. Student apps default to **metadata** (no text at all); Chatwoot agent bots default `chatwoot.traceText` to `1` (**masked** question/answer text for unanswered analytics, with PII masked by `trace_core.mask_text`) and can be switched to `0` (`metadata` only) at any time.
- Every item expires by itself after the student's **retention** (30, 60 or 90 days; default 90).

## 2. Identifiers

| Name | Shape | Notes |
|---|---|---|
| Trace id | `tr_` + 16 lowercase hex digits (`tr_0123456789abcdef`) | Made by the platform. An app may send its own in the `x-trace-id` header **only in exactly this shape**; anything else is replaced. The same id joins the app's steps and the platform's steps into one trace |
| Student (app) | the student's slug | Always taken from the key that made the call, never from the request |
| Partition | `t#<slug>#<trace id>` | One partition per trace; a student can never be reached through another student's key |

## 3. What is stored (table `TracesTable`)

| Item | Sort key | Fields |
|---|---|---|
| **Summary** (one per trace) | `summary` | `slug`, `app` (= slug), `day` (UTC date), `started` (ms), `level`, `spans`, `tokens`, `cost_micro`, `errors`, `ttl` |
| **Span** (one per step) | `<ts_ms:013d>#<source>#<4 hex>` | `name`, `kind`, `source`, `ts`, `dur_ms`, `status`, `attrs`, `slug`, `ttl` |

Only summaries carry `app`, `day` and `started`, so the two indexes (`by-app`, `by-day`) list answers without ever holding step text. Counters on the summary are added to atomically, so parallel steps cannot lose updates. Sorting by the time-first key returns the steps in order.

## 4. A span

| Field | Values |
|---|---|
| `name` | up to 60 characters: `retrieval`, `llm` today; `prompt`, `guard`, `tool`, `answer` come with T2 and the guards |
| `kind` | `retriever`, `llm`, `guard`, `tool`, `agent`, `chain`, `other` (anything else becomes `other`) |
| `source` | `platform` (written by the platform's own functions) or `app` (sent by the student kit, T2) |
| `ts`, `dur_ms` | start in epoch milliseconds, duration in milliseconds |
| `status` | `ok`, `error`, `skipped` |
| `attrs` | free keys, limited to 40; text values are cut at 4,000 characters; a whole span is kept under 60 KB |

Attributes written today:

| Span | Attributes |
|---|---|
| `retrieval` | `query`\*, `k`, `collections` (per shelf: `confident`, `version`, `documents`), `confident`, `hit_count`, `embed_tokens`, `hits` (per passage: `collection`, `doc`, `page`, `section`, `score`, `vector`, `bm25`, `coverage`), `passages`\* |
| `llm` | `model`, `provider`, `prompt_tokens`, `completion_tokens`, `cost_micro`, `finish_reason`, `temperature`, `max_tokens`, `messages`\*, `answer`\*, `error` |

\* **text keys**: `query`, `question`, `prompt`, `messages`, `answer`, `output`, `input`, `passages`, `text`, `reason`, `arguments`, `result`.

## 4b. How the student's app adds its own steps (T2)

The kit helpers (`class_ai`, `class_knowledge`, `class_agent`; Python and Node) do this without any code from the student:

1. `answer()` or an agent run starts a trace (`tr_` + 16 hex) and sends it as the `x-trace-id` header on the class AI call and the book search, so the platform's `llm` and `retrieval` steps join it.
2. The helper notes its own steps (`answer`; for an agent `tool:<name>`, `agent:final`, `agent:budget`, and one `agent` summary) and sends them **once at the end** to `POST <knowledge url>/v1/trace` with `{trace_id, spans: [...]}` (at most 30 spans, 2-second limit, errors ignored). The platform stores them with `source: "app"`, the student taken from the key, at the student's privacy level.
3. The result carries `trace_id`, which the starter page shows as a short "Reference" under the answer. A paused agent run keeps its trace id in its saved state, so the run after approval continues the same trace and sends only the new steps.

A cached answer shows the reference of the trace that made it. This needs the knowledge feature for the student (the spans go through its API); without it the AI call is still traced, only the app's own steps are missing.

## 5. Privacy levels (set per student by the teacher)

| Level | Text keys | Everything else | Use |
|---|---|---|---|
| **metadata** (default) | **removed**; only the length (`query_chars`) or count (`passages_count`) is kept | numbers, scores, and strings only under label keys (`name`, `model`, `provider`, `finish_reason`, `tool`, `status`, `kind`, `source`, `doc`, `collection`, `section`, `title`, `level`, `error`, `id`, up to 80 characters); any other string becomes `<key>_chars`; dictionary keys that are not plain identifiers are dropped | normal running; nothing a visitor typed is ever stored |
| **masked** | kept, cut at 4,000 characters, and **masked** (every string of every key) | as above | finding bad answers; emails, Indian mobile numbers, Aadhaar-like numbers (Devanagari digits are read as ordinary digits), PAN, IFSC, GSTIN, passport numbers, UPI ids, IP addresses, long account and card numbers and key prefixes (`ks_`, `ga_`, `cs_`, `mds_`, `sk-`, `AKIA…`) are replaced with `[email]`, `[phone]`, `[id]`, `[pan]`, `[bank]`, `[gstin]`, `[passport]`, `[upi]`, `[ip]`, `[number]`, `[key]` |
| **full** | kept, cut at 4,000 characters, **not masked** | as above | debugging a project with consenting users |

An unknown level behaves as `metadata`. The level is chosen when a step is **written**; lowering it later does not hide older text (use delete), and the student view (section 7) can only hide, never reveal more than was stored.

## 6. Settings (on the student's token item, `traces`)

| Setting | Values | Default |
|---|---|---|
| `enabled` | true / false | true (when the platform feature is on) |
| `level` | `metadata`, `masked`, `full` | `metadata` |
| `retention_days` | 30, 60, 90 | 90 |
| `student_view` | `off`, `metadata`, `stored` | `metadata` |
| `daily_limit` | 0 to 100,000 new traces a day | 2,000 |

The daily limit stops **recording**, never an answer. Missing or odd values read as the defaults.

## 7. Who may read what

| Who | Reads |
|---|---|
| Teacher | every trace, at the stored level (`GET /api/admin/traces`, `/api/admin/traces/{slug}/{trace_id}`; delete with `DELETE`) |
| Student (T4) | only their **own** app's traces (`GET /api/student/traces`, `/api/student/traces/{trace_id}`; in the project `npm run traces` and `npm run traces -- tr_...`), and only as `student_view` allows: `off` nothing (HTTP 403 with a plain message); `metadata` the numbers only, even if text was stored; `stored` what was stored. The trace is looked up under the signed-in student's own slug, so another app's id is simply not found |
| Visitors | nothing; they may be shown the short trace reference (T2) |

## 7b. Archive and reminder (T7)

- `GET /api/admin/traces/status` says how many days remain until the oldest stored trace expires (`days_left`) and whether a reminder is due (`remind`: within 30 days).
- `GET /api/admin/traces/export?from=&to=&slug=&shelf=&cursor=` returns one page (at most 150 traces or about 3 MB) of **whole traces** (summary fields plus `spans`) for a date range of at most 400 days, newest day first, with `next` to continue. The teacher page joins the pages into one gzip-compressed JSON-lines file, one trace per line, in the format of section 3 and 4. It holds exactly what was stored at each student's privacy level.
- Once a month, when something will expire within 30 days, the daily sweep publishes one message to the alert email's topic (one message per month, counted atomically). Without the alert email nothing is sent.

## 7c. Limits and deleting (T5)

One trace holds at most 200 steps. An app may report at most `daily_limit` x 20 steps a day through `/v1/trace`. The teacher can delete **all traces of one student** at once (`POST /api/admin/tokens/{id}/traces/clear`, up to 100 traces a call, repeated by the teacher page until done); one trace is deleted with `DELETE /api/admin/traces/{slug}/{trace_id}`.

## 7d. Daily numbers and alerts (T6)

Each trace summary also counts `refused` (the app's `answer` step said the books do not say) and `llm_ms` (model time). A nightly job reads the day's summaries (index query, no step reads) and writes one item `r#<day>` / `all` (kept 400 days) with `answers`, `refused`, `errors`, `tokens`, `cost_micro`, `llm_ms` and the same per student under `apps`. `GET /api/admin/traces/summary?days=14` returns the last days (today computed live). The alert (alert email only, at most one a day) fires when, with at least 20 answers, the refusal share is 15 points above the previous 7 days' share, or 20% of answers had an error; it is checked for the whole class and for each student.

## 8. Guarantees the tests check

- With the feature off, answers, headers and storage are exactly as before.
- Recording never raises: a broken or missing trace table cannot break or slow an answer beyond one failed write.
- The student's slug comes from the authenticated key; a trace id from outside is accepted only in the exact shape.
- Every item has an expiry equal to the student's retention at the time of writing.
- The two writing functions can reach only the `t#` prefix of the trace table (`tests/test_template_traces.py`); the portal can read and delete, not write.

## 9. A sample (metadata level, one answer with a search and a model call)

Summary:

```json
{"trace_id": "tr_9f2c1a7be03d5481", "slug": "alice", "day": "2026-11-06", "started": 1793960400123,
 "level": "metadata", "spans": 2, "tokens": 1480, "cost_micro": 212, "errors": 0}
```

Spans, in order:

```json
[
 {"name": "retrieval", "kind": "retriever", "source": "platform", "ts": 1793960400123, "dur_ms": 41, "status": "ok",
  "attrs": {"query_chars": 38, "k": 5, "confident": true, "hit_count": 3, "embed_tokens": 12, "passages_count": 3,
            "collections": {"library/biology": {"confident": true, "version": 4, "documents": 2}},
            "hits": [{"collection": "library/biology", "doc": "d1", "page": 12, "section": "Cells", "score": 0.031, "vector": 0.71, "bm25": 6.2, "coverage": 0.8}]}},
 {"name": "llm", "kind": "llm", "source": "platform", "ts": 1793960400190, "dur_ms": 1630, "status": "ok",
  "attrs": {"model": "gemini-3.5-flash-lite", "provider": "gemini", "prompt_tokens": 1320, "completion_tokens": 148, "cost_micro": 200,
            "finish_reason": "stop", "temperature": 0.2, "max_tokens": 600, "messages_count": 2, "answer_chars": 412}}
]
```

At the **masked** level the same trace also holds `query`, `passages`, `messages` and `answer` with personal details replaced.

## 10. Changing this document

The format is versioned by the code that writes it. A change that removes or renames a field needs a note in the changelog and, once exports exist (T7), a version number in the export file.

## 11. Why it is built this way (decisions)

| Decision | Reason |
|---|---|
| **Our own small trace format shaped like OpenTelemetry and OpenInference**, not a hosted tracing product | A tracing server running all month costs roughly $10 to $30 and is one more thing to operate; this costs well under $5 a month at 100,000 answers, stays in the teacher's account, and maps one to one onto Phoenix, Langfuse or LangSmith if they are wanted later |
| **One small item per step**, a summary item per trace, every item expiring by itself | A single growing item would be rewritten on every step and could reach the size limit; small items are cheap and deleted automatically |
| **Metadata only by default for student apps**, text only when the teacher chooses masked or full for a student (or `chatwoot.traceText = 1` masked text for Chatwoot bots) | What a visitor typed is personal data; student apps store none by default, while Chatwoot bots mask PII before writing traces |
| **90 days for everything**, shortened per student to 30 or 60; a banner and a monthly email before anything expires; one download for all apps | Long enough to investigate a complaint, short enough to limit stored text; nothing disappears unannounced |
| **The student may see their own app's traces** if the teacher allows it (off, numbers only, as stored) | Students are developers; a trace shows why their app answered wrongly. The lookup uses the signed-in student's own name, so another app's trace is simply not found |
| **Tracing never breaks or slows an answer**; a daily limit and a per-trace step limit bound it | Observability is secondary to the answer |
| **Not built yet:** replay of stored questions with new settings, a converted file for Phoenix, a student web-page panel (the `npm run traces` command is built) | Planned with the answer-quality work; see [FUTURE.md](FUTURE.md) section 9 and [future/RAG_ROADMAP.md](future/RAG_ROADMAP.md) |

