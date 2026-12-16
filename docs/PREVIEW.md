# Preview addresses for student projects

Every project can have two addresses: the **live** one that customers use, and a private **preview** one where the student tries a new version first.

| | Address | Files |
|---|---|---|
| Live | `https://<slug>.<RootDomain>/` | `sites/<slug>/` |
| Preview | `https://<slug>.preview.<RootDomain>/` | `previews/<slug>/` |

This is step 1 of the plan "Student apps: dev and prod plan" (option A, agreed 16 Dec). This step adds the preview website only. Later steps add, in order: a preview backend with its own data; the rule that the portal token publishes to preview only, with **Make live** and **Undo** in the portal (a student signed in to the portal is the only one who can make a site live); the kit change that makes `npm run deploy` go to preview; and an optional teacher approval.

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

## Publishing a preview (for now)

Until the kit change in a later step, a preview is published through the portal API with the student's session:

- `POST /api/student/preview/upload-url` gives a link for `uploads/preview/<slug>.zip`.
- `POST /api/student/preview/publish` publishes it and answers `{"url": "https://<slug>.preview.<RootDomain>/", "files": ..., "removed": ..., "side": "preview"}`.

Both answer 404 while `PreviewEnabled` is off.

## Names

`preview` and `previews` are reserved, so no project can take them as its slug.
