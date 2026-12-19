# The new portal app

The teacher and student portal, rebuilt as one React app beside the classic pages (plan: the Claude Doc "Teacher and student portal UI upgrade plan", all 22 decisions agreed).

- **Where it lives:** sources in `portal/`, built into `web/app/`. The build is **committed**, so a teacher who installs or upgrades never runs a build: `portal-publish` uploads `web/app/**` as `app/...` next to the classic pages. Open it at `<portal>/app/index.html`.
- **Stack:** Vite, React 19, TypeScript, Tailwind CSS 4 on the kit's design tokens (`starter/template/frontend/src/platform/tokens.css`, the same tokens student apps use), Radix primitives in the shadcn/ui style, Recharts for charts, TanStack Table, dnd-kit, cmdk (Ctrl+K), lucide icons, date-fns. Neutral greys with a graphite primary; never blue.
- **Classic pages stay.** `teacher.html` and `student.html` keep working (open them with `?classic`, or see "Switching over"). Screens that have no native version yet show the classic screen inside the new shell, in a same-origin frame (`LegacyFrame`), so every part of the classic page is reachable from the new one from day one.

## Embed mode of the classic pages (`web/embed.js`)

`teacher.html?embed=<tab>` or `teacher.html?embed=drawer&id=<project id>`, and `student.html?embed=<card ids>` (or `all`):

- the page hides its own header, tabs and summary tiles (the new shell has them), takes the portal's theme (`&theme=light|dark`),
- opens on the tab (or the project's panel) that was asked for,
- tells the portal its height (`portal-embed-height`), that something changed (`portal-embed-changed`, the portal then refreshes its own numbers) and that its panel closed (`portal-embed-close`). Messages are same-origin only.

Without `?embed` nothing changes.

## Switching over (`web/portal-switch.js`)

Which portal a plain address (`index.html`, `teacher.html`, `student.html`) opens is decided before the page draws:

| Who | How | What they get |
|---|---|---|
| Everyone, by default | nothing | The new portal (`/app/`) (`web/portal-default.js` says `new`) |
| One browser, going back | **Classic page** in the new portal's account menu, or `?portal=classic` | The classic pages from then on, in that browser |
| The same browser, returning | **Try the new portal** on a classic page, or `?portal=new` | The new portal again |
| Override | Publish with `PORTAL_NEW_DEFAULT=0 node admin.mjs portal-publish` | Reverts the default to classic for every browser that has not picked |

Never moved, whatever the choice: Google and GitHub sign-in returns (any query), screens shown inside the new portal (`?embed`), the teacher's student view (`?preview`), `?classic` (one visit), deep links with a hash, and a student signed in with Google while on Google Home (`student.html` without an opened project session). The classic pages are kept underneath because the new portal still opens several settings/embed screens inside frames and Google Student Home runs on `student.html`.

## Working on it

```bash
cd portal
npm ci
python3 ../tests/dev_server.py        # the real Lambda code with in-memory AWS, port 8777 (teacher / teacher-pass-123)
npm run dev                           # http://localhost:5173/  (talks to the dev server for /api and the classic pages)
npm test                              # unit tests and a render of every screen (vitest, jsdom)
npm run e2e                           # browser tests: navigation, accessibility (axe), screenshots (Playwright)
npm run build                         # builds web/app/ and stamps web/app/build.json; commit web/app/ with your change
```

`node tests/run.mjs` (no npm install needed) fails when `web/app/` is older than its sources, when a built file would not be published, when the bundle grows past its budget, or when a house rule is broken.

## Screens

| Section | Native since | What it shows |
|---|---|---|
| Home | step 3 | four numbers, release update card when newer version is out, the five oldest requests, projects ending soon, recent deploys, new leads over 14 days, first-run checklist |
| Inbox | step 3 | every request and open feedback, oldest first, chips per kind (`?kind=`); answers on the row; extras, project changes and report takedowns open the classic screen in a side panel |
| Projects | step 4 | cards or table, kit status badges (`Kit behind`, `Development kit`), search, filter and sort in the address (`?q=&filter=&sort=&view=`); bulk extend, offline, online, CSV; New project with the token; a project's details popup over the list at `#/admin/projects/<id>` with the classic project panel below |
| Leads | step 2 | numbers, funnel, 30-day trend, sources; board (drag or menu to change status) and table (sort, bulk status, tag, delete); a lead's panel at `#/admin/leads/<id>`; exports, card notice, delete a person everywhere |
| Insights | step 5 | overview with four numbers, projects by state (click to filter Projects), last deploy, AI answers per day; Usage as meters per student; Storage and Traces tabs keep the classic screens (`#/admin/insights/<tab>`) |
| Settings | step 5 | one page of setting areas in three groups (filtered by owner/admin role when `StaffEnabled` is on, including `Admins` and `Version and updates`); each area at `#/admin/settings/<area>` with the classic screen below |
| Library | step 5 | heading and description over the classic library screen |
| Student: Overview | step 6 | token sign-in (Google sign-in on the classic page); address, state, time used, Your kit card (`npm run kit update` + Update PR link), notices, Ask for more time, next steps |
| Student: Publish | step 6 | the publish steps from the project's state, then the classic GitHub, upload and guide cards (`embed=github,deploy,guide`) |
| Student: Leads and feedback | step 6 | lead numbers, 14-day chart, sources, latest leads (masked); visitor feedback card when on |
| Student: Settings | step 6 | the classic settings, domain, backend and playground cards (`embed=settings,domain,backend,playground`) |

Every other section still shows the classic screen in a frame. The budget (`tests/test_portal_app.mjs`): the scripts the first page loads stay under 650 KB, all scripts together under 1600 KB, styles under 80 KB. Screens with charts are loaded on first visit (`React.lazy`).

The local preview (`tests/dev_server.py`) seeds 48 made-up leads on the demo sites alice and bob, so the Leads screens have data.

## House rules (checked by `tests/test_portal_app.mjs`)

- **Words:** every word a person reads is in `portal/src/lib/strings.ts`. `VERBS` is the glossary: one word per action, everywhere.
- **Formats:** numbers and dates through `portal/src/lib/format.ts` (Indian formats: 1,23,456 and 16 Dec 2026).
- **No inline styles**, except a value computed at run time, marked `inline-style-ok: <why>`.
- **No blue.** Colours come from the tokens.
- **Undo, not "are you sure?":** an action shows at once and reaches the server after a few seconds (`withUndo`), so even a delete can be undone in that time; only an action that reaches beyond the screen at once (such as deleting a person's details on every site) asks first.
- **Addresses:** every screen has a hash link (`#/admin/leads/<id>` for the owner and admins, `#/workspace/...` for users), so reload, back and sharing work. Links from before the business rename (`#/teacher/...`, `#/student/...`) open the same screen at the new address.
- **Development-only style guide:** `#/ui` in `npm run dev` shows every building block in both themes.
