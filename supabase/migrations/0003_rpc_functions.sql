-- LeadTrack Migration 0003: Atomic RPC Functions
-- Privacy-safe duplicate detection, atomic reassignment, idempotent offline sync, and IST target actuals.

-- 1. Privacy-safe team duplicate mobile check (NEVER exposes another agent's private notes or customer premium)
CREATE OR REPLACE FUNCTION check_team_duplicate_lead(
  p_mobile text,
  p_exclude_lead_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_team uuid;
  v_found record;
BEGIN
  IF NOT is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized or inactive user.';
  END IF;

  v_team := my_team_owner_id();

  SELECT
    l.id,
    l.lead_code,
    l.assigned_agent_id,
    p.full_name AS assigned_agent_name,
    s.name AS stage_name,
    l.created_at
  INTO v_found
  FROM leads l
  JOIN profiles p ON p.id = l.assigned_agent_id
  JOIN lead_stages s ON s.id = l.current_stage_id
  WHERE l.team_owner_id = v_team
    AND l.mobile_number = trim(p_mobile)
    AND l.archived_at IS NULL
    AND (p_exclude_lead_id IS NULL OR l.id <> p_exclude_lead_id)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('exists', false);
  END IF;

  -- Only return non-private existence metadata; never notes, occupation, area, or premium.
  RETURN jsonb_build_object(
    'exists', true,
    'lead_code', v_found.lead_code,
    'is_own_lead', (v_found.assigned_agent_id = auth.uid()),
    'assigned_agent_name', v_found.assigned_agent_name,
    'stage_name', v_found.stage_name,
    'created_at', v_found.created_at
  );
END;
$$;

-- 2. Atomic lead reassignment (preserves last_activity_at, created_by, issued_by_agent_id; catches team mobile clashes)
CREATE OR REPLACE FUNCTION reassign_lead(
  p_lead_id uuid,
  p_new_agent_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role user_role;
  v_lead record;
  v_new_agent record;
  v_new_team uuid;
  v_clash record;
BEGIN
  IF NOT is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized or inactive user.';
  END IF;

  v_role := current_user_role();
  IF v_role NOT IN ('master_admin', 'do') THEN
    RAISE EXCEPTION 'Only Master Admin or DO can reassign leads.';
  END IF;

  SELECT * INTO v_lead FROM leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found.';
  END IF;

  IF v_lead.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot reassign an archived lead. Restore it first.';
  END IF;

  SELECT * INTO v_new_agent FROM profiles WHERE id = p_new_agent_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target agent does not exist or is inactive.';
  END IF;

  v_new_team := CASE WHEN v_new_agent.role = 'agent' THEN v_new_agent.manager_do_id ELSE v_new_agent.id END;

  -- DO can only reassign within their own team
  IF v_role = 'do' AND (v_lead.team_owner_id <> auth.uid() OR v_new_team <> auth.uid()) THEN
    RAISE EXCEPTION 'DO can only reassign leads within their own team.';
  END IF;

  -- Check mobile clash when moving across DO teams (active leads only)
  IF v_new_team <> v_lead.team_owner_id THEN
    SELECT lead_code INTO v_clash
    FROM leads
    WHERE team_owner_id = v_new_team
      AND mobile_number = v_lead.mobile_number
      AND archived_at IS NULL
      AND id <> v_lead.id
    LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'Cannot move lead: mobile number already exists in target DO team (%).', v_clash.lead_code;
    END IF;
  END IF;

  UPDATE leads
  SET assigned_agent_id = v_new_agent.id,
      team_owner_id = v_new_team
  WHERE id = v_lead.id;
  -- Note: last_activity_at, created_by, and issued_by_agent_id are deliberately preserved.

  INSERT INTO lead_reassignment_history (
    lead_id, from_agent_id, to_agent_id, from_team_owner_id, to_team_owner_id, reassigned_by, reason
  ) VALUES (
    v_lead.id, v_lead.assigned_agent_id, v_new_agent.id, v_lead.team_owner_id, v_new_team, auth.uid(), trim(p_reason)
  );

  RETURN jsonb_build_object('success', true, 'lead_id', v_lead.id, 'new_agent_id', v_new_agent.id);
END;
$$;

-- 3. Idempotent offline lead sync (client_request_id ensures each offline lead syncs exactly once)
DROP FUNCTION IF EXISTS sync_offline_lead(uuid, text, text, text, text, uuid, uuid, numeric, uuid, text, date);
CREATE OR REPLACE FUNCTION sync_offline_lead(
  p_client_request_id uuid,
  p_customer_name text,
  p_mobile_number text,
  p_area text,
  p_occupation text,
  p_source_id uuid,
  p_product_id uuid,
  p_expected_annual_premium numeric,
  p_current_stage_id uuid,
  p_initial_notes text,
  p_next_followup_date date,
  p_actual_annual_premium numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing record;
  v_dup jsonb;
  v_inserted_id uuid;
  v_team uuid;
BEGIN
  IF NOT is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized or inactive user.';
  END IF;

  -- Already synced? Return success idempotently.
  SELECT id, lead_code INTO v_existing
  FROM leads
  WHERE client_request_id = p_client_request_id;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'already_synced', 'lead_id', v_existing.id, 'lead_code', v_existing.lead_code);
  END IF;

  -- Team duplicate check (surface conflict instead of silently dropping)
  v_dup := check_team_duplicate_lead(p_mobile_number, NULL);
  IF (v_dup->>'exists')::boolean = true THEN
    RETURN jsonb_build_object('status', 'conflict', 'duplicate', v_dup);
  END IF;

  v_team := my_team_owner_id();

  INSERT INTO leads (
    client_request_id, customer_name, mobile_number, area, occupation,
    source_id, product_id, expected_annual_premium, actual_annual_premium, current_stage_id,
    assigned_agent_id, team_owner_id, created_by, initial_notes, next_followup_date
  ) VALUES (
    p_client_request_id, trim(p_customer_name), trim(p_mobile_number), trim(p_area), trim(p_occupation),
    p_source_id, p_product_id, p_expected_annual_premium, p_actual_annual_premium, p_current_stage_id,
    auth.uid(), v_team, auth.uid(), COALESCE(p_initial_notes, ''), p_next_followup_date
  )
  RETURNING id INTO v_inserted_id;

  RETURN jsonb_build_object('status', 'synced', 'lead_id', v_inserted_id);
END;
$$;

-- 4. Dynamic Monthly Target Actuals using Asia/Kolkata (IST) month boundaries (Design rules #8 & #9)
CREATE OR REPLACE FUNCTION get_target_actuals_ist(
  p_month_key text,
  p_agent_id uuid DEFAULT NULL
)
RETURNS TABLE (
  agent_id uuid,
  leads_added bigint,
  meetings_held bigint,
  policies_issued bigint,
  actual_premium numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_start timestamptz;
  v_end timestamptz;
BEGIN
  IF NOT is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized or inactive user.';
  END IF;

  -- Strict IST (UTC+05:30) month boundaries
  v_start := ((p_month_key || '-01 00:00:00')::timestamp AT TIME ZONE 'Asia/Kolkata');
  v_end := (((p_month_key || '-01 00:00:00')::timestamp + interval '1 month') AT TIME ZONE 'Asia/Kolkata');

  RETURN QUERY
  SELECT
    p.id AS agent_id,
    -- Leads credited to original creator (reassignment does not move credit; archived excluded)
    (SELECT count(*) FROM leads l
      WHERE l.created_by = p.id
        AND l.archived_at IS NULL
        AND l.created_at >= v_start AND l.created_at < v_end),
    -- Meetings held = logged visits + completed DO/Admin meetings (archived leads excluded)
    (SELECT count(*) FROM lead_visits v
      JOIN leads al ON al.id = v.lead_id
      WHERE v.agent_id = p.id
        AND al.archived_at IS NULL
        AND v.visited_at >= v_start AND v.visited_at < v_end)
    + (SELECT count(*) FROM meetings m
      JOIN leads al ON al.id = m.lead_id
      WHERE m.requested_by = p.id
        AND m.status = 'completed'
        AND al.archived_at IS NULL
        AND m.completed_at >= v_start AND m.completed_at < v_end),
    -- Policies issued = currently Won non-archived leads credited to closing agent
    (SELECT count(*) FROM leads l
      JOIN lead_stages s ON s.id = l.current_stage_id
      WHERE l.issued_by_agent_id = p.id
        AND l.archived_at IS NULL
        AND s.category = 'won'
        AND l.policy_issued_at >= v_start AND l.policy_issued_at < v_end),
    -- Actual annual premium ONLY (never expected premium; archived excluded)
    COALESCE((SELECT sum(l.actual_annual_premium) FROM leads l
      JOIN lead_stages s ON s.id = l.current_stage_id
      WHERE l.issued_by_agent_id = p.id
        AND l.archived_at IS NULL
        AND s.category = 'won'
        AND l.policy_issued_at >= v_start AND l.policy_issued_at < v_end), 0)
  FROM profiles p
  WHERE p.role = 'agent'
    AND (p_agent_id IS NULL OR p.id = p_agent_id)
    AND (
      is_master_admin()
      OR (current_user_role() = 'do' AND p.manager_do_id = auth.uid())
      OR p.id = auth.uid()
    );
END;
$$;

-- 5. Soft Archive a lead (preserves complete history; Master Admin or own-team DO only)
CREATE OR REPLACE FUNCTION archive_lead(
  p_lead_id uuid,
  p_reason text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role user_role;
  v_lead record;
BEGIN
  IF NOT is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized or inactive user.';
  END IF;

  v_role := current_user_role();
  IF v_role NOT IN ('master_admin', 'do') THEN
    RAISE EXCEPTION 'Only authorized administrators (Master Admin or DO) can archive leads.';
  END IF;

  SELECT * INTO v_lead FROM leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found.';
  END IF;

  IF v_role = 'do' AND v_lead.team_owner_id <> auth.uid() THEN
    RAISE EXCEPTION 'DO can only archive leads within their own team.';
  END IF;

  IF v_lead.archived_at IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'already_archived', 'lead_id', v_lead.id);
  END IF;

  UPDATE leads
  SET archived_at = now(),
      archived_by = auth.uid(),
      archive_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Archived by administrator')
  WHERE id = v_lead.id;

  RETURN jsonb_build_object('status', 'archived', 'lead_id', v_lead.id);
END;
$$;

-- 6. Restore a soft-archived lead (checks active team duplicate mobile before restoring)
CREATE OR REPLACE FUNCTION restore_lead(p_lead_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role user_role;
  v_lead record;
  v_clash record;
BEGIN
  IF NOT is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized or inactive user.';
  END IF;

  v_role := current_user_role();
  IF v_role NOT IN ('master_admin', 'do') THEN
    RAISE EXCEPTION 'Only authorized administrators (Master Admin or DO) can restore leads.';
  END IF;

  SELECT * INTO v_lead FROM leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found.';
  END IF;

  IF v_role = 'do' AND v_lead.team_owner_id <> auth.uid() THEN
    RAISE EXCEPTION 'DO can only restore leads within their own team.';
  END IF;

  IF v_lead.archived_at IS NULL THEN
    RETURN jsonb_build_object('status', 'already_active', 'lead_id', v_lead.id);
  END IF;

  SELECT lead_code INTO v_clash
  FROM leads
  WHERE team_owner_id = v_lead.team_owner_id
    AND mobile_number = v_lead.mobile_number
    AND archived_at IS NULL
    AND id <> v_lead.id
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Cannot restore lead: an active lead (%) with the same mobile number already exists in this team.', v_clash.lead_code;
  END IF;

  UPDATE leads
  SET archived_at = NULL,
      archived_by = NULL,
      archive_reason = NULL
  WHERE id = v_lead.id;

  RETURN jsonb_build_object('status', 'restored', 'lead_id', v_lead.id);
END;
$$;

-- Restrict RPC execution strictly to authenticated users (never anon/public)
REVOKE ALL ON FUNCTION check_team_duplicate_lead(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION reassign_lead(uuid, uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION sync_offline_lead(uuid, text, text, text, text, uuid, uuid, numeric, uuid, text, date, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION get_target_actuals_ist(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION archive_lead(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION restore_lead(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION check_team_duplicate_lead(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION reassign_lead(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION sync_offline_lead(uuid, text, text, text, text, uuid, uuid, numeric, uuid, text, date, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION get_target_actuals_ist(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION archive_lead(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION restore_lead(uuid) TO authenticated;
