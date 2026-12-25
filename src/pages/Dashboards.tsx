import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
  PieChart,
  Pie,
  LineChart,
  Line,
} from 'recharts';
import { ArrowUpRight, AlertTriangle, CalendarClock, Plus } from 'lucide-react';
import type { Profile } from '../types/database';
import type { AppSnapshot, EnrichedLead, LeadFilters, TargetActuals } from '../types/domain';
import { formatINR, formatISTDateTime, formatMonthLabel, getRecentMonthKeys, getTodayIST, isTimestampInISTMonth, safePct } from '../lib/ist';
import { computeTargetActualsIST } from '../services/dataClient';
import { Panel, Button } from '../components/ui/Primitives';
import { generateInsights } from '../lib/insights';

const KpiCard: React.FC<{
  label: string;
  value: string | number;
  sublabel: string;
  tone?: 'default' | 'emerald' | 'amber' | 'red';
  onClick?: () => void;
}> = ({ label, value, sublabel, tone = 'default', onClick }) => {
  const accent =
    tone === 'emerald'
      ? 'text-emerald-700'
      : tone === 'amber'
      ? 'text-amber-700'
      : tone === 'red'
      ? 'text-red-700'
      : 'text-[#0F172A]';

  const content = (
    <div className="flex flex-col justify-between h-full">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600 truncate">{label}</span>
        {onClick && <ArrowUpRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />}
      </div>
      <div className={`mt-2 text-2xl font-bold tracking-tight tabular-nums ${accent}`}>{value}</div>
      <div className="mt-1 text-xs text-slate-500 truncate">{sublabel}</div>
    </div>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-emerald-600 transition-colors cursor-pointer min-h-[104px]"
      >
        {content}
      </button>
    );
  }

  return <Panel className="p-4 min-h-[104px]">{content}</Panel>;
};

export const DashboardPage: React.FC<{
  profile: Profile;
  snapshot: AppSnapshot;
  enrichedLeads: EnrichedLead[];
  selectedMonth: string;
  onDrillDown: (partialFilters: Partial<LeadFilters>) => void;
  onOpenRoute: (route: 'leads' | 'meetings' | 'targets' | 'stale' | 'today') => void;
  onAddLead: () => void;
  onSelectLead: (leadId: string) => void;
}> = ({ profile, snapshot, enrichedLeads, selectedMonth, onDrillDown, onOpenRoute, onAddLead, onSelectLead }) => {
  const isAgent = profile.role === 'agent';
  const todayIST = getTodayIST();
  const actualsMap = computeTargetActualsIST(snapshot, selectedMonth);

  const totalLeads = enrichedLeads.length;
  const issuedThisMonth = enrichedLeads.filter(
    (l) => l.stageCategory === 'won' && isTimestampInISTMonth(l.policy_issued_at, selectedMonth)
  );
  const actualPremiumMonth = issuedThisMonth.reduce((sum, l) => sum + (l.actual_annual_premium ?? 0), 0);
  const staleLeads = enrichedLeads.filter((l) => l.isStale);
  const dueTodayLeads = enrichedLeads.filter(
    (l) => l.stageCategory === 'open' && l.next_followup_date === todayIST
  );
  const overdueLeads = enrichedLeads.filter(
    (l) => l.stageCategory === 'open' && l.next_followup_date && l.next_followup_date < todayIST
  );
  const pendingMeetings = snapshot.meetings.filter((m) => m.status === 'pending' || m.status === 'rescheduled');

  const activeDOs = snapshot.profiles.filter((p) => p.role === 'do' && p.is_active);
  const activeAgents = snapshot.profiles.filter((p) => p.role === 'agent' && p.is_active);

  const monthTargets = snapshot.targets.filter((tg) => tg.month_key === selectedMonth);
  const totalTargetPremium = monthTargets.reduce((s, tg) => s + tg.target_premium, 0);
  const totalTargetPolicies = monthTargets.reduce((s, tg) => s + tg.target_policies, 0);
  const overallAchPct = safePct(actualPremiumMonth, totalTargetPremium);

  // Stage distribution / funnel (100% real data)
  const stageChartData = snapshot.stages
    .filter((s) => s.is_active)
    .map((s) => ({
      name: s.name,
      count: enrichedLeads.filter((l) => l.current_stage_id === s.id).length,
      category: s.category,
    }));

  // Agent comparison bar chart
  const agentChartData = activeAgents.map((ag) => {
    const act = actualsMap.get(ag.id);
    const tg = monthTargets.find((x) => x.agent_id === ag.id);
    return {
      name: ag.full_name.split(' ')[0],
      actual: act?.actual_premium ?? 0,
      target: tg?.target_premium ?? 0,
      policies: act?.policies_issued ?? 0,
    };
  });

  // 4-month IST trend line chart
  const trendMonths = getRecentMonthKeys(4).reverse();
  const trendData = trendMonths.map((mk) => {
    const wonLeads = enrichedLeads.filter(
      (l) => l.stageCategory === 'won' && isTimestampInISTMonth(l.policy_issued_at, mk)
    );
    return {
      month: formatMonthLabel(mk).split(' ')[0].slice(0, 3),
      premium: wonLeads.reduce((sum, l) => sum + (l.actual_annual_premium ?? 0), 0),
      policies: wonLeads.length,
    };
  });

  // DO comparison (Master Admin)
  const doChartData = activeDOs.map((d) => {
    const teamIssued = enrichedLeads.filter(
      (l) => l.team_owner_id === d.id && l.stageCategory === 'won' && isTimestampInISTMonth(l.policy_issued_at, selectedMonth)
    );
    return {
      name: d.full_name.split(' ')[0],
      leads: enrichedLeads.filter((l) => l.team_owner_id === d.id).length,
      premium: teamIssued.reduce((s, l) => s + (l.actual_annual_premium ?? 0), 0),
    };
  });

  const insights = generateInsights({
    leads: enrichedLeads,
    profiles: snapshot.profiles,
    targets: snapshot.targets,
    actualsByAgent: actualsMap,
    monthKey: selectedMonth,
  });

  const recentActivity = [
    ...snapshot.stageHistory.map((h) => {
      const lead = snapshot.leads.find((l) => l.id === h.lead_id);
      const st = snapshot.stages.find((s) => s.id === h.to_stage_id);
      const actor = snapshot.profiles.find((p) => p.id === h.changed_by);
      return {
        id: h.id,
        leadId: h.lead_id,
        text: `${lead?.customer_name ?? 'Lead'} moved to ${st?.name ?? 'stage'}`,
        meta: `${actor?.full_name ?? 'User'} · ${formatISTDateTime(h.changed_at)}`,
        ts: h.changed_at,
      };
    }),
    ...snapshot.visits.map((v) => {
      const lead = snapshot.leads.find((l) => l.id === v.lead_id);
      const actor = snapshot.profiles.find((p) => p.id === v.agent_id);
      return {
        id: v.id,
        leadId: v.lead_id,
        text: `Visit logged for ${lead?.customer_name ?? 'Lead'}`,
        meta: `${actor?.full_name ?? 'Agent'} · ${formatISTDateTime(v.visited_at)}`,
        ts: v.visited_at,
      };
    }),
  ]
    .sort((a, b) => b.ts.localeCompare(a.ts))
    .slice(0, 6);

  const myTarget = monthTargets.find((tg) => tg.agent_id === profile.id);
  const myActuals: TargetActuals = actualsMap.get(profile.id) ?? {
    agent_id: profile.id,
    leads_added: 0,
    meetings_held: 0,
    policies_issued: 0,
    actual_premium: 0,
  };

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">
            {profile.role === 'master_admin'
              ? 'Executive Overview'
              : profile.role === 'do'
              ? 'Team Performance Dashboard'
              : `Dashboard — ${profile.full_name.split(' ')[0]}`}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            {formatMonthLabel(selectedMonth)} (IST) · Click any metric card to open filtered leads.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAgent && (
            <Button variant="secondary" size="sm" onClick={() => onOpenRoute('today')}>
              Today Queue
            </Button>
          )}
          <Button size="sm" onClick={onAddLead}>
            <Plus className="h-4 w-4" />
            Add Lead
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      {profile.role === 'master_admin' && (
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          <KpiCard label="Active DOs" value={activeDOs.length} sublabel={`${activeAgents.length} active agents`} onClick={() => onOpenRoute('leads')} />
          <KpiCard label="Total Leads" value={totalLeads} sublabel={`${staleLeads.length} stale (14d+)`} onClick={() => onDrillDown({})} />
          <KpiCard
            label="Policies Issued"
            value={issuedThisMonth.length}
            sublabel={`Target: ${totalTargetPolicies}`}
            tone="emerald"
            onClick={() => onDrillDown({ stageCategory: 'won', onlyMonthIssued: selectedMonth })}
          />
          <KpiCard
            label="Actual Premium"
            value={formatINR(actualPremiumMonth)}
            sublabel={`of ${formatINR(totalTargetPremium)}`}
            tone="emerald"
            onClick={() => onDrillDown({ stageCategory: 'won', onlyMonthIssued: selectedMonth })}
          />
          <KpiCard
            label="Target Achievement"
            value={`${overallAchPct}%`}
            sublabel="Actual premium vs target"
            tone={overallAchPct >= 75 ? 'emerald' : 'amber'}
            onClick={() => onOpenRoute('targets')}
          />
          <KpiCard
            label="Stale Leads"
            value={staleLeads.length}
            sublabel="No activity 14+ days"
            tone={staleLeads.length > 0 ? 'red' : 'default'}
            onClick={() => onDrillDown({ onlyStale: true })}
          />
        </div>
      )}

      {profile.role === 'do' && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <KpiCard label="Team Leads" value={totalLeads} sublabel={`${activeAgents.length} agents`} onClick={() => onDrillDown({})} />
          <KpiCard
            label="Policies Issued"
            value={issuedThisMonth.length}
            sublabel={`Target: ${totalTargetPolicies}`}
            tone="emerald"
            onClick={() => onDrillDown({ stageCategory: 'won', onlyMonthIssued: selectedMonth })}
          />
          <KpiCard
            label="Actual Premium"
            value={formatINR(actualPremiumMonth)}
            sublabel={`${overallAchPct}% of ${formatINR(totalTargetPremium)}`}
            tone="emerald"
            onClick={() => onDrillDown({ stageCategory: 'won', onlyMonthIssued: selectedMonth })}
          />
          <KpiCard
            label="Pending Meetings"
            value={pendingMeetings.length}
            sublabel="Awaiting DO action"
            tone={pendingMeetings.length > 0 ? 'amber' : 'default'}
            onClick={() => onOpenRoute('meetings')}
          />
          <KpiCard
            label="Stale Leads"
            value={staleLeads.length}
            sublabel="Open & 14+ days idle"
            tone={staleLeads.length > 0 ? 'red' : 'default'}
            onClick={() => onDrillDown({ onlyStale: true })}
          />
        </div>
      )}

      {isAgent && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <KpiCard label="Leads" value={totalLeads} sublabel="Assigned to you" onClick={() => onDrillDown({})} />
          <KpiCard
            label="Due Today"
            value={dueTodayLeads.length}
            sublabel={`${overdueLeads.length} overdue`}
            tone={overdueLeads.length > 0 ? 'red' : 'amber'}
            onClick={() => onDrillDown({ onlyFollowupToday: true })}
          />
          <KpiCard
            label="Upcoming Meetings"
            value={snapshot.meetings.filter((m) => m.status === 'pending' || m.status === 'accepted' || m.status === 'rescheduled').length}
            sublabel="With DO / Admin"
            onClick={() => onOpenRoute('meetings')}
          />
          <KpiCard
            label="Policies Issued"
            value={myActuals.policies_issued}
            sublabel={`Target: ${myTarget?.target_policies ?? 0}`}
            tone="emerald"
            onClick={() => onDrillDown({ stageCategory: 'won', onlyMonthIssued: selectedMonth })}
          />
          <KpiCard
            label="Actual Premium"
            value={formatINR(myActuals.actual_premium)}
            sublabel={`${safePct(myActuals.actual_premium, myTarget?.target_premium ?? 0)}% of target`}
            tone="emerald"
            onClick={() => onOpenRoute('targets')}
          />
        </div>
      )}

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-[#0F172A]">Lead Stage Funnel</h2>
          <p className="text-xs text-slate-500 mt-0.5">Live count of leads across active stages</p>
          <div className="mt-4 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stageChartData} layout="vertical" margin={{ left: 16, right: 16, top: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis type="category" dataKey="name" width={118} tick={{ fontSize: 11, fill: '#334155' }} />
                <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                <Bar dataKey="count" radius={[0, 4, 4, 0]}>
                  {stageChartData.map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={entry.category === 'won' ? '#059669' : entry.category === 'lost' ? '#DC2626' : '#0F172A'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {isAgent ? 'Monthly Issued Premium Trend (IST)' : 'Agent Actual vs Target Premium'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isAgent ? 'Actual issued premium across the last 4 IST months' : `Actual issued premium in ${formatMonthLabel(selectedMonth)}`}
          </p>
          <div className="mt-4 h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {isAgent ? (
                <LineChart data={trendData} margin={{ left: 8, right: 16, top: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} tickFormatter={(v: number) => `₹${Math.round(v / 1000)}k`} />
                  <Tooltip formatter={(v) => formatINR(Number(v))} contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                  <Line type="monotone" dataKey="premium" stroke="#059669" strokeWidth={2.5} dot={{ r: 4, fill: '#059669' }} />
                </LineChart>
              ) : (
                <BarChart data={agentChartData} margin={{ left: 8, right: 16, top: 8, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} tickFormatter={(v: number) => `₹${Math.round(v / 1000)}k`} />
                  <Tooltip formatter={(v) => formatINR(Number(v))} contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                  <Bar dataKey="target" name="Target" fill="#CBD5E1" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="actual" name="Actual" fill="#059669" radius={[4, 4, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Master Admin DO Comparison + Insights */}
      {profile.role === 'master_admin' && doChartData.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Panel className="p-5">
            <h2 className="text-sm font-semibold text-[#0F172A]">DO Team Actual Premium Share</h2>
            <p className="text-xs text-slate-500 mt-0.5">Comparing issued premium by Development Officer team</p>
            <div className="mt-4 h-56 w-full flex items-center">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={doChartData} dataKey="premium" nameKey="name" innerRadius={48} outerRadius={80} paddingAngle={3}>
                    {doChartData.map((entry, idx) => (
                      <Cell key={entry.name} fill={['#059669', '#0F172A', '#D97706', '#475569'][idx % 4]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => formatINR(Number(v))} contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
              <div className="w-40 shrink-0 space-y-2 text-xs">
                {doChartData.map((d, idx) => (
                  <div key={d.name} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-700" style={{ color: ['#059669', '#0F172A', '#D97706', '#475569'][idx % 4] }}>
                      {d.name}
                    </span>
                    <span className="tabular-nums text-slate-600">{formatINR(d.premium)}</span>
                  </div>
                ))}
              </div>
            </div>
          </Panel>

          <Panel className="p-5">
            <h2 className="text-sm font-semibold text-[#0F172A]">Performance Insights</h2>
            <p className="text-xs text-slate-500 mt-0.5">Computed directly from live database records</p>
            <div className="mt-4 divide-y divide-slate-100">
              {insights.length === 0 ? (
                <p className="text-xs text-slate-500 py-6">Add more leads and targets to surface insights.</p>
              ) : (
                insights.map((ins) => (
                  <div key={ins.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600">{ins.title}</span>
                      <span
                        className={`text-xs font-bold tabular-nums ${
                          ins.tone === 'emerald'
                            ? 'text-emerald-700'
                            : ins.tone === 'red'
                            ? 'text-red-700'
                            : ins.tone === 'amber'
                            ? 'text-amber-700'
                            : 'text-[#0F172A]'
                        }`}
                      >
                        {ins.metric}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{ins.detail}</p>
                  </div>
                ))
              )}
            </div>
          </Panel>
        </div>
      )}

      {/* Recent Activity & Urgent Action summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-sm font-semibold text-[#0F172A]">Recent Activity</h2>
            <button type="button" onClick={() => onOpenRoute('leads')} className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer">
              View all leads
            </button>
          </div>
          {recentActivity.length === 0 ? (
            <p className="text-xs text-slate-500 py-4">No activity recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentActivity.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectLead(item.leadId)}
                  className="w-full py-2.5 text-left hover:bg-slate-50 rounded px-1 -mx-1 transition-colors cursor-pointer"
                >
                  <div className="text-sm font-medium text-slate-900 truncate">{item.text}</div>
                  <div className="text-xs text-slate-500 tabular-nums mt-0.5">{item.meta}</div>
                </button>
              ))}
            </div>
          )}
        </Panel>

        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-[#0F172A] mb-3">Needs Attention</h2>
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => onDrillDown({ onlyOverdueFollowup: true })}
              className="w-full flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 hover:border-red-400 transition-colors cursor-pointer text-left"
            >
              <div className="flex items-center gap-2.5">
                <CalendarClock className="h-4 w-4 text-red-600 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-slate-900">Overdue follow-ups</div>
                  <div className="text-xs text-slate-500">Scheduled before today (IST)</div>
                </div>
              </div>
              <span className="text-base font-bold tabular-nums text-red-700">{overdueLeads.length}</span>
            </button>

            <button
              type="button"
              onClick={() => onDrillDown({ onlyStale: true })}
              className="w-full flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-3 hover:border-amber-400 transition-colors cursor-pointer text-left"
            >
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <div>
                  <div className="text-sm font-medium text-slate-900">Stale open leads (14+ days)</div>
                  <div className="text-xs text-slate-500">Won & Lost leads are never marked stale</div>
                </div>
              </div>
              <span className="text-base font-bold tabular-nums text-amber-700">{staleLeads.length}</span>
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
};
