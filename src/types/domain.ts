import type { Lead, LeadStage, LeadFollowup, LeadNote, LeadVisit, Meeting, Profile, StageCategory } from './database';

export type PriorityTier = 'high' | 'medium' | 'low';

export interface PriorityResult {
  tier: PriorityTier;
  score: number;
  reason: string;
}

export interface DuplicateCheckResult {
  exists: boolean;
  lead_code?: string;
  is_own_lead?: boolean;
  assigned_agent_name?: string;
  stage_name?: string;
  created_at?: string;
}

export interface TargetActuals {
  agent_id: string;
  leads_added: number;
  meetings_held: number;
  policies_issued: number;
  actual_premium: number;
}

export interface TargetPaceMetric {
  label: string;
  actual: number;
  target: number;
  expectedByToday: number;
  achievementPct: number;
  neededPerRemainingDay: number;
  status: 'ahead' | 'on_pace' | 'behind' | 'complete' | 'no_target';
  monthState?: 'current' | 'past' | 'future';
  shortfall?: number;
}

export interface LeadFilters {
  search: string;
  dateFrom: string;
  dateTo: string;
  doId: string;
  agentId: string;
  stageId: string;
  stageCategory: '' | StageCategory;
  productId: string;
  sourceId: string;
  area: string;
  onlyStale: boolean;
  onlyFollowupToday: boolean;
  onlyOverdueFollowup: boolean;
  onlyMonthIssued: string; // YYYY-MM or ''
  showArchived: boolean;
}

export interface EnrichedLead extends Lead {
  stageName: string;
  stageCategory: StageCategory;
  productName: string;
  sourceName: string;
  agentName: string;
  teamOwnerName: string;
  daysInactive: number;
  isStale: boolean;
  priority: PriorityResult;
}

export interface ActivityTimelineItem {
  id: string;
  kind: 'created' | 'stage' | 'note' | 'visit' | 'followup' | 'meeting' | 'reassignment' | 'archived';
  title: string;
  detail: string;
  actorName: string;
  timestamp: string;
}

export interface TodayActionItem {
  id: string;
  leadId: string;
  customerName: string;
  mobileNumber: string;
  area: string;
  stageName: string;
  category: 'overdue_followup' | 'today_followup' | 'meeting' | 'approaching_stale' | 'stale';
  urgencyRank: number;
  title: string;
  reason: string;
  dueLabel: string;
}

export interface PerformanceInsight {
  id: string;
  title: string;
  metric: string;
  detail: string;
  tone: 'emerald' | 'amber' | 'navy' | 'red';
}

export interface OfflineLeadPayload {
  customer_name: string;
  mobile_number: string;
  area: string;
  occupation: string;
  source_id: string;
  product_id: string;
  expected_annual_premium: number;
  actual_annual_premium?: number | null;
  current_stage_id: string;
  initial_notes: string;
  next_followup_date: string | null;
}

export interface OfflineOutboxItem {
  client_request_id: string;
  owner_user_id: string;
  payload: OfflineLeadPayload;
  created_at: string;
  sync_status: 'pending' | 'syncing' | 'conflict' | 'error';
  conflict_info?: DuplicateCheckResult;
  error_message?: string;
}

export interface AppSnapshot {
  profiles: Profile[];
  products: import('./database').Product[];
  sources: import('./database').LeadSource[];
  stages: LeadStage[];
  leads: Lead[];
  stageHistory: import('./database').LeadStageHistory[];
  notes: LeadNote[];
  visits: LeadVisit[];
  followups: LeadFollowup[];
  meetings: Meeting[];
  targets: import('./database').MonthlyTarget[];
  reassignments: import('./database').LeadReassignmentHistory[];
  securityLogs: import('./database').SecurityAuditLog[];
}
