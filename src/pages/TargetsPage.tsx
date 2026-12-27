import React, { useState } from 'react';
import { Edit3, ArrowUpRight } from 'lucide-react';
import type { Profile } from '../types/database';
import type { AppSnapshot, TargetActuals, TargetPaceMetric } from '../types/domain';
import { computeTargetActualsIST, dataClient } from '../services/dataClient';
import { buildPaceMetric, computeAgentOverallPace } from '../lib/insights';
import { formatINR, formatMonthLabel, getISTMonthProgress } from '../lib/ist';
import { useToast } from '../hooks/useToast';
import { Button, EmptyState, Field, inputClass, Modal, Panel } from '../components/ui/Primitives';

function getPaceStatusText(metric: TargetPaceMetric): string {
  if (metric.status === 'no_target') return 'No target';
  if (metric.status === 'complete') return 'Complete';
  if (metric.monthState === 'future') return metric.actual > 0 ? 'Early start' : 'Not started';
  if (metric.monthState === 'past') return 'Missed';
  if (metric.status === 'ahead') return 'Ahead';
  if (metric.status === 'on_pace') return 'On pace';
  return 'Behind';
}

const PaceRow: React.FC<{ metric: TargetPaceMetric; isCurrency?: boolean }> = ({ metric, isCurrency = false }) => {
  const fmt = (v: number) => (isCurrency ? formatINR(v) : String(v));
  const tone =
    metric.status === 'complete' || metric.status === 'ahead'
      ? 'bg-emerald-600'
      : metric.status === 'on_pace'
      ? 'bg-amber-500'
      : metric.status === 'behind'
      ? 'bg-red-600'
      : 'bg-slate-300';
  const labelColor =
    metric.status === 'complete' || metric.status === 'ahead'
      ? 'text-emerald-700'
      : metric.status === 'on_pace'
      ? 'text-amber-700'
      : metric.status === 'behind'
      ? 'text-red-700'
      : 'text-slate-500';
  const statusText = getPaceStatusText(metric);
  const shortfall = metric.shortfall ?? Math.max(0, metric.target - metric.actual);

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium text-slate-700">{metric.label}</span>
          <span className={`text-[11px] font-semibold ${labelColor}`}>· {statusText}</span>
        </div>
        <span className={`font-semibold tabular-nums ${labelColor}`}>
          {metric.target > 0
            ? `${fmt(metric.actual)} / ${fmt(metric.target)} (${metric.achievementPct}%)`
            : `${fmt(metric.actual)} actual`}
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full ${tone} transition-all`} style={{ width: `${Math.min(metric.achievementPct, 100)}%` }} />
      </div>
      {metric.target > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
          <span>
            {metric.monthState === 'past'
              ? `Final target: ${fmt(metric.target)}`
              : metric.monthState === 'future'
              ? 'Month not started'
              : `Expected by today: ${fmt(metric.expectedByToday)}`}
          </span>
          <span>
            {metric.status === 'complete'
              ? 'Target achieved'
              : metric.monthState === 'past'
              ? `Missed by: ${fmt(shortfall)}`
              : metric.monthState === 'future'
              ? `Target/day: ${fmt(metric.neededPerRemainingDay)}`
              : `Needed/day: ${fmt(metric.neededPerRemainingDay)}`}
          </span>
        </div>
      ) : (
        <div className="text-[11px] text-slate-400">No target set for this month</div>
      )}
    </div>
  );
};

export const TargetsPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
  selectedMonth: string;
  onChanged: () => Promise<void>;
  onOpenAgentLeads: (agentId: string) => void;
}> = ({ viewer, snapshot, selectedMonth, onChanged, onOpenAgentLeads }) => {
  const { showToast } = useToast();
  const [editingAgent, setEditingAgent] = useState<Profile | null>(null);
  const [form, setForm] = useState({ leads: '0', meetings: '0', policies: '0', premium: '0' });
  const [busy, setBusy] = useState(false);

  const actualsMap = computeTargetActualsIST(snapshot, selectedMonth);
  const progress = getISTMonthProgress(selectedMonth);
  const agents = snapshot.profiles.filter((p) => p.role === 'agent' && p.is_active);
  const canEdit = viewer.role === 'master_admin' || viewer.role === 'do';

  // DO sees agents who are BEHIND pace first!
  const sortedAgents = agents
    .map((agent) => {
      const target = snapshot.targets.find((t) => t.agent_id === agent.id && t.month_key === selectedMonth);
      const actuals: TargetActuals = actualsMap.get(agent.id) ?? {
        agent_id: agent.id,
        leads_added: 0,
        meetings_held: 0,
        policies_issued: 0,
        actual_premium: 0,
      };
      const metrics = computeAgentOverallPace(target, actuals, selectedMonth);
      const behindCount = metrics.filter((m) => m.status === 'behind').length;
      const hasAnyTarget = metrics.some((m) => m.target > 0);
      const premiumPct = metrics[3].achievementPct;
      return { agent, target, actuals, metrics, behindCount, hasAnyTarget, premiumPct };
    })
    .sort((a, b) => b.behindCount - a.behindCount || a.premiumPct - b.premiumPct);

  // Team-level summary for DO / Master Admin
  const teamTotals = sortedAgents.reduce(
    (acc, row) => ({
      policiesActual: acc.policiesActual + row.actuals.policies_issued,
      policiesTarget: acc.policiesTarget + (row.target?.target_policies ?? 0),
      premiumActual: acc.premiumActual + row.actuals.actual_premium,
      premiumTarget: acc.premiumTarget + (row.target?.target_premium ?? 0),
      agentsBehind: acc.agentsBehind + (row.behindCount > 0 ? 1 : 0),
      agentsWithoutTarget: acc.agentsWithoutTarget + (!row.hasAnyTarget ? 1 : 0),
    }),
    {
      policiesActual: 0,
      policiesTarget: 0,
      premiumActual: 0,
      premiumTarget: 0,
      agentsBehind: 0,
      agentsWithoutTarget: 0,
    }
  );
  const teamPoliciesPace = buildPaceMetric('Team Policies', teamTotals.policiesActual, teamTotals.policiesTarget, selectedMonth);
  const teamPremiumPace = buildPaceMetric('Team Premium', teamTotals.premiumActual, teamTotals.premiumTarget, selectedMonth);

  const openEditor = (agent: Profile) => {
    const tg = snapshot.targets.find((t) => t.agent_id === agent.id && t.month_key === selectedMonth);
    setForm({
      leads: String(tg?.target_leads ?? 10),
      meetings: String(tg?.target_meetings ?? 8),
      policies: String(tg?.target_policies ?? 3),
      premium: String(tg?.target_premium ?? 180000),
    });
    setEditingAgent(agent);
  };

  const handleSave = async () => {
    if (!editingAgent) return;
    const targetLeads = Number(form.leads);
    const targetMeetings = Number(form.meetings);
    const targetPolicies = Number(form.policies);
    const targetPremium = Number(form.premium);
    if (
      !Number.isFinite(targetLeads) ||
      !Number.isFinite(targetMeetings) ||
      !Number.isFinite(targetPolicies) ||
      !Number.isFinite(targetPremium) ||
      targetLeads < 0 ||
      targetMeetings < 0 ||
      targetPolicies < 0 ||
      targetPremium < 0
    ) {
      showToast('All target values must be non-negative numbers.', 'error');
      return;
    }

    setBusy(true);
    try {
      await dataClient.saveTarget(viewer, {
        agent_id: editingAgent.id,
        month_key: selectedMonth,
        target_leads: Math.floor(targetLeads),
        target_meetings: Math.floor(targetMeetings),
        target_policies: Math.floor(targetPolicies),
        target_premium: targetPremium,
      });
      showToast(`Monthly target saved for ${editingAgent.full_name}.`, 'success');
      setEditingAgent(null);
      await onChanged();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save target.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const monthSubtitle = progress.isPastMonth
    ? `Closed month (${progress.totalDays} days) · Actuals computed live from database records.`
    : progress.elapsedDays === 0
    ? `Upcoming month (${progress.totalDays} days) · Targets ready for planning.`
    : `IST day ${progress.elapsedDays} of ${progress.totalDays} · ${progress.remainingDays} remaining day(s) · Actuals computed live from database records (never stored counters).`;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">
          Monthly Targets & Pace — {formatMonthLabel(selectedMonth)}
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5 tabular-nums">{monthSubtitle}</p>
      </div>

      {canEdit && sortedAgents.length > 0 && (
        <Panel className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">Team Pace Summary</h2>
              <p className="text-xs text-slate-500">
                {sortedAgents.length} active agent(s) ·{' '}
                <span className={teamTotals.agentsBehind > 0 ? 'font-medium text-red-700' : 'font-medium text-emerald-700'}>
                  {teamTotals.agentsBehind} behind pace
                </span>
                {teamTotals.agentsWithoutTarget > 0 && (
                  <span> · {teamTotals.agentsWithoutTarget} without target</span>
                )}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <PaceRow metric={teamPoliciesPace} />
            <PaceRow metric={teamPremiumPace} isCurrency />
          </div>
        </Panel>
      )}

      {sortedAgents.length === 0 ? (
        <EmptyState
          title="No active agents available"
          description="Add or activate an agent in Team Management to configure monthly targets and track IST pace."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {sortedAgents.map(({ agent, metrics, behindCount, hasAnyTarget }) => (
            <Panel key={agent.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#0F172A]">{agent.full_name}</h2>
                  <p
                    className={`text-xs font-medium mt-0.5 ${
                      !hasAnyTarget
                        ? 'text-slate-500'
                        : behindCount > 0
                        ? 'text-red-700'
                        : progress.elapsedDays === 0
                        ? 'text-slate-600'
                        : 'text-emerald-700'
                    }`}
                  >
                    {!hasAnyTarget
                      ? 'No monthly target set yet'
                      : behindCount > 0
                      ? progress.isPastMonth
                        ? `${behindCount} metric(s) missed final target`
                        : `${behindCount} metric(s) behind IST pace`
                      : progress.elapsedDays === 0
                      ? 'Upcoming month — targets configured'
                      : 'On pace or ahead'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => onOpenAgentLeads(agent.id)}>
                    Leads <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                  {canEdit && (
                    <Button size="sm" variant="secondary" onClick={() => openEditor(agent)}>
                      <Edit3 className="h-3.5 w-3.5" />
                      {hasAnyTarget ? 'Edit' : 'Set'}
                    </Button>
                  )}
                </div>
              </div>

              <div className="space-y-3.5">
                {metrics.map((m) => (
                  <PaceRow key={m.label} metric={m} isCurrency={m.label === 'Actual Premium'} />
                ))}
              </div>
            </Panel>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(editingAgent)}
        title={`Set Monthly Target · ${editingAgent?.full_name ?? ''}`}
        subtitle={`Applies to ${formatMonthLabel(selectedMonth)} (IST)`}
        onClose={() => setEditingAgent(null)}
        maxWidth="max-w-md"
      >
        <div className="space-y-3.5">
          <Field label="Target Leads Added">
            <input type="number" min="0" value={form.leads} onChange={(e) => setForm({ ...form, leads: e.target.value })} className={`${inputClass} tabular-nums`} />
          </Field>
          <Field label="Target Meetings Held (Visits + Completed DO Meetings)">
            <input type="number" min="0" value={form.meetings} onChange={(e) => setForm({ ...form, meetings: e.target.value })} className={`${inputClass} tabular-nums`} />
          </Field>
          <Field label="Target Policies Issued">
            <input type="number" min="0" value={form.policies} onChange={(e) => setForm({ ...form, policies: e.target.value })} className={`${inputClass} tabular-nums`} />
          </Field>
          <Field label="Target Actual Annual Premium (₹)">
            <input type="number" min="0" step="1000" value={form.premium} onChange={(e) => setForm({ ...form, premium: e.target.value })} className={`${inputClass} tabular-nums`} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setEditingAgent(null)}>Cancel</Button>
            <Button disabled={busy} onClick={() => void handleSave()}>Save Target</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
