# F-setup-safety: a setup command never reaches live by accident
**PRs:** #PRNUM (plan)

Criticality: **medium**. Size: medium, two checkpoints. Tool only: no Lambda, template or kit change.

## Problem

- `node setup.mjs plan --help` runs a real plan. `parseArgs` (`setup.mjs`, line 48) reads `--help` as a flag with a missing value and carries on.
- A misspelt flag, such as `--stak student-hosting-dev`, is accepted in silence, and the command goes to the default stack.
- Without `--stack` or `STACK_NAME`, the tool uses the default stack, which is the live one (`makeContext`, line 64). `admin.mjs` does the same (line 26).

`destroy` already asks for the teacher login and the typed stack name. That stays as it is.

## Decisions

1. **Help is only help.** `--help` or `-h` anywhere, and the command `help`, print the usage text from the top of the file and stop with code 0, before any AWS call.
2. **An unknown flag stops the command** with code 1, before any AWS call, and names the nearest known flag.
3. **`--stack` and `--profile` need a value.** Nothing after them, or another flag, is an error. Other flags keep their present behaviour (`--copy-to` may be empty).
4. **Every command that talks to AWS prints one line first:** `Stack: <name>, AWS account: <last four digits>, profile: <name or default>`. It goes to stderr with `--json`.
5. **The stack must be named only where there is a choice.** The folder's saved state (`install.json` and `install-<stack>.json`) says how many platforms this copy knows. With one, nothing changes for the teacher. With two or more and no `--stack` or `STACK_NAME`:
   - a command that changes something (`apply`, `upgrade`, `publish`, `alerts`, `teacher`, `secrets`, `import`, `custom-domains`, `save-live`, `ai-routes set` and `reset`, `destroy`) asks "Which platform?" in a terminal, and is refused with a hint when it cannot ask (`--json` or no terminal);
   - `plan` does the same, because it makes a change set;
   - a command that only reads carries on, with the line from decision 4.
   - `--yes` does not answer this question.
6. **`admin.mjs` follows the same rule** for commands that write, and prints the same line. `setup.mjs` always gives it `STACK_NAME`, so nothing changes there.

## CP1: flags and help

- One list of known flags in `setup.mjs`. Take it from every `flags.` use in `setup.mjs` and `installer/`, the usage text and `teacher-mcp/server.mjs`; a missing one would break a working command.
- Tests in `tests/test_installer.mjs`: help for each command makes no AWS call; an unknown flag makes none; `--stack` without a value is refused; every flag in the usage text and every flag that the teacher MCP sends is known.

## CP2: which platform

- A helper in `installer/engine.mjs` that lists the known stacks from the state files. Use `stateDir`, so that the npm package works too.
- `teacher-mcp/server.mjs`: a refused command shows the hint. Every tool that changes something takes `stack` and passes it on; add it where it is missing.
- Tests: one known platform, no question; two, with and without `--stack`, in a terminal and with `--json`; `STACK_NAME` counts as named; no full account number is printed.

## Done when

The tests and the full suite pass, and `docs/RUNBOOK.md` and `docs/TEACHER_SETUP.md` say how the platform is chosen.

## How to test (morning)

1. `node setup.mjs plan --help` prints the usage and returns at once.
2. `node setup.mjs status --stak x` stops with "Unknown flag".
3. In the folder that knows both platforms, `node setup.mjs plan` asks which one. Stop it there.
4. `node setup.mjs status --stack student-hosting-dev` shows the dev stack in its first line.

## Rules for the night

- Build on `develop`, on this feature's own branch. Commit after each checkpoint.
- No AWS change, deploy, deletion, secret or payment. Dev `plan` and `apply` are the owner's steps in the morning.
- If something here turns out to be wrong, take the safest choice that can be undone and list it under "How to test". Do not widen the scope.
- Run `node tests/run.mjs` before the last commit. Add a line under "Unreleased" in `CHANGELOG.md`. Do not change `VERSION`.
- Line numbers are from `develop` at `dd9ba76` (3.3.0-dev). Search for the name if they have moved.
