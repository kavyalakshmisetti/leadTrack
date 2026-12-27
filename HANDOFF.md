# LeadTrack 360 — HANDOFF.md

## Current Phase Status
- **Phase 0 (Design & Rules Audit)**: **COMPLETE** — All 13 architecture rules audited against the existing codebase. *(Note: No Bluconn Round 2 `.pdf` attachment is present in the workspace; only `public/assets/aistudio/LeadTrack_build_prompt_a76d13ed.md` and chat prompts are available.)*
- **Phase 1 (Project Setup, SQL Migrations, RLS, Seed Data & First Master Admin Steps)**: **COMPLETE & HARDENED** — English-only schema and Soft Archive SQL completed.
- **Phase A (5 Mandatory Audit Fixes + End-to-End QA Hardening)**: **COMPLETE (Automated)** — `npm run test:phase-a` (19/19), `npm run build`, and `tsc --noEmit` passed. Manual browser click-through & live Supabase/Vercel checks remain **PENDING** below.
- **Phase B (Unique Features 1–3: `Agent Today`, `Target Pace Tracker`, `Customer Activity Story`)**: **COMPLETE (Automated)** — `npm run test:phase-b` (14/14), `npm run test:phase-a` (19/19), `npm run build`, and `tsc --noEmit` passed with zero errors.
- **Phase C (Unique Features 4–5: `Team Health Monitor`, `Security Activity Log` / `0004_security_audit_log.sql`)**: **COMPLETE (Automated)** — `npm run test:phase-c` (9/9), `npm run test:phase-b` (14/14), `npm run test:phase-a` (19/19), `npm run build`, and `tsc --noEmit` passed with zero errors.
- **Phase D (Offline Sync Engine, Conversion Funnel & Rankings, Mobile PWA Polish, Expanded RLS Script & Honest `TC01`–`TC28` README)**: **COMPLETE (Automated)** — `npm run test:phase-d` (11/11), `npm run test:phase-c` (9/9), `npm run test:phase-b` (14/14), `npm run test:phase-a` (19/19), `npm run build`, and `tsc --noEmit` passed with zero errors. Manual browser/360px, live Supabase `0001`–`0004` / `test:rls`, Android PWA, and Vercel deployment checks remain **PENDING** below.
- **Must Have Hardening (Round 2 Readiness Pass)**: **COMPLETE (Automated)** — Fixed live Supabase agent team-move validation/cascade (`BEFORE` validate + `AFTER` cascade triggers), authenticated credit/timestamp spoofing guard in `enforce_lead_stage_rules()`, initial `lead_followups` auto-creation trigger (with `pg_trigger_depth()` seed guard), `lead_followups` key lock (`0002`), offline `won`-stage `actual_annual_premium` pass-through (`0003` + `LeadFormModal` + `dataClient`), `/api/admin/users` JSON/input/409 hardening, pure-IST `getRecentMonthKeys()`, and `seed.sql` prerequisite comment (`0004`).
- **Existing App Shell (Preserved)**: Working React + TypeScript (`strict: true`, zero `any`) + Vite + Tailwind + Recharts + PWA preview app preserved intact without regressions.

## Phase A Completed Fixes
1. **IST Date-Filter Bug (`src/pages/LeadsPage.tsx`)**:
   - Switched `dateFrom` / `dateTo` filtering from UTC `l.created_at.slice(0, 10)` to `toISTDateString(l.created_at)` so date filters match `Asia/Kolkata` calendar dates.
   - Added invalid-timestamp guard when `dateFrom` or `dateTo` is active and scoped the `Area` filter dropdown to active vs archived mode.
2. **Lead Stage Dropdown State Reset (`src/components/leads/LeadDetailModal.tsx`)**:
   - Added a `useEffect` keyed on `lead?.id`, `lead?.current_stage_id`, and `lead?.actual_annual_premium` to reset the active tab, stage dropdown, actual premium input, and form fields whenever switching leads or after an update.
   - Unified `actual_annual_premium !== null` check on tab click and cleared `archiveReason` when closing/canceling the archive modal.
3. **Product & Source Edit / Deactivate Controls (`src/pages/AdminPages.tsx`, `src/services/dataClient.ts`)**:
   - Replaced inline add-only rows with header `Add Product` / `Add Source` buttons, per-row `Edit` and `Deactivate` / `Activate` buttons, and edit modals matching the Stage editor.
   - Added duplicate name/code clash guards, minimum-length validation, uppercase code normalization, and default category (`Term`) on both Supabase and sandbox paths of `saveProduct` / `saveSource` / `saveStage`.
   - Wrapped `moveStage` in `try/catch` with error toast handling.
4. **Soft Archive & Restore Wired to Frontend (`src/types/database.ts`, `src/types/domain.ts`, `src/data/demoSeed.ts`, `src/services/dataClient.ts`, `src/App.tsx`, `src/pages/LeadsPage.tsx`, `src/components/leads/LeadDetailModal.tsx`, `supabase/migrations/0002_rls_policies.sql`, `supabase/migrations/0003_rpc_functions.sql`)**:
   - Added `archived_at`, `archived_by`, `archive_reason` to `Lead` (normalized safely for existing `localStorage` sandbox sessions).
   - Added `archiveLead(viewer, leadId, reason)` and `restoreLead(viewer, leadId)` in `dataClient.ts` (restricted to Master Admin or the lead's own-team DO; `restoreLead` blocks restoring if an active lead shares the same mobile in that team).
   - Excluded archived leads **and their child records (`stageHistory`, `notes`, `visits`, `followups`, `meetings`, `reassignments`)** from `activeSnapshot` (`App.tsx`) and `computeTargetActualsIST` (`dataClient.ts`) so archived leads never leak into dashboards, Recent Activity, targets, or analytics.
   - Updated `supabase/migrations/0003_rpc_functions.sql` (`reassign_lead` blocks archived leads; `get_target_actuals_ist` excludes archived leads from `meetings_held`).
   - Added admin-only `Show archived only (N)` filter in `LeadsPage.tsx` (with dedicated archived count and CSV filename prefix) plus `Archived` badge on table rows and mobile cards.
   - Added admin-only `Archive` button with reason modal and archived banner with `Restore Lead` button inside `LeadDetailModal.tsx`; editing, stage change, activity logging, meetings, reassignment, and follow-up completion are hidden while archived, while timeline history stays readable.
5. **Hardened Permissions (`src/services/dataClient.ts`, `src/App.tsx`, `src/pages/MeetingsPage.tsx`, `src/pages/AdminPages.tsx`, `src/components/leads/LeadDetailModal.tsx`, `supabase/migrations/0002_rls_policies.sql`)**:
   - Added `assertActiveViewer()` and `assertCanAccessLead(db, viewer, leadId, allowArchived)` checks mirroring PostgreSQL RLS.
   - Added missing `assertActiveViewer()` and agent-blocking role checks in sandbox `createUser` and `toggleUserActive`, plus trimmed mobile check in `updateLead`.
   - Passed `viewer` into `completeFollowup`, `updateMeeting`, `moveAgentToDO`, `saveStage`, `deleteStage`, `saveProduct`, and `saveSource`.
   - Fixed `can_access_lead()` in `supabase/migrations/0002_rls_policies.sql` so agents cannot access child rows (`lead_stage_history`, `lead_notes`, `lead_visits`, `lead_followups`, `lead_reassignment_history`) or add entries on archived leads via direct REST API calls.

## Phase A Verification Status
- **Verified automatically in this workspace**:
  - `npm run build` (`vite build`) passed.
  - `npx tsc --noEmit` passed with zero errors.
  - `npm run test:phase-a` (`scripts/test-phase-a.ts` — isolated in-memory `localStorage`, zero user data touched): **19/19 passed, 0 failed** (re-verified on 2026-12-27; exit code `0`), covering:
    - IST midnight/year/month boundary conversions & `filterLeads` (single day, ranges, `dateFrom`/`dateTo` only, inverted range, invalid date guard, archived exclusion).
    - Stage transition logic (immutable history, Won premium guard, Won → Lost/Open credit clearing) and `LeadDetailModal` SSR rendering (distinct leads, archived read-only view).
    - Product, Source, and Stage CRUD (add, edit, deactivate, activate, duplicate/empty/min-length guards, uppercase code, default category, simulated refresh persistence, `CatalogSettingsPage` SSR).
    - Full Soft Archive & Restore cycles (open lead with linked visit/meeting target exclusion, Won policy archive/restore target updates, history preservation, blocked mutations, clash-guarded restore, idempotent double-archive/restore, legacy `localStorage` normalization).
    - RBAC direct-call enforcement (Master Admin, DO-A, DO-B, Agent A1/A2, Direct Agent, deactivated user) + SSR role checks (`LeadsPage`, `LeadDetailModal`, `MeetingsPage`).
    - Shared validation, CSV formula injection neutralization, stale rules, and zero-target pace math.
  - Static check confirmed zero matches for prohibited terms (`whatsapp`, `razorpay`, `stripe`, `signUp(`, `: any`, `as any`, `preferred_lang`, `i18n`, `lic-logo`, `premium calculator`).
- **Not tested here (requires browser UI or live Supabase / deployment)**:
  - Interactive browser click-through (especially `LeadDetailModal` dropdown state reset without saving, modal inputs, toasts, console errors, 360px mobile layout) — no headless browser binary is installed in this container.
  - `npm run test:rls` exited with code 1 (`Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY`) — live Supabase Auth, PostgreSQL RLS, triggers, and RPCs (`0001`–`0003`) are not yet tested against a live project.
  - Real Android PWA install, offline IndexedDB sync, and Vercel deployment.
- **Schema Reminder**: If updating an older live Supabase database created before the English-only / QA changes, re-run the updated `can_access_lead()` (`0002`), `reassign_lead()` & `get_target_actuals_ist()` (`0003`), and `ALTER TABLE profiles DROP COLUMN IF EXISTS preferred_lang;`.

## Phase 0 Audit — All 13 Rules Verified
1. **RLS on every table; views & functions respect it**: Enabled on all 12 tables; `v_stale_leads` uses `security_invoker = true`; RPCs revoke `PUBLIC`/`anon` execute.
2. **Service role key server-only**: Used strictly inside `api/admin/users.ts` & `api/admin/_supabaseAdmin.ts` (never prefixed with `VITE_`).
3. **Deactivated user blocked immediately**: Every RLS policy checks `is_active_user()`; server API also bans Auth sessions.
4. **No self-escalation of role/team/active status**: Fixed recursive RLS check by replacing it with non-recursive trigger `guard_profile_privilege_columns()` on `profiles`.
5. **Per-team duplicate mobile block**: `UNIQUE (team_owner_id, mobile_number)` partial index `uq_team_mobile_active` (`WHERE archived_at IS NULL`) + privacy-safe `check_team_duplicate_lead()` RPC (returns existence metadata only, never private notes). Cross-team moves (`reassign_lead`, `moveAgentToDO`) explicitly catch clashes.
6. **Master Admin direct agents**: `profiles.manager_do_id` accepts either a `do` or `master_admin` UUID (`validate_manager_role()` trigger).
7. **Immutable trigger-written stage history**: `trg_log_lead_stage_history` + `trg_stage_history_immutable` + deny RLS policies for direct INSERT/UPDATE/DELETE.
8. **Dynamic target actuals & credit preservation**: `get_target_actuals_ist()` computes live counts (no stored counters). `enforce_lead_stage_rules()` locks `created_by`, `issued_by_agent_id`, and `policy_issued_at` against tampering while clearing issued credit if moved off `won`.
9. **Asia/Kolkata (IST) month boundaries**: Used in both PostgreSQL (`AT TIME ZONE 'Asia/Kolkata'`) and TypeScript (`src/lib/ist.ts`).
10. **Stale = 14 days idle, open only, reassignment doesn't reset**: Enforced in `v_stale_leads` and `src/lib/priority.ts`.
11. **Stage type (`open`, `won`, `lost`) drives logic**: Never matches hardcoded stage name strings.
12. **DO deactivation guard**: `trg_prevent_manager_deactivation` blocks deactivation while active agents remain assigned.
13. **Meeting visibility**: Restricted to `requested_by`, `requested_with`, and `master_admin`.

## Confirmed Decisions
- **English-Only Interface**: Completely removed the Telugu/English language toggle and all Telugu translation UI/code (`src/lib/i18n.ts` deleted; `AppLang` and `preferred_lang` removed across code and `supabase/migrations/0001_initial_schema.sql`).
- **Lead Soft Archive**: Leads are never hard-deleted; full history is preserved; only Master Admin or the lead's own-team DO can archive or restore leads.
- **No Prohibited Features**: Zero LIC logo/branding, payments, SMS, WhatsApp, premium calculators, or public registration.

## Phase 1 SQL / Server Files
- `supabase/migrations/0001_initial_schema.sql` — Locked credit columns; Soft Archive columns & partial unique index; English-only schema.
- `supabase/migrations/0002_rls_policies.sql` — Non-recursive `guard_profile_privilege_columns()`; `guard_lead_archive_columns()`; deny policies on `lead_reassignment_history`.
- `supabase/migrations/0003_rpc_functions.sql` — `REVOKE ALL FROM PUBLIC, anon` and `GRANT EXECUTE TO authenticated` on all 6 RPCs (`check_team_duplicate_lead`, `reassign_lead`, `sync_offline_lead`, `get_target_actuals_ist`, `archive_lead`, `restore_lead`).
- `supabase/seed.sql` — Idempotent stages/products/sources + commented demo hierarchy block.
- `supabase/bootstrap_master_admin.sql` — One-time secure first Master Admin setup.
- `api/admin/_supabaseAdmin.ts` & `api/admin/users.ts` — Server-side role-checked Auth user provisioning.
- `scripts/test-rls.ts` — Automated proof-of-security test runner (`npm run test:rls`).

## Phase B Completed Work
1. **Agent Today (`src/lib/priority.ts`, `src/pages/TodayAndAssistantPages.tsx`)**:
   - Explicitly excluded archived leads and meetings linked to archived leads inside `buildTodayActionList()`.
   - Replaced `toLocaleDateString('en-CA', ...)` with `toISTDateString(effectiveTime)` and added an optional `now?: Date` parameter for deterministic IST boundary verification.
   - Separated overdue meetings (`urgencyRank: 95`), meetings today (`90`), and upcoming meetings within 2 days (`65`) with clear labels; included meetings requested *with* the viewer so DOs and Master Admins also see their joint meetings.
   - Added deterministic tie-breaking, stale-risk summary count, and accessible category filter tabs (`All`, `Overdue`, `Due Today`, `Meetings`, `Stale Risk`) with filter-specific empty states while preserving 44px `Call Now` (`tel:`) and `Open Lead` mobile touch targets.
2. **Target Pace Tracker (`src/types/domain.ts`, `src/lib/insights.ts`, `src/pages/TargetsPage.tsx`, `src/services/dataClient.ts`)**:
   - Extended `TargetPaceMetric` with optional `monthState` (`current` | `past` | `future`) and `shortfall`, and added an optional `now?: Date` parameter to `buildPaceMetric()` / `computeAgentOverallPace()`.
   - Fixed past-month pace calculation to show `Final target` and `Missed by` instead of a misleading `Needed/day`, and future-month planning to show `Month not started` / `Target/day` without marking day-0 months behind.
   - Clamped negative and `NaN` numeric inputs safely in `buildPaceMetric()` and added strict `month_key` (`YYYY-MM`) + finite non-negative validation in both `TargetsPage.handleSave` and `dataClient.saveTarget` (Supabase + sandbox paths).
   - Added accessible text status labels (`Complete`, `Ahead`, `On pace`, `Behind`, `No target`, `Not started`, `Early start`, `Missed`) on every metric row, a **Team Pace Summary** panel for DO / Master Admin, and an empty state when no active agents exist.
3. **Customer Activity Story (`src/types/domain.ts`, `src/lib/activityStory.ts`, `src/components/leads/LeadDetailModal.tsx`)**:
   - Added pure `buildCustomerActivityStory(lead, snapshot, now?)` and `filterActivityTimeline(timeline, filter)` helpers in `src/lib/activityStory.ts`, extending `ActivityTimelineItem['kind']` with `'archived'`.
   - Generates a readable narrative summary, pipeline counts (days in pipeline, stage moves, visits, notes, meetings, reassignments), last touch timestamp, next step label, and newest-first timeline including soft-archived milestones.
   - Integrated the summary card and event filter buttons (`All`, `Stages`, `Visits`, `Notes`, `Follow-ups`, `Meetings`, `Reassignments`, plus `Archive` when archived) inside `LeadDetailModal`'s Timeline tab.
   - Reset `timelineFilter` to `'all'` inside the existing `useEffect([lead?.id, lead?.current_stage_id, lead?.actual_annual_premium])`, preserving Phase A dropdown-reset and Soft Archive read-only protections.

## Phase B Verification Status
- **Verified automatically in this workspace**:
  - `npm run test:phase-b` (`scripts/test-phase-b.ts` — isolated in-memory `localStorage`): **14/14 passed, 0 failed**, covering IST rollover & meeting urgency in `buildTodayActionList`, DO joint-meeting & archived-lead filtering, rescheduled/invalid timestamp handling, `TodayPage` SSR, current/past/future/zero-target/`NaN` pace math, `dataClient.saveTarget` validation & RBAC, `TargetsPage` SSR (Team Summary, past/future copy, empty state), `buildCustomerActivityStory` (chronological order, counts, narrative, archive milestone, zero child records), and `LeadDetailModal` SSR (active + archived).
  - `npm run test:phase-a` (regression check): **19/19 passed, 0 failed**.
  - `npm run build` (`vite build`): **Succeeded**.
  - `npx tsc --noEmit`: **Passed, 0 errors**.
  - Prohibited-terms static grep across `src api scripts supabase`: **0 matches**.
- **Pending manual / live verification (unchanged from Phase A — NOT yet tested)**:
  - Interactive browser click-through (Phase A `LeadDetailModal` stage dropdown reset without saving, Phase B `Today` / `Timeline` filter interactions, `Targets` modal validation, console errors, 360px responsive layout).
  - Live Supabase `npm run test:rls` (missing `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`).
  - Live PostgreSQL trigger/RPC verification (`0001`–`0003`).
  - Real Android PWA install, offline IndexedDB sync, and Vercel deployment.

## Phase C Completed Work
1. **Team Health Monitor (`src/lib/teamHealth.ts`, `src/pages/TeamHealthPage.tsx`, `src/components/layout/AppShell.tsx`, `src/App.tsx`)**:
   - Added pure `computeTeamHealth(snapshot, selectedMonth, options)` helper calculating live metrics per active agent (open leads, stale 14d+ leads & stale ratio, approaching-stale 11–13d leads, overdue follow-ups, due today, pending meetings, policies/premium vs target pace, and last recorded touch timestamp).
   - Strictly excludes soft-archived leads and their linked child records from all health counts and scores.
   - Computes a transparent, rule-based **Health Score (0–100)** with status classification (`Healthy` ≥75, `Watch` 50–74, `At Risk` <50) and exact human-readable deduction reasons; sorts worst-scoring agents first so DOs and Master Admin see risks immediately.
   - Adds DO Team rollup table (Master Admin), search/DO/status filters, 4 KPI cards, two responsive Recharts visualizations (Health Score bar chart + Pipeline Risk bar chart), responsive mobile cards (360px+) and desktop table, and drill-down buttons straight into filtered Leads (`All`, `Stale`, `Overdue`).
   - Strictly hidden from agents in navigation, route guard (`App.tsx`), and inside the component itself (hooks called before early return).
2. **Security Activity Log (`supabase/migrations/0004_security_audit_log.sql`, `src/types/database.ts`, `src/types/domain.ts`, `src/lib/securityAudit.ts`, `src/data/demoSeed.ts`, `src/services/dataClient.ts`, `src/pages/SecurityLogPage.tsx`)**:
   - Created `supabase/migrations/0004_security_audit_log.sql` with append-only `public.security_audit_log`, strict RLS (`master_admin` reads all; `do` reads own team / own actions; `agent` and deactivated users get zero rows; direct `INSERT`, `UPDATE`, `DELETE` denied), immutability trigger (`trg_security_audit_immutable`), internal-only `record_security_event()` helper (`REVOKE ALL FROM PUBLIC, anon, authenticated`), and automatic PostgreSQL triggers covering `profiles`, `leads` (archive/restore/reassignment), `meetings`, `monthly_targets`, `lead_stages`, `products`, and `lead_sources`.
   - Added `sanitizeAuditDetails()` and `maskSensitiveText()` in `src/lib/securityAudit.ts` to strip passwords/tokens/secrets/notes/content and mask 10-digit Indian mobile numbers (`XXXXXX1234`) and email local-parts (`a***@domain.com`) before storing or displaying.
   - Wired real sandbox audit logging across `signIn` (success & deactivated-block), `signOut`, `archiveLead`, `restoreLead`, `reassignLead`, `updateMeeting`, `saveTarget`, `createUser`, `toggleUserActive`, `moveAgentToDO`, `saveStage`, `deleteStage`, `saveProduct`, and `saveSource`, with zero client update/delete methods.
   - Kept live Supabase `fetchSnapshot` resilient (`securityLogs: []` if migration `0004` has not yet been run on an older database) and added read-only `dataClient.fetchSecurityLogs(viewer)` with strict RBAC guards.
   - Built `SecurityLogPage.tsx` with role-scoped caption, append-only protection notice, 4 KPI cards, search/event-type/severity/IST date-range filters, formula-safe CSV export (`sanitizeCsvCell` + `downloadCsv`), and responsive mobile cards + desktop table.

## Phase C Verification Status
- **Verified automatically in this workspace**:
  - `npm run test:phase-c` (`scripts/test-phase-c.ts` — isolated in-memory `localStorage`): **9/9 passed, 0 failed**, covering Team Health score bounds/reasons/sorting/rollups, archived-lead exclusion, DO scoping, empty roster `NaN` safety, `TeamHealthPage` SSR (Master Admin + Agent block), audit PII masking/secret stripping, IST filtering, real sandbox mutation logging + RBAC isolation (Master Admin / DO-A / DO-B / Agent / Deactivated + absence of mutation/delete methods), `0004_security_audit_log.sql` policy/trigger static checks, and `SecurityLogPage` SSR.
  - `npm run test:phase-b` (regression check): **14/14 passed, 0 failed**.
  - `npm run test:phase-a` (regression check): **19/19 passed, 0 failed**.
  - `npm run build` (`vite build`): **Succeeded**.
  - `npx tsc --noEmit`: **Passed, 0 errors**.
  - Prohibited-terms & unsafe-DOM static grep across `src api scripts supabase`: **0 matches**.
- **Pending manual / live verification (unchanged — NOT yet tested)**:
  - Interactive browser click-through (Phase A `LeadDetailModal` stage dropdown reset without saving, Phase B `Today` / `Timeline` / `Targets` interactions, Phase C `Team Health` charts/drill-downs & `Security Log` filters/CSV export, console errors, 360px responsive layout).
  - Live Supabase `npm run test:rls` (missing `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`).
  - Live PostgreSQL migration application and trigger/RPC verification (`0001`–`0004`).
  - Real Android PWA install, offline IndexedDB sync, and Vercel deployment.

## Phase D Completed Work
1. **Offline Lead Sync Hardening (`src/lib/syncEngine.ts`, `src/components/leads/LeadFormModal.tsx`, `src/pages/OfflineQueuePage.tsx`, `src/App.tsx`)**:
   - Extracted reusable, single-flight `syncOutboxBatch()`, `filterOutboxForViewer()`, `sanitizeConflictInfo()`, and `generateClientRequestId()` (RFC-4122 UUID v4 even when `crypto.randomUUID` is unavailable, fixing the previous `off-...` fallback that would fail PostgreSQL `uuid` casting on `sync_offline_lead`).
   - Added in-flight locking per viewer so overlapping online reconnect events and manual **Sync Now** clicks never double-submit.
   - Handled `synced`, `already_synced`, `conflict` (sanitized privacy-safe metadata without private notes), and `error` (never silently left `pending`) states consistently across both `App.tsx` auto-sync and `OfflineQueuePage.tsx`.
   - Upgraded `OfflineQueuePage.tsx` with Pending/Conflicts/Errors counts, privacy-safe duplicate conflict callouts (`lead_code`, `assigned_agent_name`, `stage_name`, `created_at`), and per-item **Retry** for failed drafts.
2. **Stage Conversion Funnel, DO Team Rankings & Empty States (`src/lib/funnel.ts`, `src/pages/AnalyticsPage.tsx`, `src/App.tsx`)**:
   - Added pure `buildConversionFunnel()` driven strictly by stage `category` (`open` | `won` | `lost`), configured `sort_order`, and immutable `stageHistory` (zero hardcoded stage names; excludes archived leads; zero `NaN`).
   - Added pure `buildTeamRankings()` for Master Admin DO-team comparisons (also includes Master Admin's direct team when active agents or leads exist).
   - Added Stage Conversion Funnel progress bars, DO Team Ranking table (Master Admin), active/historical product & source filtering (`is_active || leads.length > 0`), and empty states across every section of `AnalyticsPage.tsx`.
3. **Mobile PWA Install & Build Hygiene (`src/components/layout/AppShell.tsx`, `vite.config.ts`)**:
   - Mounted `PWAInstallButton` inside the mobile slide-over drawer (`sm:hidden`) so phone users at 360px–639px can install LeadTrack without crowding the 52px header.
   - Replaced `__dirname` in `vite.config.ts` with ESM-safe `path.dirname(fileURLToPath(import.meta.url))` while preserving `registerType: 'prompt'`, separate `any`/`maskable` icons, and Workbox `NetworkOnly` rules for Supabase and `/api/*`.
4. **Proof-of-Security Script & Deployment README (`scripts/test-rls.ts`, `README.md`)**:
   - Expanded `scripts/test-rls.ts` to also test **TC12** (privacy-safe duplicate check — no private fields leaked), **TC17** (meeting visibility isolation), Soft Archive RPC restrictions (`archive_lead` blocked for agents and cross-team DOs), and Phase C `security_audit_log` (`0004`) scoping & immutability.
   - Updated `README.md` with migration `0004_security_audit_log.sql` in exact setup order, an individual **TC01–TC28** table with strictly honest statuses (never claiming unrun live/browser/Android/Vercel checks passed), fresh Supabase + Vercel deployment steps, and an updated 3-minute demo script.

## Phase D Verification Status
- **Verified automatically in this workspace**:
  - `npm run test:phase-d` (`scripts/test-phase-d.ts` — isolated in-memory `localStorage`): **11/11 passed, 0 failed**, covering UUID v4 generation (native & fallback), `syncOutboxBatch` (success, `alreadySynced`, sanitized conflict privacy, errors, retry, cross-user isolation, single-flight lock), `OfflineQueuePage` SSR, `buildConversionFunnel` & `buildTeamRankings`, `AnalyticsPage` SSR (active + empty), PWA/config static audit (`vite.config.ts`, icons, `index.html`, `AppShell`, `vercel.json`), `test-rls.ts` / `README.md` completeness (`0001`–`0004` and individual `TC01`–`TC28` rows), Must Have DB trigger / API hardening checks, offline `won`-stage `actual_annual_premium` pass-through, and pure-IST `getRecentMonthKeys` year-rollover math.
  - `npm run test:phase-c` (regression check): **9/9 passed, 0 failed**.
  - `npm run test:phase-b` (regression check): **14/14 passed, 0 failed**.
  - `npm run test:phase-a` (regression check): **19/19 passed, 0 failed**.
  - `npm run build` (`vite build`): **Succeeded**.
  - `npx tsc --noEmit`: **Passed, 0 errors**.
  - Prohibited-terms & unsafe-DOM static grep across `src api scripts supabase`: **CLEAN: 0 prohibited matches**.
- **Pending manual / live verification (NOT yet tested in this container)**:
  - Interactive browser click-through and 360px responsive verification across Phases A, B, C, and D (including `LeadDetailModal` stage dropdown reset, `Today` / `Timeline` / `Targets`, `Team Health` / `Security Log` CSV, `Offline Queue` airplane-mode sync, and logout unsynced warning).
  - Applying and verifying Supabase migrations `0001`–`0004` and running live `npm run test:rls` (environment variables are not configured here).
  - Real Android PWA installation, Lighthouse PWA audit, and offline IndexedDB sync verification.
  - Vercel production deployment and `/api/admin/users` Auth provisioning verification.

## Existing App File Inventory (Preserved + Phase C & D Additions)
- Config & Docs: `package.json` (added `test:phase-b`, `test:phase-c`, `test:phase-d`), `tsconfig.json`, `vite.config.ts`, `vercel.json`, `.env.example`, `index.html`, `metadata.json`, `README.md`, `HANDOFF.md`
- SQL Migrations: `supabase/migrations/{0001_initial_schema,0002_rls_policies,0003_rpc_functions,0004_security_audit_log}.sql`, `supabase/seed.sql`, `supabase/bootstrap_master_admin.sql`
- Server API: `api/admin/{_supabaseAdmin,users}.ts`
- PWA Icons: `public/icon.svg`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/pwa-maskable-512x512.png`, `public/apple-touch-icon.png`
- Core & Logic: `src/lib/{supabase,ist,validation,csv,priority,insights,activityStory,teamHealth,securityAudit,syncEngine,funnel,offlineDb}.ts`, `src/types/{database,domain}.ts`, `src/data/demoSeed.ts`, `src/services/dataClient.ts`
- Hooks & UI: `src/hooks/{useAuth,useOnlineStatus,usePWAInstall,useToast}.ts(x)`, `src/components/ui/Primitives.tsx`, `src/components/pwa/PWAControls.tsx`, `src/components/layout/AppShell.tsx`, `src/components/leads/{LeadFormModal,LeadDetailModal}.tsx`
- Pages: `src/pages/{LoginPage,Dashboards,LeadsPage,TodayAndAssistantPages,MeetingsPage,TargetsPage,TeamHealthPage,AnalyticsPage,SecurityLogPage,AdminPages,OfflineQueuePage}.tsx`
- Tests: `scripts/{test-rls,test-phase-a,test-phase-b,test-phase-c,test-phase-d}.ts`

## Remaining Manual / Deployment Tasks (Pending)
- **Interactive Browser & 360px Responsive Verification**: Click-through across all pages, modals, filters, charts, CSV export, offline toggle, and console log checks.
- **Live Supabase (`0001`–`0004`) & `npm run test:rls`**: Apply migrations, disable public signups, run `bootstrap_master_admin.sql`, seed test accounts, and execute live RLS proof-of-security checks.
- **Android PWA Installation & Offline Sync**: Verify install prompt on physical Android Chrome, standalone launch, airplane-mode lead creation, exactly-once reconnect sync, and SW prompt update preserving IndexedDB outbox.
- **Vercel Deployment**: Push repository to GitHub, configure `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and server-only `SUPABASE_SERVICE_ROLE_KEY`, deploy, and verify `/api/admin/users`.

## Must Have Hardening Fixes (Round 2 Readiness Pass)
1. **Live Supabase Agent Team Move (`supabase/migrations/0001_initial_schema.sql`, `api/admin/users.ts`)**:
   - Split into `trg_validate_agent_team_move` (`BEFORE UPDATE OF manager_do_id ON profiles`, validates target manager is active `do`/`master_admin` and blocks active-lead mobile clashes) and `trg_cascade_agent_team_move` (`AFTER UPDATE OF manager_do_id ON profiles`, cascades `leads.team_owner_id` after the profile row reflects the new manager so `enforce_lead_stage_rules()` stays aligned while preserving `last_activity_at`, `created_by`, and `issued_by_agent_id`).
   - Hardened `/api/admin/users.ts` (`POST` handler): safe JSON parse (`400`), validated `user_id`, `full_name`, `phone`, and active target manager on `action: 'update'`, and mapped trigger clash errors to `409`.
2. **Credit & Timestamp Spoofing Lock (`supabase/migrations/0001_initial_schema.sql`)**:
   - Updated `enforce_lead_stage_rules()` so authenticated API writes (`auth.uid() IS NOT NULL`) always set `policy_issued_at := now()`, `issued_by_agent_id := assigned_agent_id` (insert) / `OLD.assigned_agent_id` (transition to `won`), and `closed_at := now()`, while still allowing `COALESCE(...)` for SQL-editor seed scripts (`auth.uid() IS NULL`).
3. **Initial Follow-up Parity (`supabase/migrations/0001_initial_schema.sql`)**:
   - Added `trg_create_initial_lead_followup` (`AFTER INSERT ON leads`) to insert a `pending` `lead_followups` record when `next_followup_date IS NOT NULL`, and guarded `touch_lead_activity()` with `pg_trigger_depth() > 1` so seeded stale `last_activity_at` values are preserved.
4. **Offline Won-Stage Premium Pass-Through (`src/types/domain.ts`, `src/components/leads/LeadFormModal.tsx`, `src/services/dataClient.ts`, `supabase/migrations/0003_rpc_functions.sql`)**:
   - Added `actual_annual_premium?: number | null` to `OfflineLeadPayload`, included it in `LeadFormModal` offline payloads, forwarded `p_actual_annual_premium` from `dataClient.createLead`, dropped the legacy 11-arg overload in `0003_rpc_functions.sql`, and updated `REVOKE`/`GRANT` signatures to the 12-arg `sync_offline_lead`.
5. **Follow-up Key Lock & Pure-IST Month Keys (`supabase/migrations/0002_rls_policies.sql`, `src/lib/ist.ts`, `supabase/seed.sql`)**:
   - Added `trg_guard_followup_keys` (`BEFORE UPDATE ON lead_followups`) to lock `lead_id` and `agent_id` for authenticated users.
   - Rewrote `getRecentMonthKeys()` with pure year/month integer arithmetic (zero local-timezone dependence).
   - Updated `supabase/seed.sql` prerequisite comment to list `0001, 0002, 0003, 0004`.
   - **Upgrade Note**: On an existing live Supabase database, re-run the updated functions/triggers from `0001`, `0002`, and `0003` (in particular `DROP FUNCTION IF EXISTS sync_offline_lead(...)` and re-creating the 12-arg function).

## Known Limitations
- **Official Bluconn Round 2 PDF Unavailable**: Only `public/assets/aistudio/LeadTrack_build_prompt_a76d13ed.md` exists in the workspace; exact official wording and pass criteria for individual `TC01`–`TC28` items could not be verified directly against the PDF.
- **`devOptions.enabled: false` in `vite.config.ts`**: Intentionally kept disabled because HMR is disabled in this AI Studio preview container; service worker registration and `registerType: 'prompt'` work in production builds (`npm run build` / `npm run preview` / Vercel).

## Next Step
**All planned code phases (0, 1, A, B, C, D) and Must Have hardening fixes are complete with automated checks passing (53/53 across Phases A–D, `vite build`, `tsc --noEmit`, 0 prohibited matches). Ready for your live Supabase (`0001`–`0004` + `npm run test:rls`), interactive browser/360px, Android PWA, and Vercel deployment testing.**

