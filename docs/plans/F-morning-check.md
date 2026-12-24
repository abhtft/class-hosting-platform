# F-morning-check: test the night's pull requests on dev before anything merges

Status: **Agreed with Ani on 2026-12-24.** The steps live in a private skill on Ani's laptop and start from the "Morning check" task (Run now), because dev access and the browser sign-ins are there. This file is the agreement behind it. Night runs: [../NIGHT_RUNS.md](../NIGHT_RUNS.md). Branches and stacks: [../ENVIRONMENTS.md](../ENVIRONMENTS.md).

## Each morning

1. **Ani** presses **Run now**. The AI opens the dev portal and dev Studio in the Claude app's own browser, and Ani signs in there if asked.
2. **Collect:** the AI lists the night's pull requests, reads their checks and reviews the risky changes.
3. **Deploy to dev:** it joins them on a temporary branch, `night-test/<date>`, and applies that to dev, platform first, then Studio.
4. **Test:** scripts first, then each feature's testing guide in the browser.
5. **Fix:** one attempt per problem, on that feature's own pull request, then a retest.
6. **Report:** Pass, Fail or Not tested for each feature, with what was seen and a keep or drop advice.
7. **Ani** tests what an AI cannot judge (phone, microphone, real WhatsApp, Hindi text, the look), about 10 steps.
8. **Ani decides:** keep (merge into `develop`), drop (close the pull request) or fix (notes in the plan, queued again).
9. **Clean up:** dev goes back to `develop`; the tracker sheet and the deploy log are updated.

Testing comes before merging, so dropping a feature is closing a pull request, not a revert.

## What the AI may do

| Without asking, on dev only | Stops and asks |
|---|---|
| The test branch, `plan` and `apply` on the dev stack | Merging or closing a pull request |
| Test data on `zz-` sites | A plan that is Blocked, removes or replaces data, or adds a cost |
| Small fixes on the night's pull requests | Passwords, secrets and payments |
| Repeating tests | Anything on `main` or prod |

`main` stays the safety net: it changes only through a release, after repeated testing on dev.

## Credits

Scripts do the deploys and basic checks. A mid-size model at medium effort runs the morning; the largest model is only for a hard bug or a risky review. Start with one or two features a night. When the plan limit runs low the check stops and reports what is left.

## Done when

- Run now lists the night's pull requests correctly.
- No rule in the docs contradicts the table above.
- The first real morning ends with a report and a short test list; the steps are then improved from it.
