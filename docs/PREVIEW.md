# Preview addresses for student projects

Every project can have two addresses: the **live** one that customers use, and a private **preview** one where the student tries a new version first.

| | Address | Files |
|---|---|---|
| Live | `https://<slug>.<RootDomain>/` | `sites/<slug>/` |
| Preview | `https://<slug>.preview.<RootDomain>/` | `previews/<slug>/` |

The preview was built as steps 1 to 4 of the plan "Student apps: dev and prod plan" (option A, agreed 16 Dec): the preview website, a preview backend with its own data, **Make live** in the portal, the kit (2.23.0) that makes `npm run deploy` go to the preview, and an optional teacher approval of Make live. The rule that live changes only by Make live, and the versions, are from the plan "Fixing bugs on live projects" (23 Dec).

## What a preview is

- **Separate.** A preview publish writes only `previews/<slug>/`. The live site, its custom domain and its public name are never touched.
- **Private.** Every page gets `<meta name="robots" content="noindex, nofollow">`, and `/robots.txt` on a preview address answers `Disallow: /`. Custom domains never show a preview: only the main distribution may read `previews/`.
- **Plain.** No lead card, no Studio chat bubble, no share tags, no sitemap. A small "Preview" label sits in the bottom left corner. It takes no clicks.
- **Same rules.** The same session, the same active-token check and the same limits as a live publish. An expired or offline project can't publish a preview.
- **Goes offline with the site.** When a site is taken offline its preview moves to `archive/_previews/<slug>/`, and it comes back when the site does.

## Live only by Make live

**With previews on, the code of a live site changes only when a person signed in to the portal presses Make live.** It is a rule of the platform, for every project from the moment previews are on, also one made long before. There is no switch to turn it off for one project.

| Way to publish | With previews on |
|---|---|
| Kit 2.23.0 or newer, from a laptop or GitHub | goes to the preview |
| Claude chat (the connector) | goes to the preview |
| The portal's Upload page and Backend upload | go to the preview |
| A kit older than 2.23.0 | refused (403): nothing is published, and the message says to update the kit (`npm run kit update`) and press Make live in the portal |
| An old deploy key (`x-deploy-key`, from before tokens) | refused (403). It has no project, so no preview and no Make live: its site stays up as it is, and needs a project before it can change |

With previews off, nothing here applies: every one of these publishes live as it always did.

**What still reaches the live site at once**, because it is not part of a publish: the live backend's own variables (keys), uploaded books, the custom domain, the visitors' sign-in switch, and what an admin switches (the lead card, Studio chat, the Feedback form, the public name, offline and online).

## Switching it on (owner)

It is off for the whole platform until you switch it on. Off changes nothing.

1. Request a new certificate in us-east-1 for both `*.<RootDomain>` and `*.preview.<RootDomain>`. One wildcard covers one level only, and AWS can't add a name to a certificate you already have:

   ```bash
   aws acm request-certificate --region us-east-1 --profile <profile> --domain-name "*.<RootDomain>" --subject-alternative-names "*.preview.<RootDomain>" --validation-method DNS
   ```

2. Add the validation records AWS shows, and wait until the certificate says Issued.
3. Add a DNS record: `*.preview.<RootDomain>` CNAME to the stack output `DistributionDomain`.
4. Plan and apply (add `--stack <name>` for a second platform such as dev):

   ```bash
   node setup.mjs plan --enable preview --profile <profile> > plan.txt
   node setup.mjs apply <plan id> --profile <profile>
   ```

   The plan finds an issued certificate that covers both names, or takes the one you name with `--certificate-arn <arn>`. When none fits, it plans nothing and prints the command for step 1. Later plans keep the switch and the certificate.

5. Right after the apply, keep today's live site of every project as its version 1 (it publishes nothing, and running it again only does what is left):

   ```bash
   node setup.mjs save-live list --profile <profile>
   node setup.mjs save-live --profile <profile>
   ```

   A project it could not save is named. Nothing is lost: until a project's live site is saved, its Make live saves it first on the same press, or stops.

**Tell the people on your projects:** a deploy then shows on the preview address, and live waits for Make live. They sign in to the portal with Google to press it. A person who only has a token needs their Google address added to the project, or an admin presses it for them. A project with an older kit runs `npm run kit update` once.

To switch it off again: `plan --disable preview`, then apply. Publishing then changes live sites directly again, and the certificate stays.

## Publishing a preview

From kit 2.23.0, `npm run deploy` (and the editor tool `deploy`) publishes to the preview side whenever the platform offers it: the backend to `sd-<slug>_preview`, the site to the preview address. It prints "Frontend preview at ..." and "The live site has NOT changed", with where to press Make live. On a platform without the preview side the kit publishes live as before.

Underneath, the kit uses the portal API with the student's session:

- `POST /api/student/preview/upload-url` gives a link for `uploads/preview/<slug>.zip`.
- `POST /api/student/preview/publish` publishes it and answers `{"url": "https://<slug>.preview.<RootDomain>/", "files": ..., "removed": ..., "side": "preview"}`.

Both answer 404 while `PreviewEnabled` is off.

## The preview backend

A project whose backend is switched on can also publish a backend to its preview side. It is a second function, `sd-<slug>_preview`, and only requests that arrive on the preview address reach it.

- **Same switch, same allowance.** The teacher's backend switch, the run allowance and the requests-at-once limit are the live backend's. Preview runs count against the same allowance. Switching the backend off stops both.
- **The student's own variables** are copied from the live function each time a preview is published. Class AI and class knowledge work as on the live side.
- **Its own data.** Class storage gives the preview its own key, so preview data and files live apart from the live data (a space of the same size; the operations allowance is shared). A teacher clear empties both.
- **Sign-in works on the preview address.** The platform adds the preview address to the app's sign-in client on the next preview publish of its backend (it needs the permission `cognito-idp:UpdateUserPoolClient`, in the template since this rule). A sign-in on the preview never counts on the live site.
- **No AWS extras, jobs or feedback.** The preview runs with the plain sandbox role, so it can't reach a granted queue, table or bucket. `/api/_jobs` and `/api/_feedback` on a preview answer `404 live_only`.
- **Goes with the live backend.** Removing the live backend removes the preview one too.

Portal routes (the same student session): `POST /api/student/backend/preview/upload-url` (the zip goes to `uploads/<slug>-backend-preview.zip`), `POST /api/student/backend/preview/publish`, `GET /api/student/backend/preview` (checks progress), `DELETE /api/student/backend/preview`. All answer 404 while `PreviewEnabled` is off.

## Make live, versions and Bring back

Every preview publish keeps a private copy of what it published (`releases/<slug>/candidate/`, never served). **Make live** publishes that copy to the live side through the usual live publish, so the live site gets its lead card, chat bubble and public name as before, and never the Preview label. The backend goes first: if the live backend refuses it, the live site stays as it was.

**Who can press them.** A person on the project signed in to the portal with Google (the buttons are on the project card), or the teacher (the project drawer). Never the portal token, so an editor's AI that holds the token can publish previews but can't change the live site.

**The token's live publishes** answer 403: website upload and publish, and the live backend's upload, publish and removal ("Live only by Make live" above). The view's `preview_first` is always true with previews on. `POST .../release-mode` stays for kits from 2.23.0, which may ask for `true`; asking for `false` answers 403 for everybody. On a platform where Google sign-in is off, only the owner or an admin can make live.

**Versions.** Every Make live is a numbered version with its date and the name of the person who pressed it (and who approved it). The project card and the admin's project details list the last 10 under **Versions**, with **Live now** on the current one. **Bring back** on an older one asks first, then publishes it again as a new version: bringing back version 3 while version 5 is live makes version 6, a copy of version 3, and 4 and 5 stay in the list. The preview does not change, so it can go live again.

- **Code only.** The website files and the backend's code come back. The backend's keys, books, leads, stored data, sign-in and the domain stay as they are today.
- **The backend.** A version without a backend leaves the live backend as it is. While Backend is switched off for a project, only the website comes back.
- **Token.** It needs an active token, like Make live. With approval on, a person's Bring back does not wait (the version was live before).
- **Version 1 is today's site.** What was published before previews were on is in no version. It is saved first, from the live files (without the lines the platform adds to pages) and the live backend's package: by `node setup.mjs save-live` for every project at once, or on the same press as the first Make live. The same happens when previews were off for a while and something was published live meanwhile. A live site over the upload limit (50 MB as a zip) can't be saved, and its Make live stops with that reason.
- **Half-way.** If a Make live put the backend live and the website failed, no version says **Live now**. Press Make live again, or bring back the newest version.
- **Backups.** `node setup.mjs export` and `transfer` include the versions. Each one is a private zip, so 10 versions take up to 10 times the site's and backend's size in S3.

What Make live can't do: change the language of a live backend (Python to Node or back). It is refused before anything changes, and because the live backend can't be removed from the portal either, such a project keeps its language or starts again as a new project.

## Teacher approval (optional)

A per-project switch in the teacher's project drawer, **Approve every Make live**, off by default.

- **A student presses "Ask to make live".** Nothing live changes. The platform keeps an exact copy of the preview at that moment (`releases/<slug>/request/`), and the request shows in the teacher's **Inbox** as "Make live". Pressing again replaces the request with the newer preview.
- **The teacher presses Approve.** That copy goes live, the same way as Make live. A preview the student published after asking stays waiting for the next Make live. The history shows who approved and who asked.
- **The teacher presses Decline**, with an optional note (up to 300 characters) that the student sees on their project card. The live site does not change.
- **Not waiting:** the teacher's own Make live (it also answers a waiting request) and a student's Bring back (it only puts back a version that was already live).
- The portal token can't reach any of this.

## Names

`preview` and `previews` are reserved, so no project can take them as its slug.
