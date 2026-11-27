# "Namaste" menu shown as the answer to a real question: what happened and the plan (2026-11-27)

Status: **plan only, nothing changed.** Evidence read read-only from the traces table (13:35 to 13:47 IST, conversations 216, 220, 221) and the live version 4 of `mds`.

## 1. The conversation (WhatsApp conversation 220, times IST)

| Time | Customer wrote | Route layer | What it did | Reply |
|---|---|---|---|---|
| 13:35:38 (c216) | `Hi` | `greeting` | rule, **0 tokens, no search** | Namaste menu (correct: this morning's fix is live and works) |
| 13:37:07 | `Hey mujhe map link do` | `router_general` | orchestrator's own book | "Yeh lijiye location ka link." + map (correct) |
| **13:37:48** | **`Fee structure ka photo bhejo`** | **`ask`** | router model call, then the own-book search (confident 0.60, `about`), then a model call that was "not sure" | **"Namaste! Margdarshak Digital mein aapka swagat hai... 1 2 3"** (1,368 tokens spent to show a menu) |
| 13:38:00 | `3` | `menu_number` | by design only a welcome, no search | "Welcome to Margdarshak courses." (English; **the fee question is forgotten**) |
| 13:38:12 | `Mujhe courses ke bare me btao` | `keyword` (courses) | courses book | course list + fee poster |

## 2. The exact problem

This is not the "Hi" bug of yesterday (history leaking into the search): that one is fixed and verified live (13:35:38, layer `greeting`, 0 tokens). This is a different path that ends in the same text:

1. **One text serves three different situations.** `orchestrator.menu_text` (the version's `menu_prompt`, "Namaste! ... aapka swagat hai") is returned (a) for a greeting, (b) when no desk can be chosen for a real question (`ask`), and (c) when the orchestrator's own book is not sure. Only (a) deserves "Namaste, swagat hai". In (b) and (c) the customer is mid-conversation and asked something real, so a second welcome reads as if the bot ignored the question.
2. **The question is lost after the menu.** A menu number only welcomes (`menu_number` skips the search on purpose, so "1" is not searched). Nothing remembers the question the menu was shown for, so the customer must type it again (they did, 12 seconds later).
3. **Why no desk was chosen:** fees exist on all three desks (library, digital classes, courses), the keywords do not name them, so the rules, the meaning match and the router could not decide. Asking is actually the right result here; the **wording and the lost question** are the faults.
4. **Wasted cost:** after the router said "none of the desks", the code still searched the orchestrator's own book and called the model again, to end in the menu anyway.
5. **Version 4 configuration problems seen on the way:** the Courses desk welcome is English; its only example is garbage (`computercoursektinetarahkahai`); `course`/`class` are keywords of both Courses and Digital Classes (a tie sends the customer to the menu); the fallback text is English.

## 3. The fix (small, each with a "done")

| # | Change | Where | Done when |
|---|---|---|---|
| F1 | A separate **ask text** for "I could not tell which desk": no Namaste, no welcome, for example "Aap kis baare mein pooch rahe hain? Number bhejiye:" plus the numbered list. The greeting keeps `menu_prompt`. New optional version field `ask_prompt` (default built in; older versions need no edit). | `chatwoot_orchestrator.py`, `chatwoot_api.orchestrate`, `chatwoot_runtime.clean_config` | "Fee structure ka photo bhejo" gets the ask text; "Hi" still gets Namaste |
| F2 | **Carry the pending question.** When the ask text was shown for a real question, the turn is marked pending in the conversation memory. If the next message is a menu number or a desk name, that desk answers the pending question (layer `menu_number_pending`) instead of only welcoming. | `chatwoot_memory.py` (one more turn field), `orchestrate` | "Fee structure ka photo bhejo", "3" gives the courses answer with the fee poster, no retyping |
| F3 | **No second model call for "none of the desks".** When the router answered "none" (not "general"), go straight to the ask text; search the own book only when the router said `general` or could not run. Also add the missing `router` span to the trace (the R1 item). | `route_message`, `orchestrate`, `chatwoot_trace.py` | that message costs one small router call (about 250 tokens), not 1,368; the trace shows the router |
| F4 | **Configuration, no deploy** (Studio, a new version of `mds`): Hinglish welcome for Courses; real examples for Courses; decide whether Digital Classes and Courses are really two desks (if yes, give each its own keywords; if no, drop one); Hinglish fallback text. | Studio, version 5 | routing table rows for fees, course, class give the expected desk or `ask` |
| F5 | **Tests.** Unit tests for F1 to F3; two rows in the routing table ("fee structure ka photo bhejo" expects `ask`; "3" after it expects courses); one conversation script (question, menu, number, answer). | `tests/`, Studio routing table | all pass before the change set |

Order: F1 and F3 first (they change cost and wording at once), then F2, F4 in parallel (Studio only). F1 to F3 are platform code only: no template or IAM change, a code change set with your "Yes, execute".

## 4. Decisions needed

1. Wording of the ask text (default proposed above, Hinglish, no "Namaste").
2. Carry the pending question (F2)? Recommended: yes, it removes the biggest annoyance.
3. Are Digital Classes and Courses one desk or two? (decides F4)

## 5. Side observations (not part of this fix)

- Courses desk answered "The books do not say" (English) to the YouTube question at 13:42 to 13:44, while the general book answered "yes, there is a channel" at 13:41. The desk does not know facts that live in the general book: a shared-facts check (the earlier consistency plan) covers this.
- The llm span still shows the key's alias (`GOOGLE_API_KEY_ANIVESH`, `..._SASHI`): R1 item 4 of `ROUTING-CHECKS-PLAN.md`.
