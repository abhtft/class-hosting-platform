# F-save-lead-tool: the bot must save what it says it saved
**PRs:** #PRNUM (plan)

Criticality: **critical**. Size: small, one checkpoint. No template or kit change.

## Problem

In a real chat the bot asks for a name and number, says the details are saved, and nothing reaches the Leads tab. It happens whenever Traces is on. Seen on live on 25 December 2026.

## Cause (confirmed in the code)

One flag, `explain`, means two things:

1. `lambda/chatwoot_api.py`, `compose` (line 723) passes `explain=deps.traces is not None`, so that the trace gets the passages and their scores.
2. `lambda/chatwoot_runtime.py`, `respond` (line 642) sets `"_dry": bool(explain or context.dry)`. `lambda/chatwoot_agent.py` (line 295) then gives the Save lead tool the `dry_sender`, which keeps nothing.

The same flag has a second effect: `respond` (line 637) gives a live answer the test chat's 22 seconds (`TRY_BUDGET_S`) instead of the channel's 45 (`CHANNEL_BUDGET_S`).

A person who writes on WhatsApp is still kept as a lead by `capture_contact`, because the number comes with the message. What is lost there is what the tool was told. In a website chat the whole lead can be lost.

## Decisions

1. **A dry run is only what says it is one:** `context["dry"] is True`. `explain` only adds the passages to the metrics.
2. **The time budget follows the dry run too**, not `explain`.
3. **`compose` keeps passing `explain`** when Traces is on: traces stay as they are.
4. Leads already lost are not rebuilt.

## CP1: build

- In `respond`, work out `dry = bool((context or {}).get("dry"))` once. Use it for `_dry` and for the budget. Remove `explain` from both.
- Every test route must already say `dry`. `dry_turn` does (line 757). Check every other caller of `respond`, `answer_any` and `answer_text`, including the client trial chat, the suite and teach sessions. Add `"dry": True` to any that tests without it.
- `context_of(event)` must never take `dry` from a customer's message. Add a test for it.

## Tests

- `tests/test_chatwoot_api.py`: a live message with traces on and a live Save lead tool reaches the real sender once, and the trace still has its passages. Run the same with traces off.
- The same through an orchestrator's department.
- The Studio test chat, a suite run and the client trial chat still keep nothing.
- `tests/test_chatwoot_executor.py`, check 9, calls `respond(..., explain=True)` and expects the 22 second budget: pass `{"dry": True}` there, and add a check that `explain=True` alone gets 45 seconds.
- First run the new traces-on test without the fix and see it fail.

## Done when

The new tests pass, the full suite passes, and `docs/LEADS.md` still describes what happens.

## How to test (morning, dev)

1. Dev `plan` and `apply`. Expect code changes only.
2. In dev Studio, take a bot with a live Save lead tool on a test site that has the lead card on. Traces must be on.
3. In the website chat, ask about a course, agree to be contacted, and give a test name and number.
4. The lead is in the Leads tab with that name, number and interest. The trace of the answer still shows its passages.
5. Repeat in Studio's test chat: no lead is made.

## Out of scope

The "mobile number" hand-over that fires before the tool, and the wording a bot uses when nobody is behind a website chat.

## Rules for the night

- Build on `develop`, on this feature's own branch. Commit after each checkpoint.
- No AWS change, deploy, deletion, secret or payment. Dev `plan` and `apply` are the owner's steps in the morning.
- If something here turns out to be wrong, take the safest choice that can be undone and list it under "How to test". Do not widen the scope.
- Run `node tests/run.mjs` before the last commit. Add a line under "Unreleased" in `CHANGELOG.md`. Do not change `VERSION`.
- Line numbers are from `develop` at `dd9ba76` (3.3.0-dev). Search for the name if they have moved.
