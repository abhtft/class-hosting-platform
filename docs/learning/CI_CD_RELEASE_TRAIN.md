# Guide 2: CI/CD and the release train

> **Zone: Learning.** Guide 2 of the weekly learning series (written 25 Dec 2026). It explains how a change travels from a branch to the live platform: the checks on every pull request, the two branches and two stacks, version numbers, signed releases, and the weekly rhythm. Guide 1 is [AWS_FOUNDATIONS.md](AWS_FOUNDATIONS.md). If this page and a reference page disagree, the reference page wins ([../ENVIRONMENTS.md](../ENVIRONMENTS.md), [../../HANDOFF.md](../../HANDOFF.md)).

**In one line:** *CI* (continuous integration) means every change is checked by machines before it joins the shared code. *CD* (continuous delivery) means the checked code is always ready to go live, and going live is a short, repeatable step. The *release train* is the timetable: work boards any day, but the train to prod leaves once a week, on Sunday.

The diagrams are PNG pictures. Under each one is the same idea as a numbered list. The pictures are made by [ci-cd/make-diagrams.mjs](ci-cd/make-diagrams.mjs) (run `node make-diagrams.mjs <folder>`).

## 1. From a change to live

![From a change to live](ci-cd/01-change-to-live.png)

1. **A branch** holds one feature. Its name carries the feature label, for example `claude/F-lead-capture`.
2. **A pull request** asks to add the branch to `develop`. CI runs its checks on it. Red means stop.
3. **`develop`** is where every finished change lands. Its version ends in `-dev` (today `3.2.0-dev`).
4. **The dev stack** gets `develop` when the owner runs `plan`, `apply` and `verify` on the laptop. Real AWS, test sites only.
5. **The release pull request** moves `develop` into `main`, normally on Sunday.
6. **`main`** holds only released code, each release tagged, such as `v3.1.0`.
7. **The prod stack** gets `main` when the owner runs `plan`, `apply` and `verify` again.

**Plain idea:** a change has to pass three gates (machine checks, a real dev install, a release decision) before a student or client sees it.

## 2. What CI checks on every pull request

![What CI checks on every PR](ci-cd/02-what-ci-checks.png)

1. **The trigger:** every pull request and every push starts the `CI` workflow (`.github/workflows/ci.yml`).
2. **Job `test`:** `cfn-lint` reads `template.yaml` for mistakes, `checkov` scans it for unsafe settings, then `node tests/run.mjs` runs the whole local suite (137 steps today) with no AWS account.
3. **Job `visit`:** builds the starter site and opens it in a real browser, also once with the lead card added, and reports what a visitor would hit.
4. **Job `portal`:** the portal app's type check, unit tests, a check that the committed build matches the source, and a browser test.
5. **All green:** only then should the pull request merge. Extra checks run on a timetable: **CodeQL** (code scanning, on pull requests to `main` and weekly) and **Scorecard** (supply-chain health, weekly), and **Dependabot** opens update pull requests every week.

**Why it matters:** an in-memory test missed a real bug in nearly every feature here (HANDOFF section 2), so CI is the floor, not the ceiling. The dev apply is the real test.

## 3. Two branches, two stacks

![Two branches, two stacks](ci-cd/03-branches-stacks.png)

1. **`develop`** is the default branch. Every feature pull request targets it.
2. **`main`** changes only through a release pull request (or a hotfix).
3. **The dev stack** `student-hosting-dev` runs `develop`. Its test sites start with `zz-`, because both stacks share the account's `sd-<site>` function names.
4. **The prod stack** `student-hosting` runs `main` and holds real students and clients.
5. **A hotfix** (`hotfix/<name>`) starts from `main`, goes straight to prod, and then `main` is merged back into `develop` so the fix is not lost.

## 4. How a version number moves

![How a version number moves](ci-cd/04-versions.png)

1. **On `develop`** the version is the next release plus `-dev` (`3.2.0-dev`). A `-dev` version can never be released.
2. **`node tools/promote.mjs`** turns it into `3.2.0` in every file that carries it, and opens the release pull request.
3. **After the merge** the same tool tags `main` as `v3.2.0`. From then on that version is frozen: a test fails if the released kit's content hash (`tests/kit-versions.json`) ever changes.
4. **`develop` moves on** to `3.3.0-dev`.

One number covers the platform, the student kit and the editor package, so "which kit goes with which portal" is never a question. Numbers follow the usual meaning: the last part for fixes (3.0.0 to 3.0.1), the middle for new features (3.0.1 to 3.1.0), the first for big changes (2.22.0 to 3.0.0).

## 5. A release you can trust

![A release you can trust](ci-cd/05-trusted-release.png)

1. **A tag** `v*` starts the `Release` workflow (`.github/workflows/release.yml`).
2. **Three refusals** come first: the tag must equal the `VERSION` file, its commit must be on `main`, and a `-dev` version is never released.
3. **The tests run again** on exactly the tagged commit.
4. **The build** makes `class-platform-teacher-<version>.tgz`, a copy without the version in its name, and `sha256sums.txt`.
5. **Prove and sign:** a build provenance attestation says "this file was built by this workflow from this commit", and Sigstore's `cosign` adds a signature bundle for each file.
6. **The GitHub Release** holds the files. Anyone can check them ([../../SECURITY.md](../../SECURITY.md) says how).

**Plain idea:** a teacher who downloads the package can prove it came from this repository's workflow and was not changed on the way.

## 6. The release train, one week

![The release train, one week](ci-cd/06-the-week.png)

1. **Monday to Saturday:** pull requests merge into `develop` when CI is green. Night runs open **draft** pull requests for review in the morning ([../NIGHT_RUNS.md](../NIGHT_RUNS.md)).
2. **Any day a batch is ready:** the owner applies `develop` to dev and runs that batch's checklist with `zz-` sites.
3. **Thursday night:** the docs run folds the week's HANDOFF sections into one Sunday section ([../DOC_MAINTENANCE.md](../DOC_MAINTENANCE.md)).
4. **Sunday:** the release pull request merges only if CI is green, dev runs the latest `develop`, `verify` passed on dev and the checklist passed. Then the owner applies `main` to prod.
5. **Emergencies only:** a hotfix, any day.

**This week is different:** Sunday 27 Dec is the move to the new AWS account, so the "prod apply" is the `transfer` ([../DEPLOY_CHECKLISTS.md](../DEPLOY_CHECKLISTS.md) section 5).

## How this platform does it (real names)

| Idea | In this project |
|---|---|
| CI workflow | `.github/workflows/ci.yml`: jobs `test`, `visit`, `portal` |
| Security scans | `codeql.yml`, `scorecard.yml`, `checkov` in CI, Dependabot (`.github/dependabot.yml`) |
| Branches | `develop` (default, dev stack), `main` (released, prod), `hotfix/<name>`; rules in [../ENVIRONMENTS.md](../ENVIRONMENTS.md) |
| Feature labels | `F-<label>` in the branch name and pull request title, one row in `FEATURES.md` |
| Version files | `VERSION`, `teacher-mcp/package.json`, `starter/mcp/package.json`, `starter/template/platform.json` (a test checks they agree) |
| Release tool | `node tools/promote.mjs` (release, tag, next `-dev`) |
| Release workflow | `.github/workflows/release.yml`: checks, tests, build, attestation, GitHub Release, `cosign` signatures |
| Deploy | not in CI: the owner runs `node setup.mjs plan` and `apply` on the laptop, dev first, prod on Sunday |
| Record | [../DEPLOY-LOG.md](../DEPLOY-LOG.md), one line per apply |

**Why deploys are not automatic here.** Many teams let CI deploy too. This project keeps AWS keys off GitHub and out of AI sessions on purpose: a person reads every plan before its apply. The cost is a manual step; the gain is that no leaked CI secret can change the live platform.

## Theory in short

- **Small batches, often.** A small change is easy to review and easy to undo. A week of changes in one apply is the upper limit here.
- **Same artifact everywhere.** Dev and prod run the same template from the same commit, so a dev pass means something.
- **Shift left.** Catch a problem as early (as far left in the pipeline) as possible: a lint error in CI costs seconds, the same error in prod costs a Sunday.
- **Immutable releases.** A released version never changes. A fix is a new version.
- **Supply-chain trust.** Pinned action versions, provenance, signatures and Dependabot protect against a poisoned dependency or a swapped file.
- **Expand, then contract.** When data changes shape, first add the new field and keep the old one, and remove the old one only in a later release, so a rollback still works.

## Questions and answers

1. **What is the difference between CI and CD?** CI checks every change automatically before it joins the shared code. CD keeps that code ready to release with a short, repeatable step.
2. **Why two branches?** So unreleased work (`develop`) and live code (`main`) never mix. Prod only ever runs a tagged release.
3. **Why does a pull request go to `develop`, not `main`?** `main` is only for releases. A pull request to `main` from a feature branch would skip the dev stack.
4. **What does red CI mean?** Do not merge. Find the cause; never switch a test off to get green.
5. **Why test again in the Release workflow if CI already passed?** The tag can point at a commit CI never saw, and the release must be built from exactly what was tested.
6. **What does `-dev` in a version mean?** Work in progress after the last release. It can be installed on dev but never released.
7. **Why freeze a released kit's hash?** Students' projects trust a version number. If the files under a number changed, two students on "3.1.0" could have different code.
8. **What is a provenance attestation?** A signed statement of which workflow built a file, from which commit. It lets anyone check where a file came from.
9. **Why not deploy from GitHub Actions?** It would need AWS keys on GitHub. Here a person reads each plan on the laptop instead.
10. **What is a hotfix and when is it allowed?** A fix branched from `main` for something broken in prod that cannot wait for Sunday. Afterwards `main` is merged into `develop`.
11. **What happens to work that merges on Saturday night?** It rides the next train if dev was applied and checked; otherwise it waits a week.
12. **Why one apply to prod a week?** Fewer, checked changes are easier to watch and to undo, and the owner has one sitting for it.
13. **What does Dependabot do?** It opens pull requests that update libraries and pinned actions. They go through CI like any other change.
14. **Where do night-run pull requests stop?** As drafts. A person reviews and merges them in the morning.
15. **What breaks if the repository turns private?** GitHub Actions minutes start to count against the plan, and some features change (see the private repository plan in the project files). CI itself keeps working.

## Exercises

1. Open the Actions tab on GitHub and find the last `CI` run on `develop`. Which job took the longest?
2. Open `.github/workflows/release.yml` and find the step that refuses a `-dev` version. What command does it run?
3. Run `node tools/promote.mjs --dry-run` on a clean `develop`. Which files would change? (It commits and pushes nothing.)
4. On the Releases page, open `v3.1.0` and list its files. Which one would you check first, and why?
5. In GitHub settings, look at the rules for `main` and `develop`. Is the `test` check required? (It is on the owner's console list.)
6. Draw diagram 1 from memory, then compare.

## References

Checked on 25 Dec 2026 by a web search of the official sites:

- Understanding GitHub Actions: https://docs.github.com/en/actions/get-started/understand-github-actions
- Workflow syntax for GitHub Actions: https://docs.github.com/actions/using-workflows/workflow-syntax-for-github-actions
- About protected branches: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
- Artifact attestations: https://docs.github.com/en/actions/concepts/security/artifact-attestations
- Semantic Versioning 2.0.0: https://semver.org/

To check (find the official page yourself before relying on it): Sigstore's documentation on `cosign sign-blob`, GitHub's pages on Dependabot version updates and on CodeQL code scanning, and the OpenSSF Scorecard project page.

In this repository: [../ENVIRONMENTS.md](../ENVIRONMENTS.md) (branches and stacks), [../DEPLOY_CHECKLISTS.md](../DEPLOY_CHECKLISTS.md) (the move and the weekly applies), [../NIGHT_RUNS.md](../NIGHT_RUNS.md) (night runs), `CONTRIBUTING.md` (version rules).

## Checklist for your next project

- [ ] CI on every pull request from day one: lint, a security scan of the infrastructure template, the tests.
- [ ] Protect the release branch: a required check and no direct pushes.
- [ ] Two environments (dev and prod) from the same template, and test sites named so they cannot clash with real ones.
- [ ] One version number, a `-dev` suffix between releases, and a tool that moves it, not hand edits.
- [ ] Released versions are frozen; fixes are new versions.
- [ ] Releases are built by a workflow from a tag, with checksums and signatures.
- [ ] Pin third-party actions to a full commit, and let Dependabot propose updates.
- [ ] Decide who may deploy to prod and with which keys, and write it down.
- [ ] A fixed release day, and a written hotfix and rollback path.
