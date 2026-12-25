import React, { useState } from 'react';
import { Edit3, ArrowUpRight } from 'lucide-react';
import type { Profile } from '../types/database';
import type { AppSnapshot, TargetActuals, TargetPaceMetric } from '../types/domain';
import { computeTargetActualsIST, dataClient } from '../services/dataClient';
import { computeAgentOverallPace } from '../lib/insights';
import { formatINR, formatMonthLabel, getISTMonthProgress } from '../lib/ist';
import { useToast } from '../hooks/useToast';
import { Button, Field, inputClass, Modal, Panel } from '../components/ui/Primitives';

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

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-700">{metric.label}</span>
        <span className={`font-semibold tabular-nums ${labelColor}`}>
          {fmt(metric.actual)} / {fmt(metric.target)} ({metric.achievementPct}%)
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full ${tone} transition-all`} style={{ width: `${Math.min(metric.achievementPct, 100)}%` }} />
      </div>
      {metric.target > 0 && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
          <span>Expected by today: {fmt(metric.expectedByToday)}</span>
          <span>
            {metric.status === 'complete'
              ? 'Target achieved'
              : `Needed/day: ${fmt(metric.neededPerRemainingDay)}`}
          </span>
        </div>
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
      const premiumPct = metrics[3].achievementPct;
      return { agent, target, actuals, metrics, behindCount, premiumPct };
    })
    .sort((a, b) => b.behindCount - a.behindCount || a.premiumPct - b.premiumPct);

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
    setBusy(true);
    try {
      await dataClient.saveTarget(viewer, {
        agent_id: editingAgent.id,
        month_key: selectedMonth,
        target_leads: Math.max(0, Math.floor(Number(form.leads) || 0)),
        target_meetings: Math.max(0, Math.floor(Number(form.meetings) || 0)),
        target_policies: Math.max(0, Math.floor(Number(form.policies) || 0)),
        target_premium: Math.max(0, Number(form.premium) || 0),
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

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">
          Monthly Targets & Pace — {formatMonthLabel(selectedMonth)}
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5 tabular-nums">
          IST day {progress.elapsedDays} of {progress.totalDays} · {progress.remainingDays} remaining day(s) · Actuals computed live from database records (never stored counters).
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {sortedAgents.map(({ agent, metrics, behindCount }) => (
          <Panel key={agent.id} className="p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">{agent.full_name}</h2>
                <p className={`text-xs font-medium mt-0.5 ${behindCount > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                  {behindCount > 0 ? `${behindCount} metric(s) behind IST pace` : 'On pace or ahead'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => onOpenAgentLeads(agent.id)}>
                  Leads <ArrowUpRight className="h-3.5 w-3.5" />
                </Button>
                {canEdit && (
                  <Button size="sm" variant="secondary" onClick={() => openEditor(agent)}>
                    <Edit3 className="h-3.5 w-3.5" />
                    Set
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
