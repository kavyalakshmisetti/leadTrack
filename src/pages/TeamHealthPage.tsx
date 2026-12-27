import React, { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
  Legend,
} from 'recharts';
import { HeartPulse, AlertTriangle, Clock, Users, ArrowUpRight } from 'lucide-react';
import type { Profile } from '../types/database';
import type { AppSnapshot, LeadFilters } from '../types/domain';
import {
  computeTeamHealth,
  getHealthStatusLabel,
  type HealthStatus,
} from '../lib/teamHealth';
import { formatINR, formatISTDateTime, formatMonthLabel } from '../lib/ist';
import { Button, EmptyState, inputClass, Panel } from '../components/ui/Primitives';

export const TeamHealthPage: React.FC<{
  viewer: Profile;
  snapshot: AppSnapshot;
  selectedMonth: string;
  onDrillDown: (partial: Partial<LeadFilters>) => void;
}> = ({ viewer, snapshot, selectedMonth, onDrillDown }) => {
  const [doFilterId, setDoFilterId] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | HealthStatus>('all');
  const [search, setSearch] = useState('');

  const doOptions = useMemo(
    () =>
      snapshot.profiles.filter(
        (p) => p.is_active && (p.role === 'do' || p.role === 'master_admin')
      ),
    [snapshot.profiles]
  );

  const report = useMemo(
    () => computeTeamHealth(snapshot, selectedMonth, { doFilterId: viewer.role === 'master_admin' ? doFilterId : '' }),
    [snapshot, selectedMonth, doFilterId, viewer.role]
  );

  const filteredAgents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return report.agents.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (q) {
        const hay = `${row.agent.full_name} ${row.managerName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [report.agents, statusFilter, search]);

  if (viewer.role === 'agent') {
    return (
      <EmptyState
        title="Restricted View"
        description="Team Health Monitor is available only to Development Officers and Master Admin."
      />
    );
  }

  const scoreChartData = filteredAgents.map((r) => ({
    name: r.agent.full_name.split(' ').slice(0, 2).join(' '),
    score: r.healthScore,
    status: r.status,
  }));

  const riskChartData = filteredAgents.map((r) => ({
    name: r.agent.full_name.split(' ').slice(0, 2).join(' '),
    Stale: r.staleLeads,
    Overdue: r.overdueFollowups,
    'Near Stale': r.approachingStaleLeads,
  }));

  const statusColor = (status: HealthStatus) =>
    status === 'healthy' ? '#059669' : status === 'watch' ? '#D97706' : '#DC2626';

  const statusTextClass = (status: HealthStatus) =>
    status === 'healthy'
      ? 'text-emerald-700'
      : status === 'watch'
      ? 'text-amber-700'
      : 'text-red-700';

  const statusBadgeClass = (status: HealthStatus) =>
    status === 'healthy'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
      : status === 'watch'
      ? 'bg-amber-50 text-amber-800 border-amber-200'
      : 'bg-red-50 text-red-800 border-red-200';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight flex items-center gap-2">
            <HeartPulse className="h-5 w-5 text-emerald-700" />
            Team Health Monitor
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
            Live pipeline health, stale-lead load, overdue follow-ups, and target pace for {formatMonthLabel(selectedMonth)}.
          </p>
        </div>
      </div>

      {/* Filters */}
      <Panel className="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="health-search" className="block text-xs font-medium text-slate-600 mb-1">
              Search agent or team
            </label>
            <input
              id="health-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or DO..."
              className={inputClass}
            />
          </div>

          {viewer.role === 'master_admin' && (
            <div>
              <label htmlFor="health-do" className="block text-xs font-medium text-slate-600 mb-1">
                Team / DO
              </label>
              <select
                id="health-do"
                value={doFilterId}
                onChange={(e) => setDoFilterId(e.target.value)}
                className={inputClass}
              >
                <option value="">All Teams</option>
                {doOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.full_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="health-status" className="block text-xs font-medium text-slate-600 mb-1">
              Health Status
            </label>
            <select
              id="health-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | HealthStatus)}
              className={inputClass}
            >
              <option value="all">All Statuses ({report.overview.totalAgents})</option>
              <option value="at_risk">At Risk ({report.overview.atRiskCount})</option>
              <option value="watch">Watch ({report.overview.watchCount})</option>
              <option value="healthy">Healthy ({report.overview.healthyCount})</option>
            </select>
          </div>

          <div className="flex items-end">
            <Button
              variant="secondary"
              onClick={() => {
                setDoFilterId('');
                setStatusFilter('all');
                setSearch('');
              }}
              className="w-full sm:w-auto"
            >
              Reset Filters
            </Button>
          </div>
        </div>
      </Panel>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <HeartPulse className="h-3.5 w-3.5 text-emerald-700" />
            Average Health Score
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[#0F172A]">
            {report.overview.averageScore}
            <span className="text-sm font-medium text-slate-400"> / 100</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            {report.overview.healthyCount} healthy · {report.overview.watchCount} watch
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-red-600" />
            At-Risk Agents
          </div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${report.overview.atRiskCount > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
            {report.overview.atRiskCount}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            of {report.overview.totalAgents} active agent(s)
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
            Stale Open Leads
          </div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${report.overview.totalStaleLeads > 0 ? 'text-amber-700' : 'text-[#0F172A]'}`}>
            {report.overview.totalStaleLeads}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            {report.overview.totalApproachingStale} approaching 14d limit
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-red-600" />
            Overdue Follow-ups
          </div>
          <div className={`mt-1 text-2xl font-bold tabular-nums ${report.overview.totalOverdueFollowups > 0 ? 'text-red-700' : 'text-[#0F172A]'}`}>
            {report.overview.totalOverdueFollowups}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            {report.overview.totalPendingMeetings} pending meeting(s)
          </div>
        </Panel>
      </div>

      {filteredAgents.length === 0 ? (
        <EmptyState
          title="No agents match the current filters"
          description="Try clearing the search query or selecting All Statuses."
        />
      ) : (
        <>
          {/* Responsive Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel className="p-5">
              <h2 className="text-sm font-semibold text-[#0F172A]">Agent Health Score (0–100)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Transparent rule-based score: deducts for overdue follow-ups, stale leads, and missed pace.
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={scoreChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                    <Bar dataKey="score" name="Health Score" radius={[4, 4, 0, 0]}>
                      {scoreChartData.map((entry) => (
                        <Cell key={entry.name} fill={statusColor(entry.status)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel className="p-5">
              <h2 className="text-sm font-semibold text-[#0F172A]">Pipeline Risk Indicators by Agent</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Active open leads that are stale (14d+), near stale (11–13d), or have overdue follow-ups.
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={riskChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="Overdue" fill="#DC2626" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Stale" fill="#D97706" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Near Stale" fill="#64748B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          {/* DO Team Rollup Table (Master Admin) */}
          {viewer.role === 'master_admin' && report.teams.length > 0 && (
            <Panel className="overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
                <h2 className="text-sm font-semibold text-[#0F172A]">Team Health by Development Officer</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Team Manager</th>
                      <th className="py-3 px-4 text-right">Agents</th>
                      <th className="py-3 px-4 text-right">Open Leads</th>
                      <th className="py-3 px-4 text-right">Stale</th>
                      <th className="py-3 px-4 text-right">Overdue</th>
                      <th className="py-3 px-4 text-right">Issued Premium</th>
                      <th className="py-3 px-4 text-right">Avg Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {report.teams.map((tm) => (
                      <tr key={tm.managerId}>
                        <td className="py-3 px-4 font-semibold text-[#0F172A]">{tm.managerName}</td>
                        <td className="py-3 px-4 text-right tabular-nums text-slate-700">{tm.activeAgents}</td>
                        <td className="py-3 px-4 text-right tabular-nums text-slate-700">{tm.openLeads}</td>
                        <td className="py-3 px-4 text-right tabular-nums text-amber-700">{tm.staleLeads}</td>
                        <td className="py-3 px-4 text-right tabular-nums text-red-700">{tm.overdueFollowups}</td>
                        <td className="py-3 px-4 text-right tabular-nums font-medium text-emerald-700">
                          {formatINR(tm.actualPremium)}
                        </td>
                        <td className={`py-3 px-4 text-right tabular-nums font-semibold ${statusTextClass(tm.status)}`}>
                          {tm.avgHealthScore} ({getHealthStatusLabel(tm.status)})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {/* Detailed Agent Health Table (desktop) & Cards (mobile) */}
          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <h2 className="text-sm font-semibold text-[#0F172A]">Agent Health Details ({filteredAgents.length})</h2>
            </div>

            {/* Mobile Cards */}
            <div className="divide-y divide-slate-100 md:hidden">
              {filteredAgents.map((row) => (
                <div key={row.agent.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A] truncate">{row.agent.full_name}</div>
                      <div className="text-xs text-slate-500">{row.managerName}</div>
                    </div>
                    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${statusBadgeClass(row.status)}`}>
                      {row.healthScore} · {getHealthStatusLabel(row.status)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                    <div>
                      <div className="text-slate-500">Open</div>
                      <div className="font-semibold text-slate-900">{row.openLeads}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Stale</div>
                      <div className={`font-semibold ${row.staleLeads > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                        {row.staleLeads}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500">Overdue</div>
                      <div className={`font-semibold ${row.overdueFollowups > 0 ? 'text-red-700' : 'text-slate-900'}`}>
                        {row.overdueFollowups}
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-slate-600">{row.reasons.join(' · ')}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    Last activity: {row.lastActivityAt ? formatISTDateTime(row.lastActivityAt) : 'No activity yet'}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="secondary" onClick={() => onDrillDown({ agentId: row.agent.id })}>
                      Leads <ArrowUpRight className="h-3.5 w-3.5" />
                    </Button>
                    {row.staleLeads > 0 && (
                      <Button size="sm" variant="secondary" onClick={() => onDrillDown({ agentId: row.agent.id, onlyStale: true })}>
                        Stale ({row.staleLeads})
                      </Button>
                    )}
                    {row.overdueFollowups > 0 && (
                      <Button size="sm" variant="secondary" onClick={() => onDrillDown({ agentId: row.agent.id, onlyOverdueFollowup: true })}>
                        Overdue ({row.overdueFollowups})
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Agent</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Open</th>
                    <th className="py-3 px-4 text-right">Stale (14d+)</th>
                    <th className="py-3 px-4 text-right">Overdue</th>
                    <th className="py-3 px-4 text-right">Policies / Target</th>
                    <th className="py-3 px-4">Key Reason</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredAgents.map((row) => (
                    <tr key={row.agent.id}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#0F172A]">{row.agent.full_name}</div>
                        <div className="text-xs text-slate-500">{row.managerName}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums ${statusBadgeClass(row.status)}`}>
                          {row.healthScore} · {getHealthStatusLabel(row.status)}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.openLeads}</td>
                      <td className={`py-3 px-4 text-right tabular-nums font-medium ${row.staleLeads > 0 ? 'text-amber-700' : 'text-slate-600'}`}>
                        {row.staleLeads}
                        {row.openLeads > 0 ? ` (${row.staleRatioPct}%)` : ''}
                      </td>
                      <td className={`py-3 px-4 text-right tabular-nums font-medium ${row.overdueFollowups > 0 ? 'text-red-700' : 'text-slate-600'}`}>
                        {row.overdueFollowups}
                      </td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                        {row.wonThisMonth} / {row.targetPolicies}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs">
                        {row.reasons[0]}
                        {row.lastActivityAt && (
                          <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                            Last touch: {formatISTDateTime(row.lastActivityAt)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => onDrillDown({ agentId: row.agent.id })}>
                            Leads <ArrowUpRight className="h-3.5 w-3.5" />
                          </Button>
                          {row.staleLeads > 0 && (
                            <Button size="sm" variant="secondary" onClick={() => onDrillDown({ agentId: row.agent.id, onlyStale: true })}>
                              Stale
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
};
