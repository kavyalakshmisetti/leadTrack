import type { ActivityTimelineItem, AppSnapshot, EnrichedLead } from '../types/domain';
import { daysSinceTimestamp, diffDaysIST, formatISTDate, formatISTDateTime, getTodayIST } from './ist';

export type StoryFilterKind =
  | 'all'
  | 'stage'
  | 'visit'
  | 'note'
  | 'followup'
  | 'meeting'
  | 'reassignment'
  | 'archived';

export interface CustomerActivityStorySummary {
  daysInPipeline: number;
  totalEvents: number;
  stageChanges: number;
  visitsCount: number;
  notesCount: number;
  meetingsCount: number;
  followupsPending: number;
  followupsCompleted: number;
  reassignmentsCount: number;
  lastTouchAt: string | null;
  lastTouchLabel: string;
  nextActionLabel: string;
  narrative: string;
}

export interface CustomerActivityStory {
  timeline: ActivityTimelineItem[];
  summary: CustomerActivityStorySummary;
  countsByFilter: Record<StoryFilterKind, number>;
}

/**
 * Builds a unified, chronological (newest-first) Customer Activity Story
 * for a single lead, including an archive milestone when soft-archived.
 */
export function buildCustomerActivityStory(
  lead: EnrichedLead,
  snapshot: AppSnapshot,
  now: Date = new Date()
): CustomerActivityStory {
  const profileMap = new Map(snapshot.profiles.map((p) => [p.id, p.full_name]));
  const stageMap = new Map(snapshot.stages.map((s) => [s.id, s.name]));

  const stageHistoryRows = snapshot.stageHistory.filter((h) => h.lead_id === lead.id);
  const noteRows = snapshot.notes.filter((n) => n.lead_id === lead.id);
  const visitRows = snapshot.visits.filter((v) => v.lead_id === lead.id);
  const followupRows = snapshot.followups.filter((f) => f.lead_id === lead.id);
  const meetingRows = snapshot.meetings.filter((m) => m.lead_id === lead.id);
  const reassignmentRows = snapshot.reassignments.filter((r) => r.lead_id === lead.id);

  const timeline: ActivityTimelineItem[] = [
    ...stageHistoryRows.map((h) => ({
      id: h.id,
      kind: (h.from_stage_id ? 'stage' : 'created') as ActivityTimelineItem['kind'],
      title: h.from_stage_id
        ? `Stage changed: ${stageMap.get(h.from_stage_id) ?? '—'} → ${stageMap.get(h.to_stage_id) ?? '—'}`
        : `Lead created in ${stageMap.get(h.to_stage_id) ?? 'New'}`,
      detail: h.reason || 'Recorded automatically by database trigger',
      actorName: profileMap.get(h.changed_by) ?? 'User',
      timestamp: h.changed_at,
    })),
    ...noteRows.map((n) => ({
      id: n.id,
      kind: 'note' as const,
      title: 'Note added',
      detail: n.content,
      actorName: profileMap.get(n.author_id) ?? 'User',
      timestamp: n.created_at,
    })),
    ...visitRows.map((v) => ({
      id: v.id,
      kind: 'visit' as const,
      title: `Customer visit${v.location ? ` · ${v.location}` : ''}`,
      detail: `${v.summary}${v.outcome ? ` (${v.outcome})` : ''}`,
      actorName: profileMap.get(v.agent_id) ?? 'Agent',
      timestamp: v.visited_at,
    })),
    ...followupRows.map((f) => ({
      id: f.id,
      kind: 'followup' as const,
      title: `Follow-up (${f.status}) for ${formatISTDate(f.scheduled_for)}`,
      detail: f.note || 'Scheduled follow-up',
      actorName: profileMap.get(f.agent_id) ?? 'Agent',
      timestamp: f.completed_at ?? f.updated_at,
    })),
    ...meetingRows.map((m) => ({
      id: m.id,
      kind: 'meeting' as const,
      title: `Meeting request (${m.status}) with ${profileMap.get(m.requested_with) ?? 'Manager'}`,
      detail: m.outcome
        ? `Outcome: ${m.outcome}`
        : m.decline_reason
        ? `Declined: ${m.decline_reason}`
        : m.purpose,
      actorName: profileMap.get(m.requested_by) ?? 'Agent',
      timestamp: m.completed_at ?? m.updated_at,
    })),
    ...reassignmentRows.map((r) => ({
      id: r.id,
      kind: 'reassignment' as const,
      title: `Reassigned: ${profileMap.get(r.from_agent_id) ?? 'Agent'} → ${profileMap.get(r.to_agent_id) ?? 'Agent'}`,
      detail: r.reason || 'Inactivity timer & historical credit preserved',
      actorName: profileMap.get(r.reassigned_by) ?? 'Manager',
      timestamp: r.reassigned_at,
    })),
  ];

  if (lead.archived_at) {
    timeline.push({
      id: `archived-${lead.id}`,
      kind: 'archived',
      title: 'Lead soft-archived',
      detail: lead.archive_reason
        ? `Reason: ${lead.archive_reason}. Complete history preserved.`
        : 'Hidden from active lists and monthly targets. Complete history preserved.',
      actorName: profileMap.get(lead.archived_by ?? '') ?? 'Admin',
      timestamp: lead.archived_at,
    });
  }

  timeline.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  const stageChanges = stageHistoryRows.filter((h) => Boolean(h.from_stage_id)).length;
  const followupsPending = followupRows.filter((f) => f.status === 'pending').length;
  const followupsCompleted = followupRows.filter((f) => f.status === 'completed').length;
  const daysInPipeline = daysSinceTimestamp(lead.created_at, now);

  const lastTouchAt = lead.last_activity_at || timeline[0]?.timestamp || null;
  const lastTouchLabel = lastTouchAt ? formatISTDateTime(lastTouchAt) : '—';

  const todayIST = getTodayIST(now);
  let nextActionLabel = 'No follow-up scheduled';
  if (lead.archived_at) {
    nextActionLabel = 'Archived — read-only history';
  } else if (lead.stageCategory === 'won') {
    nextActionLabel = 'Policy issued — closed won';
  } else if (lead.stageCategory === 'lost') {
    nextActionLabel = 'Marked lost — closed';
  } else if (lead.next_followup_date) {
    const overdueDays = diffDaysIST(lead.next_followup_date, todayIST);
    if (overdueDays > 0) {
      nextActionLabel = `Follow-up overdue by ${overdueDays}d (${formatISTDate(lead.next_followup_date)})`;
    } else if (overdueDays === 0) {
      nextActionLabel = `Follow-up due today (${formatISTDate(lead.next_followup_date)})`;
    } else {
      nextActionLabel = `Next follow-up ${formatISTDate(lead.next_followup_date)}`;
    }
  }

  const touchParts: string[] = [];
  if (stageChanges > 0) touchParts.push(`${stageChanges} stage move${stageChanges === 1 ? '' : 's'}`);
  if (visitRows.length > 0) touchParts.push(`${visitRows.length} visit${visitRows.length === 1 ? '' : 's'}`);
  if (noteRows.length > 0) touchParts.push(`${noteRows.length} note${noteRows.length === 1 ? '' : 's'}`);
  if (meetingRows.length > 0) touchParts.push(`${meetingRows.length} meeting${meetingRows.length === 1 ? '' : 's'}`);
  if (reassignmentRows.length > 0) {
    touchParts.push(`${reassignmentRows.length} reassignment${reassignmentRows.length === 1 ? '' : 's'}`);
  }

  const statusClause = lead.archived_at
    ? `Archived after ${daysInPipeline} day${daysInPipeline === 1 ? '' : 's'}`
    : lead.stageCategory === 'won'
    ? `Won after ${daysInPipeline} day${daysInPipeline === 1 ? '' : 's'} in pipeline`
    : lead.stageCategory === 'lost'
    ? `Closed lost after ${daysInPipeline} day${daysInPipeline === 1 ? '' : 's'} in pipeline`
    : `Active for ${daysInPipeline} day${daysInPipeline === 1 ? '' : 's'} in ${lead.stageName}`;

  const narrative =
    touchParts.length > 0
      ? `${statusClause} with ${touchParts.join(', ')}.`
      : `${statusClause} with no additional interactions recorded yet.`;

  const countsByFilter: Record<StoryFilterKind, number> = {
    all: timeline.length,
    stage: stageHistoryRows.length,
    visit: visitRows.length,
    note: noteRows.length,
    followup: followupRows.length,
    meeting: meetingRows.length,
    reassignment: reassignmentRows.length,
    archived: lead.archived_at ? 1 : 0,
  };

  return {
    timeline,
    summary: {
      daysInPipeline,
      totalEvents: timeline.length,
      stageChanges,
      visitsCount: visitRows.length,
      notesCount: noteRows.length,
      meetingsCount: meetingRows.length,
      followupsPending,
      followupsCompleted,
      reassignmentsCount: reassignmentRows.length,
      lastTouchAt,
      lastTouchLabel,
      nextActionLabel,
      narrative,
    },
    countsByFilter,
  };
}

export function filterActivityTimeline(
  timeline: ActivityTimelineItem[],
  filter: StoryFilterKind
): ActivityTimelineItem[] {
  if (filter === 'all') return timeline;
  if (filter === 'stage') {
    return timeline.filter((item) => item.kind === 'stage' || item.kind === 'created');
  }
  return timeline.filter((item) => item.kind === filter);
}
