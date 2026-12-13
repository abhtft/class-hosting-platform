# Quick topics: the owner's "hybrid" point (addendum to QUICK-TOPICS-PLAN.md, 2026-11-27)

> **Archived 2026-12-13.** Replaced by the shorter build plan. What is true today: [notes/QUICK-TOPICS-BUILD-PLAN.md](../../notes/QUICK-TOPICS-BUILD-PLAN.md). Kept as the record of what was decided and why; git keeps the history.

Status: **plan only, nothing built.** `QUICK-TOPICS-PLAN.md` (same folder) already plans tappable topics inside a department (WhatsApp buttons and lists through Chatwoot, numbered text as the fallback, "ask the books" or "fixed" per topic). This note adds what the owner asked for on top of it: **a hybrid of ready answers and AI answers, so that repeated questions do not call the model again**, and an "other question" way out. Read the main plan first; only the differences are written here.

## 1. What is already planned, what is new

| Owner's point | In QUICK-TOPICS-PLAN.md? | This addendum |
|---|---|---|
| 4 to 5 common questions shown after the customer chooses a desk | Yes (section 2, "Where it lives", "What the customer sees") | no change |
| Answers pre-ready (fixed) or given by AI | Yes, two kinds per topic: `text` (fixed) or `ask` (books) | adds a **third way**: AI writes the draft once, the owner approves it, it is stored as a fixed text (section 3) |
| Avoid repeated model calls | Only for fixed topics; an `ask` topic costs one answer per tap | adds an **answer cache** for `ask` topics (section 4) |
| An "other questions" option | No (only "Main menu" and "Baat karni hai") | adds the row **"Kuch aur poochna hai"** (section 2) |

## 2. The "other question" row

One more fixed row after the topics: **"Kuch aur poochna hai"** (label up to 24 characters, the owner can rename it). Choosing it gets a canned line, "Apna sawal likhiye, main dhundhta hoon." (no model, no search, the desk stays sticky), and the next typed message goes through the normal path of that desk. A customer who simply types a question without tapping anything is not affected: that already works today.

Row budget (WhatsApp lists hold 10): 5 topics + "Kuch aur poochna hai" + "Main menu" + "Baat karni hai" = 8. The numbered-text fallback shows the same 8 lines.

## 3. Three ways to answer a topic (owner's choice per topic)

| Mode | Model call per tap | Use it for | Risk |
|---|---|---|---|
| **Fixed** (`text`, owner-written or approved from a draft) | none | what the courses are, rules, location, how to join, the video | goes stale when the facts change |
| **Books** (`ask`, with the cache of section 4) | one per topic per cache life, not per tap | fees, batch dates, seats: things that change | one model answer can be wrong, but it is the same checked path as today |
| **Books, never cached** (`fresh: true`) | one per tap | anything that depends on today (open now? class today?) | costs and waits like a typed question |

**Draft, then approve (recommended default for stable facts).** In Studio, a topic has a button **"Write the answer from the books"**. It runs the topic's question through the same dry run as the Try tab (one answer, about a tenth of a cent) and shows the answer, the pages it came from and whether the books were sure. The owner edits it and presses **"Use as the fixed answer"**; Studio stores `text` and a `checked_at` date. The customer then never waits for a model, always reads the words the owner approved, and can never get "not sure" on a topic. Studio shows **"check again"** on a fixed topic when it is older than a set number of days, or when a book of that desk was uploaded after `checked_at` (to be confirmed: the books list must give an upload time per document).

**Suggesting the topics.** The first list can be proposed from the desk's books by the same function that writes test rows (`chatwoot_suggest`, T5): "5 questions a customer would ask about these books". Later, from the real traffic: the most asked questions per desk in the last 7 days (needs the live panel R4 of ROUTING-CHECKS-PLAN). The owner always decides what is shown.

## 4. The answer cache (for "Books" topics)

- **Key and content:** `tcache#<agent>#<live version>#<topic id>` in the adapter's table: the answer text, the media ids it chose, the time, and a TTL. Only the owner's topic question is involved, never a customer's words, so nothing private is stored.
- **When it is written:** after a normal answer that was confident, was not a hand-over or a fallback, and belongs to a topic not marked `fresh`.
- **When it is used:** the next tap of the same topic in the same live version, until the TTL (`chatwoot.topicCacheHours`, default 24, max 168). A new version, or the TTL, starts it again. The answer is still sent with its files and its options message; the trace shows `topic_cached`.
- **Why a TTL and not only the version:** a book can change without a new version. One day is the compromise between saving calls and showing an old fee.
- **Races:** two first taps at the same moment both call the model and the last write wins. Harmless.
- **Date wording:** the agent's prompt carries today's date (quality fix Q2). An answer that was written with "aaj" or "kal" would be wrong tomorrow, so such a topic must be `fresh`; Studio's draft step warns when the draft contains those words.

## 5. What this saves, honestly

A model answer costs about a tenth of a cent and takes about one to three seconds. With 5 topics per desk and the cache, a desk makes **at most 5 model calls a day for its topics** however many customers tap them; fixed topics make none. The money saved is small at this size. The real gains are **speed** (no model wait on the most common questions), **sameness** (every customer reads the owner-approved words) and **no "not sure" on a common question**. Decide on those, not on cost alone.

## 6. Changes to the main plan's phases

| Phase of QUICK-TOPICS-PLAN | Addition |
|---|---|
| Q0 Live test | none (still first, on a test inbox) |
| Q1 Platform | topic gets `mode` (`fixed` or `books`), `fresh`, `checked_at`; the "Kuch aur poochna hai" row; the cache and its setting `chatwoot.topicCacheHours`; trace layers `topic`, `topic_cached`, `topic_other`; tests: fixed tap = zero tokens, second `books` tap = zero tokens, a `fresh` topic is never cached, a new version empties the cache |
| Q2 Studio | per topic: mode, **"Write the answer from the books"**, **"Use as the fixed answer"**, "check again" mark, "Suggest 5 topics from the books" |
| Q3 Checks | a fixed text is also read by the conflict check (it must not disagree with the books, the instructions or the other desk); the publish-time check runs `books` topics once |

## 7. Observations from the owner's WhatsApp screenshot (15:27 to 15:34, not verified in the traces)

- After a hand-over message at 15:27 the customer's next messages (15:28 and 15:29) show no bot reply. That is the designed silence after a hand-over (a person has the conversation). If the team did not answer, the customer simply waits: this is the case for a visible "a person will reply by ..." line and for the team's own response time, not for topics.
- "Hi" at 15:33 gave the menu and "3" gave only **"Welcome to Margdarshak courses."** That bare welcome is exactly the screen where the topics belong.
- The 15:34 message "Tell me about Margdarshak courses" has no reply yet in the screenshot. To be checked in Activity or the traces (a slow answer, a hand-over, or a failure).

## 8. Decisions for the owner

1. Agree with the hybrid: fixed (approved draft) for stable facts, cached books for changing facts, `fresh` for time-based ones? Recommended: yes.
2. Add the row "Kuch aur poochna hai"? Recommended: yes.
3. Cache life 24 hours? Recommended: yes for the pilot.
4. Start with Q0 (the live WhatsApp test of buttons and list on a **test inbox**), then Q1 and Q2? Recommended: yes.
5. The first 5 topics per desk (Library, Digital Classes, Courses): proposed from the books by Studio, then edited by the owner.

## 9. Q0 result (2026-11-27, conversation 220, inbox 16)

Two `input_select` messages were sent through Create New Message (3 items, then 6 items; Chatwoot answered 200 and marked both `sent`). The owner's phone showed **plain text only**: no buttons and no list button. So **this inbox cannot show tappable options**. Which WhatsApp provider the inbox uses was not read (a bot token cannot read inboxes); the owner can see it in Chatwoot, Settings, Inboxes, inbox 16.

What it changes in the plan:
- **Q1 and Q2 are built for numbered text only.** The "options message" and the `menu_style: buttons` switch are not built now. The row limits (3 buttons, 10 rows, 20 and 24 characters) do not apply: a topic label may be up to 40 characters.
- **A bare digit means a topic when the last bot turn offered topics**, otherwise it keeps its meaning (a department of the top menu). One flag on the conversation memory turn (`o`: the bot offered the topics of this desk), valid for the same time as the follow-up window and the sticky desk. The typed label (normalised, exact) of a topic also picks it. "0" or the word "menu" goes to the main menu; the "Kuch aur poochna hai" line has the next number after the topics.
- **What the customer sees after choosing a desk:** the welcome line, then `Popular questions:` and the numbered topics, `Kuch aur poochna hai`, `0. Main menu`. After a topic's answer the same list is added (setting `topicsAfterAnswer`, default on). A hand-over and a fallback "not sure" do not repeat it.
- **Nothing is lost if buttons become possible later** (another provider, WhatsApp Cloud): a tap arrives as the row's title, and the typed-label rule above already picks a topic by its title. A second renderer can then be added without touching the routing.
