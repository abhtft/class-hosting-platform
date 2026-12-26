# Teacher guide: install, run and keep up to date your own class platform

You run the platform in **your own AWS account**. Everything a teacher does (install, check, update, add student custom domains, back up, move to another account, remove) is done with **one package** that you run with `npx` from a GitHub release. Nothing is cloned and nothing is installed permanently.

This guide is for teachers. How it is built is in [TEACHER_ARCHITECTURE.md](TEACHER_ARCHITECTURE.md); what changed in each version is in [../CHANGELOG.md](../CHANGELOG.md).

**Contents**
1. [What you get, and what it costs](#1-what-you-get-and-what-it-costs)
2. [How to run a command (the newest version, or a pinned one)](#2-how-to-run-a-command)
3. [Before you start](#3-before-you-start)
4. [Install](#4-install)
5. [Your first class: teacher login, tokens, students](#5-your-first-class-teacher-login-tokens-students)
6. [Features: what each one is and how to switch it on](#6-features)
7. [Custom domains for students](#7-custom-domains-for-students)
8. [Keep it up to date](#8-keep-it-up-to-date)
9. [Check that it works: verify](#9-check-that-it-works-verify)
10. [Use your AI editor: the teacher tools](#10-use-your-ai-editor-the-teacher-tools)
11. [Back up, and move to another AWS account](#11-back-up-and-move-to-another-aws-account)
12. [Start over or remove everything](#12-start-over-or-remove-everything)
13. [If something goes wrong](#13-if-something-goes-wrong)
13a. [Alerts, cost and recovering a file](#13a-alerts-cost-and-recovering-a-file)
14. [All commands](#14-all-commands)
15. [What the tool will never do](#15-what-the-tool-will-never-do)

---

## 1. What you get, and what it costs

After the install you have, in your AWS account:

| Part | What it is for |
|---|---|
| **Teacher page** (`https://deploy.<your domain>/teacher.html`) | create student tokens, switch features on per student, answer **Requests**, read **Feedback** (portal messages and app feedback), and see **Usage** (runs and AI spend for the whole class); **Help** in the header opens `help.html` |
| **Student sites** (`https://<student>.<your domain>/`) | each student publishes their website; it is served from S3 through CloudFront |
| **Student kit and editor tools** | what a student downloads or connects to, served from your own portal |
| **Optional features**, each off for every student until you switch it on for that student | a small backend, class AI (OpenRouter or Google Gemini), class storage, class knowledge (books to answer from), background jobs, the student's own domain, and traces (a record of each answer) |

**Cost.** An idle platform costs close to nothing (S3, DynamoDB on demand, CloudFront and Lambda only when used). The cost drivers are student traffic, AI use (capped per student by you) and stored data. Choose **pay-as-you-go** for CloudFront (the "Switch to a plan" banner in the AWS console is an optional monthly bundle; a class does not need it) and add an **AWS Budget** with an email alert in the AWS console. Student custom domains use CloudFront multi-tenant tenants: check their price in your AWS billing console. The key that **signs the student kit** (see section 9) is an AWS KMS key and costs about **$1 per month**.

## 2. How to run a command

Every command in this guide starts with `npx -y <package>`, where `<package>` is the release file on GitHub. There are two ways to write it.

**The newest version (recommended).** Always fetches the newest release. `npx` remembers any address it has downloaded, so a plain `latest` link can keep running an old copy; adding a changing `?v=` makes it fetch fresh every time (GitHub ignores the query):

Linux, macOS, AWS CloudShell:
```bash
PKG="https://github.com/abhtft/class-hosting-platform/releases/latest/download/class-platform-teacher.tgz?v=$(date +%s)"
npx -y "$PKG" version
```
Windows PowerShell:
```powershell
$PKG = "https://github.com/abhtft/class-hosting-platform/releases/latest/download/class-platform-teacher.tgz?v=$([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())"
npx -y $PKG version
```
Run that line once per terminal window, then use `npx -y "$PKG" <command>` (PowerShell: `npx -y $PKG <command>`). `version` prints the version you got, so you can confirm it.

**A pinned version** (to repeat a result, follow a guide written for one version, or go back after a problem):
```bash
PKG=https://github.com/abhtft/class-hosting-platform/releases/download/v3.1.0/class-platform-teacher-3.1.0.tgz
```
Replace `3.1.0` with the version you want (all versions are on the repository's Releases page, each with its changelog and checksum).

In the rest of this guide `<package>` means `npx -y "$PKG"` and `--profile <name>` is the AWS profile of the account (see section 3). Add `--dry-run` to the commands that change things to see every AWS command without running any.

## 3. Before you start

| You need | Notes |
|---|---|
| An **AWS account** | A brand new account may refuse its first CloudFront distribution until AWS verifies it. The installer detects this and says so; open an AWS Support case ("Account and billing") and ask them to verify the account for CloudFront. |
| **Node 20 or newer** and the **AWS CLI**, signed in | **Easiest: AWS CloudShell** (section 3.1): both are already there. On your own computer: Node from https://nodejs.org/ and the AWS CLI with `aws configure` using an IAM user that has **AdministratorAccess**. |
| Optionally, **a domain you control** | Without one the platform works on free `cloudfront.net` addresses, which is best for a first try. With one, students get `<name>.yourdomain` addresses and the portal is at `deploy.yourdomain`. |

You do **not** need the SAM CLI, Docker, Python, git or an npm account.

### 3.1 AWS CloudShell (nothing to install)
Sign in to the AWS console and open **CloudShell** (the terminal icon at the top). It is already signed in as you, so there is no access key and no profile. It needs Node 20+: check `node --version`; if older, run `sudo dnf install -y nodejs22` (the installer prints this hint too). If the window closes during the 10 to 15 minute build, open CloudShell again and run the same install command: it carries on.

### 3.2 On your own computer
Create an IAM user with **AdministratorAccess** (IAM, Users, Create user), then an access key (Security credentials, Create access key, use case "Command Line Interface"), and run `aws configure --profile mine`. Use that profile name wherever this guide says `--profile <name>`. **If you have more than one AWS profile** (for example a live class in another account), always pass `--profile`, or run `export AWS_PROFILE=<name>` in that terminal, and check with `aws sts get-caller-identity --query Account --output text` before anything that changes AWS. A command without a profile runs on your default one. Use a dedicated user, turn on MFA for it, and delete its access key when you no longer need it. Or let `setup` (section 10) save the key for you.

## 4. Install

```bash
<package> install
```

It asks only what has to be decided now:

1. **Which AWS account**: only when your computer has several profiles and none was chosen (never in CloudShell). Before it creates anything it shows the **AWS account number and user** and asks you to confirm.
2. **Use your own domain?** (default: no). A domain cannot be added to an existing install later, so this is the one optional choice asked now. If yes: the domain, for example `apps.example.com` (student sites become `<name>.apps.example.com`, the portal `deploy.apps.example.com`).
3. **Teacher login name and password** (typed twice, hidden).
4. **Tell you when a new version is released?** (default yes). A notice only; nothing ever updates by itself.

Then it builds the platform (10 to 15 minutes, because CloudFront is slow), publishes the portal pages, the student kit and the student editor tools, and runs the full check (section 9): a throwaway student publishes a small sample site that must come up live. **Every feature is installed** (backends, class AI, Gemini, class storage, custom domains); each stays off for every student until you switch it on for that student.

If the window closes in the middle, run the same command again: it waits for or picks up the stack AWS was building. If it prints **a note that custom domains could not be set up**, the rest still works; see section 7.

### 4.1 Installing with your own domain: three DNS records
With a domain there are two pauses, because DNS belongs to you. Over the whole install you add **three records** at your DNS host:

| # | When | Record | Purpose |
|---|---|---|---|
| 1 | Printed first | CNAME `_abc….<domain>` pointing at an `….acm-validations.aws.` value | lets AWS issue the certificate for `*.<domain>` |
| 2 | After the build | CNAME `*.<domain>` pointing at a `….cloudfront.net` address | all student sites |
| 3 | After the build | CNAME `deploy.<domain>` pointing at a different `….cloudfront.net` address | the portal |

Steps:
1. The first run prints record 1 and stops. Add it, wait a few minutes (AWS checks within minutes), then **run the same command again with the domain**: `<package> install --domain <your domain>` (add `--profile <name>` if you use one).
2. The build runs. It prints records 2 and 3. Add both.
3. Run `<package> finish-domain` (in the guided mode it asks you to press Enter instead). It attaches the domain to the portal and publishes the pages.
4. Set your teacher login if the installer did not (section 5), then run `verify`.

**Tips for any DNS host** (Cloudflare, GoDaddy, Route 53, ...):
- Enter the **name without the domain ending** if your host adds it for you (for the first record, `_abc…publish`, not `_abc…publish.example.com`).
- Enter the value exactly as printed (a trailing dot is fine).
- At **Cloudflare** the records must be **DNS only** (grey cloud), never proxied (orange).
- Check a record from the authoritative server, which updates at once: `nslookup -type=CNAME <name> <one of your DNS host's nameservers>`.

## 5. Your first class: teacher login, tokens, students

1. **Teacher login.** The guided install sets it. If you installed with flags, or want a new password: `<package> teacher <name>` (password typed twice, hidden). A new login can take about a minute to work. It is kept encrypted. After five wrong passwords in a row each new try waits (1 minute, doubling up to 15), and you get one alert e-mail; the right password, or setting a new one, clears the wait. On a platform installed before version 2.23.0, run `node admin.mjs teacher-migrate` once after the update ([TEACHER_SIGNIN.md](TEACHER_SIGNIN.md)).
2. Open `https://deploy.<your domain>/teacher.html` (or the `cloudfront.net` address printed at the end of the install) and sign in.
3. **New token**: choose a student name and the number of days. The token is shown **once**; copy it, or use **Copy message for the student**.
4. The student opens your portal's home page, signs in with the token, and follows the **Start here** card: one command connects their AI editor, and they say "set up my class project" and "publish my site". A token that expires stops the student's pipeline; the student asks for regeneration and you approve it on the **Requests** tab.
5. In the student's panel on the teacher page you can **Extend**, take the site **offline** or **revoke** the token, and switch features on (next section).

## 6. Features

Every feature is **installed**; **nothing is on for a student until you switch it on** for that student in their panel. So having all of them available costs almost nothing.

| Feature | What the student gets | What you need |
|---|---|---|
| **Backend** | one small server-side function behind their site (`/api/...`), with a monthly allowance of runs that you set | nothing extra |
| **Class AI** | a capped, revocable AI key their backend uses (their code needs no key of its own): OpenRouter, or Google **Gemini** (`gemini-3.5-flash-lite`); you set the spending cap and period per student | your own AI keys, saved once (below) |
| **Class storage** | a small private database and file area for their backend, with hard size caps | nothing extra |
| **Background jobs** | work that takes longer than a request (a chain of AI calls, a report): the page starts a job and asks for the result later | nothing extra; the student needs the backend |
| **Class knowledge** | books (PDF, text, Markdown, HTML) their app answers from, with page and source, and "The books do not say." when the books do not answer; plus a **class library** you build once and every student can search | the Google key saved once (below); it reads the books |
| **Traces** | a step-by-step record of each answer their app gives (the question, which passages were found, the AI call, the cost) | nothing extra; the student needs the backend |
| **Project sync** | their source files on the platform: the same code on every computer, and **team projects** you make (the **Projects** tab: members, files, history, put a file back, freeze, delete). Not Git: whole files, and a file two people changed is never overwritten silently. Always available, nothing to switch on, cents of storage. You can read students' source files; tell them. See [PROJECT_SYNC.md](PROJECT_SYNC.md) | nothing extra |
| **Custom domain** | their own domain for their site | see section 7 |

**Background jobs, in a few words.** A web request stops after 27 seconds. With jobs on for a student, the same code also runs as a second function with a longer limit, and the site can start a job (`POST /api/_jobs/<name>`) and poll for the result. You switch it on in the student's panel (the **Background jobs** card under Backend) and set three limits: **jobs a day** (default 20), **at the same time** (default 1) and **minutes per job** (default 5, at most 15). It is off for every student until you switch it on. Cost: a job is billed like any function run at the backend's memory (3,008 MB): about **1.5 cents for a full 5-minute job** and about a fifth of a cent for a 40-second job (approximate; see [BACKGROUND_JOBS.md](BACKGROUND_JOBS.md) section 13). The daily limit and the time limit bound it; the platform also runs at most **2 jobs at once in total** (a new AWS account may have only 10 concurrent Lambda executions). A job never shows a visitor the student's own error text (it may contain a secret): the student reads it with `npm run logs` (job lines are marked `[job]`). Results are kept one day, and a job result may be at most 100 KB. After you switch jobs on, the student publishes their backend once more so the job function gets their latest code.

**Class knowledge, in a few words.** Switch it on in the student's panel (the **Class knowledge** card). Their app searches its own shelves and the class library; they can also put books in a `knowledge/<shelf>/` folder of their project and run `npm run knowledge` (a deploy does it too). Reading a textbook costs a few US cents once; the class-wide ceiling for adding books is **$3 a month** by default, and searching keeps working when it is reached. Default limits per student: 5 shelves, 20 books, 5,000 passages, 50 MB, 500 searches a day, 25 MB per file. Build the **class library** on the **Library** tab (only add books you may share). Scanned pages without text are skipped. The platform never shows you what a student's shelf contains, only counts and sizes.

**Traces, in a few words.** Open the **Traces** tab to see answers newest first and open one to see each step. A student's **Traces** card sets what is stored: **numbers only** (the default: no question or answer text is stored), **masked** text (emails, phone numbers and identifiers hidden) or **full** text; how long it is kept (30, 60 or 90 days, default 90, then deleted automatically); a daily limit; and whether the student can see their own app's traces (`npm run traces` in their project). **Download archive** produces one compressed file for all students or one, and a banner reminds you before traces expire. A daily table on the Traces tab counts answers, refusals, errors and cost; with the alert email set (section 13a) you get an email when refusals jump. Only store text for students whose users know their questions are recorded; the file you download may contain personal text.

**The compute worker (optional).** A small machine for heavy checks, off until you start it, teacher-only, about $4 a month. It is not part of a normal install and has no tasks yet. See [COMPUTE_WORKER.md](COMPUTE_WORKER.md) and install it only if you need it: `<package> plan --enable worker`.

**Saving your AI keys** (hidden prompts, stored in AWS Secrets Manager, never in a file):
```bash
<package> secrets
```
Paste the OpenRouter management key and/or the Google Gemini key (press Enter to skip one). The Google key is also what reads books for class knowledge. Until the keys are saved, switching AI on for a student answers with a plain message ("the key is not set up yet... use the secrets command"), not an error.

**Choosing which features the platform has.** The default installs all of them except the compute worker. To install fewer, use `install --features backend,storage` (or `--features none`). To change later:
```bash
<package> plan --enable ai,gemini          # shows the change and a plan id (also adds what they depend on)
<package> apply <plan id>                  # runs exactly that plan
<package> plan --disable storage           # and the same for removing one
```
Dependencies: `ai`, `storage`, `knowledge` and `traces` need `backend`; `gemini` needs `ai`; custom domains need `backend`. The feature names are `backend`, `ai`, `gemini`, `storage`, `knowledge`, `traces`, `customdomains` and `worker`; **`worker` is never part of the default** (it costs money while it exists): ask for it with `plan --enable worker`. `connector`, `leads` and `preview` are asked for the same way. `preview` (a private preview address for every project) needs your own domain and a certificate for a second name first: [PREVIEW.md](PREVIEW.md).

## 7. Custom domains for students

A student can use **their own domain** (for example `www.theirname.com`) for their site. It is part of the install (CloudFront multi-tenant: two small functions, a connection group and one multi-tenant distribution, which the installer creates and `destroy` removes). There is one address that matters: the platform's **custom-domain address** (a `….cloudfront.net` name, also called the routing endpoint). It is shown on the student's page and printed by the setup (`Students point a CNAME at <address>`).

### 7.1 Steps
1. On the teacher page, in the student's panel, switch **Custom domain** on.
2. The student opens their page and sees the **Custom domain** card. They own a domain (any DNS host). They add **one CNAME**, for a *subdomain* of their domain, pointing at the **custom-domain address from their page**.
3. **Only after the CNAME exists**, the student types the domain into the card and presses Save.
4. The card moves on its own through:

| What the card says | What is happening |
|---|---|
| "Waiting for your DNS record. Add the CNAME shown below" | the CNAME is not yet seen at the custom-domain address |
| "DNS found. Issuing your HTTPS certificate (usually 1-5 minutes)" | CloudFront is issuing a free certificate |
| "Certificate ready. Finishing setup (usually 1-5 minutes)" | the domain is being attached |
| "Your custom domain is live." | `https://<their domain>/` now shows their site |

### 7.2 What to tell students
- Type `theirname.com` or `www.theirname.com`: the site goes live at **`www.theirname.com`** first (one CNAME). Any other subdomain (`app.theirname.com`) also works, with one name only.
- **With and without www.** Once the www address is live, the card offers **"Also open theirname.com"**. A bare name cannot have a CNAME, so the student adds an ALIAS-style record pointing at the same custom-domain address (Cloudflare: a CNAME on `@`, flattened automatically; Route 53: an A record with Alias; others: ALIAS or ANAME) **plus two TXT records** (`_cf-challenge` and `_`, both with the custom-domain address as value) that prove ownership. The platform then issues one certificate for both names, and `theirname.com` sends visitors to `www.theirname.com` with a permanent (301) redirect, so search engines see one site.
- A DNS host with no ALIAS/ANAME record: use the host's **forwarding/redirect** of `theirname.com` to `https://www.theirname.com` instead (no platform step; some hosts forward only `http`). On Cloudflare the simplest alternative is a proxied placeholder record on `@` plus a Redirect Rule to `https://www.theirname.com`.
- The platform's own addresses (`<name>.<your domain>`) have **no www form**: the platform's certificate covers one level only.
- At **Cloudflare** the record must be **DNS only** (grey cloud).
- The CNAME must exist **before** saving the domain. CloudFront checks ownership first.
- The domain must **not** be under your platform's own domain (`something.apps.example.com`): those names are already served by the platform.
- To remove it, the student uses the remove button on the same card; then they can delete their CNAME.

### 7.3 The most common mistakes
| Message or symptom | Cause and fix |
|---|---|
| "CloudFront refused this domain: The specified domain name isn't valid. Update the domain name to point to the expected CloudFront resource." | The CNAME does not point at the **custom-domain address**. The usual slip is using the platform's *site* address (the target of your `*.<domain>` record) instead. Edit the CNAME to point at the address shown on the student's page, wait a minute, Save again. Check what DNS really answers with `nslookup -type=CNAME <their domain> <authoritative nameserver>`: it must print the custom-domain address. |
| The card stays on "Waiting for your DNS record" | The record is missing, has a typo, or is proxied. At Cloudflare set **DNS only**. |
| The Custom domain switch is missing from the student's panel | Custom domains are not set up on this platform yet: run `<package> custom-domains` (about 10 minutes, safe to repeat). |
| "Owner not enabled for you" on the student's page | You have not switched Custom domain on for that student. |

### 7.4 Setting it up, retrying or removing
- The install sets it up. If that step failed (it never fails the install; it prints a note), or your platform was installed before this existed: `<package> custom-domains` (about 10 minutes; it finds what exists and resumes).
- To switch it off completely: `<package> custom-domains --disable` (asks first; every student's custom domain stops working and the CloudFront pieces are deleted; their DNS records are theirs to remove). AWS keeps one empty, automatic default connection group that cannot be deleted; it costs nothing.
- `destroy` removes these pieces before the stack, and `transfer` recreates them in the new account.

## 8. Keep it up to date

You are told about a new version in three ways (if you said yes at install): the notice in `status`, the "Teacher tools" notice in your editor, and the changelog on GitHub. **Nothing ever updates by itself.**

**In your portal.** The teacher page shows a card on its main screen when a newer release is out (only if you said yes at install), with what changed and the `upgrade` command to copy; **Hide** keeps it away until the next version, and a release whose notes start with "Security" shows in red and comes back once a day. The **Version** tab always shows the version your portal runs, the newest release, the command, and the command to go back to the version you ran before (8.1). Your browser asks GitHub at most once a day; the tab has a **Check for a newer version now** button. Each project shows its kit as up to date, behind or a development kit, and a student's page shows the same with the kit's notes and `npm run kit update`. These cards only show and copy: nothing in the portal can start an update.

```bash
<package> status                    # the version your account runs, the features, and whether a newer release exists
<package> plan                      # what updating to this package's version would change (changes nothing)
<package> apply <plan id>           # runs exactly that plan, then republishes the portal pages, student kit and editor tools
<package> upgrade                   # plan, show, ask, apply in one go
```

Run these with the **newest** package (section 2); a pinned older copy will tell you a newer one exists.

Safety rules that are enforced:
- An update that would **replace or remove** a table, bucket, secret, parameter or distribution is **refused**; nothing is changed.
- `apply` only runs the plan that was shown, by its id; if the change set changed or expired, you get a new plan.
- New features arrive off for every student; the custom-domain ids and every setting you have are carried over.
- Students' projects follow your version by themselves: the next time a student runs `npm run deploy` or their editor's `status`, the kit's own files are brought in line with your portal (see 8.1). Nobody is asked, and a copy of every replaced file is kept.

After an update, move your editor tools to the same version (the `apply` message prints the exact command), then restart the editor:
```bash
<package> editor-update              # or ask the AI: "update my editor tools"
```

### 8.1 Your students follow your version, and how to go back
The student kit (the rules for their AI editor, `tools/`, the deploy script and the class AI and storage helpers) comes from **your** portal, and a student's project **keeps itself in line with it**. Before a `deploy` or a `status`, the project compares its own kit files with the ones your portal publishes; if any differ it replaces them first (nobody is asked), keeps a copy of every replaced file in the project's `.kit-backup/` folder, and then carries on. Only the kit's own files change, never the student's code. A student who edited a kit file loses that edit (the copy is in `.kit-backup/`), which is the point: every student behaves the way your platform expects. So after you update (section 8), students follow on their next command.

A student's token is **per project**: they run `npm run login` inside each project, and it is saved in that project's `.env.local`. There is no computer-wide token, so two windows can never end up signed in as the same student by accident.

**If a new student kit causes trouble, go back.** A deploy never changes a student's kit, so students who have not updated are not affected. A student who updated goes back with `npm run kit update -- --to <previous version>` (every released kit stays on the portal under `kits/<version>/`). To put back the portal pages and the editor package too, publish the previous release again:
```bash
npx -y https://github.com/abhtft/class-hosting-platform/releases/download/v<previous version>/class-platform-teacher-<previous version>.tgz publish --profile <name>
```
(`upgrade` and `apply` print this exact command, with your previous version filled in.) It does not change the AWS stack. Try each release on a throwaway student first.

**Only released kits reach students.** `portal-publish` keeps a clean tagged release in `kits/<version>/` and lists it in `kits/index.json`; a development build (a `-dev` version or a dirty checkout) is published at the portal's root for testers (`npm run kit update -- --dev`) and is never offered by `npm run kit update`, the update notice or the Update kit workflow.

## 9. Check that it works: verify

```bash
<package> verify
```
Asks for your teacher login (used once, never saved), then acts like a student and a visitor would, with a throwaway student it creates and removes again:
- the portal pages, the student kit and the editor package are published;
- the teacher page and student pages refuse a visitor without a login;
- your teacher login works; a student token can be created and used;
- every feature the platform has is offered to students;
- the student kit is **signed by your platform's key** (a kit that is unsigned, or signed by another key, is named), and **every published file** (pages, downloads, kit, editor packages) is exactly the one the signed list names;
- a **sample site is published and is live** on your own address, and a site that does not exist is refused.

Each line is `ok` or `FAIL` with the reason. It leaves nothing behind. Run it after an install, an update, a feature change or a transfer. `verify --no-login` runs only the public checks.

### Kit signing (what it protects, and the one rare thing students may have to do)

Students' projects update their kit (the tools and rules they run) from your portal before every deploy. So that being able to write the portal's files is **not** enough to change what runs on a student's computer, the platform creates a signing key in AWS KMS (about $1 per month; the private half never leaves AWS, and none of the platform's functions can use it). Every time the portal is published (install, upgrade, `publish`), the kit's version file is **signed with your credentials**. Each student's project pins the public key from its first signed kit and from then on accepts a kit update only if it is signed by that key and is not older than the one it has (a rollback you publish is always newer).

- You do nothing day to day. An existing platform gets the key with the next **upgrade**; students pin it with their next deploy.
- If a student's project ever refuses a kit ("not signed by the key this project trusts"), their deploy still works with the kit they have, and they tell you. The cause is almost always that the platform moved to a **new AWS account** (a new key). Tell them to run `npm run trust` in their project: it shows the old and the new key, and they type the first four characters of the new one to confirm.
- **The portal's other files are covered too, by audit.** The signed version file also lists the sha256 of every file published next to it: the pages, the student downloads, the kit and every editor package (`class-platform-mcp`). `verify` fetches each one from your live portal and compares, so a changed page or a swapped editor package is named even by someone who can write the portal's files but cannot sign. If it ever reports a difference you did not cause, run `publish` again from a trusted computer and check who can write to the bucket. A browser or `npx` cannot check a signature itself, so for these files the audit is yours to run (run `verify` after every publish and now and then).
- Not covered: editor packages published before this check existed (old pinned versions) are not in the list until the editor is set up again with the newest one.
- `destroy` removes the key (AWS keeps it for 7 days before deleting it).

## 10. Use your AI editor: the teacher tools

The tools are all named `platform_...` (for example `platform_status`) so they cannot be mixed up with the student tools; the assistant is told to call `platform_status` first in a session.

Do everything above by talking to your AI editor, the same way students do. One command, once per computer:
```bash
<package> setup
```
It asks which AWS profile to use, or lets you paste an AWS access key (hidden) that it saves as its own profile `class-platform` (after a backup of your AWS credentials file; your other profiles are never touched); shows the AWS account and asks you to confirm; then adds the teacher tools to **VS Code** and **Antigravity** (after a backup of their settings, one entry called `class-platform-teacher`, pinned to this version). In CloudShell there is nothing to save. Restart the editor, then say things like:

- "Check my AWS account for the class platform"
- "Verify the platform" (public checks; the full check needs your password in a terminal)
- "A new version is out: plan an update", then "apply it"
- "Turn on class storage"
- "Update my editor tools" (moves its own entry to the newest release, after a yes and a backup)

| Tool | Does | Asks first |
|---|---|---|
| `platform_check_environment`, `platform_status`, `platform_verify`, `platform_plan_update`, `platform_job_status` | read, check or explain | no |
| `platform_install`, `platform_finish_domain`, `platform_apply_update`, `platform_publish_portal`, `platform_update_editor_tools` | change AWS or the editor settings (installs and updates run in the background; `platform_job_status` shows progress) | **yes** |
| `platform_teacher_login` | explains how to set the password | n/a |

The AI never sees a password or key: those are typed in your own terminal. The editor tools cannot delete the platform, take a password or key, or touch IAM users. Anything destructive or secret is a terminal command (section 15).

## 11. Back up, and move to another AWS account

**Back up** everything a class has made:
```bash
<package> export my-backup
```
Writes a new private folder with the student tokens and settings, stored student data, published sites and files, the teacher login and the student key map. It holds student AI keys and the teacher login hash: keep it private and delete it when you no longer need it. It does not hold your AI keys secret (use `secrets`), student backend functions or custom-domain registrations. `<package> import my-backup` restores a backup into the platform in the account you are signed in to. It deletes nothing, and repeating the **same** backup into the same platform is safe.

> **One platform, one class.** Import into a platform you have **just installed** (after a rebuild, or in a new account). Import **replaces the teacher login** with the one in the backup, and copies the backup's sites over any site with the same name. So it refuses a platform that already has students who are not in the backup, and it refuses a clash of site names outright. If you really want two classes in one platform, add `--merge`: the existing teacher login is then kept and the two classes share the platform (a clash of names is still refused). There is no supported way to merge two live classes cleanly: to run two classes, install a second platform (a separate stack, ideally a separate AWS account). Never import into an account that hosts a class you care about without taking its own `export` first.

**Move the class to another AWS account:**
```bash
<package> transfer --from <old profile> --to <new profile>
```
It shows both accounts and asks you to **type both account numbers** and your **teacher login**, then, in order: installs the same platform (same features, same domain, custom domains included) in the new account; copies the data (the old account is only read); runs the full check on the new platform; and writes **`class-transfer-dns.csv`** (open it in a spreadsheet; in CloudShell use Actions, Download file) with every DNS change: first the certificate record (add it before anything else), then the two records you switch (`deploy.<domain>` and `*.<domain>`) with old and new values, then one row per student who uses their own domain, with the new custom-domain address, then one row per Chatwoot bot (the business, the agent, and the old and new bot address that the business pastes into its Chatwoot bot).

**What the move carries:** students, sites, stored data and files, the teacher login, your AI keys secret, the Chatwoot part (businesses, agents and their versions, saved media and feedback, and each bot's secret), and every student backend's own settings (environment values). Secret values go from account to account through a private temporary file that is deleted at once; they never appear on a command line, in the backup folder or in a report. Platform settings that belong to one account (names, addresses, sign-in pools) are not copied: the new platform makes its own.

**After the move**, the command ends with a short list of what is left for people to do, only for what applies to your class:
- **Students with a backend** publish again. Their own settings come back by themselves on that first publish, with any address of the old platform changed to the new one.
- **Apps with sign-in** run `npm run signin -- on` again (sign-in pools belong to one account).
- **Sites with the get-in-touch card or Studio chat** publish again, so their pages carry the new addresses.
- **Each Chatwoot business** pastes its new bot address (from the CSV) into its bot.
- **Students with their own domain** change the CNAME to the new address, then register the domain again on their page.

If your domain needs the certificate record, the first run stops after printing it: add it, wait a few minutes, run the same command again. Stop students from publishing during the move; anything published after the copy is not included. After the new platform passed its check (it now also checks the Chatwoot part when it is on) and you switched DNS, run the same command once more with `--finish` to attach your domain. Keep the old account about a week, then remove it with `destroy`.

**What has been proven.** `export`, `destroy --everything`, a fresh `install` and `import` were rehearsed end to end on a real AWS account (students, sites and stored data came back, with the old teacher login). `transfer` has only been tested with simulated accounts: treat it as **experimental**, rehearse it with a throwaway class first, and keep the old account until the new one is verified.

### 11.1 Rebuild or restore step by step
Use this after `destroy --everything`, or to bring a class into a new account. The order matters: **install first, import second, DNS in between.**
1. `<package> export <folder>`: make the backup first, and check it is not empty.
2. `<package> destroy --everything` (only if you are rebuilding). Your DNS records stay: they are yours.
3. `<package> install --domain <your domain>` (or without a domain). If it prints a certificate record, add it at your DNS host (Cloudflare: **DNS only**) and run the same command again.
4. When the build finishes it prints two records. The CloudFront addresses are **new**: change `*.<domain>` and `deploy.<domain>` to them, then run `<package> finish-domain`.
5. `<package> verify`, to prove the empty platform works.
6. `<package> import <folder>`: the students, sites and stored data come back, and the teacher login becomes the one from the backup (use your old password).
7. `<package> secrets`: your AI keys are not in a backup (after a `transfer` they are already copied, so skip this).
8. Students who had their own domain register it again on their page (it is not in the backup), pointing their CNAME at the new custom-domain address.

## 12. Start over or remove everything

```bash
<package> destroy                    # remove the platform; keeps student data and your AI keys
<package> destroy --everything       # for a test account: also removes the student data, parameters and AI keys
```
First it shows what it will remove (students, distributions, buckets, functions, tables), then asks for your **teacher login** (checked against your portal; if the portal does not answer, the typed phrase still applies) and for you to type the stack name (or `delete everything`). It removes the custom-domain pieces first, empties the sites bucket including every old version, deletes the stack (CloudFront takes 15 to 25 minutes), deletes the students' backend functions (`sd-...`, created at run time, not part of the stack) with their log groups (`--everything` also clears the platform's own log groups), removes the installer's staging bucket and its saved state. **Your DNS records are yours to remove**, and so are the per-student AI keys at OpenRouter (revoke them in its dashboard). A "start over" is `destroy --everything`, then `install`.

## 13. If something goes wrong

| Message or symptom | What to do |
|---|---|
| "AWS has not verified this account for CloudFront yet", or the stack fails with "Your account must be verified before you can add new CloudFront resources" (HTTP 403) | AWS requires a one-time verification before an account may create CloudFront distributions, and it can ask again. Open an AWS Support case (Account and billing), quote the message and the request id, and retry when AWS confirms. The installer prints this explanation itself (with the request id) when the stack fails. If a **first install** failed, it left an empty failed stack: clear it with `<package> destroy --everything` (it holds nothing of yours). If an *update* failed, the platform was rolled back and keeps working: do not destroy it. |
| "not allowed to use CloudFront" or `AccessDenied` | Attach AdministratorAccess to the IAM user (a user with no policy can sign in but every call fails). |
| "The AWS CLI is not installed" or "could not sign in" | Install the AWS CLI and run `aws configure`, or use CloudShell. |
| "The platform ... already has students that are not in this backup" (on `import`) | You are importing into a platform that is already in use. Import into a freshly installed one instead (see section 11), or add `--merge` if you want both classes there. |
| I cannot sign in as teacher after an `import` | The import replaced the teacher login with the one from the backup: use the login you had when you made the backup, or set a new one with `<package> teacher <name>`. |
| "The stack ... already exists" | The platform is already installed: use `status`, `plan`, `upgrade`. To start over: `destroy --everything`. |
| "failed state (ROLLBACK_COMPLETE)" | The install failed part-way. Read the reason (`aws cloudformation describe-stack-events --stack-name student-hosting --profile <name> --query "StackEvents[?contains(ResourceStatus,'FAILED')].[LogicalResourceId,ResourceStatusReason]" --output text`), then `<package> destroy --everything` to clear it, fix the cause and install again. |
| An AWS CLI command you copied acts on the wrong account | The AWS CLI's own hints do not include `--profile`, so they run against your **default** profile. Always add `--profile <name>`, or run `export AWS_PROFILE=<name>` for the session, and check with `aws sts get-caller-identity`. Keep a production account in a profile you never use for tests. |
| A window closed during the install | Run the same install command again; it carries on. |
| The certificate stays pending | The validation record is missing, mistyped or proxied (Cloudflare: DNS only). AWS checks again within minutes. |
| The install says custom domains could not be set up | The rest works. Run `<package> custom-domains` later; it resumes. |
| `finish-domain` reports an alias conflict | Another CloudFront distribution (maybe in another AWS account) already claims that name or an overlapping wildcard. Use a different domain for this platform, or remove the old claim. |
| `npx` runs an old version | You used a plain `latest` link that `npx` remembered. Use the newest-version command with `?v=` (section 2), or a pinned address, or run `npm cache clean --force` once. |
| A command printed `node setup.mjs ...` | That form only exists in a git clone; in the package use `npx -y "$PKG" <command>`. |
| Switching AI on says the key is not set up | Run `<package> secrets` and paste your key(s). |
| `verify` fails on "The teacher can sign in" right after setting the login | A new login takes up to a minute; wait and run `verify` again. |
| A plan is **Blocked** | The update would replace a data-holding resource. Nothing changed; open an issue with the plan. |
| A student's site does not update | Ask the student to publish again; CloudFront refreshes within a minute. If a student reaches the old version, check their token has not expired. |

Open an issue on the repository with the version (`version`) and the exact message (never paste passwords, tokens or keys).

## 13a. Alerts, cost and recovering a file

**Alerts and a cost budget (the install asks for them).** The guided install asks for an e-mail address and a monthly budget (default $10). It stores the address, creates an **AWS Budget** that e-mails at 80 percent and 100 percent of the amount and when 100 percent is forecast, and switches on the error alarms below. **AWS sends a confirmation e-mail to the address: open it and confirm, or nothing is delivered.** With flags: `install --alert-email <your address> --budget 10`, or `--no-alerts` to skip. On a platform that was installed without them:
```bash
<package> alerts --email <your address> --budget 10   # stores the address and creates the budget
<package> plan                                          # shows the alarms that would be added
<package> apply <plan id>
```
`verify` shows a warning (not a failure) when either is missing. The cost drivers are student traffic (there is no per-site traffic cap), AI use (capped per student by you) and stored data; look at the **Usage** tab now and then.

The platform e-mails the address when something is wrong: a crashed function, throttling, many server errors from student backends, the daily sweeper failing, and, with traces on, a jump in refusals.

| Alert | Fires when | What to do |
|---|---|---|
| `lambda-concurrency-near-limit`, `lambda-throttles` | account-wide function concurrency is near the limit, or invocations were throttled | other apps in the account can be throttled; use **Backend: off** for the busiest student |
| `portal-function-errors`, `backend-gateway-errors` | platform code crashed | read that function's CloudWatch logs |
| `sweeper-errors` | the daily sweeper failed on a site or domain (it retries next day) | read the sweeper logs |
| `backend-5xx` | 20 or more server errors from student backends in 5 minutes | read the logs of the busiest `sd-*` function |

**How many students can use the AI at once (capacity).** Every student request can hold up to four function executions at the same moment (the gateway, the student's function and the function it calls), and a new AWS account allows only **10** in total, so by default only about 3 requests run at once and a class of 30 asking together will often see "busy". Ask AWS for more (free, usually granted within a day): AWS console, **Service Quotas**, **AWS Lambda**, **Concurrent executions**, request **1000**. Then run `plan` and `apply <plan id>`: the installer reads the new limit and raises the caps (about `(limit - 10) / 4` requests at once; 1000 allows about 247, 8 per student, 494 requests a second), and the gateway waits up to 1.5 seconds for a free slot before it answers "busy", while the student kit asks again up to three times. `verify` shows a warning until the account can serve a class of 30. `tests/live_load.py` measures it on a real platform.

**Recovering a file (S3 versioning).** The site bucket keeps old versions: an overwritten or deleted site file is recoverable for **30 days**. Uploaded zips (`uploads/`) are removed after 1 day. The bucket name is the physical id of `SitesBucket` in the stack.
```bash
aws s3api list-object-versions --bucket <bucket> --prefix sites/alice/index.html --profile <name>
aws s3api copy-object --bucket <bucket> --key sites/alice/index.html --copy-source "<bucket>/sites/alice/index.html?versionId=<VersionId>" --profile <name>
# if the file was deleted: remove its DeleteMarker, which brings the previous version back
aws s3api delete-object --bucket <bucket> --key sites/alice/index.html --version-id <DeleteMarker VersionId> --profile <name>
```
Pages cached by CloudFront show the restored file after the cache expires or an invalidation.

**What a backup (`export`) contains, and what it does not.** It contains tokens and settings, the teacher login, stored student data, the published sites and files, and **class knowledge** (every student's books, the class library and their search indexes). It also contains the **project source files** (personal and team projects, with their history). It does **not** contain traces (they expire after 30 to 90 days: download an archive from the Traces tab to keep them), the AI keys (enter them again with `secrets`), student backend functions (students publish again) or custom domains. Students' stored data can also be restored to any point in the last 35 days (point-in-time recovery).

## 14. All commands

`<package>` = `npx -y "$PKG"`. Common flags: `--profile <name>` (which AWS profile), `--dry-run` (show every AWS command, change nothing), `--yes` (skip the confirmation; for scripts).

`--stack <name>` picks which platform in the account a command works on (default `student-hosting`). A second platform in the same account, such as a test copy `student-hosting-dev`, gets its own keys (`/student-deploy-dev/...` in Systems Manager) and its own AI secret (`openrouter-dev`), and the installer keeps its choices in its own file, so commands for one never touch the other. Its students still share the account's `sd-` names for their backends, so use site names in it that the main platform never uses. A platform installed before this change keeps the names it has.

**How the platform is chosen.** `--stack <name>`, else the `STACK_NAME` variable, else the one this folder knows from its saved install state. When the folder knows two or more and you name none, a command that changes something (`apply`, `upgrade`, `publish`, `alerts`, `teacher`, `secrets`, `import`, `custom-domains`, `finish-domain`, `save-live`, `ai-routes set` and `reset`, `destroy`, and `verify` with your login) and `plan` asks "Which platform?". With `--json` or without a terminal it is refused instead, and `--yes` does not answer. Commands that only read carry on with the default. Every command that talks to AWS prints one line first, for example `Stack: student-hosting-dev, AWS account: 1234, profile: default` (on stderr with `--json`). `--help` or `-h` only prints the help, and a misspelt flag stops the command.

| Command | What it does |
|---|---|
| `install [--domain <d>] [--features a,b \| none] [--alert-email <e> --budget <usd> \| --no-alerts]` | guided install (also with flags and no questions); resumes if interrupted |
| `alerts --email <e> [--budget <usd>]` | store the alert address and create the monthly budget on an existing platform, then `plan` and `apply` to switch the alarms on |
| `finish-domain` | step two of a domain install, after the DNS records are added |
| `teacher <name>` | set or reset the teacher login (password typed twice, hidden) |
| `secrets` | save your OpenRouter and/or Gemini keys in AWS Secrets Manager (hidden) |
| `status` | the version the account runs, features, portal address, whether a newer release exists |
| `plan [--enable a,b] [--disable a] [--certificate-arn <arn>]` | show what an update or a feature change would do; changes nothing. `--certificate-arn` uses another certificate from then on (it must be issued and cover your names) |
| `apply <plan id>` | run exactly that plan, then republish the portal, student kit and editor tools |
| `upgrade` | plan, show, ask, apply |
| `verify [--no-login]` | the full outside-in check with a sample site |
| `custom-domains [--disable]` | set up (or remove) what students need to use their own domain |
| `publish` | republish the portal pages, student kit and editor tools |
| `export <folder>` / `import <folder> [--merge]` | back up a class / restore a backup into a freshly installed platform (refuses a platform with other students; `--merge` keeps the existing teacher login) |
| `transfer --from <p> --to <p> [--csv f] [--finish]` | move the class to another AWS account |
| `setup` | one-time: save your AWS access and add the teacher tools to your editor |
| `editor`, `editor-update` | add the teacher tools to your editor / move them to the newest release |
| `check` | is this computer and AWS account ready |
| `destroy [--everything]` | remove the platform (typed confirmation and teacher login) |
| `version`, `help`, `eject <folder>` | print the version; list commands; copy the platform into a folder you can change with git |

## 15. What the tool will never do

- It never changes your AWS account without showing the account number first and asking (the editor tools name the account in every confirmation too), and never deletes anything without a typed phrase (and your teacher login) in **your own terminal**.
- It never takes a password or API key through your editor or the AI; those are typed in a terminal and go straight to AWS (or are hashed).
- It never updates itself, and an update that would replace or remove data is refused.
- It never copies data out of the old account when moving: the old account is only read.
- Your AWS access key (if you use `setup`) is saved only in the standard AWS credentials file under its own profile, after a backup; it is never printed.
