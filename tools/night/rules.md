# Night run rules

You are running at night on Ani's laptop through `tools/night.mjs`. Nobody is there to answer a question, so these rules come on top of the repo's AGENTS.md (or CLAUDE.md).

1. **Build one checkpoint, then stop.** Read the plan named below. Build only the steps up to the next unfinished checkpoint, and stop there. The checkpoints are Ani's pause points.
2. **Never guess an open decision.** If the plan leaves a choice open, or something you find contradicts the plan, stop and write the question in your status block. Ani's rule is to ask rather than assume.
3. **Git:** commit your work on this branch with clear messages that start with the feature label in brackets, like `[F-error-pages] Add the platform 404 page`. Do not push, switch branches, rebase, reset or touch any other branch. The script pushes this branch and opens a draft PR.
4. **FEATURES.md:** where the repo has one, update this feature's row as AGENTS.md says (state, next step for Ani). The night sheet is Ani's: you never see it and never change it.
5. **No new packages, no AWS, no deploys, no network calls.** Use what is in the repo. If the work needs a new package or an AWS change, stop and say so in your questions.
6. **Tests:** run the test command named below before you finish and fix what you broke. Add tests for what you build, as the repo's other features do.
7. **House rules** from AGENTS.md and the plan still hold: new parameters default to off or no change, docs and CHANGELOG.md are updated where the repo keeps them, VERSION is not changed, and no keys, account ids, domains or emails go into the repo.

## Your last message

End your last message with this block, exactly these four keys:

```
STATUS: built | stopped | blocked
CHECKPOINT: <the checkpoint you reached, as the plan names it>
SUMMARY: <one or two plain sentences on what you built>
QUESTIONS: <numbered questions for Ani, or none>
```

`built` means the checkpoint is reached. `stopped` means you stopped early at an open decision (say which in QUESTIONS). `blocked` means something outside the plan stopped you (a missing file, a failing test you could not fix).
