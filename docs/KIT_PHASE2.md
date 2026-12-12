# Student kit phase 2: what is built

> The plan and the reasons are in [future/KIT_PHASE2_PLAN.md](future/KIT_PHASE2_PLAN.md). This page says what each step added, for maintainers and for the AI rules. Kit version: 2.20.0 (unreleased); no AWS change.

**Rule for kit maintainers:** code in `frontend/src/platform/` is replaced in every app by the kit sync, but an app's `frontend/package.json` is the student's own, so older apps may still be on React 18. Kit-managed code must build on React 18 **and** 19 (no `useActionState`, `use()`, or React 19-only types such as `useRef()` without an argument).

## K1. Toolchain

- React 19.3, Vite 8, `@vitejs/plugin-react` 6 in `starter/template/frontend/package.json` and its lockfile. TypeScript stays `~5.9` (plan decision K-D4: TypeScript 7 after one term).
- `frontend/.npmrc` (kit-managed; kept as `npmrc.txt` in the source because npm never packs `.npmrc`): `ignore-scripts=true`, `save-exact=true`, `fund=false`. Install scripts are how the 2025 npm worms spread; the kit's own packages need none. npm's `min-release-age` is not set, because npm 10 (bundled with Node 22) warns on every command about an unknown setting; the lockfile and the add-on catalogue pin versions instead, and Dependabot waits 3 days (`cooldown`) before proposing a version.
- `npm run check`: `react-old` warns when `frontend/package.json` asks for React below 19 and gives the one command that moves the app up; `react-removed-api` names a file that uses `ReactDOM.render`/`hydrate`/`unmountComponentAtNode`, `findDOMNode`, `propTypes` or a string ref.
- Tests: `tests/test_kit_phase2.mjs`.
