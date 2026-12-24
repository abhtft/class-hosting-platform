# Student kit, phase 2: a stronger backbone for every student website, and one merged priority list

**Status:** Building · K1 to K6 built (live in 2.20.0, record [../KIT_PHASE2.md](../KIT_PHASE2.md)); K7 to K13 not started. (The older status line below predates the build.) *(Checked 2026-12-25; statuses: Planned, Building, Built, Dropped. See [README.md](README.md).)*

> **Status: plan only, nothing built.** Written 2026-12-12 after the owner asked to revisit the student website technology before the beta and Google Play work: research which open-source tools could strengthen the backbone of student sites (UI, data, backend, testing, performance, languages, AI-editor friendliness), suggest what to adopt, and merge every earlier plan into one list from Critical to Low. The owner's idea is "kit phase 2 first, Play and infra about a week later", with Critical meaning *student facing*. Sections 3 and 9 give an honest opinion on both.
>
> Builds on: [APP_BASELINE_PLAN.md](APP_BASELINE_PLAN.md) (phase 1 of the kit backbone, built), [UPDATE_STRATEGY_PLAN.md](UPDATE_STRATEGY_PLAN.md), [BETA_READINESS_PLAN.md](BETA_READINESS_PLAN.md), [PLAY_STORE_PLAN.md](PLAY_STORE_PLAN.md), [PLAYGROUND_PLAN.md](../archive/plans/PLAYGROUND_PLAN.md), [PLAYGROUND_AWS_MODE_PLAN.md](PLAYGROUND_AWS_MODE_PLAN.md), [LEAD_ANALYTICS_PLAN.md](LEAD_ANALYTICS_PLAN.md), [ADMIN_APPROVAL_PLAN.md](../archive/plans/ADMIN_APPROVAL_PLAN.md), [MASTER_TOKEN_PLAN.md](../archive/plans/MASTER_TOKEN_PLAN.md), [CONFIGURATION_PLAN.md](CONFIGURATION_PLAN.md), [MIGRATION_PLAN.md](MIGRATION_PLAN.md), [RAG_ROADMAP.md](RAG_ROADMAP.md) and [../FUTURE.md](../FUTURE.md).

## 1. The short answer

1. **The kit's backbone is in better shape than most starter kits**, because phase 1 (the app baseline, PRs #24 to #30, and the new-version bar, PR #37) already gave every app a shell, router, 404, error screen, toasts, theme, legal pages, SEO, account pages, a forms helper and a safe API client, all with **zero runtime packages beyond React**. That is a real strength: a small, hash-checked kit that AI editors cannot break by "upgrading" a dependency. Phase 2 should keep that property.
2. **What is weakest today** is not a missing library. It is (a) the visual layer (44 lines of `platform.css` and ad-hoc student CSS, so AI editors invent a new look and new components every time), (b) no single place where the shape of data is described, so the page and the backend disagree silently, (c) no tests a student can run, (d) the backend has no route table, validation or structured logs, and (e) the toolchain is one major version behind (React 18, Vite 7) with Dependabot PR #1 waiting to jump four majors at once.
3. **Recommendation:** adopt very few packages in the core, and put the popular, heavier choices behind the existing add-on system. Concretely: **upgrade to React 19 and Vite 8** under a supply-chain guard, build a **token-based design system with a dozen accessible components inside `platform/`**, add **one schema per data shape shared by page and backend**, a **tiny data hook**, a **Python route and validation helper (standard library only)**, **Vitest plus a Python `unittest` example**, and turn AGENTS.md into **smaller skills** that AI editors load when needed. Offer **Tailwind with shadcn/ui, TanStack Query, Zod and Playwright as add-ons**, not as the default.
4. **On the sequencing:** mostly yes. Kit changes are cheapest before many students depend on the kit, and they are student facing. But five owner-side items do not conflict with kit work and should **run in parallel this week, not wait a week**: the laptop `plan`/`apply` of what is already merged (the archived HANDOFF sections 7 to 11 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`)), the Lambda limit request, leaving the AWS Free plan, branch protection, and starting the restore drill. And a handful of "infra" items are Critical even under the owner's definition, because when they fail it is the students who feel it (section 9).

## 2. Where the kit stands today (checked in the repository, 2026-12-12)

| Area | Today | Where |
|---|---|---|
| Framework | React 18.3, Vite 7.3, TypeScript 5.9 strict, `tsc --noEmit && vite build` | `starter/template/frontend/package.json` |
| Runtime packages | `react`, `react-dom` only | same |
| Shell | Router (History API, own code, 84 lines), routes, 404, error boundary, toasts, confirm dialog, theme light/dark/system, SEO tags, account pages, forms helper, owner page | `frontend/src/platform/` (kit-managed, hash-checked) |
| Styling | `platform.css` (44 lines, CSS variables `--app-accent`, `--app-radius`, `--app-border`, `--app-danger`) plus the student's `styles.css` | `frontend/src/` |
| Data | `api.ts`: relative `/api`, friendly error codes, retry with back-off for `busy`/`too_many_requests`. No caching, no loading-state helper, no types shared with the backend | `frontend/src/api.ts` |
| Backend | Python 3.12, **standard library only**, one `handler(event, context)`, hand-written `if path == ...` routing, helpers `class_ai`, `class_storage`, `class_auth`, `class_account`, `class_forms`, `class_knowledge`, `class_agent`; Node 22 variant | `backend/app.py`, `student/class_*.py` |
| Checks | `npm run check`: platform fit, core five baseline checks block, speed warnings, baseline score | `tools/check.mjs` |
| Tests for students | None (the kit has AI-pattern evals in `evals/`, not app tests) | |
| Add-ons | 6 skill guides, 6 modules (Pico CSS, lucide icons, recharts, motion, Inter font, day picker), 4 app add-ons, 5 phase-G guides; installs pinned with integrity hashes and scripts off | `tools/addons/catalog.json` |
| AI editor rules | One `AGENTS.md` of 326 lines, copied to `CLAUDE.md`, `GEMINI.md`, Copilot, Cursor, Windsurf files | `starter/rules/AGENTS.md` |
| Updates | Kit syncs itself to the teacher's version, replaced files to `.kit-backup/`; hash per version in `tests/kit-versions.json`; new-version bar | `tools/`, PR #37 |
| Version | Kit 2.20.0, **unreleased and not applied live** (the archived HANDOFF sections 9 to 11 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`)) | `platform.json` |
| Waiting | Dependabot PR #1 (React 19.3, Vite 8.4, plugin-react 6.3, TypeScript 7.0) and #6 (Actions); #8 branding | GitHub |

## 3. The research: what the ecosystem looks like in December 2026

Each row is checked against a current source (section 12). "Fit" is for **our** case: students who build with AI editors, a kit that is synced and hash-checked, a backend that installs nothing, and phones on Indian mobile networks.

### 3.1 Toolchain

| Tool | State now | Fit | Verdict |
|---|---|---|---|
| **React 19** (19.3) | Stable since Dec 2024. Actions, `useActionState`, `useOptimistic`, `useFormStatus`, `<title>`/`<meta>` in components, `ref` as a prop | Forms get simpler and closer to what AI editors now write; our `seo.ts` can shrink | **Adopt** in phase 2 |
| **Vite 8** | Released 12 March 2026. Rolldown (Rust) replaces esbuild + Rollup, compatibility layer converts old config, same Node 20.19+/22.12+ | Much faster builds on students' slow laptops; `server.forwardConsole` sends browser errors to the terminal **when a coding agent is detected**, which is exactly our users | **Adopt** |
| **@vitejs/plugin-react 6** | No Babel, Oxc refresh; React Compiler is an explicit opt-in | Smaller install | **Adopt**; React Compiler **not yet** (one more moving part, little gain for small apps) |
| **TypeScript 7** (Go-native `tsc`) | Stable 8 July 2026, about 10x faster | Faster `npm run build`; but new major, editor plugins and some tools still catching up | **Wait one term**: stay on 5.9 in phase 2, move in phase 3 after one green term |
| **Biome 2 / oxlint 1.x** | Rust linters, one binary, near-zero config | Catches hook-order bugs and a11y mistakes AI editors make; but one more tool for students to understand | **Optional**: oxlint run by `npm run check` only if present (add-on), not core |

### 3.2 UI and design

| Option | State now | Fit | Verdict |
|---|---|---|---|
| **Tailwind CSS v4 + shadcn/ui** | The default stack AI editors reach for; shadcn now offers Base UI (default), Radix or React Aria as the base (React Aria added July 2026); code is copied into the project | AI editors are fluent in it, results look good fast. But: Tailwind needs a build plugin, shadcn copies dozens of files the kit cannot hash-manage, and it pulls 5 to 20 packages | **Add-on** ("Modern UI kit"), not core |
| **Base UI 1.x** | 1.0 in February 2026, unstyled, accessible, from the Radix/MUI people | Good primitives if we ever need complex widgets (combobox, menu) | Behind the Tailwind add-on |
| **React Aria** (Adobe) | Most rigorous accessibility, larger | Overkill for student apps | Avoid in core |
| **Radix UI** | Owned by WorkOS since 2025, slower pace | Fine, but no reason to start there now | Avoid as a new choice |
| **MUI, Ant Design, Chakra** | Large (100 to 250 KB) | Too heavy for phones, fights our shell | Avoid |
| **Native HTML first** (`<dialog>`, `popover`, `<details>`, `:has()`, container queries, `color-mix()`, View Transitions) | All in every evergreen browser in 2026 | Zero bytes, nothing to update, accessible by default | **Adopt**: build our components on these |
| **Design tokens as CSS custom properties** | Standard practice; W3C Design Tokens format reached its first stable version in 2025 | One file the student edits to rebrand; AI editors cannot drift if every component reads tokens | **Adopt** |

### 3.3 Data, forms and validation

| Option | State now | Fit | Verdict |
|---|---|---|---|
| **Zod 4** | About 5 KB gzip (Zod Mini about 4 KB), built-in `z.toJSONSchema()`, Standard Schema | The schema library AI editors know best | **Add-on**, or core in the frontend only if the owner prefers (decision K-D3) |
| **Valibot 1** | About 1.4 KB, modular | Smaller, less known to AI editors | Avoid as default |
| **JSON Schema** (a small subset) | The one format both the browser and a standard-library Python backend can read | Lets the **same file** validate in the page and in the backend, with no pip install | **Adopt** as the shared contract (section 5.3) |
| **TanStack Query 5** | The standard for server state; about 13 KB | Great for dashboards, more concepts than most student apps need | **Add-on** |
| **SWR** | Smaller, simpler | Same niche as our own hook would fill | Not needed |
| **React 19 actions** | Built in | Replace hand-written busy/error state in forms | **Adopt** in `forms.tsx` |

### 3.4 Routing

| Option | Fit | Verdict |
|---|---|---|
| **Our router** (84 lines) | Works, hash-managed, tied into SEO, 404, sitemap and footer; but no path parameters and no lazy pages | **Keep and extend** (params, lazy pages, scroll restore) |
| **React Router 7** (declarative mode) | AI editors know it best; would replace our router and touch every app | Reconsider only if evals show AI editors keep misusing ours (decision K-D2) |
| **TanStack Router** | Best types, heavier concepts | Avoid for students |

### 3.5 Testing and quality

| Tool | Fit | Verdict |
|---|---|---|
| **Vitest 4** | Same config as Vite, fast, browser mode with Playwright is stable since Vitest 4 | **Adopt** (one dev dependency) with two example tests |
| **Python `unittest`** | Standard library, matches our no-pip backend | **Adopt**: an example test that calls `handler()` directly |
| **Playwright + axe-core** | Real browser, accessibility scan; downloads browsers (hundreds of MB) | **Add-on** "Browser checks", used by `npm run check -- --a11y` when installed |
| **MSW** (mock service worker) | Mocks the API in the browser | Not needed: `npm run dev` already runs the real local backend with an offline AI mock |

### 3.6 Languages, performance, privacy

| Tool | Fit | Verdict |
|---|---|---|
| **i18next / react-i18next** | The most known, heavier | Add-on only |
| **Paraglide 2, Lingui** | Compile-time, tiny | Good, but a build plugin to maintain |
| **Our own `t()` helper with JSON message files** | 50 lines, no dependency, enough for two or three languages (English, Hindi) | **Adopt** in core (phase 2B) |
| **web-vitals** (Google, about 2 KB) | Measures LCP, INP, CLS from real visitors | Add only with the visit-count privacy decision (APP_BASELINE D5); not in 2A |
| **Images:** `width`/`height`, `loading="lazy"`, AVIF/WebP via `npm run icons`-style tool | Biggest real speed win on phones | **Adopt** an `<Img>` component and an image tool |

### 3.7 Supply chain (why "few packages" is a security decision, not taste)

The Shai-Hulud worm (Sept and Nov 2025) compromised about 800 npm packages through install scripts and took about 12 hours to clear. In response npm 11.10 added **`min-release-age`** (do not install versions younger than N days), pnpm 11 turned a release cooldown on by default, and Dependabot gained a matching `cooldown`. Our add-on installer already pins versions with integrity hashes and turns scripts off. Phase 2 should extend the same guard to the kit's own `npm install` (section 5.1). Every package we add to the core is a package every student downloads, on every machine, for years.

### 3.8 AI-editor friendliness

- **AGENTS.md** is now an open standard under the Linux Foundation's Agentic AI Foundation (Dec 2025). Our kit already ships it and the copies. Its weak point is length: 326 lines read on every request.
- **Agent Skills** (folders with a `SKILL.md`) are loaded only when relevant by Claude Code and others. Our add-on "skills" are already in that shape. Phase 2 moves long AGENTS.md sections (books, agents, jobs, sign-in, storage) into kit-managed skills and keeps AGENTS.md as a short index with the hard rules.
- **Typed, documented helpers beat prose.** AI editors follow types and JSDoc better than paragraphs: every `platform/` export gets a one-line example in its doc comment, and an `llms.txt`-style `platform/README.md` lists them.
- **Vite 8 `server.forwardConsole`** puts browser errors into the terminal where the agent reads them, for free.

## 4. Principles for phase 2

1. **Core stays tiny; popular choices become add-ons.** A student (or their AI) can still pick Tailwind + shadcn, Zod, TanStack Query or i18next, from the approved catalogue, with one command.
2. **Platform-native first.** Use what the browser and the Python standard library already do before adding a package.
3. **One source of truth per thing**: tokens in one CSS file, each data shape in one schema file, each route declared once.
4. **Everything kit-managed is hash-checked and replaceable**; student-owned files are never overwritten (same rule as phase 1).
5. **Old apps keep working.** Every change is additive or comes with an add-on that upgrades an older app, like `app-baseline` did.
6. **Measure with the evals.** Each AI-facing change re-runs `starter/eval` (FUTURE O14) so we know the AI writes better apps, not just different ones.

## 5. Kit phase 2: the work items

Effort: **S** under a day, **M** 2 to 4 days, **L** a week or more. Each item says what the student sees.

### 5.1 K1. Toolchain upgrade under a supply-chain guard (S to M) (Critical)

- React 19.3, react-dom 19.3, Vite 8, plugin-react 6; TypeScript stays 5.9 (K-D4). Replace Dependabot PR #1 with this hand-made PR (it also bumps TypeScript to 7, which we hold back).
- Kit `.npmrc`: `min-release-age=3` (days; npm 11.10+), `ignore-scripts=true`, `save-exact=true`, `fund=false`, `audit=false` (audit runs in CI, not on a student's laptop). `npm run doctor` warns when npm is older than 11.10.
- Dependabot `cooldown` of 3 days on the student-frontend group, so future bumps match.
- Codemod notes for older apps: React 19 removed `propTypes`, string refs and `ReactDOM.render`; `npm run check` warns when it finds them.
- **Student sees:** faster `npm run dev` and builds, browser errors in the terminal, nothing else changes.
- **Done when:** fresh kit and an upgraded 2.19 app both build, `check` passes, kit e2e tests green, new kit hash recorded.

### 5.2 K2. Design tokens and a small accessible component set (M to L) (Critical)

- `platform/tokens.css`: colour scale (accent, neutral, success, warning, danger, each with light and dark), type scale, spacing scale, radius, shadow, focus ring, motion (respects `prefers-reduced-motion`). One student-owned file `src/theme.css` overrides a few tokens to rebrand. Old variables (`--app-accent` ...) stay as aliases.
- `platform/components/`: `Button`, `IconButton`, `Field` (label, hint, error, wired `aria-describedby`), `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`, `Card`, `Alert`, `Badge`, `Dialog` (native `<dialog>`), `Tabs`, `Menu` (native `popover`), `Skeleton`, `EmptyState`, `Spinner`, `Img`. Each is under about 80 lines, uses tokens only, keyboard and screen-reader checked.
- A `/_kit` page in `npm run dev` only (never published) that shows every component in light and dark, so the student and the AI see what exists.
- AGENTS.md rule: "build pages from `platform` components and tokens; do not write new button or input styles".
- **Student sees:** apps look consistent and good by default; rebranding is one file.
- **Done when:** the starter app and three eval apps use only the components; axe shows no violations; Lighthouse accessibility 95+.

### 5.3 K3. One schema per data shape, shared by page and backend (M) (Critical)

- Folder `schemas/` at the project root: one JSON Schema file per shape (`note.json`, `booking.json`), a **documented subset** (type, required, string min/max/pattern/format email/url/date, number min/max, enum, arrays, nested objects).
- Frontend `platform/schema.ts`: `validate(schema, value)` returns field errors in plain words; `npm run types` writes `src/types.gen.ts` from the schemas (our own small generator, no package).
- Backend `class_schema.py` (standard library): the same validator, same messages; `class_storage` can take a schema so bad data never gets saved.
- `forms.tsx` uses React 19 actions plus the schema: errors shown under each field, focus moved to the first error.
- If the owner picks Zod (K-D3), the add-on generates the JSON files from Zod schemas with `z.toJSONSchema()`, so the backend still reads JSON.
- **Student sees:** "the page said OK but the backend refused" disappears; the AI writes one schema instead of two validators.
- **Done when:** the contact form and one eval app validate the same way in both places; a test proves the Python and TS validators agree on a shared case list.

### 5.4 K4. A tiny data hook and an API contract check (S to M) (Critical)

- `platform/data.ts`: `useApi(path)` returning `{ data, error, loading, reload }`, with abort on unmount, a short in-memory cache keyed by path, and `mutate()` that re-fetches after a POST. About 80 lines over the existing `api()` (retry and friendly errors stay).
- Backend declares its routes once (K5), and `npm run check` warns when the frontend calls `/api/...` paths the backend does not have, or with the wrong method. This catches the most common AI-editor bug we see: an invented endpoint.
- **Student sees:** fewer blank screens and spinners that never end; clear loading and error states by default.

### 5.5 K5. Backend backbone, still standard library only (M) (Critical)

- `class_app.py`: a route table (`@app.get("/notes")`, `@app.post("/notes/{id}")`), path parameters, JSON body parsing with size limits, schema validation (K3), consistent error shape `{code, message}` that `api.ts` already understands, request id, and `handler = app.handler`. The existing `if path == ...` style still works.
- `class_log.py`: one JSON line per request (route, status, time, request id, never bodies or personal data) so `npm run logs` and traces can filter.
- The Node 22 variant gets the same two helpers.
- **Student sees:** backends that are shorter and that fail with clear messages; logs they can read.
- **Done when:** the starter backend and `study.py` use it; old-style backends still pass their tests.

### 5.6 K6. Tests a student can run (S to M) (Critical)

- `npm test` runs Vitest (frontend) and `python -m unittest` (backend). Two example tests each: a component renders and a form shows a field error; a route returns 200 and a bad body returns 400.
- `npm run check` runs `npm test` when tests exist and reports failures as errors (only after K-D5 says so; warn first).
- AGENTS.md: "when you add a route or a form, add a test like the examples".
- **Student sees:** the AI can prove its change works before deploying, and the GitHub Action stops a broken deploy.

### 5.7 K7. AI-editor rules split into skills, plus an eval re-run (M) (Critical)

- AGENTS.md shrinks to about 120 lines: the hard rules, the architecture, the commands, and an index. Long sections become kit-managed skills under `.claude/skills/` and the other editors' folders: `books`, `agents-and-jobs`, `sign-in`, `storage-and-data`, `design-system`, `forms-and-schemas`, `testing`, `deploying`.
- `platform/README.md` (an `llms.txt`-style list of every helper with a one-line example).
- Re-run the eval scenarios in `starter/eval` before and after; record the result per editor (closes FUTURE O14).
- **Student sees:** the AI follows the platform's way more often and spends fewer tokens re-reading rules.

### 5.8 K8. Router: parameters, lazy pages, scroll (S) (Medium)

Path parameters (`/notes/:id`, `useParams()`), `lazy(() => import(...))` per route for smaller first loads, scroll restore on Back, and `<title>` from React 19 instead of `seo.ts` DOM edits. No API break.

### 5.9 K9. Speed by default (S to M) (Medium)

`<Img>` with width, height, lazy loading and `srcset`; `npm run images` converts big pictures to WebP/AVIF (extends `npm run icons`); a JavaScript budget in `check` (warn above 200 KB gzip on the first page); preload the self-hosted font when the Inter add-on is on.

### 5.10 K10. Two languages in the core (S to M) (Medium)

`platform/i18n.ts`: `t('key')`, JSON files in `src/locales/`, saved choice, `lang` and `dir` on `<html>`, plural rules from the built-in `Intl.PluralRules`, number and date formats from `Intl`. Standard pages (404, legal, account) ship in English and Hindi. Turns the phase G "two languages" guide into working code.

### 5.11 K11. Front-end error reports to the student's own logs (M) (Medium, needs a privacy decision)

The error boundary and `window.onerror` send a short report (message, stack, page path, kit version; no user data) to the student's backend logs, rate-limited. Off by default until K-D6. Gives the student "what broke for my visitor" without a third-party service.

### 5.12 K12. Add-ons for the popular heavy choices (M) (Medium)

New catalogue entries, pinned and integrity-checked like today: **Modern UI kit** (Tailwind v4 + shadcn/ui on Base UI, with a skill that maps our tokens to Tailwind's theme), **Zod schemas**, **TanStack Query**, **Browser checks** (Playwright + axe), **oxlint**, **i18next**, **Markdown** (a safe renderer with sanitising, for apps that show AI answers as formatted text).

### 5.13 K13. Later (phase 3 or with Play)

TypeScript 7; React Compiler; offline service worker U3 (with Play phase 3); web-vitals with visit counts; View Transitions between pages; component snapshot tests in Vitest browser mode.

## 6. What this plan deliberately does not do

- **No Next.js, Remix or server rendering.** Student sites are static files plus one function; SSR would need a new runtime on the platform. SEO is covered by the baseline (titles, sitemap, share tags).
- **No CSS-in-JS** (styled-components, Emotion): runtime cost and declining support.
- **No global state library in the core** (Redux, Zustand): React state plus `useApi` is enough for student apps; Redux exists only inside the charts add-on's dependencies.
- **No pip packages on the platform.** The standard-library rule stays; the helpers grow instead.
- **No forced migration** of existing student code: new helpers are opt-in for old apps, default for new ones.

## 7. How the kit work is delivered

| Phase | Items | Kit version | When |
|---|---|---|---|
| **2A** (this week) | K1, K2, K3, K4, K5, K6, K7 | 2.21.0 | Stacked PRs, one per item, merged in order with CI green |
| **2B** (during the beta) | K8, K9, K10, K11 (after K-D6), K12 | 2.22.0 | After the first beta week's feedback |
| 3 | K13 | later | With or after Play |

Each kit PR: re-record the kit hash in `tests/kit-versions.json`, update `STUDENT_KIT.md`, `APP_BASELINE.md`, `API_REFERENCE.md` and AGENTS.md together, add or update the `app-baseline` add-on so older apps can take the new parts, and delete any `node_modules` created inside `starter/template/frontend` before running the kit tests. **No AWS change** is needed for 2A or 2B (K11 writes to the existing logs through the student's backend).

Honest size: 2A is about **8 to 10 working days** of Claude PRs plus about 1 day of the owner's review and testing. "One week" is tight; if it must be one week, ship K1, K2, K3, K5, K7 and move K4 and K6 into the first beta week.

## 8. The merged priority list (every plan, one ranking)

"Critical" here means: **if it is missing at beta, students are harmed or blocked**, whether the fix is in the kit, on AWS or on the teacher's side. Status words: **Done** (built and merged, not yet applied live), **Live** (proven on real AWS), **Open** (not built), **Owner** (the owner's own action).

### 8.1 Critical, student facing (do before beta)

| # | Item | From | Status | Effort |
|---|---|---|---|---|
| 1 | **Apply and live-test everything already merged** (kit 2.20.0, Playground, leads, AWS extras, app baseline, update bar): laptop `plan`/`apply`, then the test guides | Beta C1; the archived HANDOFF sections 7 to 11 (`docs/archive/handoff/2026-12-13-applied-2.20.0.md`) | Done in code, **not Live**; Owner | M |
| 2 | **Capacity for a class:** raise the Lambda concurrency limit (10 today, about 3 backend requests at once), load test 30 students | Beta C3; FUTURE 1.4 | Open; Owner request + S code | S |
| 3 | **Kit phase 2A:** K1 toolchain + supply chain, K2 tokens and components, K3 shared schemas, K4 data hook and API check, K5 backend helpers, K6 tests, K7 AI rules as skills | This plan | Open | L |
| 4 | **Privacy for minors:** `PRIVACY.md`, parent notice template, **Erase this student**, leads retention, decide leads consent D1 | Beta C6; FUTURE 1.6; Leads D1 | Open | M to L |
| 5 | **Cost brake:** a "stop spending" switch (automatic for extras and worker, a button for backends and AI); AWS extras off until live-tested | Beta C2; Admin R3 | R3 Done, brake Open | M |
| 6 | **Abuse path:** takedown queue from `/report`, per-site traffic alarm, lead-card spam guard | Beta C7; Baseline C | `/report` Done, rest Open | M |
| 7 | **Teacher lockout per username** (a student on the school network can lock the teacher out today, which blocks the whole class) | Beta C8; FUTURE O2 | Open | S |
| 8 | **Leave the AWS Free plan** (the account can stop when credits end, taking every student site with it) | Beta C4; FUTURE 1.10 | Owner | under 1 h |
| 9 | **Site expiry written down** so no student loses a site without warning | Beta M10; Play P3 | Open | S |
| 10 | **Update bar tested on a phone** (U1/U2 done; prove the installed-app path) | Update plan | Done, not Live | S |

### 8.2 Medium (first weeks of the beta; smaller student items, infra, teacher side)

| # | Item | From | Status |
|---|---|---|---|
| 11 | Backups proven (restore drill) | Beta C5; FUTURE 1.3 | Owner, Open |
| 12 | Branch protection, secret scanning, private vulnerability reports | Beta C9; FUTURE 1.8 | Owner, 30 min (do now) |
| 13 | Optional teacher 2FA | Beta C8 | Open |
| 14 | Kit phase 2B: router params and lazy pages, speed by default, two languages, error reports, new add-ons (K8 to K12) | This plan | Open |
| 15 | Playground AWS mode, phase A ("save in AWS", students on their own computer) | Playground AWS plan | Plan only |
| 16 | Feedback button into the Requests tab, known-issues page | Beta M7 | Open (the kit's app feedback exists) |
| 17 | Student "first 30 minutes" page and a teacher quick start | Beta M6 | Open |
| 18 | Staging install and a rollback step | Beta M1 | Owner + M |
| 19 | Outside-in uptime checks and a CloudWatch dashboard | Beta M3 | Open |
| 20 | AI spend view and low-balance alert; "model retired" message | Beta M4; FUTURE O3, O7 | Open |
| 21 | Bulk tokens (CSV), class-wide defaults, audit log | Beta M5; FUTURE O10 | Open |
| 22 | CSP on the teacher portal; app CSP from report-only to enforced after a term | Beta M8; Baseline D7 | Open |
| 23 | Pilot numbers | Beta M9; FUTURE 1.9 | Open |
| 24 | Live regression suite on a schedule | Beta M2; FUTURE 1.5 | Open |
| 25 | **Google Play phases** (after P1 to P6 are ticked) | Play plan | Plan only; Owner paperwork |
| 26 | Service worker U3 and Play shell routine U4 (ship with Play) | Update plan | Plan only |
| 27 | Real 404 status for student sites | Baseline B-C | Open (needs KeyValueStore or per-page files) |

### 8.3 Low (later, or only when asked)

| # | Item | From |
|---|---|---|
| 28 | Leads L2 and L3 | Leads plan |
| 29 | Playground AWS mode phases B and C (browser editor, build runner) | Playground AWS plan |
| 30 | Project homes P1 to P5 (catalogue, request access, encrypted tokens, merge on publish) | FUTURE 14 |
| 31 | Student configuration files | Configuration plan |
| 32 | Migration assistant (needs sample apps from the owner) | Migration plan |
| 33 | Settings S2 to S5 | FUTURE 3 |
| 34 | Add-ons phases 2 and 3 (teacher tab, suggestions) | FUTURE 6 |
| 35 | Sign-in A4 to A7 | FUTURE 7 |
| 36 | Book answer quality Q0 to Q9 | RAG roadmap |
| 37 | Agents, traces replay, compute worker tasks | FUTURE 9 to 11 |
| 38 | Co-teachers, several classes, Hindi portal, growth (gallery, demo class) | Beta L2, L3, L7 |
| 39 | Housekeeping: old deploy key path (O5), pypdf watch (O4), cold starts (O1), custom-domain IaC (O9) | FUTURE 12 |

### 8.4 Already done (do not rebuild)

App baseline A to G (shell, legal, SEO, `/report`, account pages, forms, owner page, guides), new-version bar and API compatibility rule (U1, U2), lead card L1, master token M1 and M2, Playground G1 to G4 with class-wide choices, AWS extras R1 to R4, Studio book originals, kit build fix (PR #38). All merged on `main`; **none yet applied to the live platform**. Earlier and live: alarms, budget e-mail, point-in-time recovery, S3 versioning, export/import, signed releases, CodeQL, Scorecard, per-student switches.

## 9. Honest opinion on the owner's two ideas

**"Kit phase 2 first, Play and infra about a week later": agree, with two changes.**

- *Why it is right:* every kit change reaches every student through the sync, and each one after the beta starts means churn in projects students are actively building. Changing the backbone now, while there are only test students, is the cheapest it will ever be. Play also depends on the kit (a TWA wraps the site as it is), so a better kit makes better Play apps.
- *Change 1: do not let the owner-side items wait.* Items 1, 2, 8 and 12 in section 8 are laptop or console work that does not collide with kit PRs, and two of them have lead time (AWS answers a Lambda limit request in about a day; the first live `apply` always finds bugs). Start them this week, in parallel.
- *Change 2: apply 2.20.0 before stacking 2.21.0 on it.* Five features are merged but untested live. Putting kit phase 2 on top without one live run means a bug found later could be in either layer. One `plan`/`apply` and the app baseline test guide first (about a day), then kit 2A.

**"Critical = student facing; Medium/Low = small things, infra, teacher side": mostly agree, with a sharper test.**

The useful test is *"who is hurt, and how badly, if it is missing at beta"*, not *"which side of the code is it on"*. Under that test some infra and teacher items are Critical because the harm lands on students: the Lambda limit ("busy" in the first lesson), the Free plan and the cost brake (the account stops and every student site goes dark), privacy for minors (students are the people whose data it is, and the DPDP duties are binding from about May 2027), the abuse path (a student's public site with bad content, or a lead form full of spam), and the teacher lockout (one wrong-password student blocks the whole class). Pure teacher conveniences (bulk tokens, audit log, settings pages), growth items and Play itself are rightly Medium or Low.

## 10. Risks

| Risk | Mitigation |
|---|---|
| React 19 / Vite 8 break an older student app | Upgrade is in the kit only; `.kit-backup/` keeps old files; `check` warns on removed React APIs; test an upgraded 2.19 app in CI |
| Our own components look worse than shadcn to students who have seen it | Spend real design time on tokens; offer the Modern UI add-on for those who want it |
| AI editors keep writing Tailwind anyway | AGENTS.md and the design-system skill say what to use; `check` warns when Tailwind classes appear without the add-on; evals measure it |
| Shared JSON Schema subset is too limited | Document the subset, refuse unknown keywords loudly; Zod add-on for richer frontend rules |
| One week is not enough | 2A split already marked (section 7); K4 and K6 can slip a week without harm |
| More kit code to maintain | Every new file is under about 100 lines, tested, and replaces code students would otherwise write badly many times |

## 11. Decisions for the owner

| # | Question | Recommended default |
|---|---|---|
| K-D1 | Default look: our own tokens and components in the core, with Tailwind + shadcn as an add-on; or Tailwind + shadcn as the default? | **Own tokens and components in the core, Tailwind + shadcn as an add-on** (no extra packages for every student, fully kit-managed) |
| K-D2 | Router: extend our own, or switch to React Router 7? | **Extend our own** (params, lazy pages); revisit if the evals show AI editors misuse it |
| K-D3 | Shared schemas: JSON Schema subset (no package), or Zod in the frontend generating JSON for the backend? | **JSON Schema subset in core, Zod as an add-on** |
| K-D4 | TypeScript 7 now or after one term? | **After one term**; React 19 + Vite 8 now |
| K-D5 | Should failing student tests block `npm run check` (and so the GitHub deploy)? | **Warn during the beta, block after** |
| K-D6 | Front-end error reports to the student's own logs (K11)? | **Yes, off by default, the student switches it on**, no personal data |
| K-D7 | Sequencing: kit 2A this week with the owner-side items in parallel, and one live apply of 2.20.0 first? | **Yes** (section 9) |
| K-D8 | Two languages in the core: English + Hindi for the standard pages? | **Yes** in phase 2B |
| K-D9 | Close Dependabot PR #1 and replace it with the hand-made K1 PR? | **Yes** (it also jumps TypeScript to 7, which K-D4 holds back) |

## 12. Sources (checked 2026-12-12)

- Vite 8 announcement (12 March 2026, Rolldown, plugin-react 6, `server.forwardConsole`): [vite.dev/blog/announcing-vite8](https://vite.dev/blog/announcing-vite8); migration guide: [vite.dev/guide/migration](https://vite.dev/guide/migration)
- TypeScript 7.0 (Go-native, 8 July 2026): [devblogs.microsoft.com](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), [InfoQ](https://infoq.com/news/2026/08/typescript-7-released/)
- React 19 upgrade guide and actions: [react.dev](https://react.dev/blog/2024/04/25/react-19-upgrade-guide)
- shadcn/ui adds React Aria as a base (July 2026; Base UI default): [ui.shadcn.com changelog](https://ui.shadcn.com/docs/changelog/2026-07-react-aria); comparison of shadcn, Radix, Base UI: [DEV](https://dev.to/jake_kim_bd3065a6816799db/shadcnui-vs-radix-ui-vs-base-ui-2026-the-complete-react-component-library-comparison-p0m)
- Zod 4, Zod Mini and Valibot sizes, `z.toJSONSchema()`: [PkgPulse](https://www.pkgpulse.com/guides/valibot-vs-zod-v4-2026)
- TanStack Query vs SWR: [PkgPulse](https://www.pkgpulse.com/guides/tanstack-query-vs-swr-2026); TanStack Router vs React Router: [Vercel](https://vercel.com/i/tanstack-router-vs-react-router)
- Vitest 4 browser mode: [vitest.dev blog](https://main.vitest.dev/blog/vitest-4), [InfoQ](https://www.infoq.com/news/2025/12/vitest-4-browser-mode)
- Linters: [Biome vs oxlint vs ESLint](https://tech-insider.org/eslint-vs-biome-vs-oxlint-2026/)
- i18n options: [Tolgee comparison](https://tolgee.io/blog/react-i18n-libraries-comparison), [Paraglide](https://github.com/opral/paraglide-js)
- Supply chain: [pnpm on Shai-Hulud and defences](https://pnpm.io/blog/2025/12/05/newsroom-npm-supply-chain-security), [npm `min-release-age` (npm 11.10)](https://socket.dev/blog/npm-introduces-minimumreleaseage-and-bulk-oidc-configuration), [Dependabot cooldown to match](https://dev.classmethod.jp/en/articles/npm-min-release-age-dependabot-cooldown/)
- AGENTS.md under the Agentic AI Foundation: [Linux Foundation](https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation), [InfoQ](https://www.infoq.com/news/2025/12/agentic-ai-foundation)
- Repository facts: `starter/template/`, `starter/rules/AGENTS.md`, `tools/addons/catalog.json`, `HANDOFF.md`, `docs/FUTURE.md`, open PR list on GitHub.
