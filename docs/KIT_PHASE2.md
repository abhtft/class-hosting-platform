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
