-- LeadTrack Migration 0002: Strict Row Level Security (RLS) on Every Table
-- Design rules #1, #3, #4, #6, #7, #13 enforced here.

-- 1. Helper functions (STABLE SECURITY DEFINER, non-recursive, always require is_active = true)
CREATE OR REPLACE FUNCTION is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid() AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION current_user_role()
RETURNS user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM profiles
  WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION is_master_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid() AND role = 'master_admin' AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION is_my_team_agent(p_agent_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE id = p_agent_id AND manager_do_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION my_team_owner_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN role = 'agent' THEN manager_do_id
    ELSE id
  END
  FROM profiles
  WHERE id = auth.uid() AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION can_access_lead(p_lead_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM leads l
    WHERE l.id = p_lead_id
      AND is_active_user()
      AND (
        is_master_admin()
        OR (current_user_role() = 'do' AND l.team_owner_id = auth.uid())
        OR (l.assigned_agent_id = auth.uid() AND l.archived_at IS NULL)
      )
  );
$$;

-- 2. Enable RLS on EVERY table
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_followups ENABLE ROW LEVEL SECURITY;
ALTER TABLE meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE monthly_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_reassignment_history ENABLE ROW LEVEL SECURITY;

-- 3. PROFILES policies
-- Rule #3: Deactivated user with an open session gets ZERO rows.
-- Rule #4: Users cannot change their own role, manager_do_id, or is_active.
CREATE POLICY profiles_select ON profiles
  FOR SELECT USING (
    is_active_user() AND (
      is_master_admin()
      OR id = auth.uid()
      OR (current_user_role() = 'do' AND manager_do_id = auth.uid())
      -- Agents may see their own manager DO (for meeting requests)
      OR (current_user_role() = 'agent' AND id = my_team_owner_id())
      -- Agents may see active Master Admin name (for meeting requests)
      OR (current_user_role() = 'agent' AND role = 'master_admin' AND is_active = true)
    )
  );

-- Non-recursive privilege-column guard trigger (Design rule #4)
CREATE OR REPLACE FUNCTION guard_profile_privilege_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role user_role;
BEGIN
  -- Allow server-side service_role / SQL editor (auth.uid() IS NULL)
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_caller_role
  FROM profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_caller_role IS DISTINCT FROM 'master_admin' THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.manager_do_id IS DISTINCT FROM OLD.manager_do_id
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at THEN
      RAISE EXCEPTION 'Only Master Admin can change role, team assignment, or active status.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileges ON profiles;
CREATE TRIGGER trg_guard_profile_privileges
  BEFORE UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION guard_profile_privilege_columns();

-- Self-update allowed only for safe contact columns (no recursion!)
CREATE POLICY profiles_update_self_safe ON profiles
  FOR UPDATE
  USING (is_active_user() AND id = auth.uid())
  WITH CHECK (is_active_user() AND id = auth.uid());

CREATE POLICY profiles_update_master_admin ON profiles
  FOR UPDATE
  USING (is_master_admin())
  WITH CHECK (is_master_admin());

-- Prevent profile deletes (always deactivate instead)
CREATE POLICY profiles_no_delete ON profiles
  FOR DELETE USING (false);

-- 4. Catalog tables (Products, Lead Sources, Lead Stages)
CREATE POLICY products_select ON products
  FOR SELECT USING (is_active_user());
CREATE POLICY products_admin_all ON products
  FOR ALL USING (is_master_admin()) WITH CHECK (is_master_admin());

CREATE POLICY sources_select ON lead_sources
  FOR SELECT USING (is_active_user());
CREATE POLICY sources_admin_all ON lead_sources
  FOR ALL USING (is_master_admin()) WITH CHECK (is_master_admin());

CREATE POLICY stages_select ON lead_stages
  FOR SELECT USING (is_active_user());
CREATE POLICY stages_admin_all ON lead_stages
  FOR ALL USING (is_master_admin()) WITH CHECK (is_master_admin());

-- 5. LEADS policies
-- Agents never see archived leads; Master Admin and own-team DO can view archived leads to restore/audit them.
CREATE POLICY leads_select ON leads
  FOR SELECT USING (
    is_active_user() AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND team_owner_id = auth.uid())
      OR (assigned_agent_id = auth.uid() AND archived_at IS NULL)
    )
  );

-- Enforce that only Master Admin or own-team DO can archive or restore leads (blocks agents at DB level)
CREATE OR REPLACE FUNCTION guard_lead_archive_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role user_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.archived_at IS DISTINCT FROM OLD.archived_at
     OR NEW.archived_by IS DISTINCT FROM OLD.archived_by
     OR NEW.archive_reason IS DISTINCT FROM OLD.archive_reason THEN
    SELECT role INTO v_role FROM profiles WHERE id = auth.uid() AND is_active = true;
    IF v_role = 'master_admin' THEN
      RETURN NEW;
    ELSIF v_role = 'do' AND OLD.team_owner_id = auth.uid() THEN
      RETURN NEW;
    ELSE
      RAISE EXCEPTION 'Only authorized administrators (Master Admin or team DO) can archive or restore leads.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_lead_archive ON leads;
CREATE TRIGGER trg_guard_lead_archive
  BEFORE UPDATE ON leads
  FOR EACH ROW EXECUTE FUNCTION guard_lead_archive_columns();

CREATE POLICY leads_insert ON leads
  FOR INSERT WITH CHECK (
    is_active_user() AND archived_at IS NULL AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND team_owner_id = auth.uid())
      OR (current_user_role() = 'agent' AND assigned_agent_id = auth.uid() AND created_by = auth.uid())
    )
  );

CREATE POLICY leads_update ON leads
  FOR UPDATE
  USING (
    is_active_user() AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND team_owner_id = auth.uid())
      OR (assigned_agent_id = auth.uid() AND archived_at IS NULL)
    )
  )
  WITH CHECK (
    is_active_user() AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND team_owner_id = auth.uid())
      OR (current_user_role() = 'agent' AND assigned_agent_id = auth.uid() AND archived_at IS NULL)
    )
  );

-- Hard deletes are permanently blocked to preserve complete stage & reassignment history.
CREATE POLICY leads_no_delete ON leads
  FOR DELETE USING (false);

-- 6. LEAD STAGE HISTORY (read scoped to lead access, writes ONLY via DB trigger)
CREATE POLICY stage_history_select ON lead_stage_history
  FOR SELECT USING (can_access_lead(lead_id));
CREATE POLICY stage_history_no_direct_write ON lead_stage_history
  FOR INSERT WITH CHECK (false);
CREATE POLICY stage_history_no_update ON lead_stage_history
  FOR UPDATE USING (false);
CREATE POLICY stage_history_no_delete ON lead_stage_history
  FOR DELETE USING (false);

-- 7. NOTES
CREATE POLICY notes_select ON lead_notes
  FOR SELECT USING (can_access_lead(lead_id));
CREATE POLICY notes_insert ON lead_notes
  FOR INSERT WITH CHECK (
    is_active_user() AND author_id = auth.uid() AND can_access_lead(lead_id)
  );

-- 8. VISITS
CREATE POLICY visits_select ON lead_visits
  FOR SELECT USING (can_access_lead(lead_id));
CREATE POLICY visits_insert ON lead_visits
  FOR INSERT WITH CHECK (
    is_active_user() AND agent_id = auth.uid() AND can_access_lead(lead_id)
  );

-- 9. FOLLOW-UPS
CREATE POLICY followups_select ON lead_followups
  FOR SELECT USING (can_access_lead(lead_id));
CREATE POLICY followups_insert ON lead_followups
  FOR INSERT WITH CHECK (
    is_active_user() AND agent_id = auth.uid() AND can_access_lead(lead_id)
  );
CREATE POLICY followups_update ON lead_followups
  FOR UPDATE USING (can_access_lead(lead_id))
  WITH CHECK (can_access_lead(lead_id));

-- Prevent reassigning follow-up ownership or moving a follow-up to a different lead
CREATE OR REPLACE FUNCTION guard_followup_immutable_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.lead_id IS DISTINCT FROM OLD.lead_id OR NEW.agent_id IS DISTINCT FROM OLD.agent_id THEN
    RAISE EXCEPTION 'Follow-up lead_id and agent_id cannot be changed after creation.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_followup_keys ON lead_followups;
CREATE TRIGGER trg_guard_followup_keys
  BEFORE UPDATE ON lead_followups
  FOR EACH ROW EXECUTE FUNCTION guard_followup_immutable_keys();

-- 10. MEETINGS (Design rule #13: requester, chosen recipient, and Master Admin)
CREATE POLICY meetings_select ON meetings
  FOR SELECT USING (
    is_active_user() AND (
      is_master_admin()
      OR requested_by = auth.uid()
      OR requested_with = auth.uid()
    )
  );

CREATE POLICY meetings_insert ON meetings
  FOR INSERT WITH CHECK (
    is_active_user()
    AND requested_by = auth.uid()
    AND can_access_lead(lead_id)
    AND (
      requested_with = my_team_owner_id()
      OR EXISTS (SELECT 1 FROM profiles WHERE id = requested_with AND role = 'master_admin' AND is_active = true)
    )
  );

CREATE POLICY meetings_update ON meetings
  FOR UPDATE
  USING (
    is_active_user() AND (
      is_master_admin()
      OR requested_with = auth.uid()
    )
  )
  WITH CHECK (
    is_active_user() AND (
      is_master_admin()
      OR requested_with = auth.uid()
    )
  );

-- 11. MONTHLY TARGETS
CREATE POLICY targets_select ON monthly_targets
  FOR SELECT USING (
    is_active_user() AND (
      is_master_admin()
      OR agent_id = auth.uid()
      OR (current_user_role() = 'do' AND is_my_team_agent(agent_id))
    )
  );

CREATE POLICY targets_insert ON monthly_targets
  FOR INSERT WITH CHECK (
    is_active_user() AND set_by_id = auth.uid() AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND is_my_team_agent(agent_id))
    )
  );

CREATE POLICY targets_update ON monthly_targets
  FOR UPDATE
  USING (
    is_active_user() AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND is_my_team_agent(agent_id))
    )
  )
  WITH CHECK (
    is_active_user() AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND is_my_team_agent(agent_id))
    )
  );

-- 12. REASSIGNMENT HISTORY (immutable, readable by authorized lead viewer)
CREATE POLICY reassign_select ON lead_reassignment_history
  FOR SELECT USING (can_access_lead(lead_id));
CREATE POLICY reassign_no_direct_write ON lead_reassignment_history
  FOR INSERT WITH CHECK (false);
CREATE POLICY reassign_no_update ON lead_reassignment_history
  FOR UPDATE USING (false);
CREATE POLICY reassign_no_delete ON lead_reassignment_history
  FOR DELETE USING (false);
