# LeadTrack — Field Lead Management & Performance CRM

LeadTrack is a mobile-first, installable Progressive Web Application (PWA) designed for Development Officers (DOs) and field agents to manage customer leads, track visits and meetings, enforce monthly IST targets, monitor team health, audit security events, and analyze conversion performance with strict PostgreSQL Row Level Security (RLS).

> **Disclaimer**: Uses fictional dummy data only. Not affiliated with or connected to LIC systems. No public registration, payments, premium calculators, SMS, or WhatsApp integrations.

---

## 1. Key Capabilities

- **3 Roles with Database-Enforced Isolation**: Master Admin (may also manage direct agents), Development Officer (DO — team only), and Field Agent (own leads only).
- **Strict Supabase RLS & Serverless Admin API**:
  - Deactivated users with open sessions are refused immediately (`is_active_user()` in every RLS policy + Auth ban on server).
  - Users cannot modify their own `role`, `manager_do_id`, or `is_active`.
  - Duplicate mobile numbers blocked per DO team via partial unique index `uq_team_mobile_active` (`WHERE archived_at IS NULL`) with privacy-safe RPC (`check_team_duplicate_lead`) that never reveals another agent's private notes or premiums.
  - Immutable `lead_stage_history` and `lead_reassignment_history` written via PostgreSQL triggers.
  - Soft Archive & Restore (`archive_lead` / `restore_lead`) — leads are never hard-deleted, history remains readable, and archived leads are excluded from dashboards, targets, analytics, Team Health, and duplicate checks.
  - DO deactivation blocked at the database level while active agents remain assigned.
- **Dynamic IST Target Actuals & Pace Tracker**:
  - All monthly boundaries use `Asia/Kolkata` (UTC+05:30).
  - Actuals computed live from database records (never stored counters). Moving a won policy back clears its issued credit immediately; reassigning a lead preserves creation and closing credit.
  - Meetings held = logged visits + completed DO/Admin meetings.
  - Handles current, past (`Missed by` / `Final target`), and future (`Not started`) months with zero `NaN`.
- **Standout & Differentiating Features**:
  - **Agent Today**: Ranked daily urgency queue (overdue follow-ups, overdue/today/upcoming meetings, stale risk) with 44px tap-to-call (`tel:`) buttons.
  - **Customer Activity Story**: Narrative summary, pipeline counts, and filterable timeline inside every lead (including archived leads).
  - **Team Health Monitor**: Live rule-based `0–100` agent health scores (`Healthy` / `Watch` / `At Risk`), DO rollups, risk charts, and drill-downs to filtered leads.
  - **Security Activity Log (`0004_security_audit_log.sql`)**: Append-only, role/team-scoped audit trail with automatic secret/note stripping, mobile/email masking, IST filters, and formula-safe CSV export.
  - **Conversion Funnel & Rankings**: Live stage conversion funnel driven by stage `category` (`open`/`won`/`lost`), product/source analysis, and DO/Agent rankings.
  - **Offline Lead Queue (IndexedDB)**: Single-flight sync engine with RFC-4122 UUID v4 `client_request_id` for exactly-once sync, privacy-safe duplicate conflict display, retryable error states, logout warning on unsynced leads, private cache wipe on logout, and safe SW prompt updates.
  - **Automated Proof-of-Security & Verification Suites**: `npm run test:rls`, `npm run test:phase-a`, `npm run test:phase-b`, `npm run test:phase-c`, `npm run test:phase-d`.
  - **English-only interface** across all roles.

---

## 2. Two Modes (Honest Operation)

1. **Live Supabase Mode** (Production / Vercel): Activated automatically when `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set. Uses real Supabase Auth, PostgreSQL RLS, RPC functions, and `/api/admin/users`.
2. **Local Preview Sandbox Mode** (Zero-config Demo): When Supabase env vars are not provided, LeadTrack runs against a fictional seeded `localStorage` + IndexedDB sandbox mirroring the exact same isolation rules so examiners can explore every role instantly without credentials.

---

## 3. Deploy From a Fresh Supabase + Vercel Account

### Step A — Create & Configure Supabase
1. Create a free project at [supabase.com](https://supabase.com).
2. In **Authentication → Providers → Email**, **disable** "Enable new user signups" (no public sign-up).
3. Open **SQL Editor** and run in exact order:
   1. `supabase/migrations/0001_initial_schema.sql`
   2. `supabase/migrations/0002_rls_policies.sql`
   3. `supabase/migrations/0003_rpc_functions.sql`
   4. `supabase/migrations/0004_security_audit_log.sql`
   5. `supabase/seed.sql`
   *(Upgrading an older DB created before Phase A or the Round 2 hardening pass? Run `ALTER TABLE profiles DROP COLUMN IF EXISTS preferred_lang;`, apply the updated triggers/functions from `0001`–`0003` — including dropping the old 11-arg `sync_offline_lead` overload — and run `0004_security_audit_log.sql`.)*
4. Create the **first Master Admin** manually in **Authentication → Users**, copy the UUID, replace `<MASTER_ADMIN_UUID>` and `<MASTER_ADMIN_EMAIL>` in `supabase/bootstrap_master_admin.sql`, and execute it once.
5. Copy **Project URL**, **anon public key**, and **service_role secret key** from **Project Settings → API**.

### Step B — Deploy on Vercel
1. Push this repository to your GitHub account.
2. Import it in [vercel.com/new](https://vercel.com/new) *(or replace `<YOUR_GITHUB_REPO_URL>` in a README Deploy button link once pushed: `https://vercel.com/new/clone?repository-url=<YOUR_GITHUB_REPO_URL>`)*.
3. Framework preset: **Vite** (Build command: `npm run build`, Output directory: `dist`).
4. Add Environment Variables in **Vercel → Project Settings → Environment Variables**:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase anon public key
   - `SUPABASE_SERVICE_ROLE_KEY` = your Supabase `service_role` key *(server-side only for `/api/admin/users.ts`; NEVER prefix with `VITE_`)*
5. Click **Deploy**. `vercel.json` handles SPA rewrites, `/api/*` routing, `no-cache` for `/sw.js`, `manifest.webmanifest` content type, and security headers.

### Step C — Run Verification Suites
Run the automated sandbox & static checks locally (no Supabase keys needed):
```bash
npm run test:phase-a
npm run test:phase-b
npm run test:phase-c
npm run test:phase-d
npx tsc --noEmit
npm run build
```

After creating test accounts DO-A, DO-B, A1, A2, and B1 through Master Admin on your live Supabase project, populate `TEST_*` credentials in `.env` and run the live proof-of-security suite:
```bash
npm run test:rls
```

---

## 4. Test Case Matrix (TC01–TC28) — Honest Verification Status

> **Important**: `Automated (Sandbox/Static)` means logic, permissions, SQL structure, or SSR output were tested automatically in this workspace. It does **not** claim live Supabase Auth/RLS execution, interactive browser click-through, physical Android installation, or Vercel deployment has been run.

| ID | Scenario | Status | Verification Method / Remaining Action |
|---|---|---|---|
| TC01 | Valid email/password login | Pending Live Test | Implemented in `LoginPage` + `dataClient.signIn`; verify against live Supabase Auth |
| TC02 | Invalid login rejected & no public sign-up | Pending Live Test | No sign-up UI; disable signups in Supabase Auth dashboard & verify rejection |
| TC03 | Role-based landing route & navigation | Automated (Sandbox/Static) | `AppShell` + `App.tsx` guards verified; complete browser click-through |
| TC04 | Master Admin full visibility & direct agents | Automated (Sandbox/Static) | Covered in `test:phase-a` / `test:phase-c`; verify on live Supabase |
| TC05 | DO team-only isolation (DO-A vs DO-B) | Automated (Sandbox) · Pending Live | Sandbox tested in `test:phase-a`/`c`; run live `npm run test:rls` |
| TC06 | Agent own-lead isolation (A1 vs A2) | Automated (Sandbox) · Pending Live | Sandbox tested in `test:phase-a`; run live `npm run test:rls` |
| TC07 | URL / ID tampering blocked | Pending Live Test | Run `npm run test:rls` against live Supabase |
| TC08 | Direct Supabase REST API cross-team read blocked | Pending Live Test | Enforced by `0002_rls_policies.sql`; run live `npm run test:rls` |
| TC09 | Agent blocked from admin actions & role escalation | Automated (Sandbox) · Pending Live | Sandbox RBAC tested in `test:phase-a`; verify live via `npm run test:rls` |
| TC10 | Deactivated user blocked immediately & DO deactivation guard | Automated (Sandbox) · Pending Live | Sandbox tested in `test:phase-a`; verify Auth ban + `trg_prevent_manager_deactivation` live |
| TC11 | Lead validation (10-digit Indian mobile, required fields, won premium) | Automated (Sandbox/Static) | `validation.ts` + DB CHECK constraints; verify in browser form UI |
| TC12 | Privacy-safe duplicate mobile check within DO team | Automated (Sandbox) · Pending Live | Sandbox tested in `test:phase-a`/`d`; verify RPC live via `npm run test:rls` |
| TC13 | Permanent immutable stage history written by trigger | Automated (Sandbox) · Pending Live | Sandbox tested in `test:phase-a`; verify trigger live via `npm run test:rls` |
| TC14 | Configurable stages (`open`/`won`/`lost`), add/edit/rename | Automated (Sandbox/Static) | CRUD + duplicate checks tested in `test:phase-a`; verify in browser UI |
| TC15 | Stage reorder & deactivate without losing history | Automated (Sandbox/Static) | `moveStage` + soft deactivate implemented; verify interactively in browser |
| TC16 | Block deleting stages referenced by existing leads | Automated (Sandbox/Static) | Enforced in `dataClient.deleteStage` + `trg_prevent_used_stage_delete` |
| TC17 | Meeting visibility (requester, recipient, Master Admin only) | Automated (Sandbox) · Pending Live | Tested in `test:phase-a`/`b`; verify live via `npm run test:rls` |
| TC18 | Meeting accept, reschedule, decline (reason), outcome | Automated (Sandbox/Static) | Rescheduled IST & outcome logic in `test:phase-b`; verify modal flow in browser |
| TC19 | Dynamic IST target actuals (visits + completed meetings, actual premium only) | Automated (Sandbox/Static) | Current/past/future/zero/`NaN` pace tested in `test:phase-b`; verify live RPC |
| TC20 | Won → Lost / edit recalculates issued credit immediately | Automated (Sandbox/Static) | Tested in `test:phase-a`; verify live `get_target_actuals_ist` |
| TC21 | Combined filters match displayed totals & formula-safe CSV export | Automated (Sandbox/Static) | IST filters + `sanitizeCsvCell` tested in `test:phase-a`/`c`; verify CSV download in browser |
| TC22 | IST midnight / month-boundary accuracy (`Asia/Kolkata`) | Automated (Sandbox/Static) | Tested in `test:phase-a` & `test:phase-b` (`toISTDateString`) |
| TC23 | Empty, loading, and error states across pages (zero `NaN`) | Automated (SSR/Static) | Tested in `test:phase-a`/`b`/`c`/`d` SSR renders; verify interactively at 360px |
| TC24 | Installable PWA (manifest, 192/512 any & maskable PNGs, iOS icon, install UI) | Automated (Static) · Pending Android | Manifest, icons & mobile drawer button checked in `test:phase-d`; test on Android Chrome & Lighthouse |
| TC25 | Offline lead save + idempotent `client_request_id` sync + conflict display | Automated (Logic/SSR) · Pending Browser | `syncEngine` + `OfflineQueuePage` tested in `test:phase-d`; test airplane-mode toggle live |
| TC26 | Logout warning on unsynced leads + private cache wipe | Pending Browser Test | Wired in `useAuth.tsx` + `clearPrivateCacheOnLogout()`; verify interactively in browser |
| TC27 | Safe SW update preserving unsynced IndexedDB outbox | Automated (Static) · Pending Browser | `registerType: 'prompt'` + `SWUpdateBanner` checked in `test:phase-d`; test SW update live |
| TC28 | Fresh Vercel + Supabase deployment verification | Pending Deployment | `vercel.json`, `.env.example`, and `0001`–`0004` ready; deploy with your accounts |

---

## 5. 3-Minute Examiner Demo Script

1. **Master Admin View (50s)**: Open **Dashboard** (IST month selector) → drill down into **Policies Issued** → export **CSV** (mention formula-injection safety). Open **Team Health** (health scores & DO rollups), **Analytics** (Stage Conversion Funnel & DO Team Ranking), and **Security Log** (append-only, masked phone/email, zero notes/secrets).
2. **DO-A Isolation, Pace & Archive (45s)**: Switch to **DO-A**. Confirm DO-B leads and security logs are invisible. Open **Targets & Pace** to show behind-pace agents first. Archive a lead with a reason, confirm it disappears from active counts while remaining readable under **Show archived only**, then restore it.
3. **Agent Field Mobile Flow at 360px (55s)**: Resize to **360px**, switch to **Agent A1**. Open **Today** ranked queue (tap-to-call `tel:` button). Open a lead's **Activity Story** timeline. Open the mobile drawer to show the **Install App** button. Go **Offline**, save a lead (gets RFC-4122 UUID v4), inspect **Offline Queue**, trigger logout to show the unsynced warning, then reconnect to show exactly-once sync & duplicate conflict handling.
4. **Proof of Security (30s)**: Show `supabase/migrations/0002_rls_policies.sql`, `0004_security_audit_log.sql`, `api/admin/users.ts`, and run `npm run test:rls` on a live Supabase environment.
https://lead-track-ykd5.vercel.app/
