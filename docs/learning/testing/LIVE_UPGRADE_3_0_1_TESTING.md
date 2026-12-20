# Testing the live platform after the upgrade from 2.22.0 to 3.0.1

> **Zone: Learning.** Applied to the live stack `student-hosting` on 2026-12-20.

Use this list once on the live platform. **Part A** is the must-do part (about 20 minutes). Part B is worth doing the same day. Part C is optional.

## What changed: before and now

| Area | Before (2.22.0) | Now (3.0.1) |
|---|---|---|
| Portal | Older pages for teacher and student | One new portal, called Margdarshak Apps. Old links still open it |
| Words | Teacher, Student | Owner or Admin, User |
| Owner menu | Separate tabs | Home, Inbox, Projects, Leads, Insights, Library, Settings |
| User menu | One student page | Overview, Publish, Leads and feedback, Settings |
| Help and feedback | Separate help page | Both in the account menu. New user guide with a Hindi option |
| Enquire button on sites | A pill with the word | A round chat symbol; the word shows on hover and on the first visit |
| Owner password | Locked per network only | Also slows down for everyone after 5 wrong tries |
| Student kit | 2.22.0 | 3.0.1, taken up at the project's next command |
| Amazon Bedrock | No switch | Switched off; Gemini answers instead |

**Switched on later the same day:** owner and up to 5 admins, exact lead counts, and the shared AI router (steps 25 to 28).

New features that are still **switched off** on the live platform (nothing to test): preview sites and Make live, workflow engine, Bedrock.

## Already checked after the apply

- The stack update finished without failures.
- The public checks passed, and all 70 portal files match the signed list.
- The portal and Studio pages open.
- No Lambda errors or throttles were found right after the apply.

## Part A: must do

### A1. Full check

- [ ] 1. Run these two commands. Type the owner name and password carefully: one wrong entry locks your network for 15 minutes.

```powershell
cd D:\Github_Codes\worktrees\deploy-3.0.1
```

```powershell
node setup.mjs verify --profile default
```

- [ ] 2. Expected: every line says `ok`. The check creates a temporary user and removes it. The alert and budget warnings are expected. The "Chatwoot table is missing" wording on an `ok` line is misleading and can be ignored.

### A2. Owner sign-in and screens

- [ ] 3. Open `https://deploy.margdarshakss.com/`, choose **I run the platform** and sign in.
- [ ] 4. Open **Home, Inbox, Projects, Leads, Insights, Library, Settings** one by one. Expected: each loads, and no screen stays empty with an error.
- [ ] 5. In **Projects**, check that your projects and their end dates look as you remember. Open one project: its token (**Show**) and its feature switches are as before.
- [ ] 6. Open an old bookmark, `https://deploy.margdarshakss.com/teacher.html`. Expected: the new portal opens.

### A3. Sites that already existed

- [ ] 7. Open two or three real sites. Expected: they look as before.
- [ ] 8. Open every site that has its **own domain**. If it has a backend or a form, use it once. This matters because the apply changed how custom domains reach the backend.
- [ ] 9. Open one site that uses a backend and do one action that calls it.

### A4. User side (use your test project)

- [ ] 10. In a private window, choose **I build an app or site** and sign in with the test project's token. Expected: **Overview** shows the site address.
- [ ] 11. Sign out and use **Sign in with Google**. Expected: you land in the new portal with your projects.
- [ ] 12. In the test project folder, publish:

```powershell
cd D:\Github_Codes\claude_test
```

```powershell
npm run deploy
```

Expected: the kit moves to 3.0.1, the publish succeeds and the site shows your change.

- [ ] 13. On that site, send one enquiry with a made-up name. Expected: it appears under **Leads** for the owner.

### A5. Studio

- [ ] 14. Open `https://studio.margdarshakss.com/`, open one agent and ask it a question it normally answers. Expected: a normal answer.
- [ ] 15. If an agent is connected to Chatwoot, send one test message from the customer side. Expected: the reply arrives.

### A6. Protect the owner login (only after A1 to A5 pass)

- [ ] 16. Move the saved login into encrypted storage:

```powershell
cd D:\Github_Codes\worktrees\deploy-3.0.1
```

```powershell
node admin.mjs teacher-migrate
```

- [ ] 17. Wait one minute and sign in again with the **same** name and password. Users may also have to sign in once more.

After this step, going back to 2.22.0 needs the password to be set again.

## Part B: the same day

- [ ] 18. **Send feedback** from the account menu, then answer it in the **Inbox**.
- [ ] 19. **Help** and the user guide at `/guide.html` open; the **हिंदी** button switches language.
- [ ] 20. On a phone: the portal fits the screen, and a site's Enquire symbol does not cover the site's own buttons.
- [ ] 21. **Insights**, then **Traces**: the question from step 14 or a site's AI answer appears, if traces are on for that project.
- [ ] 22. **Library**: your books are listed.
- [ ] 23. **Settings**, then **Version and updates**: it shows 3.0.1.
- [ ] 24. If a user builds through the Claude connector, ask it for the site status. It may ask to connect again.

## Admins, lead counts and AI router (the same day)

- [ ] 25. Sign in with the owner **password**, open **Settings**, then **Admins**. Add one Google address you control. The portal asks for your password again.
- [ ] 26. In a private window, open the admin sign-in and choose **Sign in with Google (admins)** with that address. Expected: the admin console opens. Admins cannot change the admin list, show master tokens or export data.
- [ ] 27. Open **Leads**. Expected: the numbers and the 14-day chart load and match the list.
- [ ] 28. Ask one AI question on a test site and one in Studio. Expected: a normal answer. If Gemini fails, the answer comes from OpenRouter and uses OpenRouter credit.

## Part C: the next few days

- [ ] 29. Look at **Home** and **Inbox** once a day. No e-mail alerts are set up, so nobody is told about errors.
- [ ] 30. Ask one real user to sign in and publish, and note anything that confused them.

## If something fails

1. Stop at that step. Do not retry a password.
2. Note the step number and the time, and take a screenshot.
3. Send both to the AI session that is helping you. Do not paste tokens or passwords.
4. Do not roll back on your own. Going back to 2.22.0 is possible but has not been tested.
