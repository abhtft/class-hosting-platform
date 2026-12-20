# The new portal app

The owner and user portal, rebuilt as one React app (plan: the Claude Doc "Teacher and student portal UI upgrade plan", all 22 decisions agreed).

- **Where it lives:** sources in `portal/`, built into `web/app/`. The build is **committed**, so a teacher who installs or upgrades never runs a build: `portal-publish` uploads `web/app/**` as `app/...`. Open it at `<portal>/` (CloudFront redirects to `/app/`).
- **Stack:** Vite, React 19, TypeScript, Tailwind CSS 4 on the kit's design tokens (`starter/template/frontend/src/platform/tokens.css`, the same tokens student apps use), Radix primitives in the shadcn/ui style, Recharts for charts, TanStack Table, dnd-kit, cmdk (Ctrl+K), lucide icons, date-fns. Neutral greys with a graphite primary; never blue.
- **The only portal.** The classic pages are retired (Claude Doc "Retire the classic portal: bugs and plan", phases 1 to 6): every screen is native, there are no frames, and the classic scripts (`teacher.js`, `student.js`, `embed.js` and the screen scripts they loaded) are gone. CloudFront serves the new portal at `/` (below).
- **Shared plain modules** stay in `web/` because the new portal imports them through the `@web/...` alias and the tests run them without a browser: `inbox.js`, `cards.js`, `usage.js`, `updates.js`, `check.js`, `zip.js`, `backend-check.js`. `common.js`, `feedback.js`, `help.html`/`help.js`, `report.html`/`report.js`, `github.html`/`github_return.js` and `app-update.js` serve the pages that are still plain (Help, the user guide `guide.html`, Report a site, the GitHub return page, the update bar).
- **Help and Send feedback** are in the account menu on every screen (`components/shell/FeedbackDialog.tsx`, `lib/send-feedback.ts`): the same routes and body as the classic form, a screenshot by choosing or pasting, and, for a project's own session, the list of what it sent with the admins' replies.

## Addresses (`template.yaml` PortalFunction and `web/portal-switch.js`)

The CloudFront function in front of the portal bucket answers the old addresses with a redirect before any file loads (302, `cache-control: no-store`):

| Address | Goes to |
| --- | --- |
| `/`, `/index.html`, `/app` | `/app/` |
| `/admin`, `/teacher` | `/app/#/admin` |
| `/workspace` | `/app/#/workspace` |
| `/app/...​/` (a folder) | that folder's `index.html` |
| `/student` (and other clean addresses) | `/student.html` (as before) |

`index.html`, `teacher.html` and `student.html` stay as tiny forwarders (old bookmarks, the PWA start address, links in e-mails): each loads only `portal-switch.js`, which opens the new portal (`app/index.html#/`, `#/admin` or `#/workspace`) whatever the query or hash, and removes an old saved classic choice (`localStorage` `portal-choice`). Without JavaScript they show a link to the same place.

- **Google sign-in (owner, admins and users):** Google returns to `student.html?code=&state=` (the one return address the sign-in service knows). The switch passes only `code`, `state` and `error` on to `app/index.html?…#/signin`, and the new portal finishes it (`portal/src/lib/google.ts`, `pages/GoogleReturn.tsx`), takes the code out of the address and opens the admin console (owner, admins) or My projects (users, `session-user`). A sign-in started on the client leads screen (`#/leads`, purpose `leads`) goes back there instead.
- **Client leads screen (`#/leads`):** a business's own leads and nothing else (`pages/client/ClientLeads.tsx`, routes `/api/client/leads` in `lambda/lead_clients.py`): sign in with Google, then today's new leads, counts by status, Call and WhatsApp links, status and notes, filters and the owner's CSV export. See [LEADS.md](LEADS.md), "Client access".
- **Old links:** `student.html?preview=1` opens the user view (`#/workspace?preview=1`), `student.html?github=connected` opens My projects. `?embed` addresses forward like any other.
- **After an upgrade:** the CloudFront function changes with `template.yaml`, so it takes effect at the next plan and apply; until then the forwarders do the same job one step later.

## Working on it

```bash
cd portal
npm ci
python3 ../tests/dev_server.py        # the real Lambda code with in-memory AWS, port 8777 (teacher / teacher-pass-123)
npm run dev                           # http://localhost:5173/  (talks to the dev server for /api and the plain pages)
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

No screen of the new portal shows a classic page, and phase 6 removed the classic pages themselves. The budget (`tests/test_portal_app.mjs`): the scripts the first page loads stay under 650 KB, all scripts together under 1600 KB, styles under 80 KB. Screens with charts are loaded on first visit (`React.lazy`).

The local preview (`tests/dev_server.py`) seeds 48 made-up leads on the demo sites alice and bob, so the Leads screens have data.

## House rules (checked by `tests/test_portal_app.mjs`)

- **Words:** every word a person reads is in `portal/src/lib/strings.ts`. `VERBS` is the glossary: one word per action, everywhere.
- **Formats:** numbers and dates through `portal/src/lib/format.ts` (Indian formats: 1,23,456 and 16 Dec 2026).
- **No inline styles**, except a value computed at run time, marked `inline-style-ok: <why>`.
- **No blue.** Colours come from the tokens.
- **Undo, not "are you sure?":** an action shows at once and reaches the server after a few seconds (`withUndo`), so even a delete can be undone in that time; only an action that reaches beyond the screen at once (such as deleting a person's details on every site) asks first.
- **Addresses:** every screen has a hash link (`#/admin/leads/<id>` for the owner and admins, `#/workspace/...` for users), so reload, back and sharing work. Links from before the business rename (`#/teacher/...`, `#/student/...`) open the same screen at the new address.
- **Development-only style guide:** `#/ui` in `npm run dev` shows every building block in both themes.
