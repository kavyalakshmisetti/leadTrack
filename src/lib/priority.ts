import type { Lead, LeadStage, LeadVisit, Meeting, StageCategory } from '../types/database';
import type { PriorityResult, TodayActionItem } from '../types/domain';
import { daysSinceTimestamp, diffDaysIST, formatISTDateTime, getTodayIST, toISTDateString } from './ist';

export const STALE_THRESHOLD_DAYS = 14;

/**
 * Transparent, rule-based Lead Priority Engine.
 * Never claims AI prediction — explains the exact factual rule behind every tier.
 */
export function computeLeadPriority(
  lead: Lead,
  stage: LeadStage | undefined,
  todayIST: string = getTodayIST(),
  recentVisitsCount = 0
): PriorityResult {
  const category: StageCategory = stage?.category ?? 'open';

  if (category === 'won') {
    return { tier: 'low', score: 0, reason: 'Policy issued — closed won.' };
  }
  if (category === 'lost') {
    return { tier: 'low', score: 0, reason: 'Lead marked lost — closed.' };
  }

  const daysInactive = daysSinceTimestamp(lead.last_activity_at);

  // 1. Overdue follow-up check
  if (lead.next_followup_date) {
    const overdueDays = diffDaysIST(lead.next_followup_date, todayIST);
    if (overdueDays > 0) {
      return {
        tier: 'high',
        score: 90 + Math.min(overdueDays, 10),
        reason: `High Priority — Follow-up overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}.`,
      };
    }
    if (overdueDays === 0) {
      return {
        tier: 'high',
        score: 85,
        reason: 'High Priority — Follow-up is due today.',
      };
    }
  }

  // 2. Stale / approaching stale check
  if (daysInactive >= STALE_THRESHOLD_DAYS) {
    return {
      tier: 'high',
      score: 82,
      reason: `High Priority — Stale lead (${daysInactive} days without activity).`,
    };
  }
  if (daysInactive >= 11) {
    const left = STALE_THRESHOLD_DAYS - daysInactive;
    return {
      tier: 'medium',
      score: 68,
      reason: `Medium Priority — ${left} day${left === 1 ? '' : 's'} until marked stale.`,
    };
  }

  // 3. Stage progression & recent engagement
  const stageOrder = stage?.sort_order ?? 1;
  if (stageOrder >= 5) {
    return {
      tier: 'high',
      score: 76,
      reason: `High Priority — Advanced stage (${stage?.name ?? 'Active'}) ready to close.`,
    };
  }

  if (lead.next_followup_date) {
    const daysUntil = diffDaysIST(todayIST, lead.next_followup_date);
    if (daysUntil <= 3) {
      return {
        tier: 'medium',
        score: 60,
        reason: `Medium Priority — Upcoming follow-up in ${daysUntil} day${daysUntil === 1 ? '' : 's'}.`,
      };
    }
  }

  if (recentVisitsCount > 0 || stageOrder >= 3) {
    return {
      tier: 'medium',
      score: 50,
      reason: `Medium Priority — Active conversation (${daysInactive}d since last activity).`,
    };
  }

  return {
    tier: 'low',
    score: 25,
    reason: `Low Priority — Recently active (${daysInactive}d ago) with no urgent due date.`,
  };
}

export function isLeadStale(lead: Lead, stage: LeadStage | undefined): boolean {
  if (!stage || stage.category !== 'open') return false;
  return daysSinceTimestamp(lead.last_activity_at) >= STALE_THRESHOLD_DAYS;
}

export function buildTodayActionList(params: {
  leads: Lead[];
  stages: LeadStage[];
  meetings: Meeting[];
  visits: LeadVisit[];
  agentId: string;
  now?: Date;
}): TodayActionItem[] {
  const { leads, stages, meetings, agentId, now = new Date() } = params;
  const stageMap = new Map(stages.map((s) => [s.id, s]));
  const leadMap = new Map(leads.filter((l) => !l.archived_at).map((l) => [l.id, l]));
  const todayIST = getTodayIST(now);
  const items: TodayActionItem[] = [];

  for (const lead of leads) {
    if (lead.archived_at) continue;
    if (lead.assigned_agent_id !== agentId) continue;
    const stage = stageMap.get(lead.current_stage_id);
    if (!stage || stage.category !== 'open') continue;

    const daysInactive = daysSinceTimestamp(lead.last_activity_at, now);

    if (lead.next_followup_date) {
      const overdueDays = diffDaysIST(lead.next_followup_date, todayIST);
      if (overdueDays > 0) {
        items.push({
          id: `overdue-${lead.id}`,
          leadId: lead.id,
          customerName: lead.customer_name,
          mobileNumber: lead.mobile_number,
          area: lead.area,
          stageName: stage.name,
          category: 'overdue_followup',
          urgencyRank: 100 + Math.min(overdueDays, 30),
          title: 'Overdue follow-up',
          reason: `Follow-up was due ${overdueDays} day${overdueDays === 1 ? '' : 's'} ago.`,
          dueLabel: `${overdueDays}d overdue`,
        });
        continue;
      }
      if (overdueDays === 0) {
        items.push({
          id: `today-${lead.id}`,
          leadId: lead.id,
          customerName: lead.customer_name,
          mobileNumber: lead.mobile_number,
          area: lead.area,
          stageName: stage.name,
          category: 'today_followup',
          urgencyRank: 80,
          title: 'Follow-up due today',
          reason: 'Scheduled follow-up date is today (IST).',
          dueLabel: 'Due today',
        });
        continue;
      }
    }

    if (daysInactive >= STALE_THRESHOLD_DAYS) {
      items.push({
        id: `stale-${lead.id}`,
        leadId: lead.id,
        customerName: lead.customer_name,
        mobileNumber: lead.mobile_number,
        area: lead.area,
        stageName: stage.name,
        category: 'stale',
        urgencyRank: 75,
        title: 'Stale lead — re-engage',
        reason: `No stage change, note, visit, or follow-up for ${daysInactive} days.`,
        dueLabel: `${daysInactive}d inactive`,
      });
    } else if (daysInactive >= 11) {
      const left = STALE_THRESHOLD_DAYS - daysInactive;
      items.push({
        id: `nearstale-${lead.id}`,
        leadId: lead.id,
        customerName: lead.customer_name,
        mobileNumber: lead.mobile_number,
        area: lead.area,
        stageName: stage.name,
        category: 'approaching_stale',
        urgencyRank: 55,
        title: 'Approaching stale limit',
        reason: `Will turn stale in ${left} day${left === 1 ? '' : 's'} without activity.`,
        dueLabel: `${left}d left`,
      });
    }
  }

  for (const m of meetings) {
    if (m.requested_by !== agentId && m.requested_with !== agentId) continue;
    if (m.status !== 'pending' && m.status !== 'accepted' && m.status !== 'rescheduled') continue;
    const lead = leadMap.get(m.lead_id);
    if (!lead) continue;
    const stage = stageMap.get(lead.current_stage_id);
    const effectiveTime = m.status === 'rescheduled' && m.rescheduled_at ? m.rescheduled_at : m.scheduled_at;
    const dateIST = toISTDateString(effectiveTime);
    if (!dateIST) continue;
    const diff = diffDaysIST(todayIST, dateIST);
    if (diff <= 2) {
      const isOverdue = diff < 0;
      const isToday = diff === 0;
      const formattedTime = formatISTDateTime(effectiveTime);
      items.push({
        id: `meeting-${m.id}`,
        leadId: lead.id,
        customerName: lead.customer_name,
        mobileNumber: lead.mobile_number,
        area: lead.area,
        stageName: stage?.name ?? 'Open',
        category: 'meeting',
        urgencyRank: isOverdue ? 95 : isToday ? 90 : 65,
        title: isOverdue
          ? `Overdue meeting (${m.status})`
          : isToday
          ? `Meeting today (${m.status})`
          : `Upcoming meeting (${m.status})`,
        reason: m.purpose,
        dueLabel: isOverdue
          ? `Overdue · ${formattedTime}`
          : isToday
          ? `Today · ${formattedTime}`
          : `In ${diff}d · ${formattedTime}`,
      });
    }
  }

  return items.sort(
    (a, b) => b.urgencyRank - a.urgencyRank || a.customerName.localeCompare(b.customerName)
  );
}
