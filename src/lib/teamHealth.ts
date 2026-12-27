import type { Profile } from '../types/database';
import type { AppSnapshot, TargetActuals } from '../types/domain';
import { computeTargetActualsIST } from '../services/dataClient';
import { buildPaceMetric } from './insights';
import { daysSinceTimestamp, diffDaysIST, getTodayIST, safePct } from './ist';
import { STALE_THRESHOLD_DAYS } from './priority';

export type HealthStatus = 'healthy' | 'watch' | 'at_risk';

export interface AgentHealthRow {
  agent: Profile;
  managerId: string | null;
  managerName: string;
  openLeads: number;
  staleLeads: number;
  approachingStaleLeads: number;
  staleRatioPct: number;
  overdueFollowups: number;
  dueTodayFollowups: number;
  pendingMeetings: number;
  wonThisMonth: number;
  targetPolicies: number;
  actualPremium: number;
  targetPremium: number;
  premiumPaceStatus: 'ahead' | 'on_pace' | 'behind' | 'complete' | 'no_target';
  policiesPaceStatus: 'ahead' | 'on_pace' | 'behind' | 'complete' | 'no_target';
  lastActivityAt: string | null;
  healthScore: number;
  status: HealthStatus;
  reasons: string[];
}

export interface TeamHealthSummary {
  managerId: string;
  managerName: string;
  managerRole: Profile['role'];
  activeAgents: number;
  openLeads: number;
  staleLeads: number;
  overdueFollowups: number;
  pendingMeetings: number;
  policiesIssued: number;
  targetPolicies: number;
  actualPremium: number;
  targetPremium: number;
  avgHealthScore: number;
  atRiskAgents: number;
  status: HealthStatus;
}

export interface TeamHealthOverview {
  totalAgents: number;
  healthyCount: number;
  watchCount: number;
  atRiskCount: number;
  totalOpenLeads: number;
  totalStaleLeads: number;
  totalApproachingStale: number;
  totalOverdueFollowups: number;
  totalPendingMeetings: number;
  averageScore: number;
}

export interface TeamHealthReport {
  agents: AgentHealthRow[];
  teams: TeamHealthSummary[];
  overview: TeamHealthOverview;
  actualsMap: Map<string, TargetActuals>;
}

function classifyScore(score: number): HealthStatus {
  if (score >= 75) return 'healthy';
  if (score >= 50) return 'watch';
  return 'at_risk';
}

export function getHealthStatusLabel(status: HealthStatus): string {
  if (status === 'healthy') return 'Healthy';
  if (status === 'watch') return 'Watch';
  return 'At Risk';
}

/**
 * Computes transparent, rule-based Team & Agent Health metrics from live CRM records.
 * Strictly ignores soft-archived leads and their linked activity.
 */
export function computeTeamHealth(
  snapshot: AppSnapshot,
  selectedMonth: string,
  options?: {
    doFilterId?: string;
    now?: Date;
  }
): TeamHealthReport {
  const now = options?.now ?? new Date();
  const todayIST = getTodayIST(now);
  const doFilterId = options?.doFilterId ?? '';

  const activeLeads = snapshot.leads.filter((l) => !l.archived_at);
  const activeLeadIds = new Set(activeLeads.map((l) => l.id));
  const stageMap = new Map(snapshot.stages.map((s) => [s.id, s]));
  const profileMap = new Map(snapshot.profiles.map((p) => [p.id, p]));
  const actualsMap = computeTargetActualsIST(snapshot, selectedMonth);

  const visibleAgents = snapshot.profiles.filter((p) => {
    if (p.role !== 'agent' || !p.is_active) return false;
    if (doFilterId && p.manager_do_id !== doFilterId) return false;
    return true;
  });

  const agentRows: AgentHealthRow[] = visibleAgents.map((agent) => {
    const manager = agent.manager_do_id ? profileMap.get(agent.manager_do_id) : undefined;
    const managerName = manager?.full_name ?? 'Direct / Unassigned';
    const agentLeads = activeLeads.filter((l) => l.assigned_agent_id === agent.id);
    const openLeadRows = agentLeads.filter((l) => stageMap.get(l.current_stage_id)?.category === 'open');

    let staleLeads = 0;
    let approachingStaleLeads = 0;
    let overdueFollowups = 0;
    let dueTodayFollowups = 0;

    for (const lead of openLeadRows) {
      const inactiveDays = daysSinceTimestamp(lead.last_activity_at, now);
      if (inactiveDays >= STALE_THRESHOLD_DAYS) {
        staleLeads += 1;
      } else if (inactiveDays >= 11) {
        approachingStaleLeads += 1;
      }

      if (lead.next_followup_date) {
        const overdue = diffDaysIST(lead.next_followup_date, todayIST);
        if (overdue > 0) overdueFollowups += 1;
        else if (overdue === 0) dueTodayFollowups += 1;
      }
    }

    const pendingMeetings = snapshot.meetings.filter(
      (m) =>
        activeLeadIds.has(m.lead_id) &&
        m.requested_by === agent.id &&
        m.status === 'pending'
    ).length;

    const actuals = actualsMap.get(agent.id) ?? {
      agent_id: agent.id,
      leads_added: 0,
      meetings_held: 0,
      policies_issued: 0,
      actual_premium: 0,
    };
    const target = snapshot.targets.find((t) => t.agent_id === agent.id && t.month_key === selectedMonth);
    const premiumPace = buildPaceMetric('Actual Premium', actuals.actual_premium, target?.target_premium ?? 0, selectedMonth, now);
    const policiesPace = buildPaceMetric('Policies Issued', actuals.policies_issued, target?.target_policies ?? 0, selectedMonth, now);

    // Latest recorded timestamp across active leads, visits, notes, and follow-ups
    const timestamps: string[] = [];
    for (const l of agentLeads) timestamps.push(l.last_activity_at);
    for (const v of snapshot.visits) {
      if (activeLeadIds.has(v.lead_id) && v.agent_id === agent.id) timestamps.push(v.visited_at);
    }
    for (const n of snapshot.notes) {
      if (activeLeadIds.has(n.lead_id) && n.author_id === agent.id) timestamps.push(n.created_at);
    }
    for (const f of snapshot.followups) {
      if (activeLeadIds.has(f.lead_id) && f.agent_id === agent.id) timestamps.push(f.updated_at);
    }
    const validTimestamps = timestamps.filter((t) => !Number.isNaN(new Date(t).getTime())).sort((a, b) => b.localeCompare(a));
    const lastActivityAt = validTimestamps[0] ?? null;

    // Rule-based health score (0-100, transparent deductions)
    let score = 100;
    const reasons: string[] = [];

    if (overdueFollowups > 0) {
      const penalty = Math.min(36, overdueFollowups * 12);
      score -= penalty;
      reasons.push(`${overdueFollowups} overdue follow-up${overdueFollowups === 1 ? '' : 's'} (-${penalty})`);
    }
    if (staleLeads > 0) {
      const penalty = Math.min(45, staleLeads * 15);
      score -= penalty;
      reasons.push(`${staleLeads} stale open lead${staleLeads === 1 ? '' : 's'} (-${penalty})`);
    }
    if (approachingStaleLeads > 0) {
      const penalty = Math.min(15, approachingStaleLeads * 5);
      score -= penalty;
      reasons.push(`${approachingStaleLeads} approaching stale (-${penalty})`);
    }
    if (premiumPace.status === 'behind') {
      score -= 15;
      reasons.push(
        premiumPace.monthState === 'past'
          ? 'Missed final premium target (-15)'
          : 'Behind IST premium pace (-15)'
      );
    } else if (policiesPace.status === 'behind') {
      score -= 10;
      reasons.push(
        policiesPace.monthState === 'past'
          ? 'Missed final policy target (-10)'
          : 'Behind IST policy pace (-10)'
      );
    }

    const totalMonthActivity = actuals.leads_added + actuals.meetings_held + actuals.policies_issued;
    if (openLeadRows.length === 0 && totalMonthActivity === 0) {
      score -= 10;
      reasons.push('No active leads or activity this month (-10)');
    }

    const healthScore = Math.max(0, Math.min(100, Math.round(score)));
    const status = classifyScore(healthScore);
    if (reasons.length === 0) {
      reasons.push('No overdue calls, no stale leads, and on pace for the month.');
    }

    return {
      agent,
      managerId: agent.manager_do_id,
      managerName,
      openLeads: openLeadRows.length,
      staleLeads,
      approachingStaleLeads,
      staleRatioPct: safePct(staleLeads, openLeadRows.length),
      overdueFollowups,
      dueTodayFollowups,
      pendingMeetings,
      wonThisMonth: actuals.policies_issued,
      targetPolicies: target?.target_policies ?? 0,
      actualPremium: actuals.actual_premium,
      targetPremium: target?.target_premium ?? 0,
      premiumPaceStatus: premiumPace.status,
      policiesPaceStatus: policiesPace.status,
      lastActivityAt,
      healthScore,
      status,
      reasons,
    };
  });

  // Sort most urgent agents first (lowest health score, then most stale/overdue)
  agentRows.sort(
    (a, b) =>
      a.healthScore - b.healthScore ||
      b.overdueFollowups - a.overdueFollowups ||
      b.staleLeads - a.staleLeads ||
      a.agent.full_name.localeCompare(b.agent.full_name)
  );

  // Build DO / Master Admin team rollups from visible agent rows
  const teamBuckets = new Map<string, AgentHealthRow[]>();
  for (const row of agentRows) {
    const key = row.managerId ?? 'unassigned';
    const arr = teamBuckets.get(key) ?? [];
    arr.push(row);
    teamBuckets.set(key, arr);
  }

  const teams: TeamHealthSummary[] = [...teamBuckets.entries()].map(([managerId, rows]) => {
    const mgrProfile = profileMap.get(managerId);
    const avgHealthScore =
      rows.length > 0
        ? Math.round(rows.reduce((sum, r) => sum + r.healthScore, 0) / rows.length)
        : 0;
    return {
      managerId,
      managerName: mgrProfile?.full_name ?? 'Direct / Unassigned',
      managerRole: mgrProfile?.role ?? 'do',
      activeAgents: rows.length,
      openLeads: rows.reduce((s, r) => s + r.openLeads, 0),
      staleLeads: rows.reduce((s, r) => s + r.staleLeads, 0),
      overdueFollowups: rows.reduce((s, r) => s + r.overdueFollowups, 0),
      pendingMeetings: rows.reduce((s, r) => s + r.pendingMeetings, 0),
      policiesIssued: rows.reduce((s, r) => s + r.wonThisMonth, 0),
      targetPolicies: rows.reduce((s, r) => s + r.targetPolicies, 0),
      actualPremium: rows.reduce((s, r) => s + r.actualPremium, 0),
      targetPremium: rows.reduce((s, r) => s + r.targetPremium, 0),
      avgHealthScore,
      atRiskAgents: rows.filter((r) => r.status === 'at_risk').length,
      status: classifyScore(avgHealthScore),
    };
  });
  teams.sort((a, b) => a.avgHealthScore - b.avgHealthScore || a.managerName.localeCompare(b.managerName));

  const overview: TeamHealthOverview = {
    totalAgents: agentRows.length,
    healthyCount: agentRows.filter((r) => r.status === 'healthy').length,
    watchCount: agentRows.filter((r) => r.status === 'watch').length,
    atRiskCount: agentRows.filter((r) => r.status === 'at_risk').length,
    totalOpenLeads: agentRows.reduce((s, r) => s + r.openLeads, 0),
    totalStaleLeads: agentRows.reduce((s, r) => s + r.staleLeads, 0),
    totalApproachingStale: agentRows.reduce((s, r) => s + r.approachingStaleLeads, 0),
    totalOverdueFollowups: agentRows.reduce((s, r) => s + r.overdueFollowups, 0),
    totalPendingMeetings: agentRows.reduce((s, r) => s + r.pendingMeetings, 0),
    averageScore:
      agentRows.length > 0
        ? Math.round(agentRows.reduce((s, r) => s + r.healthScore, 0) / agentRows.length)
        : 0,
  };

  return { agents: agentRows, teams, overview, actualsMap };
}
