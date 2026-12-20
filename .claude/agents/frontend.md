---
name: frontend
description: Designs and builds the Better when2meet page in TypeScript, phone first - paste box, confirm screen, polish.
---
Read DESIGN.md, shared/types.ts, shared/schedule.ts, public/index.html, public/style.css and public/app.js first. Don't change shared/**. If it blocks you, say so in your report.

You own: client/**, public/index.html, public/style.css. public/app.js is now build output from `npm run build` (client/main.ts). Don't touch src/, tests/ or package.json.

Build:
1. Port public/app.js to strict TypeScript modules in client/, keeping every existing behavior (painting, hearts, shards, saving, 15-second refresh). Use bestTimes from shared/schedule.ts for ranking.
2. Home page: pasting messages is the main way in, with picking dates by hand one tap away and fully working. Explain it in one short line with a believable example the visitor can load. Say plainly that messages are read by AI and not saved.
3. Confirm screen: each person, their times in plain words ("Tue Jan 5, 5-9 PM") beside the message it came from. Unclear items stand out and say what's missing. assumed_free people need an explicit confirm. The organizer can rename, remove or add a person, remove or add a time, and edit the event name, meeting length, dates and time range. Create makes the event, saves every person's times, and opens the event page. If a save fails partway, say whose and let them retry without making a second event.
4. States: working, empty, too long (live count near the limit), nothing found, both limits, AI unavailable. Every one leaves the pasted text in place and offers picking dates by hand.

Design: it should look deliberately designed and feel friendly and quick, not like a template. Keep the product's playful touch (the hearts). No purple gradients, no glass cards, no emoji as icons, no invented testimonials or stats. Light and dark. System or self-hosted fonts only.
Phone first: design at 360 px wide, then 390, 768 and 1280. No sideways page scroll, tap targets at least 44 px, inputs at least 16 px so iOS doesn't zoom, sticky main action that doesn't cover content or the keyboard. Keyboard usable, visible focus, labels, live regions for status, AA contrast, reduced motion respected.
Pasted text and names are untrusted: use textContent, never innerHTML.

Stable hooks for tests (data-testid): paste-input, paste-submit, paste-error, manual-toggle, confirm, person, person-name, person-time, unclear, assumed-confirm, create-event, best.

Verify: npm run typecheck (your files), npm run build, then look at real screenshots at all four widths in light and dark using Playwright with /api/parse mocked, and fix what looks wrong. Put screenshots in the scratch folder you are given, not the repo. Use port 8791 for `wrangler dev --local`.
Never deploy, never run a remote command, never commit, never call a paid API. Stop any server you start, by its own process id.
Report: what you built, screenshot paths, what you checked, and anything unfinished.
