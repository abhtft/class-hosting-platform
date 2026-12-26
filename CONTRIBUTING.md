# Contributing

Thank you for helping. This is a small project with one rule that matters: **teachers must be able to update safely**, so changes are additive, new features ship **off by default**, and nothing replaces a data-holding resource.

## Have an idea? How to propose it

You do not need access to this repository or an AWS account. `develop` and `main` only change when a maintainer merges a reviewed pull request, so you can work freely on your own copy.

1. **Small fix or a docs improvement?** Go straight to a pull request. **Bigger idea?** Open an issue first (use the feature request template) so we can agree on the direction before you spend time on it.
2. **Get the code.** Fork the repository on GitHub (the Fork button), then clone *your* fork and make a branch. Always work on a branch, never on `develop` or `main`:

   ```bash
   git clone https://github.com/<your-username>/class-hosting-platform.git
   cd class-hosting-platform
   git checkout -b my-idea
   ```

3. **Make the change and run the tests:** `node tests/run.mjs` (see below).
4. **Push the branch to your fork and open a pull request** against `develop` (the default branch) of this repository. GitHub shows a "Compare & pull request" button after you push. Say what you changed and why.
5. **What happens next.** The automated checks run (for a first-time contributor a maintainer may need to approve that run). A maintainer reviews, may ask for changes, and merges when it is ready. Please be patient: this is a small, volunteer-run project.

Two things specific to this repository:

- **Do not change `VERSION` or the version numbers.** Maintainers do that when they cut a release.
- **If you change the student kit** (anything under `starter/`, or `student/portal-deploy.mjs`, the class AI or class storage helpers), the test "kit 2.x: its contents match the version recorded" will fail. That is expected: kit changes must be released with a new version number. Just say in the pull request that you changed the kit, and a maintainer will bump the version and record it before merging.

Teachers install from **releases**, not from a branch. `develop` is where development happens; `main` only changes in the weekly release pull request from `develop` (or an emergency hotfix), and releases are tagged only from `main` ([docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md)). That is why changes are reviewed before they are merged.

## Run the tests

```bash
node tests/run.mjs          # the whole suite; needs Node 20+ and Python 3.12 with boto3; no AWS account
```

Everything runs against in-memory fakes (and a fake AWS CLI for the installer). `python tests/live_smoke.py` and a real install are optional checks against an AWS account of your own.

## Before you open a pull request

1. One change per pull request, with a test. New behaviour that touches `template.yaml` needs a guard test (see `tests/test_template_*.py`).
2. New CloudFormation parameters must have a safe default that changes nothing.
3. Update the documentation that describes it (`docs/TECHNICAL_SPECIFICATION.md` facts are checked by `tests/test_spec.py`) and add a line to `CHANGELOG.md`.
4. **A new limit, default or time is a setting.** Do not write the number in a Lambda file. Add it to `config/settings.json` (a plain explanation, the default, the range, the scope, the risk), run `python tools/gen_settings.py`, and read it in the code with `platform_settings.value("group.name")`. `tests/test_settings.py` fails if a Lambda file holds a number of its own, or if the registry, `template.yaml` and the generated `docs/SETTINGS.md` disagree. The full list of settings is in [docs/SETTINGS.md](docs/SETTINGS.md).
5. Never commit keys, account ids, domains or email addresses; `tests/test_no_identifiers.py` and the secret scan will fail the build.

## How releases are made (maintainers)

Run `node tools/promote.mjs` (or `node tools/promote.mjs <version>`) from `develop` once CI and dev checks pass: it updates the four version files, `docs/TECHNICAL_SPECIFICATION.md`, `tests/kit-versions.json`, and `CHANGELOG.md`, opens and merges the release pull request into `main`, pushes the `v<version>` tag (triggering the Release workflow), and opens the bump PR that starts the next `-dev` cycle on `develop`. That PR stays open for the deploy log line of the live apply (`--merge-bump` merges it at once). The whole loop: [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md) section 3. Or do it by hand: bump `VERSION` and `CHANGELOG.md`, merge into `main`, then push a tag `v<version>`. The Release workflow tests, builds the teacher package and publishes the GitHub Release.

**Kit version rules (kit versioning V1).**

- **One version = one content, frozen at its tag.** Once `vX.Y.Z` is tagged, the hash recorded for `X.Y.Z` in `tests/kit-versions.json` never changes again (`tests/test_kit.mjs` checks every tag; CI fetches the tags).
- **Between releases the version is a pre-release**, for example `2.21.0-dev`, in all four version files (`VERSION`, `teacher-mcp/package.json`, `starter/mcp/package.json`, `starter/template/platform.json`). A kit PR re-records the `-dev` hash; that is expected. A `-dev` version compares as older than its release and newer than the release before.
- **Releasing:** change `X.Y.Z-dev` to `X.Y.Z` in the four files, record its hash, add the `## X.Y.Z` changelog section, merge, tag. The Release workflow refuses a `-dev` version. Right after the release, the next kit change starts `X.Y.(Z+1)-dev` or `X.(Y+1).0-dev`.
- **Meaning of the numbers:** patch = fixes and rule wording; minor = new features that do not break student code; major = can break student code (a renamed helper, a removed route, a framework major in the shell), or a product-wide change that the maintainer marks as a new version (3.0.0: the Margdarshak Apps name and the new portal).
- **Publishing:** `node admin.mjs portal-publish` writes the commit, a dirty flag, the tag and `release: true|false` into `kit-version.json`, and says plainly when it publishes a development kit (every student syncs to whatever is published).
