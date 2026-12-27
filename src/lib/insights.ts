import type { MonthlyTarget, Profile } from '../types/database';
import type { EnrichedLead, PerformanceInsight, TargetActuals, TargetPaceMetric } from '../types/domain';
import { diffDaysIST, formatINR, getISTMonthProgress, getTodayIST, safePct } from './ist';

export function buildPaceMetric(
  label: string,
  actual: number,
  target: number,
  monthKey: string,
  now: Date = new Date()
): TargetPaceMetric {
  const safeActual = Number.isFinite(actual) ? Math.max(0, actual) : 0;
  const safeTarget = Number.isFinite(target) ? Math.max(0, target) : 0;
  const progress = getISTMonthProgress(monthKey, now);
  const monthState: 'current' | 'past' | 'future' = progress.isPastMonth
    ? 'past'
    : progress.elapsedDays === 0
    ? 'future'
    : 'current';

  if (safeTarget <= 0) {
    return {
      label,
      actual: safeActual,
      target: 0,
      expectedByToday: 0,
      achievementPct: 0,
      neededPerRemainingDay: 0,
      status: 'no_target',
      monthState,
      shortfall: 0,
    };
  }

  const achievementPct = safePct(safeActual, safeTarget);
  const shortfall = Math.max(0, safeTarget - safeActual);

  if (monthState === 'past') {
    return {
      label,
      actual: safeActual,
      target: safeTarget,
      expectedByToday: safeTarget,
      achievementPct,
      neededPerRemainingDay: 0,
      status: safeActual >= safeTarget ? 'complete' : 'behind',
      monthState,
      shortfall,
    };
  }

  if (monthState === 'future') {
    const neededPerRemainingDay =
      progress.totalDays > 0 ? Math.ceil(shortfall / progress.totalDays) : shortfall;
    return {
      label,
      actual: safeActual,
      target: safeTarget,
      expectedByToday: 0,
      achievementPct,
      neededPerRemainingDay,
      status: safeActual >= safeTarget ? 'complete' : safeActual > 0 ? 'ahead' : 'on_pace',
      monthState,
      shortfall,
    };
  }

  const ratio = progress.totalDays > 0 ? progress.elapsedDays / progress.totalDays : 0;
  const expectedByToday = Math.round(safeTarget * ratio);
  const neededPerRemainingDay =
    progress.remainingDays > 0 ? Math.ceil(shortfall / progress.remainingDays) : shortfall;

  let status: TargetPaceMetric['status'];
  if (safeActual >= safeTarget) {
    status = 'complete';
  } else if (safeActual > expectedByToday) {
    status = 'ahead';
  } else if (safeActual >= expectedByToday * 0.85) {
    status = 'on_pace';
  } else {
    status = 'behind';
  }

  return {
    label,
    actual: safeActual,
    target: safeTarget,
    expectedByToday,
    achievementPct,
    neededPerRemainingDay,
    status,
    monthState,
    shortfall,
  };
}

export function computeAgentOverallPace(
  target: MonthlyTarget | undefined,
  actuals: TargetActuals,
  monthKey: string,
  now: Date = new Date()
): TargetPaceMetric[] {
  return [
    buildPaceMetric('Leads Added', actuals.leads_added, target?.target_leads ?? 0, monthKey, now),
    buildPaceMetric('Meetings Held', actuals.meetings_held, target?.target_meetings ?? 0, monthKey, now),
    buildPaceMetric('Policies Issued', actuals.policies_issued, target?.target_policies ?? 0, monthKey, now),
    buildPaceMetric('Actual Premium', actuals.actual_premium, target?.target_premium ?? 0, monthKey, now),
  ];
}

export function generateInsights(params: {
  leads: EnrichedLead[];
  profiles: Profile[];
  targets: MonthlyTarget[];
  actualsByAgent: Map<string, TargetActuals>;
  monthKey: string;
}): PerformanceInsight[] {
  const { leads, profiles, targets, actualsByAgent, monthKey } = params;
  const insights: PerformanceInsight[] = [];
  const todayIST = getTodayIST();

  // 1. Bottleneck open stage
  const stageCounts = new Map<string, number>();
  for (const l of leads) {
    if (l.stageCategory === 'open') {
      stageCounts.set(l.stageName, (stageCounts.get(l.stageName) ?? 0) + 1);
    }
  }
  const topStage = [...stageCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topStage) {
    insights.push({
      id: 'stage-bottleneck',
      title: 'Highest open stage volume',
      metric: `${topStage[0]} (${topStage[1]})`,
      detail: 'Focus team follow-ups here to accelerate conversion to Proposal Submitted.',
      tone: 'navy',
    });
  }

  // 2. Best converting lead source
  const sourceWins = new Map<string, number>();
  for (const l of leads) {
    if (l.stageCategory === 'won') {
      sourceWins.set(l.sourceName, (sourceWins.get(l.sourceName) ?? 0) + 1);
    }
  }
  const topSource = [...sourceWins.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topSource) {
    insights.push({
      id: 'top-source',
      title: 'Top policy-generating source',
      metric: `${topSource[0]} (${topSource[1]} won)`,
      detail: 'Produces the highest count of issued policies in the current dataset.',
      tone: 'emerald',
    });
  }

  // 3. Agents with overdue follow-ups
  const overdueByAgent = new Map<string, number>();
  for (const l of leads) {
    if (l.stageCategory === 'open' && l.next_followup_date && diffDaysIST(l.next_followup_date, todayIST) > 0) {
      overdueByAgent.set(l.agentName, (overdueByAgent.get(l.agentName) ?? 0) + 1);
    }
  }
  const worstOverdue = [...overdueByAgent.entries()].sort((a, b) => b[1] - a[1])[0];
  if (worstOverdue) {
    insights.push({
      id: 'pending-followups',
      title: 'Most overdue follow-ups',
      metric: `${worstOverdue[0]} (${worstOverdue[1]})`,
      detail: 'Open their follow-up queue to clear past-due calls immediately.',
      tone: 'red',
    });
  }

  // 4. Agent closest to achieving monthly premium target
  const monthTargets = targets.filter((t) => t.month_key === monthKey && t.target_premium > 0);
  let bestAgent: { name: string; pct: number; actual: number; target: number } | null = null;
  for (const t of monthTargets) {
    const prof = profiles.find((p) => p.id === t.agent_id);
    if (!prof) continue;
    const act = actualsByAgent.get(t.agent_id);
    const pct = safePct(act?.actual_premium ?? 0, t.target_premium);
    if (!bestAgent || pct > bestAgent.pct) {
      bestAgent = { name: prof.full_name, pct, actual: act?.actual_premium ?? 0, target: t.target_premium };
    }
  }
  if (bestAgent) {
    insights.push({
      id: 'closest-target',
      title: 'Leading monthly target achievement',
      metric: `${bestAgent.name} (${bestAgent.pct}%)`,
      detail: `${formatINR(bestAgent.actual)} of ${formatINR(bestAgent.target)} actual issued premium.`,
      tone: bestAgent.pct >= 80 ? 'emerald' : 'amber',
    });
  }

  return insights;
}
