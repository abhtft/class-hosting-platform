# Testing guide: tool-first routing (live tool before the books)

For the owner, after the platform is deployed with this change (`main` after the merge). Nothing here needs a code change.

## 0. Before you start

1. The platform must be deployed with this change. Deploys need the owner's yes and the DEPLOY marker on `BOARD.md`. Until then, Studio still runs the old books-first order.
2. Publish the agent version that has the tool attached (mdsclasses). Studio's Try tab tests the **draft**; WhatsApp and other channels use the **live** version. Test the draft first, then the live one.
3. Make sure the tool is live (not paused, not draft): Tools page shows its live revision.
4. Know your sheet: pick one course that is in the sheet, one that is not, and one fact that is only in the books.

## 1. What should happen (the rule)

| Agent state | Route in the trace | Tool read? |
|---|---|---|
| Live tool attached, mode auto | `agent` | the model decides (it may not need the sheet) |
| Live tool attached, books sure of an answer | `agent` (not `rag`) | yes, when the question needs live data |
| No live tool, or tool paused / unpublished | `rag` when books are sure, else `agent` | no |
| Mode `rag` | `rag` | never |
| Teach session facts, client correction | `rag` | no |

The route name is shown in Studio's Try trace and in the trace log (`route`).

## 2. Cases to run in Try

Record for each: the route shown, whether a tool step appears (name, status), the answer, pass or fail.

| # | Message | Expected | Check |
|---|---|---|---|
| 1 | A course that is in the sheet, asked about its time or teacher (e.g. "Hindi class kaun padha rahi hai") | route `agent`, tool step with status `ok` | the answer matches the sheet row, not an old book line |
| 2 | Same question, but the book says something different from the sheet | same as 1 | the sheet wins |
| 3 | A course that is NOT in the sheet (e.g. "Japanese class kab hai") | no invented time; "books do not say" or the fallback text | no made-up batch |
| 4 | A fact that is only in the books (e.g. the office address) | answer from the books; tool step absent or `not_found` | still answered |
| 5 | "Hi" or "Namaste" | the welcome / menu; no tool step | no sheet read for a greeting |
| 6 | Follow-up: "Hindi ka fee?" then "aur Maths?" | second answer uses the new course | follow-up keeps working |
| 7 | Same question as 1 in Hindi script, Hinglish, and English | same facts each time | language follows the customer |
| 8 | Pause the tool (Tools page), ask case 1 again | route `rag` or books answer; no tool step | pause restores old behaviour |
| 9 | Unpause, ask case 1 again | `agent` with tool step again | unpause works |
| 10 | Break the sheet link (or rename the range), ask case 1 | a hand-over message to a person (not a books guess) | `tool_failed` hand-over |
| 11 | Ask 10 questions quickly | each reply within about 22 s in Try (trace `ms`) | latency |
| 12 | Add a client correction that matches a question, then ask it | books route, correction used (known gap: no tool step) | expected for now |
| 13 | Orchestrator (mds): ask by menu number, then ask directly | the department answers; tool step when needed | the department path uses the same rule |

## 3. How to read the trace

- `route`: `agent`, `rag`, `fallback` (agent said not sure), `handover`.
- `agent_trace`: one line per step: `kind` (`model`, `tool`, `books`), `tool` name, `revision`, `status`, `ms`.
- A tool step with `status` `handover` means the sheet could not be read; the customer was handed over on purpose.
- Daily sheet read cap: a `daily_cap` reason means too many reads today; test in the morning or raise the cap in settings.

## 4. What to report back

For each case: number, route, tool step (yes or no), pass or fail, and the message text. If a case fails, copy the trace lines. That is enough to find the cause.

## 5. Automated checks (already run on the branch)

- `python tests/test_tool_library.py`: sections 1-9, including the routing matrix (13 cases).
- `node tests/run.mjs`: the full platform suite.

## 6. Rollback

- Fast: pause the tool. Every agent that uses it goes back to the old order at once.
- Code: revert the merge commit on `main` and redeploy (needs the owner's yes and a DEPLOY marker).

## 7. Known limits (not fixed here)

- Teach facts and client corrections do not reach the agent route yet.
- In Try, passages on the agent route are not marked as used.
- A model that skips `search_books` and says "not sure" gives the fallback text, not a books answer. Watch for this in cases 4 and 5.
