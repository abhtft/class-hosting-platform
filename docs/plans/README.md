# Feature plans for night runs

`tools/night.mjs` builds a feature from its plan. A row in the night sheet names its plan in the Plan column; for the platform the usual place is `docs/plans/<Label>.md`, for example `docs/plans/F-error-pages.md`. A picked row whose plan file is not on `develop` is skipped, and the morning report says so.

A plan file is the plan doc exported as Markdown: what to build, the decisions already taken, and the build steps in phases. A night run builds every unbuilt phase in one go and adds a "How to test" section, so take every decision before the plan is queued.

To add one: export the plan doc as Markdown, save it here under the feature's label, and merge it to `develop` with any PR. Remove any key, account id, domain or email first. Guide: [docs/NIGHT_RUNS.md](../NIGHT_RUNS.md).
