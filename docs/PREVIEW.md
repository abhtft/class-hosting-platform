# Preview addresses for student projects

Every project can have two addresses: the **live** one that customers use, and a private **preview** one where the student tries a new version first.

| | Address | Files |
|---|---|---|
| Live | `https://<slug>.<RootDomain>/` | `sites/<slug>/` |
| Preview | `https://<slug>.preview.<RootDomain>/` | `previews/<slug>/` |

This is steps 1 to 4 of the plan "Student apps: dev and prod plan" (option A, agreed 16 Dec): the preview website, a preview backend with its own data, **Make live** and **Undo** in the portal, the kit (2.23.0) that makes `npm run deploy` go to the preview, and an optional teacher approval of Make live.

## What a preview is

- **Separate.** A preview publish writes only `previews/<slug>/`. The live site, its custom domain and its public name are never touched.
- **Private.** Every page gets `<meta name="robots" content="noindex, nofollow">`, and `/robots.txt` on a preview address answers `Disallow: /`. Custom domains never show a preview: only the main distribution may read `previews/`.
- **Plain.** No lead card, no Studio chat bubble, no share tags, no sitemap. A small "Preview" label sits in the bottom left corner. It takes no clicks.
- **Same rules.** The same session, the same active-token check and the same limits as a live publish. An expired or offline project can't publish a preview.
- **Goes offline with the site.** When a site is taken offline its preview moves to `archive/_previews/<slug>/`, and it comes back when the site does.

## Switching it on (teacher)

It is off for the whole platform until you switch it on. Off changes nothing.

1. Reissue the certificate (`CertificateArn`, us-east-1) so it also covers `*.preview.<RootDomain>`. One wildcard covers one level only, so `*.<RootDomain>` is not enough.
2. Add a DNS record: `*.preview.<RootDomain>` CNAME to the stack output `DistributionDomain`.
3. Set the stack parameter `PreviewEnabled` to `true` and run your usual plan and apply.

CloudFront refuses the new address if step 1 or 2 is missing. Nothing else changes when that happens: set the parameter back to `false` and run apply again.

## Publishing a preview

From kit 2.23.0, `npm run deploy` (and the editor tool `deploy`) publishes to the preview side whenever the platform offers it: the backend to `sd-<slug>_preview`, the site to the preview address. It prints "Frontend preview at ..." and "The live site has NOT changed", with where to press Make live. The first such deploy switches **preview first** on for the project (see below), so from then on the token can't publish live at all. On a platform without the preview side the kit publishes live as before. Older kits keep publishing live until preview first is on; after that their live publishes are refused with a message that points to the portal.

Underneath, the kit uses the portal API with the student's session:

- `POST /api/student/preview/upload-url` gives a link for `uploads/preview/<slug>.zip`.
- `POST /api/student/preview/publish` publishes it and answers `{"url": "https://<slug>.preview.<RootDomain>/", "files": ..., "removed": ..., "side": "preview"}`.

Both answer 404 while `PreviewEnabled` is off.

## The preview backend

A project whose backend is switched on can also publish a backend to its preview side. It is a second function, `sd-<slug>_preview`, and only requests that arrive on the preview address reach it.

- **Same switch, same allowance.** The teacher's backend switch, the run allowance and the requests-at-once limit are the live backend's. Preview runs count against the same allowance. Switching the backend off stops both.
- **The student's own variables** are copied from the live function each time a preview is published. Class AI and class knowledge work as on the live side.
- **Its own data.** Class storage gives the preview its own key, so preview data and files live apart from the live data (a space of the same size; the operations allowance is shared). A teacher clear empties both.
- **Sign-in works on the preview address.** The platform adds the preview address to the app's sign-in client. A sign-in on the preview never counts on the live site.
- **No AWS extras, jobs or feedback.** The preview runs with the plain sandbox role, so it can't reach a granted queue, table or bucket. `/api/_jobs` and `/api/_feedback` on a preview answer `404 live_only`.
- **Goes with the live backend.** Removing the live backend removes the preview one too.

Portal routes (the same student session): `POST /api/student/backend/preview/upload-url` (the zip goes to `uploads/<slug>-backend-preview.zip`), `POST /api/student/backend/preview/publish`, `GET /api/student/backend/preview` (checks progress), `DELETE /api/student/backend/preview`. All answer 404 while `PreviewEnabled` is off.

## Make live and Undo

Every preview publish keeps a private copy of what it published (`releases/<slug>/candidate/`, never served). **Make live** publishes that copy to the live side through the usual live publish, so the live site gets its lead card, chat bubble and public name as before, and never the Preview label. The backend goes first: if the live backend refuses it, the live site stays as it was. **Undo** puts back the version before the last Make live. The last 5 versions are kept.

**Who can press them.** A person on the project signed in to the portal with Google (the buttons are on the project card), or the teacher (the project drawer). Never the portal token, so an editor's AI that holds the token can publish previews but can't change the live site.

**Preview first.** A per-project switch, off by default, so existing projects keep publishing live as before. While it is on, the token's live publishes answer 403 (website upload and publish, and the live backend's upload, publish and removal) and say to use Make live. The token can switch it on, never off: switching it off needs Google sign-in or the teacher. On a platform where Google sign-in is off, only the teacher can make live or switch it off.

What Undo can't do: the first Make live has no earlier version, and versions published with the token before preview first was on are not kept. Variables of the live backend (set in the portal) are not part of a version.

## Teacher approval (optional)

A per-project switch in the teacher's project drawer, **Approve every Make live**, off by default. Switching it on also switches preview first on, and while it is on a student can't switch preview first off.

- **A student presses "Ask to make live".** Nothing live changes. The platform keeps an exact copy of the preview at that moment (`releases/<slug>/request/`), and the request shows in the teacher's **Inbox** as "Make live". Pressing again replaces the request with the newer preview.
- **The teacher presses Approve.** That copy goes live, the same way as Make live. A preview the student published after asking stays waiting for the next Make live. The history shows who approved and who asked.
- **The teacher presses Decline**, with an optional note (up to 300 characters) that the student sees on their project card. The live site does not change.
- **Not waiting:** the teacher's own Make live (it also answers a waiting request) and a student's Undo (it only puts back a version that was already live).
- The portal token can't reach any of this.

## Names

`preview` and `previews` are reserved, so no project can take them as its slug.
