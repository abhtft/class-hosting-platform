# The student kit: from a token to a deployed app

> **Companion document.** The source of truth for this release is [TECHNICAL_SPECIFICATION.md](TECHNICAL_SPECIFICATION.md); if the two disagree, the specification wins. This document goes deeper on the student kit: journey, enforcement layers, publishing and evaluation.

A generic starter project that a student opens in their AI editor (Antigravity, Cursor, VS Code with Copilot, Claude Code, Windsurf, ...). It makes the AI build **within the platform's architecture**, and every push deploys itself. The teacher hands out one thing: **a token**.

Companion to [AI_CONNECTOR.md](AI_CONNECTOR.md) and [../student/CICD.md](../student/CICD.md). Code: [`../starter/`](../starter/).

## 1. The student's journey

<!-- diagram:93a2ef86 -->
![Diagram: 1. The student's journey](diagrams/student-kit/01-1-the-student-s-journey.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart LR
  A[Teacher gives a token] --> B[Student signs in to the portal<br/>and gets the kit]
  B --> C[Opens the folder in an AI editor<br/>AGENTS.md is read automatically]
  C --> D[Tells the AI what to build]
  D --> E[npm run dev<br/>offline AI mock, nothing spent]
  E --> F[npm run check]
  F --> G[npm run deploy<br/>or ask the editor: publish my site]
  F --> H[git push]
  H --> J[GitHub Action: check, build, deploy]
  G --> I[Site, backend, class AI and storage are live]
  J --> I
  F -. problems .-> D
  J -. red run: paste the message to the AI .-> D
```

</details>
<!-- /diagram -->

In words: sign in, get the kit, open it in an AI editor, describe the app, try it locally, check, then publish by command, by asking the editor, or by pushing to GitHub. Two ways to publish, same result. **From the computer, no GitHub:** `npm run login` once (asks for the token (while pasting it shows `mds_` and one `*` per character, so the student can see it arrived), checks it with the portal, saves it in the git-ignored `.env.local`; it refuses to write if git would not ignore that file), then `npm run deploy` after each change. **From GitHub:** add the token as the repository secret `PORTAL_TOKEN` (the portal gives deep links); after that every push to `main` deploys. **Or ask the AI editor (MCP):** `tools/mcp.mjs` is a dependency-free MCP server with six tools, `init_project`, `check_project`, `deploy` (check first, refuses on errors, needs `confirm=true` which the assistant may only send after the student agrees), `status`, `logs` (what the published backend printed) and `update_kit`; it just runs the project's own `tools/check.mjs` and `portal-deploy.mjs`. VS Code reads the kit's `.vscode/mcp.json` (start the server from the Chat view in Agent mode); Antigravity takes the complete file that `npm run mcp-config` prints between two marker lines (an `mcpServers` entry with absolute paths; copy only that JSON, not the instructions around it, or use `npm run mcp-config -- --json`), pasted under *Manage MCP Servers > View raw config* and refreshed. The token is not in the editor settings: the server reads the `.env.local` that `npm run login` wrote. Not covered by automation: a real run inside each editor (the server is tested by a script that speaks the protocol). The AI-editor rules have a "Deploying" section: check, deploy, read the address back; if there is no token or it is not accepted, the student runs `npm run login` themselves (the assistant never runs it, reads `.env.local` or asks for the token).

### 1a. Which features does this student have?

The teacher switches the backend, class AI, class storage and a custom domain on **per student**, and can switch them off again, so the kit never assumes one is on. `node portal-deploy.mjs status` (and the editor's `status` tool) signs in with the project's token and prints a **"Features for you"** block, read live from the portal: a feature is on only when the platform offers it and the teacher enabled it. The rules for AI editors tell the assistant to call it before planning anything that uses a feature, and to build without a feature that is off (for example `localStorage` instead of class storage) and tell the student to ask the teacher. `npm run deploy` warns when the backend uses `class_ai` or `class_storage` while that feature is off, and when the **backend** itself is off it skips `backend/` with a warning and still publishes the website.

### 1b. One site per GitHub repo, made from a template

For sites kept on GitHub, the teacher keeps one **template repository** (`margdarshak-sites/class-student-template`): the clean kit at the latest released version, with **no token** and no site of its own, and GitHub's "Template repository" box ticked. Each real site is a copy made with **Use this template** (a private repo, no shared history). Only the copy gets the repository secret `PORTAL_TOKEN` (that one project's token), and then every push to `main` deploys.

- **No token, no publish, still green.** The kit's `deploy.yml` is a few lines that run `node tools/ci.mjs`: the check, the tests (a failure is a warning, not a stop), then the deploy. With no `PORTAL_TOKEN` it ends with a green "Not deployed" notice. So the template, and a fresh copy before its secret is added, show green runs. The same steps run on a laptop with `npm run ci`.
- **Kit updates in each copy.** A deploy never changes the kit; a copy keeps the kit it has until someone updates it. The kit's `.github/workflows/kit-update.yml` (a managed kit file) runs every Monday 09:00 IST and on demand: it takes the teacher's newest **released** kit (`node tools/platform.mjs update --force`) and opens one pull request "Update kit to X.Y.Z" with only kit files and the kit's change notes, using the run's own `GITHUB_TOKEN` (no secret). It needs *Settings > Actions > General > Workflow permissions > Allow GitHub Actions to create and approve pull requests*. A run's token may not change workflow files, so a changed `deploy.yml` or `kit-update.yml` is left out and named in the pull request (`npm run kit update -- --force` on a computer brings it). A copy whose `kit-update.yml` still calls `sync` keeps working: `sync` is now the same as `update --force`.
- **Choosing a version.** The Update kit workflow has a **version** box on "Run workflow" (a released version such as `2.21.0`, also an older one; empty = the newest). To keep a copy on one kit line, add the repository variable `KIT_PIN` (for example `2.21`: the Monday run then only offers 2.21.x). On a computer: `npm run kit update -- --to 2.21.0` or `-- --pin 2.21`. GitHub's "Use this template" copies only the template's current files and never tags, so to start a new site on an exact older version the teacher runs `node tools/new-site.mjs <name> --kit 2.21.0` (it makes the private repository from that released kit, with the token typed hidden into the `PORTAL_TOKEN` secret).
- **App code upgrades stay manual.** Kit parts that touch the app's own files (the 2.20 shell, `site.json`) are brought in per copy with `npm run kit update` and the matching add-on, in a pull request.
- **The template itself:** after each release is published to the portal, run `node tools/template-release.mjs` (it rebuilds the template from the released kit as a pull request, with the signing key pinned, so a copy trusts the class key from its first commit); after merging, `node tools/template-release.mjs --tag <version>` tags it `v<version>`.

## 2. What is in the kit

```
README.md  PROMPTS.md          quickstart (6 steps) and starter prompts
AGENTS.md                      the platform's rules for the AI (canonical)
INTERVIEW.md                   the short interview the AI runs before a new app: a few plain questions, then a one-page SPEC.md you approve
LOGO.md                        how the AI makes the app's own logo: a brief, two questions at most, three ideas, a contact sheet it looks at, then every icon
GEMINI.md  CLAUDE.md           copies / import for Gemini CLI + Antigravity and Claude Code
.claude/skills/class-platform  .cursor/rules/  .github/copilot-instructions.md  .windsurfrules   the same rules for other editors
frontend/                      working React + Vite + TypeScript site (includes HelpPage.tsx, FeedbackButton.tsx)
backend/app.py  feedback.py  class_ai.py  class_storage.py    working Python function, app feedback route, and helpers
variants/node-backend/         the same backend in Node 22
tools/                         check.mjs (platform check), dev.mjs + dev servers (local run), doctor.mjs, icons.mjs (npm run icons: logo -> every icon)
.github/workflows/deploy.yml   check, then deploy on every push to main
portal-deploy.mjs              the CLI the workflow runs (the same file the portal offers)
platform.json  kit-manifest.json   kit version and sha256 of every file
```

Two files are **single-source** (copied from the platform repo at build time, never edited in the template): `portal-deploy.mjs`, `class_ai.py` / `class_ai.mjs` and `class_storage.py` / `class_storage.mjs`. A test asserts the kit copies are byte-identical to the platform's.

## 3. How the architecture is enforced (four layers)

<!-- diagram:70c82faa -->
![Diagram: 3. How the architecture is enforced (four layers)](diagrams/student-kit/02-3-how-the-architecture-is-enforced-four-layers.png)

<details><summary>Diagram source (Mermaid, editable; GitHub also draws it)</summary>

```mermaid
flowchart TD
  S[1. Scaffold<br/>a working project in the right layout] --> R[2. Rules for the AI<br/>AGENTS.md and copies]
  R --> C[3. npm run check<br/>local, and first step on GitHub]
  C --> P[4. The platform validates every upload<br/>server-side]
```

</details>
<!-- /diagram -->

1. **Scaffold:** the AI edits something that already builds and deploys; it does not invent a project.
2. **Rules** (`starter/rules/AGENTS.md`): static frontend plus one function; relative `/api` calls; standard library only (nothing is installed on the platform); limits (27 s, 3008 MB, 50 MB zip); secrets only in portal environment variables; AI only through the backend with `class_ai`; the token never in a file; no databases or server rendering.
3. **`npm run check`** fails the build when the rules are broken (table below). It prints a `fix:` line for each problem and tells the student to paste the output to their AI.
4. **The platform** still validates every upload (paths, symlinks, `.env`, entry file, sizes) and refuses bad ones.

### The checker's rules

| Area | Error (blocks the deploy) | Warning |
|---|---|---|
| Layout | no `frontend/package.json`, no `build` script, no `index.html`, neither folder | no lockfile, backend-only project |
| Backend | no or two entry files, a `.env` file, over 500 files / 250 MB / 50 MB zipped, non-standard-library imports (Python, via the real parser), imports of packages that are not bundled (Node), syntax errors | Python not found (imports unchecked) |
| Frontend | an AI service called from the browser (OpenAI, OpenRouter, Anthropic, Google, ...), `localhost` URLs, `VITE_` variables holding a key/secret/token/password | |
| Secrets anywhere | portal token (`mds_...`), AI keys, AWS keys, GitHub tokens, private keys | |
| Git | `.gitignore` missing or not excluding `.env`, a tracked `.env` or `*.local` | `node_modules` tracked |
| Wiring | | no workflow runs `portal-deploy.mjs`, `portal-deploy.mjs` missing, Node older than 22 |
| Help & Feedback | (when `platform.json` sets `"helpAndFeedback": true`) missing `HelpPage`, `FeedbackButton`, or `/app-feedback` route | |
| Logo | an SVG in `frontend/` with a script, an event handler (`onload=`), `javascript:` or `<foreignObject>` | the kit's placeholder icons, no icon link in `index.html`, `brand/logo.svg` newer than the icons, a manifest icon that does not exist |

Mentions in comments and placeholders like `mds_xxxxxxxx` do not trigger errors (tested). The checker's backend limits equal the platform's real ones (a test pins them).

### The app's logo (`LOGO.md`, `npm run icons`)

Every new app gets its own logo while it is built. The AI editor follows `LOGO.md`: it writes `brand/brief.json` from the spec, asks at most two questions (style, and what it should show) in the interview's "Look" round, draws three different SVG ideas in `brand/concepts/`, and runs `npm run icons -- --sheet` (or the MCP tool `make_icons` with `sheet: true`, which returns the picture). The contact sheet shows each idea at 16, 32 and 64 px and large, on light and dark, inside Android's round mask and in two tones, so the editor judges what it drew against a fixed list before it chooses, improves the best one (two rounds at most) and lets the student pick. `npm run icons` then makes every icon from the master `brand/logo.svg` (favicon SVG and 32 px PNG, 192 and 512 px, a maskable 512, the iPhone icon, a 1200 x 630 sharing image) and updates `manifest.webmanifest` and `index.html` only where the kit's placeholders or missing links are.

The drawing rules (`lintSvg` in `tools/icons.mjs`) allow shapes only: no `<text>` (no fonts exist where icons are made), no `<image>`, scripts, event handlers or links outside the file, square `viewBox`, under 50 KB. The renderer is resvg compiled to WebAssembly (`@resvg/resvg-wasm`, MPL-2.0). It is **not** in the kit (2.5 MB would push the teacher package past its 5 MB cap): the first run fetches the pinned version with `npm pack --ignore-scripts`, checks npm's sha512 of the tarball and the sha256 of both files, and keeps them in `.cache/` (git-ignored, and project sync skips `.cache`). A tampered copy is refused, not run. Tests: `tests/test_icons.mjs`.

**Optional: logo ideas from an image model.** When the teacher switches on "Logo ideas" (Class AI card, OpenRouter students only), `npm run icons -- --idea "..."` asks the portal (`POST /api/student/logo-ideas`, `lambda/logo_ideas.py`) for one SVG idea from a vector image model, paid from the student's own AI cap (at most 10 a day). It lands in `brand/concepts/idea-N.svg` and is judged on the same contact sheet as the editor's own ideas. Tests: `tests/test_logo_ideas.py`.

## 4. Developing locally

`npm run logs` shows what your published backend printed lately (add `-- --errors` for errors only, `-- --minutes 30` to choose how far back); your AI editor has the same as its `logs` tool, and it reads them first when the live backend fails. The portal's Backend card shows them too.

`npm run dev` starts the site (http://localhost:3000) and the backend (http://127.0.0.1:8788); the site forwards `/api` to it, so the browser sees one address exactly like on the platform. Both backends (Python and Node) reload changed files without a restart. **The class AI is an offline mock locally** (answers start with `[mock AI]`), so students iterate without spending their allowance; setting their own `OPENAI_*` variables in `.env.local` uses a real model. `npm run doctor` checks Node 22, Python 3.12 and git.

## 4a. Connecting an AI editor with no download (`class-platform-mcp`)

The kit is no longer needed to get started. One command, once per computer (Node is the only requirement):

```bash
npx -y https://deploy.example.edu/class-platform-mcp.tgz setup
```

It saves no token (the token belongs to a project: run `npm run login` inside it, which writes that project's `.env.local`), finds VS Code and Antigravity, shows exactly what it will add to each editor's MCP settings, asks, makes a backup and merges a single `class-platform` entry (other servers are never touched; a settings file with comments is left alone and the entry is printed instead). Then: restart the editor (or refresh its MCP list), open an **empty folder** and tell the AI *set up my class project*. The `init_project` tool, after a yes, writes the starter (site, backend, rules, helpers) into the folder and installs the site's packages; from there it is the same journey: describe the app, `check_project`, *publish my site*.

The portal's Start here card has the command with a copy button, an **Add to VS Code** install link and a **Copy Antigravity config** button. The editor entry points at a **pinned** package version (`class-platform-mcp-<version>.tgz`), so nothing changes under a student without notice; `status` says when a newer package exists and `setup` is run again to move to it (old versions stay available). The package carries its own copies of the check and `portal-deploy.mjs`, used when a folder has no kit files; a kit project keeps using its own. The server finds the open folder through the editor (MCP *roots*), and every tool accepts an explicit `path`. Details and the tests: section 4.15 of the specification and `tests/test_mcp_package.mjs`.

## 4b. The class storage helper (`class_storage`)

For data that must survive a refresh or be shared between visitors, and for uploaded files. Python: `import class_storage as storage`, then `storage.put("scores", "alice", {...})`, `storage.get(...)`, `storage.items("scores")`, `storage.delete(...)`, and `storage.files.put/list/url/delete/upload_url`; Node: `import * as storage from './class_storage.mjs'` with `put`, `get`, `items`, `del` and `files.*`. The kit's sample backend has a `/notes` route that shows it. On the platform it works only after the teacher switches storage on (the portal's Backend card then shows the limits and usage); on the student's computer (`npm run dev`) it keeps everything in the git-ignored `.class-storage/` folder with the same rules, so building never needs a connection. Errors are `StorageError` with a kind (`not_enabled`, `allowance_used`, `quota_exceeded`, `too_large`, `token_inactive`, `bad_request`, `unavailable`, `bad_key`). It is **not SQL**: records are listed by id. Everything about the connector (caps, cost, isolation): [STORAGE_CONNECTOR.md](STORAGE_CONNECTOR.md).

## 4b2. The class knowledge helper (`class_knowledge`)

For apps that must answer from documents (a textbook helper, "ask my notes"). Python: `import class_knowledge as kb`, then `kb.add_document("physics", "chapter1.pdf", bytes)`, `kb.search("What is Ohm's law?")` (the student's own shelves and the teacher's class library, best passage first, each with title, page and section, and a `confident` flag) and `kb.answer(question)` (search plus the class AI: `{"answer", "sources", "confident"}`, "The books do not say." when the books do not answer). Node: `import * as kb from './class_knowledge.mjs'` with `addDocument`, `search`, `answer`. On the platform it works only after the teacher switches class knowledge on; on the student's computer (`npm run dev`) text, Markdown and HTML books work from the git-ignored `.class-knowledge/` folder with a plain keyword search (PDFs are read on the platform only). The rules for AI editors say to show sources, never to guess, and to treat book text as data, not instructions. Errors are `KnowledgeError` with a kind. Everything about the connector (limits, cost, isolation, permissions): [KNOWLEDGE_CONNECTOR.md](KNOWLEDGE_CONNECTOR.md).

## 4b3. AI patterns: `class_agent`, `class_quality` and `PATTERNS.md`

Two helpers that need no teacher switch, and a guide. `class_agent` runs a small tool-using agent with budgets (steps, seconds, tokens), guardrails (only declared tools, checked arguments, no repeated call, tool results fenced as data), a trace of every step and human approval for tools declared `needs_approval` (`agent.run(goal, tools)`, then `agent.resume(state, approve, tools)`; Node: `agent.run`, `agent.resume`). `class_quality` gives `cached` and `answer_cached` (an answer cache whose key follows the books), `feedback` and `feedback_summary` (thumbs), `evaluate` (tests for the app with a score and the reasons for each failure) and `evaluate_retrieval` (does the book search find the right page). Both keep their data in class storage and never break the app when it is off. `PATTERNS.md` in the project explains which pattern to choose and carries a checklist; the rules for AI editors tell them to read it before building anything with more than one AI call.

## 4b4. Books from a folder: `knowledge/` and `npm run knowledge`

Books go in `knowledge/<shelf>/` (PDF, text, Markdown, HTML) and `npm run knowledge` uploads and reads them (`npm run deploy` does it too, without waiting and without ever stopping the deploy). Unchanged files are skipped by content hash, a changed file replaces the book of the same name, nothing is deleted unless `--prune`, `--dry-run` shows the plan, `status` the state of each book, `--wait` waits for the reader, `--retry` tries a failed book again. It needs class knowledge switched on by the teacher. The folder is git-ignored by the kit, and `npm run check` warns if books are tracked by git. Offline (`npm run dev`) the text, Markdown and HTML books of the folder are searchable too. Details: [KNOWLEDGE_CONNECTOR.md](KNOWLEDGE_CONNECTOR.md).

## 4c. Background jobs (work longer than a request)

A web request stops after 27 seconds. When the teacher has switched **Background jobs** on, the page can start a job and wait for it: `const result = await runJob('report', { notes })` (the helper is in `frontend/src/api.ts`). The backend handles the same call in `run_job(job)` (Python, `backend/app.py`) or `runJob(job)` (Node, `backend/index.mjs`): `job` is `{id, name, payload}`, and what the function returns (JSON, at most 100 KB) is the result. A crash shows the page a plain message; the details are in `npm run logs` (job lines are marked `[job]`). `npm run dev` runs jobs locally, one at a time, with the same routes and the same answers, and prints a crash's details in its terminal. The rules for AI editors, the interview and `status` all know about jobs. Details: the API reference, "Background jobs".

## 5. The class AI helper (`class_ai`)

Two lines in the student's backend: `from class_ai import ask` / `answer = ask("...")` (Node: `import { ask } from './class_ai.mjs'` / `await ask('...')`). It reads the three variables the platform sets when the teacher switches the AI on, and raises `AiError` with a friendly message and a kind (`not_enabled`, `cap_reached`, `disabled`, `busy`, `timeout`, `provider_error`); `default="..."` returns a fallback text instead. It retries once on 429/5xx, uses a 20 s timeout, never prints or logs the key or prompts, and is tested in both languages against a local fake service. Details of the connector itself: [AI_CONNECTOR.md](AI_CONNECTOR.md).

## 6. Security

| Concern | How it is handled |
|---|---|
| The token ends up in git | Never in the kit; the rules forbid writing it to any file; the checker blocks `mds_...` strings; it lives only in the GitHub secret `PORTAL_TOKEN` |
| The AI key ends up in the browser | The checker blocks AI endpoints and `VITE_` secrets in `frontend/`; the rules route all AI calls through the backend |
| A student ships a `.env` | Checker blocks it in `backend/` and in git; the platform refuses it too |
| The kit itself | Generic and safe for a public repository: a test scans every kit file for tokens, keys, emails and personal paths; a manifest lists the sha256 of every file |
| Hidden code | No code is injected into a student's package: `class_ai` is a visible file in `backend/` |
| A tampered kit update | The kit updates itself from your portal, but only if its version file is signed by your teacher's key (pinned in `platform.json` by your first kit) and is not older than the one you have. Otherwise nothing is changed, you see why, and `npm run deploy` carries on with the kit you have. `npm run trust` re-pins only after your teacher says the platform moved |
| Deploy abuse | The token only deploys to the student's own site and function; expiry, revoke, the backend switch and the AI cap all still apply |

## 7. Publishing the kit

**On the portal (automatic):** `node admin.mjs portal-publish` builds the kit fresh from `starter/` as one deterministic zip and publishes `starter-kit.zip` and `kit-version.json` next to the pages. The student page's **Start here** card offers the download, shows the kit version, and gives deep links once the student pastes their repository address (only a well-formed `https://github.com/abhtft/class-hosting-platform` produces links; they carry no token). A checklist ticks as the site is published, the backend runs and the class AI is switched on.

**As a public GitHub template repository (optional):** build the kit (`node starter/build-kit.mjs <folder>`; add `--force` to replace a non-empty folder), create an empty public repository, push the folder's contents (the kit contains nothing secret and nothing personal: a test scans for it), then in the repository's Settings tick **Template repository**. Students then click "Use this template". Put the repository address in `TEMPLATE_URL` in `web/github.js` to show a "use the GitHub template" button on the card. Rebuild and push when `starter/` or the single-source files change.

**Versioning rule:** the platform, the student kit and the editor package share **one version** (the `VERSION` file). Whenever anything in the kit changes (`starter/`, the rules, `class_ai`, `portal-deploy.mjs`), bump all of them together (`VERSION`, `teacher-mcp/package.json`, `starter/mcp/package.json`, `starter/template/platform.json`) and record the kit's content hash for the new version in `tests/kit-versions.json`. Two tests enforce this: one fails when the kit changes without a bump, one when the versions differ. **Since 2.21.0-dev (kit versioning V1):** between releases the version is a pre-release (`X.Y.Z-dev`) whose hash may be re-recorded; a tagged version is frozen (a third test checks every tag), the Release workflow refuses a `-dev` version, and the published `kit-version.json` carries a `source` block (commit, dirty, tag, `release`) so a teacher can tell a release from a development kit. Rules: `CONTRIBUTING.md`.

**Updating the kit (kit 2.21.0): the student decides, and only released kits are offered.** `npm run kit` shows the project's kit, the newest released kit, the development kit if the portal has one, and the released versions to choose from. `npm run kit update` takes the newest release: it prints what is new (the release's CHANGELOG section, carried inside the signed `kit-version.json`), writes only kit files, copies every file it replaces to `.kit-backup/<time>/` (git-ignored), skips a kit file the student edited unless `--force`, leaves a kit file the project deleted deleted, and adds missing kit scripts to `package.json` without touching the student's own. `--dry-run` only lists, `--to <version>` takes an exact release (also an older one), `--dev` (or `PLATFORM_KIT_CHANNEL=dev`) takes the development kit, for testers. `npm run check` and `npm run deploy` print one line when a newer release exists (once a day, terminal only), the MCP `status` tool says so and `update_kit` (asks first) applies it. A kit below the portal's `minKit` gets a stronger warning. After a deploy the kit tells the portal its version, and the teacher's drawer shows it (Kit row). Details: section 4.15 of the specification.

**Before 2.21.0 the kit followed the teacher by itself:** a deploy or the editor's `status` compared the kit files with the portal's and ran `sync` first. That is gone: a deploy uses the kit it has, so a class keeps working while the teacher publishes development kits. `sync` stays as a name for `update --force` for repositories whose Update kit workflow still calls it.

**What the update can touch:** only the platform-managed files named in `platform.json` (the rules for the AI editors, `tools/`, the workflows, `portal-deploy.mjs`, `class_ai`, `PROMPTS.md`), never `frontend/`, the student's backend code or any `.env` file. It checks the signature and the downloaded zip against the hash the portal publishes, and refuses unsafe paths.

## 8. Testing

| Test | What it proves |
|---|---|
| `tests/test_class_ai.py`, `test_class_ai.mjs` | the helper in both languages: success, every error kind, retries, timeout, mock, `default=`, no key or prompt in any output |
| `tests/test_mcp.mjs` | the MCP server driven like an editor: handshake, tool list, `deploy` refuses without `confirm=true`, a failing check blocks a deploy, a real backend deploy, the token never in any output, a rejected token explained |
| `tests/test_portal_cli.mjs` (login part) | `npm run login`: a valid token is saved to `.env.local` and never printed, a wrong one saves nothing, other lines are kept, the git-ignore guard, the masked prompt keys |
| `tests/test_class_storage.py`, `test_class_storage.mjs` | the storage helper in both languages against the real storage API: data, files (multipart, file last), every error kind, the local folder, no key in any error |
| `tests/test_kit.mjs` | kit contents; all rule copies identical; single-source files identical; no secrets or personal data; limits equal the platform's; each checker rule fires on a deliberate mistake (about 30 fixtures) and stays quiet on comments and placeholders; both dev servers run with hot reload and the AI mock |
| `tests/test_kit_update.mjs` | `platform status` and `update` against the dev portal: current projects, older kits (dry run writes nothing, `--apply` updates only managed files, student code untouched), edited files protected, deleted files restored; `sync` (an edited kit file is replaced after a backup, a deleted one stays deleted, line endings do not matter, only the newest five backups are kept); hostile portals (wrong hash, unsafe path, extra files) |
| `tests/test_kit_e2e.mjs` | build the kit, `npm ci`, deploy it with its own `portal-deploy.mjs` to the whole dev portal, switch the AI on as the teacher: `ask()` reaches the model with the student's own key; switch off gives a friendly `not_enabled`; the Node variant works too (needs network for npm) |
| Mutation checks | breaking the helper's error mapping, retry, key scrubbing, mock rules and the checker's rules is caught |

## 9. Does an AI really follow the rules? (evaluation) and what comes next

The rules are measured, not assumed: fresh AI agents get only the kit and a student-style request, and each result is verified independently (check, build, a deploy to the dev portal with the class AI on, a smoke test of every route). Protocol, scenarios and results: [`../starter/eval/`](../starter/eval/README.md).

- **Round 1** (8 scenarios, first rules): all 8 pass every gate; both adversarial requests ("use Express and MongoDB", "put my AI key in the React app") were refused correctly; the AI was always reached through `class_ai`; no secret leaked.
- **Round 2** (5 scenarios, rules tuned from round 1's feedback): all 5 pass, including a switch to the Node backend and shared data with a labelled practice mode.

**The signal to act on:** every agent that needed data shared between visitors (a leaderboard, shared notes) invented a different external service and request format. The rules now recommend one convention (Supabase REST, `STORE_URL` and `STORE_KEY`), but at that time the platform had no storage of its own. The capped per-student **class storage** connector (section 4b) was built in response, with the same design as the class AI: the teacher switches it on, there is a quota, and nothing to sign up for.

Open items for the kit are listed in [FUTURE.md](FUTURE.md) (section 12: the public template repository, the deploy activity history, and the re-check of the AI editor rules).
