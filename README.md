# LeadTrack — Field Lead Management & Performance CRM

LeadTrack is a mobile-first, installable Progressive Web Application (PWA) designed for Development Officers (DOs) and field agents to manage customer leads, track visits and meetings, enforce monthly IST targets, and analyze team performance with strict PostgreSQL Row Level Security (RLS).

> **Disclaimer**: Uses fictional dummy data only. Not affiliated with or connected to LIC systems. No public registration, payments, premium calculators, SMS, or WhatsApp integrations.

---

## 1. Key Capabilities

- **3 Roles with Database-Enforced Isolation**: Master Admin (may also manage direct agents), Development Officer (DO — team only), and Field Agent (own leads only).
- **Strict Supabase RLS & Serverless Admin API**:
  - Deactivated users with open sessions are refused immediately (`is_active_user()` in every RLS policy + Auth ban on server).
  - Users cannot modify their own `role`, `manager_do_id`, or `is_active`.
  - Duplicate mobile numbers blocked per DO team via `UNIQUE (team_owner_id, mobile_number)` with privacy-safe RPC (`check_team_duplicate_lead`) that never reveals another agent's private notes.
  - Immutable `lead_stage_history` and `lead_reassignment_history` written via PostgreSQL triggers.
  - DO deactivation blocked at the database level while active agents remain assigned.
- **Dynamic IST Target Actuals & Pace Tracker**:
  - All monthly boundaries use `Asia/Kolkata` (UTC+05:30).
  - Actuals computed live from database records (never stored counters). Moving a won policy back clears its issued credit immediately; reassigning a lead preserves creation and closing credit.
  - Meetings held = logged visits + completed DO/Admin meetings.
  - Pace tracker shows Actual, Expected by Today (IST), Status (`Ahead`, `On Pace`, `Behind`), and Needed per remaining day. DOs see behind agents first.
- **Standout Features**:
  - Automated Proof-of-Security script: `npm run test:rls`.
  - Agent **Today** ranked queue with tap-to-call (`tel:`) buttons.
  - **English-only interface** across all roles.
  - **Offline Lead Queue (IndexedDB)**: Client-generated UUID (`client_request_id`) ensures exactly-once sync, duplicate conflicts are surfaced (never dropped), logout warns on unsynced leads, private cache clears on logout, and Service Worker skips caching private Supabase API responses.
  - **Formula-injection-safe CSV export** matching exact active filters and displayed totals.

---

## 2. Two Modes (Honest Operation)

1. **Live Supabase Mode** (Production / Vercel): Activated automatically when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set. Uses real Supabase Auth, PostgreSQL RLS, RPC functions, and `/api/admin/users`.
2. **Local Preview Sandbox Mode** (Zero-config Demo): When Supabase env vars are not provided, LeadTrack runs against a fictional seeded `localStorage` + IndexedDB sandbox mirroring the exact same isolation rules so examiners can explore every role instantly without credentials.

---

## 3. Deploy From a Fresh Supabase + Vercel Account

### Step A — Create & Configure Supabase
1. Create a free project at [supabase.com](https://supabase.com).
2. In **Authentication → Providers → Email**, **disable** "Enable new user signups" (no public sign-up).
3. Open **SQL Editor** and run in order:
   1. `supabase/migrations/0001_initial_schema.sql`
   2. `supabase/migrations/0002_rls_policies.sql`
   3. `supabase/migrations/0003_rpc_functions.sql`
   4. `supabase/seed.sql`
4. Create the **first Master Admin** manually in **Authentication → Users**, copy the UUID, replace `<MASTER_ADMIN_UUID>` and `<MASTER_ADMIN_EMAIL>` in `supabase/bootstrap_master_admin.sql`, and execute it once.
5. Copy **Project URL**, **anon public key**, and **service_role secret key** from **Project Settings → API**.

### Step B — Deploy on Vercel
1. Push this repository to GitHub and import it in [vercel.com](https://vercel.com).
2. Framework preset: **Vite** (build command `npm run build`, output directory `dist`).
3. Add Environment Variables in Vercel Project Settings:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase anon key
   - `SUPABASE_SERVICE_ROLE_KEY` = your Supabase `service_role` key *(server-side only for `/api/admin/users.ts`; NEVER prefix with `VITE_`)*
4. Deploy! `vercel.json` handles SPA rewrites, `/api/*` routing, `no-cache` for `/sw.js`, and security headers.

### Step C — Run Proof-of-Security RLS Tests
Create users DO-A, DO-B, A1, A2, and B1 using Master Admin, populate `TEST_*` credentials in `.env`, then run:
```bash
npm run test:rls
```

---

## 4. Test Case Matrix (TC01–TC28) — Honest Verification Status

> Legend: **Sandbox-Verified** = logic & UI implemented and build-verified; live Supabase/Android verification requires your deployed URL and test accounts.

| ID | Scenario | Status / How to Verify |
|---|---|---|
| TC01–TC04 | Valid/invalid login, no public sign-up, role routing, Master Admin access | Implemented; verify on live Supabase Auth |
| TC05–TC06 | DO team-only isolation & Agent own-lead isolation | Enforced by `0002_rls_policies.sql`; run `npm run test:rls` |
| TC07–TC08 | URL & direct REST API tampering blocked | Enforced by Postgres RLS; run `npm run test:rls` |
| TC09 | Agent blocked from admin actions & role escalation | Enforced by RLS + `api/admin/users.ts`; run `npm run test:rls` |
| TC10 | Deactivated user immediate session block & DO deactivation guard | Enforced by `is_active_user()` + trigger `trg_prevent_manager_deactivation` |
| TC11 | Lead validation (10-digit Indian mobile, required fields, won premium) | Implemented in `validation.ts` + DB CHECK constraints |
| TC12 | Privacy-safe duplicate mobile check within DO team | Enforced by `UNIQUE (team_owner_id, mobile_number)` + `check_team_duplicate_lead` RPC |
| TC13 | Permanent immutable stage history written by trigger | Enforced by `trg_log_lead_stage_history` + `trg_stage_history_immutable` |
| TC14–TC16 | Configurable stages (`open`/`won`/`lost`), reorder, deactivate, block delete in use | Enforced by `trg_prevent_used_stage_delete` + `CatalogSettingsPage` |
| TC17–TC18 | Meeting visibility (requester, recipient, Master Admin) & accept/reschedule/decline/outcome | Enforced by `meetings_select` RLS + `MeetingsPage` |
| TC19–TC20 | Dynamic IST target actuals & Won→Lost recalculation | Enforced by `get_target_actuals_ist` RPC + `computeTargetActualsIST` |
| TC21–TC22 | Combined filters matching CSV export (formula-injection safe) & IST boundaries | Implemented in `LeadsPage.tsx` + `src/lib/csv.ts` + `src/lib/ist.ts` |
| TC23 | Empty, loading, and error states (zero `NaN`) | Implemented across all pages + `safePct()` guard |
| TC24 | Installable PWA (manifest, 192/512 any & maskable PNGs, iOS icon, install button) | Configured via `vite-plugin-pwa`; test Lighthouse & Android Chrome install |
| TC25 | Offline lead save + idempotent `client_request_id` sync + conflict display | Implemented via IndexedDB + `sync_offline_lead` RPC; test offline toggle |
| TC26 | Logout warning on unsynced leads + private cache wipe | Implemented in `useAuth.tsx` + `clearPrivateCacheOnLogout()` |
| TC27 | Safe SW update preserving unsynced IndexedDB outbox | Configured via `registerType: 'prompt'` + `SWUpdateBanner` |
| TC28 | Fresh Vercel deployment check | Config ready (`vercel.json`, `.env.example`); requires your Vercel account |

---

## 5. 3-Minute Examiner Demo Script
1. **Master Admin View (45s)**: Show executive KPIs, click **Policies Issued** to drill into filtered leads, export **CSV** (highlight formula-injection defense), open **Stages & Catalog** to prove deleting an in-use stage is blocked.
2. **DO-A Isolation & Pace (45s)**: Switch to **DO-A**. Confirm DO-B leads & confidential notes are invisible. Open **Targets & Pace** — point out behind-pace agents appear first with IST *Expected by today* and *Needed/day*. Open **Users** and try deactivating DO-A (blocked until agents move).
3. **Agent Field Mobile Flow (60s)**: Resize to **360px** and switch to **Agent A1**. Open **Today** ranked queue and demonstrate tap-to-call button. Add a lead using **B1 vs A2 mobile** to prove duplicate privacy. Turn browser **Offline**, save a lead, verify **Offline Queue**, attempt logout to show unsynced warning, then reconnect to watch exactly-once sync.
4. **Proof of Security (30s)**: Show `supabase/migrations/0002_rls_policies.sql`, `api/admin/users.ts`, and `npm run test:rls`.
