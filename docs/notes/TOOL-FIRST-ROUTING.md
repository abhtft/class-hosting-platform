# Tool-first routing for agents with a live library tool

Status: spec for branch `feat/tool-first` (2026-12-06). Owner approved the direction ("start it").

## Problem

`chatwoot_runtime.respond()` always searches the books first. A confident books answer is returned
as route `rag`, so an attached live sheet tool never runs. Example: an mdsclasses agent with `fee_list`
or the schedule attached answered "Hindi class nahi" from a static book while the sheet had the live row.

## Decision

When an agent has at least one **live** library tool attached (`tool_refs`, not paused, published, not deleted),
the agent route runs first and the model decides whether to call a tool. The agent route already has
`search_books`, `calculate` and the attached tools, so books still answer when the tool has nothing.

Unchanged:
- Agents with no live tool: books first, exactly as before (`rag` route, no extra model call).
- Legacy `tools.class_schedule` path: unchanged.
- Teach sessions (`facts`) and client corrections (`updates`): still books first, because the agent route does not
  read those inputs yet. Listed as a known gap below.
- Orchestrator general desk: now passes `store` so its own agent route can read tools too.

## Phases and done criteria

1. Routing change in `chatwoot_runtime.respond()`, helper `live_tools_attached()`. Done when: `python tests/test_chatwoot_runtime.py` and `tests/test_chatwoot_agent.py` pass.
2. Orchestrator general path passes `store=deps.store` (`chatwoot_api.orchestrate`). Done when: `tests/test_chatwoot_orchestrator.py` and `tests/test_chatwoot_api.py` pass.
3. New checks in `tests/test_tool_library.py` (section 8): books confident + live tool -> agent route calls the tool;
   books confident + tool paused -> `rag` route, zero tool reads; books confident + no tools -> `rag`. Done when the file passes.
4. Docs: `docs/DECISIONS.md`, `docs/ARCHITECTURE.md` (routing order), `CHANGELOG.md`. Done when written.
5. Full `node tests/run.mjs` on the branch, then merge `main` into the branch and run again.

## Costs and risks

- Agents with a live tool now make one agent-loop model call per message (instead of a RAG call). Latency is bounded
  by the existing budgets (Try 22 s, channels 45 s).
- The model may call the tool too often or too rarely. The fix for that is the tool's `when_to_use` text and the
  suite (`tool_called` checks), not more code routing.
- Explain (Try) metrics for the agent route show passages as not used. Acceptable for now; noted in DECISIONS.

## Known gaps (not in this change)

- Teach-session facts and client corrections do not reach the agent route.
- The agent route does not pass `explain` "used" flags like the RAG route does (media were added on 2026-12-20, see DECISIONS).
