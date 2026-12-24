# Copy to dev

> **Zone: Reference.** Step 3 of the plan "Fixing bugs on live projects" (23 Dec 2026). Off until the owner names the other platform's address on both platforms.

Copy to dev makes a copy of one live project on the dev platform, without customer data, so a bug can be seen, fixed and tested there. The live project is only read.

## Using it

1. On the live portal, open the project and press **Copy to dev**. The dialog lists the backend's own keys by name. Tick a key only if the copy needs its live value to show the bug.
2. Press **Pack it**, then **Open the dev portal**. The link works once, for 10 minutes.
3. On the dev portal (sign in if asked), check what is in the package and press **Bring it in**. The copy is called `zz-<project>`.
4. Find and fix the bug. A platform fix goes into `develop`, then plan and apply dev. A site fix is deployed to the copy.
5. Test the copy. Then release the platform fix, or deploy the site fix to the live project and press Make live there.

The copy's token lasts 7 days. Copying the same project again replaces the earlier copy, with its keys and its test data, and starts the days again.

**An outside database (Supabase and the like):** a copy that has the live key reads and changes the real data. The portal marks keys that look like one. Give the copy a test project's key instead.

## What goes and what stays

| Item | On the copy |
|---|---|
| Website and backend code | The version marked Live now, or what is live when there are no versions |
| Feature switches and limits | Same as live, for the features the other platform has. What it lacks is named after the copy is made |
| Backend keys | Names only. A ticked key comes with its live value |
| Google sign-in | Set up fresh, so people sign in again. The other platform needs its own Google sign-in details stored first |
| AI | The other platform's own key and spending cap |
| Leads, stored data, files, books, visitors' accounts | Not copied |
| Domain, public name, Studio chat, AWS extras, tokens, people's names | Not copied |
| Project tag and store card ([STORE_LIST.md](STORE_LIST.md)) | Not copied. A copy is a test and can't be shown on the store |

## Setting it up (owner)

Two addresses, one on each platform. Both are empty by default, and then there is no button and no page.

```bash
# on dev: which portal it takes copies from
node setup.mjs plan --stack <dev stack> --profile <profile> --copy-from https://deploy.<live domain>
# on live: where Copy to dev sends a copy
node setup.mjs plan --profile <profile> --copy-to https://deploy.<dev domain>
```

Read each plan, then apply it. Later plans keep the addresses. `none` clears one. `--copy-from` takes up to three addresses with commas between them.

**To test on dev alone,** before live has this version, give dev its own address for both. A dev project `zz-a` is then copied to `zz-zz-a`:

```bash
node setup.mjs plan --stack <dev stack> --profile <profile> --copy-from https://deploy.<live domain>,https://deploy.<dev domain> --copy-to https://deploy.<dev domain>
```

Settings (docs/SETTINGS.md): `tokens.copyDays` (7) and `tokens.copyCodeMinutes` (10).

## How it works (`lambda/copies.py`)

| Step | Where | Route |
|---|---|---|
| What would go | live, signed in | `GET /api/admin/tokens/<id>/copy` |
| Pack, make the code | live, signed in | `POST /api/admin/tokens/<id>/copy {keys: [names]}` gives `{code, to, expires_at}` |
| Show the package | dev, signed in | `POST /api/admin/copies/look {from, code}` |
| Make the project, fetch the code | dev, signed in | `POST /api/admin/copies/bring {from, code}` |
| Fetch the ticked values, publish | dev, signed in | `POST /api/admin/copies/<id>/publish {from, code}` |
| Between the two servers | live, with the code only | `POST /api/copy/look`, `/files` (once), `/keys` (once, after the files) |

- **No standing access.** Each platform changes only itself. The code is 32 random bytes and only its hash is stored. It travels in the part of the link after `#`, which browsers never send to a server.
- **Key values** are read from the live backend at the moment dev publishes the copy. They go from one server to the other and onto the copy's backend. They are never in a table, a file, a log or an answer to a browser.
- **Only listed addresses are called.** Dev calls the addresses in `CopyFromPortals` and nothing else, follows no redirect, and opens files only from S3 over https. What comes back is checked before use.
- **Packed files** wait under `uploads/copy/` in live's bucket. They are deleted when the copy is published, and after a day at the latest.
- **Names.** Both platforms may be in one AWS account, where a backend is called `sd-<name>`. A copy is always `zz-…` (30 characters at most; a long name is shortened with four characters that tell two apart). When that name belongs to another project, or its backend to another platform, nothing is made.
- **With previews on,** the copy goes live as a version of its own (`copied`), because a signed-in person pressed Bring it in.
- **Old copies.** After 7 days and the usual grace days the copy goes offline like any project. Its backend function stays until the project is copied again or removed.

## Known limits

- Each step has the portal's 29 seconds. The work is split in three, but a project near the size limits (50 MB each for the site and the backend) may still run out of time. The live project is unaffected.
- If Bring it in stops half way, press Copy to dev again: the code works once, and the new copy replaces the unfinished one.
- Nothing is copied back. There is no Promote button: a site fix goes live through the project's own deploy and Make live.
