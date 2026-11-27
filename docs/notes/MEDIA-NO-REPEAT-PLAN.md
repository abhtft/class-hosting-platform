# Media: do not send the same photo or file again and again (plan, 2026-11-27)

Status: **M1 to M3 built 2026-11-27 (committed locally); M4 (change set, Studio publish, live check) pending.** Decisions taken as recommended: 24 hours (setting `chatwoot.mediaNoRepeatHours`), only an explicit "again" resends, no per-agent switch, links and places follow the same rule. Owner's observation (live test): the agent sends the right photo or file, but for many questions on the same topic it sends the **same** file again each time. Wanted: if the customer needs the information again, the answer should point to the file that was already sent ("please see the file sent above"), not send it a second time.

## 1. Why it happens (read from the code)

- The prompt (`chatwoot_media.prompt_part`) lists every media item and says "send one ONLY when its description clearly answers what the customer asked". Nothing in it says what was already sent.
- The conversation memory (`chatwoot_memory`) keeps only the customer text and the bot text of each turn (`c`, `b`, flags `f`, `h`, `d`, `t`). **It does not record which files were sent.** So at the next question the model has no way to know that `offer` went out two messages ago; every question about offers matches the same description, so it picks the same id again.
- Nothing in the code stops it either: `split_answer` accepts any known id, and the worker (`send_media`) sends what it is given.
- The turn is written to memory (`remember`) **before** the files are sent, so even a memory field would be written too early; the real outcome (attached, link, failed) is only known after `send_media`.

## 2. Design

**Rule:** inside one conversation, a file is sent once. It may be sent again only when the customer asks for it again. Otherwise the answer refers to it ("upar bheji gayi ... dekhiye").

1. **Remember what was really sent.** After `send_media` (and after the combined text-plus-file message), write the items whose outcome is `attached` or `link` into the conversation memory item as a separate field `sent: {"<owner agent>:<media id>": time}` next to `turns` (not inside a turn, because turns are cut to the last few and a file sent ten messages ago must still count). Failed or unknown outcomes are **not** recorded (the customer did not get the file). The record lives as long as the memory (`chatwoot.memoryHours`) or a shorter new setting (see decisions). Key = department agent plus id, because ids such as `offer` can exist in two departments of an orchestrator.
2. **Tell the model.** The prompt's `<media>` section gets a second list, `<already_sent>` (name, id, how long ago, same "worked out in code" time note the earlier turns already use), and a rule: do not send these again and never write that you are sending them now; if the customer needs the information again, say in the customer's language that it is in the file sent earlier in this chat, and add the facts in words if they are in the books. Only items not yet sent stay choosable.
3. **Code guard (does not rely on the model).** After the model answers, items that are in `sent` are dropped from the choice, **unless** the customer's last message clearly asks to receive it again (small list in Hindi, Hinglish and English: again, once more, resend, dobara, phir se, ek aur baar, दोबारा, फिर से, दुबारा, दोबारा भेजो). A dropped item is counted in the metrics (`media_skipped`), never silent.
4. **Wording safety net.** If the guard dropped every chosen file and the model still wrote "Here is the offer", the text would promise a file that does not come. The prompt rule in step 2 is the main cure; as a second cure the guard checks the answer for that case in the tests (a test row per language), and the trace shows it. We do **not** rewrite the model's text in code (language problems); if the tests show it happens, the next step is a second, tiny model call only for that case.
5. **Dry runs and Studio.** The test chat and the suite pass their earlier turns as `history`; each turn there may now carry `m` (the keys sent in that turn). Studio's test chat fills it from the media the previous answers listed, so the owner can reproduce the repeat in the Try tab and see the fix. A skipped file is shown as a chip "Not sent again: sent earlier in this chat".
6. **Trace and Activity.** The answer trace shows `media_sent` and `media_skipped` (ids only, as today). No new data about the customer is stored: the `sent` field holds only media ids and times, in the same table and with the same expiry as the memory.

## 3. What does not change

- A version's media list, the owner's descriptions, Studio's media editor, the limits (`mediaMaxPerReply` etc.).
- A new conversation (or memory expired, or memory switched off with `memoryHours` 0) starts fresh: the file may be sent again. With memory off the rule cannot work and the old behaviour stays (said in the docs).
- Links and places are sent as text inside the answer; they follow the same rule (the same link repeated in every answer is also noise).
- No template or IAM change: code, one or two settings and tests. A normal code-only change set, run after your "Yes, execute".

## 4. Phases and "done"

| Phase | Work | Done when |
|---|---|---|
| **M1 Remember** | `sent` field in the memory item (`load_sent`, `note_sent`), written after the send with its real outcomes; table functions pass the field through; settings | A test shows: attached and link are recorded, failed is not, the record expires with the memory, two departments with the same id do not collide |
| **M2 Prompt and guard** | `<already_sent>` section and rule in `build_messages`; the guard with the resend words; `media_skipped` in the metrics | Tests: 2nd question on the same topic sends no file and the answer refers upward; "dobara bhejo" / "send again" / "फिर से" sends it again; a different file is still sent; a memory with no record behaves as today |
| **M3 Dry run and Studio** | history `m` accepted by the admin API and `memory.clean`; Studio's test chat sends it and shows the "Not sent again" chip; Activity shows skipped | In the Try tab: ask about the offer twice, the file comes once; the second answer points upward |
| **M4 Check on live** | Change set (code only), Studio publish, one real WhatsApp conversation: ask the offer question three times, then "dobara bhejo" | Three asks give one file; the resend word gives it again; trace shows `media_skipped` |

Each phase: tests, docs (`CHATWOOT_ADAPTER.md`, `CHANGELOG.md`, Studio `ARCHITECTURE.md` and `DECISIONS.md`), and for M4 the usual "Yes, execute" then "publish now".

## 5. Decisions for the owner

1. **How long is "already sent"?** Recommended: as long as the conversation memory (24 hours today). A shorter value (for example 2 hours, so a customer who comes back in the evening gets the file again) is one new setting, `chatwoot.mediaNoRepeatHours`.
2. **Resend words:** is the list above enough, or should the customer asking "photo bhejo" (without "again") after the file was sent also count as a resend? Recommended: only an explicit "again" counts; a plain "photo bhejo" gets the "see above" answer, because the customer can scroll up.
3. **Per agent switch?** Recommended: no switch, the rule is always on (a repeated file is never wanted). Say if one business wants to repeat on purpose.
4. **Links and places:** same rule. Recommended: yes.
