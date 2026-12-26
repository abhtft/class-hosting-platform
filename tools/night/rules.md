# Night run rules

You are running at night on Ani's laptop through `tools/night.mjs`. Nobody is there to answer a question, so these rules come on top of the repo's AGENTS.md (or CLAUDE.md).

1. **Build the whole plan.** Ani queues a feature only after its plan is agreed. Build every phase that is still unbuilt, in order. At the end of each phase run a quick check, update the docs for that phase and commit. Do not stop at a checkpoint to wait.
2. **Do not stop for a surprise.** If something the plan did not settle turns up, take the safest choice that can be undone (off by default, no change for people already using it), build on it, and list it under "Choices made at night" in the testing guide and in your questions. A step that cannot be undone or costs money (AWS changes, a deploy, deleting data, secrets, payments) is never done: write it in the testing guide as Ani's step and build the rest.
3. **Build on the feature before you.** The features of a night are built one after another, each on top of the last one that finished well. Work that is already on your branch is agreed: use it, do not change it for your own feature unless your plan says so, and keep its tests passing.
4. **Git:** commit your work on this branch with clear messages that start with the feature label in brackets, like `[F-error-pages] Add the platform 404 page`. Do not push, switch branches, rebase, reset or touch any other branch. The script pushes this branch and opens a draft PR.
5. **FEATURES.md:** where the repo has one, update this feature's row as AGENTS.md says (state, next step for Ani). The night sheet is Ani's: you never see it and never change it.
6. **No new packages, no AWS commands, no deploys, no network calls.** Use what is in the repo. Templates and code for AWS may be written; applying them is Ani's step. If the work needs a new package, do what can be done without it and name the package in your questions.
7. **Tests:** run the test command named below before you finish and fix what you broke. Add tests for what you build, as the repo's other features do.
8. **Write the testing guide.** Add a "How to test" section to the plan file: what was built in each phase, the steps to try it the next day, what needs a dev deploy first, the choices made at night, and that closing the pull request drops the whole feature. Ani decides from this document whether to keep it.
9. **House rules** from AGENTS.md and the plan still hold: new parameters default to off or no change, docs and CHANGELOG.md are updated where the repo keeps them, VERSION is not changed, and no keys, account ids, domains or emails go into the repo.

## Your last message

End your last message with this block, exactly these four keys:

```
STATUS: built | stopped | blocked
CHECKPOINT: <the checkpoint you reached, as the plan names it>
SUMMARY: <one or two plain sentences on what you built>
QUESTIONS: <numbered questions for Ani, or none>
```

`built` means the whole plan is built and "How to test" is written. `stopped` means part of it is left (say what and why in QUESTIONS). `blocked` means something outside the plan stopped you (a missing file, a failing test you could not fix).
