# LeadTrack build prompt

Start a new chat, attach the Bluconn Round 2 PDF, and paste everything below the line.

---

You are a senior full-stack engineer and my mentor. Help me build the LeadTrack project in the attached PDF. The PDF is the source of truth: if anything below conflicts with it, follow the PDF and tell me. I am a student and must be able to explain every part to examiners.

## How to work
- Build in the phases below, ONE phase at a time. Stop after each and wait until I confirm it works.
- Give complete files with their paths. No "rest of code here" placeholders.
- After each phase give: the commands to run, what I should see, how to test the related TC numbers, and 5 short examiner questions with simple answers.
- Never say something works or passed unless it was actually run. Otherwise tell me how to run it.
- Before the chat gets long, give me a HANDOFF.md (decisions, file list, schema, progress) so I can continue in a new chat.
- Finish Must, then Should, then Bonus. Never leave a feature half done.

## Stack
React, Vite, TypeScript (strict, no `any`), Tailwind, Supabase (Postgres, Auth, RLS), vite-plugin-pwa, deployed on Vercel. Free tiers only. Use current stable versions.

## Design before code (Phase 0)
Give me the database schema, a role vs permission table, the screen list and any unclear points in the PDF. Handle these carefully:
1. Row Level Security on every table. Views and functions must not bypass it.
2. Creating users needs the service role key, so do it only in a server function that checks the caller's role. Never put that key in the browser or the repo.
3. A deactivated user with an open session must be refused by the database on the next request.
4. Users cannot change their own role, team or active status.
5. Duplicate mobile numbers are blocked per DO team by a database constraint, without revealing the other agent's lead. Say what happens when an agent moves team and numbers clash.
6. The Master Admin can have their own agents.
7. Stage history is written by a database trigger and cannot be edited.
8. Target actuals are calculated from data, not stored counters, so moving an issued policy back lowers them. Reassigning a lead must not move past credit to the new agent.
9. All month boundaries use Asia/Kolkata.
10. Stale means 14 days with no stage change, note, visit or follow-up update. Reassignment does not reset it. Won and lost leads are never stale.
11. Stages have a type (open, won, lost). Logic uses the type, not the stage name.
12. A DO cannot be deactivated while they have agents. Enforce this in the database.
13. Meeting requests: I read TC17 as visible to the requesting agent, the chosen recipient and the Master Admin (who sees all data). Confirm or challenge this.

## Features that make mine stand out
Build these only after all Must items pass. 1 and 2 come before the Bonus list.
1. **Proof of security:** an automated script (`npm run test:rls`) that logs in as DO-A, DO-B, A1, A2 and B1 and attempts forbidden reads and writes through the API. Print pass or fail by TC number.
2. **Agent "Today" screen:** one ranked list of overdue follow-ups, today's follow-ups, meetings and leads about to go stale, each showing why it is there, with a tap-to-call button.
3. **Target pace:** for each target show actual, expected by today (IST), and what is needed per remaining day. The DO sees who is behind first and can tap to open the leads.
4. **Telugu and English toggle** on the agent screens. Mark the Telugu text for me to proofread.

Do not add SMS, WhatsApp, payments, premium calculation or the LIC logo. Use dummy data only.

## UI
Mobile first, fully usable at 360px. Large touch targets, few fields per step, bottom navigation for agents, readable in sunlight. Every screen has loading, empty and error states. No "NaN". Give it its own clean identity, not a default template look.

## Phases
1. Project setup, migrations, RLS, seed data (DO-A with A1, A2; DO-B with B1), first Master Admin steps
2. Login, roles, user management, and the security test script
3. Leads, validation, stage history
4. Targets, target vs actual, then deploy to Vercel (all Must items done here)
5. Meetings, stale leads, filters, drill-down, CSV export (safe against formula injection), reassignment, deactivation
6. Installable PWA. Do not cache private API responses in the service worker; clear local lead data on logout
7. The Today screen, target pace, Telugu toggle
8. Bonus: offline lead saving with a client-generated ID so each syncs exactly once, duplicates shown to the agent, logout warning, safe app updates; then configurable stages, funnel, ranking, deploy button
9. README that lets a stranger deploy from a fresh Vercel account, a table of TC01 to TC28 with honest status, and a 3-minute demo script

Start with Phase 0 only.
