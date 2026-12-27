-- LeadTrack Migration 0004: Append-Only Security Activity Log & Automatic Audit Triggers
-- Enforces read-only access for Master Admin (all) and DO (own team), zero access for agents/deactivated users,
-- and strictly blocks client INSERT, UPDATE, and DELETE operations.

CREATE TABLE IF NOT EXISTS public.security_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL CHECK (
    event_type IN (
      'auth_sign_in',
      'auth_sign_out',
      'auth_failed',
      'user_created',
      'user_deactivated',
      'user_reactivated',
      'user_team_changed',
      'user_role_changed',
      'lead_archived',
      'lead_restored',
      'lead_reassigned',
      'meeting_status_changed',
      'target_updated',
      'stage_updated',
      'product_updated',
      'source_updated',
      'access_denied'
    )
  ),
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name text NOT NULL DEFAULT 'System',
  actor_role text,
  team_owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  target_type text NOT NULL CHECK (
    target_type IN ('user', 'lead', 'meeting', 'target', 'stage', 'product', 'source', 'session')
  ),
  target_id text,
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_security_audit_created_at
  ON public.security_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_audit_event_type
  ON public.security_audit_log (event_type);
CREATE INDEX IF NOT EXISTS idx_security_audit_severity
  ON public.security_audit_log (severity);
CREATE INDEX IF NOT EXISTS idx_security_audit_team_created
  ON public.security_audit_log (team_owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_security_audit_actor_created
  ON public.security_audit_log (actor_id, created_at DESC);

-- Enable strict Row Level Security
ALTER TABLE public.security_audit_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS security_audit_select ON public.security_audit_log;
CREATE POLICY security_audit_select ON public.security_audit_log
  FOR SELECT USING (
    is_active_user() AND (
      is_master_admin()
      OR (
        current_user_role() = 'do'
        AND (team_owner_id = auth.uid() OR actor_id = auth.uid())
      )
    )
  );

-- Direct client writes, updates, and deletes are permanently denied
DROP POLICY IF EXISTS security_audit_no_insert ON public.security_audit_log;
CREATE POLICY security_audit_no_insert ON public.security_audit_log
  FOR INSERT WITH CHECK (false);

DROP POLICY IF EXISTS security_audit_no_update ON public.security_audit_log;
CREATE POLICY security_audit_no_update ON public.security_audit_log
  FOR UPDATE USING (false);

DROP POLICY IF EXISTS security_audit_no_delete ON public.security_audit_log;
CREATE POLICY security_audit_no_delete ON public.security_audit_log
  FOR DELETE USING (false);

-- Immutability trigger (defense in depth even against privileged direct UPDATE/DELETE)
CREATE OR REPLACE FUNCTION public.prevent_security_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Security audit log entries are immutable and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_security_audit_immutable ON public.security_audit_log;
CREATE TRIGGER trg_security_audit_immutable
  BEFORE UPDATE OR DELETE ON public.security_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.prevent_security_audit_mutation();

-- Internal-only helper (revoked from PUBLIC, anon, authenticated so browsers cannot forge entries)
CREATE OR REPLACE FUNCTION public.record_security_event(
  p_event_type text,
  p_severity text,
  p_target_type text,
  p_target_id text,
  p_team_owner_id uuid,
  p_summary text,
  p_details jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_actor_name text := 'System';
  v_actor_role text := 'system';
BEGIN
  IF v_actor_id IS NOT NULL THEN
    SELECT full_name, role::text
      INTO v_actor_name, v_actor_role
      FROM public.profiles
     WHERE id = v_actor_id;
    v_actor_name := COALESCE(v_actor_name, 'Authenticated User');
    v_actor_role := COALESCE(v_actor_role, 'unknown');
  END IF;

  INSERT INTO public.security_audit_log (
    event_type,
    severity,
    actor_id,
    actor_name,
    actor_role,
    team_owner_id,
    target_type,
    target_id,
    summary,
    details
  )
  VALUES (
    p_event_type,
    CASE WHEN p_severity IN ('info', 'warning', 'critical') THEN p_severity ELSE 'info' END,
    v_actor_id,
    v_actor_name,
    v_actor_role,
    p_team_owner_id,
    p_target_type,
    p_target_id,
    p_summary,
    COALESCE(p_details, '{}'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_security_event(text, text, text, text, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

-- 1. Profile lifecycle & privilege changes (never logs passwords or tokens)
CREATE OR REPLACE FUNCTION public.audit_profile_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_team_owner uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_team_owner := CASE WHEN NEW.role = 'agent' THEN NEW.manager_do_id ELSE NEW.id END;
    PERFORM public.record_security_event(
      'user_created',
      'info',
      'user',
      NEW.id::text,
      v_team_owner,
      format('Created %s account for %s', NEW.role, NEW.full_name),
      jsonb_build_object('role', NEW.role, 'is_active', NEW.is_active)
    );
    RETURN NEW;
  END IF;

  v_team_owner := CASE WHEN NEW.role = 'agent' THEN NEW.manager_do_id ELSE NEW.id END;

  IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    PERFORM public.record_security_event(
      CASE WHEN NEW.is_active THEN 'user_reactivated' ELSE 'user_deactivated' END,
      CASE WHEN NEW.is_active THEN 'info' ELSE 'warning' END,
      'user',
      NEW.id::text,
      v_team_owner,
      format('%s account for %s', CASE WHEN NEW.is_active THEN 'Reactivated' ELSE 'Deactivated' END, NEW.full_name),
      jsonb_build_object('role', NEW.role)
    );
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    PERFORM public.record_security_event(
      'user_role_changed',
      'critical',
      'user',
      NEW.id::text,
      v_team_owner,
      format('Changed role for %s from %s to %s', NEW.full_name, OLD.role, NEW.role),
      jsonb_build_object('from_role', OLD.role, 'to_role', NEW.role)
    );
  END IF;

  IF NEW.manager_do_id IS DISTINCT FROM OLD.manager_do_id THEN
    PERFORM public.record_security_event(
      'user_team_changed',
      'warning',
      'user',
      NEW.id::text,
      COALESCE(NEW.manager_do_id, OLD.manager_do_id),
      format('Reassigned team manager for %s', NEW.full_name),
      jsonb_build_object('from_manager_id', OLD.manager_do_id, 'to_manager_id', NEW.manager_do_id)
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_profiles ON public.profiles;
CREATE TRIGGER trg_audit_profiles
  AFTER INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_profile_changes();

-- 2. Lead archive, restore, and reassignment events (uses lead_code, never customer mobile/notes)
CREATE OR REPLACE FUNCTION public.audit_lead_security_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
    PERFORM public.record_security_event(
      'lead_archived',
      'warning',
      'lead',
      NEW.id::text,
      NEW.team_owner_id,
      format('Soft-archived lead %s', NEW.lead_code),
      jsonb_build_object('lead_code', NEW.lead_code, 'reason', COALESCE(NEW.archive_reason, 'Not specified'))
    );
  ELSIF OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL THEN
    PERFORM public.record_security_event(
      'lead_restored',
      'info',
      'lead',
      NEW.id::text,
      NEW.team_owner_id,
      format('Restored archived lead %s', NEW.lead_code),
      jsonb_build_object('lead_code', NEW.lead_code)
    );
  END IF;

  IF NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id
     OR NEW.team_owner_id IS DISTINCT FROM OLD.team_owner_id THEN
    PERFORM public.record_security_event(
      'lead_reassigned',
      'info',
      'lead',
      NEW.id::text,
      NEW.team_owner_id,
      format('Reassigned lead %s', NEW.lead_code),
      jsonb_build_object(
        'lead_code', NEW.lead_code,
        'from_agent_id', OLD.assigned_agent_id,
        'to_agent_id', NEW.assigned_agent_id,
        'cross_team', (NEW.team_owner_id IS DISTINCT FROM OLD.team_owner_id)
      )
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_leads_security ON public.leads;
CREATE TRIGGER trg_audit_leads_security
  AFTER UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.audit_lead_security_changes();

-- 3. Meeting status updates
CREATE OR REPLACE FUNCTION public.audit_meeting_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_team_owner uuid;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT team_owner_id INTO v_team_owner FROM public.leads WHERE id = NEW.lead_id;
    PERFORM public.record_security_event(
      'meeting_status_changed',
      'info',
      'meeting',
      NEW.id::text,
      v_team_owner,
      format('Meeting status updated: %s to %s', OLD.status, NEW.status),
      jsonb_build_object('from_status', OLD.status, 'to_status', NEW.status)
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_meetings ON public.meetings;
CREATE TRIGGER trg_audit_meetings
  AFTER UPDATE ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.audit_meeting_changes();

-- 4. Monthly target updates
CREATE OR REPLACE FUNCTION public.audit_target_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_team_owner uuid;
BEGIN
  SELECT CASE WHEN role = 'agent' THEN manager_do_id ELSE id END
    INTO v_team_owner
    FROM public.profiles
   WHERE id = NEW.agent_id;

  PERFORM public.record_security_event(
    'target_updated',
    'info',
    'target',
    NEW.id::text,
    v_team_owner,
    format('Updated monthly target for %s', NEW.month_key),
    jsonb_build_object(
      'month_key', NEW.month_key,
      'target_policies', NEW.target_policies,
      'target_premium', NEW.target_premium
    )
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_targets ON public.monthly_targets;
CREATE TRIGGER trg_audit_targets
  AFTER INSERT OR UPDATE ON public.monthly_targets
  FOR EACH ROW EXECUTE FUNCTION public.audit_target_changes();

-- 5. Catalog governance (stages, products, lead sources)
CREATE OR REPLACE FUNCTION public.audit_catalog_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_type text;
  v_target_type text;
  v_name text;
  v_id text;
  v_action text;
BEGIN
  IF TG_TABLE_NAME = 'lead_stages' THEN
    v_event_type := 'stage_updated';
    v_target_type := 'stage';
  ELSIF TG_TABLE_NAME = 'products' THEN
    v_event_type := 'product_updated';
    v_target_type := 'product';
  ELSE
    v_event_type := 'source_updated';
    v_target_type := 'source';
  END IF;

  v_action := lower(TG_OP);
  IF TG_OP = 'DELETE' THEN
    v_name := OLD.name;
    v_id := OLD.id::text;
  ELSE
    v_name := NEW.name;
    v_id := NEW.id::text;
  END IF;

  PERFORM public.record_security_event(
    v_event_type,
    CASE WHEN TG_OP = 'DELETE' THEN 'warning' ELSE 'info' END,
    v_target_type,
    v_id,
    NULL,
    format('%s %s: %s', initcap(v_action), v_target_type, v_name),
    jsonb_build_object('operation', v_action, 'name', v_name)
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_stages ON public.lead_stages;
CREATE TRIGGER trg_audit_stages
  AFTER INSERT OR UPDATE OR DELETE ON public.lead_stages
  FOR EACH ROW EXECUTE FUNCTION public.audit_catalog_changes();

DROP TRIGGER IF EXISTS trg_audit_products ON public.products;
CREATE TRIGGER trg_audit_products
  AFTER INSERT OR UPDATE OR DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.audit_catalog_changes();

DROP TRIGGER IF EXISTS trg_audit_sources ON public.lead_sources;
CREATE TRIGGER trg_audit_sources
  AFTER INSERT OR UPDATE OR DELETE ON public.lead_sources
  FOR EACH ROW EXECUTE FUNCTION public.audit_catalog_changes();
