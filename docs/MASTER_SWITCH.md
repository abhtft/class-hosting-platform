# "All features" master switch (teacher drawer)

At the top of **Features** in a project's drawer there is one switch, **All features**, that groups the project's feature switches.

| What the switches show | Master switch | Clicking it |
|---|---|---|
| All off | off (grey) | Switches every one **on** |
| Some on | mixed (amber, knob in the middle) | Switches the rest **on** |
| All on | on (green) | Switches every one **off** |

A short dialog lists exactly which features will change before anything happens. A line under the title says how many are on ("3 of 6 on").

**Which switches it covers.** The ones the drawer shows for that project, which depend on what the platform has switched on with `plan --enable ...`: Custom domain, Backend, Background jobs, Class AI, Class storage, Class knowledge, Traces, Playground, Lead card. All of them are ordinary teacher switches with hard caps. It does **not** touch teacher-approved AWS extras (those stay request and approve), Logo ideas (a sub-option of Class AI), people, the public name or the token.

**How it works.** It calls the same routes as the single switches, one at a time, so each feature starts with its usual default caps and checks. Background jobs are switched on after the Backend, and off before it; if the Backend fails, jobs are skipped. A toast lists what changed and what did not, with the reason. Switching off deletes nothing: data, books, repos and settings come back when a feature is switched on again.

**Cost.** Class AI spends real money up to its cap (the default cap, not more), so switching everything on for a project is bounded by the same caps as switching each one on by hand.

It is hidden when a project has fewer than two switches, and locked when the token is revoked.

No AWS change: one new portal page file (`web/master_switch.js`), small edits to `web/teacher.js` and `web/shared.css`. Tests: `tests/test_master_switch_page.mjs`.
