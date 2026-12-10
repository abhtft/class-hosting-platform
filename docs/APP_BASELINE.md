# The app baseline: the standard frame every student app has

Kit 2.20.0. The design and the reasons are in [future/APP_BASELINE_PLAN.md](future/APP_BASELINE_PLAN.md). This guide describes what is built. It is an add-on to the kit: nothing that existed before was removed or changed, and an app that never asked for the baseline (no `appBaseline` in `platform.json`) is not checked.

## What an app gets (phase A, the shell)

Every app made from the kit starts with a **shell**: the frame around its pages.

| Part | What it does |
|---|---|
| Header | App name and logo (links home), the links from `site.json`, the app's own buttons (sign-in bar, Feedback), a light/dark/system switch. `"header": "none"` hides it; the footer stays |
| Footer | Help, any extra links, the app name and contact e-mail |
| Skip link and `main` | "Skip to the content" for keyboard users; one `<main id="main">` that takes the focus after each page change |
| Routes | A tiny History-API router (`Router`, `Link`, `Routes`, `useRouter`): every page has its own address, Back works, a reload on `/help` works (the platform serves `index.html` for any address without a file ending) |
| Page not found | An unknown address shows it, with `noindex` so search engines leave it out (a real 404 status comes with phase C) |
| Crash screen | A page that crashes shows a calm message with **Try again** and **Report this problem**; nothing is sent unless the visitor presses Report (it goes to the app's feedback: the page address and the error text) |
| Messages | `useToast()`: "Saved", "Could not save" (errors are announced to screen readers) |
| Confirm | `useConfirm()`: an accessible dialog (Escape cancels, focus stays inside, the safe button has the focus) for anything that cannot be undone |
| Theme | `light`, `dark`, or match the device; kept in the browser, applied before the first paint |
| Page titles | `usePageMeta()`; `<Routes>` sets "Page · App name" and the description for each page |

## Where things live

```
frontend/src/platform/   platform files (managed: a kit update keeps them current; do not edit)
frontend/src/site.json   the app's own details: name, description, language, contact e-mail, audience, header, nav, footer
frontend/src/App.tsx     the app's pages and routes
```

`site.json` fields: `name`, `tagline`, `description`, `language`, `contactEmail`, `audience.under18`, `header` (`"default"` or `"none"`), `nav` (list of `{label, path}`), `footer` (extra `{label, path}` links).

Add a page: add a route in `App.tsx` (`{ path: '/about', title: 'About', element: <About /> }`) and, if it belongs in the header, a link in `site.json`. A path ending `/*` matches everything below it. Change the look with the CSS variables `--app-accent`, `--app-radius`, `--app-border`, `--app-danger` in your own `styles.css`.

## What `npm run check` does

For an app with `"appBaseline": true` in `platform.json` (new apps have it; the add-on sets it):

| Result | Level | Meaning |
|---|---|---|
| `baseline-shell` | **error** (blocks the deploy) | `App.tsx` does not use `<AppShell>`, or `src/platform/` is missing |
| `baseline-404` | **error** | no `<Routes>` and no `<NotFound>`: an unknown address would show a wrong page |
| `baseline-site-json` | warning | `site.json` is missing or is not valid JSON |
| `baseline-site-name` | warning | `site.json` still has the starter's name "My class project" |

The owner chose "block a short core list, warn for the rest" (D1). More core items arrive with the later phases.

## An app made before kit 2.20.0

1. `npm run platform -- update --apply` (brings `src/platform/`).
2. `npm run addons -- add app-baseline` (or the AI editor's `add_addon`). It adds `src/site.json`, sets `appBaseline`, and wraps the old page in `<AppShell>` as the home route.
3. Change the old page's outer `<main>` to a `<div>` (the shell has the one `<main>`), move the old Help toggle into a `/help` route, split other screens into routes, then `npm run check`.
4. `npm run addons -- remove app-baseline` takes the edits out (lines you changed are kept); the kit's own shell files stay.

## For the AI editor

`AGENTS.md` has a section "The app baseline": keep the app inside `<AppShell>`, add pages as routes, never write a second header, footer, 404, theme switch or toast system, fill in `site.json` from `SPEC.md`, ask before removing a baseline part.
