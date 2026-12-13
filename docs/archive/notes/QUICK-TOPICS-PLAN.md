# Quick topics: tappable options inside a department (plan, 2026-11-27)

> **Archived 2026-12-13.** Replaced by the shorter build plan. What is true today: [notes/QUICK-TOPICS-BUILD-PLAN.md](../../notes/QUICK-TOPICS-BUILD-PLAN.md). Kept as the record of what was decided and why; git keeps the history.

Status: **plan only, nothing built.** Idea from the owner: after a customer chooses a department (Library, Digital Classes, ...), the bot offers 4 to 5 common questions ("Library ka video dekhna hai?", "Fees jaanni hai?", "Rules aur regulations?"). One tap (or a number) gives the answer plus its files, the way it works today for a typed question. This is standard in chatbots (quick replies, reply buttons, list menus).

## 1. What the research found (sources at the end)

| Fact | Consequence for us |
|---|---|
| WhatsApp (Cloud API) has two tappable message types: **reply buttons** (up to 3, button text up to 20 characters) and **list messages** (one button that opens up to 10 rows in total, row title up to 24 characters, optional row description). | 3 departments fit as buttons; a department's 5 topics (plus "Main menu", "Talk to a person") fit one list of 7 rows. Never more than 10. |
| Chatwoot can send them: Create New Message with `content_type: "input_select"` and `content_attributes.items: [{title, value, description?}]`. Chatwoot decides itself: **1 to 3 items without descriptions = reply buttons; 4 or more, or any description = a list.** | We send one ordinary API call. We do not build WhatsApp payloads. |
| **A message with a file attached is never sent as options** (Chatwoot's WhatsApp code sends attachments first and ignores `input_select`). | Answer plus file is message 1; the options are always a separate message 2. A welcome line without a file can carry the options itself (one message). |
| **A tap arrives as plain text: the row's title** (`interactive.button_reply.title` / `list_reply.title`); Chatwoot's code reads the title, not the id, and has a TODO about it. | Routing must recognise a topic by its **exact title**, not by an id. This also keeps the design stateless: no new table. |
| Chatwoot does **not** check WhatsApp's length limits (a known bug report: the message is created in Chatwoot, WhatsApp refuses it, the customer sees nothing). | We enforce 20 / 24 characters ourselves when a version is published. |
| Support depends on the WhatsApp connection of the inbox. A user report says `input_select` works on WhatsApp, and several later comments say 360dialog and Twilio inboxes do not render it. Chatwoot's docs do not state channel support per type. | **Step Q0 is a live test on the owner's inbox**, before any code. The fallback (numbered text) keeps the feature working anyway. |
| Interactive messages are normal in-window messages (our replies always follow a customer message, so the 24-hour window is open). | No template approval needed. |

## 2. Design

**Where it lives.** A new optional list `topics` in a department agent's own version (`config["topics"]`, up to `chatwoot.topicsMax` = 8, default 5). The department agent already owns the books, the media library and the welcome line, so the topics are versioned with them and Studio shows them in the Build tab of that agent. A plain (non-orchestrator) agent can use them too.

```
topic = {"id": "fees", "label": "Fees kitni hai?"            (up to 24 characters, the text on the row),
         "ask":   "library ki fees kitni hai",                 (the full question: goes through the normal book answer),
         "text":  null,                                        (OR a fixed message: no model, no search),
         "media": ["library_video"]}                           (ids of this agent's own media: always sent when the topic is chosen)
```
Two kinds, owner's choice per topic:
1. **Ask the books** (`ask`): fees, timings, rules, seats. The answer stays true to the book (a fee changed in the book changes the answer). Optional `media` ids are always attached, the model may add more as today.
2. **Fixed** (`text` + `media`): "Library ka video", "Location map". Deterministic, no model cost, never "not sure". Use only for things that do not change.

**Tap routing (a new rule `topic`, before keywords and the model).** Normalise the text; if it equals a topic label of the department the conversation is in (sticky), run that topic. If the department's sticky time has ended, accept a label that is unique across all departments; else show the menu. Fixed rows: **"Main menu"** (the existing menu word) and **"Baat karni hai"** (the existing "person asked" hand-over). The department buttons of the top menu need no new rule: the tap sends the department's label, which the existing `menu_label` rule already handles.

**What the customer sees.**
```
customer: Hi                     bot: Aap kis baare mein poochh rahe hain?  [Library] [Digital Classes] [Courses]   (buttons)
customer taps Library            bot: Library mein aapka swagat hai. Aap kya jaanna chahte hain?   (list button "Options")
                                       -> Fees | Timings | Rules | Library video | Seats | Main menu | Baat karni hai
customer taps Library video      bot: "Yeh hamari library ka video hai." + the mp4      (message 1)
                                 bot: Aur kuch jaanna chahte hain?   (the same list)  (message 2)
```
Options are shown after the department welcome and (setting `topics_after_answer`, default on) after each answer, but not after a hand-over and not when the answer was a fallback "not sure" (then the menu logic stays as today).

**Top menu as buttons.** The same mechanism: when `menu_style` is `buttons` (default), the department menu is sent as buttons (up to 3 departments) or a list (4 to 10); `text` keeps today's numbered text. Labels must then be 20 characters (3 departments) or 24.

**Fallback and numbers.** If Chatwoot refuses the options message or the channel cannot show it, the worker sends the same choices as numbered text after the answer (never blocks the answer, which is already sent). A bare digit means a topic only when the last bot turn offered topics (one flag `o` in the conversation memory turn); otherwise it keeps meaning a department as today. The web widget shows `input_select` natively; other channels get the numbered text.

**Quality checks (the real risk is a tap that answers badly):**
- At publish time Studio runs every "ask the books" topic through the normal answer once and warns when it is not confident, or when a media id does not exist (a topic must never lead to "I do not know").
- Each tap is a routing-table row type `tap` and a conversation script ("Hi, tap Library, tap Fees, tap Main menu").
- Trace: layer `topic`, topic id; the live panel (R4 of ROUTING-CHECKS-PLAN) shows which topics are used.

**Cost:** a fixed topic costs nothing; an "ask" topic costs one normal answer. One extra Chatwoot call per answer for the options message (about 0.3 s, after the answer has been sent).

## 3. Phases and "done"

| Phase | Work | Done when |
|---|---|---|
| **Q0 Live test (30 min, test inbox, owner present)** | Find the WhatsApp provider of the inbox. Send one `input_select` with 3 items, then one with 6, to a test conversation through the Create Message call; watch how WhatsApp shows it; tap each; read the webhook of the tap (the text, `content_attributes`) in the receiver log | We know buttons and list render, what a tap looks like in our webhook, and whether the title limits behave. If not rendered: build the numbered-text path only |
| **Q1 Platform** | `topics` in the version (validation: counts, label 24 characters, media ids exist, fixed or ask); `chatwoot_core.options_request`; options after welcome and answers; the `topic` rule; forced media; `menu_style`; settings (`topicsMax`, label limits, `topicsAfterAnswer`); numbered fallback; trace layer; tests; docs. Code and settings only (no template change) | In the dry run (test chat) a topic tap returns the right answer and files; a long label is refused at publish; the options message is a separate message after a file |
| **Q2 Studio** | A "Quick topics" card in Build (label counter 24, ask or fixed, pick media from the agent's library, reorder); the test chat shows the options as tappable chips; `menu_style` switch in the orchestrator card | An owner can add 5 topics and tap them in Try without writing JSON |
| **Q3 Checks** | Publish-time topic check; `tap` rows and the tap conversation script (R2); a topic list in the readiness review | A topic that would answer "not sure" blocks the green tick |
| **Q4 Later** | Topic usage panel; digit-as-topic polish; per-topic language variants | Only if traffic shows the need |

Every phase: tests, a change set with your "Yes, execute" (platform), "publish now?" (Studio), docs (`ARCHITECTURE`, `DECISIONS`, `RUNBOOK`).

## 4. Decisions for the owner

1. Topics live in each **department agent's** version (recommended), not in the orchestrator.
2. Mix of **ask the books** (fees, timings, rules) and **fixed** (video, map): yes, per topic.
3. Show the options after every answer (default on) or only after the welcome?
4. Default list per department: 5 topics plus "Main menu" and "Baat karni hai" (7 rows). Which 5 for Library, Digital Classes, Courses? (to be written with the owner from the real FAQs)
5. Do Q0 first on a **test inbox** (not inbox 16): yes.

## Sources
- Meta, interactive reply buttons and list messages: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages , https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages , limits: https://developers.facebook.com/documentation/business-messaging/whatsapp/direct-send/supported-features-and-limits/
- Chatwoot: API https://developers.chatwoot.com/api-reference/messages/create-new-message ; code (`whatsapp_cloud_service.rb`, `base_service.rb`: 1 to 3 items = buttons, otherwise a list; `incoming_message_service_helpers.rb`: a tap is read as the title) under https://github.com/chatwoot/chatwoot/tree/develop/app/services/whatsapp ; channel support discussion https://github.com/chatwoot/chatwoot/discussions/8140 ; missing length validation https://github.com/chatwoot/chatwoot/issues/8288
- To confirm in Q0 (not verified from code): the description length of a list row, the interactive body length, and whether a tap also sets `submitted_values`.
