export type UserRole = 'master_admin' | 'do' | 'agent';
export type StageCategory = 'open' | 'won' | 'lost';
export type FollowupStatus = 'pending' | 'completed' | 'cancelled';
export type MeetingStatus = 'pending' | 'accepted' | 'rescheduled' | 'declined' | 'completed';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  role: UserRole;
  manager_do_id: string | null;
  is_active: boolean;
  deactivated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  name: string;
  code: string;
  category: string;
  description: string;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface LeadSource {
  id: string;
  name: string;
  description: string;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface LeadStage {
  id: string;
  name: string;
  stage_key: string;
  category: StageCategory;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Lead {
  id: string;
  lead_code: string;
  client_request_id: string | null;
  customer_name: string;
  mobile_number: string;
  area: string;
  occupation: string;
  source_id: string;
  product_id: string;
  expected_annual_premium: number;
  actual_annual_premium: number | null;
  current_stage_id: string;
  assigned_agent_id: string;
  team_owner_id: string;
  created_by: string;
  issued_by_agent_id: string | null;
  policy_issued_at: string | null;
  closed_at: string | null;
  initial_notes: string;
  next_followup_date: string | null;
  last_activity_at: string;
  archived_at: string | null;
  archived_by: string | null;
  archive_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeadStageHistory {
  id: string;
  lead_id: string;
  from_stage_id: string | null;
  to_stage_id: string;
  changed_by: string;
  reason: string;
  changed_at: string;
}

export interface LeadNote {
  id: string;
  lead_id: string;
  author_id: string;
  content: string;
  created_at: string;
}

export interface LeadVisit {
  id: string;
  lead_id: string;
  agent_id: string;
  visited_at: string;
  location: string;
  summary: string;
  outcome: string;
  created_at: string;
}

export interface LeadFollowup {
  id: string;
  lead_id: string;
  agent_id: string;
  scheduled_for: string; // YYYY-MM-DD (IST)
  note: string;
  status: FollowupStatus;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Meeting {
  id: string;
  lead_id: string;
  requested_by: string;
  requested_with: string;
  scheduled_at: string;
  purpose: string;
  status: MeetingStatus;
  decline_reason: string | null;
  rescheduled_at: string | null;
  outcome: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MonthlyTarget {
  id: string;
  agent_id: string;
  month_key: string; // YYYY-MM (IST)
  target_leads: number;
  target_meetings: number;
  target_policies: number;
  target_premium: number;
  set_by_id: string;
  created_at: string;
  updated_at: string;
}

export interface LeadReassignmentHistory {
  id: string;
  lead_id: string;
  from_agent_id: string;
  to_agent_id: string;
  from_team_owner_id: string;
  to_team_owner_id: string;
  reassigned_by: string;
  reason: string;
  reassigned_at: string;
}

export type SecurityEventType =
  | 'auth_sign_in'
  | 'auth_sign_out'
  | 'auth_failed'
  | 'user_created'
  | 'user_deactivated'
  | 'user_reactivated'
  | 'user_team_changed'
  | 'user_role_changed'
  | 'lead_archived'
  | 'lead_restored'
  | 'lead_reassigned'
  | 'meeting_status_changed'
  | 'target_updated'
  | 'stage_updated'
  | 'product_updated'
  | 'source_updated'
  | 'access_denied';

export type SecuritySeverity = 'info' | 'warning' | 'critical';

export type SecurityTargetType =
  | 'user'
  | 'lead'
  | 'meeting'
  | 'target'
  | 'stage'
  | 'product'
  | 'source'
  | 'session';

export interface SecurityAuditLog {
  id: string;
  event_type: SecurityEventType;
  severity: SecuritySeverity;
  actor_id: string | null;
  actor_name: string;
  actor_role: string | null;
  team_owner_id: string | null;
  target_type: SecurityTargetType;
  target_id: string | null;
  summary: string;
  details: Record<string, string | number | boolean | null>;
  created_at: string;
}

