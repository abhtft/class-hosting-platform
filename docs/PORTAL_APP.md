# The new portal app

The teacher and student portal, rebuilt as one React app beside the classic pages (plan: the Claude Doc "Teacher and student portal UI upgrade plan", all 22 decisions agreed).

- **Where it lives:** sources in `portal/`, built into `web/app/`. The build is **committed**, so a teacher who installs or upgrades never runs a build: `portal-publish` uploads `web/app/**` as `app/...` next to the classic pages. Open it at `<portal>/app/index.html`.
- **Stack:** Vite, React 19, TypeScript, Tailwind CSS 4 on the kit's design tokens (`starter/template/frontend/src/platform/tokens.css`, the same tokens student apps use), Radix primitives in the shadcn/ui style, Recharts for charts, TanStack Table, dnd-kit, cmdk (Ctrl+K), lucide icons, date-fns. Neutral greys with a graphite primary; never blue.
- **Classic pages are being retired** (Claude Doc "Retire the classic portal: bugs and plan"): every plain address opens the new portal (see "Classic pages"). Screens that have no native version yet show the classic screen inside the new shell, in a same-origin frame (`LegacyFrame`), so every part of the classic page is reachable from the new one from day one.

## Embed mode of the classic pages (`web/embed.js`)

`teacher.html?embed=<tab>` or `teacher.html?embed=drawer&id=<project id>`, and `student.html?embed=<card ids>` (or `all`):

- the page hides its own header, tabs and summary tiles (the new shell has them), takes the portal's theme (`&theme=light|dark`),
- opens on the tab (or the project's panel) that was asked for,
- tells the portal its height (`portal-embed-height`), that something changed (`portal-embed-changed`, the portal then refreshes its own numbers), that its panel closed (`portal-embed-close`) and that the session ended (`portal-embed-signed-out`: the portal shows its own sign-in, never the classic form). Messages are same-origin only.
- takes the portal's look: zinc greys and a graphite primary (the classic blue is never shown inside the portal), light or dark as the portal says.

Without `?embed` nothing changes.

## Classic pages (`web/portal-switch.js`)

`index.html`, `teacher.html` and `student.html` run `portal-switch.js` first in their head, before anything draws. It hides the page and opens the new portal (`app/index.html#/`, `#/admin` or `#/workspace`), whatever the query or hash, and removes an old saved classic choice (`localStorage` `portal-choice`). `?portal=` no longer picks a portal.

- **Google sign-in (owner, admins and users):** Google returns to `student.html?code=&state=` (the one return address the sign-in service knows). The switch passes only `code`, `state` and `error` on to `app/index.html?…#/signin`, and the new portal finishes it (`portal/src/lib/google.ts`, `pages/GoogleReturn.tsx`), takes the code out of the address and opens the admin console (owner, admins) or My projects (users, `session-user`).
- **Old links:** `student.html?preview=1` opens the user view (`#/workspace?preview=1`), `student.html?github=connected` opens My projects.
- **Still on the classic page:** only `?embed` (the screens shown inside the portal, until phases 3 to 5 replace them).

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
| Inbox | step 3; review panels classic retire, phase 4 | every request and open feedback, oldest first, chips per kind (`?kind=`); answers on the row; **Review…** opens a native side panel for Make live, AWS extras, Approve with changes and report takedowns |
| Projects | step 4 | cards or table, kit status badges (`Kit behind`, `Development kit`), search, filter and sort in the address (`?q=&filter=&sort=&view=`); bulk extend, offline, online, CSV; New project with the token; a project's details popup over the list at `#/admin/projects/<id>`: token, public address, Make live, build levels, people and every feature switch, meter and edit form (native since classic retire, phase 4) |
| Leads | step 2 | numbers, funnel, 30-day trend, sources; board (drag or menu to change status) and table (sort, bulk status, tag, delete); a lead's panel at `#/admin/leads/<id>`; exports, card notice, delete a person everywhere |
| Insights | step 5 | overview with four numbers, projects by state (click to filter Projects), last deploy, AI answers per day; Usage as meters; Storage and Traces native since classic retire, phase 5 (`#/admin/insights/<tab>`, Traces takes `?slug=&day=`) |
| Settings | step 5 | one page of setting areas in three groups (filtered by owner/admin role when `StaffEnabled` is on, including `Admins` and `Version and updates`); each area at `#/admin/settings/<area>`, native since classic retire, phase 5 (Google, Admins, Team files, Requests and AWS extras, Feedback, Storage, Exports, Worker, Version) |
| Library | classic retire, phase 5 | shelves and books: New shelf, Add books (straight to storage, then read), Remove |
| User: My projects | classic retire, phase 2 | Google sign-in; the projects shared with the account (start-here panel, Open, Make live and Undo, token show, copy and renew, Playground), requests waiting (Withdraw), shared team files (Ask to join), ask for a new project, earlier answers (`#/workspace/projects`) |
| User: user view | classic retire, phase 2 | the owner's **User view** opens `#/workspace?preview=1` in a new tab; the session comes by message from the admin console's tab; a banner says it is a preview and **Sign out** ends it |
| User: Overview | step 6 | token sign-in or Google (My projects); address, state, time used, Your kit card (`npm run kit update` + Update PR link), notices, Ask for more time, next steps |
| User: Publish | classic retire, phase 3 | the publish steps from the project's state, **Upload your site** (folder or .zip, checks, progress, preview-first confirm) and **Start here** (progress list, starter kit, editor command, GitHub repository and downloads) |
| User: Leads and feedback | classic retire, phase 3 | lead numbers, 14-day chart, sources, latest leads (masked); visitor feedback (Mark done, Reopen, CSV) while the project has it |
| User: Settings | classic retire, phase 3 | My settings and requests (table, Request change), Custom domain (steps, DNS records, name without www), Backend (upload, meters, variables, AI, storage, logs) and Playground |

No screen of the new portal shows a classic page. Phase 6 removes the classic pages themselves. The budget (`tests/test_portal_app.mjs`): the scripts the first page loads stay under 650 KB, all scripts together under 1600 KB, styles under 80 KB. Screens with charts are loaded on first visit (`React.lazy`).

The local preview (`tests/dev_server.py`) seeds 48 made-up leads on the demo sites alice and bob, so the Leads screens have data.

## House rules (checked by `tests/test_portal_app.mjs`)

- **Words:** every word a person reads is in `portal/src/lib/strings.ts`. `VERBS` is the glossary: one word per action, everywhere.
- **Formats:** numbers and dates through `portal/src/lib/format.ts` (Indian formats: 1,23,456 and 16 Dec 2026).
- **No inline styles**, except a value computed at run time, marked `inline-style-ok: <why>`.
- **No blue.** Colours come from the tokens.
- **Undo, not "are you sure?":** an action shows at once and reaches the server after a few seconds (`withUndo`), so even a delete can be undone in that time; only an action that reaches beyond the screen at once (such as deleting a person's details on every site) asks first.
- **Addresses:** every screen has a hash link (`#/admin/leads/<id>` for the owner and admins, `#/workspace/...` for users), so reload, back and sharing work. Links from before the business rename (`#/teacher/...`, `#/student/...`) open the same screen at the new address.
- **Development-only style guide:** `#/ui` in `npm run dev` shows every building block in both themes.
