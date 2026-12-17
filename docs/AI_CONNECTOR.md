# Class AI connector: how it works, how to run it, how it is secured

> **Companion document.** The source of truth for this release is [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md); if the two disagree, the specification wins. This document goes deeper on the class AI connector: flows, data map, threat model and runbook.

An optional feature. The teacher can give a student's **backend** an AI key that is capped, revocable and metered by OpenRouter, so students need no key of their own and none can overspend. Companion to [TEACHER_SETUP.md](TEACHER_SETUP.md), [API_REFERENCE.md](API_REFERENCE.md) and [../student/BACKEND.md](../student/BACKEND.md).

Diagrams use [Mermaid](https://mermaid.js.org/) (GitHub draws them; each is followed by the same steps in words).

## 1. At a glance

| | |
|---|---|
| What | Per student: a capped OpenRouter key, written into the student's function as `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `AI_MODEL` |
| Who controls it | The teacher: on/off, dollar cap, period (day, month, total), model. Off by default for every student |
| Who enforces the cap | **OpenRouter** (not our code), so it holds even if the student's code misbehaves |
| Default model | `anthropic/claude-haiku-5.5` (template parameter `AiDefaultModel`) |
| Default cap | $0.25 per month, about 700 ordinary answers (`AiDefaultLimitUsd`) |
| What the platform holds | One **management key** in AWS Secrets Manager (it can create and disable keys but cannot make model calls) |
| What a student can ever reach | Only their own capped key. Never the management key |
| Code | `lambda/ai.py` (rules), `lambda/openrouter.py` (provider client), small hooks in `backends.py` and `portal.py` |

## 2. Who does what

| Actor | Does | Cannot |
|---|---|---|
| Teacher (portal login) | Switch AI on/off, edit cap, period and model, see usage | See any key (no API returns one) |
| Student (token) | Read the three variables in their function, see their own meter | Change the three variables while AI is on, raise their cap, call the teacher API |
| Platform (Deploy and Sweeper functions) | Create, change, disable keys; write the student's function settings | Make model calls with the management key |
| Student's function | Call the AI with the student's key | Spend more than the cap; use the management key |
| OpenRouter | Meter usage, enforce the cap, refuse disabled keys | |

## 3. Architecture

<!-- diagram:21ff6ba8 -->
![Diagram: 3. Architecture](diagrams/ai-connector/01-3-architecture.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart LR
  T[Teacher page] -->|POST /api/admin/tokens/id/ai| P[Portal API<br/>Deploy function]
  S[Student page] -->|GET /api/student/ai| P
  P -->|read management key| SM[(Secrets Manager<br/>openrouter)]
  P -->|create / limit / disable key| OR[OpenRouter<br/>key management]
  P -->|ai block: hash, key, limit, usage| DDB[(DynamoDB<br/>token item)]
  P -->|env vars + timeout| FN[Student function<br/>sd-slug]
  V[Visitor] --> CF[CloudFront] --> GW[Gateway function] --> FN
  FN -->|student key| OR2[OpenRouter<br/>chat completions]
  SW[Daily sweeper] -->|disable keys of inactive students| OR
  SW --> DDB
```

</details>
<!-- /diagram -->

In words: the teacher page calls the portal API, which talks to OpenRouter using the management key and stores the student's key on the token record and in the student's function. A visitor's request goes CloudFront, gateway, student function; the function calls OpenRouter **directly** with the student's key (the platform never sees the prompts or answers). The daily sweeper keeps keys in step with token status.

## 4. Workflows

### 4.1 One-time setup (you)

<!-- diagram:98575f47 -->
![Diagram: 4.1 One-time setup (you)](diagrams/ai-connector/02-4-1-one-time-setup-you.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart TD
  A[Create an OpenRouter management key] --> B[Store it in Secrets Manager<br/>secret openrouter, key OPENROUTER_MANAGEMENT_KEY]
  B --> C[samconfig.toml: AiEnabled=true]
  C --> D[Safe deploy: changeset, read every row, execute]
  D --> E[node admin.mjs portal-publish]
  E --> F[python tests/live_smoke.py<br/>creates and deletes one temporary key]
  F --> G[Teacher: AI on for a student with Backend on]
```

</details>
<!-- /diagram -->

Full steps: [TEACHER_SETUP.md](TEACHER_SETUP.md), section 6 (saving your AI keys). Never paste the management key into chat, files or the repository (a test fails if a key-like string is committed).

### 4.2 Teacher switches AI on for a student

<!-- diagram:9b93f52c -->
![Diagram: 4.2 Teacher switches AI on for a student](diagrams/ai-connector/03-4-2-teacher-switches-ai-on-for-a-student.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant T as Teacher page
  participant P as Portal API
  participant O as OpenRouter
  participant D as DynamoDB
  participant L as Student function
  T->>P: POST /ai {enabled: true} (teacher session)
  P->>P: validate input (cap 0.01 to 20, period, model)
  P->>O: create key "student:slug" with limit and reset
  O-->>P: key + hash (key shown once)
  P->>D: save hash, key, limit (whole micro-dollars)
  P->>O: set disabled if the token is not active
  P->>D: save enabled and settings
  P->>L: set 3 variables + 27 s timeout (if the function exists)
  P-->>T: view (no key) with limit, usage, model
```

</details>
<!-- /diagram -->

Steps in words: validate, create the key (or reuse the student's existing one), store it **before** touching anything else, set the key's disabled state to match the token status, save the settings, then update the function. If the function is mid-update the answer is HTTP 409; repeating the same request finishes the job and **never** creates a second key. If the student has no function yet, the first deploy creates it already carrying the variables.

### 4.3 A student's request uses the AI

<!-- diagram:58504fb4 -->
![Diagram: 4.3 A student's request uses the AI](diagrams/ai-connector/04-4-3-a-student-s-request-uses-the-ai.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
sequenceDiagram
  participant V as Visitor
  participant G as Gateway
  participant F as Student function
  participant O as OpenRouter
  V->>G: GET /api/ask
  G->>G: checks (token active, backend on, run allowance, in-flight slot)
  G->>F: invoke (up to 27 s while AI is on)
  F->>O: POST chat/completions with the student key
  alt cap not reached and key enabled
    O-->>F: 200 answer (usage counted, a little late)
    F-->>V: the answer
  else cap used up
    O-->>F: 403 Key limit exceeded
    F-->>V: the student's own error handling
  else key disabled (AI off, revoked, expired)
    O-->>F: 401
    F-->>V: the student's own error handling
  end
```

</details>
<!-- /diagram -->

Two separate meters apply: each request to the function counts as one **run** against the Backend allowance (gateway), and each AI call spends **dollars** against the AI cap (OpenRouter). The timeout chain must stay ordered: student function 27 s, gateway 29 s, HTTP API 30 s (a template test pins it).

### 4.4 Lifecycle: when the key works

The key works only while **AI is on AND the token is active**.

<!-- diagram:cf179cae -->
![Diagram: 4.4 Lifecycle: when the key works](diagrams/ai-connector/05-4-4-lifecycle-when-the-key-works.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
stateDiagram-v2
  [*] --> NoKey
  NoKey --> Active: teacher AI on, token active
  NoKey --> Disabled: teacher AI on, token not active
  Active --> Disabled: AI off, revoke, offline, or expiry
  Disabled --> Active: AI on again, extend or approve, token active
```

</details>
<!-- /diagram -->

| Event | Effect on the key | When |
|---|---|---|
| Teacher AI on | created (first time) or re-enabled | immediately |
| Teacher AI off | **disabled first**, then variables removed and timeout back to the backend's 27 s | immediately |
| Revoke, take offline | disabled | immediately |
| Token expires by itself | disabled | by the daily sweeper (03:00 UTC), at most about a day later; the gateway already stops serving the student at expiry |
| Extend, approve a regeneration | enabled again (if AI is on) | immediately |
| Provider outage during revoke or extend | the teacher's action still succeeds; the key state is retried | next sweep |
| Student removes their backend | key and settings kept; the next deploy gets the variables again | n/a |

### 4.5 Usage numbers

The student page asks `GET /api/student/ai` about once a minute; the server reads the key's usage from OpenRouter and caches it for 20 seconds. The teacher's row shows the last cached numbers; the **AI cap...** or switch actions refresh them. OpenRouter counts usage **late** (seconds to about half a minute in testing), so the meters lag and a cap can be overshot slightly.

## 5. Where each secret lives

| Item | Stored in | Readable by | Appears in an API response? |
|---|---|---|---|
| Management key | Secrets Manager secret `openrouter` | Deploy and Sweeper functions only (one named-secret IAM statement, pinned by a test) | Never |
| Student's key | the token item (`ai.key`) in DynamoDB, and the student's function environment | the platform roles that can read the table (Deploy, Gateway, Sweeper) and anyone with admin access to the account; the student's own code | **Never** (a test scans every response, including the teacher's list) |
| Cap, period, model | the token item (`ai`), cap as whole micro-dollars | same | Yes (not secret) |
| Usage | OpenRouter; cached copy on the token item | same | Yes |
| Prompts and answers | OpenRouter and the student's own logs; **never** the platform | | No |

## 6. Security model

### 6.1 Principles

1. **The platform's key never leaves the platform.** Students only ever receive a key that OpenRouter itself caps.
2. **The provider enforces the limit**, not our code, so a bug or a hostile student function cannot lift it.
3. **Safe order of operations.** Switching off disables the key before anything else; switching on stores the key before updating the function. A failure in between is retried with the same key.
4. **A provider problem never blocks the teacher** (revoke and extend always succeed; the sweeper retries).
5. **Least privilege.** One secret, one statement, only two functions; the student sandbox role can write logs and nothing else.

### 6.2 Threats and what stops them

| Threat | What stops it | Proven by |
|---|---|---|
| A student reads the platform's key | It is never given to a function; only Deploy and Sweeper can read the secret | `test_template_ai.py` (scope), `test_ai.py` (no key in any response) |
| A student overspends | OpenRouter's per-key cap; in the live test the provider refused the call with 403 once the cap was used | `live_smoke.py` section H |
| A student keeps using AI after being switched off, revoked or expired | The key is disabled (live: disabled key answers 401); the sweeper catches silent expiry | `test_ai.py` (revoke, offline, expiry, extend), live smoke |
| A student leaks their own key | It is capped and revocable; leaking it exposes at most the remaining cap | design; cap default $0.25 |
| A student overwrites the AI variables to bypass limits | The three names are reserved while AI is on (HTTP 400) | `test_ai.py` |
| The teacher API is called by a student | Student and teacher sessions use different signing keys | existing portal tests |
| Invalid or hostile input (negative or huge caps, odd model ids) | Strict validation before OpenRouter is called | `test_ai.py` (invalid input) |
| Key or secret committed to git | A test fails on any `sk-or-v1-` string in the repo; keys live in Secrets Manager | `test_template_ai.py` |
| Error text leaks a secret | Errors are built only from OpenRouter's own message; tested with a wrong management key | `test_ai.py` (provider failures) |
| DynamoDB rejects data | Money is whole micro-dollars; the tests use a store that fails on any float | `test_ai.py` (StrictStore) |
| A retry creates a second key (a hidden cost) | Idempotent: one key per student, reused | `test_ai.py` (409 retry) |
| The long wait breaks the chain | Timeouts ordered 27 s, 29 s, 30 s | `test_template_ai.py` |

### 6.3 Who can do what (IAM)

| Role | Table | Management key | Lambda functions |
|---|---|---|---|
| Deploy function (portal API) | read and write | yes | manage only `sd-*` |
| Sweeper | update, delete, scan | yes | no |
| Gateway | read, write | **no** | invoke `sd-*` only |
| Student sandbox role | none | **no** | none (logs only) |

### 6.4 Residual risks (honest list)

- **A student can use their own key from anywhere** until it is disabled or capped out. The cap is the bound. Keep the default small.
- **Student keys sit in DynamoDB and function settings in plain form** (AWS encrypts both at rest). The Deploy, Gateway and Sweeper roles and any account administrator can read them. They are low value (capped, revocable), unlike the management key.
- **Not a model allow-list.** A student's key can call any OpenRouter model. The cap limits the damage; a hard list would need a proxy (three concurrent Lambdas per call).
- **Prompts go to the AI provider.** Students are told not to send private data. The platform never stores prompts, but a student's own function may log them.
- **Usage lags**, so a burst can overshoot a cap by a few calls.
- **No "rotate this student's key" button yet.** If a key must be replaced, delete it in OpenRouter and clear that student's `ai` block (see 7.3).

## 7. Operations

### 7.1 Everyday

- Switch on or off from the teacher page. Check the row line: `AI: on · model · $used of $cap per month`.
- Watch the OpenRouter credit balance: it is the real class-wide ceiling. A student cap can exceed what is left.

### 7.2 Rotate the management key

Create a new management key, update the secret `openrouter` (functions re-read it within 5 minutes), then delete the old key at OpenRouter. Student keys are unaffected.

### 7.3 Emergencies

| Situation | Do this |
|---|---|
| One student is spending too fast | Teacher page: **AI: off** (disables the key at once), or lower **AI cap...** |
| Everything must stop now | OpenRouter dashboard: disable or delete the keys named `student:*` (setting `AiEnabled=false` only stops the platform managing keys; existing keys stay valid) |
| A student's key leaked | Disable it at OpenRouter (or switch AI off), then give them a new one: delete the key at OpenRouter, remove that student's `ai` attribute (`aws dynamodb update-item --table-name <TokensTable> --key '{"pk":{"S":"tok#<token id>"}}' --update-expression "REMOVE ai"`; the table name is the stack output `TokensTableName`), then switch AI on: a new key is created and written into the function |
| Management key leaked | Delete it at OpenRouter at once (it cannot make model calls, but can create keys), create a new one, update the secret |
| Provider outage | Students get errors from OpenRouter; the teacher can still revoke and extend; the sweeper retries key changes |

### 7.4 Read the signals

- The Deploy function log shows `could not disable the AI key of <slug>: <provider message>` when a disable failed (the sweeper retries).
- The sweeper result lists `ai_keys_changed` when it changed a key.
- The OpenRouter dashboard shows each key (`student:<slug>`), its limit and its usage.

## 8. Testing

| Where | What |
|---|---|
| `tests/test_ai.py` (15 scenarios) | on/off, cap, period, model, env injection, reserved names, usage cache, lifecycle, provider failures, 409 retry, nothing exposed, strict-store floats |
| `tests/test_template_ai.py` | AI off by default, one named secret and only two functions may read it, timeouts, no key committed |
| `tests/live_smoke.py` section H | real OpenRouter and production: capped key, function answers, usage read through the production portal (proves IAM and the secret), 403 at the cap, off disables, on re-enables, the temporary key is deleted |
| Mutation checks | 12 deliberate breaks of the safety behaviours, all caught |

Manual 5-minute check: teacher **AI: on** for a student with Backend on; the student's Backend card shows **Class AI**; deploy the example function and call it; the meter moves within about a minute; **AI: off** and call again: the call fails with 401.

## 9. Limits and known gaps

- Dollar cap only, no model lock, no streaming (longest wait 27 s).
- Free `:free` models are shared with all of OpenRouter and failed with 429 in every test, so the paid model is the default.
- Usage is counted late by the provider.
- Per-student key rotation is manual (7.3).
- The teacher list shows cached usage; there is no class-wide spend overview yet.

## 10. FAQ

**Does the student need an account anywhere?** No. The teacher switches it on; the variables appear in their function.

**Can a student use their own key instead?** Yes: ask the teacher to switch AI off, then set their own `OPENAI_API_KEY` as before.

**What happens at the cap?** Calls get HTTP 403 "Key limit exceeded". Nothing else breaks; the student's code should show a friendly message.

**What does it cost?** About $0.00035 for a typical Haiku 5.5 answer (1,000 tokens in, 500 out); prices change, check OpenRouter.

**Who sees the prompts?** The AI provider and the student's own logs. Not the platform.

## 11. Where the code is

| File | Role |
|---|---|
| `lambda/ai.py` | rules: validation, key lifecycle, function environment, usage, sweeper |
| `lambda/openrouter.py` | the provider client and the management-key reader |
| `lambda/backends.py` | injects the variables and timeout when a function is created; reserves the names |
| `lambda/portal.py` | the `ai` block in the token view, the two routes, lifecycle hooks, the sweeper call |
| `web/teacher.js`, `web/backend.js`, `web/common.js` | teacher controls, student card and meter, dollar formatting |
| `template.yaml` | parameters `AiEnabled`, `AiSecretName`, `AiDefaultModel`, `AiDefaultLimitUsd`; the one secret statement; timeouts |

## 12. Gemini as a second provider (optional)

The teacher can give a student **Google Gemini** instead of OpenRouter, per student, from the same **AI allowance** dialog (field "AI service": OpenRouter or `gemini-3.5-flash-lite`, the one Gemini model). For a student who never had AI, **Gemini is the default** when the server offers it; students already on OpenRouter stay there. It is off unless the stack is deployed with `AiGeminiEnabled=true`.

**Why a proxy.** OpenRouter can mint a capped key per student; Google cannot. So the platform's Google key is never given to a student. Instead:

```
student function --Bearer ga_<slug>.<secret>--> AI proxy API --> ai_proxy.py --Google key from Secrets Manager--> Gemini
```

| | |
|---|---|
| What the student's function gets | The same three variables as before: `OPENAI_API_KEY` (a private `ga_` key, useless anywhere else), `OPENAI_BASE_URL` (the proxy address plus `/v1`), `AI_MODEL`. Student code does not change |
| What the proxy checks on every call | Key (constant time), token active, teacher switch on, provider is Gemini, cap not yet reached. Then it forces the teacher's model, drops unknown request fields, caps output at 8,192 tokens (2,048 if the student gave none) and refuses `stream` and `n > 1` |
| The cap | Counted by the platform in an atomic counter per student and period (`aiu#<slug>#<period>`). The cost of an answer is added **after** the call, so the last answer can overshoot the cap by one answer; the output cap bounds that |
| Cost of an answer | `prompt * price_in + output * price_out` micro-dollars (one micro-dollar per token equals one dollar per million tokens). Gemini bills hidden "thinking" tokens as output; they are in `total_tokens` but not in `completion_tokens`, so output = total - prompt |
| Prices | Built into `lambda/gemini.py` (flash-lite 0.30 input / 2.50 output USD per million tokens). Override or add models with the `AI_GEMINI_PRICES` environment variable, for example `{"gemini-3.5-flash-lite": [0.3, 2.5]}` |
| The Google key | Field `GOOGLE_API_KEY` in the same Secrets Manager secret as the OpenRouter keys (`AiSecretName`). Only `AiProxyFunction` may read it besides the existing readers; never a student function |
| Switching provider | Moving a student to Gemini disables their OpenRouter key (and keeps it disabled in the daily sweep); moving back re-enables it. The model resets to the new provider's default. Their `ga_` key is kept, so switching on again restores it |
| Errors a student sees | OpenAI-shaped: 401 `invalid_api_key`, 403 `token_inactive` / `not_enabled`, 429 `insufficient_quota` (allowance used), 400 `stream_not_supported`, 502 `provider_error` (carries no key) |

**Turning it on (owner):** the `openrouter` secret already needs `GOOGLE_API_KEY` in it, then deploy with `AiEnabled=true BackendEnabled=true AiGeminiEnabled=true` (review the change set: it adds `AiProxyApi`, `AiProxyFunction` and gives the portal function `AI_PROXY_URL`), then `node admin.mjs portal-publish`.

**Tests:** `tests/test_ai_gemini.py` (switch, proxy, caps, cost, lifecycle, provider moves, no key in any response) and `tests/test_template_gemini.py` (off by default, one secret, narrow rights, own throttled API).

## 13. Which model answers the Chatwoot bot: key failover (built) and Bedrock (built, switched off)

Sections 1 to 12 are about **students**. This section is about the **Chatwoot adapter** (the customers' WhatsApp bot): it does not use a student's key. Its worker calls the model itself, through `lambda/gemini.py`, with keys from the platform secret. The same `gemini.chat` also serves the suite runs and the AI proxy, so a change there reaches all of them.

### 13.1 Words used here

| Word | Meaning |
|---|---|
| **429** | Google says "too many requests". It is about speed or quota, not about a wrong request. The same call usually works a moment later or on another key |
| **Quota** | How much a key may ask per minute and per day. Google counts it **per Google Cloud project, not per key**. Two keys from one project share one quota |
| **Round robin** | Keys take turns: call 1 uses key A, call 2 key B, call 3 key C, call 4 key A again. The load spreads, so one key is not always the busy one |
| **Failover** | When a key is refused, the *same* call is sent at once to the next key. The customer never sees the first refusal |
| **Provider** | The company that runs the model: Google (Gemini), OpenRouter (a reseller of many models), and, planned, Amazon Bedrock |
| **`via`** | The *name* of the key that finally answered (for example `GOOGLE_API_KEY_SASHI`). Never the value |

### 13.2 What is built: several Google keys, then OpenRouter

The secret `openrouter` (Secrets Manager, name from `AiSecretName`) is one JSON object. The adapter reads these fields:

| Field in the secret | Role |
|---|---|
| `GOOGLE_API_KEY` | The main Google key. Always first in the list |
| `GOOGLE_API_KEY_<ANYTHING>` | More Google keys. Any field whose name starts `GOOGLE_API_KEY_` joins the list, in alphabetical order. Today: `_ANIVESH`, `_SASHI`. Adding a key is only adding a field; no deploy. An empty value is ignored. Other names are ignored |
| `OPENROUTER_API_KEY` | The last way out. Used only when every Google key was refused. The same model is asked as `google/<model>` |

How one call goes:

```
call 1  -> key A (turn)   200  -> answer
call 2  -> key B (turn)   429  -> key C  200 -> answer          (failover, customer sees nothing)
call 3  -> key C (turn)   429 -> key A 429 -> key B 429 -> OpenRouter -> answer
                                                       all refused, no OpenRouter field -> error
```

- **Which statuses move the call on:** 401, 403, 429, 502, 503 and "could not reach Google". They mean "this key or this moment", not "this request is wrong".
- **Which do not:** 400 (a bad request). Another key would give the same answer, so it stops there.
- **Still failing after all of that:** the runtime waits `chatwoot.llmRetryPauseSeconds` (3 s) and tries the whole chain once more. Only then is the customer handed to a person (`llm_error`).
- **Turns are per container.** Each running copy of the Lambda keeps its own counter. That is fine: the aim is only to spread the load, not an exact count.
- **Nothing secret is shown.** The error text has the key values removed; the trace and the metrics hold names only; the suite and the dry run show `via`, `error` (the error class) and `http_status`.
- **Not covered:** book search embeddings (`embeddings.py`) still use the main key only.

**What to know before relying on it**

1. **Same project, same quota.** If the three Google keys were made in one Google Cloud project, a 429 on one is a 429 on all, and failover gains little. It helps when the keys belong to different projects. Check in Google AI Studio which project each key is in.
2. **Whose money.** Each key bills the account that owns it. The owner of `GOOGLE_API_KEY_SASHI` should know that the class bot spends their quota and money. The 10 dollar monthly cap per business counts what the platform records; it does not stop a key's own bill.
3. **Google's rules.** Making many projects just to multiply a free quota may break Google's terms. A paid tier on one project is the safer long-term fix; failover stays a good safety net.
4. **OpenRouter model name.** The fallback asks for `google/gemini-3.5-flash-lite`. That the name exists at OpenRouter is not yet checked; it matters only when every Google key fails at the same time.
5. **Suite runs share this load.** A suite run asks the model for 31 cases (a case may have up to 3 messages) within about a minute and a half, so it is the first thing to hit a 429. `chatwoot.suiteParallel` (3) sets how many cases run together.

**How to see it working:** `python tools/chatwoot_ctl.py ... suite-run <agent> --tenant <tenant> --wait` prints each case; a failed case shows `error` and `http_status`. A dry run shows `via`. Tests: `tests/test_ai_gemini.py` (section 8c: round robin, failover, OpenRouter last, no key in a message) and `tests/test_chatwoot_runtime.py` (one retry on 429/503, none on 400).

### 13.3 Amazon Bedrock as another provider (built, switched off)

Full plan: [notes/BEDROCK-HAIKU-PLAN.md](notes/BEDROCK-HAIKU-PLAN.md). The code is built (`lambda/bedrock.py`), but the stack parameter `AiBedrockEnabled` (setting `ai.bedrockEnabled`) is `false` by default until the account has Bedrock model access. While it is off nothing calls Bedrock: the teacher's dialog does not offer it, a student set to it is answered by Gemini with the same private key, and the Chatwoot bot's chain is the Google keys, then OpenRouter. The notes below are from the plan.

- **Idea.** Bedrock is Amazon's own model service (it runs Claude Haiku 5.5 and others). The platform already lives in one AWS account, so a Lambda calls Bedrock with **its IAM role: there is no key to paste and none to leak**. A new AWS account only needs Bedrock access switched on for the models used.
- **Why add it.** (a) A choice in the teacher portal, next to OpenRouter and Gemini, per student and for the Chatwoot bot. (b) A real comparison of quality: switch the provider, run the standard suite, compare passes, flaky cases, Hindi answers, speed and cost. (c) One more place to fail over to, outside Google's quotas.
- **How it would fit.** A new `lambda/bedrock.py` turns the OpenAI-shaped request into a Bedrock `Converse` call and the answer back, and maps Bedrock's errors to the same statuses (throttled = 429, busy = 503, denied = 403), so the failover rules above work unchanged. One setting (`ai.chatwootProvider`) would say which provider the bot asks first; changing it needs no deploy. The permission `bedrock:InvokeModel` would go only to the functions that call a model, never to a student role.
- **Checked so far (account, us-east-1):** the Haiku 5.5 model and its `us.` and `global.` inference profiles are active. **Not yet checked:** a real call, the account's quota, the price.
- **Cost and quota warnings.** Haiku is normally several times dearer than Gemini Flash-Lite (0.30 input / 2.50 output dollars per million tokens), so caps and prices must be set from the real price page. A new model often starts with a low per-minute quota, which the suite would show as 429; Service Quotas can raise it. The `us.` profile keeps traffic in US regions.
- **Open questions for the owner:** one platform-wide provider setting for the bot or one per business (recommended: platform-wide), and which Bedrock models to offer (recommended: Haiku 5.5 as the default, Sonnet 5.5 as the second).

### 13.4 How the two fit together

| | Google keys + failover | Bedrock |
|---|---|---|
| State | Built, deployed | Built, switched off (`AiBedrockEnabled`) |
| Secret to keep | Yes, fields in the `openrouter` secret | None (IAM role) |
| Rate limit | Per Google project | Per AWS account and model (raise in Service Quotas) |
| Cost | Cheapest (Flash-Lite) | Higher; must be measured |
| Best use | Normal answers | Quality comparison, a second route that does not depend on Google |
| Decided by | The order in the secret | A setting in the portal (planned) |

The order the bot would try, once both exist: the chosen provider first, then the others that are available. The suite is the judge: after any provider or model change, run it before and after, and read the failed cases.

## 14. The AI router (built, switched off: `AiRouterEnabled`)

One shared way to ask a model, `lambda/ai_router.py`, used by the student Gemini proxy (`ai_proxy.py`) and the site chat worker (`chatwoot_runtime.llm_gemini`) when the stack parameter `AiRouterEnabled` (setting `ai.routerEnabled`) is `true`. While it is `false` both keep their own code, unchanged.

**The list.** A call tries routes in order. A route is a provider and a model: `gemini:gemini-3.5-flash-lite`, `openrouter:google/gemini-3.5-flash-lite`, `openrouter:anthropic/claude-haiku-5.5`. The site's own choice (a student's provider and model, or an agent version's) is Priority 1, then the platform's list without a repeat. Until a teacher saves a list, the built-in one is used: Gemini direct with every Google key in turns, OpenRouter with the same Gemini model, then OpenRouter with `ai.defaultModel`. Bedrock is left out while `AiBedrockEnabled` is off.

**The central list (`lambda/ai_routes.py`).** One item in the tokens table, `aicfg#platform`, holds a `default` list and an optional `images` list (photo captions; it falls back to `default`). Each list has 1 to `ai.maxRoutes` (6) routes. A route is `{"provider": "gemini" | "openrouter", "model", "wait"?, "keys"?, "price"?}`: `wait` is seconds (3 to 28), `keys` names the Google keys a Gemini route may use (`GOOGLE_API_KEY`, `GOOGLE_API_KEY_B`, ...; names only, never a key), `price` is `[input, output]` USD per million tokens when the route should not use Gemini's table or OpenRouter's own figure.
- Every function keeps what it read for `ai.routesCacheSeconds` (60), so a save reaches every answer within a minute.
- A save carries the version it was made from; a save from an older version is refused with 409. The last 20 saves stay on the item.
- An item that cannot be read (a function without the permission) or does not pass the checks is ignored: the built-in list answers.
- Teacher API: `GET /api/admin/ai-routes`, `PUT /api/admin/ai-routes` with `{version, lists}` or `{version, reset: true}`, `POST /api/admin/ai-routes/test` with `{route}` (one tiny question to that route only, no fallback; costs a fraction of a cent).
- Terminal: `node setup.mjs ai-routes list | set <file.json> | test <priority> | reset`. It calls the deploy function directly with your AWS credentials (the new stack output `DeployFunctionName`); a request through the public API cannot reach this call.

Example file for `set`:

```json
{"default": [
  {"provider": "gemini", "model": "gemini-3.5-flash-lite"},
  {"provider": "openrouter", "model": "google/gemini-3.5-flash-lite"},
  {"provider": "openrouter", "model": "anthropic/claude-haiku-5.5"}
]}
```

**One deadline.** The caller gives one time limit for the whole call (a student request: the proxy's limit minus 3 seconds; site chat: `chatwoot.llmTimeoutSeconds`). Each try waits at most `ai.routeWaitSeconds` (default 12) and never past the time left, keeping 1 second free for the caller. With less than 2 seconds left the call stops with 504.

**Four outcomes.**

| Answer | Outcome | What happens |
|---|---|---|
| 2xx with an answer | done | Returned. A safety block by the model is an answer too. |
| 408, 429, 500, 502, 503, 504, network error, empty answer | retry | The route's next key; after the last key, one pause (random, 0.5 s base, 4 s cap, or the provider's `Retry-After` when it is 4 s or less) and one more try with the first key; then the next route. |
| 401, 403 | next | The route's next key, then the next route. |
| 402, 404, a 429 that says the quota or credit is used up, a timeout | next | The next route at once. |
| 400 and anything else | stop | Raised at once. A request one model refuses is not sent to another. |

**The price.** A fallback answer is counted at the price of the route that answered: OpenRouter's own `usage.cost` when it sends one, else the route's price, else Gemini's table (also for `google/` models through OpenRouter). The student's cap is checked before the call, as before.

**No fallback (pin).** A student's AI setting `no_fallback` (`POST /api/admin/tokens/{id}/ai` with `{"no_fallback": true}`), or a site chat version's `no_fallback: true`, keeps only the site's own route, for answer-quality tests. The Studio's version editor lives in its own repository and does not show this field yet; a version saved through the admin API can carry it.

**What is recorded.** The answer's trace gets `attempts` (route, key name, status, outcome, milliseconds) and `fallback`. Only key names appear, never a key: a provider's message is cleaned of every secret value before it is shown or logged.

**Health (`lambda/ai_health.py`).** Every try is counted under the route's name, never a key:
- `aihealth#<route>#<minute>`: the route's failures in that minute (a temporary error, a refusal of the route, a timeout or a network error; a 400 is the request's fault and is not counted). Kept three minutes.
- A route with 5 failures or more in this minute and the last one, the newest under a minute old, is **red**: every call asks it last instead of first (a pinned call keeps its one route). After a minute with no new failure the next call tries it in its place again (the probe), and its answer decides. 1 to 4 failures: **amber**, which keeps its place. Functions re-read a route's health at most every 10 seconds.
- `aistat#<day>#<route>`: the day's (UTC) answers, failures and fallbacks (answers given after Priority 1 failed); `aistat#<day>#all` counts calls that no route could answer. Kept five weeks.
- A teacher's route test counts nothing.
- `GET /api/admin/ai-routes` and `node setup.mjs ai-routes list` show each route's state and today's counts.
- Each finished call prints one CloudWatch metric line (namespace `ClassPlatform/AI`): `FinalFailures` and `FallbackAnswers`. With an alert address and `AiRouterEnabled=true`, two alarms e-mail you: 3 or more final failures in 15 minutes, and 20 or more fallback answers in an hour.
- The site chat worker may read and add to `aihealth#*` and `aistat#*` (and read `aicfg#*`), nothing else in the tokens table. When the table cannot be reached, answers are unchanged and the view says "unknown".

**Student kits (kit 2.23.0).**
- **OpenRouter students.** With the router on, an OpenRouter student's function also gets `AI_FALLBACK_MODELS`: up to 3 other OpenRouter models of the central `default` list, in its order, without the student's own model. A pinned student (`no_fallback`) gets none. `class_ai` sends them with `AI_MODEL` as OpenRouter's own `models` list, so OpenRouter answers with the next model when the student's is down. A student who passes their own `model=` asks only that model.
- **Saving the list** re-applies every OpenRouter student's function. This is best effort: a busy function keeps the old list until its next AI change. The save's answer lists `students_updated`.
- **Through the platform's AI address** (keys `ga_...`), `class_ai` makes one try and no second one, because the proxy already retries and falls back. With an OpenRouter key it still tries twice.
- A 429 that says `insufficient_quota` is `cap_reached`, not `busy`.
- `class_agent` no longer retries a step itself.

**The AI routes screen (portal).** In the new portal, Settings > AI routes shows the list in priority order. Each route shows its health (healthy, some failures, failing and asked last, or unknown), today's answers, fallback answers and failures, and its price per million tokens. A fallback that costs more than 3 times Priority 1 shows a warning (a route whose price is not known shows "Price unknown" and no warning). Move a route up or down, remove it, add one (a Gemini model from the platform's list, or an OpenRouter model written `family/name`), then Save list. Save uses the version as a lock, like the terminal. Test asks one route a tiny question with no fallback. Back to the built-in list saves the built-in list as a new version. While `AiRouterEnabled` is `false` the screen says the list is saved but not used. An `images` list, when saved, is kept as it is (the terminal edits it). Home shows a banner while Priority 1 is red. The screen reads `enabled` and `price_table` (Gemini's prices) from `GET /api/admin/ai-routes`; no key or key value ever reaches it.

**What changes for site chat.** The 3 second second round (`chatwoot.llmRetryPauseSeconds`) is not used: the router's own pause and the next route replace it.
