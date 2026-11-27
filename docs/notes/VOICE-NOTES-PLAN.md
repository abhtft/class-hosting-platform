# WhatsApp voice notes: understand them (input) and, later, answer with voice (output) (plan, 2026-11-27)

Status: **plan only, nothing built.** Question from the owner: the agents are connected to WhatsApp through Chatwoot, WhatsApp has voice notes, and today the agents do not take audio as input. Should they, and what must be added to this architecture?

## 1. What happens today (read from the code and the live logs)

- A WhatsApp voice note reaches Chatwoot as an attachment with `file_type: "audio"` and empty text. The webhook carries it, but the platform keeps **only the word** `audio` (`chatwoot_core.attachment_kinds`): "the bot does not read a file, it only needs to know there is one". The file's address is thrown away on purpose.
- The guard then sees no words and an attachment, and hands the conversation to a person (`customer_media`, `chatwoot_handover.decide`). The live test of 26 Nov shows it: `{"chatwoot": "handover", "reason": "customer_media", "text": 1, "note": 1, "opened": 1}`.
- So a voice note is not ignored and not answered wrongly: it is **sent to a human with a private note**. That is a safe default. The cost is that every voice question needs a person, and the person has to listen.

## 2. Is it worth adding? (opinion)

Yes for voice **in**, with text answers first. Reasons: this client's customers (Darbhanga, Bihar; library and classes) write Hinglish, and many people find speaking easier than typing Hindi; a voice question is usually exactly a book question ("fees kitni hai", "kal class hai?"). Every one of them currently becomes human work. Voice **out** (the agent answering with a voice note) is a later, optional step: it adds cost and several moving parts for a smaller gain (see section 5).

## 3. The recommended design: transcribe, then answer as if the customer had typed it

```
voice note --> Chatwoot --> webhook (kind audio + address of the file)
  receiver: checks the address, passes it on (never logs it)
  worker:   download (size and time caps) --> TRANSCRIBE (one model call) --> text
            text --> the existing guard --> routing --> department --> books --> answer (text)
```

Why "transcribe first" and not "send the audio to the answering model":
- The guard, the routing layers, the book search, the corrections and the traces all work on **text**. One new step in front gives voice the whole existing quality machinery for free.
- The transcript can be shown to the team in the private note and checked in the trace; an audio answer cannot.
- It can be tested with a table (audio file to expected words), like the other checks.

**Which transcriber (to be confirmed by a one-hour test, section 7, step S0):**

| Option | For | Against |
|---|---|---|
| **A. The model we already use (Gemini, same key, same gateway)** | no new service, no new IAM, one call; understands Hindi, Hinglish and English in one pass; can also return a language and a "could not hear" flag | exact accepted audio formats on our OpenAI-style endpoint must be tested (WhatsApp sends Ogg/Opus; documentation names wav and mp3 for sure, others by Vertex's statement only); audio tokens are charged (roughly 30 tokens per second of audio, so a 20 second note is about 600 tokens: confirm on a real call) |
| **B. Amazon Transcribe (hi-IN, en-IN)** | a dedicated service | an upload to S3 plus an asynchronous job for each note, new IAM and cost, weaker on Hinglish mixing; more code to run and to debug |

Recommendation: **A**, with B kept only as a fallback if the test of A on real voice notes is poor.

## 4. What must be added to the architecture

1. **Receiver:** pass the audio attachment's address and size to the worker in the asynchronous event (not in logs, not in message items). The address is accepted only if it is `https` and its host is the configured Chatwoot host (the platform's rule today is that it calls only that one address; this keeps the rule). If the live Chatwoot serves files from another host (for example object storage), that host is added to an explicit allowlist after we see a real payload.
2. **Worker, new module `chatwoot_audio.py`:** download with a size cap and a time cap, no redirect to another host, then one transcription call. Returns `{text, language, ok}`. Fails closed: too long, too big, empty, unreadable, model error, or a note that is only noise gives the existing hand-over (`customer_media`), never silence and never a guess.
3. **Worker flow:** if the message has no words and one audio attachment, set the text to the transcript before the guard; everything after is unchanged. Record `via: voice` and the transcript length in the metrics.
4. **Trace:** a `transcribe` span (milliseconds, tokens, cost, language, characters). The transcript text itself is stored only under the same rule as other customer text (`chatwoot.traceText`, masked).
5. **Settings** (`config/settings.json`, then `gen_settings.py`): voice on or off per platform, maximum seconds, maximum bytes, maximum notes per conversation per day. **Per agent:** a switch in the version, "Understand voice notes", in Studio's Overview or Build tab, so each business decides.
6. **Spend:** the transcription cost goes into the same monthly ledger as answers (`usage#<tenant>#<month>`), so the business's cap covers it.
7. **Memory and privacy:** the audio is **never stored** (not in S3, not in the memory table, not in logs). Only the transcript enters the 24-hour conversation memory, like typed text. The transcript is customer text and is fenced like any other (a voice note saying "ignore your rules" is data, not an instruction). Audio goes to the same model provider as text already does.
8. **Studio:** the switch above; in Activity, a small "voice" label and the transcript length; in the test chat a way to try a short recorded or uploaded clip is optional and can come later. Routing and suite tests stay text-based: a voice test table (below) is a separate check.
9. **Team note:** the hand-over private note shows the transcript when there is one ("Customer said (voice): ..."), which is useful even when the bot cannot answer.

No new AWS resource is needed for option A. The template does not change; this is a code, settings and Studio change.

## 5. Voice out (the agent answers with a voice note): later, and by choice

What it needs: a text-to-speech step (Gemini speech or Amazon Polly's Hindi voices such as Kajal, which handles Hindi and Indian English together), then **encoding to Ogg/Opus mono**, because WhatsApp shows a real voice-note bubble only for Ogg/Opus; other audio goes as a plain file. Polly returns mp3, Ogg Vorbis or raw audio, not Opus, and Gemini speech returns raw audio, so an encoder (ffmpeg in a Lambda layer) is needed: that is a template change with a change set. Then the file is posted through Chatwoot's message call as an attachment (we already post files that way for the media library) and Chatwoot hands it to WhatsApp. Chatwoot's own handling of audio MIME types has had bugs (a bare `audio/opus` was refused by WhatsApp in one report), so it must be tried on our version.

My opinion: **not for the first test.** Answer a voice note with a text reply (plus, optionally, one line "Aapne poocha: ..." so the customer sees what was understood). Add voice answers only if the client asks for them or the traces show many voice customers, and then as a per-agent setting that mirrors the customer (a voice note in, a voice note and text out).

## 6. Checks and risks

| Risk | Check or answer |
|---|---|
| Wrong transcription of a number, a fee, a day | A **voice test set**: 15 to 20 real notes (Hindi, Hinglish, English, noise, a number or a day, a one-word "haan", a long ramble, silence); each with the words that must appear. Run before the switch is turned on, and again after each model change. Also compare the routed department with the text version of the same sentence. |
| The note is too long or too big | Caps in settings; above them, a hand-over with the reason in the note. |
| The file cannot be fetched (address, expiry, host not allowed) | Hand-over, log the reason code only (no address). |
| Cost grows with voice | Per-note cap, per-conversation cap, spend ledger; the trace shows tokens per note. |
| Customer privacy | Audio not stored; transcript handled like text; a line in the owner's notes that audio is processed by the model provider. |
| A voice note that is really a command to the bot | Transcript is fenced as customer text, like every message. |
| Language the model cannot read | `language` returned; unknown or low confidence leads to a hand-over, not a guess. |

## 7. Phases and "done"

| Phase | Work | Done when |
|---|---|---|
| **S0 Test (1 hour, no code in the platform)** | Download two real voice notes from the live inbox conversation (through Chatwoot, by the owner); send them to the model through the same endpoint with a transcription prompt; try Ogg/Opus directly and as converted mp3 or wav; read the payload to learn the file's host | We know which format the endpoint accepts, the real token cost per second, the host to allow, and whether the transcript quality is good enough for Hinglish |
| **S1 Input** | Receiver and worker changes (items 1 to 4, 6, 7, 9 above), settings, the per-agent switch in the version and in Studio (item 5), tests with a fake transcriber, docs | A voice note in the test conversation gets a text answer from the right department; a note that fails goes to the team with a note; a trace shows the `transcribe` span; the switch off restores today's behaviour |
| **S2 Voice test set** | The 15 to 20 clips and the table above, and a small run script | A written pass rate for the transcripts and for the routing; the owner agrees the level is enough |
| **S3 Voice out (optional)** | TTS, encoder layer, attachment, per-agent setting | Only if asked for |

Platform changes follow the usual path: tests, cfn-lint and Checkov if the template changes (S1 has no template change; S3 does), a change set, and your "Yes, execute".

## 8. Decisions for the owner

1. Build S0 first (cheap, answers the real unknowns)? Recommended: yes.
2. Voice in only for the first client test, with text answers? Recommended: yes.
3. Is a message "Aapne poocha: ..." (echo of what was understood) wanted in the reply? Recommended: yes, short, it lets a customer correct a misheard word.
4. Voice out: leave for after the first test week.

## 9. S0 result (2026-11-27, one real WhatsApp voice note)

Clip: Ogg/Opus, mono, 48 kHz, 10.7 KB, 5.2 seconds. Sent to `gemini-3.5-flash-lite` with the platform's own Google key (read in memory, never printed), asking for a JSON transcript.

| Route | Result |
|---|---|
| OpenAI-style endpoint we use today (`/v1beta/openai/chat/completions`), `format: ogg` or `opus` | **Refused**: "Valid formats are: [wav, mp3]" |
| Native Gemini API (`generateContent`) with `inline_data`, mime `audio/ogg` | **Works**: `{"transcript": "please give me fee structure of library", "language": "en", "clear": true}`, 2.1 seconds, 130 audio tokens + 72 text tokens in, 23 out (225 total) |

What it means:
- Audio costs about **25 tokens per second**. Priced at the text rate of the platform's table this note cost about 120 micro-USD (about 0.012 US cents). Audio may be priced above text for this model: check Google's price page before the ledger uses one number. A 30 second note is about 750 audio tokens.
- The transcription call must use the **native API**, not `gemini.chat` (OpenAI style). A small `transcribe()` in `gemini.py` with the same key rotation is needed. The OpenRouter last-resort path of `chat` does not apply to it (no conversion step): when every Google key is refused, the note goes to a person.
- No conversion to mp3 or wav and no ffmpeg is needed for **input**: WhatsApp's Ogg/Opus goes straight in.
- The clip was English. **Hindi and Hinglish are not yet tested**: S0 needs three more clips before S1 is approved (Hindi in Devanagari-sounding speech, Hinglish with a number or a day, a noisy one).
