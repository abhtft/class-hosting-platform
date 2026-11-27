# Quick topics: the plan to build (numbered text), one page (2026-11-27)

Status: **plan only, nothing built.** This page replaces the reading order of the two longer notes (`QUICK-TOPICS-PLAN.md`, `QUICK-TOPICS-HYBRID-ADDENDUM.md`): it keeps only what will be built after the live test (Q0) showed that inbox 16 displays plain text, never buttons or lists.

## 1. What the customer will see

```
Hi                      -> Namaste! ... 1. Library  2. Digital Classes  3. Courses          (as today)
3                       -> Welcome to Margdarshak courses.
                           Popular questions:
                           1. Kaun-kaun se courses hain?
                           2. Fees kitni hai?
                           3. Batch kab shuru hota hai?
                           4. Demo class kaise milegi?
                           5. Admission ka process
                           6. Kuch aur poochna hai
                           0. Main menu
2                       -> (the answer to "Fees kitni hai?" )  +  the same list again
6                       -> Apna sawal likhiye.   (the next typed question is answered as today)
0 or "menu"             -> the main menu
```
- A digit means a topic **only when the last bot message offered the topics** (a flag on the memory turn, valid for the follow-up window). Otherwise it means what it means today (a department of the top menu).
- Typing the topic's words (its label, normalised) picks it too, so nothing changes later if buttons become possible.
- Not repeated after a hand-over or a "not sure" answer.

## 2. How a topic is answered (owner's choice per topic)

| Mode | Model call | For |
|---|---|---|
| **Fixed** (text, optional files) | none | stable facts: what the courses are, rules, location, a video |
| **Books** (the question goes through the normal answer; the answer is **cached** for `chatwoot.topicCacheHours`, default 24) | one per topic per cache life | fees, batch dates, seats |
| **Books, always fresh** (`fresh: true`) | one per tap | anything that depends on today |

**Draft, then approve** (Studio): "Write the answer from the books" runs the topic's question once (about a tenth of a cent), shows the answer, pages and confidence; the owner edits it and presses "Use as the fixed answer". The list itself can be proposed from the books ("Suggest 5 topics").

## 3. Where it lives

- In each **department agent's version**: `config["topics"]`, up to 8 (default 5): `{id, label (40 characters), mode, text?, ask?, media?: [ids of this agent's own media], fresh?, checked_at?}`. Versioned with the books and media of that desk; a published version never changes.
- Platform (code and settings only, no template change): validation in the version's config check (`chatwoot_runtime.clean_config`), the list in the department welcome (`chatwoot_orchestrator`, `chatwoot_api.orchestrate`), the digit and label rule, the memory flag (`chatwoot_memory`), the cache item `tcache#<agent>#<version>#<topic>` in the adapter's table, settings (`topicsMax`, `topicCacheHours`, `topicsAfterAnswer`), trace layers `topic`, `topic_cached`, `topic_other`.
- Studio: a "Quick topics" card in the Build tab of a desk (`TopicsEditor.tsx`), the draft and suggest buttons (they reuse the Try tab's test call and the test-row writer), practice mode. The Try tab already shows plain text, so the list needs no new screen.

## 4. Phases and "done"

| Phase | Work | Done when |
|---|---|---|
| **Q1a Platform core** | config field and checks; list in the welcome; digit and label rule with the `o` flag; fixed answers; "Kuch aur"; "0 / menu"; trace layer; settings; tests; docs | In the dry run a scripted chat "Hi, 3, 2, 6, 0" gives the list, the fixed answer with **0 tokens**, "Apna sawal likhiye", the main menu; a digit after a non-topic turn still picks a department |
| **Q1b Books topics** | books mode, the cache, forced files on a topic, repeat of the list after an answer | The second tap of a books topic costs 0 tokens and shows `topic_cached`; a `fresh` topic never does; a new version empties the cache; the file of a topic is sent with the answer and (with the no-repeat memory) not twice |
| **Q2 Studio** | the card (add, reorder, mode, label counter, media picker), draft and approve buttons, "check again" mark, suggest from books | The owner adds 5 topics without JSON, drafts an answer, approves it, and sees it in Try |
| **Q3 Checks** | the conversation script above as a test; routing rows for digits; the conflict check reads fixed texts; publish-time check that every books topic is answered confidently | A topic that would answer "not sure" blocks the green tick |
| **Later** | usage panel from traces; buttons if the inbox's WhatsApp connection allows them; topics for a single (non-orchestrator) agent | only if traffic or the provider asks for it |

Each phase: tests (`node tests/run.mjs`), docs (`ARCHITECTURE`, `DECISIONS`, `RUNBOOK`, `CHANGELOG`), then a platform change set that waits for your "Yes, execute", and the Studio publish after your "publish now?".

## 5. Risks and how they are handled

- **A digit read as the wrong thing:** only after the topics were offered, only inside the follow-up window; tested both ways.
- **A fixed answer goes stale:** `checked_at`, a "check again" mark in Studio, and the conflict check against the books.
- **A cached answer with "today":** such topics are marked `fresh`; the draft step warns when the text says "aaj" or "kal".
- **The memory of the conversation is off or expired:** the list is simply not offered as numbers, the customer types the topic's words (same as today).
- **Message length:** a list of 8 lines is far below WhatsApp's limit.

## 6. What I need from you before Q1a

1. **Agree with the one-page design** above (numbers, three modes, "Kuch aur poochna hai", "0 / menu").
2. **Cache life:** 24 hours for the pilot?
3. **Repeat the list after every answer:** yes (default on)?
4. **The first topics** of Library, Digital Classes and Courses: for the first build I use placeholders and later Studio proposes real ones from your books; you edit and approve.
5. **Language of the labels:** Hinglish like the menu ("Fees kitni hai?").
