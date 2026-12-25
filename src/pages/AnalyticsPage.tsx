import React from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import type { AppSnapshot, EnrichedLead } from '../types/domain';
import { formatINR, safePct } from '../lib/ist';
import { computeTargetActualsIST } from '../services/dataClient';
import { generateInsights } from '../lib/insights';
import { Panel } from '../components/ui/Primitives';

export const AnalyticsPage: React.FC<{
  snapshot: AppSnapshot;
  enrichedLeads: EnrichedLead[];
  selectedMonth: string;
}> = ({ snapshot, enrichedLeads, selectedMonth }) => {
  const actualsMap = computeTargetActualsIST(snapshot, selectedMonth);

  const productData = snapshot.products.map((p) => {
    const leads = enrichedLeads.filter((l) => l.product_id === p.id);
    const won = leads.filter((l) => l.stageCategory === 'won');
    return {
      name: p.name.split(' ').slice(0, 2).join(' '),
      leads: leads.length,
      won: won.length,
      premium: won.reduce((s, l) => s + (l.actual_annual_premium ?? 0), 0),
    };
  });

  const sourceData = snapshot.sources.map((sr) => {
    const leads = enrichedLeads.filter((l) => l.source_id === sr.id);
    const won = leads.filter((l) => l.stageCategory === 'won');
    return {
      name: sr.name,
      leads: leads.length,
      won: won.length,
      conversion: safePct(won.length, leads.length),
    };
  });

  const agentRanking = snapshot.profiles
    .filter((p) => p.role === 'agent')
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
    .sort((a, b) => b.premium - a.premium || b.policies - a.policies);

  const insights = generateInsights({
    leads: enrichedLeads,
    profiles: snapshot.profiles,
    targets: snapshot.targets,
    actualsByAgent: actualsMap,
    monthKey: selectedMonth,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-[#0F172A] tracking-tight">Analytics & Rankings</h1>
        <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
          All charts, conversion ratios, and rankings are calculated from live database records.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-[#0F172A]">Product Interest Distribution</h2>
          <p className="text-xs text-slate-500 mt-0.5">Total leads vs issued policies by product</p>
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
        </Panel>

        <Panel className="p-5">
          <h2 className="text-sm font-semibold text-[#0F172A]">Lead Source Conversion</h2>
          <p className="text-xs text-slate-500 mt-0.5">Conversion rate (%) from lead to issued policy</p>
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
        </Panel>
      </div>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-[#0F172A]">Agent Ranking (Selected IST Month)</h2>
        </div>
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
      </Panel>

      <Panel className="p-5">
        <h2 className="text-sm font-semibold text-[#0F172A] mb-3">Computed Performance Insights</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {insights.map((ins) => (
            <div key={ins.id} className="rounded-lg border border-slate-200 p-3.5">
              <div className="text-xs text-slate-500">{ins.title}</div>
              <div className="mt-1 text-base font-bold text-[#0F172A] tabular-nums">{ins.metric}</div>
              <div className="mt-1 text-xs text-slate-600">{ins.detail}</div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
};
