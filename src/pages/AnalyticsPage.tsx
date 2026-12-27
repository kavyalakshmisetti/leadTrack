import React, { useMemo } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import type { Profile } from '../types/database';
import type { AppSnapshot, EnrichedLead } from '../types/domain';
import { formatINR, formatMonthLabel, safePct } from '../lib/ist';
import { computeTargetActualsIST } from '../services/dataClient';
import { buildConversionFunnel, buildTeamRankings } from '../lib/funnel';
import { generateInsights } from '../lib/insights';
import { EmptyState, Panel } from '../components/ui/Primitives';

export const AnalyticsPage: React.FC<{
  viewer?: Profile;
  snapshot: AppSnapshot;
  enrichedLeads: EnrichedLead[];
  selectedMonth: string;
}> = ({ viewer, snapshot, enrichedLeads, selectedMonth }) => {
  const activeLeads = useMemo(() => enrichedLeads.filter((l) => !l.archived_at), [enrichedLeads]);
  const actualsMap = useMemo(() => computeTargetActualsIST(snapshot, selectedMonth), [snapshot, selectedMonth]);

  const funnel = useMemo(
    () => buildConversionFunnel(snapshot.stages, activeLeads, snapshot.stageHistory),
    [snapshot.stages, activeLeads, snapshot.stageHistory]
  );

  const teamRankings = useMemo(
    () => buildTeamRankings(snapshot, actualsMap, selectedMonth),
    [snapshot, actualsMap, selectedMonth]
  );

  const productData = useMemo(
    () =>
      snapshot.products
        .map((p) => {
          const leads = activeLeads.filter((l) => l.product_id === p.id);
          const won = leads.filter((l) => l.stageCategory === 'won');
          return {
            name: p.name.split(' ').slice(0, 2).join(' '),
            isActive: p.is_active,
            leads: leads.length,
            won: won.length,
            premium: won.reduce((s, l) => s + (l.actual_annual_premium ?? 0), 0),
          };
        })
        .filter((row) => row.isActive || row.leads > 0),
    [snapshot.products, activeLeads]
  );

  const sourceData = useMemo(
    () =>
      snapshot.sources
        .map((sr) => {
          const leads = activeLeads.filter((l) => l.source_id === sr.id);
          const won = leads.filter((l) => l.stageCategory === 'won');
          return {
            name: sr.name,
            isActive: sr.is_active,
            leads: leads.length,
            won: won.length,
            conversion: safePct(won.length, leads.length),
          };
        })
        .filter((row) => row.isActive || row.leads > 0),
    [snapshot.sources, activeLeads]
  );

  const agentRanking = useMemo(
    () =>
      snapshot.profiles
        .filter((p) => p.role === 'agent' && p.is_active)
        .map((ag) => {
          const act = actualsMap.get(ag.id);
          const tg = snapshot.targets.find((t) => t.agent_id === ag.id && t.month_key === selectedMonth);
          return {
            id: ag.id,
            name: ag.full_name,
            policies: act?.policies_issued ?? 0,
            premium: act?.actual_premium ?? 0,
            meetings: act?.meetings_held ?? 0,
            achPct: safePct(act?.actual_premium ?? 0, tg?.target_premium ?? 0),
          };
        })
        .sort((a, b) => b.premium - a.premium || b.policies - a.policies || b.achPct - a.achPct),
    [snapshot.profiles, snapshot.targets, actualsMap, selectedMonth]
  );

  const insights = useMemo(
    () =>
      generateInsights({
        leads: activeLeads,
        profiles: snapshot.profiles,
        targets: snapshot.targets,
        actualsByAgent: actualsMap,
        monthKey: selectedMonth,
      }),
    [activeLeads, snapshot.profiles, snapshot.targets, actualsMap, selectedMonth]
  );

  const showTeamRankings = viewer ? viewer.role === 'master_admin' : teamRankings.length > 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">Analytics & Rankings</h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
          Live conversion funnel, product/source performance, and IST rankings for {formatMonthLabel(selectedMonth)}. Archived leads are excluded.
        </p>
      </div>

      {/* Stage Conversion Funnel (driven strictly by stage category & configured sort order) */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">Stage Conversion Funnel</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tracks active leads reaching each configured stage (open → won) from immutable stage history.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
            <span className="text-slate-600">
              Active leads: <strong className="text-[#0F172A]">{funnel.totalActiveLeads}</strong>
            </span>
            <span className="text-emerald-700">
              Win rate: <strong>{funnel.winRatePct}%</strong> ({funnel.wonLeads})
            </span>
            <span className="text-red-700">
              Lost: <strong>{funnel.lostSummary.lostCount}</strong> ({funnel.lostSummary.lossRatePct}%)
            </span>
          </div>
        </div>

        {funnel.totalActiveLeads === 0 || funnel.steps.length === 0 ? (
          <EmptyState
            title="No funnel data yet"
            description="Add active customer leads and move them through configured stages to see step-by-step conversion rates."
          />
        ) : (
          <div className="space-y-2.5">
            {funnel.steps.map((step) => {
              const barColor = step.category === 'won' ? 'bg-emerald-600' : 'bg-[#0F172A]';
              return (
                <div key={step.stageId} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#0F172A]">
                      {step.stageName}
                      <span className="ml-1.5 text-[11px] font-normal text-slate-500">({step.category})</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums text-slate-600">
                      <span>
                        Reached: <strong className="text-[#0F172A]">{step.reachedCount}</strong>
                      </span>
                      <span>
                        Current: <strong className="text-[#0F172A]">{step.currentCount}</strong>
                      </span>
                      <span className={step.category === 'won' ? 'font-semibold text-emerald-700' : ''}>
                        Step: {step.stepConversionPct}%
                      </span>
                      {step.dropOffCount > 0 && (
                        <span className="text-amber-700">Drop-off: {step.dropOffCount}</span>
                      )}
                    </div>
                  </div>
                  <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${barColor}`}
                      style={{ width: `${Math.max(step.reachedCount > 0 ? 3 : 0, step.overallReachPct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-[#0F172A]">Product Interest Distribution</h2>
          <p className="text-xs text-slate-500 mt-0.5">Total active leads vs issued policies by product</p>
          {productData.length === 0 ? (
            <p className="text-xs text-slate-500 py-10">No active products or leads available.</p>
          ) : (
            <div className="mt-4 h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={productData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                  <Bar dataKey="leads" name="Total Leads" fill="#0F172A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="won" name="Policies Issued" fill="#059669" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-[#0F172A]">Lead Source Conversion</h2>
          <p className="text-xs text-slate-500 mt-0.5">Conversion rate (%) from lead to issued policy</p>
          {sourceData.length === 0 ? (
            <p className="text-xs text-slate-500 py-10">No active lead sources or leads available.</p>
          ) : (
            <div className="mt-4 h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sourceData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} tickFormatter={(v: number) => `${v}%`} />
                  <Tooltip formatter={(v) => `${v}%`} contentStyle={{ borderRadius: 8, borderColor: '#E2E8F0', fontSize: 12 }} />
                  <Bar dataKey="conversion" name="Conversion %" radius={[4, 4, 0, 0]}>
                    {sourceData.map((entry, idx) => (
                      <Cell key={entry.name} fill={idx === 0 ? '#059669' : '#334155'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>
      </div>

      {showTeamRankings && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
            <h2 className="text-sm font-semibold text-[#0F172A]">DO Team Ranking (Selected IST Month)</h2>
          </div>
          {teamRankings.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No DO teams ranked yet"
                description="Create Development Officers and assign active agents to compare team performance."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Rank</th>
                    <th className="py-3 px-4">Team</th>
                    <th className="py-3 px-4 text-right">Agents</th>
                    <th className="py-3 px-4 text-right">Active Leads</th>
                    <th className="py-3 px-4 text-right">Meetings Held</th>
                    <th className="py-3 px-4 text-right">Policies Issued</th>
                    <th className="py-3 px-4 text-right">Actual Premium</th>
                    <th className="py-3 px-4 text-right">Achievement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {teamRankings.map((row, idx) => (
                    <tr key={row.teamOwnerId}>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-500">#{idx + 1}</td>
                      <td className="py-3 px-4 font-semibold text-[#0F172A]">{row.teamName}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.agentCount}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.activeLeads}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.meetingsHeld}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.policiesIssued}</td>
                      <td className="py-3 px-4 text-right tabular-nums font-semibold text-emerald-700">{formatINR(row.actualPremium)}</td>
                      <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.achievementPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-[#0F172A]">Agent Ranking (Selected IST Month)</h2>
        </div>
        {agentRanking.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No active agents to rank"
              description="Add active agents under a Development Officer or Master Admin to populate rankings."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Rank</th>
                  <th className="py-3 px-4">Agent</th>
                  <th className="py-3 px-4 text-right">Meetings Held</th>
                  <th className="py-3 px-4 text-right">Policies Issued</th>
                  <th className="py-3 px-4 text-right">Actual Premium</th>
                  <th className="py-3 px-4 text-right">Achievement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {agentRanking.map((row, idx) => (
                  <tr key={row.id}>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500">#{idx + 1}</td>
                    <td className="py-3 px-4 font-semibold text-[#0F172A]">{row.name}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.meetings}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.policies}</td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold text-emerald-700">{formatINR(row.premium)}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">{row.achPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-[#0F172A] mb-3">Computed Performance Insights</h2>
        {insights.length === 0 ? (
          <p className="text-xs text-slate-500">Add more active leads and monthly targets to surface performance insights.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {insights.map((ins) => (
              <div key={ins.id} className="rounded-lg border border-slate-200 p-3.5">
                <div className="text-xs text-slate-500">{ins.title}</div>
                <div className="mt-1 text-base font-bold text-[#0F172A] tabular-nums">{ins.metric}</div>
                <div className="mt-1 text-xs text-slate-600">{ins.detail}</div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
};
