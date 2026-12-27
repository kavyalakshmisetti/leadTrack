-- LeadTrack Migration 0001: Normalized PostgreSQL Schema, Constraints, Indexes & Triggers
-- All timestamps stored in UTC (timestamptz). Month boundaries computed in Asia/Kolkata (IST).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Enums
CREATE TYPE user_role AS ENUM ('master_admin', 'do', 'agent');
CREATE TYPE stage_category AS ENUM ('open', 'won', 'lost');
CREATE TYPE followup_status AS ENUM ('pending', 'completed', 'cancelled');
CREATE TYPE meeting_status AS ENUM ('pending', 'accepted', 'rescheduled', 'declined', 'completed');

-- 2. Updated-at utility trigger
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- 3. Profiles (maps 1:1 to auth.users)
-- Design rule #6: Master Admin CAN have their own agents (manager_do_id may reference a 'do' OR 'master_admin').
CREATE TABLE profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  phone text CHECK (phone IS NULL OR phone ~ '^[6-9][0-9]{9}$'),
  role user_role NOT NULL,
  manager_do_id uuid NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  deactivated_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agent_must_have_manager CHECK (
    (role = 'agent' AND manager_do_id IS NOT NULL AND manager_do_id <> id)
    OR (role IN ('do', 'master_admin') AND manager_do_id IS NULL)
  )
);

CREATE INDEX idx_profiles_role_active ON profiles(role, is_active);
CREATE INDEX idx_profiles_manager ON profiles(manager_do_id);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Design rule #12: A DO (or Master Admin managing agents) cannot be deactivated while they have active agents.
CREATE OR REPLACE FUNCTION prevent_manager_deactivation_with_agents()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.is_active = true AND NEW.is_active = false AND NEW.role IN ('do', 'master_admin') THEN
    IF EXISTS (
      SELECT 1 FROM profiles
      WHERE manager_do_id = NEW.id AND is_active = true
    ) THEN
      RAISE EXCEPTION 'Cannot deactivate manager while active agents are still assigned. Reassign or deactivate all agents first.';
    END IF;
    NEW.deactivated_at := COALESCE(NEW.deactivated_at, now());
  ELSIF OLD.is_active = false AND NEW.is_active = true THEN
    NEW.deactivated_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_prevent_manager_deactivation
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION prevent_manager_deactivation_with_agents();

-- Design rule #4: Ensure manager_do_id always points to a 'do' or 'master_admin'.
CREATE OR REPLACE FUNCTION validate_manager_role()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_role user_role;
BEGIN
  IF NEW.role = 'agent' THEN
    SELECT role INTO v_role FROM profiles WHERE id = NEW.manager_do_id;
    IF v_role IS NULL OR v_role NOT IN ('do', 'master_admin') THEN
      RAISE EXCEPTION 'Agent manager_do_id must reference a DO or Master Admin profile.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_manager_role
  BEFORE INSERT OR UPDATE OF role, manager_do_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION validate_manager_role();

-- Validate target manager and active-lead mobile clashes BEFORE updating manager_do_id
CREATE OR REPLACE FUNCTION validate_agent_team_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clash_code text;
  v_target_active boolean;
  v_target_role user_role;
BEGIN
  IF NEW.role = 'agent' AND NEW.manager_do_id IS DISTINCT FROM OLD.manager_do_id THEN
    SELECT role, is_active INTO v_target_role, v_target_active
    FROM profiles
    WHERE id = NEW.manager_do_id;

    IF v_target_role IS NULL OR v_target_role NOT IN ('do', 'master_admin') OR v_target_active IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Target manager must be an active DO or Master Admin.';
    END IF;

    SELECT l_agent.lead_code INTO v_clash_code
    FROM leads l_agent
    JOIN leads l_team
      ON l_team.team_owner_id = NEW.manager_do_id
     AND l_team.mobile_number = l_agent.mobile_number
     AND l_team.archived_at IS NULL
     AND l_team.assigned_agent_id <> NEW.id
    WHERE l_agent.assigned_agent_id = NEW.id
      AND l_agent.archived_at IS NULL
    LIMIT 1;

    IF v_clash_code IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot move agent: active lead % clashes with a mobile number already in the target DO team. Reassign or archive that lead first.', v_clash_code;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_agent_team_move
  BEFORE UPDATE OF manager_do_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION validate_agent_team_move();

-- Cascade leads.team_owner_id AFTER manager_do_id is updated so enforce_lead_stage_rules() sees the new manager
CREATE OR REPLACE FUNCTION cascade_agent_team_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role = 'agent' AND NEW.manager_do_id IS DISTINCT FROM OLD.manager_do_id THEN
    UPDATE leads
    SET team_owner_id = NEW.manager_do_id
    WHERE assigned_agent_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_cascade_agent_team_move
  AFTER UPDATE OF manager_do_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION cascade_agent_team_move();

-- 4. Catalog tables: Products, Lead Sources, Configurable Stages
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  code text NOT NULL UNIQUE,
  category text NOT NULL,
  description text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_products_updated_at
  BEFORE UPDATE ON products
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE lead_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  description text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_sources_updated_at
  BEFORE UPDATE ON lead_sources
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Design rule #11: Stages have a type (open, won, lost). All business logic uses category, never stage name.
CREATE TABLE lead_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(trim(name)) >= 2),
  stage_key text NOT NULL UNIQUE,
  category stage_category NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_stages_active_order ON lead_stages(is_active, sort_order);

CREATE TRIGGER trg_stages_updated_at
  BEFORE UPDATE ON lead_stages
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 5. Leads table
-- Design rule #5: Duplicate mobile numbers blocked per DO team by UNIQUE constraint (team_owner_id, mobile_number).
-- Note: team_owner_id = the agent's manager_do_id (DO id, or Master Admin id for direct agents).
-- Design rule #8: created_by and issued_by_agent_id preserve historical credit even after reassignment.
CREATE SEQUENCE lead_code_seq START 1001;

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_code text NOT NULL UNIQUE DEFAULT ('LT-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('lead_code_seq')::text, 4, '0')),
  client_request_id uuid NULL UNIQUE, -- Idempotency key for offline sync (exactly-once)
  customer_name text NOT NULL CHECK (char_length(trim(customer_name)) >= 2),
  mobile_number text NOT NULL CHECK (mobile_number ~ '^[6-9][0-9]{9}$'),
  area text NOT NULL CHECK (char_length(trim(area)) >= 2),
  occupation text NOT NULL CHECK (char_length(trim(occupation)) >= 2),
  source_id uuid NOT NULL REFERENCES lead_sources(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  expected_annual_premium numeric(12,2) NOT NULL CHECK (expected_annual_premium >= 0),
  actual_annual_premium numeric(12,2) NULL CHECK (actual_annual_premium IS NULL OR actual_annual_premium >= 0),
  current_stage_id uuid NOT NULL REFERENCES lead_stages(id) ON DELETE RESTRICT,
  assigned_agent_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  team_owner_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  issued_by_agent_id uuid NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  policy_issued_at timestamptz NULL,
  closed_at timestamptz NULL,
  initial_notes text NOT NULL DEFAULT '',
  next_followup_date date NULL,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz NULL,
  archived_by uuid NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  archive_reason text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Active-only unique constraint: duplicate mobile numbers blocked among non-archived leads in a DO team
CREATE UNIQUE INDEX uq_team_mobile_active ON leads(team_owner_id, mobile_number) WHERE archived_at IS NULL;

CREATE INDEX idx_leads_agent_stage ON leads(assigned_agent_id, current_stage_id) WHERE archived_at IS NULL;
CREATE INDEX idx_leads_team_activity ON leads(team_owner_id, last_activity_at) WHERE archived_at IS NULL;
CREATE INDEX idx_leads_archived ON leads(archived_at) WHERE archived_at IS NOT NULL;
CREATE INDEX idx_leads_next_followup ON leads(next_followup_date) WHERE archived_at IS NULL;
CREATE INDEX idx_leads_created_by ON leads(created_by, created_at);
CREATE INDEX idx_leads_issued_by ON leads(issued_by_agent_id, policy_issued_at);
CREATE INDEX idx_leads_product ON leads(product_id);
CREATE INDEX idx_leads_source ON leads(source_id);
CREATE INDEX idx_leads_area ON leads(area);

-- Trigger to enforce stage category rules on insert/update (actual premium only on 'won', policy_issued_at managed automatically)
CREATE OR REPLACE FUNCTION enforce_lead_stage_rules()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_old_cat stage_category;
  v_new_cat stage_category;
  v_manager uuid;
  v_role user_role;
BEGIN
  -- Keep team_owner_id aligned with assigned_agent_id
  SELECT role, manager_do_id INTO v_role, v_manager FROM profiles WHERE id = NEW.assigned_agent_id;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Assigned agent profile does not exist.';
  END IF;
  IF v_role = 'agent' THEN
    NEW.team_owner_id := v_manager;
  ELSE
    NEW.team_owner_id := NEW.assigned_agent_id;
  END IF;

  SELECT category INTO v_new_cat FROM lead_stages WHERE id = NEW.current_stage_id;
  IF v_new_cat IS NULL THEN
    RAISE EXCEPTION 'Invalid stage id.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_new_cat = 'won' THEN
      IF NEW.actual_annual_premium IS NULL OR NEW.actual_annual_premium <= 0 THEN
        RAISE EXCEPTION 'Actual annual premium must be greater than zero when stage is Won/Policy Issued.';
      END IF;
      IF auth.uid() IS NOT NULL THEN
        NEW.policy_issued_at := now();
        NEW.issued_by_agent_id := NEW.assigned_agent_id;
        NEW.closed_at := now();
      ELSE
        NEW.policy_issued_at := COALESCE(NEW.policy_issued_at, now());
        NEW.issued_by_agent_id := COALESCE(NEW.issued_by_agent_id, NEW.assigned_agent_id);
        NEW.closed_at := COALESCE(NEW.closed_at, now());
      END IF;
    ELSIF v_new_cat = 'lost' THEN
      NEW.actual_annual_premium := NULL;
      NEW.policy_issued_at := NULL;
      NEW.issued_by_agent_id := NULL;
      NEW.closed_at := CASE WHEN auth.uid() IS NOT NULL THEN now() ELSE COALESCE(NEW.closed_at, now()) END;
    ELSE
      NEW.actual_annual_premium := NULL;
      NEW.policy_issued_at := NULL;
      NEW.issued_by_agent_id := NULL;
      NEW.closed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE path
  -- Design rule #8: Never let updates rewrite original creator credit.
  NEW.created_by := OLD.created_by;

  SELECT category INTO v_old_cat FROM lead_stages WHERE id = OLD.current_stage_id;

  IF NEW.current_stage_id <> OLD.current_stage_id THEN
    -- Design rule #10: Stage change updates last_activity_at
    NEW.last_activity_at := now();

    IF v_new_cat = 'won' THEN
      IF NEW.actual_annual_premium IS NULL OR NEW.actual_annual_premium <= 0 THEN
        RAISE EXCEPTION 'Actual annual premium must be greater than zero when issuing a policy.';
      END IF;
      IF auth.uid() IS NOT NULL THEN
        NEW.policy_issued_at := now();
        NEW.issued_by_agent_id := OLD.assigned_agent_id;
      ELSE
        NEW.policy_issued_at := COALESCE(NEW.policy_issued_at, now());
        NEW.issued_by_agent_id := COALESCE(NEW.issued_by_agent_id, OLD.assigned_agent_id);
      END IF;
      NEW.closed_at := now();
    ELSIF v_new_cat = 'lost' THEN
      -- Moving from won -> lost clears issued credit so dynamic target actuals drop immediately
      NEW.actual_annual_premium := NULL;
      NEW.policy_issued_at := NULL;
      NEW.issued_by_agent_id := NULL;
      NEW.closed_at := now();
    ELSE
      -- Moving back to open clears issued credit
      NEW.actual_annual_premium := NULL;
      NEW.policy_issued_at := NULL;
      NEW.issued_by_agent_id := NULL;
      NEW.closed_at := NULL;
    END IF;
  ELSIF v_new_cat <> 'won' THEN
    NEW.actual_annual_premium := NULL;
  ELSIF v_new_cat = 'won' THEN
    IF NEW.actual_annual_premium IS NULL OR NEW.actual_annual_premium <= 0 THEN
      RAISE EXCEPTION 'Actual annual premium must remain greater than zero for won policies.';
    END IF;
    -- Preserve original closing agent & issue timestamp even after reassignment
    NEW.issued_by_agent_id := OLD.issued_by_agent_id;
    NEW.policy_issued_at := OLD.policy_issued_at;
  END IF;

  -- Note: Reassignment (changing assigned_agent_id without stage change) intentionally DOES NOT reset last_activity_at!
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_enforce_lead_stage_rules
  BEFORE INSERT OR UPDATE ON leads
  FOR EACH ROW EXECUTE FUNCTION enforce_lead_stage_rules();

CREATE TRIGGER trg_leads_updated_at
  BEFORE UPDATE ON leads
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 6. Immutable Lead Stage History (written by trigger only — Design rule #7)
CREATE TABLE lead_stage_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  from_stage_id uuid NULL REFERENCES lead_stages(id) ON DELETE RESTRICT,
  to_stage_id uuid NOT NULL REFERENCES lead_stages(id) ON DELETE RESTRICT,
  changed_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '',
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_stage_history_lead ON lead_stage_history(lead_id, changed_at DESC);

CREATE OR REPLACE FUNCTION log_lead_stage_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := COALESCE(auth.uid(), NEW.created_by, NEW.assigned_agent_id);
  IF TG_OP = 'INSERT' THEN
    INSERT INTO lead_stage_history (lead_id, from_stage_id, to_stage_id, changed_by, reason)
    VALUES (NEW.id, NULL, NEW.current_stage_id, v_actor, 'Lead created');
  ELSIF NEW.current_stage_id IS DISTINCT FROM OLD.current_stage_id THEN
    INSERT INTO lead_stage_history (lead_id, from_stage_id, to_stage_id, changed_by, reason)
    VALUES (NEW.id, OLD.current_stage_id, NEW.current_stage_id, v_actor, 'Stage updated');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_log_lead_stage_history
  AFTER INSERT OR UPDATE OF current_stage_id ON leads
  FOR EACH ROW EXECUTE FUNCTION log_lead_stage_history();

-- Prevent edits or deletes on immutable history
CREATE OR REPLACE FUNCTION forbid_immutable_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'History records are immutable and cannot be modified or deleted.';
END;
$$;

CREATE TRIGGER trg_stage_history_immutable
  BEFORE UPDATE OR DELETE ON lead_stage_history
  FOR EACH ROW EXECUTE FUNCTION forbid_immutable_mutation();

-- Block deleting stages used by any lead or history
CREATE OR REPLACE FUNCTION prevent_used_stage_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM leads WHERE current_stage_id = OLD.id)
     OR EXISTS (SELECT 1 FROM lead_stage_history WHERE from_stage_id = OLD.id OR to_stage_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete a stage currently referenced by leads or stage history. Deactivate it instead.';
  END IF;
  RETURN OLD;
END;
$$;

CREATE TRIGGER trg_prevent_used_stage_delete
  BEFORE DELETE ON lead_stages
  FOR EACH ROW EXECUTE FUNCTION prevent_used_stage_delete();

-- 7. Notes, Visits, Follow-ups
CREATE TABLE lead_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  author_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  content text NOT NULL CHECK (char_length(trim(content)) >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_notes_lead ON lead_notes(lead_id, created_at DESC);

CREATE TABLE lead_visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  agent_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  visited_at timestamptz NOT NULL DEFAULT now(),
  location text NOT NULL DEFAULT '',
  summary text NOT NULL CHECK (char_length(trim(summary)) >= 2),
  outcome text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_visits_agent_date ON lead_visits(agent_id, visited_at DESC);
CREATE INDEX idx_visits_lead ON lead_visits(lead_id, visited_at DESC);

CREATE TABLE lead_followups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  agent_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  scheduled_for date NOT NULL,
  note text NOT NULL DEFAULT '',
  status followup_status NOT NULL DEFAULT 'pending',
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_followups_agent_status ON lead_followups(agent_id, status, scheduled_for);
CREATE INDEX idx_followups_lead ON lead_followups(lead_id);

CREATE TRIGGER trg_followups_updated_at
  BEFORE UPDATE ON lead_followups
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Touch leads.last_activity_at on note, visit, or follow-up update (Design rule #10)
-- When called from the lead-insert initial follow-up trigger (pg_trigger_depth() > 1), preserve the lead's last_activity_at.
CREATE OR REPLACE FUNCTION touch_lead_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (TG_TABLE_NAME = 'lead_followups' AND TG_OP = 'INSERT' AND pg_trigger_depth() > 1) THEN
    UPDATE leads SET last_activity_at = now() WHERE id = NEW.lead_id;
  END IF;
  IF TG_TABLE_NAME = 'lead_followups' THEN
    UPDATE leads
    SET next_followup_date = (
      SELECT MIN(scheduled_for) FROM lead_followups
      WHERE lead_id = NEW.lead_id AND status = 'pending'
    )
    WHERE id = NEW.lead_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_note_touches_lead
  AFTER INSERT ON lead_notes
  FOR EACH ROW EXECUTE FUNCTION touch_lead_activity();

CREATE TRIGGER trg_visit_touches_lead
  AFTER INSERT ON lead_visits
  FOR EACH ROW EXECUTE FUNCTION touch_lead_activity();

CREATE TRIGGER trg_followup_touches_lead
  AFTER INSERT OR UPDATE ON lead_followups
  FOR EACH ROW EXECUTE FUNCTION touch_lead_activity();

-- Mirror sandbox createLead behavior: automatically create initial pending follow-up row when next_followup_date is set on insert
CREATE OR REPLACE FUNCTION create_initial_lead_followup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.next_followup_date IS NOT NULL THEN
    INSERT INTO lead_followups (lead_id, agent_id, scheduled_for, note, status)
    VALUES (NEW.id, NEW.assigned_agent_id, NEW.next_followup_date, 'Initial scheduled follow-up', 'pending');
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_create_initial_lead_followup
  AFTER INSERT ON leads
  FOR EACH ROW EXECUTE FUNCTION create_initial_lead_followup();

-- 8. Meetings
-- Design rule #13: Visible to requesting agent (requested_by), chosen recipient (requested_with), and Master Admin.
CREATE TABLE meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  requested_with uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  scheduled_at timestamptz NOT NULL,
  purpose text NOT NULL CHECK (char_length(trim(purpose)) >= 3),
  status meeting_status NOT NULL DEFAULT 'pending',
  decline_reason text NULL,
  rescheduled_at timestamptz NULL,
  outcome text NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT declined_requires_reason CHECK (
    status <> 'declined' OR (decline_reason IS NOT NULL AND char_length(trim(decline_reason)) >= 3)
  ),
  CONSTRAINT completed_sets_time CHECK (
    status <> 'completed' OR completed_at IS NOT NULL
  )
);

CREATE INDEX idx_meetings_recipient ON meetings(requested_with, status, scheduled_at);
CREATE INDEX idx_meetings_requester ON meetings(requested_by, scheduled_at DESC);
CREATE INDEX idx_meetings_lead ON meetings(lead_id);

CREATE TRIGGER trg_meetings_updated_at
  BEFORE UPDATE ON meetings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 9. Monthly Targets (NO stored actuals! Actuals are computed dynamically.)
CREATE TABLE monthly_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  month_key text NOT NULL CHECK (month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  target_leads integer NOT NULL CHECK (target_leads >= 0),
  target_meetings integer NOT NULL CHECK (target_meetings >= 0),
  target_policies integer NOT NULL CHECK (target_policies >= 0),
  target_premium numeric(12,2) NOT NULL CHECK (target_premium >= 0),
  set_by_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_agent_month UNIQUE (agent_id, month_key)
);

CREATE INDEX idx_targets_month ON monthly_targets(month_key, agent_id);

CREATE TRIGGER trg_targets_updated_at
  BEFORE UPDATE ON monthly_targets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 10. Lead Reassignment History (immutable)
CREATE TABLE lead_reassignment_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  from_agent_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  to_agent_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  from_team_owner_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  to_team_owner_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  reassigned_by uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  reason text NOT NULL DEFAULT '',
  reassigned_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_reassign_lead ON lead_reassignment_history(lead_id, reassigned_at DESC);

CREATE TRIGGER trg_reassign_immutable
  BEFORE UPDATE OR DELETE ON lead_reassignment_history
  FOR EACH ROW EXECUTE FUNCTION forbid_immutable_mutation();

-- 11. Views use SECURITY INVOKER so Postgres RLS is strictly honored
CREATE OR REPLACE VIEW v_stale_leads
WITH (security_invoker = true) AS
SELECT
  l.*,
  s.name AS stage_name,
  s.category AS stage_category,
  floor(EXTRACT(EPOCH FROM (now() - l.last_activity_at)) / 86400)::integer AS days_inactive
FROM leads l
JOIN lead_stages s ON s.id = l.current_stage_id
WHERE s.category = 'open'
  AND l.archived_at IS NULL
  AND l.last_activity_at <= (now() - interval '14 days');
