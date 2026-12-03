# Live WhatsApp test session — issues log (2026-12-01)

Owner is testing the Margdarshak orchestrator live on WhatsApp and listing issues as they go. This file
collects them with a code-level diagnosis, so nothing gets lost before we decide what to fix. Nothing in
this file has been fixed yet — recording only, per the owner's instruction.

## Issue 1 — "Class aur library dono ka time batao" forces a single-pick menu instead of answering both

**Observed:** message matches two departments' keywords at once ("library" + "class"/"course"), so the bot
shows the plain menu ("Aap kis baare mein poochh rahe hain? ...") instead of answering, or even acknowledging,
that two topics were asked.

**Where:** [`chatwoot_orchestrator.py:161`](../../lambda/chatwoot_orchestrator.py#L161) (`keyword_tie` —
"two departments named in one message: ask, never guess") → returned to the customer via
[`chatwoot_api.py:600`](../../lambda/chatwoot_api.py#L600) as `orchestrator.ask_text(config)`.

**Why (by design, not a bug):** [`ORCHESTRATOR-PLAN.md`](ORCHESTRATOR-PLAN.md) §3/§4.2 deliberately rejects
parallel fan-out for v1 ("doubles cost and makes one long confusing reply") and defers real multi-topic
answers to phase **O5**, explicitly gated on "evidence from real conversations" — this test case is that
evidence. The plan's own line 64 promised an intermediate behaviour for v1 ("answers the first department
and offers the second") that was never actually implemented in code — `keyword_tie` just shows the bare menu
today, with no partial answer.

**Options on the table (not yet decided):**
1. Small fix — implement the v1 behaviour the plan already committed to: answer the first matched
   department, then offer the second ("...aur classes ke baare mein bhi poochh rahe the, bataun?").
2. Full fix (O5) — true parallel fan-out: call both department agents, merge the answers into one reply.
   2x cost/latency, new code and tests.
3. Leave as-is (intentional "ask, never guess"); only reword the menu.

## Issue 2 — asking about an item that doesn't exist (e.g. "Python course") drops back to the main menu

**Observed:** inside the Courses department (after the bot listed the 5 real courses), asking "Python course
ki kya fees h nd duration?" does not get a "we don't have that course yet" answer — it gets kicked all the
way back to the orchestrator's main menu (Library / Digital Marketing / Courses), as if the conversation
had never picked a department.

**Where (code trace):**
- The prior turn that listed the 5 courses most likely answered from the orchestrator's own shared/general
  shelf (`engine.respond` → `metrics.department = "general"`, [`chatwoot_api.py:634`](../../lambda/chatwoot_api.py#L634)),
  **not** from the `courses` department agent itself. `orchestrator.current()` (the sticky check) only holds
  the conversation in a department that is one of the configured `departments` ids — `"general"` does not
  count, so sticky does not carry into the next turn.
- The new message's singular "course" does not word-match the department's keyword (likely configured as the
  plural "courses"), so **L0 keyword** does not fire either.
- With no sticky and no keyword hit, routing falls to **L2 meaning** (not confident/margin enough — the
  department's example questions don't resemble "Python course fees duration") and then **L3 the small
  router model**, which also comes back unsure.
- Unsure at L3 → `layer: "router_unsure"` → [`chatwoot_api.py:610-611`](../../lambda/chatwoot_api.py#L610):
  `return orchestrator.ask_text(config)` — the full main menu, same generic text as Issue 1, with all
  context lost.

**What it should do instead (owner's ask):** recognise that the department (or a specific item inside it)
is known but the item asked about isn't, and reply in-context, e.g. "Python course abhi uplabdh nahi hai.
Jab aayega, hum aapko update kar denge." — not re-ask which department, and not restart the conversation.

**Root causes to address (not yet decided which, or whether both):**
1. The "list the courses" turn should probably be tagged/answered as the `courses` department itself (so
   sticky holds), not as the orchestrator's general shelf — worth checking why that turn resolved as
   `general` rather than `courses` in the first place.
2. Even when routing is genuinely unsure, re-showing the *entire* main menu may be too blunt — it reads to
   the customer as "we lost track of what you asked", not "we don't have that specific item".

**Status:** recorded. **Update (checked live in Studio, mds orchestrator → Build → Departments):** the real
cause is simpler and confirmed — department row 2 ("Digital Marketing", id `digital-marketing`) is bound to
`"agent": "digital-classes"`, which **does not exist** (Studio's agent search finds only `digital_services`,
live v1 — no agent named `digital-classes` anywhere in this business). That row also carries keywords
`class, classes, batch, course, python, english, demo` and a description/examples that are clearly about
**courses**, not digital marketing. Meanwhile department row 3 ("Courses", id `courses`, correctly bound to
the real `mdsclasses` agent) has a wrong-looking description ("...Margdarshak Digital's chatbot...Darbhanga
classroom rental...") and a garbled, space-stripped example (`computercoursektinetarahkahai`). It looks like
rows 2 and 3's routing metadata (keywords/description/examples) got swapped or mis-entered — row 2 has
Courses content under a dead agent, row 3 has non-Courses content under the real Courses agent. **This alone
explains Issue 2:** the L3 router model reads each department's `description` to decide; "Courses"
department's description doesn't mention courses/fees/duration at all, so a "Python course fees duration"
message can't score it confidently → unsure → main menu.
**Not changed yet — needs the owner's call before editing:** what `digital_services` (the real, live
v1 agent) is actually for, and whether rows 2/3's keywords/description/examples should simply be swapped
back, or rebuilt. Left untouched pending that answer.

## Issue 3 — "courses ka brochure bhejo" sends the courses banner with a caption claiming it has fees, but the banner image has no fees on it

**Observed:** bot sends the "Our Courses" banner image with the caption "Yeh lijiye, hamare sabhi courses ki
jaankari aur fees ka banner. Aap ise dekh sakte hain." — the banner itself only shows course names/icons
(DCA, ADCA, AI Powered Web Development, English Spoken, AI Marketing), no fees.

**Confirmed cause (by design, data problem not a code bug):** [`chatwoot_media.py:1-11`](../../lambda/chatwoot_media.py#L1)
states it plainly: *"The agent never reads, analyses or transcribes a file. The owner uploads it, names it
and writes a short description; the agent only knows the description."* The model is explicitly instructed
([`chatwoot_media.py:194-198`](../../lambda/chatwoot_media.py#L194)) that it may write one short intro
sentence for whatever it sends, built from that description, "even if the books say nothing about it: the
media is the answer." It never looks at the picture.

So the bot's caption is just paraphrasing whatever **description text the owner/teacher typed for this media
item** in Studio ([`MediaEditor.tsx:182`](../../../studio/frontend/src/MediaEditor.tsx#L182) — "Description:
what it is and when to send it"). That description almost certainly says something like "all courses info and
fees", while the actual uploaded banner graphic doesn't carry fees. The model is trusting business-authored
text it has no way to check against the file.

**Fix is a content fix, not a code fix:** open this media item in Studio (agent = the `courses` department,
Media card) and either (a) remove "fees" from the description if the banner genuinely doesn't show it, or
(b) upload a banner/PDF that actually includes fees and describe it accurately, or (c) keep two separate
items — one for the course list banner, one for a fees document — each described only for what it really
contains. I don't have the live media list for this business (would need DynamoDB/AWS access); need the
owner to open Studio's Media card for the courses agent and check the actual description text stored there.

**Status:** fixed in Studio (not yet live). Checked the live item in Studio (mdsclasses agent → Build →
Photos and files → "Margdarshak Courses Promotional Banner"): the description was accurate but cut off
mid-word at the 300-character limit, and didn't rule out fees. Rewrote it to: state plainly the banner has
NO fees, and point to the separate "Margdarshak Course Fee Structure" photo (which already exists, already
has the real fee details) for fee questions. Published as mdsclasses v7 — **not released live yet**, since
Live is still v6; owner needs to Release when ready.
Same general pattern worth watching — **any mismatch between an owner-written description and the real file
content will show up as the bot over-claiming or under-claiming what's in it**, since the runtime never
verifies this by design.

## Issue 4 — _(next one goes here)_
