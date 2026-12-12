# Student kit phase 2: what is built

> The plan and the reasons are in [future/KIT_PHASE2_PLAN.md](future/KIT_PHASE2_PLAN.md). This page says what each step added, for maintainers and for the AI rules. Kit version: 2.20.0 (unreleased); no AWS change.

**Rule for kit maintainers:** code in `frontend/src/platform/` is replaced in every app by the kit sync, but an app's `frontend/package.json` is the student's own, so older apps may still be on React 18. Kit-managed code must build on React 18 **and** 19 (no `useActionState`, `use()`, or React 19-only types such as `useRef()` without an argument).

## K1. Toolchain

- React 19.3, Vite 8, `@vitejs/plugin-react` 6 in `starter/template/frontend/package.json` and its lockfile. TypeScript stays `~5.9` (plan decision K-D4: TypeScript 7 after one term).
- `frontend/.npmrc` (kit-managed; kept as `npmrc.txt` in the source because npm never packs `.npmrc`): `ignore-scripts=true`, `save-exact=true`, `fund=false`. Install scripts are how the 2025 npm worms spread; the kit's own packages need none. npm's `min-release-age` is not set, because npm 10 (bundled with Node 22) warns on every command about an unknown setting; the lockfile and the add-on catalogue pin versions instead, and Dependabot waits 3 days (`cooldown`) before proposing a version.
- `npm run check`: `react-old` warns when `frontend/package.json` asks for React below 19 and gives the one command that moves the app up; `react-removed-api` names a file that uses `ReactDOM.render`/`hydrate`/`unmountComponentAtNode`, `findDOMNode`, `propTypes` or a string ref.
- Tests: `tests/test_kit_phase2.mjs`.

## K2. Design tokens and components

- `frontend/src/platform/tokens.css`: colours (with `light-dark()`, following the theme switch), type scale, 4-pixel spacing, radius, shadow, focus ring, motion (zero for reduced motion). The four older variables (`--app-accent`, `--app-radius`, `--app-border`, `--app-danger`) still work and the tokens follow them. Base styles for plain elements use `:where()`, so any rule in the student's `styles.css` wins.
- `frontend/src/platform/components/`: `Button`, `ButtonLink`, `Input`, `Textarea`, `Select`, `Checkbox`, `Switch`, `Card`, `Stack`, `Row`, `Grid`, `Alert`, `Badge`, `Spinner`, `Skeleton`, `EmptyState`, `Dialog` (native `<dialog>`), `Tabs` (arrow keys), `Img` (lazy, sized, `alt` required). No package; each file is short and documented with an example. Exported from `./platform`.
- `/_kit` (only in `npm run dev`; a separate file the published app never loads) shows every component; the shell's header, footer, toasts and confirm dialog now use the tokens. The starter's home page and `styles.css` use them (new apps only; `styles.css` is the student's own).
- Checked: axe-core finds no violation on `/_kit` and `/` in light and dark; the platform folder type-checks with React 18 types too.
- AGENTS.md: build pages from these components, change the look with tokens, give every list a loading, empty and error state.

## K3. One schema per data shape, shared by the page and the backend

- `backend/schemas/<name>.json`: a documented subset of JSON Schema (type, properties, required, additionalProperties false, title, description, default, examples, minLength, maxLength, pattern, format email/url/date/date-time, minimum, maximum, enum, items, minItems, maxItems). An unsupported word is refused loudly everywhere.
- Three validators, one behaviour: `src/platform/schema.ts` (page), `student/class_schema.py` and `student/class_schema.mjs` (backend helpers, copied into the kit and kit-managed). `tests/test_class_schema.mjs` runs the shared cases in `tests/fixtures/schema_cases.json` through all three and requires the same problems in the same words.
- Backend: `class_schema.validate("note", body)` and `class_schema.problem_response(problems)` (400, `{error: "invalid", message, fields}`); the starter's `/notes` route uses it (Python and Node).
- Page: `import note from '@schemas/note.json'` (alias in `vite.config.ts`, `paths` in `tsconfig.json`; both are the student's files, so only new apps have them), `validate`, `fromForm`, and `useForm(schema, onValid)` (field errors, focus on the first wrong field). `ApiError.fields` carries the backend's field problems.
- `npm run types` (`tools/types.mjs`) writes `src/types.gen.ts`, one type per schema.

## K4. Loading data and the API address check

- `src/platform/data.ts`: `useApi(path)` (loading, error, data, reload; a 30-second cache per address so going back shows data at once), `useSend(method, path, { reload })` (busy, error, field problems), `reloadApi(...)`.
- The starter's home page has a "Save a note" card that uses the schema, `useForm`, `useSend` and `useApi` with skeleton, empty and error states: the model for AI editors.
- `npm run check`: `schema-invalid` (error) for a schema the helpers cannot read; `types-stale` (warning) when `types.gen.ts` is older than a schema; `api-route-unknown` (warning) when the page calls `/api/...` with an address no backend code mentions (helper prefixes such as `/forms/` and the platform's `/_jobs/` count).

## K5. Backend route table and JSON logs

- New single-source helpers `student/class_app.py|.mjs` (copied to `backend/` and `variants/node-backend/`): `app = App()`, `@app.get("/notes/{id}")`, `@app.post("/notes", schema="note", status=201)`, `signed_in=True` (Node `signedIn: true`). A handler gets `req` (method, path, params, query, body, user, request id) and returns a dict/list, `reply(status, data)`, a tuple (Python), nothing (204) or a full answer.
- One error shape everywhere: `HttpError` (status and message), bad JSON 400 `bad_json`, schema 400 `invalid` with `fields`, wrong method 405 with `Allow`, `StorageError`/`AiError` 503 with their own message, anything else 500 `server_error` with a short code from the request id (logged; the visitor never sees the exception). Every answer has `x-request-id`. `app.handle(event)` returns nothing for an address with no route, so older `if` routes after it keep working. A route naming a missing schema fails when the backend starts.
- New `class_log.py|.mjs`: one JSON line per message (`time`, `level`, `msg`, fields), fields named like a secret shown as `[hidden]`, values cut to 300 characters, `debug` only with `LOG_LEVEL=debug`; `error` inside `except` adds the error type and the file and line. Requests slower than 3 s log a warning.
- The starter's `/health`, `/hello`, `/echo`, `/ask` and `/notes` use the table (Python and Node); `/private` stays an `if` route because the sign-in add-on inserts it into older apps in that shape. AGENTS.md "Backend routes" replaces the two "Backend pattern" sections.
- Tests: `tests/test_class_app.mjs` runs 17 requests through both languages and checks identical bodies, the log lines and the start-up schema check.

## K6. Tests a student can run

- `npm test` (`tools/test.mjs`, managed script): the backend with Python `unittest` (`backend/tests/test_*.py`) or `node --test` (`backend/tests/*.test.mjs`), the page with Vitest (`frontend/src/**/*.test.ts(x)`). `-- --backend` / `-- --frontend`. A plain summary; exit 1 on a failure. Missing Python, an app without Vitest (older apps) or no tests yet is reported as skipped with the one command that fixes it.
- Examples: `backend/tests/test_app.py` and `variants/node-backend/tests/app.test.mjs` (health, a 400 with the field problem, a saved note listed, 404), each with its own temporary storage folder; `frontend/src/notes.test.tsx` (the shared schema, a field error wired for screen readers, a button) rendered with `react-dom/server`, so no DOM package is needed. Vitest 5 is a frontend devDependency.
- Backend tests are never uploaded (`portal-deploy.mjs` skips `backend/tests/` and the local storage folders).
- The kit's GitHub Action and the Playground workflow run `npm test` after installing packages, as a warning only (decision K-D5: warn first, block after a term).
- `vite.config.ts` imports JSON with `with { type: 'json' }` (Vite 8's warning is gone).
