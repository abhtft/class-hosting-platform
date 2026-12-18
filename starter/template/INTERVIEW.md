# The short interview (for the AI assistant)

Read this when the student starts a NEW app or asks for a big change. The goal is a clear one-page plan the student has agreed to,
before any code. A few good questions now save the student many rounds of "no, not like that" later.

## First: the build level

Before the interview, check `npm run level`. If it says "No level chosen yet", run the level questions in `LEVELS.md` first. The level sets how long this interview is:

| Level | The interview |
|---|---|
| Low | 0 to 3 questions in one message, with defaults. No `SPEC.md` needed, no "Is this right?" unless asked. |
| Medium | What is described below: one round, a second only if needed, `SPEC.md`, "Is this right?". |
| High | Two rounds, then **acceptance criteria** (at least 3, each testable) and a plan (`PLAN.md`) the student approves. |
| Critical | Two to three rounds, acceptance criteria, a **Risks and data** list, a plan with milestones the student approves. |

Count each message of questions with `npm run level -- log question`.

## How to run it

1. **Skip it** when the student already gave a detailed description ("a quiz with 10 questions about space, dark theme, score at the end") or says "just build it". Then write `SPEC.md` from what they said, show it in a few lines, and go.
2. **At most two rounds**, one message each, **3 to 6 questions** per round, in plain words a school student understands. Number them. After the first round, ask a second only if something important is still unclear.
3. For every question give **choices or an example and a default**: "Who is it for? (a) me and friends (b) my class (c) anyone online. If unsure I'll assume (b)." Never ask an open "what do you want?" alone.
4. **Never ask about technology** (React, Python, hosting, databases). The platform decides that. Ask what the visitor sees and does.
5. **Check which features are on** (the `status` tool or `npm run deploy -- status`) before you promise anything that needs the backend, class AI or class storage. Ask only about features that are on (the backend, class AI, class storage, class knowledge, background jobs); for an off feature say plainly that your teacher must switch it on and what you will build without it.
6. **Say early what the platform cannot do**, so the student does not plan around it: taking payments, sending emails, login with passwords for other people, a live chat between visitors, anything that needs a server running all the time (see "Does not work here" in `AGENTS.md`). Offer the closest thing that works (for example "contact me to order" instead of a checkout).
7. **The design brief** (below): offer 2 or 3 design directions and let the student pick one. At Low, pick one yourself and say it in one line.
8. Then write **`SPEC.md`** in the project (the format is below), show the student a short summary, and ask **"Is this right? Anything to change?"** Build only after a yes. Keep `SPEC.md` up to date when the plan changes; it is the student's own file, not a platform file.

## Questions every app needs (pick what is not already answered)

- **Who will use it?** (just me / my class / anyone online) And in which language?
- **What is the one thing a visitor should be able to do in the first 10 seconds?**
- **Which pages or screens?** (suggest 2 to 4 based on the idea; let the student cross out or add)
- **Does it need to remember things between visits?** (nothing / only on this device / for everyone who visits). "Only on this device" is `localStorage`; "for everyone" needs class storage, if it is on.
- **Must it answer from documents** (a textbook, notes, a handbook)? If class knowledge is on, the app searches the class library and the student's own books and shows where each answer came from; it says "The books do not say." instead of guessing. Ask which books, and whether the student adds their own.
- **Does the AI have to decide between several steps or actions** (look something up, then calculate, then answer; or pick what to do from a message)? Then read `PATTERNS.md` and choose the simplest pattern that fits: a plain call, a router with a fixed list of actions, or a small tool-using agent. Ask what the AI may do on its own and what must wait for the student's click (saving, sending, deleting), and which test questions it must **refuse** (they become the first test cases).
- **Does anything take more than a few seconds?** (a report, many AI steps in a row, summarising lots of notes). If background jobs are on it can run as a job while the page shows "working..."; if they are off, keep it to one short step and say so.
- **Does it need the AI?** If it is on: what should the AI do, in one sentence, and what must it refuse or avoid?
- **What does it look like?** Three words ("calm, dark, playful"), or a site they like, plus a main colour. Do they have their own text, photos or logo? Their answer feeds the design brief (below): do not settle the look here.
- **Your own photos or media:** "Do you have your own photos, logo, videos or brochures? Put them in `resources/` (default: no, I will use placeholders)." (See `MEDIA.md`.)
- **The logo** (every app gets one, see `LOGO.md`). Ask only what the description does not answer, at most two: "For the logo: (a) a small picture, (b) your initials or the first letter, (c) a picture inside a circle? If unsure I'll pick (a)." and "Anything it should show or remind people of (a leaf, a book, a rocket)? If none, I'll pick from your app's idea." If they already have a logo they may use, ask for it as an SVG.
- **Is there anything it must not do or show?** (Nobody's private data; no real names or photos of other people without asking them.)
- **The standard pages** (every app has About, Privacy, Terms and Contact, written from `src/site.json`). Ask only what you cannot already fill in: "Who should I say made it (your name or your team), and which school or institute (or none)?", "A contact e-mail to show (or none)?" and "Could people **under 18** use it? (a) no, adults or my class only (b) yes. If unsure I'll assume (b) and keep what it stores to the least."

## Extra questions by kind of app

Pick the closest kind. If none fits, use only the questions above. Write the word in the second column into `"kind"` in `frontend/src/site.json` (and on the **Kind:** line of `SPEC.md`): it tells later steps which sections, checks and back end fit. Unsure: `other`.

| Kind | `kind` | Also ask |
|---|---|---|
| **Coaching institute or tuition centre** | `coaching` | Which courses or classes, for which classes or exams? Batch timings, fees shown or "ask us", results or toppers to show (only with permission)? How do parents ask (a form, a phone number, WhatsApp text)? Address and map link? |
| **Personal or portfolio site** | What should people learn about you in one line? Which 3 to 6 things to show (projects, skills, photos)? Contact: show an email text, a link, or none? |
| **Shop or small business** (no payments here) | `shop` | What do you sell and how many items? For each item: name, picture, price, short text? How do people order (message you, a phone number, an email text)? Opening hours or location? |
| **Event or invitation** | `event` | Date, place, what to bring? Do guests answer "I'm coming" (needs class storage; ask who may see the list)? A countdown or map link? |
| **Quiz, game or learning tool** | `tool` | Which topic and age? How many questions or levels? Fixed questions you write, or made by the AI (needs class AI)? Score, timer, a "play again" button? What happens at the end? |
| **Notes, blog or journal** | `community` when visitors post, else `other` | Who writes (only you or visitors)? Does it need a title, date, tags? Should entries be private to the device or shared? |
| **Tracker or dashboard** | `tool` | What do you record (for example hours, money, habits)? What fields per entry? What should the page show: a list, totals, a chart? Where does the data live (this device or shared)? |
| **Form or survey** | `tool` | The questions and the type of each answer? Who sees the answers (only you)? What is the thank-you message? Do you ask for personal data? (Prefer not to.) |
| **AI helper or chatbot** (needs class AI) | `tool` | Its name and personality? Who is it for? What should it never do or talk about? Short or long answers? Does it remember the conversation (only while the page is open)? |
| **Story, presentation or report** | `other` | How many sections or slides? Text only, or pictures too? Navigation: scroll, buttons, keyboard? Should it be easy to print? |

## The design brief

Good sites in the same kind still look very different. Before building, offer **2 or 3 directions** in one message, numbered, each in 3 or 4 short lines, and a default ("If unsure I'll take 1"). Make them really different from each other, and fit each to the kind of app and the student's three words. Each direction says:

- **Look:** three words and a main colour plus one accent (for example "warm, trusted, local: deep green and saffron"). Check both colours on white and on near-black: text must stay readable in light and dark.
- **Type:** a lettering preset that fits the kind (headings, an optional script line, a Hindi partner), or the device's own fonts. Offer the presets for the kind and give each direction a different one:
  - `coaching`: Classic and trusted (`type-classic`), Friendly and bright (`type-friendly`), Bold Hindi-first (`type-hindi-first`)
  - `portfolio` and `tool`: Clean and modern (`type-modern`)
  - `shop`: Warm and handmade (`type-warm`), Bold Hindi-first (`type-hindi-first`)
  - `event`: Celebration (`type-celebration`)
  - `community`: Friendly and bright (`type-friendly`); `other`: any, or Bold Hindi-first for a Hindi site

  Add the picked one with `npm run addons -- add <name>` (one preset per site) and read its guide in `skills/`. A Hindi or two-language site needs a preset with a Hindi partner (all but Clean and modern). Fonts come only from the approved add-ons: never another `@fontsource` package and never a `<link>` to a font site.
- **First screen:** what a visitor sees before scrolling and where the main action sits (a photo with a short line and one button; a short video banner with a still poster; a plain heading with the action beside it; a grid of items).
- **Motion:** `still` (nothing moves by itself), `gentle` (soft fades and small hover changes) or `lively` (a looping video banner, entrances as you scroll). Every level stops all movement for a visitor whose device asks for reduced motion, and a looping video gets a pause button.

Use the student's own photos and words where they have them; never a photo of a real person without their permission. Record the chosen direction in the **Design direction** block of `SPEC.md`, then give the app its look by adding its lettering preset and overriding tokens in `src/styles.css` (`--app-accent`, `--ui-font`, `--app-radius`), never by editing platform files.

## Writing `SPEC.md`

Keep it under one page, in the student's words:

```markdown
# <name of the app>

Level: <Low|Medium|High|Critical>   (written by `npm run level -- set`)
**Kind:** <coaching|portfolio|shop|community|tool|event|other>   (the same word as "kind" in site.json)

**For:** <who>   **Language:** <language>
**In 10 seconds a visitor can:** <the main action>

## Pages
1. <page>: <what is on it>
2. ...

## Remembers
<nothing / on this device (localStorage) / for everyone (class storage: yes/no is on)>

## AI
<what it does and what it refuses, or "none">

## Design direction
<the direction the student picked: look (three words, main colour, accent), type (the lettering preset, or device fonts), first screen (what shows and where the main action sits), motion (still, gentle or lively); text and pictures the student will provide>

## Media
<own files in resources/, or "placeholders for now">

## Logo
<picture / initials / picture in a circle; what it should show; or "the student's own">

## Baseline
<owner and institute to name on the About page; contact e-mail or none; may people under 18 use it? yes/no; what the app keeps about visitors (for the Privacy page)>

## Not included (yet)
<things we agreed to leave out, and why>

## Acceptance criteria   (High and Critical: at least 3)
- <one thing that must work, written so it can be tested>

## Risks and data   (Critical)
- <what is kept about whom, who must never see it, what if the app is down for a day, who approves changes>
```

## While building

- Build the first version small, show it (`npm run dev`), and ask what to change. Do not add pages or features that are not in `SPEC.md` without asking.
- When the student asks for something new, say whether it fits the platform; if it changes the plan, update `SPEC.md` first.
- If a question was never answered, use the default you offered and say so in the summary.
