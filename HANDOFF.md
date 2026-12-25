# LeadTrack 360 — HANDOFF.md

## Current Phase Status
- **Phase 0 (Design & Rules Audit)**: **COMPLETE** — All 13 architecture rules audited against the existing codebase. *(Note: No PDF attachment is present in the workspace, so rules are verified against the prompts provided in chat.)*
- **Phase 1 (Project Setup, SQL Migrations, RLS, Seed Data & First Master Admin Steps)**: **COMPLETE & HARDENED** — Waiting for user confirmation before starting **Phase 2** verification/enhancements.
- **Existing App Shell (Preserved)**: Working React + TypeScript (`strict: true`) + Vite + Tailwind + Recharts + PWA preview app is already present and preserved intact without regressions.

## Phase 0 Audit — All 13 Rules Verified
1. **RLS on every table; views & functions respect it**: Enabled on all 12 tables; `v_stale_leads` uses `security_invoker = true`; RPCs revoke `PUBLIC`/`anon` execute.
2. **Service role key server-only**: Used strictly inside `api/admin/users.ts` & `api/admin/_supabaseAdmin.ts` (never prefixed with `VITE_`).
3. **Deactivated user blocked immediately**: Every RLS policy checks `is_active_user()`; server API also bans Auth sessions.
4. **No self-escalation of role/team/active status**: Fixed recursive RLS check by replacing it with non-recursive trigger `guard_profile_privilege_columns()` on `profiles`.
5. **Per-team duplicate mobile block**: `UNIQUE (team_owner_id, mobile_number)` + privacy-safe `check_team_duplicate_lead()` RPC (returns existence metadata only, never private notes). Cross-team moves (`reassign_lead`, `moveAgentToDO`) explicitly catch clashes.
6. **Master Admin direct agents**: `profiles.manager_do_id` accepts either a `do` or `master_admin` UUID (`validate_manager_role()` trigger).
7. **Immutable trigger-written stage history**: `trg_log_lead_stage_history` + `trg_stage_history_immutable` + deny RLS policies for direct INSERT/UPDATE/DELETE.
8. **Dynamic target actuals & credit preservation**: `get_target_actuals_ist()` computes live counts (no stored counters). `enforce_lead_stage_rules()` now locks `created_by`, `issued_by_agent_id`, and `policy_issued_at` against tampering while clearing issued credit if moved off `won`.
9. **Asia/Kolkata (IST) month boundaries**: Used in both PostgreSQL (`AT TIME ZONE 'Asia/Kolkata'`) and TypeScript (`src/lib/ist.ts`).
10. **Stale = 14 days idle, open only, reassignment doesn't reset**: Enforced in `v_stale_leads` and `src/lib/priority.ts`.
11. **Stage type (`open`, `won`, `lost`) drives logic**: Never matches hardcoded stage name strings.
12. **DO deactivation guard**: `trg_prevent_manager_deactivation` blocks deactivation while active agents remain assigned.
13. **Meeting visibility**: Restricted to `requested_by`, `requested_with`, and `master_admin`.

## Confirmed Decisions (Phase 1)
- **English-Only Interface (Latest Update)**:
  - Completely removed the Telugu/English language toggle and all Telugu translation UI/code (`src/lib/i18n.ts` deleted, `AppLang` and `preferred_lang` removed from `src/types/database.ts`, `src/data/demoSeed.ts`, `src/services/dataClient.ts`, `src/hooks/useAuth.tsx`, `src/components/layout/AppShell.tsx`, `src/pages/TodayAndAssistantPages.tsx`, `src/pages/Dashboards.tsx`, `src/App.tsx`, and `supabase/migrations/0001_initial_schema.sql`).
  - If you already executed the earlier `0001_initial_schema.sql` in Supabase, run: `ALTER TABLE profiles DROP COLUMN IF EXISTS preferred_lang;`.
  - Entire application is now 100% English across all screens, docs, and demo scripts.
  - Note on Bluconn Round 2 PDF: No `.pdf` file is attached in this workspace yet (only `public/assets/aistudio/LeadTrack_build_prompt_a76d13ed.md` and chat prompts). Requirements are aligned with the prompt specification; attach the PDF for a line-by-line audit of Must Have / Should Have / Bonus items.
- **Lead Soft Archive (Implemented in Phase 1 SQL)**:
  - Leads are **never hard-deleted** (`leads_no_delete` RLS + `ON DELETE RESTRICT` foreign keys preserve full stage/visit/note/reassignment history).
  - Added `archived_at`, `archived_by`, and `archive_reason` to `leads`.
  - Replaced team mobile unique constraint with partial unique index `uq_team_mobile_active` (`WHERE archived_at IS NULL`) so archived erroneous leads do not block valid entries.
  - `leads_select` hides archived leads from agents; `guard_lead_archive_columns()` trigger and `archive_lead()` / `restore_lead()` RPCs restrict archive & restore strictly to **Master Admin** or the lead's **own-team DO**.
  - `v_stale_leads`, `check_team_duplicate_lead()`, and `get_target_actuals_ist()` exclude archived leads.
  - `restore_lead()` checks for active duplicate mobiles before restoring.
  - UI buttons/filter for Archive & Restore will be wired after you confirm Phase 1.

## Phase 1 Files Audited / Updated
- `supabase/migrations/0001_initial_schema.sql` — Locked `created_by`, `issued_by_agent_id`, and `policy_issued_at` on updates; Soft Archive columns & partial unique index; removed `preferred_lang` column for English-only schema.
- `supabase/migrations/0002_rls_policies.sql` — Non-recursive `guard_profile_privilege_columns()` trigger; `guard_lead_archive_columns()` trigger; explicit `UPDATE`/`DELETE` deny policies on `lead_reassignment_history`.
- `supabase/migrations/0003_rpc_functions.sql` — `REVOKE ALL FROM PUBLIC, anon` and `GRANT EXECUTE TO authenticated` on all 6 RPCs (`check_team_duplicate_lead`, `reassign_lead`, `sync_offline_lead`, `get_target_actuals_ist`, `archive_lead`, `restore_lead`).
- `supabase/seed.sql` — Complete idempotent stages/products/sources + commented ready-to-uncomment DO-A (A1, A2), DO-B (B1), Direct Agent, stale lead, won/lost policy, visit, meeting, and IST target block.
- `supabase/bootstrap_master_admin.sql` — One-time secure first Master Admin setup (no hardcoded password).
- `api/admin/_supabaseAdmin.ts` & `api/admin/users.ts` — Server-side role-checked Auth user provisioning.
- `scripts/test-rls.ts` — Automated proof-of-security test runner (`npm run test:rls`).

## Existing App File Inventory (Preserved)
- Config: `package.json`, `tsconfig.json`, `vite.config.ts`, `vercel.json`, `.env.example`, `index.html`, `metadata.json`
- PWA Icons: `public/icon.svg`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/pwa-maskable-512x512.png`, `public/apple-touch-icon.png`
- Core & Logic: `src/lib/{supabase,ist,validation,csv,priority,insights,offlineDb}.ts`, `src/types/{database,domain}.ts`, `src/data/demoSeed.ts`, `src/services/dataClient.ts`
- Hooks & UI: `src/hooks/{useAuth,useOnlineStatus,usePWAInstall,useToast}.ts(x)`, `src/components/ui/Primitives.tsx`, `src/components/pwa/PWAControls.tsx`, `src/components/layout/AppShell.tsx`, `src/components/leads/{LeadFormModal,LeadDetailModal}.tsx`
- Pages: `src/pages/{LoginPage,Dashboards,LeadsPage,TodayAndAssistantPages,MeetingsPage,TargetsPage,AnalyticsPage,AdminPages,OfflineQueuePage}.tsx`

## Next Step
Paused at **Phase 1**. Wait for user confirmation that Phase 1 works (and optional Bluconn Round 2 PDF upload for line-by-line requirement verification) before starting **Phase 2**.
