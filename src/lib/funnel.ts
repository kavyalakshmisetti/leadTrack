import type { LeadStage, LeadStageHistory } from '../types/database';
import type { AppSnapshot, EnrichedLead, TargetActuals } from '../types/domain';
import { safePct } from './ist';

export interface FunnelStep {
  stageId: string;
  stageName: string;
  category: LeadStage['category'];
  currentCount: number;
  reachedCount: number;
  stepConversionPct: number;
  overallReachPct: number;
  dropOffCount: number;
}

export interface ConversionFunnelSummary {
  totalActiveLeads: number;
  openLeads: number;
  wonLeads: number;
  lostLeads: number;
  winRatePct: number;
  steps: FunnelStep[];
  lostSummary: {
    stageCount: number;
    lostCount: number;
    lossRatePct: number;
  };
}

/**
 * Builds a real-data conversion funnel driven strictly by stage `category`
 * (`open` | `won` | `lost`) and configured `sort_order` — never hardcoded stage names.
 * Excludes archived leads automatically.
 */
export function buildConversionFunnel(
  stages: LeadStage[],
  leads: EnrichedLead[],
  stageHistory: LeadStageHistory[]
): ConversionFunnelSummary {
  const activeLeads = leads.filter((l) => !l.archived_at);
  const activeLeadIds = new Set(activeLeads.map((l) => l.id));
  const totalActiveLeads = activeLeads.length;

  const wonLeads = activeLeads.filter((l) => l.stageCategory === 'won').length;
  const lostLeads = activeLeads.filter((l) => l.stageCategory === 'lost').length;
  const openLeads = activeLeads.filter((l) => l.stageCategory === 'open').length;

  // Determine which stages each active lead has reached via stage history + current stage
  const reachedByStage = new Map<string, Set<string>>();
  for (const l of activeLeads) {
    let set = reachedByStage.get(l.current_stage_id);
    if (!set) {
      set = new Set<string>();
      reachedByStage.set(l.current_stage_id, set);
    }
    set.add(l.id);
  }
  for (const h of stageHistory) {
    if (!activeLeadIds.has(h.lead_id)) continue;
    let set = reachedByStage.get(h.to_stage_id);
    if (!set) {
      set = new Set<string>();
      reachedByStage.set(h.to_stage_id, set);
    }
    set.add(h.lead_id);
  }

  const orderedStages = [...stages]
    .filter((s) => s.is_active && s.category !== 'lost')
    .sort((a, b) => a.sort_order - b.sort_order);

  const lostStages = stages.filter((s) => s.category === 'lost');

  // Step conversion compares each stage's reached count against the prior step
  let prevReached = 0;
  const steps: FunnelStep[] = orderedStages.map((stage, idx) => {
    const currentCount = activeLeads.filter((l) => l.current_stage_id === stage.id).length;
    const reachedCount = reachedByStage.get(stage.id)?.size ?? 0;
    const baseline = idx === 0 ? totalActiveLeads : prevReached;
    const stepConversionPct = baseline > 0 ? Math.min(100, safePct(reachedCount, baseline)) : 0;
    const overallReachPct = totalActiveLeads > 0 ? Math.min(100, safePct(reachedCount, totalActiveLeads)) : 0;
    const dropOffCount = idx === 0 ? 0 : Math.max(0, prevReached - reachedCount);
    prevReached = reachedCount;

    return {
      stageId: stage.id,
      stageName: stage.name,
      category: stage.category,
      currentCount,
      reachedCount,
      stepConversionPct,
      overallReachPct,
      dropOffCount,
    };
  });

  return {
    totalActiveLeads,
    openLeads,
    wonLeads,
    lostLeads,
    winRatePct: safePct(wonLeads, totalActiveLeads),
    steps,
    lostSummary: {
      stageCount: lostStages.length,
      lostCount: lostLeads,
      lossRatePct: safePct(lostLeads, totalActiveLeads),
    },
  };
}

export interface TeamRankingRow {
  teamOwnerId: string;
  teamName: string;
  agentCount: number;
  activeLeads: number;
  meetingsHeld: number;
  policiesIssued: number;
  actualPremium: number;
  targetPremium: number;
  achievementPct: number;
}

/**
 * Computes DO / team-owner rankings for the selected IST month.
 * Strictly excludes archived leads.
 */
export function buildTeamRankings(
  snapshot: AppSnapshot,
  actualsMap: Map<string, TargetActuals>,
  selectedMonth: string
): TeamRankingRow[] {
  const activeLeads = snapshot.leads.filter((l) => !l.archived_at);
  const teamOwners = snapshot.profiles.filter(
    (p) => (p.role === 'do' || p.role === 'master_admin') && p.is_active
  );

  const rows: TeamRankingRow[] = [];
  for (const owner of teamOwners) {
    const teamAgents = snapshot.profiles.filter(
      (p) => p.role === 'agent' && p.is_active && p.manager_do_id === owner.id
    );
    const ownerLeads = activeLeads.filter((l) => l.team_owner_id === owner.id);
    // Include Master Admin in rankings only if they manage direct agents or own leads
    if (owner.role === 'master_admin' && teamAgents.length === 0 && ownerLeads.length === 0) {
      continue;
    }

    let meetingsHeld = 0;
    let policiesIssued = 0;
    let actualPremium = 0;
    let targetPremium = 0;

    for (const agent of teamAgents) {
      const act = actualsMap.get(agent.id);
      const tg = snapshot.targets.find((t) => t.agent_id === agent.id && t.month_key === selectedMonth);
      meetingsHeld += act?.meetings_held ?? 0;
      policiesIssued += act?.policies_issued ?? 0;
      actualPremium += act?.actual_premium ?? 0;
      targetPremium += tg?.target_premium ?? 0;
    }

    rows.push({
      teamOwnerId: owner.id,
      teamName: owner.role === 'master_admin' ? `${owner.full_name} (Direct Team)` : owner.full_name,
      agentCount: teamAgents.length,
      activeLeads: ownerLeads.length,
      meetingsHeld,
      policiesIssued,
      actualPremium,
      targetPremium,
      achievementPct: safePct(actualPremium, targetPremium),
    });
  }

  return rows.sort(
    (a, b) =>
      b.actualPremium - a.actualPremium ||
      b.policiesIssued - a.policiesIssued ||
      b.achievementPct - a.achievementPct ||
      a.teamName.localeCompare(b.teamName)
  );
}
